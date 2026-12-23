import { BadRequestException, Controller, ForbiddenException, Get, Header, Injectable, Module, NotFoundException, Param, Query, Req } from '@nestjs/common';
import { Prisma, UserRole } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AttemptLimit, AuthRequest, Principal } from '../identity/identity';
import { object, text } from '../validation';

/**
 * Sales by branch, day, product category and product (V4 phase 5, F11.6, docs/production/MERCHANT_REPORTS.md).
 *
 * - What counts: shop orders that reached DELIVERED, by the day the customer placed the order (Africa/Cairo). Units
 *   are what is left on each line after removals; the amount is units × the unit price fixed at checkout, so it is the
 *   goods principal only. Delivery fees, commission, discounts and returns are never added to it.
 * - The category is the product's menu section (`Product.section`); a line whose product has none, or was removed, is
 *   "no section" (empty string).
 * - Returns (customer return cases opened in the period) and refunds (MERCHANT_GOODS_REFUND rows of the cash ledger
 *   recorded in the period, reversed rows left out) are listed apart and never subtracted from the sales.
 * - Who sees it: a merchant, for the branches they are a member of; staff (FINANCE, ADMIN, SUPER_ADMIN) for the branches
 *   of a region they belong to (SUPER_ADMIN: any region). Only staff also get the delivery fees and the commission fixed
 *   at checkout on the same delivered orders, as separate totals: they are the Rider's and the platform's, not the shop's.
 *   A problem the customer reports after the delivery (DISPUTED) moves no money, so the order still counts.
 * - Real and test orders are never mixed: `mode=LIVE` (default) or `mode=SANDBOX`.
 * - It is a report of what was sold, not a tax invoice and not a statement of money received (see the goods statement).
 */
const maxDays = 92, maxProducts = 500;
const staffRoles: UserRole[] = ['FINANCE', 'ADMIN', 'SUPER_ADMIN'];
type Branch = { id: string; label: string; vendor: { name: string } };
type Period = { from: string; to: string; days: number; mode: 'LIVE' | 'SANDBOX'; branchId: string | null };

function parsePeriod(query: unknown): Period {
  const input = object(query ?? {}, ['from', 'to', 'branchId', 'mode']);
  const day = (value: unknown, name: string) => {
    const raw = text(value, name, 10);
    if (!/^20\d{2}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(Date.parse(raw)) || new Date(raw).toISOString().slice(0, 10) !== raw) throw new BadRequestException(`Invalid ${name}`);
    return raw;
  };
  const from = day(input.from, 'from'), to = day(input.to, 'to'), days = (Date.parse(to) - Date.parse(from)) / 86400000 + 1;
  if (days < 1 || days > maxDays) throw new BadRequestException(`Choose between 1 and ${maxDays} days`);
  const mode = input.mode === undefined ? 'LIVE' : text(input.mode, 'mode', 7);
  if (mode !== 'LIVE' && mode !== 'SANDBOX') throw new BadRequestException('mode must be LIVE or SANDBOX');
  const branchId = input.branchId === undefined ? null : text(input.branchId, 'branchId', 64);
  return { from, to, days, mode, branchId };
}

@Injectable()
export class SalesReports {
  private readonly limit = new AttemptLimit('merchant:sales-report', 30, 'Too many reports; wait a minute');
  private readonly staffLimit = new AttemptLimit('staff:sales-report', 30, 'Too many reports; wait a minute');
  constructor(private readonly db: PrismaService) {}

  async read(user: Principal, query: unknown) {
    if (user.role !== 'MERCHANT') throw new ForbiddenException();
    const p = parsePeriod(query);
    await this.limit.hit(this.db, user.id);
    return this.db.$transaction(async tx => {
      const actor = await tx.user.findFirst({ where: { id: user.id, role: 'MERCHANT', isActive: true }, select: { id: true } });
      if (!actor) throw new ForbiddenException();
      const branches = await tx.vendorBranch.findMany({ where: { members: { some: { userId: user.id } }, ...(p.branchId ? { id: p.branchId } : {}) }, select: { id: true, label: true, vendor: { select: { name: true } } }, orderBy: { id: 'asc' } });
      if (p.branchId && !branches.length) throw new NotFoundException();
      const { range: _range, ...report } = await this.build(tx, branches, p);
      return report;
    }, { isolationLevel: 'RepeatableRead' });
  }

  /** The same report for staff, over the branches of one region they belong to, with the delivery fees and commission apart. */
  async readRegion(user: Principal, rawRegionId: string, query: unknown) {
    const regionId = text(rawRegionId, 'regionId', 64);
    if (!staffRoles.includes(user.role)) throw new ForbiddenException();
    const p = parsePeriod(query);
    await this.staffLimit.hit(this.db, user.id);
    return this.db.$transaction(async tx => {
      if (!await tx.user.findFirst({ where: { id: user.id, role: user.role, isActive: true }, select: { id: true } })) throw new ForbiddenException();
      if (user.role !== 'SUPER_ADMIN' && !await tx.regionMembership.findFirst({ where: { userId: user.id, regionId }, select: { userId: true } })) throw new NotFoundException();
      if (!await tx.region.findUnique({ where: { id: regionId }, select: { id: true } })) throw new NotFoundException();
      const branches = await tx.vendorBranch.findMany({ where: { regionId, ...(p.branchId ? { id: p.branchId } : {}) }, select: { id: true, label: true, vendor: { select: { name: true } } }, orderBy: { id: 'asc' } });
      if (p.branchId && !branches.length) throw new NotFoundException();
      const report = await this.build(tx, branches, p);
      // Whole orders, so only for the whole region: one order can hold several shops, and its fee is not split between them.
      let delivery: { orders: number; deliveryFeesPiasters: number; commissionPiasters: number } | null = null;
      if (!p.branchId) {
        const [row] = await tx.$queryRaw<{ orders: number; fees: bigint; commission: bigint }[]>`
          SELECT count(*)::int AS orders, COALESCE(sum(o."deliveryFeePiasters"), 0)::bigint AS fees, COALESCE(sum(o."commissionPiasters"), 0)::bigint AS commission
          FROM "Order" o WHERE o."regionId" = ${regionId} AND o.status IN ('DELIVERED', 'DISPUTED') AND o."isSandbox" = ${p.mode === 'SANDBOX'}
            AND o."createdAt" >= ${report.range.start} AND o."createdAt" < ${report.range.end}
            AND EXISTS (SELECT 1 FROM "VendorOrder" v WHERE v."orderId" = o.id AND v.status = 'DELIVERED')`;
        delivery = { orders: row.orders, deliveryFeesPiasters: Number(row.fees), commissionPiasters: Number(row.commission) };
      }
      const { range: _range, ...rest } = report;
      return { regionId, ...rest, delivery };
    }, { isolationLevel: 'RepeatableRead' });
  }

  private async build(tx: Prisma.TransactionClient, branches: Branch[], p: Period) {
    const ids = branches.map(b => b.id), sandbox = p.mode === 'SANDBOX', { from, to, days, mode } = p;
    const [range] = await tx.$queryRaw<{ start: Date; end: Date }[]>`SELECT ${from}::date::timestamp AT TIME ZONE 'Africa/Cairo' AS start, (${to}::date + 1)::timestamp AT TIME ZONE 'Africa/Cairo' AS "end"`;
    const scope = ids.length ? Prisma.sql`v."branchId" IN (${Prisma.join(ids)})` : Prisma.sql`false`;
    const where = Prisma.sql`v.status = 'DELIVERED' AND o."isSandbox" = ${sandbox} AND o."createdAt" >= ${range.start} AND o."createdAt" < ${range.end} AND ${scope}`;
    const units = Prisma.sql`GREATEST(i.qty - i."removedQty", 0)`;
    const byBranch = await tx.$queryRaw<{ branchId: string; orders: number; units: bigint; goods: bigint }[]>`
      SELECT v."branchId", count(DISTINCT v.id)::int AS orders, COALESCE(sum(${units}), 0)::bigint AS units, COALESCE(sum(${units} * i."unitPricePiasters"), 0)::bigint AS goods
      FROM "VendorOrder" v JOIN "Order" o ON o.id = v."orderId" LEFT JOIN "OrderItem" i ON i."vendorOrderId" = v.id
      WHERE ${where} GROUP BY v."branchId"`;
    const byDay = await tx.$queryRaw<{ day: string; orders: number; units: bigint; goods: bigint }[]>`
      SELECT to_char((o."createdAt" AT TIME ZONE 'Africa/Cairo')::date, 'YYYY-MM-DD') AS day, count(DISTINCT v.id)::int AS orders,
        COALESCE(sum(${units}), 0)::bigint AS units, COALESCE(sum(${units} * i."unitPricePiasters"), 0)::bigint AS goods
      FROM "VendorOrder" v JOIN "Order" o ON o.id = v."orderId" LEFT JOIN "OrderItem" i ON i."vendorOrderId" = v.id
      WHERE ${where} GROUP BY 1 ORDER BY 1`;
    const byCategory = await tx.$queryRaw<{ category: string; orders: number; units: bigint; goods: bigint }[]>`
      SELECT COALESCE(NULLIF(btrim(p.section), ''), '') AS category, count(DISTINCT v.id)::int AS orders, sum(${units})::bigint AS units, sum(${units} * i."unitPricePiasters")::bigint AS goods
      FROM "VendorOrder" v JOIN "Order" o ON o.id = v."orderId" JOIN "OrderItem" i ON i."vendorOrderId" = v.id LEFT JOIN "Product" p ON p.id = i."productId"
      WHERE ${where} AND ${units} > 0 GROUP BY 1 ORDER BY goods DESC, category`;
    const byProduct = await tx.$queryRaw<{ productId: string | null; name: string; branchId: string; orders: number; units: bigint; goods: bigint }[]>`
      SELECT i."productId", i."productNameSnapshot" AS name, v."branchId", count(DISTINCT v.id)::int AS orders,
        sum(${units})::bigint AS units, sum(${units} * i."unitPricePiasters")::bigint AS goods
      FROM "VendorOrder" v JOIN "Order" o ON o.id = v."orderId" JOIN "OrderItem" i ON i."vendorOrderId" = v.id
      WHERE ${where} AND ${units} > 0 GROUP BY i."productId", i."productNameSnapshot", v."branchId"
      ORDER BY goods DESC, name, i."productId" NULLS LAST LIMIT ${maxProducts + 1}`;
    // Returns opened in the period and refunds recorded in it, for the same branches: shown apart, never netted.
    const returnRows = await tx.$queryRaw<{ state: string; cases: number; goods: bigint }[]>`
      SELECT c.state, count(*)::int AS cases, COALESCE(sum(c."goodsPiasters"), 0)::bigint AS goods
      FROM "LiveReturnCase" c JOIN "VendorOrder" v ON v.id = c."vendorOrderId" JOIN "Order" o ON o.id = c."orderId"
      WHERE ${scope} AND o."isSandbox" = ${sandbox} AND c."createdAt" >= ${range.start} AND c."createdAt" < ${range.end} GROUP BY c.state`;
    const [refundRow] = sandbox ? [{ rows: 0, piasters: 0n }] : await tx.$queryRaw<{ rows: number; piasters: bigint }[]>`
      SELECT count(*)::int AS rows, COALESCE(sum(e."amountPiasters"), 0)::bigint AS piasters
      FROM "CashLedgerEntry" e JOIN "VendorOrder" v ON v.id = e."vendorOrderId"
      WHERE e.kind = 'MERCHANT_GOODS_REFUND' AND ${scope} AND e."occurredAt" >= ${range.start} AND e."occurredAt" < ${range.end}
        AND NOT EXISTS (SELECT 1 FROM "CashLedgerEntry" x WHERE x."reversalOfId" = e.id)`;
    const n = (value: bigint) => Number(value);
    const branchRows = branches.map(b => { const row = byBranch.find(r => r.branchId === b.id); return { branchId: b.id, branch: b.vendor.name === b.label ? b.label : `${b.vendor.name} • ${b.label}`, orders: row?.orders ?? 0, units: n(row?.units ?? 0n), goodsPiasters: n(row?.goods ?? 0n) }; });
    const state = (name: string) => { const r = returnRows.find(x => x.state === name); return { cases: r?.cases ?? 0, goodsPiasters: n(r?.goods ?? 0n) }; };
    return {
      range,
      from, to, dayCount: days, mode, currency: 'EGP', basis: 'ORDER_DAY_DELIVERED_GOODS',
      totals: { orders: branchRows.reduce((s, r) => s + r.orders, 0), units: branchRows.reduce((s, r) => s + r.units, 0), goodsPiasters: branchRows.reduce((s, r) => s + r.goodsPiasters, 0) },
      branches: branchRows,
      days: byDay.map(r => ({ day: r.day, orders: r.orders, units: n(r.units), goodsPiasters: n(r.goods) })),
      categories: byCategory.map(r => ({ category: r.category, orders: r.orders, units: n(r.units), goodsPiasters: n(r.goods) })),
      products: byProduct.slice(0, maxProducts).map(r => ({ productId: r.productId, name: r.name, branchId: r.branchId, orders: r.orders, units: n(r.units), goodsPiasters: n(r.goods) })),
      productsTruncated: byProduct.length > maxProducts,
      returns: { requested: state('REQUESTED'), approved: state('APPROVED'), received: state('RECEIVED'), refused: state('REFUSED') },
      refunds: { rows: refundRow.rows, refundedPiasters: n(refundRow.piasters) },
    };
  }

  /** The shop's products that are on sale and about to run out (stock at or below `threshold`, default 5). */
  async lowStock(user: Principal, query: unknown) {
    if (user.role !== 'MERCHANT') throw new ForbiddenException();
    const input = object(query ?? {}, ['threshold']);
    const threshold = input.threshold === undefined ? 5 : Number(text(input.threshold, 'threshold', 4));
    if (!Number.isSafeInteger(threshold) || threshold < 0 || threshold > 1000) throw new BadRequestException('threshold must be 0 to 1000');
    return this.db.product.findMany({ where: { isAvailable: true, stockQuantity: { lte: threshold }, branch: { members: { some: { userId: user.id } } } }, orderBy: [{ stockQuantity: 'asc' }, { name: 'asc' }], take: 50,
      select: { id: true, name: true, stockQuantity: true, isApproved: true, branchId: true, branch: { select: { label: true } } } });
  }
}

@Controller('api')
class SalesReportController {
  constructor(private readonly reports: SalesReports) {}
  @Get('merchant/sales-report') @Header('Cache-Control', 'no-store') read(@Req() r: AuthRequest, @Query() q: unknown) { return this.reports.read(r.principal, q); }
  @Get('admin/regions/:id/sales-report') @Header('Cache-Control', 'no-store') region(@Req() r: AuthRequest, @Param('id') id: string, @Query() q: unknown) { return this.reports.readRegion(r.principal, id, q); }
  @Get('merchant/low-stock') @Header('Cache-Control', 'no-store') lowStock(@Req() r: AuthRequest, @Query() q: unknown) { return this.reports.lowStock(r.principal, q); }
}

@Module({ controllers: [SalesReportController], providers: [SalesReports] })
export class SalesReportModule {}
