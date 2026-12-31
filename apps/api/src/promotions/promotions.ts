import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Header, Injectable, Module, NotFoundException, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { Prisma, Promotion, PromotionFunding, PromotionKind, UserRole } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AttemptLimit, AuthRequest, Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { currentCustomer } from '../commerce/access';
import { cartInclude, checkedMoney } from '../commerce/cart';
import { cartEmpty } from '../commerce/invoice-cart';
import { integer, object, text } from '../validation';
import { Discount, discountFor, normalizeCode, PromotionReason } from './math';
import { promotionsApproved, realOrderPromotion } from './gate';
import { requestOrigin } from '../request-context';

/**
 * Coupons and promotions (directive F10.6, F11, F13.12; docs/production/PROMOTIONS.md).
 *
 * - Region staff (ADMIN in the region, or SUPER_ADMIN) write a DRAFT; a second staff member activates it. A promotion
 *   a shop funds (MERCHANT) also needs that shop's acceptance first.
 * - A customer previews a code on the current cart; the order redeems it in the same transaction that creates the
 *   order, with conditional counter updates, so the total, per-customer and budget limits hold under concurrency.
 * - One promotion per order. A whole-order cancellation releases the redemption exactly once; a partial return keeps it.
 * - Discounts are their own amounts on the order: the goods principal, shop totals, delivery fee and commission are
 *   unchanged. Real (live COD) orders refuse codes until owner decision D12 (PROMOTIONS_ACCOUNTING_APPROVED).
 */
type Tx = Prisma.TransactionClient;
const admins: UserRole[] = ['ADMIN', 'SUPER_ADMIN'];
const readers: UserRole[] = ['ADMIN', 'SUPER_ADMIN', 'FINANCE'];
const kinds = Object.values(PromotionKind), fundings = Object.values(PromotionFunding);
const definitionFields = ['code', 'branchId', 'kind', 'amountPiasters', 'percentBps', 'maxDiscountPiasters', 'minGoodsPiasters', 'startsAt', 'endsAt', 'perCustomerLimit', 'totalLimit', 'funding', 'budgetPiasters'];

/** Codes can be guessed: ten tries a minute per customer, shared by the preview and the order. */
export const codeAttempts = new AttemptLimit('promotion:code', 10, 'Too many promotion code attempts; wait a minute', 429);

export class PromotionRefused extends ConflictException {
  constructor(readonly reason: PromotionReason) { super({ statusCode: 409, error: 'Conflict', message: 'This promotion code cannot be used', reason }); }
}

/** The goods a code applies to: the whole cart, and each shop's part for shop promotions. */
export type CartGoods = { total: number; byBranch: Map<string, number> };
type Evaluation = { reason: PromotionReason; promotion?: undefined } | { reason: null; promotion: Promotion; base: number; discount: Discount & { deliveryNeedsQuote: boolean } };

/**
 * Whether this customer may use the code on these goods now, and how much it takes off. Checks run in a fixed order
 * so the reason is stable: existence (a draft, or a code of another region, is NOT_FOUND), pause, dates, shop, minimum,
 * the promotion's limits, then the customer's own limit.
 */
export async function evaluatePromotion(db: Tx, customerId: string, regionId: string, rawCode: unknown, goods: CartGoods, fee: number | null, now: Date, realOrder = false): Promise<Evaluation> {
  const code = normalizeCode(rawCode);
  if (!code) return { reason: 'NOT_FOUND' };
  const promotion = await db.promotion.findUnique({ where: { regionId_code: { regionId, code } } });
  // A personal credit (a referral reward) exists only for its owner: anyone else is told NOT_FOUND.
  if (!promotion || promotion.status === 'DRAFT' || (promotion.ownerCustomerId !== null && promotion.ownerCustomerId !== customerId)) return { reason: 'NOT_FOUND' };
  if (promotion.status === 'PAUSED') return { reason: 'PAUSED' };
  if (promotion.status === 'ENDED' || now >= promotion.endsAt) return { reason: 'EXPIRED' };
  if (now < promotion.startsAt) return { reason: 'NOT_STARTED' };
  if (promotion.branchId && !goods.byBranch.has(promotion.branchId)) return { reason: 'OTHER_BRANCH' };
  const base = promotion.branchId ? goods.byBranch.get(promotion.branchId)! : goods.total;
  if (base < promotion.minGoodsPiasters) return { reason: 'MIN_TOTAL' };
  const discount = discountFor(promotion, base, fee, realOrder), amount = discount.goodsDiscountPiasters + discount.deliveryDiscountPiasters;
  if (promotion.redeemedCount >= promotion.totalLimit || (promotion.budgetPiasters !== null && promotion.spentPiasters + amount > promotion.budgetPiasters)) return { reason: 'LIMIT_REACHED' };
  const usage = await db.promotionCustomerUsage.findUnique({ where: { promotionId_customerId: { promotionId: promotion.id, customerId } } });
  if (usage && usage.count >= promotion.perCustomerLimit) return { reason: 'CUSTOMER_LIMIT' };
  return { reason: null, promotion, base, discount };
}

export type PromotionClaim = { promotion: Promotion; discount: Discount };
/**
 * Takes one use of the promotion inside the order's transaction. The counters move only through conditional updates
 * that re-check every limit on the locked row, so parallel orders can never pass the total, the budget or the
 * customer's limit; the loser is refused with the current reason.
 */
export async function claimPromotion(tx: Tx, customerId: string, regionId: string, rawCode: string, goods: CartGoods, fee: number, now: Date, realOrder = false): Promise<PromotionClaim> {
  const found = await evaluatePromotion(tx, customerId, regionId, rawCode, goods, fee, now, realOrder);
  if (found.reason !== null) throw new PromotionRefused(found.reason);
  const { promotion, discount } = found, amount = checkedMoney(discount.goodsDiscountPiasters + discount.deliveryDiscountPiasters), at = now.toISOString();
  const taken = await tx.$executeRaw`UPDATE "Promotion" SET "redeemedCount" = "redeemedCount" + 1, "spentPiasters" = "spentPiasters" + ${amount}
    WHERE id = ${promotion.id} AND status = 'ACTIVE' AND "startsAt" <= ${at}::timestamptz AND "endsAt" > ${at}::timestamptz
      AND "redeemedCount" < "totalLimit" AND ("budgetPiasters" IS NULL OR "spentPiasters" + ${amount} <= "budgetPiasters")`;
  if (taken !== 1) { const again = await evaluatePromotion(tx, customerId, regionId, rawCode, goods, fee, now, realOrder); throw new PromotionRefused(again.reason ?? 'LIMIT_REACHED'); }
  const mine = await tx.$queryRaw<{ count: number }[]>`INSERT INTO "PromotionCustomerUsage" ("promotionId", "customerId", "count") VALUES (${promotion.id}, ${customerId}, 1)
    ON CONFLICT ("promotionId", "customerId") DO UPDATE SET "count" = "PromotionCustomerUsage"."count" + 1 WHERE "PromotionCustomerUsage"."count" < ${promotion.perCustomerLimit}
    RETURNING "count"`;
  if (mine.length !== 1) throw new PromotionRefused('CUSTOMER_LIMIT');
  return { promotion, discount: { goodsDiscountPiasters: discount.goodsDiscountPiasters, deliveryDiscountPiasters: discount.deliveryDiscountPiasters } };
}

/** The order's copy of the promotion, written with the order. */
export const promotionSnapshot = (claim: PromotionClaim | null) => claim ? { promotionCode: claim.promotion.code, promotionKind: claim.promotion.kind, promotionFunding: claim.promotion.funding, ...claim.discount } : {};

/** One redemption row per order (unique), and its REDEEMED event. */
export async function recordRedemption(tx: Tx, claim: PromotionClaim, orderId: string, customerId: string, isSandbox: boolean) {
  const { promotion, discount } = claim;
  const row = await tx.promotionRedemption.create({ data: { promotionId: promotion.id, orderId, customerId, code: promotion.code, kind: promotion.kind, funding: promotion.funding, isSandbox, ...discount } });
  await tx.promotionEvent.create({ data: { promotionId: promotion.id, kind: 'REDEEMED', actorId: customerId, redemptionId: row.id, promotionVersion: promotion.version } });
  return row;
}

/**
 * Gives a cancelled order's use back: the counters go down by exactly what the order took. Safe to call from every
 * cancellation path and more than once: only the first call finds an unreleased row (a conditional update), and the
 * RELEASED event is unique per redemption. Returns whether this call released it.
 */
export async function releasePromotion(tx: Tx, orderId: string, actorId: string | null, reason: string): Promise<boolean> {
  const rows = await tx.$queryRaw<{ id: string; promotionId: string; customerId: string; amount: number }[]>`UPDATE "PromotionRedemption" SET "releasedAt" = transaction_timestamp(), "releaseReason" = ${reason}
    WHERE "orderId" = ${orderId} AND "releasedAt" IS NULL RETURNING id, "promotionId", "customerId", ("goodsDiscountPiasters" + "deliveryDiscountPiasters")::int AS amount`;
  if (!rows.length) return false;
  const [row] = rows;
  await tx.$executeRaw`UPDATE "Promotion" SET "redeemedCount" = "redeemedCount" - 1, "spentPiasters" = "spentPiasters" - ${row.amount} WHERE id = ${row.promotionId}`;
  await tx.$executeRaw`UPDATE "PromotionCustomerUsage" SET "count" = "count" - 1 WHERE "promotionId" = ${row.promotionId} AND "customerId" = ${row.customerId}`;
  const { version } = await tx.promotion.findUniqueOrThrow({ where: { id: row.promotionId }, select: { version: true } });
  await tx.promotionEvent.create({ data: { promotionId: row.promotionId, kind: 'RELEASED', actorId, redemptionId: row.id, promotionVersion: version, note: reason } });
  return true;
}

// ---- Input --------------------------------------------------------------------------------------------------------

const optional = <T>(value: unknown, read: (value: unknown) => T): T | null => value === undefined || value === null ? null : read(value);
const piasters = (name: string, max = 100_000_000) => (value: unknown) => { const n = integer(value, name, 1); if (n > max) throw new BadRequestException(`Invalid ${name}`); return n; };
function instant(value: unknown, name: string): Date {
  if (typeof value !== 'string' || value.length > 40 || !/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d{1,3})?)?(Z|[+-]\d\d:\d\d)$/.test(value) || Number.isNaN(Date.parse(value))) throw new BadRequestException(`Invalid ${name}: use an ISO time with a zone`);
  return new Date(value);
}
type Definition = Pick<Promotion, 'code' | 'branchId' | 'kind' | 'amountPiasters' | 'percentBps' | 'maxDiscountPiasters' | 'minGoodsPiasters' | 'startsAt' | 'endsAt' | 'perCustomerLimit' | 'totalLimit' | 'funding' | 'budgetPiasters'>;
/** The same bounds as the database checks (migration 20261208004000), with a clear 400 instead of a constraint error. */
function definition(input: Record<string, unknown>): Definition {
  const code = normalizeCode(input.code);
  if (!code) throw new BadRequestException('Invalid code: 3–32 letters, digits or dashes');
  const kind = input.kind as PromotionKind, funding = input.funding as PromotionFunding;
  if (!kinds.includes(kind)) throw new BadRequestException('Invalid kind');
  if (!fundings.includes(funding)) throw new BadRequestException('Invalid funding');
  const result: Definition = {
    code, kind, funding, branchId: optional(input.branchId, v => text(v, 'branchId', 64)),
    amountPiasters: optional(input.amountPiasters, piasters('amountPiasters')),
    percentBps: optional(input.percentBps, v => { const n = integer(v, 'percentBps', 1); if (n > 10000) throw new BadRequestException('Invalid percentBps'); return n; }),
    maxDiscountPiasters: optional(input.maxDiscountPiasters, piasters('maxDiscountPiasters')),
    minGoodsPiasters: (() => { const n = integer(input.minGoodsPiasters, 'minGoodsPiasters'); if (n > 100_000_000) throw new BadRequestException('Invalid minGoodsPiasters'); return n; })(),
    startsAt: instant(input.startsAt, 'startsAt'), endsAt: instant(input.endsAt, 'endsAt'),
    perCustomerLimit: integer(input.perCustomerLimit, 'perCustomerLimit', 1), totalLimit: integer(input.totalLimit, 'totalLimit', 1),
    budgetPiasters: optional(input.budgetPiasters, piasters('budgetPiasters', 2_000_000_000)),
  };
  if (result.endsAt <= result.startsAt) throw new BadRequestException('endsAt must be after startsAt');
  if (result.perCustomerLimit > result.totalLimit || result.totalLimit > 10_000_000) throw new BadRequestException('perCustomerLimit must not exceed totalLimit');
  const { amountPiasters: amount, percentBps: percent, maxDiscountPiasters: cap } = result;
  const shape = kind === 'FIXED_GOODS' ? amount !== null && percent === null && cap === null
    : kind === 'PERCENT_GOODS' ? percent !== null && cap !== null && amount === null
    : (amount !== null && percent === null && cap === null) || (percent !== null && amount === null);
  if (!shape) throw new BadRequestException(kind === 'FIXED_GOODS' ? 'FIXED_GOODS needs amountPiasters only' : kind === 'PERCENT_GOODS' ? 'PERCENT_GOODS needs percentBps and maxDiscountPiasters' : 'DELIVERY_FEE needs amountPiasters, or percentBps with an optional maxDiscountPiasters');
  if (funding === 'MERCHANT' && !result.branchId) throw new BadRequestException('A shop-funded promotion needs its branch');
  return result;
}

export async function staffRegion(tx: Tx, user: Principal, regionId: string, roles: UserRole[]) {
  if (!roles.includes(user.role)) throw new ForbiddenException();
  if (user.role === 'SUPER_ADMIN') return;
  if (!await tx.regionMembership.findFirst({ where: { userId: user.id, regionId, user: { isActive: true, role: user.role } } })) throw new NotFoundException();
}

type Usage = { redemptions: number; sandboxRedemptions: number; released: number; goodsDiscountPiasters: number; deliveryDiscountPiasters: number };
const emptyUsage = (): Usage => ({ redemptions: 0, sandboxRedemptions: 0, released: 0, goodsDiscountPiasters: 0, deliveryDiscountPiasters: 0 });
async function usageOf(db: Tx, ids: string[]): Promise<Map<string, Usage>> {
  const result = new Map(ids.map(id => [id, emptyUsage()]));
  if (!ids.length) return result;
  const [live, released] = await Promise.all([
    db.promotionRedemption.groupBy({ by: ['promotionId', 'isSandbox'], where: { promotionId: { in: ids }, releasedAt: null }, _count: { _all: true }, _sum: { goodsDiscountPiasters: true, deliveryDiscountPiasters: true } }),
    db.promotionRedemption.groupBy({ by: ['promotionId'], where: { promotionId: { in: ids }, releasedAt: { not: null } }, _count: { _all: true } }),
  ]);
  for (const row of live) {
    const u = result.get(row.promotionId)!;
    u.redemptions += row._count._all; if (row.isSandbox) u.sandboxRedemptions += row._count._all;
    u.goodsDiscountPiasters += row._sum.goodsDiscountPiasters ?? 0; u.deliveryDiscountPiasters += row._sum.deliveryDiscountPiasters ?? 0;
  }
  for (const row of released) result.get(row.promotionId)!.released = row._count._all;
  return result;
}

const branchLabel = { branch: { select: { label: true, vendor: { select: { name: true } } } } } as const;
type Row = Prisma.PromotionGetPayload<{ include: typeof branchLabel }>;
function view(row: Row, usage: Usage, viewer: Principal) {
  return { id: row.id, regionId: row.regionId, code: row.code, branchId: row.branchId, branchLabel: row.branch?.label ?? null, vendorName: row.branch?.vendor.name ?? null,
    kind: row.kind, amountPiasters: row.amountPiasters, percentBps: row.percentBps, maxDiscountPiasters: row.maxDiscountPiasters, minGoodsPiasters: row.minGoodsPiasters,
    startsAt: row.startsAt, endsAt: row.endsAt, perCustomerLimit: row.perCustomerLimit, totalLimit: row.totalLimit, funding: row.funding, budgetPiasters: row.budgetPiasters,
    status: row.status, version: row.version, redeemedCount: row.redeemedCount, spentPiasters: row.spentPiasters,
    remainingBudgetPiasters: row.budgetPiasters === null ? null : row.budgetPiasters - row.spentPiasters, remainingUses: row.totalLimit - row.redeemedCount,
    merchantAnswer: row.merchantAnswer, merchantAnsweredAt: row.merchantAnsweredAt, activatedAt: row.activatedAt, createdAt: row.createdAt, updatedAt: row.updatedAt,
    createdByMe: row.createdById === viewer.id, editedByMe: row.updatedById === viewer.id, usage, currency: 'EGP' };
}

@Injectable()
export class PromotionService {
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations) {}

  // ---- Customer -----------------------------------------------------------------------------------------------------

  /** What the code would take off the current cart. Rate-limited; a code of another region answers NOT_FOUND. */
  async preview(user: Principal, body: unknown) {
    await currentCustomer(this.db, user);
    const input = object(body, ['code', 'quoteId', 'live']);
    if (typeof input.code !== 'string' || input.code.length > 64) throw new BadRequestException('Invalid code');
    // `live: true`: asked by the real cash checkout, which takes only codes a shop funds on its own products.
    if (input.live !== undefined && typeof input.live !== 'boolean') throw new BadRequestException('Invalid live');
    if (input.quoteId !== undefined && (typeof input.quoteId !== 'string' || !/^[a-z0-9]{20,40}$/.test(input.quoteId))) throw new BadRequestException('Invalid quoteId');
    await codeAttempts.hit(this.db, user.id);
    const cart = await this.db.cart.findUnique({ where: { customerId: user.id }, include: cartInclude });
    if (!cart || cartEmpty(cart)) throw new ConflictException('Cart empty; add products first');
    const goods: CartGoods = { total: 0, byBranch: new Map() };
    const count = (branchId: string, amount: number) => { goods.total = checkedMoney(goods.total + amount); goods.byBranch.set(branchId, checkedMoney((goods.byBranch.get(branchId) ?? 0) + amount)); };
    for (const line of cart.items) count(line.product.branchId, checkedMoney(line.observedUnitPricePiasters * line.qty));
    for (const invoice of cart.invoices) count(invoice.branchId, invoice.totalPiasters);
    const now = new Date();
    let fee: number | null = null;
    if (typeof input.quoteId === 'string') {
      const quote = await this.db.deliveryQuote.findFirst({ where: { id: input.quoteId, customerId: user.id, cartId: cart.id } });
      if (!quote) throw new NotFoundException();
      if (quote.cartVersion !== cart.version || quote.expiresAt <= now) throw new ConflictException('Quote expired or cart changed; requote');
      fee = quote.feePiasters;
    }
    const code = normalizeCode(input.code);
    const found = await evaluatePromotion(this.db, user.id, cart.regionId, input.code, goods, fee, now, input.live === true);
    if (found.reason !== null) return { code, eligible: false, reason: found.reason, cartVersion: cart.version };
    const { promotion, discount, base } = found;
    const realOrders = promotionsApproved() && realOrderPromotion(promotion);
    if (input.live === true && !realOrders) return { code, eligible: false, reason: 'NOT_FOR_REAL_ORDERS', cartVersion: cart.version };
    return { code, eligible: true, reason: null, cartVersion: cart.version, kind: promotion.kind, appliesTo: promotion.branchId ? 'BRANCH' : 'CART', branchId: promotion.branchId,
      goodsPiasters: goods.total, eligibleGoodsPiasters: base, deliveryFeePiasters: fee, ...discount, discountPiasters: discount.goodsDiscountPiasters + discount.deliveryDiscountPiasters,
      rounding: 'FLOOR', endsAt: promotion.endsAt, realOrdersEnabled: realOrders, currency: 'EGP' };
  }

  // ---- Staff --------------------------------------------------------------------------------------------------------

  /** Every promotion of a region with its use: redemptions, discount given by funder, budget left. */
  async list(user: Principal, query: unknown) {
    const input = object(query ?? {}, ['regionId']), regionId = text(input.regionId, 'regionId', 64);
    await staffRegion(this.db, user, regionId, readers);
    const rows = await this.db.promotion.findMany({ where: { regionId, ownerCustomerId: null }, include: branchLabel, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 200 });
    const usage = await usageOf(this.db, rows.map(r => r.id));
    const items = rows.map(r => view(r, usage.get(r.id)!, user));
    const totals = Object.fromEntries(fundings.map(f => [f, items.filter(i => i.funding === f).reduce((sum, i) => ({ redemptions: sum.redemptions + i.usage.redemptions, goodsDiscountPiasters: sum.goodsDiscountPiasters + i.usage.goodsDiscountPiasters, deliveryDiscountPiasters: sum.deliveryDiscountPiasters + i.usage.deliveryDiscountPiasters }), { redemptions: 0, goodsDiscountPiasters: 0, deliveryDiscountPiasters: 0 })]));
    return { items, totals, realOrdersEnabled: promotionsApproved(), currency: 'EGP' };
  }

  async create(user: Principal, key: unknown, body: unknown) {
    if (!admins.includes(user.role)) throw new ForbiddenException();
    const input = object(body, ['regionId', ...definitionFields, 'reason']);
    const regionId = text(input.regionId, 'regionId', 64), reason = text(input.reason, 'reason', 500), data = definition(input);
    await staffRegion(this.db, user, regionId, admins);
    return this.mutations.run(user, key, 'promotion:create', body, async tx => {
      await staffRegion(tx, user, regionId, admins);
      await this.checkBranch(tx, regionId, data);
      if (await tx.promotion.findUnique({ where: { regionId_code: { regionId, code: data.code } }, select: { id: true } })) throw new ConflictException('This code already exists in this region');
      const row = await tx.promotion.create({ data: { ...data, regionId, createdById: user.id, updatedById: user.id }, include: branchLabel });
      await this.history(tx, user, row, 'CREATED', reason);
      return view(row, emptyUsage(), user);
    });
  }

  /** A draft only. Any change withdraws the shop's answer: it accepted the old terms, not these. */
  async update(user: Principal, id: string, key: unknown, body: unknown) {
    if (!admins.includes(user.role)) throw new ForbiddenException();
    const input = object(body, [...definitionFields, 'expectedVersion', 'reason']);
    const version = integer(input.expectedVersion, 'expectedVersion'), reason = text(input.reason, 'reason', 500), data = definition(input);
    await this.scoped(this.db, user, id, admins);
    return this.mutations.run(user, key, `promotion:${id}:update`, body, async tx => {
      const current = await this.scoped(tx, user, id, admins, true);
      if (current.status !== 'DRAFT' || current.version !== version) throw new ConflictException('Only the current draft can be edited; refresh');
      await this.checkBranch(tx, current.regionId, data);
      if (data.code !== current.code && await tx.promotion.findUnique({ where: { regionId_code: { regionId: current.regionId, code: data.code } }, select: { id: true } })) throw new ConflictException('This code already exists in this region');
      const row = await tx.promotion.update({ where: { id }, data: { ...data, updatedById: user.id, merchantAnswer: null, merchantAnsweredById: null, merchantAnsweredAt: null, version: { increment: 1 } }, include: branchLabel });
      await this.history(tx, user, row, 'EDITED', reason);
      return view(row, (await usageOf(tx, [id])).get(id)!, user);
    });
  }

  /** Two-person rule: neither the author nor the last editor of the terms may switch them on. */
  async activate(user: Principal, id: string, key: unknown, body: unknown) {
    if (!admins.includes(user.role)) throw new ForbiddenException();
    const input = object(body, ['expectedVersion', 'note']), version = integer(input.expectedVersion, 'expectedVersion'), note = optional(input.note, v => text(v, 'note', 500));
    await this.scoped(this.db, user, id, admins);
    return this.mutations.run(user, key, `promotion:${id}:activate`, body, async tx => {
      const current = await this.scoped(tx, user, id, admins, true);
      if (!['DRAFT', 'PAUSED'].includes(current.status) || current.version !== version) throw new ConflictException('Promotion changed; refresh');
      if (current.createdById === user.id || current.updatedById === user.id) throw new ForbiddenException('A second staff member activates this promotion');
      if (current.funding === 'MERCHANT' && current.merchantAnswer !== 'ACCEPTED') throw new ConflictException('The shop has not accepted this promotion');
      if (current.endsAt <= new Date()) throw new ConflictException('This promotion has already ended');
      const row = await tx.promotion.update({ where: { id }, data: { status: 'ACTIVE', activatedById: user.id, activatedAt: new Date(), version: { increment: 1 } }, include: branchLabel });
      await this.history(tx, user, row, 'ACTIVATED', note);
      return view(row, (await usageOf(tx, [id])).get(id)!, user);
    });
  }

  async pause(user: Principal, id: string, key: unknown, body: unknown) { return this.stop(user, id, key, body, 'PAUSED'); }
  async end(user: Principal, id: string, key: unknown, body: unknown) { return this.stop(user, id, key, body, 'ENDED'); }
  /** Stops new redemptions. Orders already placed keep their discount. */
  private async stop(user: Principal, id: string, key: unknown, body: unknown, status: 'PAUSED' | 'ENDED') {
    if (!admins.includes(user.role)) throw new ForbiddenException();
    const input = object(body, ['expectedVersion', 'reason']), version = integer(input.expectedVersion, 'expectedVersion'), reason = text(input.reason, 'reason', 500);
    await this.scoped(this.db, user, id, admins);
    return this.mutations.run(user, key, `promotion:${id}:${status.toLowerCase()}`, body, async tx => {
      const current = await this.scoped(tx, user, id, admins, true);
      const allowed = status === 'PAUSED' ? current.status === 'ACTIVE' : current.status !== 'ENDED';
      if (!allowed || current.version !== version) throw new ConflictException('Promotion changed; refresh');
      const row = await tx.promotion.update({ where: { id }, data: { status, version: { increment: 1 } }, include: branchLabel });
      await this.history(tx, user, row, status, reason);
      return view(row, (await usageOf(tx, [id])).get(id)!, user);
    });
  }

  // ---- Shop ---------------------------------------------------------------------------------------------------------

  /** The promotions the shop's own branches fund, with their use. */
  async merchantList(user: Principal) {
    if (user.role !== 'MERCHANT') throw new ForbiddenException();
    const rows = await this.db.promotion.findMany({ where: { funding: 'MERCHANT', branch: { members: { some: { userId: user.id, user: { isActive: true } } } } }, include: branchLabel, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 200 });
    const usage = await usageOf(this.db, rows.map(r => r.id));
    return { items: rows.map(r => { const { createdByMe: _c, editedByMe: _e, ...rest } = view(r, usage.get(r.id)!, user); return rest; }), currency: 'EGP' };
  }

  /** The shop accepts or declines funding a draft for its branch. Staff cannot answer for it. */
  async merchantDecide(user: Principal, id: string, key: unknown, body: unknown) {
    if (user.role !== 'MERCHANT') throw new ForbiddenException();
    const input = object(body, ['expectedVersion', 'accept', 'note']), version = integer(input.expectedVersion, 'expectedVersion'), note = optional(input.note, v => text(v, 'note', 500));
    if (typeof input.accept !== 'boolean') throw new BadRequestException('accept must be true or false');
    const accept = input.accept;
    const own = (tx: Tx) => tx.promotion.findFirst({ where: { id, funding: 'MERCHANT', branch: { members: { some: { userId: user.id, user: { isActive: true, role: 'MERCHANT' } } } } } });
    if (!await own(this.db)) throw new NotFoundException();
    return this.mutations.run(user, key, `promotion:${id}:merchant-decision`, body, async tx => {
      await tx.$queryRaw`SELECT id FROM "Promotion" WHERE id = ${id} FOR UPDATE`;
      const current = await own(tx);
      if (!current) throw new NotFoundException();
      if (current.status !== 'DRAFT' || current.version !== version) throw new ConflictException('Promotion changed; refresh');
      const row = await tx.promotion.update({ where: { id }, data: { merchantAnswer: accept ? 'ACCEPTED' : 'DECLINED', merchantAnsweredById: user.id, merchantAnsweredAt: new Date(), version: { increment: 1 } }, include: branchLabel });
      await this.history(tx, user, row, accept ? 'MERCHANT_ACCEPTED' : 'MERCHANT_DECLINED', note);
      const { createdByMe: _c, editedByMe: _e, ...rest } = view(row, (await usageOf(tx, [id])).get(id)!, user);
      return rest;
    });
  }

  // ---- Helpers ------------------------------------------------------------------------------------------------------

  /** The promotion, if this staff member may act in its region (404 otherwise); locked inside a write. */
  private async scoped(tx: Tx, user: Principal, id: string, roles: UserRole[], lock = false) {
    text(id, 'promotionId', 64);
    if (lock) await tx.$queryRaw`SELECT id FROM "Promotion" WHERE id = ${id} FOR UPDATE`;
    const row = await tx.promotion.findUnique({ where: { id } });
    if (!row) throw new NotFoundException();
    await staffRegion(tx, user, row.regionId, roles);
    return row;
  }
  private async checkBranch(tx: Tx, regionId: string, data: Definition) {
    if (data.branchId && !await tx.vendorBranch.findFirst({ where: { id: data.branchId, regionId }, select: { id: true } })) throw new NotFoundException('Branch not found in this region');
  }
  private async history(tx: Tx, user: Principal, row: Promotion, kind: 'CREATED' | 'EDITED' | 'ACTIVATED' | 'PAUSED' | 'ENDED' | 'MERCHANT_ACCEPTED' | 'MERCHANT_DECLINED', note: string | null) {
    await tx.promotionEvent.create({ data: { promotionId: row.id, kind, actorId: user.id, promotionVersion: row.version, note } });
    await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: `PROMOTION_${kind}`, entityKind: 'Promotion', entityId: row.id, detailJson: { code: row.code, regionId: row.regionId, status: row.status, version: row.version, funding: row.funding, note } } });
  }
}

const key = (r: AuthRequest) => r.headers['idempotency-key'];

@Controller('api')
class PromotionController {
  constructor(private readonly promotions: PromotionService) {}
  @Post('customer/cart/promotion-preview') @Header('Cache-Control', 'no-store') preview(@Req() r: AuthRequest, @Body() b: unknown) { return this.promotions.preview(r.principal, b); }
  @Get('admin/promotions') list(@Req() r: AuthRequest, @Query() q: unknown) { return this.promotions.list(r.principal, q); }
  @Post('admin/promotions') create(@Req() r: AuthRequest, @Body() b: unknown) { return this.promotions.create(r.principal, key(r), b); }
  @Patch('admin/promotions/:id') update(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.promotions.update(r.principal, id, key(r), b); }
  @Post('admin/promotions/:id/activate') activate(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.promotions.activate(r.principal, id, key(r), b); }
  @Post('admin/promotions/:id/pause') pause(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.promotions.pause(r.principal, id, key(r), b); }
  @Post('admin/promotions/:id/end') end(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.promotions.end(r.principal, id, key(r), b); }
  @Get('merchant/promotions') merchantList(@Req() r: AuthRequest) { return this.promotions.merchantList(r.principal); }
  @Post('merchant/promotions/:id/decision') decide(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.promotions.merchantDecide(r.principal, id, key(r), b); }
}

@Module({ controllers: [PromotionController], providers: [PromotionService, Mutations] })
export class PromotionsModule {}
