import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import { Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { integer, object, text } from '../validation';
import { custodyCairo } from '../finance/custody-history';
import { assertSandboxFinance } from '../finance/gate';

type Db = Prisma.TransactionClient;
export type SettlementActor = Principal & Readonly<{ sessionId: string }>;
type Audience = 'STAFF' | 'RIDER' | 'MERCHANT';
const roles: Record<Audience, readonly string[]> = { STAFF: ['FINANCE', 'ADMIN', 'SUPER_ADMIN'], RIDER: ['RIDER'], MERCHANT: ['MERCHANT'] };
const flags = { isSandbox: true, realMoneyMoved: false, payoutCreated: false, providerRequestSent: false } as const;
const pageSize = 20;
export const paymentMethods = ['CASH', 'INSTAPAY', 'VODAFONE_CASH'] as const;
export const adjustmentReasons = ['CANCELLED_AFTER_DELIVERY', 'DELIVERY_PROBLEM', 'WRONG_FEE', 'COMPENSATION', 'OTHER'] as const;
/** Which earlier item each answer closes. The database guard enforces the same. */
const answers: Record<string, string> = { PAYMENT_CONFIRMED: 'RIDER_DECLARED_PAYMENT', PAYMENT_REJECTED: 'RIDER_DECLARED_PAYMENT', ADJUSTMENT_APPROVED: 'ADJUSTMENT_PROPOSED', ADJUSTMENT_REJECTED: 'ADJUSTMENT_PROPOSED', DISPUTE_ANSWERED: 'RIDER_DISPUTED' };
const include = { events: { orderBy: { version: 'asc' } }, rider: { select: { vehicleType: true } }, riderUser: { select: { displayName: true } } } satisfies Prisma.SandboxSettlementInclude;
type Row = Prisma.SandboxSettlementGetPayload<{ include: typeof include }>;
type Event = Row['events'][number];
type Unsettled = { completionId: string; orderId: string; vehicleType: string; tariffVersion: number; commissionBps: number; deliveryFeePiasters: number; commissionPiasters: number; goodsPiasters: number; vendorCount: number; deliveredAt: Date };

/** Amounts derived from append-only events, never stored as a mutable balance. */
export function settlementProjection(commissionPiasters: number, events: readonly Pick<Event, 'version' | 'kind' | 'answersVersion' | 'amountPiasters'>[]) {
  const answered = new Set(events.map(event => event.answersVersion).filter(version => version !== null));
  const open = (kind: string) => events.filter(event => event.kind === kind && !answered.has(event.version));
  const sum = (rows: readonly { amountPiasters: number | null }[]) => rows.reduce((total, row) => total + (row.amountPiasters ?? 0), 0);
  const adjustments = sum(events.filter(event => event.kind === 'ADJUSTMENT_APPROVED')), paid = sum(events.filter(event => event.kind === 'PAYMENT_CONFIRMED'));
  const balance = commissionPiasters + adjustments - paid, waiting = sum(open('RIDER_DECLARED_PAYMENT'));
  const state = open('RIDER_DISPUTED').length ? 'DISPUTED' : open('RIDER_DECLARED_PAYMENT').length || open('ADJUSTMENT_PROPOSED').length ? 'IN_REVIEW' : balance > 0 ? paid > 0 ? 'PARTIALLY_PAID' : 'DUE' : balance < 0 ? 'RIDER_CREDIT' : 'SETTLED';
  return { adjustmentsPiasters: adjustments, paidPiasters: paid, balancePiasters: balance, waitingPiasters: waiting, state };
}

@Injectable()
export class SettlementService {
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations) {}

  private gate(write = false) {
    assertSandboxFinance(write);
    if (process.env.SANDBOX_SETTLEMENTS_ENABLED !== 'true' || (write && process.env.SANDBOX_SETTLEMENTS_WRITES_ENABLED !== 'true')) throw new ServiceUnavailableException('Owned synthetic settlements disabled');
  }
  private async authority(db: Db, user: SettlementActor, audience: Audience, write = false) {
    this.gate(write);
    if (!roles[audience].includes(user.role)) throw new ForbiddenException();
    const [row] = await db.$queryRaw<{ owned: boolean; current: boolean }[]>`SELECT sandbox_custody_owned_schema() AS owned,
      EXISTS(SELECT 1 FROM "User" u JOIN "AuthSession" s ON s."userId"=u.id WHERE u.id=${user.id} AND u.role::text=${user.role} AND u."isActive" AND s.id=${user.sessionId} AND s."expiresAt">statement_timestamp()) AS current`;
    if (!row?.owned) throw new ServiceUnavailableException('Owned synthetic settlement context required');
    if (!row.current) throw new NotFoundException();
  }
  private regions(user: Principal): Prisma.RegionWhereInput { return user.role === 'SUPER_ADMIN' ? {} : { members: { some: { userId: user.id } } }; }
  private async region(db: Db, user: Principal, raw: unknown) {
    const id = text(raw, 'regionId', 64);
    if (!await db.region.findFirst({ where: { AND: [{ id }, this.regions(user)] }, select: { id: true } })) throw new NotFoundException();
    return id;
  }
  private scope(user: Principal, audience: Audience): Prisma.SandboxSettlementWhereInput { return audience === 'RIDER' ? { riderUserId: user.id } : { region: this.regions(user) }; }
  private writes() { return process.env.FINANCE_SANDBOX_WRITES_ENABLED === 'true' && process.env.SANDBOX_SETTLEMENTS_WRITES_ENABLED === 'true'; }
  /** A consistent read whose reader is still authorized when it ends. */
  private async read<T>(user: SettlementActor, audience: Audience, work: (tx: Db) => Promise<T>) {
    await this.authority(this.db, user, audience);
    const result = await this.db.$transaction(async tx => { await this.authority(tx, user, audience); return work(tx); }, { isolationLevel: 'RepeatableRead' });
    await this.authority(this.db, user, audience);
    return result;
  }
  private refused(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError && (['P2002', 'P2003', 'P2004'].includes(error.code) || (error.code === 'P2010' && ['P0001', '22003', '23514', '23505'].includes(String(error.meta?.code))))) throw new ConflictException('Settlement changed; refresh');
    if (error instanceof Prisma.PrismaClientUnknownRequestError && /P0001|23514/.test(error.message)) throw new ConflictException('Settlement changed; refresh');
    throw error;
  }
  private async write(user: SettlementActor, audience: Audience, key: unknown, operation: string, body: unknown, work: (tx: Db) => Promise<unknown>) {
    const result = await this.mutations.run(user, key, operation, body, async tx => {
      await this.authority(tx, user, audience, true);
      await tx.$queryRaw`SELECT id FROM "AuthSession" WHERE id=${user.sessionId} AND "userId"=${user.id} FOR SHARE`;
      return work(tx);
    }).catch(error => this.refused(error));
    try { await this.authority(this.db, user, audience, true); } catch { throw new ServiceUnavailableException('Result withheld; retry the same command after signing in'); }
    return result;
  }

  private dto(row: Row, user: Principal, audience: Audience) {
    const commission = Number(row.commissionPiasters), fees = Number(row.deliveryFeePiasters), money = settlementProjection(commission, row.events);
    const answered = new Set(row.events.map(event => event.answersVersion)), staff = audience === 'STAFF', writes = this.writes();
    const rider = !writes || staff ? [] : [...(money.balancePiasters - money.waitingPiasters > 0 ? ['RIDER_DECLARED_PAYMENT'] : []), ...(money.state === 'DISPUTED' ? [] : ['RIDER_DISPUTED'])];
    return {
      id: row.id, cycle: row.cycle, closeKind: row.closeKind, version: row.events.length, currency: 'EGP',
      periodStart: row.periodStart.toISOString(), periodEnd: row.periodEnd.toISOString(), periodStartCairo: custodyCairo(row.periodStart), periodEndCairo: custodyCairo(row.periodEnd), closedAtCairo: custodyCairo(row.occurredAt),
      deliveries: row.deliveries, deliveryFeePiasters: fees, commissionPiasters: commission, riderEarningsPiasters: fees - commission, goodsPiasters: Number(row.goodsPiasters), ...money,
      ...(staff ? { riderId: row.riderId, riderName: row.riderUser.displayName, vehicleType: row.rider.vehicleType, regionId: row.regionId, note: row.note } : {}),
      actions: staff ? writes && !row.events.some(event => event.kind === 'ADJUSTMENT_PROPOSED' && !answered.has(event.version)) ? ['ADJUSTMENT_PROPOSED'] : [] : rider,
      events: row.events.map(event => {
        const open = event.kind in { RIDER_DECLARED_PAYMENT: 1, ADJUSTMENT_PROPOSED: 1, RIDER_DISPUTED: 1 } && !answered.has(event.version);
        // Two people are needed before commission can change.
        const own = event.actorId === user.id;
        return { version: event.version, kind: event.kind, answersVersion: event.answersVersion, amountPiasters: event.amountPiasters, reason: event.reason, note: staff || event.kind !== 'CLOSED' ? event.note : null, byMe: own, open,
          actions: staff && writes && open ? Object.keys(answers).filter(kind => answers[kind] === event.kind && !(kind === 'ADJUSTMENT_APPROVED' && own) && !(kind === 'PAYMENT_CONFIRMED' && (event.amountPiasters ?? 0) > money.balancePiasters)) : [],
          occurredAt: event.occurredAt.toISOString(), occurredAtCairo: custodyCairo(event.occurredAt) };
      }), ...flags,
    };
  }

  async capabilities(user: SettlementActor, query: unknown) {
    object(query, []);
    const audience = (Object.keys(roles) as Audience[]).find(key => roles[key].includes(user.role));
    if (!audience) throw new ForbiddenException();
    let enabled = true;
    try { await this.authority(this.db, user, audience); } catch (error) { if (!(error instanceof ServiceUnavailableException)) throw error; enabled = false; }
    return { protocolVersion: 1, enabled, writesEnabled: enabled && this.writes() && audience !== 'MERCHANT', ...flags };
  }

  async list(user: SettlementActor, audience: 'STAFF' | 'RIDER', query: unknown) {
    const input = object(query, ['before', ...(audience === 'STAFF' ? ['regionId', 'view'] : [])]);
    const before = input.before === undefined ? undefined : text(input.before, 'before', 64), view = input.view ?? 'ALL';
    if (view !== 'OPEN' && view !== 'ALL') throw new BadRequestException('Invalid view');
    return this.read(user, audience, async tx => {
      const scope: Prisma.SandboxSettlementWhereInput = { AND: [this.scope(user, audience), audience === 'STAFF' ? { regionId: await this.region(tx, user, input.regionId) } : {}] };
      const cursor = before ? await tx.sandboxSettlement.findFirst({ where: { AND: [{ id: before }, scope] }, select: { id: true, occurredAt: true } }) : null;
      if (before && !cursor) throw new NotFoundException();
      const open = view === 'OPEN' ? (await tx.$queryRaw<{ id: string }[]>`SELECT s.id FROM "SandboxSettlement" s WHERE s."regionId"=${input.regionId as string} AND (sandbox_settlement_balance(s.id)<>0
        OR EXISTS(SELECT 1 FROM "SandboxSettlementEvent" e WHERE e."settlementId"=s.id AND e.kind IN ('RIDER_DECLARED_PAYMENT','ADJUSTMENT_PROPOSED','RIDER_DISPUTED') AND NOT EXISTS(SELECT 1 FROM "SandboxSettlementEvent" a WHERE a."settlementId"=s.id AND a."answersVersion"=e.version)))`).map(row => row.id) : null;
      const rows = await tx.sandboxSettlement.findMany({ where: { AND: [scope, open ? { id: { in: open } } : {}, cursor ? { OR: [{ occurredAt: { lt: cursor.occurredAt } }, { occurredAt: cursor.occurredAt, id: { lt: cursor.id } }] } : {}] }, orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], take: pageSize + 1, include });
      return { items: rows.slice(0, pageSize).map(row => this.dto(row, user, audience)), nextBefore: rows.length > pageSize ? rows[pageSize - 1].id : null, ...flags };
    });
  }

  async detail(user: SettlementActor, audience: 'STAFF' | 'RIDER', rawId: string, query: unknown) {
    const id = text(rawId, 'settlementId', 64), input = object(query, ['after']), after = input.after === undefined ? undefined : text(input.after, 'after', 64);
    return this.read(user, audience, async tx => {
      const row = await tx.sandboxSettlement.findFirst({ where: { AND: [{ id }, this.scope(user, audience)] }, include });
      if (!row) throw new NotFoundException();
      const cursor = after ? await tx.sandboxSettlementLine.findFirst({ where: { settlementId: id, completionId: after } }) : null;
      if (after && !cursor) throw new NotFoundException();
      const lines = await tx.sandboxSettlementLine.findMany({ where: { settlementId: id, ...(cursor ? { OR: [{ deliveredAt: { gt: cursor.deliveredAt } }, { deliveredAt: cursor.deliveredAt, completionId: { gt: cursor.completionId } }] } : {}) }, orderBy: [{ deliveredAt: 'asc' }, { completionId: 'asc' }], take: pageSize + 1 });
      return { settlement: this.dto(row, user, audience), lines: lines.slice(0, pageSize).map(line => this.line(line)), nextAfter: lines.length > pageSize ? lines[pageSize - 1].completionId : null, ...flags };
    });
  }
  private line(row: Unsettled) {
    return { deliveryId: row.completionId, orderId: row.orderId, vehicleType: row.vehicleType, tariffVersion: row.tariffVersion, commissionBps: row.commissionBps, deliveryFeePiasters: row.deliveryFeePiasters, commissionPiasters: row.commissionPiasters, riderEarningsPiasters: row.deliveryFeePiasters - row.commissionPiasters, goodsPiasters: row.goodsPiasters, vendorCount: row.vendorCount, deliveredAt: row.deliveredAt.toISOString(), deliveredAtCairo: custodyCairo(row.deliveredAt) };
  }

  /** Deliveries not in any statement yet, and the exact next period. */
  private async next(tx: Db, riderId: string) {
    const [period] = await tx.$queryRaw<{ periodStart: Date; periodEnd: Date; now: Date }[]>`SELECT "periodStart","periodEnd",transaction_timestamp()::timestamptz(3) AS now FROM sandbox_settlement_next(${riderId})`;
    if (!period) return null;
    const rows = await tx.$queryRaw<Unsettled[]>`SELECT * FROM sandbox_settlement_unsettled(${riderId}) WHERE "deliveredAt"<${period.periodEnd} ORDER BY "deliveredAt","completionId"`;
    const total = (key: 'deliveryFeePiasters' | 'commissionPiasters' | 'goodsPiasters') => rows.reduce((sum, row) => sum + row[key], 0);
    return { period, rows, ended: period.periodEnd <= period.now, totals: { deliveries: rows.length, deliveryFeePiasters: total('deliveryFeePiasters'), commissionPiasters: total('commissionPiasters'), goodsPiasters: total('goodsPiasters') } };
  }
  private accrual(value: NonNullable<Awaited<ReturnType<SettlementService['next']>>>, cycle: string) {
    return { cycle, currency: 'EGP', periodStart: value.period.periodStart.toISOString(), periodEnd: value.period.periodEnd.toISOString(), periodStartCairo: custodyCairo(value.period.periodStart), periodEndCairo: custodyCairo(value.period.periodEnd), periodEnded: value.ended, ...value.totals, riderEarningsPiasters: value.totals.deliveryFeePiasters - value.totals.commissionPiasters };
  }
  async current(user: SettlementActor, query: unknown) {
    object(query, []);
    return this.read(user, 'RIDER', async tx => {
      const rider = await tx.rider.findUnique({ where: { userId: user.id }, select: { id: true, settlementCycle: true } });
      if (!rider) throw new NotFoundException();
      const value = await this.next(tx, rider.id);
      return { cycle: rider.settlementCycle, accrual: value ? { ...this.accrual(value, rider.settlementCycle), lines: value.rows.slice(-pageSize).reverse().map(row => this.line(row)) } : null, ...flags };
    });
  }
  async due(user: SettlementActor, query: unknown) {
    const input = object(query, ['regionId']);
    return this.read(user, 'STAFF', async tx => {
      const regionId = await this.region(tx, user, input.regionId);
      const riders = await tx.rider.findMany({ where: { regionId, deliveryCompletions: { some: { settlementLine: null } } }, orderBy: { id: 'asc' }, take: 101, select: { id: true, vehicleType: true, settlementCycle: true, user: { select: { displayName: true } } } });
      const items = [];
      for (const rider of riders.slice(0, 100)) {
        const value = await this.next(tx, rider.id);
        if (value) items.push({ riderId: rider.id, riderName: rider.user.displayName, vehicleType: rider.vehicleType, ...this.accrual(value, rider.settlementCycle) });
      }
      return { items, truncated: riders.length > 100, canClose: this.writes(), ...flags };
    });
  }

  async close(user: SettlementActor, key: unknown, body: unknown) {
    await this.authority(this.db, user, 'STAFF', true);
    const input = object(body, ['riderId', 'closeKind', 'expectedDeliveries', 'expectedCommissionPiasters', 'note', 'confirm']);
    const riderId = text(input.riderId, 'riderId', 64), deliveries = integer(input.expectedDeliveries, 'expectedDeliveries', 1), commission = integer(input.expectedCommissionPiasters, 'expectedCommissionPiasters');
    const closeKind = input.closeKind, note = input.note === undefined ? null : text(input.note, 'note', 500);
    if (closeKind !== 'SCHEDULED' && closeKind !== 'EARLY') throw new BadRequestException('Invalid closeKind');
    if (input.confirm !== true) throw new BadRequestException('Explicit confirmation required');
    if (closeKind === 'EARLY' && !note) throw new BadRequestException('Early close requires a note');
    return this.write(user, 'STAFF', key, `settlement:close:${riderId}`, body, async tx => {
      const [locked] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Rider" WHERE id=${riderId} FOR UPDATE`;
      const rider = locked && await tx.rider.findFirst({ where: { id: riderId, region: this.regions(user) }, select: { userId: true, regionId: true, settlementCycle: true } });
      if (!rider) throw new NotFoundException();
      const value = await this.next(tx, riderId);
      if (!value || (closeKind === 'SCHEDULED') !== value.ended) throw new ConflictException(value?.ended ? 'Period already ended; close it normally' : 'Period has not ended');
      const rows = closeKind === 'SCHEDULED' ? value.rows : value.rows.filter(row => row.deliveredAt < value.period.now);
      const sum = (pick: (row: Unsettled) => number) => rows.reduce((total, row) => total + pick(row), 0);
      if (rows.length !== deliveries || sum(row => row.commissionPiasters) !== commission) throw new ConflictException('Deliveries changed; refresh');
      const id = randomUUID();
      await tx.sandboxSettlement.create({ data: { id, riderId, riderUserId: rider.userId, regionId: rider.regionId, cycle: rider.settlementCycle, closeKind, periodStart: value.period.periodStart, periodEnd: closeKind === 'SCHEDULED' ? value.period.periodEnd : value.period.now, deliveries, deliveryFeePiasters: sum(row => row.deliveryFeePiasters), commissionPiasters: commission, goodsPiasters: sum(row => row.goodsPiasters), note, closedById: user.id, closedByRole: user.role } });
      await tx.sandboxSettlementLine.createMany({ data: rows.map(row => ({ ...row, settlementId: id })) });
      await tx.sandboxSettlementEvent.create({ data: { id: randomUUID(), settlementId: id, version: 1, kind: 'CLOSED', note, actorId: user.id, actorRole: user.role } });
      return this.dto(await tx.sandboxSettlement.findUniqueOrThrow({ where: { id }, include }), user, 'STAFF');
    });
  }

  async act(user: SettlementActor, audience: 'STAFF' | 'RIDER', rawId: string, key: unknown, body: unknown) {
    const id = text(rawId, 'settlementId', 64);
    await this.authority(this.db, user, audience, true);
    const input = object(body, ['expectedVersion', 'action', 'answersVersion', 'amountPiasters', 'reason', 'note', 'confirm']);
    const version = integer(input.expectedVersion, 'expectedVersion', 1), kind = text(input.action, 'action', 40), note = input.note === undefined ? null : text(input.note, 'note', 500);
    if (input.confirm !== true) throw new BadRequestException('Explicit confirmation required');
    if (!(audience === 'RIDER' ? ['RIDER_DECLARED_PAYMENT', 'RIDER_DISPUTED'] : ['ADJUSTMENT_PROPOSED', ...Object.keys(answers)]).includes(kind)) throw new BadRequestException('Invalid action');
    const answersVersion = kind in answers ? integer(input.answersVersion, 'answersVersion', 1) : null;
    if (answersVersion === null && input.answersVersion !== undefined) throw new BadRequestException('Unexpected answersVersion');
    // Confirming copies the declared amount on the server; nobody retypes it.
    const typed = kind === 'RIDER_DECLARED_PAYMENT' || kind === 'ADJUSTMENT_PROPOSED';
    if (!typed && (input.amountPiasters !== undefined || input.reason !== undefined)) throw new BadRequestException('Unexpected amount or reason');
    let amount: number | null = null, reason: string | null = null;
    if (typed) {
      const allowed: readonly string[] = kind === 'RIDER_DECLARED_PAYMENT' ? paymentMethods : adjustmentReasons;
      reason = text(input.reason, 'reason', 40);
      if (!allowed.includes(reason)) throw new BadRequestException('Invalid reason');
      amount = integer(input.amountPiasters, 'amountPiasters', kind === 'RIDER_DECLARED_PAYMENT' ? 1 : -2147483647);
      if (amount === 0) throw new BadRequestException('Invalid amountPiasters');
    }
    if (note === null && !['RIDER_DECLARED_PAYMENT', 'PAYMENT_CONFIRMED', 'ADJUSTMENT_APPROVED'].includes(kind)) throw new BadRequestException('A note is required');
    return this.write(user, audience, key, `settlement:${id}:event`, body, async tx => {
      const row = await tx.sandboxSettlement.findFirst({ where: { AND: [{ id }, this.scope(user, audience)] }, include });
      if (!row) throw new NotFoundException();
      if (row.events.length !== version) throw new ConflictException('Settlement changed; refresh');
      if (kind === 'PAYMENT_CONFIRMED' || kind === 'ADJUSTMENT_APPROVED') amount = row.events.find(event => event.version === answersVersion)?.amountPiasters ?? null;
      await tx.sandboxSettlementEvent.create({ data: { id: randomUUID(), settlementId: id, version: version + 1, kind, answersVersion, amountPiasters: amount, reason, note, actorId: user.id, actorRole: user.role } });
      return this.dto(await tx.sandboxSettlement.findUniqueOrThrow({ where: { id }, include }), user, audience);
    });
  }

  /** Cairo calendar days, both included. */
  private async window(tx: Db, input: Record<string, unknown>) {
    const day = (value: unknown, name: string) => { const raw = text(value, name, 10); if (!/^20\d{2}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(Date.parse(raw)) || new Date(raw).toISOString().slice(0, 10) !== raw) throw new BadRequestException(`Invalid ${name}`); return raw; };
    const from = day(input.from, 'from'), to = day(input.to, 'to'), days = (Date.parse(to) - Date.parse(from)) / 86400000 + 1;
    if (days < 1 || days > 92) throw new BadRequestException('Choose between 1 and 92 days');
    const [row] = await tx.$queryRaw<{ start: Date; end: Date }[]>`SELECT ${from}::date::timestamp AT TIME ZONE 'Africa/Cairo' AS start,(${to}::date+1)::timestamp AT TIME ZONE 'Africa/Cairo' AS end`;
    return { from, to, days, start: row.start, end: row.end };
  }
  /** Goods money per branch. It is a separate obligation from commission. */
  private branches(tx: Db, start: Date, end: Date, filter: Prisma.Sql) {
    return tx.$queryRaw<{ branchId: string; vendorName: string; branchLabel: string; orders: number; goodsPiasters: bigint; receivedPiasters: bigint; returnedPiasters: bigint; openReturns: number; held: boolean }[]>`
      SELECT b.id AS "branchId",m.name AS "vendorName",b.label AS "branchLabel",count(*)::int AS orders,sum(v."itemTotalPiasters")::bigint AS "goodsPiasters",
       COALESCE(sum(paid.amount),0)::bigint AS "receivedPiasters",COALESCE(sum(r.goods) FILTER (WHERE r.state IN ('CLOSED_RETURNED','CLOSED_ACCEPTED')),0)::bigint AS "returnedPiasters",
       count(r.state) FILTER (WHERE r.state NOT LIKE 'CLOSED\_%')::int AS "openReturns",COALESCE(bool_or(paid.corrected),false) AS held
      FROM "SandboxDeliveryCompletion" c JOIN "VendorOrder" v ON v."orderId"=c."orderId" JOIN "VendorBranch" b ON b.id=v."branchId" JOIN "Vendor" m ON m.id=b."vendorId"
      LEFT JOIN LATERAL (SELECT sum(t."amountPiasters") FILTER (WHERE reversal.id IS NULL) AS amount,bool_or(reversal.id IS NOT NULL) AS corrected FROM "SandboxFundingIntent" i JOIN "SandboxFundingTransfer" t ON t."intentId"=i.id AND t.flow LIKE '%\_TO\_MERCHANT'
        LEFT JOIN "SandboxFinancialJournal" j ON j."transferId"=t.id LEFT JOIN "SandboxFinancialJournal" reversal ON reversal."reversalOfId"=j.id WHERE i."vendorOrderId"=v.id) paid ON true
      LEFT JOIN LATERAL (SELECT rc."goodsPiasters" AS goods,sandbox_return_state(rc.id) AS state FROM "SandboxReturnCase" rc WHERE rc."vendorOrderId"=v.id) r ON true
      WHERE c."occurredAt">=${start} AND c."occurredAt"<${end} AND ${filter} GROUP BY b.id,m.name,b.label ORDER BY m.name,b.label,b.id LIMIT 500`;
  }
  private branch(row: Awaited<ReturnType<SettlementService['branches']>>[number]) {
    const goods = Number(row.goodsPiasters), received = Number(row.receivedPiasters);
    // A corrected transfer needs a person; no balance is guessed for it.
    return { branchId: row.branchId, vendorName: row.vendorName, branchLabel: row.branchLabel, orders: row.orders, goodsPiasters: goods, receivedPiasters: row.held ? null : received, duePiasters: row.held ? null : goods - received, reconciliationHold: row.held, returnedPiasters: Number(row.returnedPiasters), openReturns: row.openReturns };
  }
  async report(user: SettlementActor, query: unknown) {
    const input = object(query, ['regionId', 'from', 'to']);
    return this.read(user, 'STAFF', async tx => {
      const regionId = await this.region(tx, user, input.regionId), { start, end, ...range } = await this.window(tx, input);
      const vehicles = await tx.$queryRaw<{ vehicleType: string; deliveries: number; vendorOrders: number; fee: bigint; commission: bigint; goods: bigint; settled: number }[]>`SELECT o."chosenVehicleType"::text AS "vehicleType",count(*)::int AS deliveries,sum(jsonb_array_length(c."vendorOrderIds"))::int AS "vendorOrders",sum(o."deliveryFeePiasters")::bigint AS fee,sum(o."commissionPiasters")::bigint AS commission,sum(o."productsTotalPiasters")::bigint AS goods,count(l."completionId")::int AS settled
        FROM "SandboxDeliveryCompletion" c JOIN "Order" o ON o.id=c."orderId" LEFT JOIN "SandboxSettlementLine" l ON l."completionId"=c.id WHERE o."regionId"=${regionId} AND c."occurredAt">=${start} AND c."occurredAt"<${end} GROUP BY 1 ORDER BY 1`;
      const [cancelled] = await tx.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM "SandboxCancellationRelease" r JOIN "Order" o ON o.id=r."orderId" WHERE o."regionId"=${regionId} AND r."occurredAt">=${start} AND r."occurredAt"<${end}`;
      const [outstanding] = await tx.$queryRaw<{ due: bigint; credit: bigint }[]>`SELECT COALESCE(sum(GREATEST(b,0)),0)::bigint AS due,COALESCE(sum(GREATEST(-b,0)),0)::bigint AS credit FROM (SELECT sandbox_settlement_balance(id) AS b FROM "SandboxSettlement" WHERE "regionId"=${regionId}) x`;
      const rows = vehicles.map(row => ({ vehicleType: row.vehicleType, deliveries: row.deliveries, vendorOrders: row.vendorOrders, deliveryFeePiasters: Number(row.fee), commissionPiasters: Number(row.commission), riderEarningsPiasters: Number(row.fee - row.commission), goodsPiasters: Number(row.goods), countedInStatements: row.settled }));
      const total = (key: 'deliveries' | 'vendorOrders' | 'deliveryFeePiasters' | 'commissionPiasters' | 'riderEarningsPiasters' | 'goodsPiasters' | 'countedInStatements') => rows.reduce((sum, row) => sum + row[key], 0);
      return { regionId, ...range, currency: 'EGP', vehicles: rows,
        totals: { deliveries: total('deliveries'), vendorOrders: total('vendorOrders'), deliveryFeePiasters: total('deliveryFeePiasters'), commissionPiasters: total('commissionPiasters'), riderEarningsPiasters: total('riderEarningsPiasters'), goodsPiasters: total('goodsPiasters'), countedInStatements: total('countedInStatements'), cancelledOrders: cancelled.n },
        statements: { commissionDuePiasters: Number(outstanding.due), riderCreditPiasters: Number(outstanding.credit) },
        branches: (await this.branches(tx, start, end, Prisma.sql`b."regionId"=${regionId}`)).map(row => this.branch(row)), ...flags };
    });
  }
  async goodsStatement(user: SettlementActor, query: unknown) {
    const input = object(query, ['from', 'to']);
    return this.read(user, 'MERCHANT', async tx => {
      const { start, end, ...range } = await this.window(tx, input);
      return { ...range, currency: 'EGP', branches: (await this.branches(tx, start, end, Prisma.sql`EXISTS(SELECT 1 FROM "BranchMembership" bm WHERE bm."branchId"=b.id AND bm."userId"=${user.id})`)).map(row => this.branch(row)), ...flags };
    });
  }
}
