import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Header, Injectable, Module, NotFoundException, Param, Post, Put, Query, Req } from '@nestjs/common';
import { CashLedgerAnswer, Prisma, ShopCommissionKind, UserRole, VehicleType } from '@prisma/client';
import { createHash } from 'node:crypto';
import { branchScope } from '../commerce/access';
import { shopCash } from '../commerce/substitution-rules';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, Principal } from '../identity/identity';
import { regionAdmin, vehicle } from '../logistics/controls';
import { vehicleOrder } from '../logistics/region-vehicles';
import { Mutations } from '../management/mutations';
import { requestOrigin } from '../request-context';
import { integer, object, text } from '../validation';
import { liveCodRules } from './live-config';
import { statementPeriod } from './statement-period';

/**
 * «العمولة» (docs/production/SHOP_COMMISSION.md): every percentage the platform takes, in one place.
 *
 * - Deliveries and rides: the percentage is part of the price of each vehicle (PricingRule, RideTariff). Changing it here
 *   writes a new version of that price with the same other numbers.
 * - Shops: each branch has its own percentage of its goods, 0 % until staff set one. It is fixed on an order when the
 *   customer places it. When the goods are delivered, or collected at the shop, the shop owes it. The shop still gets the
 *   full price of its goods at pickup; it pays the platform separately. A refund to a customer takes its share off again.
 * - One staff member records a payment, a waiver or a reversal, and it counts at once (owner, 25 December 2026). A wrong
 *   one is reversed, never edited. PostgreSQL holds the amounts (migrations 20261225210000_shop_commission and
 *   20261226100000_one_person_money).
 */
type Tx = Prisma.TransactionClient;
const moneyRoles: UserRole[] = ['FINANCE', 'ADMIN', 'SUPER_ADMIN'], readers: UserRole[] = [...moneyRoles, 'SUPPORT'];
const answers: CashLedgerAnswer[] = ['CONFIRMED', 'DISPUTED'];
const bps = (value: unknown) => { const n = integer(value, 'commissionBps'); if (n > 10_000) throw new BadRequestException('commissionBps must be at most 10000'); return n; };
const piasters = (value: unknown) => { const n = integer(value, 'amountPiasters', 1); if (n > 100_000_000) throw new BadRequestException('Invalid amountPiasters'); return n; };
const optionalText = (value: unknown, name: string, max: number) => value === undefined || value === null || value === '' ? null : text(value, name, max);
const entryKey = (user: Principal, key: unknown, operation: string) => createHash('sha256').update(`${user.id}:${String(key)}:${operation}`).digest('hex');

/** Rounded down, so the shop never pays part of a piaster more. */
export const commissionOf = (goodsPiasters: number, commissionBps: number) => Number(BigInt(goodsPiasters) * BigInt(commissionBps) / 10_000n);

/** The current percentage of each of these branches; one without a row is at 0. */
export async function currentShopRates(tx: Tx, branchIds: string[]): Promise<Map<string, number>> {
  const rows = await tx.shopCommissionRate.findMany({ where: { branchId: { in: branchIds } }, orderBy: [{ branchId: 'asc' }, { version: 'desc' }], distinct: ['branchId'], select: { branchId: true, commissionBps: true } });
  return new Map(rows.map(row => [row.branchId, row.commissionBps]));
}

/** Called in the transaction that delivers a shop order, after its status is saved. Writes nothing at 0 %. */
export async function accrueShopCommission(tx: Tx, user: Principal, vendor: { id: string; branchId: string; itemTotalPiasters: number; shopDiscountPiasters: number; commissionBpsSnapshot: number }, at: Date, idempotencyKey: string): Promise<number> {
  const goods = shopCash(vendor), amount = commissionOf(goods, vendor.commissionBpsSnapshot);
  if (amount < 1) return 0;
  await tx.shopCommissionEntry.create({ data: { branchId: vendor.branchId, kind: 'ACCRUAL', amountPiasters: amount, goodsPiasters: goods, commissionBps: vendor.commissionBpsSnapshot, vendorOrderId: vendor.id, actorId: user.id, actorRole: user.role, occurredAt: at, idempotencyKey } });
  return amount;
}

/**
 * Called after a refund of the shop to a customer was recorded or undone, with the order locked: the commission left on
 * the shop order is the percentage of the goods the customer kept, so the account moves by the difference.
 */
export async function settleReturnCommission(tx: Tx, user: Principal, vendorOrderId: string, idempotencyKey: string): Promise<void> {
  const rows = await tx.shopCommissionEntry.findMany({ where: { vendorOrderId }, select: { kind: true, amountPiasters: true, goodsPiasters: true, commissionBps: true, branchId: true } });
  const accrual = rows.find(row => row.kind === 'ACCRUAL');
  if (!accrual) return;
  const { _sum } = await tx.cashLedgerEntry.aggregate({ where: { vendorOrderId, kind: 'SHOP_CUSTOMER_REFUND', reversedBy: null }, _sum: { amountPiasters: true } });
  const left = Math.max(0, accrual.goodsPiasters! - (_sum.amountPiasters ?? 0));
  const credited = rows.reduce((sum, row) => sum + (row.kind === 'RETURN_CREDIT' ? row.amountPiasters : row.kind === 'RETURN_CREDIT_UNDONE' ? -row.amountPiasters : 0), 0);
  const change = accrual.amountPiasters - commissionOf(left, accrual.commissionBps!) - credited;
  if (change === 0) return;
  await tx.shopCommissionEntry.create({ data: { branchId: accrual.branchId, kind: change > 0 ? 'RETURN_CREDIT' : 'RETURN_CREDIT_UNDONE', amountPiasters: Math.abs(change), vendorOrderId, actorId: user.id, actorRole: user.role, occurredAt: new Date(), idempotencyKey } });
}

type Position = { accrued: bigint; credits: bigint; paid: bigint; waived: bigint; outstanding: bigint };
const money = (row: Position | undefined) => ({ accruedPiasters: Number(row?.accrued ?? 0), returnCreditsPiasters: Number(row?.credits ?? 0), paidPiasters: Number(row?.paid ?? 0), waivedPiasters: Number(row?.waived ?? 0), outstandingPiasters: Number(row?.outstanding ?? 0) });
const rateView = { version: true, commissionBps: true, reason: true, createdAt: true, setBy: { select: { displayName: true } } } as const;
const shownRate = (row: { version: number; commissionBps: number; createdAt: Date } | undefined) => ({ commissionBps: row?.commissionBps ?? 0, version: row?.version ?? 0, since: row?.createdAt ?? null });

/** Of the counted rows `r`: a payment or a waiver that was not cancelled afterwards. The balance needs no such check, because the cancelling row counts too. */
const stands = Prisma.sql`NOT EXISTS (SELECT 1 FROM "ShopCommissionEntry" x JOIN "ShopCommissionAnswer" a ON a."entryId" = x.id WHERE x."reversalOfId" = r.id AND a.answer = 'CONFIRMED')`;

@Injectable()
export class ShopCommissionService {
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations) {}

  private async staff(tx: Tx, user: Principal, regionId: string, roles: UserRole[]) {
    if (!roles.includes(user.role) || !await tx.user.findFirst({ where: { id: user.id, role: user.role, isActive: true } })) throw new ForbiddenException();
    if (user.role !== 'SUPER_ADMIN' && !await tx.regionMembership.findFirst({ where: { userId: user.id, regionId } })) throw new NotFoundException();
  }
  private async branch(tx: Tx, rawId: string) {
    const branch = await tx.vendorBranch.findUnique({ where: { id: text(rawId, 'branchId', 64) }, select: { id: true, regionId: true, label: true, vendor: { select: { name: true } } } });
    if (!branch) throw new NotFoundException();
    return branch;
  }
  /** One staff change at a time on one shop's account, so two payments cannot both take the same money off. */
  private async locked(tx: Tx, user: Principal, rawId: string) {
    const branch = await this.branch(tx, rawId);
    await this.staff(tx, user, branch.regionId, moneyRoles);
    await tx.$queryRaw`SELECT id FROM "VendorBranch" WHERE id = ${branch.id} FOR NO KEY UPDATE`;
    return branch;
  }
  private async position(tx: Tx, branchId: string) {
    const [row] = await tx.$queryRaw<Position[]>`
      SELECT coalesce(sum(signed) FILTER (WHERE kind = 'ACCRUAL'), 0)::bigint AS accrued, coalesce(-sum(signed) FILTER (WHERE kind IN ('RETURN_CREDIT', 'RETURN_CREDIT_UNDONE')), 0)::bigint AS credits,
        coalesce(-sum(signed) FILTER (WHERE kind = 'PAYMENT' AND ${stands}), 0)::bigint AS paid, coalesce(-sum(signed) FILTER (WHERE kind = 'WAIVER' AND ${stands}), 0)::bigint AS waived, coalesce(sum(signed), 0)::bigint AS outstanding
      FROM tayarak_shop_commission_rows(${branchId}) r`;
    return money(row);
  }

  // ---- The page «العمولة» --------------------------------------------------------------------------------------------

  async overview(user: Principal, rawRegionId: string) {
    const regionId = text(rawRegionId, 'regionId', 64);
    await this.staff(this.db, user, regionId, readers);
    const month = await statementPeriod(this.db, { monthOf: new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' }).slice(0, 7) }, 0), now = new Date();
    const [branches, balances, delivery, rides, services, riders, waiting] = await Promise.all([
      this.db.vendorBranch.findMany({ where: { regionId }, orderBy: [{ vendor: { name: 'asc' } }, { label: 'asc' }, { id: 'asc' }], take: 2000,
        select: { id: true, label: true, isActive: true, vendor: { select: { name: true, category: true, isActive: true } }, commissionRates: { orderBy: { version: 'desc' }, take: 1, select: { version: true, commissionBps: true, createdAt: true } } } }),
      this.db.$queryRaw<{ branchId: string; outstanding: bigint; month: bigint; lastPaidAt: Date | null }[]>`
        SELECT b.id AS "branchId", coalesce(sum(r.signed), 0)::bigint AS outstanding, max(r.at) FILTER (WHERE r.kind = 'PAYMENT' AND ${stands}) AS "lastPaidAt",
          coalesce(sum(r.signed) FILTER (WHERE r.kind IN ('ACCRUAL', 'RETURN_CREDIT', 'RETURN_CREDIT_UNDONE') AND r.at >= ${month.start} AND r.at < ${month.end}), 0)::bigint AS month
        FROM "VendorBranch" b CROSS JOIN LATERAL tayarak_shop_commission_rows(b.id) r WHERE b."regionId" = ${regionId} GROUP BY b.id`,
      this.db.pricingRule.findMany({ where: { regionId, effectiveFrom: { lte: now } }, orderBy: [{ vehicleType: 'asc' }, { version: 'desc' }], distinct: ['vehicleType'], select: { vehicleType: true, version: true, commissionBps: true, effectiveFrom: true } }),
      this.db.rideTariff.findMany({ where: { regionId, effectiveFrom: { lte: now } }, orderBy: [{ vehicleType: 'asc' }, { version: 'desc' }], distinct: ['vehicleType'], select: { vehicleType: true, version: true, commissionBps: true, effectiveFrom: true } }),
      // What Riders came to owe this month, by the service it came from.
      this.db.$queryRaw<{ service: string; piasters: bigint }[]>`
        SELECT CASE WHEN e."anythingOrderId" IS NOT NULL THEN 'ANYTHING' WHEN EXISTS (SELECT 1 FROM "Ride" x WHERE x."orderId" = o.id) THEN 'RIDES' WHEN o.kind = 'PARCEL' THEN 'PARCELS' ELSE 'SHOP_DELIVERY' END AS service, sum(e."amountPiasters")::bigint AS piasters
        FROM "CashLedgerEntry" e JOIN "Rider" d ON d.id = e."riderId" LEFT JOIN "Order" o ON o.id = e."orderId"
        WHERE d."regionId" = ${regionId} AND e.kind = 'RIDER_COMMISSION_ACCRUAL' AND e."occurredAt" >= ${month.start} AND e."occurredAt" < ${month.end}
          AND NOT EXISTS (SELECT 1 FROM "CashLedgerEntry" x WHERE x."reversalOfId" = e.id) GROUP BY 1`,
      this.db.$queryRaw<{ outstanding: bigint }[]>`SELECT coalesce(sum(p.commission_outstanding_piasters), 0)::bigint AS outstanding FROM "Rider" d CROSS JOIN LATERAL tayarak_cash_ledger_rider_position(d.id) p WHERE d."regionId" = ${regionId}`,
      this.db.shopCommissionEntry.findMany({ where: { branch: { regionId }, kind: { in: ['PAYMENT', 'WAIVER', 'REVERSAL'] }, answer: null }, orderBy: [{ recordedAt: 'asc' }, { id: 'asc' }], take: 200,
        select: { id: true, kind: true, amountPiasters: true, evidenceReference: true, note: true, recordedAt: true, actorId: true, actor: { select: { displayName: true } }, branch: { select: { id: true, label: true, vendor: { select: { name: true } } } }, reversalOf: { select: { kind: true, evidenceReference: true } } } }),
    ]);
    const balance = new Map(balances.map(row => [row.branchId, row])), earned = (service: string) => Number(services.find(row => row.service === service)?.piasters ?? 0);
    const byVehicle = (rows: { vehicleType: VehicleType; version: number; commissionBps: number; effectiveFrom: Date }[]) => vehicleOrder.flatMap(kind => rows.filter(row => row.vehicleType === kind).map(({ effectiveFrom, ...row }) => ({ ...row, since: effectiveFrom })));
    return {
      regionId, currency: 'EGP', canSet: ['ADMIN', 'SUPER_ADMIN'].includes(user.role), canPay: moneyRoles.includes(user.role),
      delivery: byVehicle(delivery), rides: byVehicle(rides),
      shops: branches.map(({ vendor, commissionRates, ...branch }) => ({ branchId: branch.id, name: vendor.name, label: branch.label, category: vendor.category, isActive: branch.isActive && vendor.isActive, ...shownRate(commissionRates[0]),
        monthPiasters: Number(balance.get(branch.id)?.month ?? 0), outstandingPiasters: Number(balance.get(branch.id)?.outstanding ?? 0), lastPaidAt: balance.get(branch.id)?.lastPaidAt ?? null })),
      month: { from: month.start, to: month.end, shopDeliveryPiasters: earned('SHOP_DELIVERY'), parcelsPiasters: earned('PARCELS'), anythingPiasters: earned('ANYTHING'), ridesPiasters: earned('RIDES'), shopsPiasters: balances.reduce((sum, row) => sum + Number(row.month), 0) },
      outstanding: { ridersPiasters: Number(riders[0]?.outstanding ?? 0), shopsPiasters: balances.reduce((sum, row) => sum + Math.max(0, Number(row.outstanding)), 0) },
      waiting: waiting.map(({ actorId, actor, branch, reversalOf, ...row }) => ({ ...row, reverses: reversalOf?.kind ?? null, evidenceReference: row.evidenceReference ?? reversalOf?.evidenceReference ?? null, branchId: branch.id, shop: branch.vendor.name, label: branch.label, recordedBy: actor.displayName, mine: actorId === user.id })),
    };
  }

  /** A new percentage for one shop. Orders placed from now on carry it; earlier orders keep theirs. */
  async setShop(user: Principal, rawBranchId: string, key: unknown, body: unknown) {
    const input = object(body, ['commissionBps', 'expectedVersion', 'reason']), commissionBps = bps(input.commissionBps), expected = integer(input.expectedVersion, 'expectedVersion'), reason = text(input.reason, 'reason', 500);
    const found = await this.branch(this.db, rawBranchId);
    await regionAdmin(this.db, user, found.regionId);
    return this.mutations.run(user, key, `shop-commission:${found.id}:rate`, body, async tx => {
      const branch = await this.branch(tx, found.id);
      await regionAdmin(tx, user, branch.regionId);
      await tx.$queryRaw`SELECT id FROM "VendorBranch" WHERE id = ${branch.id} FOR NO KEY UPDATE`;
      const old = await tx.shopCommissionRate.findFirst({ where: { branchId: branch.id }, orderBy: { version: 'desc' } });
      if ((old?.version ?? 0) !== expected) throw new ConflictException('The percentage changed; refresh');
      if ((old?.commissionBps ?? 0) === commissionBps) throw new ConflictException('This is the current percentage already');
      const row = await tx.shopCommissionRate.create({ data: { branchId: branch.id, version: expected + 1, commissionBps, reason, setById: user.id } });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'SHOP_COMMISSION_SET', entityKind: 'VendorBranch', entityId: branch.id, detailJson: { commissionBps, before: old?.commissionBps ?? 0, version: row.version, reason } } });
      return { branchId: branch.id, ...shownRate(row) };
    });
  }

  /** A new percentage for deliveries or rides with one vehicle: the next version of its price, every other number as it is. */
  async setVehicle(user: Principal, rawRegionId: string, rawService: string, rawVehicle: string, key: unknown, body: unknown) {
    const regionId = text(rawRegionId, 'regionId', 64), kind = vehicle(rawVehicle);
    if (rawService !== 'delivery' && rawService !== 'rides') throw new NotFoundException();
    const input = object(body, ['commissionBps', 'expectedVersion', 'reason']), commissionBps = bps(input.commissionBps), expected = integer(input.expectedVersion, 'expectedVersion', 1), reason = text(input.reason, 'reason', 500);
    await regionAdmin(this.db, user, regionId);
    return this.mutations.run(user, key, `commission:${rawService}:${regionId}:${kind}`, body, async tx => {
      await regionAdmin(tx, user, regionId);
      // The same lock as a price change, so neither can bring back an older number of the other.
      await tx.$queryRaw`SELECT id FROM "Region" WHERE id = ${regionId} FOR UPDATE`;
      const where = { regionId, vehicleType: kind }, latest = { where, orderBy: { version: 'desc' as const } };
      const check = (old: { version: number; commissionBps: number } | null) => {
        if (!old) throw new ConflictException('This vehicle has no price yet');
        if (old.version !== expected) throw new ConflictException('The price changed; refresh');
        if (old.commissionBps === commissionBps) throw new ConflictException('This is the current percentage already');
      };
      let row: { id: string; version: number; commissionBps: number; effectiveFrom: Date }, before: number;
      if (rawService === 'delivery') {
        const old = await tx.pricingRule.findFirst(latest); check(old); before = old!.commissionBps;
        row = await tx.pricingRule.create({ data: { ...where, version: expected + 1, effectiveFrom: new Date(), basePiasters: old!.basePiasters, perStartedKmPiasters: old!.perStartedKmPiasters, extraPickupPiasters: old!.extraPickupPiasters, minPiasters: old!.minPiasters, commissionBps } });
      } else {
        const old = await tx.rideTariff.findFirst(latest); check(old); before = old!.commissionBps;
        row = await tx.rideTariff.create({ data: { ...where, version: expected + 1, effectiveFrom: new Date(), basePiasters: old!.basePiasters, perStartedKmPiasters: old!.perStartedKmPiasters, minPiasters: old!.minPiasters, commissionBps } });
      }
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: rawService === 'delivery' ? 'TARIFF_VERSION_CREATED' : 'RIDE_TARIFF_VERSION_CREATED', entityKind: rawService === 'delivery' ? 'Logistics' : 'RideTariff', entityId: row.id, detailJson: { reason, vehicleType: kind, version: row.version, commissionBps, before } } });
      return { vehicleType: kind, version: row.version, commissionBps: row.commissionBps, since: row.effectiveFrom };
    });
  }

  // ---- One shop's account ----------------------------------------------------------------------------------------------

  /** The branches of the signed-in shop: their percentage and what they owe. */
  async own(user: Principal) {
    if (user.role !== 'MERCHANT') throw new ForbiddenException();
    const branches = await this.db.vendorBranch.findMany({ where: branchScope(user), orderBy: { id: 'asc' }, take: 200, select: { id: true, label: true, vendor: { select: { name: true } }, commissionRates: { orderBy: { version: 'desc' }, take: 1, select: { version: true, commissionBps: true, createdAt: true } } } });
    return Promise.all(branches.map(async branch => ({ branchId: branch.id, name: branch.vendor.name, label: branch.label, ...shownRate(branch.commissionRates[0]), ...await this.position(this.db, branch.id) })));
  }

  /** One week (default this week) or month of a shop's account, with what it owed before and after, for staff or the shop itself. */
  async statement(user: Principal, rawBranchId: string, query: unknown) {
    const input = object(query ?? {}, ['weekOf', 'monthOf']), branch = await this.branch(this.db, rawBranchId), merchant = user.role === 'MERCHANT';
    if (merchant) { if (!await this.db.vendorBranch.count({ where: { AND: [{ id: branch.id }, branchScope(user)] } })) throw new NotFoundException(); }
    else await this.staff(this.db, user, branch.regionId, readers);
    // Saturday, unless the settings of real orders name another day.
    const weekStart = liveCodRules().rules?.weekStart ?? 6, period = await statementPeriod(this.db, input, weekStart);
    const [counted, found, rates, position] = await Promise.all([
      this.db.$queryRaw<{ id: string; kind: ShopCommissionKind; signed: bigint; at: Date }[]>`SELECT id, kind, signed, at FROM tayarak_shop_commission_rows(${branch.id})`,
      this.db.shopCommissionEntry.findMany({ where: { branchId: branch.id, OR: [{ recordedAt: { gte: period.start, lt: period.end } }, { answer: { recordedAt: { gte: period.start, lt: period.end } } }] }, orderBy: [{ recordedAt: 'asc' }, { id: 'asc' }], take: 5000,
        select: { id: true, kind: true, amountPiasters: true, goodsPiasters: true, commissionBps: true, vendorOrderId: true, vendorOrder: { select: { orderId: true } }, reversalOfId: true, evidenceReference: true, note: true, recordedAt: true, actorId: true, answer: { select: { answer: true, note: true } }, reversals: { where: { OR: [{ answer: null }, { answer: { answer: 'CONFIRMED' } }] }, select: { answer: { select: { answer: true } } } } } }),
      this.db.shopCommissionRate.findMany({ where: { branchId: branch.id }, orderBy: { version: 'desc' }, take: 50, select: rateView }),
      this.position(this.db, branch.id),
    ]);
    const sign = new Map(counted.filter(row => row.at >= period.start && row.at < period.end).map(row => [row.id, Number(row.signed)])), countedAt = new Set(counted.map(row => row.id));
    // A row is on the statement of the period it counts in; one that does not count is on the period it was recorded in.
    const rows = found.filter(row => sign.has(row.id) || (!countedAt.has(row.id) && row.recordedAt >= period.start && row.recordedAt < period.end));
    const opening = counted.filter(row => row.at < period.start).reduce((sum, row) => sum + Number(row.signed), 0), change = [...sign.values()].reduce((sum, value) => sum + value, 0);
    return {
      branchId: branch.id, name: branch.vendor.name, label: branch.label, currency: 'EGP', period: input.monthOf === undefined ? 'WEEK' : 'MONTH', periodStart: period.start, periodEnd: period.end, weekStartsOn: weekStart,
      canPay: moneyRoles.includes(user.role), ...shownRate(rates[0]), position, openingPiasters: opening, closingPiasters: opening + change,
      goodsPiasters: rows.reduce((sum, row) => sum + (row.kind === 'ACCRUAL' ? row.goodsPiasters! : 0), 0),
      // A shop sees what happened on its account; who recorded it and staff notes stay with staff.
      rows: rows.map(({ vendorOrder, actorId, answer, reversals, note, ...row }) => ({ ...row, orderId: vendorOrder?.orderId ?? null, signedPiasters: sign.get(row.id) ?? 0, answer: answer?.answer ?? null,
        reversed: reversals.some(r => r.answer?.answer === 'CONFIRMED'), reversalOpen: reversals.some(r => !r.answer), ...(merchant ? {} : { note, answerNote: answer?.note ?? null, mine: actorId === user.id }) })),
      rates: rates.map(({ setBy, reason, ...rate }) => ({ commissionBps: rate.commissionBps, version: rate.version, since: rate.createdAt, ...(merchant ? {} : { reason, setBy: setBy.displayName }) })),
    };
  }

  /** Money the shop paid the platform. */
  async payment(user: Principal, rawBranchId: string, key: unknown, body: unknown) {
    const input = object(body, ['amountPiasters', 'evidenceReference', 'note']), amountPiasters = piasters(input.amountPiasters), evidenceReference = text(input.evidenceReference, 'evidenceReference', 120), note = optionalText(input.note, 'note', 500);
    const operation = `shop-commission:${rawBranchId}:payment`;
    return this.mutations.run(user, key, operation, body, async tx => {
      const branch = await this.locked(tx, user, rawBranchId);
      if (await tx.shopCommissionEntry.count({ where: { branchId: branch.id, kind: 'PAYMENT', evidenceReference, amountPiasters, OR: [{ answer: null }, { answer: { answer: 'CONFIRMED' } }], reversals: { none: { answer: { answer: 'CONFIRMED' } } } } })) throw new ConflictException('This payment is already recorded with the same receipt and amount');
      if (amountPiasters > (await this.position(tx, branch.id)).outstandingPiasters) throw new ConflictException('The shop owes less than this');
      return this.record(tx, user, branch.id, 'PAYMENT', { amountPiasters, evidenceReference, note }, entryKey(user, key, operation), 'SHOP_COMMISSION_PAYMENT_RECORDED');
    });
  }

  /** An amount staff take off what a shop owes, with the reason. */
  async waiver(user: Principal, rawBranchId: string, key: unknown, body: unknown) {
    const input = object(body, ['amountPiasters', 'reason']), amountPiasters = piasters(input.amountPiasters), note = text(input.reason, 'reason', 500), operation = `shop-commission:${rawBranchId}:waiver`;
    return this.mutations.run(user, key, operation, body, async tx => {
      const branch = await this.locked(tx, user, rawBranchId);
      if (amountPiasters > (await this.position(tx, branch.id)).outstandingPiasters) throw new ConflictException('The shop owes less than this');
      return this.record(tx, user, branch.id, 'WAIVER', { amountPiasters, note }, entryKey(user, key, operation), 'SHOP_COMMISSION_WAIVER_REQUESTED');
    });
  }

  /** Cancels a payment or waiver that counts but is wrong. */
  async reverse(user: Principal, rawEntryId: string, key: unknown, body: unknown) {
    const id = text(rawEntryId, 'entryId', 64), input = object(body, ['reason']), note = text(input.reason, 'reason', 500), operation = `shop-commission-entry:${id}:reversal`;
    return this.mutations.run(user, key, operation, body, async tx => {
      const found = await tx.shopCommissionEntry.findUnique({ where: { id }, select: { branchId: true } });
      if (!found) throw new NotFoundException();
      const branch = await this.locked(tx, user, found.branchId);
      const entry = await tx.shopCommissionEntry.findUniqueOrThrow({ where: { id }, include: { answer: true, reversals: { include: { answer: true } } } });
      if (entry.kind !== 'PAYMENT' && entry.kind !== 'WAIVER') throw new ConflictException('Only a payment or a waiver is reversed');
      // A row from before one person was enough may still wait for its answer; it is simply refused.
      if (entry.answer?.answer !== 'CONFIRMED') throw new ConflictException('Only a confirmed row is reversed; answer this one instead');
      if (entry.reversals.some(r => r.answer?.answer !== 'DISPUTED')) throw new ConflictException('This row already has a reversal');
      return this.record(tx, user, branch.id, 'REVERSAL', { amountPiasters: entry.amountPiasters, note, reversalOfId: id }, entryKey(user, key, operation), 'SHOP_COMMISSION_REVERSAL_REQUESTED');
    });
  }
  /** Writes the row and its confirmation together, by the same person. */
  private async record(tx: Tx, user: Principal, branchId: string, kind: ShopCommissionKind, data: { amountPiasters: number; evidenceReference?: string; note?: string | null; reversalOfId?: string }, idempotencyKey: string, action: string) {
    const row = await tx.shopCommissionEntry.create({ data: { branchId, kind, ...data, actorId: user.id, actorRole: user.role, occurredAt: new Date(), idempotencyKey } });
    await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action, entityKind: 'VendorBranch', entityId: branchId, detailJson: { entryId: row.id, amountPiasters: row.amountPiasters, note: row.note } } });
    await this.settle(tx, user, row, 'CONFIRMED', null, createHash('sha256').update(`${idempotencyKey}:confirmed`).digest('hex'));
    return { entryId: row.id, amountPiasters: row.amountPiasters, answer: 'CONFIRMED' as const };
  }
  private async settle(tx: Tx, user: Principal, entry: { id: string; branchId: string; kind: ShopCommissionKind; amountPiasters: number }, answer: CashLedgerAnswer, note: string | null, idempotencyKey: string) {
    await tx.shopCommissionAnswer.create({ data: { entryId: entry.id, answer, actorId: user.id, actorRole: user.role, note, idempotencyKey } });
    await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: `SHOP_COMMISSION_${entry.kind}_${answer === 'CONFIRMED' ? 'CONFIRMED' : 'REFUSED'}`, entityKind: 'VendorBranch', entityId: entry.branchId, detailJson: { entryId: entry.id, amountPiasters: entry.amountPiasters, note } } });
  }

  /** A row that still waits, from before one person was enough: the payment came, or the waiver or reversal is right; or not. */
  async answer(user: Principal, rawEntryId: string, key: unknown, body: unknown) {
    const id = text(rawEntryId, 'entryId', 64), input = object(body, ['answer', 'note']), answer = input.answer as CashLedgerAnswer, note = optionalText(input.note, 'note', 500), operation = `shop-commission-entry:${id}:answer`;
    if (!answers.includes(answer)) throw new BadRequestException('Invalid answer');
    if (answer === 'DISPUTED' && !note) throw new BadRequestException('Say what is wrong');
    return this.mutations.run(user, key, operation, body, async tx => {
      const found = await tx.shopCommissionEntry.findFirst({ where: { id, kind: { in: ['PAYMENT', 'WAIVER', 'REVERSAL'] } }, select: { branchId: true } });
      if (!found) throw new NotFoundException();
      const branch = await this.locked(tx, user, found.branchId);
      const entry = await tx.shopCommissionEntry.findUniqueOrThrow({ where: { id }, include: { answer: true } });
      if (entry.answer) throw new ConflictException('Already answered');
      // The shop may have paid since the request.
      if (answer === 'CONFIRMED' && entry.kind === 'WAIVER' && entry.amountPiasters > (await this.position(tx, branch.id)).outstandingPiasters) throw new ConflictException('The shop owes less than this now');
      await this.settle(tx, user, entry, answer, note, entryKey(user, key, operation));
      return { entryId: id, answer };
    });
  }
}

const key = (r: AuthRequest) => r.headers['idempotency-key'];
@Controller('api/commission')
class ShopCommissionController {
  constructor(private readonly s: ShopCommissionService) {}
  @Get('own') @Header('Cache-Control', 'no-store') own(@Req() r: AuthRequest) { return this.s.own(r.principal); }
  @Get('regions/:id') @Header('Cache-Control', 'no-store') overview(@Req() r: AuthRequest, @Param('id') id: string) { return this.s.overview(r.principal, id); }
  @Put('regions/:id/:service/:vehicle') setVehicle(@Req() r: AuthRequest, @Param('id') id: string, @Param('service') service: string, @Param('vehicle') kind: string, @Body() b: unknown) { return this.s.setVehicle(r.principal, id, service, kind, key(r), b); }
  @Put('shops/:id') setShop(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.s.setShop(r.principal, id, key(r), b); }
  @Get('shops/:id/statement') @Header('Cache-Control', 'no-store') statement(@Req() r: AuthRequest, @Param('id') id: string, @Query() q: unknown) { return this.s.statement(r.principal, id, q); }
  @Post('shops/:id/payments') payment(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.s.payment(r.principal, id, key(r), b); }
  @Post('shops/:id/waivers') waiver(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.s.waiver(r.principal, id, key(r), b); }
  @Post('entries/:id/reversal') reverse(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.s.reverse(r.principal, id, key(r), b); }
  @Post('entries/:id/answer') answer(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.s.answer(r.principal, id, key(r), b); }
}

@Module({ controllers: [ShopCommissionController], providers: [ShopCommissionService, Mutations] })
export class ShopCommissionModule {}
