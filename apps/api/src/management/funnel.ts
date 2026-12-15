import { BadRequestException, Body, Controller, Get, Header, HttpCode, Injectable, Module, NotFoundException, Param, Post, Query, Req } from '@nestjs/common';
import { FunnelStep } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { activeBranch, currentCustomer } from '../commerce/access';
import { PrismaService } from '../database/prisma.service';
import { AttemptLimit, AuthRequest, Principal } from '../identity/identity';
import { regionAdmin } from '../logistics/controls';
import { object, text } from '../validation';
import { maxDays, parseDay } from './metrics';
import { serverGate, switchedOff } from './region-services';

/**
 * Order funnel (roadmap F13.13, docs/production/METRICS.md "Order funnel", PRIVACY.md "Order funnel").
 *
 * The customer app reports three steps (a shop opened, a product added to the cart, checkout opened). The API keeps only
 * a count per region, Cairo day and step: no user, device, session, shop or product is stored with it. To count each
 * customer at most once per step, region and day, it keeps a salted hash until the day is over; the day's random salt
 * is deleted with those hashes, after which nobody can tell whose they were. Orders placed and delivered come from the
 * order tables, as distinct customers per day, so all five steps count the same thing: customer-days.
 *
 * Only regions where real shop orders are open count (LIVE_COD_REGIONS, not switched off): sandbox browsing is not a funnel.
 */
export const funnelSteps = ['shopViewed', 'cartAdded', 'checkoutOpened', 'orderPlaced', 'orderDelivered'] as const;
type StepId = typeof funnelSteps[number];
const appSteps: Record<FunnelStep, StepId> = { SHOP_VIEWED: 'shopViewed', CART_ADDED: 'cartAdded', CHECKOUT_OPENED: 'checkoutOpened' };
const day = 86_400_000;
const iso = (time: number) => new Date(time).toISOString().slice(0, 10);

/** Today's Cairo calendar date, YYYY-MM-DD. */
export function cairoToday(now = new Date()): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now).map(p => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}
/**
 * Conversion from one step to the next in basis points (10000 = 100%), or null when the earlier step is zero.
 * B11 (1.0.0 QA): capped at 100%. A later step can count more customers than the one before it (an order placed from
 * "order again" or search without opening a shop page, an older app that sends no events, a delivery of an order placed
 * on an earlier day); such a step shows 100% and `aboveEarlier`, never "200%".
 */
export const conversionBps = (from: number, to: number): number | null => from === 0 ? null : Math.min(10_000, Math.round(to * 10_000 / from));

@Injectable()
export class FunnelService {
  /** 60 events a minute per customer: far above what a person does, low enough to stop a loop. */
  private readonly events = new AttemptLimit('funnel:customer', 60, 'Too many events');
  constructor(private readonly db: PrismaService) {}

  /** One app event. Answers 204 whether or not it was counted, so the app never waits on or learns from it. */
  async record(user: Principal, body: unknown): Promise<void> {
    await currentCustomer(this.db, user);
    const input = object(body, ['step', 'branchId']);
    const step = Object.keys(appSteps).find(s => s === input.step) as FunnelStep | undefined;
    if (!step) throw new BadRequestException('Unknown step');
    await this.events.hit(this.db, user.id);
    let regionId: string | null;
    if (step === 'CHECKOUT_OPENED') {
      if (input.branchId !== undefined) throw new BadRequestException('branchId is not used for this step');
      regionId = (await this.db.cart.findUnique({ where: { customerId: user.id }, select: { regionId: true } }))?.regionId ?? null;
    } else {
      // Only a shop a customer can actually open counts: an active branch of an active shop (no pharmacy) in an active
      // region. The region must also have shop orders open, checked below.
      const branch = await this.db.vendorBranch.findFirst({ where: { id: text(input.branchId, 'branchId', 64), ...activeBranch }, select: { regionId: true } });
      if (!branch) throw new NotFoundException();
      regionId = branch.regionId;
    }
    if (!regionId || !serverGate('SHOP_ORDERS', regionId).open || await switchedOff(this.db, regionId, 'SHOP_ORDERS')) return;
    const today = cairoToday(), salt = randomBytes(32).toString('hex');
    await this.db.$transaction(async tx => {
      // Yesterday's hashes and salt go first: from then on nobody can link a count to a customer.
      await tx.$executeRaw`DELETE FROM "FunnelSeen" WHERE "day" < ${today}::date`;
      await tx.$executeRaw`DELETE FROM "FunnelDaySalt" WHERE "day" < ${today}::date`;
      await tx.$executeRaw`INSERT INTO "FunnelDaySalt" ("day", "salt") VALUES (${today}::date, ${salt}) ON CONFLICT ("day") DO NOTHING`;
      const [row] = await tx.$queryRaw<{ salt: string }[]>`SELECT "salt" FROM "FunnelDaySalt" WHERE "day" = ${today}::date`;
      const hash = createHash('sha256').update(`${row.salt}\u0000${user.id}\u0000${regionId}\u0000${step}`).digest('hex');
      const fresh = await tx.$executeRaw`INSERT INTO "FunnelSeen" ("hash", "day") VALUES (${hash}, ${today}::date) ON CONFLICT ("hash") DO NOTHING`;
      if (fresh) await tx.$executeRaw`INSERT INTO "FunnelDailyCount" ("regionId", "day", "step", "count") VALUES (${regionId}, ${today}::date, ${step}::"FunnelStep", 1)
        ON CONFLICT ("regionId", "day", "step") DO UPDATE SET "count" = "FunnelDailyCount"."count" + 1`;
    });
  }

  /** The funnel of a region for a period of Cairo days, with the previous period of the same length. */
  async report(user: Principal, region: string, raw: unknown) {
    await regionAdmin(this.db, user, region);
    const query = object(raw, ['from', 'to']), from = parseDay(query.from, 'from'), to = parseDay(query.to, 'to');
    if (from > to) throw new BadRequestException('from must not be after to');
    const length = Math.round((to - from) / day) + 1;
    if (length > maxDays) throw new BadRequestException(`At most ${maxDays} days`);
    const prevFrom = from - length * day, [start, end] = [iso(prevFrom), iso(to + day)];
    const rows = await this.db.$queryRaw<{ d: string; m: string; n: bigint }[]>`
      WITH b AS (SELECT (${start}::date)::timestamp AT TIME ZONE 'Africa/Cairo' AS s, (${end}::date)::timestamp AT TIME ZONE 'Africa/Cairo' AS e)
      SELECT to_char(c."day", 'YYYY-MM-DD') AS d, c.step::text AS m, c."count"::bigint AS n FROM "FunnelDailyCount" c
        WHERE c."regionId" = ${region} AND c."day" >= ${start}::date AND c."day" < ${end}::date
      UNION ALL
      SELECT x.d, 'PLACED', count(*) FROM (SELECT DISTINCT o."customerId", to_char(o."createdAt" AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD') AS d
        FROM "Order" o, b WHERE o."regionId" = ${region} AND NOT o."isSandbox" AND o.kind = 'STORE' AND o.status <> 'DRAFT' AND o."createdAt" >= b.s AND o."createdAt" < b.e
          AND NOT EXISTS (SELECT 1 FROM "Ride" r WHERE r."orderId" = o.id)) x GROUP BY x.d
      UNION ALL
      SELECT x.d, 'DELIVERED', count(*) FROM (SELECT DISTINCT o."customerId", to_char(a."createdAt" AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD') AS d
        FROM "AuditLog" a JOIN "Order" o ON o.id = a."entityId", b
        WHERE a.action IN ('LIVE_ORDER_DELIVERED', 'PICKUP_COLLECTED_STATED_BY_SHOP') AND a."entityKind" = 'Order' AND a."createdAt" >= b.s AND a."createdAt" < b.e AND o."regionId" = ${region} AND NOT o."isSandbox" AND o.kind = 'STORE') x GROUP BY x.d`;
    const names: Record<string, StepId> = { ...appSteps, PLACED: 'orderPlaced', DELIVERED: 'orderDelivered' };
    const byDay = new Map<string, Record<StepId, number>>();
    const blank = () => Object.fromEntries(funnelSteps.map(s => [s, 0])) as Record<StepId, number>;
    for (let t = prevFrom; t <= to; t += day) byDay.set(iso(t), blank());
    for (const row of rows) { const cell = byDay.get(row.d), step = names[row.m]; if (cell && step) cell[step] += Number(row.n); }
    const total = (a: number, z: number) => { const sum = blank(); for (let t = a; t <= z; t += day) for (const s of funnelSteps) sum[s] += byDay.get(iso(t))![s]; return sum; };
    const view = (sum: Record<StepId, number>) => funnelSteps.map((step, i) => ({ step, count: sum[step], conversionBps: i === 0 ? null : conversionBps(sum[funnelSteps[i - 1]], sum[step]), aboveEarlier: i > 0 && sum[step] > sum[funnelSteps[i - 1]] }));
    const [current, previous] = [total(from, to), total(prevFrom, from - day)];
    return {
      region, timeZone: 'Africa/Cairo', unit: 'customerDays',
      period: { from: iso(from), to: iso(to), days: length }, previousPeriod: { from: iso(prevFrom), to: iso(from - day), days: length },
      steps: view(current), previousSteps: view(previous),
      overallBps: { current: conversionBps(current.shopViewed, current.orderDelivered), previous: conversionBps(previous.shopViewed, previous.orderDelivered) },
      series: [...byDay.entries()].filter(([date]) => date >= iso(from)).map(([date, counts]) => ({ date, ...counts })),
    };
  }
}

@Controller('api')
class FunnelController {
  constructor(private readonly funnel: FunnelService) {}
  @Post('funnel/events') @HttpCode(204) @Header('Cache-Control', 'no-store') record(@Req() r: AuthRequest, @Body() b: unknown) { return this.funnel.record(r.principal, b); }
  @Get('admin/regions/:id/funnel') @Header('Cache-Control', 'no-store') report(@Req() r: AuthRequest, @Param('id') id: string, @Query() q: unknown) { return this.funnel.report(r.principal, id, q); }
}

@Module({ controllers: [FunnelController], providers: [FunnelService] })
export class FunnelModule {}
