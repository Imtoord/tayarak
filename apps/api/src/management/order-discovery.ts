import { BadRequestException, Controller, Get, Injectable, Query, Req } from '@nestjs/common';
import { OrderStatus, Prisma, UserRole, VendorOrderStatus } from '@prisma/client';
import { branchScope, masterOrderScope } from '../commerce/access';
import { customerMayCancelPickup } from '../commerce/pickup';
import { optionNames } from '../commerce/reorder';
import { billedView, cancelling, canRequestCancellation, shopCash } from '../commerce/substitution-rules';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, Principal } from '../identity/identity';
import { object } from '../validation';
import { liveCodRules } from '../cod/live-config';
import { ratings } from '../reviews/reviews';

type Kind = 'orders' | 'vendor-orders';
interface Boundary { createdAt: Date; id: string }
interface Page { limit: number; status?: string; after?: Boundary }

function pageQuery(raw: unknown, kind: Kind): Page {
  const input = object(raw, ['limit', 'status', 'cursor']);
  const limit = input.limit === undefined ? 20 : typeof input.limit === 'string' && /^[1-9]\d{0,2}$/.test(input.limit) ? Number(input.limit) : NaN;
  if (!Number.isInteger(limit) || limit > 100) throw new BadRequestException('limit must be an integer from 1 to 100');
  const statuses: readonly string[] = kind === 'orders' ? Object.values(OrderStatus) : Object.values(VendorOrderStatus);
  if (input.status !== undefined && (typeof input.status !== 'string' || !statuses.includes(input.status))) throw new BadRequestException('Invalid status');
  const status = input.status as string | undefined;
  let after: Boundary | undefined;
  if (input.cursor !== undefined) {
    try {
      if (typeof input.cursor !== 'string' || input.cursor.length > 512 || !/^[A-Za-z0-9_-]+$/.test(input.cursor)) throw new Error();
      const bytes = Buffer.from(input.cursor, 'base64url');
      if (bytes.toString('base64url') !== input.cursor) throw new Error();
      const cursor = object(JSON.parse(bytes.toString('utf8')), ['kind', 'status', 'createdAt', 'id']);
      if (cursor.kind !== kind || cursor.status !== (status ?? null) || typeof cursor.id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(cursor.id) || typeof cursor.createdAt !== 'string') throw new Error();
      const createdAt = new Date(cursor.createdAt);
      if (!Number.isFinite(createdAt.valueOf()) || createdAt.getUTCFullYear() < 1 || createdAt.getUTCFullYear() > 9999 || createdAt.toISOString() !== cursor.createdAt) throw new Error();
      after = { id: cursor.id, createdAt };
    } catch { throw new BadRequestException('Invalid cursor for this endpoint/status filter'); }
  }
  return { limit, status, after };
}

function pageResult<T extends Boundary>(rows: T[], query: Page, kind: Kind) {
  const hasMore = rows.length > query.limit;
  const items = rows.slice(0, query.limit);
  const last = items[items.length - 1];
  const nextCursor = hasMore && last ? Buffer.from(JSON.stringify({ kind, status: query.status ?? null, createdAt: last.createdAt.toISOString(), id: last.id })).toString('base64url') : null;
  return { items, pageInfo: { limit: query.limit, hasMore, nextCursor } };
}

/** How many lines of an order its card names; `moreItems` counts the others. */
const namedLines = 3;

@Injectable()
export class OrderDiscoveryService {
  constructor(private readonly db: PrismaService) {}
  async orders(user: Principal, raw: unknown) {
    const scope = masterOrderScope(user);
    const query = pageQuery(raw, 'orders');
    const after = query.after;
    const boundary: Prisma.OrderWhereInput = after ? { OR: [{ createdAt: { lt: after.createdAt } }, { createdAt: after.createdAt, id: { lt: after.id } }] } : {};
    const rows = await this.db.order.findMany({
      // Personal rides have their own list (rides/rides.ts staffList).
      where: { AND: [scope, boundary, { ride: null }, query.status ? { status: query.status as OrderStatus } : {}] },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: query.limit + 1,
      select: {
        id: true, kind: true, fulfilment: true, regionId: true, status: true, version: true, isSandbox: true, createdAt: true, updatedAt: true,
        currency: true, productsTotalPiasters: true, deliveryFeePiasters: true, paymentMethod: true, paymentVerification: true, chosenVehicleType: true,
        // Prisma's _count would group every suborder in the table for each page.
        vendorOrders: { select: { id: true, branchId: true, status: true, itemTotalPiasters: true, shopDiscountPiasters: true, branch: { select: { vendor: { select: { name: true } } } },
          items: { orderBy: { id: 'asc' }, select: { productNameSnapshot: true, optionsSnapshot: true, qty: true, removedQty: true } } } },
        cancellations: { orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1, select: { id: true, status: true, statusBefore: true, createdAt: true } },
      },
    });
    // Design v5: the shop's name with its rating beside it, wherever the shop is named.
    const stars = await ratings(this.db, 'SHOP', [...new Set(rows.flatMap(row => row.vendorOrders.map(v => v.branchId)))]);
    return pageResult(rows.map(({ vendorOrders, cancellations, deliveryFeePiasters, ...row }) => { const { goodsPiasters, isBilled } = billedView(row.status, vendorOrders), billed = vendorOrders.filter(isBilled), left = billed.flatMap(v => v.items).filter(i => i.qty > i.removedQty); return { ...row, goodsPiasters, vendorOrderCount: vendorOrders.length, latestCancellation: cancellations[0] ?? null,
      // What the customer pays in all: the goods after the shops' own discounts, and the delivery. Of a cancelled order, what it was for.
      totalPiasters: billed.reduce((sum, v) => sum + shopCash(v), deliveryFeePiasters ?? 0),
      items: left.slice(0, namedLines).map(i => ({ name: i.productNameSnapshot, options: optionNames(i.optionsSnapshot), qty: i.qty - i.removedQty })), moreItems: Math.max(0, left.length - namedLines),
      shops: vendorOrders.map(v => ({ branchId: v.branchId, name: v.branch.vendor.name, rating: stars.get(v.branchId), billed: isBilled(v) })),
      // B9: whether «cancel the whole order» may be offered; after delivery returns are the path. The same answer as the
      // order's own page: a pickup order the shop accepted is cancelled through the shop or support.
      canRequestCancellation: canRequestCancellation(row.status, ['REQUESTED', 'PROCESSING', 'DISPUTED'].includes(cancellations[0]?.status ?? '')) && customerMayCancelPickup({ fulfilment: row.fulfilment, vendorOrders }), deliveryQuote: null, finalCheckoutAvailable: false }; }), query, 'orders');
  }
  async vendorOrders(user: Principal, raw: unknown) {
    const scope = branchScope(user);
    const query = pageQuery(raw, 'vendor-orders');
    const after = query.after;
    const boundary: Prisma.VendorOrderWhereInput = after ? { OR: [{ order: { createdAt: { lt: after.createdAt } } }, { order: { createdAt: after.createdAt }, id: { lt: after.id } }] } : {};
    // The scope below still decides. The ids only let the database start from this shop's own rows.
    const own = user.role === UserRole.MERCHANT ? (await this.db.branchMembership.findMany({ where: { userId: user.id }, select: { branchId: true } })).map(row => row.branchId) : null;
    const rows = await this.db.vendorOrder.findMany({
      where: { AND: [
        { branch: scope }, own ? { branchId: { in: own } } : {},
        // Also guard the parent region for legacy/inconsistent cross-region rows.
        user.role === UserRole.ADMIN ? { order: masterOrderScope(user) } : {},
        boundary, query.status ? { status: query.status as VendorOrderStatus } : {},
      ] },
      // VendorOrder has no creation timestamp: use the existing master-order
      // creation instant, then the suborder ID to break ties deterministically.
      orderBy: [{ order: { createdAt: 'desc' } }, { id: 'desc' }], take: query.limit + 1,
      select: {
        id: true, orderId: true, branchId: true, status: true, version: true, itemTotalPiasters: true, expectedReadyAt: true, readyAt: true,
        branch: { select: { label: true } },
        items: { orderBy: { id: 'asc' }, select: { id: true, productNameSnapshot: true, optionsSnapshot: true, qty: true, removedQty: true, unitPricePiasters: true, totalPiasters: true, replacesItemId: true, pharmacyInvoice: { select: { id: true, number: true } } } },
        order: { select: { createdAt: true, status: true, isSandbox: true, fulfilment: true, currency: true, scheduledFor: true, dispatchAt: true,
          cancellations: { where: { status: { in: ['REQUESTED', 'PROCESSING', 'DISPUTED'] } }, take: 1, select: { id: true } },
          dispatchAssignment: { select: { active: true, route: { select: { rider: { select: { id: true, user: { select: { displayName: true } } } } } } } },
        } },
      },
    });
    // The Rider carrying the order, by name and rating only: the shop never gets the Rider's phone number here.
    const carriers = new Map(rows.flatMap(row => { const a = row.order.dispatchAssignment; return a?.active ? [[row.id, a.route.rider] as const] : []; }));
    const riderStars = await ratings(this.db, 'RIDER', [...new Set([...carriers.values()].map(r => r.id))]);
    // A real order's shop has LIVE_COD_SHOP_ACCEPT_MINUTES to answer before support is alerted (cod/live-cod.ts overdue).
    const minutes = liveCodRules().rules?.shopAcceptMinutes;
    return pageResult(rows.map(({ order: { dispatchAssignment, ...order }, branch, orderId, ...row }) => ({ ...row,
      answerBy: minutes && row.status === 'PENDING' && !order.isSandbox && !['CANCELLED', 'CANCELLATION_REQUESTED'].includes(order.status) ? new Date((order.dispatchAt ?? order.createdAt).getTime() + minutes * 60_000) : null,
      rider: carriers.has(row.id) ? { name: carriers.get(row.id)!.user.displayName, rating: riderStars.get(carriers.get(row.id)!.id) } : null,
      // The short number that the Rider and the customer also see. The shop never gets the whole id.
      orderCode: orderId.slice(-6).toUpperCase(), branchLabel: branch.label, createdAt: order.createdAt,
      masterStatus: order.status, isSandbox: order.isSandbox, currency: order.currency, cancellationRequested: cancelling(order, order.cancellations.length),
      // Scheduled orders (F10.7): shown at once, prepared for the slot; the answer clock starts at dispatchAt.
      scheduledFor: order.scheduledFor, dispatchAt: order.dispatchAt,
      // «استلام من المحل»: the customer collects it; the shop promised it ready at expectedReadyAt.
      fulfilment: order.fulfilment,
    })), query, 'vendor-orders');
  }
}

@Controller('api')
export class OrderDiscoveryController {
  constructor(private readonly discovery: OrderDiscoveryService) {}
  @Get('orders') orders(@Req() req: AuthRequest, @Query() query: unknown) { return this.discovery.orders(req.principal, query); }
  @Get('vendor-orders') vendorOrders(@Req() req: AuthRequest, @Query() query: unknown) { return this.discovery.vendorOrders(req.principal, query); }
}
