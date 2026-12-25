import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Header, Injectable, Module, NotFoundException, Param, Post, Req, ServiceUnavailableException } from '@nestjs/common';
import { Prisma, UserRole } from '@prisma/client';
import { createHash } from 'node:crypto';
import { putBack } from '../commerce/stock';
import { PrismaService } from '../database/prisma.service';
import { AttemptLimit, AuthRequest, Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { branchScope, currentCustomer } from '../commerce/access';
import { emitOrderNotice } from '../commerce/order-notices';
import { integer, object, text } from '../validation';
import { liveReturnWindowHours } from './live-return-config';
import { settleReturnCommission } from './shop-commission';
import { requestOrigin } from '../request-context';
import { orderPhotoFacts, orderPhotoSelect } from './order-photos';
import { shopCash } from '../commerce/substitution-rules';
import { shopPlace } from '../commerce/shop-place';
export { liveReturnWindowHours } from './live-return-config';

/**
 * Returns after delivery on real orders (docs/production/LIVE_COD.md, "Returns after delivery").
 *
 * - LIVE_RETURN_WINDOW_HOURS (1–720) is the owner's return window, counted from the moment the Rider recorded collecting
 *   that shop's goods. There is no default: while it is unset, a customer reports a problem through support only.
 * - The customer asks for some lines of one shop part (partial returns). Staff of the region approve or refuse, with a
 *   written note. The shop then confirms it has the goods back, and chooses whether they go back on sale: only then is
 *   the stock raised, once. Damaged goods are not restocked.
 * - Money (owner decision D4, 12 December 2026): the shop refunds the goods principal; the delivery fee is kept unless
 *   staff find the Rider at fault (rider-fault.ts). The customer brings the goods back to the shop (or the shop collects
 *   them); when the shop has them it hands the customer the case's exact goods value in cash and records it here
 *   (SHOP_CUSTOMER_REFUND, no Rider cash involved). The customer then confirms or disputes it in the app; staff may
 *   answer for the customer only with written evidence. Nothing is ever confirmed on the customer's behalf by default.
 */
type Tx = Prisma.TransactionClient;
export const liveReturnReasons = ['DAMAGED', 'WRONG_ITEM', 'EXPIRED', 'NOT_AS_DESCRIBED', 'OTHER'] as const;
const deciders: UserRole[] = ['SUPPORT', 'ADMIN', 'SUPER_ADMIN'];
const readers: UserRole[] = ['SUPPORT', 'FINANCE', 'ADMIN', 'SUPER_ADMIN'];
const perCustomer = new AttemptLimit('live-return:customer', 20, 'Too many return requests; try again later', 429, 24 * 3600);

type Line = { orderItemId: string; qty: number };
const caseView = {
  id: true, orderId: true, vendorOrderId: true, reason: true, note: true, items: true, goodsPiasters: true, state: true, version: true, createdAt: true, updatedAt: true,
  vendorOrder: { select: { branchId: true, branch: { select: { label: true, vendor: { select: { name: true } } } }, items: { select: { id: true, productNameSnapshot: true, unitPricePiasters: true } } } },
  events: { orderBy: { version: 'asc' as const }, select: { version: true, kind: true, state: true, note: true, actorRole: true, occurredAt: true } },
  cashLedgerEntries: { where: { kind: 'SHOP_CUSTOMER_REFUND' as const }, orderBy: { revision: 'asc' as const }, select: { id: true, amountPiasters: true, evidenceReference: true, recordedAt: true, reversedBy: { select: { id: true } }, acknowledgement: { select: { answer: true, actorRole: true, recordedAt: true } } } },
  riderFaultCases: { orderBy: { createdAt: 'desc' as const }, take: 1, select: { id: true, feePiasters: true, decidedAt: true, approved: true } },
  photos: orderPhotoSelect,
} satisfies Prisma.LiveReturnCaseSelect;
type CaseRow = Prisma.LiveReturnCaseGetPayload<{ select: typeof caseView }>;
/**
 * Where the customer's money stands on one return: nothing is due until the shop has the goods back, then the shop owes
 * the refund, then the customer confirms (or disputes) it.
 */
export function refundState(state: string, refund: { answer: string | null } | null) {
  if (state !== 'RECEIVED') return state === 'REFUSED' ? 'NONE' : 'AFTER_GOODS_BACK';
  if (!refund) return 'SHOP_TO_REFUND';
  return refund.answer === 'CONFIRMED' ? 'CONFIRMED' : refund.answer === 'DISPUTED' ? 'DISPUTED' : 'AWAITING_CUSTOMER';
}
function shown(row: CaseRow) {
  const names = new Map(row.vendorOrder.items.map(item => [item.id, item]));
  const lines = (row.items as Line[]).map(line => ({ ...line, name: names.get(line.orderItemId)?.productNameSnapshot ?? '', unitPricePiasters: names.get(line.orderItemId)?.unitPricePiasters ?? 0 }));
  const { vendorOrder, items: _items, cashLedgerEntries, riderFaultCases, photos, ...rest } = row;
  const entry = cashLedgerEntries.find(e => !e.reversedBy) ?? null;
  const refund = entry ? { entryId: entry.id, amountPiasters: entry.amountPiasters, evidenceReference: entry.evidenceReference, recordedAt: entry.recordedAt,
    answer: entry.acknowledgement?.answer ?? null, answeredBy: entry.acknowledgement ? (entry.acknowledgement.actorRole === 'CUSTOMER' ? 'CUSTOMER' : 'STAFF') : null, answeredAt: entry.acknowledgement?.recordedAt ?? null } : null;
  const fault = riderFaultCases[0] ? { id: riderFaultCases[0].id, feePiasters: riderFaultCases[0].feePiasters, state: !riderFaultCases[0].decidedAt ? 'REQUESTED' : riderFaultCases[0].approved ? 'APPROVED' : 'REFUSED' } : null;
  // D4: the shop refunds the goods principal; the delivery fee is kept unless the Rider was at fault (`fault`).
  // refundEntryId: the ledger row staff ask to reverse when the customer says the refund never came (live-cod.ts).
  return { ...rest, photos: orderPhotoFacts(photos), shop: shopPlace(vendorOrder.branch), branchId: vendorOrder.branchId, lines,
    refundPolicy: 'SHOP_REFUNDS_GOODS_FEE_KEPT', refundState: refundState(row.state, refund), refundEntryId: refund?.entryId ?? null, refund, riderFault: fault };
}

@Injectable()
export class LiveReturnService {
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations) {}

  /** When the Rider recorded collecting each shop part's goods (the start of its return window). */
  private async deliveredAt(tx: Tx, orderId: string) {
    const rows = await tx.cashLedgerEntry.findMany({ where: { orderId, kind: 'CUSTOMER_GOODS_COLLECTION', reversedBy: null }, select: { vendorOrderId: true, occurredAt: true } });
    return new Map(rows.map(row => [row.vendorOrderId!, row.occurredAt]));
  }
  /** Units of each line that are not yet in a return that is open or done. */
  private async returnable(tx: Tx, vendorOrderId: string, items: { id: string; qty: number; removedQty: number }[]) {
    const taken = new Map<string, number>();
    for (const c of await tx.liveReturnCase.findMany({ where: { vendorOrderId, state: { not: 'REFUSED' } }, select: { items: true } }))
      for (const line of c.items as Line[]) taken.set(line.orderItemId, (taken.get(line.orderItemId) ?? 0) + line.qty);
    return new Map(items.map(item => [item.id, Math.max(0, item.qty - item.removedQty - (taken.get(item.id) ?? 0))]));
  }
  private async customerOrder(tx: Tx, user: Principal, orderId: string) {
    await currentCustomer(tx, user);
    const order = await tx.order.findFirst({ where: { id: orderId, customerId: user.id, isSandbox: false },
      include: { vendorOrders: { orderBy: { id: 'asc' }, include: { items: { orderBy: { id: 'asc' } }, branch: { select: { label: true, vendor: { select: { name: true, category: true } } } } } } } });
    if (!order) throw new NotFoundException();
    return order;
  }

  /** What the customer may ask back, per shop part, and the returns already asked. */
  async options(user: Principal, rawOrderId: string) {
    const orderId = text(rawOrderId, 'orderId', 64);
    return this.db.$transaction(async tx => {
      const order = await this.customerOrder(tx, user, orderId), window = liveReturnWindowHours(), delivered = await this.deliveredAt(tx, orderId);
      const now = Date.now();
      const shops = [];
      for (const v of order.vendorOrders) {
        const at = delivered.get(v.id), until = at && window ? new Date(at.valueOf() + window * 3600_000) : null;
        const left = await this.returnable(tx, v.id, v.items);
        const open = await tx.liveReturnCase.count({ where: { vendorOrderId: v.id, state: { in: ['REQUESTED', 'APPROVED'] } } });
        const hold = !window ? 'RETURNS_CLOSED' : !['DELIVERED', 'DISPUTED'].includes(order.status) || v.status !== 'DELIVERED' || !at ? 'NOT_DELIVERED'
          : v.branch.vendor.category === 'PHARMACY' ? 'NOT_RETURNABLE' : now > until!.valueOf() ? 'WINDOW_CLOSED' : open ? 'RETURN_OPEN' : [...left.values()].every(n => n === 0) ? 'NOTHING_LEFT' : null;
        shops.push({ vendorOrderId: v.id, shop: shopPlace(v.branch), hold, openUntil: until,
          items: v.items.map(item => ({ orderItemId: item.id, name: item.productNameSnapshot, unitPricePiasters: item.unitPricePiasters, returnableQty: left.get(item.id) ?? 0 })) });
      }
      const cases = await tx.liveReturnCase.findMany({ where: { orderId }, orderBy: { createdAt: 'desc' }, select: caseView });
      // D4: the delivery fee paid back by the platform after an approved Rider fault (money-gaps.ts), for the customer to confirm.
      const fee = await tx.cashLedgerEntry.findFirst({ where: { orderId, kind: 'CUSTOMER_FEE_REFUND', reversedBy: null }, select: { id: true, amountPiasters: true, recordedAt: true, acknowledgement: { select: { answer: true } } } });
      const feeRefund = fee ? { entryId: fee.id, amountPiasters: fee.amountPiasters, recordedAt: fee.recordedAt, answer: fee.acknowledgement?.answer ?? null } : null;
      return { orderId, windowHours: window, reasons: liveReturnReasons, shops, cases: cases.map(shown), feeRefund };
    }, { isolationLevel: 'RepeatableRead' });
  }

  async request(user: Principal, rawOrderId: string, key: unknown, body: unknown) {
    const orderId = text(rawOrderId, 'orderId', 64), input = object(body, ['vendorOrderId', 'items', 'reason', 'note']);
    const vendorOrderId = text(input.vendorOrderId, 'vendorOrderId', 64), note = input.note === undefined || input.note === null ? null : text(input.note, 'note', 1000);
    if (!liveReturnReasons.includes(input.reason as typeof liveReturnReasons[number])) throw new BadRequestException('Invalid reason');
    if (input.reason === 'OTHER' && !note) throw new BadRequestException('Say what is wrong');
    if (!Array.isArray(input.items) || !input.items.length || input.items.length > 200) throw new BadRequestException('Choose the items to return');
    const lines: Line[] = input.items.map(value => { const line = object(value, ['orderItemId', 'qty']); return { orderItemId: text(line.orderItemId, 'orderItemId', 64), qty: integer(line.qty, 'qty', 1) }; })
      .sort((a, b) => a.orderItemId.localeCompare(b.orderItemId));
    if (new Set(lines.map(line => line.orderItemId)).size !== lines.length) throw new BadRequestException('Duplicate item');
    const window = liveReturnWindowHours();
    if (!window) throw new ServiceUnavailableException('Returns are not open; contact support');
    return this.mutations.run(user, key, `live:order:${orderId}:return:${vendorOrderId}`, body, async tx => {
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
      const order = await this.customerOrder(tx, user, orderId);
      const v = order.vendorOrders.find(child => child.id === vendorOrderId);
      if (!v) throw new NotFoundException();
      await perCustomer.hit(this.db, user.id);
      if (!['DELIVERED', 'DISPUTED'].includes(order.status) || v.status !== 'DELIVERED') throw new ConflictException('Only delivered goods are returned');
      if (v.branch.vendor.category === 'PHARMACY') throw new ConflictException('These goods are not returned through the app');
      const at = (await this.deliveredAt(tx, orderId)).get(v.id);
      if (!at || Date.now() > at.valueOf() + window * 3600_000) throw new ConflictException('The return window has closed; contact support');
      if (await tx.liveReturnCase.count({ where: { vendorOrderId, state: { in: ['REQUESTED', 'APPROVED'] } } })) throw new ConflictException('A return for this shop is already open');
      const left = await this.returnable(tx, vendorOrderId, v.items);
      let goods = 0;
      for (const line of lines) {
        const item = v.items.find(row => row.id === line.orderItemId);
        if (!item || line.qty > (left.get(item.id) ?? 0)) throw new BadRequestException('Invalid item quantity');
        goods += item.unitPricePiasters * line.qty;
      }
      if (goods < 1) throw new BadRequestException('Nothing to return');
      // A shop-funded discount: the customer gets back what they paid for these goods, not their list price. Each
      // return refunds its share of the paid total, counted cumulatively so that returning everything refunds exactly
      // what was paid (rounded down per step, never more).
      if (v.shopDiscountPiasters > 0) {
        const before = v.items.reduce((sum, item) => sum + (item.qty - item.removedQty - (left.get(item.id) ?? 0)) * item.unitPricePiasters, 0);
        const paid = shopCash(v), share = (gross: number) => Math.floor(gross * paid / v.itemTotalPiasters);
        goods = share(before + goods) - share(before);
        if (goods < 1) throw new BadRequestException('Nothing to return');
      }
      const row = await tx.liveReturnCase.create({ data: { orderId, vendorOrderId, regionId: order.regionId, customerId: user.id, reason: input.reason as string, note, items: lines, goodsPiasters: goods, windowHours: window, state: 'REQUESTED' } });
      await tx.liveReturnEvent.create({ data: { caseId: row.id, version: 1, kind: 'REQUESTED', state: 'REQUESTED', note, actorId: user.id, actorRole: user.role } });
      await emitOrderNotice(tx, orderId, 'RETURN_UPDATED', `live-return:${row.id}:1`, vendorOrderId);
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'LIVE_RETURN_REQUESTED', entityKind: 'LiveReturnCase', entityId: row.id, detailJson: { orderId, vendorOrderId, goodsPiasters: goods, reason: input.reason as string } } });
      return shown(await tx.liveReturnCase.findUniqueOrThrow({ where: { id: row.id }, select: caseView }));
    });
  }

  private async staffRegion(tx: Tx, user: Principal, regionId: string, roles: UserRole[]) {
    if (!roles.includes(user.role)) throw new ForbiddenException();
    if (!await tx.user.findFirst({ where: { id: user.id, role: user.role, isActive: true } })) throw new ForbiddenException();
    if (user.role === 'SUPER_ADMIN') return;
    if (!await tx.regionMembership.findFirst({ where: { userId: user.id, regionId } })) throw new NotFoundException();
  }

  /** Open and recent returns of a region, for support. */
  async regionCases(user: Principal, rawRegionId: string) {
    const regionId = text(rawRegionId, 'regionId', 64);
    await this.staffRegion(this.db, user, regionId, readers);
    const rows = await this.db.liveReturnCase.findMany({ where: { regionId, OR: [{ state: { in: ['REQUESTED', 'APPROVED'] } }, { state: 'RECEIVED', cashLedgerEntries: { none: { kind: 'SHOP_CUSTOMER_REFUND', reversedBy: null, acknowledgement: { answer: 'CONFIRMED' } } } }, { updatedAt: { gt: new Date(Date.now() - 14 * 24 * 3600_000) } }] }, orderBy: { createdAt: 'asc' }, take: 200, select: caseView });
    return rows.map(shown);
  }

  async decide(user: Principal, rawId: string, key: unknown, body: unknown) {
    const id = text(rawId, 'caseId', 64), input = object(body, ['approve', 'note', 'expectedVersion']);
    if (typeof input.approve !== 'boolean') throw new BadRequestException('approve must be true or false');
    const note = text(input.note, 'note', 1000), expectedVersion = integer(input.expectedVersion, 'expectedVersion', 1);
    return this.mutations.run(user, key, `live:return:${id}:decision`, body, async tx => {
      const row = await tx.liveReturnCase.findUnique({ where: { id }, select: { orderId: true } });
      if (!row) throw new NotFoundException();
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${row.orderId} FOR UPDATE`;
      const current = await tx.liveReturnCase.findUniqueOrThrow({ where: { id } });
      await this.staffRegion(tx, user, current.regionId, deciders);
      if (current.state !== 'REQUESTED' || current.version !== expectedVersion) throw new ConflictException('This return changed; refresh');
      const state = input.approve ? 'APPROVED' : 'REFUSED';
      await tx.liveReturnCase.update({ where: { id }, data: { state, version: expectedVersion + 1 } });
      await tx.liveReturnEvent.create({ data: { caseId: id, version: expectedVersion + 1, kind: input.approve ? 'STAFF_APPROVED' : 'STAFF_REFUSED', state, note, actorId: user.id, actorRole: user.role } });
      await emitOrderNotice(tx, current.orderId, 'RETURN_UPDATED', `live-return:${id}:${expectedVersion + 1}`, current.vendorOrderId);
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: input.approve ? 'LIVE_RETURN_APPROVED' : 'LIVE_RETURN_REFUSED', entityKind: 'LiveReturnCase', entityId: id, detailJson: { note } } });
      return shown(await tx.liveReturnCase.findUniqueOrThrow({ where: { id }, select: caseView }));
    });
  }

  /** The shop's returns: open ones and the last two weeks. */
  async shopCases(user: Principal) {
    if (user.role !== 'MERCHANT') throw new ForbiddenException();
    const rows = await this.db.liveReturnCase.findMany({ where: { vendorOrder: { branch: branchScope(user) }, OR: [{ state: { in: ['REQUESTED', 'APPROVED'] } }, { state: 'RECEIVED', cashLedgerEntries: { none: { kind: 'SHOP_CUSTOMER_REFUND', reversedBy: null } } }, { updatedAt: { gt: new Date(Date.now() - 14 * 24 * 3600_000) } }] }, orderBy: { createdAt: 'asc' }, take: 200, select: caseView });
    return rows.map(shown);
  }

  /** The shop has the goods back. `restock` puts them back on sale (not for damaged or expired goods), once. */
  async received(user: Principal, rawId: string, key: unknown, body: unknown) {
    const id = text(rawId, 'caseId', 64), input = object(body, ['expectedVersion', 'restock', 'note']);
    const expectedVersion = integer(input.expectedVersion, 'expectedVersion', 1), note = input.note === undefined || input.note === null ? null : text(input.note, 'note', 1000);
    if (typeof input.restock !== 'boolean') throw new BadRequestException('restock must be true or false');
    if (user.role !== 'MERCHANT') throw new ForbiddenException();
    return this.mutations.run(user, key, `live:return:${id}:received`, body, async tx => {
      const row = await tx.liveReturnCase.findFirst({ where: { id, vendorOrder: { branch: branchScope(user) } }, select: { orderId: true } });
      if (!row) throw new NotFoundException();
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${row.orderId} FOR UPDATE`;
      const current = await tx.liveReturnCase.findUniqueOrThrow({ where: { id }, include: { vendorOrder: { include: { items: true } } } });
      if (current.state !== 'APPROVED' || current.version !== expectedVersion) throw new ConflictException('This return changed; refresh');
      const back = (current.items as Line[]).map(line => ({ productId: current.vendorOrder.items.find(row => row.id === line.orderItemId)?.productId ?? null, qty: line.qty }));
      const restocked = input.restock ? await putBack(tx, back) : 0;
      await tx.liveReturnCase.update({ where: { id }, data: { state: 'RECEIVED', version: expectedVersion + 1 } });
      await tx.liveReturnEvent.create({ data: { caseId: id, version: expectedVersion + 1, kind: input.restock ? 'SHOP_RECEIVED_RESTOCKED' : 'SHOP_RECEIVED_NOT_RESTOCKED', state: 'RECEIVED', note, actorId: user.id, actorRole: user.role } });
      await emitOrderNotice(tx, current.orderId, 'RETURN_UPDATED', `live-return:${id}:${expectedVersion + 1}`, current.vendorOrderId);
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'LIVE_RETURN_RECEIVED', entityKind: 'LiveReturnCase', entityId: id, detailJson: { restocked, note } } });
      return shown(await tx.liveReturnCase.findUniqueOrThrow({ where: { id }, select: caseView }));
    });
  }

  /**
   * D4: the shop hands the customer the goods value of a return it has back, in cash, and records it. The amount must be
   * the case's value exactly (the app shows it); anything else is a dispute for support, not a partial refund. The row
   * names the Rider who collected these goods only for the trail: it is not the Rider's cash. The customer confirms.
   */
  async refund(user: Principal, rawId: string, key: unknown, body: unknown) {
    const id = text(rawId, 'caseId', 64), input = object(body, ['amountPiasters', 'evidenceReference', 'note']);
    const amount = integer(input.amountPiasters, 'amountPiasters', 1);
    const evidence = input.evidenceReference === undefined || input.evidenceReference === null || input.evidenceReference === '' ? null : text(input.evidenceReference, 'evidenceReference', 120);
    const note = input.note === undefined || input.note === null || input.note === '' ? null : text(input.note, 'note', 500);
    if (user.role !== 'MERCHANT') throw new ForbiddenException();
    const operation = `live:return:${id}:refund`;
    return this.mutations.run(user, key, operation, body, async tx => {
      const row = await tx.liveReturnCase.findFirst({ where: { id, vendorOrder: { branch: branchScope(user) } }, select: { orderId: true } });
      if (!row) throw new NotFoundException();
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${row.orderId} FOR UPDATE`;
      const current = await tx.liveReturnCase.findUniqueOrThrow({ where: { id }, include: { vendorOrder: { select: { branchId: true } } } });
      if (current.state !== 'RECEIVED') throw new ConflictException('Refund the customer once the goods are back at the shop');
      if (amount !== current.goodsPiasters) throw new ConflictException('The refund is the value of the goods returned');
      const earlier = await tx.cashLedgerEntry.findMany({ where: { liveReturnCaseId: id, kind: 'SHOP_CUSTOMER_REFUND' }, select: { reversedBy: { select: { id: true } } } });
      if (earlier.some(e => !e.reversedBy)) throw new ConflictException('This refund is already recorded');
      const collected = await tx.cashLedgerEntry.findFirst({ where: { vendorOrderId: current.vendorOrderId, kind: 'CUSTOMER_GOODS_COLLECTION', reversedBy: null }, select: { riderId: true } });
      if (!collected) throw new ConflictException('These goods were not collected');
      const entry = await tx.cashLedgerEntry.create({ data: { kind: 'SHOP_CUSTOMER_REFUND', revision: earlier.length + 1, amountPiasters: amount, riderId: collected.riderId, orderId: current.orderId,
        vendorOrderId: current.vendorOrderId, branchId: current.vendorOrder.branchId, customerId: current.customerId, liveReturnCaseId: id,
        actorId: user.id, actorRole: user.role, evidenceReference: evidence, note, occurredAt: new Date(), idempotencyKey: createHash('sha256').update(`${user.id}:${String(key)}:${operation}`).digest('hex') } });
      // The shop does not pay commission on goods it took back.
      await settleReturnCommission(tx, user, current.vendorOrderId, createHash('sha256').update(`${user.id}:${String(key)}:${operation}:shop-commission`).digest('hex'));
      await emitOrderNotice(tx, current.orderId, 'RETURN_UPDATED', `live-return:${id}:refund:${entry.id}`, current.vendorOrderId);
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'LIVE_RETURN_REFUND_RECORDED', entityKind: 'LiveReturnCase', entityId: id, detailJson: { entryId: entry.id, amountPiasters: amount } } });
      return shown(await tx.liveReturnCase.findUniqueOrThrow({ where: { id }, select: caseView }));
    });
  }
}

const key = (r: AuthRequest) => r.headers['idempotency-key'];

@Controller('api/live')
class LiveReturnController {
  constructor(private readonly returns: LiveReturnService) {}
  @Get('orders/:id/returns') @Header('Cache-Control', 'no-store') options(@Req() r: AuthRequest, @Param('id') id: string) { return this.returns.options(r.principal, id); }
  @Post('orders/:id/returns') @Header('Cache-Control', 'no-store') request(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.returns.request(r.principal, id, key(r), b); }
  @Get('regions/:id/returns') @Header('Cache-Control', 'no-store') region(@Req() r: AuthRequest, @Param('id') id: string) { return this.returns.regionCases(r.principal, id); }
  @Post('returns/:id/decision') @Header('Cache-Control', 'no-store') decide(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.returns.decide(r.principal, id, key(r), b); }
  @Get('merchant/returns') @Header('Cache-Control', 'no-store') shop(@Req() r: AuthRequest) { return this.returns.shopCases(r.principal); }
  @Post('returns/:id/received') @Header('Cache-Control', 'no-store') received(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.returns.received(r.principal, id, key(r), b); }
  @Post('returns/:id/refund') @Header('Cache-Control', 'no-store') refund(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.returns.refund(r.principal, id, key(r), b); }
}

@Module({ controllers: [LiveReturnController], providers: [LiveReturnService, Mutations] })
export class LiveReturnModule {}
