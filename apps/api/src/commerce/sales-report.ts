import { BadRequestException, Controller, ForbiddenException, Get, Header, Injectable, Module, NotFoundException, Query, Req } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AttemptLimit, AuthRequest, Principal } from '../identity/identity';
import { object, text } from '../validation';

/**
 * A merchant's sales by branch, day and product (V4 phase 5, docs/production/MERCHANT_REPORTS.md).
 *
 * - What counts: shop orders that reached DELIVERED, by the day the customer placed the order (Africa/Cairo). Units
 *   are what is left on each line after removals; the amount is units × the unit price fixed at checkout, so it is the
 *   goods principal only. Delivery fees, commission, discounts and returns opened later are not in it.
 * - Who sees it: a merchant, for the branches they are a member of, and nothing else.
 * - Real and test orders are never mixed: `mode=LIVE` (default) or `mode=SANDBOX`.
 * - It is a report of what was sold, not a tax invoice and not a statement of money received (see the goods statement).
 */
const maxDays = 92, maxProducts = 500;

@Injectable()
export class SalesReports {
  private readonly limit = new AttemptLimit('merchant:sales-report', 30, 'Too many reports; wait a minute');
  constructor(private readonly db: PrismaService) {}

  async read(user: Principal, query: unknown) {
    if (user.role !== 'MERCHANT') throw new ForbiddenException();
    const input = object(query ?? {}, ['from', 'to', 'branchId', 'mode']);
    const day = (value: unknown, name: string) => {
      const raw = text(value, name, 10);
      if (!/^20\d{2}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(Date.parse(raw)) || new Date(raw).toISOString().slice(0, 10) !== raw) throw new BadRequestException(`Invalid ${name}`);
      return raw;
    };
    const from = day(input.from, 'from'), to = day(input.to, 'to'), days = (Date.parse(to) - Date.parse(from)) / 86400000 + 1;
    if (days < 1 || days > maxDays) throw new BadRequestException(`Choose between 1 and ${maxDays} days`);
    const mode = input.mode === undefined ? 'LIVE' : text(input.mode, 'mode', 7);
    if (!['LIVE', 'SANDBOX'].includes(mode)) throw new BadRequestException('mode must be LIVE or SANDBOX');
    const branchId = input.branchId === undefined ? null : text(input.branchId, 'branchId', 64);
    await this.limit.hit(this.db, user.id);

    return this.db.$transaction(async tx => {
      const actor = await tx.user.findFirst({ where: { id: user.id, role: 'MERCHANT', isActive: true }, select: { id: true } });
      if (!actor) throw new ForbiddenException();
      const branches = await tx.vendorBranch.findMany({ where: { members: { some: { userId: user.id } }, ...(branchId ? { id: branchId } : {}) }, select: { id: true, label: true, vendor: { select: { name: true } } }, orderBy: { id: 'asc' } });
      if (branchId && !branches.length) throw new NotFoundException();
      const ids = branches.map(b => b.id), sandbox = mode === 'SANDBOX';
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
      const byProduct = await tx.$queryRaw<{ productId: string | null; name: string; branchId: string; orders: number; units: bigint; goods: bigint }[]>`
        SELECT i."productId", i."productNameSnapshot" AS name, v."branchId", count(DISTINCT v.id)::int AS orders,
          sum(${units})::bigint AS units, sum(${units} * i."unitPricePiasters")::bigint AS goods
        FROM "VendorOrder" v JOIN "Order" o ON o.id = v."orderId" JOIN "OrderItem" i ON i."vendorOrderId" = v.id
        WHERE ${where} AND ${units} > 0 GROUP BY i."productId", i."productNameSnapshot", v."branchId"
        ORDER BY goods DESC, name, i."productId" NULLS LAST LIMIT ${maxProducts + 1}`;
      const n = (value: bigint) => Number(value);
      const branchRows = branches.map(b => { const row = byBranch.find(r => r.branchId === b.id); return { branchId: b.id, branch: b.vendor.name === b.label ? b.label : `${b.vendor.name} • ${b.label}`, orders: row?.orders ?? 0, units: n(row?.units ?? 0n), goodsPiasters: n(row?.goods ?? 0n) }; });
      return {
        from, to, dayCount: days, mode, currency: 'EGP', basis: 'ORDER_DAY_DELIVERED_GOODS',
        totals: { orders: branchRows.reduce((s, r) => s + r.orders, 0), units: branchRows.reduce((s, r) => s + r.units, 0), goodsPiasters: branchRows.reduce((s, r) => s + r.goodsPiasters, 0) },
        branches: branchRows,
        days: byDay.map(r => ({ day: r.day, orders: r.orders, units: n(r.units), goodsPiasters: n(r.goods) })),
        products: byProduct.slice(0, maxProducts).map(r => ({ productId: r.productId, name: r.name, branchId: r.branchId, orders: r.orders, units: n(r.units), goodsPiasters: n(r.goods) })),
        productsTruncated: byProduct.length > maxProducts,
      };
    }, { isolationLevel: 'RepeatableRead' });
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
  @Get('merchant/low-stock') @Header('Cache-Control', 'no-store') lowStock(@Req() r: AuthRequest, @Query() q: unknown) { return this.reports.lowStock(r.principal, q); }
}

@Module({ controllers: [SalesReportController], providers: [SalesReports] })
export class SalesReportModule {}
