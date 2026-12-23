import { BadRequestException, Controller, Get, Header, Injectable, Param, Query, Req } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, Principal } from '../identity/identity';
import { regionAdmin } from '../logistics/controls';
import { object } from '../validation';

/** Definitions live in docs/production/METRICS.md under the same ids. Change them together. */
export const metricIds = ['ordersPlaced', 'ordersDelivered', 'ordersCancelled', 'averageOrderValue', 'grossMerchandiseValue', 'deliveryFees', 'platformCommissionAccrued', 'commissionCollected', 'activeCustomers', 'returningCustomers', 'activeMerchants', 'cancellationReasons'] as const;
export const maxDays = 92;
const day = 86400000;
type Row = { d: string; m: string; n: bigint; s: bigint; s2: bigint };
type Distinct = { customers: bigint; customersPrev: bigint; merchants: bigint; merchantsPrev: bigint };
type Daily = { date: string; ordersPlaced: number; storeOrdersPlaced: number; ordersDelivered: number; ordersCancelled: number; placedGoods: bigint; grossMerchandiseValue: bigint; deliveryFees: bigint; commissionAccrued: bigint; commissionCollected: bigint };

/** Calendar date arithmetic on YYYY-MM-DD strings; Cairo days are whole calendar dates so UTC arithmetic is exact. */
export function parseDay(value: unknown, name: string): number {
  const match = typeof value === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null;
  if (!match) throw new BadRequestException(`Invalid ${name}`);
  const time = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (new Date(time).toISOString().slice(0, 10) !== value || Number(match[1]) < 2000) throw new BadRequestException(`Invalid ${name}`);
  return time;
}
const iso = (time: number) => new Date(time).toISOString().slice(0, 10);
const days = (from: number, to: number) => Array.from({ length: Math.round((to - from) / day) + 1 }, (_, n) => iso(from + n * day));
/** Integer piasters: a JS number when exactly representable, otherwise a string. */
export function safeMoney(value: bigint): number | string { return value >= BigInt(Number.MIN_SAFE_INTEGER) && value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : value.toString(); }
const empty = (date: string): Daily => ({ date, ordersPlaced: 0, storeOrdersPlaced: 0, ordersDelivered: 0, ordersCancelled: 0, placedGoods: 0n, grossMerchandiseValue: 0n, deliveryFees: 0n, commissionAccrued: 0n, commissionCollected: 0n });

@Injectable()
export class MetricsService {
  constructor(private readonly db: PrismaService) {}
  async metrics(user: Principal, region: string, raw: unknown) {
    await regionAdmin(this.db, user, region);
    const query = object(raw, ['from', 'to']), from = parseDay(query.from, 'from'), to = parseDay(query.to, 'to');
    if (from > to) throw new BadRequestException('from must not be after to');
    const length = Math.round((to - from) / day) + 1;
    if (length > maxDays) throw new BadRequestException(`At most ${maxDays} days`);
    const prevFrom = from - length * day, prevTo = from - day;
    const [start, end, prevStart] = [iso(from), iso(to + day), iso(prevFrom)];
    const rows = await this.db.$queryRaw<Row[]>`
      WITH b AS (SELECT (${prevStart}::date)::timestamp AT TIME ZONE 'Africa/Cairo' AS s, (${end}::date)::timestamp AT TIME ZONE 'Africa/Cairo' AS e),
      ledger AS (SELECT e.* FROM "CashLedgerEntry" e, b WHERE e."occurredAt" >= b.s AND e."occurredAt" < b.e AND e.kind IN ('RIDER_COMMISSION_ACCRUAL', 'RIDER_COMMISSION_PAYMENT')
        AND NOT EXISTS (SELECT 1 FROM "CashLedgerEntry" r WHERE r."reversalOfId" = e.id))
      SELECT to_char(o."createdAt" AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD') AS d, 'placed' AS m, count(*) AS n, COALESCE(sum(o."productsTotalPiasters"), 0)::bigint AS s, count(*) FILTER (WHERE o.kind = 'STORE') AS s2
        FROM "Order" o, b WHERE o."regionId" = ${region} AND NOT o."isSandbox" AND o.status <> 'DRAFT' AND o."createdAt" >= b.s AND o."createdAt" < b.e AND NOT EXISTS (SELECT 1 FROM "Ride" x WHERE x."orderId" = o.id) GROUP BY 1
      UNION ALL
      SELECT to_char(a."createdAt" AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD'), 'delivered', count(DISTINCT o.id), COALESCE(sum((a."detailJson"->>'goodsPiasters')::bigint), 0)::bigint,
          COALESCE(sum(CASE WHEN a.action = 'PARCEL_DELIVERED' THEN o."deliveryFeePiasters"::bigint ELSE (a."detailJson"->>'feePiasters')::bigint END), 0)::bigint
        FROM "AuditLog" a JOIN "Order" o ON o.id = a."entityId", b
        WHERE a.action IN ('LIVE_ORDER_DELIVERED', 'PARCEL_DELIVERED', 'PICKUP_COLLECTED_STATED_BY_SHOP') AND a."entityKind" = 'Order' AND a."createdAt" >= b.s AND a."createdAt" < b.e AND o."regionId" = ${region} AND NOT o."isSandbox" GROUP BY 1
      UNION ALL
      SELECT to_char(c.at AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD'), 'cancelled', count(*), 0::bigint, 0::bigint
        FROM (SELECT COALESCE((SELECT min(a."createdAt") FROM "AuditLog" a WHERE a."entityKind" = 'Order' AND a."entityId" = o.id AND a.action IN ('LIVE_ORDER_CANCELLATION', 'ORDER_CANCELLATION_REQUESTED')), o."updatedAt") AS at
          FROM "Order" o WHERE o."regionId" = ${region} AND NOT o."isSandbox" AND o.status = 'CANCELLED' AND NOT EXISTS (SELECT 1 FROM "Ride" x WHERE x."orderId" = o.id)) c, b WHERE c.at >= b.s AND c.at < b.e GROUP BY 1
      UNION ALL
      SELECT to_char(e."occurredAt" AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD'), 'accrued', count(*), COALESCE(sum(e."amountPiasters"), 0)::bigint, 0::bigint
        -- An order-anything delivery has no Order row: its commission names the AnythingOrder instead.
        FROM ledger e LEFT JOIN "Order" o ON o.id = e."orderId" LEFT JOIN "AnythingOrder" x ON x.id = e."anythingOrderId"
        WHERE e.kind = 'RIDER_COMMISSION_ACCRUAL' AND COALESCE(o."regionId", x."regionId") = ${region} AND o."isSandbox" IS NOT TRUE GROUP BY 1
      UNION ALL
      SELECT to_char(e."occurredAt" AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD'), 'collected', count(*), COALESCE(sum(e."amountPiasters"), 0)::bigint, 0::bigint
        FROM ledger e JOIN "Rider" r ON r.id = e."riderId" JOIN "CashLedgerAcknowledgement" k ON k."entryId" = e.id AND k.answer = 'CONFIRMED'
        WHERE e.kind = 'RIDER_COMMISSION_PAYMENT' AND r."regionId" = ${region} GROUP BY 1`;
    const [distinct] = await this.db.$queryRaw<Distinct[]>`
      WITH b AS (SELECT (${prevStart}::date)::timestamp AT TIME ZONE 'Africa/Cairo' AS ps, (${start}::date)::timestamp AT TIME ZONE 'Africa/Cairo' AS cs, (${end}::date)::timestamp AT TIME ZONE 'Africa/Cairo' AS e)
      SELECT count(DISTINCT o."customerId") FILTER (WHERE o."createdAt" >= b.cs) AS customers, count(DISTINCT o."customerId") FILTER (WHERE o."createdAt" < b.cs) AS "customersPrev",
        count(DISTINCT v."branchId") FILTER (WHERE o."createdAt" >= b.cs) AS merchants, count(DISTINCT v."branchId") FILTER (WHERE o."createdAt" < b.cs) AS "merchantsPrev"
      FROM "Order" o LEFT JOIN "VendorOrder" v ON v."orderId" = o.id, b
      WHERE o."regionId" = ${region} AND NOT o."isSandbox" AND o.status <> 'DRAFT' AND o."createdAt" >= b.ps AND o."createdAt" < b.e AND NOT EXISTS (SELECT 1 FROM "Ride" x WHERE x."orderId" = o.id)`;
    // Returning customers (retention): of this period's customers, those who also ordered in the period before it.
    const prePrev = iso(prevFrom - length * day);
    const [returning] = await this.db.$queryRaw<{ cur: bigint; prev: bigint }[]>`
      WITH b AS (SELECT (${prePrev}::date)::timestamp AT TIME ZONE 'Africa/Cairo' AS pps, (${prevStart}::date)::timestamp AT TIME ZONE 'Africa/Cairo' AS ps,
                        (${start}::date)::timestamp AT TIME ZONE 'Africa/Cairo' AS cs, (${end}::date)::timestamp AT TIME ZONE 'Africa/Cairo' AS e),
      c AS (SELECT DISTINCT o."customerId" AS id, CASE WHEN o."createdAt" >= b.cs THEN 2 WHEN o."createdAt" >= b.ps THEN 1 ELSE 0 END AS w
            FROM "Order" o, b WHERE o."regionId" = ${region} AND NOT o."isSandbox" AND o.status <> 'DRAFT' AND o."createdAt" >= b.pps AND o."createdAt" < b.e AND NOT EXISTS (SELECT 1 FROM "Ride" x WHERE x."orderId" = o.id))
      SELECT count(*) FILTER (WHERE w = 2 AND id IN (SELECT id FROM c WHERE w = 1)) AS cur, count(*) FILTER (WHERE w = 1 AND id IN (SELECT id FROM c WHERE w = 0)) AS prev FROM c`;
    const byDay = new Map<string, Daily>();
    for (const date of [...days(prevFrom, prevTo), ...days(from, to)]) byDay.set(date, empty(date));
    for (const row of rows) {
      const cell = byDay.get(row.d); if (!cell) continue;
      if (row.m === 'placed') { cell.ordersPlaced = Number(row.n); cell.placedGoods = row.s; cell.storeOrdersPlaced = Number(row.s2); }
      else if (row.m === 'delivered') { cell.ordersDelivered = Number(row.n); cell.grossMerchandiseValue = row.s; cell.deliveryFees = row.s2; }
      else if (row.m === 'cancelled') cell.ordersCancelled = Number(row.n);
      else if (row.m === 'accrued') cell.commissionAccrued = row.s;
      else if (row.m === 'collected') cell.commissionCollected = row.s;
    }
    const slice = (a: number, z: number) => days(a, z).map(date => byDay.get(date) as Daily);
    const [current, previous] = [slice(from, to), slice(prevFrom, prevTo)];
    const sum = (list: Daily[], pick: (row: Daily) => bigint) => list.reduce((total, row) => total + pick(row), 0n);
    const count = (list: Daily[], pick: (row: Daily) => number) => list.reduce((total, row) => total + pick(row), 0);
    // Goods per shop order: a parcel has no goods, so it is left out of both sides.
    const average = (list: Daily[]) => { const n = BigInt(count(list, row => row.storeOrdersPlaced)); return n === 0n ? null : Number((sum(list, row => row.placedGoods) * 2n + n) / (n * 2n)); };
    const metric = (definition: string, unit: 'count' | 'piasters', cur: number | string | null, prev: number | string | null, unavailable?: string) => ({ definition, unit, current: cur, previous: prev, ...(unavailable ? { unavailable } : {}) });
    const money = (pick: (row: Daily) => bigint) => [safeMoney(sum(current, pick)), safeMoney(sum(previous, pick))] as const;
    const [gmv, fees, accrued, collected] = [money(row => row.grossMerchandiseValue), money(row => row.deliveryFees), money(row => row.commissionAccrued), money(row => row.commissionCollected)];
    const noOrders = (list: Daily[]) => count(list, row => row.ordersPlaced) === 0;
    return {
      region, timeZone: 'Africa/Cairo', period: { from: iso(from), to: iso(to), days: length }, previousPeriod: { from: iso(prevFrom), to: iso(prevTo), days: length },
      metrics: {
        ordersPlaced: metric('ordersPlaced', 'count', count(current, r => r.ordersPlaced), count(previous, r => r.ordersPlaced)),
        ordersDelivered: metric('ordersDelivered', 'count', count(current, r => r.ordersDelivered), count(previous, r => r.ordersDelivered)),
        ordersCancelled: metric('ordersCancelled', 'count', count(current, r => r.ordersCancelled), count(previous, r => r.ordersCancelled)),
        averageOrderValue: metric('averageOrderValue', 'piasters', average(current), average(previous), noOrders(current) ? 'NO_ORDERS_IN_PERIOD' : undefined),
        grossMerchandiseValue: metric('grossMerchandiseValue', 'piasters', gmv[0], gmv[1]),
        deliveryFees: metric('deliveryFees', 'piasters', fees[0], fees[1]),
        platformCommissionAccrued: metric('platformCommissionAccrued', 'piasters', accrued[0], accrued[1]),
        commissionCollected: metric('commissionCollected', 'piasters', collected[0], collected[1]),
        activeCustomers: metric('activeCustomers', 'count', Number(distinct.customers), Number(distinct.customersPrev)),
        returningCustomers: metric('returningCustomers', 'count', Number(returning.cur), Number(returning.prev)),
        activeMerchants: metric('activeMerchants', 'count', Number(distinct.merchants), Number(distinct.merchantsPrev)),
        cancellationReasons: metric('cancellationReasons', 'count', null, null, 'FREE_TEXT_ONLY'),
      },
      series: { current: current.map(this.publicDay), previous: previous.map(this.publicDay) },
    };
  }
  private publicDay = (row: Daily) => ({ date: row.date, ordersPlaced: row.ordersPlaced, ordersDelivered: row.ordersDelivered, ordersCancelled: row.ordersCancelled,
    grossMerchandiseValuePiasters: safeMoney(row.grossMerchandiseValue), deliveryFeesPiasters: safeMoney(row.deliveryFees), commissionAccruedPiasters: safeMoney(row.commissionAccrued), commissionCollectedPiasters: safeMoney(row.commissionCollected) });
}

@Controller('api/admin/regions/:id')
export class MetricsController {
  constructor(private readonly metrics: MetricsService) {}
  @Get('metrics') @Header('Cache-Control', 'no-store') get(@Req() r: AuthRequest, @Param('id') id: string, @Query() q: unknown) { return this.metrics.metrics(r.principal, id, q); }
}
