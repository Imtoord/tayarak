import { BadRequestException, ConflictException, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Prisma, PrismaClient, ReferralAlertKind, ReferralCampaign, ReferralRewardRole } from '@prisma/client';
import { errorSummary } from '../logger';
import { randomInt, randomUUID } from 'node:crypto';
import { referralLimits, referralRewardsApproved } from './gate';

/**
 * Referral rules: attaching a code (inside the sign-up or attach transaction), and deciding or reversing a referral
 * when the referee's order is delivered, cancelled or returned. The decision never runs inside a delivery, cancellation
 * or return transaction: those commit first, then `settleAfterCommit` runs in its own transaction, and the worker's
 * `sweepReferrals` retries anything a failure or a crash left behind. A referral can never block or undo a delivery.
 * Nothing here imports the order code, so those paths can call it without a cycle.
 */
type Tx = Prisma.TransactionClient;

/** Ten characters without look-alikes (no 0, O, 1, I, L): 30^10 ≈ 2^49 codes. */
const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const newReferralCode = (): string => Array.from({ length: 10 }, () => alphabet[randomInt(alphabet.length)]).join('');
/** Upper case, without spaces or dashes; null if it cannot be a code. */
export function normalizeReferralCode(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 40) return null;
  const code = value.replace(/[\s-]/g, '').toUpperCase();
  return /^[A-HJKMNP-Z2-9]{10}$/.test(code) ? code : null;
}

/**
 * Fraud heuristic, not money: a referee with a saved address this close to one of the referrer's saved addresses is
 * probably the same household or the same person with a second phone. The referral is flagged and never rewarded.
 */
export const REFERRAL_ADDRESS_RADIUS_METERS = 50;
const earth = 6_371_000, rad = Math.PI / 180;
export function metersBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * earth * Math.asin(Math.min(1, Math.sqrt(h)));
}
async function addressesClose(tx: Tx, referrerId: string, refereeId: string): Promise<boolean> {
  const rows = await tx.customerAddress.findMany({ where: { customerId: { in: [referrerId, refereeId] } }, select: { customerId: true, latitude: true, longitude: true } });
  const points = (id: string) => rows.filter(r => r.customerId === id).map(r => ({ lat: Number(r.latitude), lng: Number(r.longitude) }));
  const mine = points(referrerId), theirs = points(refereeId);
  return mine.some(a => theirs.some(b => metersBetween(a, b) <= REFERRAL_ADDRESS_RADIUS_METERS));
}

/** Records an alert once per referral and kind, and marks the referral flagged. */
async function flag(tx: Tx, referral: { id: string; referrerId: string }, kind: ReferralAlertKind, detail: string) {
  await tx.referralAlert.createMany({ data: [{ referralId: referral.id, referrerId: referral.referrerId, kind, detail }], skipDuplicates: true });
  await tx.referral.update({ where: { id: referral.id }, data: { flagged: true } });
}

export type AttachVia = 'SIGN_UP' | 'ACCOUNT';
/**
 * Attaches a referrer's code to a new customer, once. Refused: unknown code (404), one's own code, a customer who already
 * has a referrer, who has an order that was not cancelled, or whose account is older than REFERRAL_ATTACH_DAYS (409).
 * A referrer gaining more than REFERRAL_BURST_PER_DAY referees in 24 hours, or a referee saving an address near the
 * referrer's, is flagged for staff. While either setting is unset, attaching is refused (503).
 */
export async function attachReferral(tx: Tx, refereeId: string, rawCode: unknown, via: AttachVia, now = new Date()) {
  const limits = referralLimits();
  if (!limits) throw new ServiceUnavailableException('Referral codes are not open yet');
  const code = normalizeReferralCode(rawCode);
  if (!code) throw new BadRequestException('Invalid referral code');
  const owner = await tx.referralCode.findUnique({ where: { code }, select: { customerId: true } });
  if (!owner) throw new NotFoundException('Referral code not found');
  if (owner.customerId === refereeId) throw new ConflictException('You cannot use your own code');
  // One referrer's attachments wait for each other, so the 24-hour count is exact.
  await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended(${'referral:' + owner.customerId}, 0))`;
  if (!await tx.user.findFirst({ where: { id: owner.customerId, role: 'CUSTOMER', isActive: true }, select: { id: true } })) throw new NotFoundException('Referral code not found');
  const referee = await tx.user.findUniqueOrThrow({ where: { id: refereeId }, select: { createdAt: true } });
  if (await tx.referral.findUnique({ where: { refereeId }, select: { id: true } })) throw new ConflictException('A referral code is already attached to this account');
  if (now.getTime() - referee.createdAt.getTime() > limits.attachDays * 86_400_000) throw new ConflictException('A referral code is attached only in the first days after sign-up');
  if (await tx.order.count({ where: { customerId: refereeId, ride: null, status: { not: 'CANCELLED' } } })) throw new ConflictException('A referral code is attached only before the first order');
  const referral = await tx.referral.create({ data: { referrerId: owner.customerId, refereeId, code } });
  await tx.referralEvent.create({ data: { kind: 'ATTACHED', referralId: referral.id, actorId: refereeId, note: via } });
  const recent = await tx.referral.count({ where: { referrerId: owner.customerId, attachedAt: { gt: new Date(now.getTime() - 86_400_000) } } });
  if (recent > limits.burstPerDay) await flag(tx, referral, 'BURST', `${recent} referees in 24 hours`);
  if (await addressesClose(tx, owner.customerId, refereeId)) await flag(tx, referral, 'SHARED_ADDRESS', `within ${REFERRAL_ADDRESS_RADIUS_METERS} m`);
  return { attached: true, attachedAt: referral.attachedAt };
}

/** The credit code: a personal promotion code, unique in its region. */
const creditCode = () => 'RF-' + Array.from({ length: 12 }, () => alphabet[randomInt(alphabet.length)]).join('');

async function grant(tx: Tx, referralId: string, campaign: ReferralCampaign, customerId: string, role: ReferralRewardRole, amount: number, now: Date) {
  if (await tx.referralReward.findUnique({ where: { referralId_role: { referralId, role } }, select: { id: true } })) return;
  const promotionId = randomUUID(), expiresAt = new Date(now.getTime() + campaign.rewardValidDays * 86_400_000);
  // The campaign's author and activator stand behind the credit, so the two-person rule of promotions holds.
  const promotion = await tx.promotion.create({ data: { id: promotionId, regionId: campaign.regionId, code: creditCode(), kind: 'FIXED_GOODS', amountPiasters: amount, minGoodsPiasters: campaign.rewardMinGoodsPiasters,
    startsAt: now, endsAt: expiresAt, perCustomerLimit: 1, totalLimit: 1, funding: 'PLATFORM', status: 'ACTIVE', createdById: campaign.createdById, updatedById: campaign.createdById,
    activatedById: campaign.activatedById, activatedAt: now, ownerCustomerId: customerId } });
  await tx.promotionEvent.create({ data: { promotionId, kind: 'CREATED', promotionVersion: promotion.version, note: `Referral reward (${role})` } });
  const reward = await tx.referralReward.create({ data: { referralId, campaignId: campaign.id, customerId, role, promotionId, amountPiasters: amount, expiresAt } });
  await tx.referralEvent.create({ data: { kind: 'REWARD_GRANTED', referralId, campaignId: campaign.id, rewardId: reward.id, amountPiasters: amount, note: role } });
}

/**
 * Decides or reverses the referral of this order's customer, in the caller's own transaction. Safe to call more than
 * once: the referral row is locked, a decision is taken only while it is PENDING, a reversal only
 * once, and every reward is unique per referral and role.
 *
 * - The referee's first delivered order decides: the active campaign of the order's region at that moment, the goods
 *   actually delivered against its minimum, and the abuse flags. Without D13 approval nothing is granted; a
 *   WOULD_QUALIFY event records what would have been.
 * - If that order is later cancelled or any of its goods returned (a live shop part RETURNED, or a synthetic return
 *   case CLOSED_RETURNED), unused credits are revoked and used ones are
 *   recorded as USED_REWARD_REVERSED for finance. No cash is ever taken back.
 */
export async function settleReferral(tx: Tx, orderId: string, now = new Date()): Promise<void> {
  const order = await tx.order.findUnique({ where: { id: orderId }, select: { id: true, kind: true, ride: { select: { orderId: true } }, customerId: true, status: true, regionId: true, vendorOrders: { select: { status: true, itemTotalPiasters: true } } } });
  // A referral qualifies on a store order's goods; a parcel or a personal ride neither qualifies nor uses up the referral.
  if (!order || order.kind !== 'STORE' || order.ride) return;
  const [locked] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Referral" WHERE "refereeId" = ${order.customerId} FOR UPDATE`;
  if (!locked) return;
  const referral = await tx.referral.findUniqueOrThrow({ where: { id: locked.id } });
  if (referral.outcome === 'PENDING') {
    if (order.status !== 'DELIVERED') return;
    const goods = order.vendorOrders.filter(v => v.status === 'DELIVERED').reduce((sum, v) => sum + v.itemTotalPiasters, 0);
    const campaign = await tx.referralCampaign.findFirst({ where: { regionId: order.regionId, status: 'ACTIVE', startsAt: { lte: now }, endsAt: { gt: now } } });
    let flagged = referral.flagged;
    if (await addressesClose(tx, referral.referrerId, referral.refereeId)) { await flag(tx, referral, 'SHARED_ADDRESS', `within ${REFERRAL_ADDRESS_RADIUS_METERS} m`); flagged = true; }
    const reason = !campaign ? 'NO_CAMPAIGN' : goods < campaign.minOrderGoodsPiasters ? 'MIN_TOTAL' : flagged ? 'FLAGGED' : null;
    const outcome = reason ? 'NOT_QUALIFIED' : referralRewardsApproved() ? 'REWARDED' : 'WOULD_QUALIFY';
    await tx.referral.update({ where: { id: referral.id }, data: { outcome, orderId: order.id, campaignId: campaign?.id ?? null, qualifiedGoodsPiasters: goods, decisionNote: reason, decidedAt: now } });
    const total = campaign ? campaign.referrerRewardPiasters + campaign.refereeRewardPiasters : null;
    await tx.referralEvent.create({ data: { kind: outcome, referralId: referral.id, campaignId: campaign?.id ?? null, orderId: order.id, amountPiasters: outcome === 'NOT_QUALIFIED' ? null : total, note: reason } });
    if (outcome !== 'REWARDED') return;
    await grant(tx, referral.id, campaign!, referral.refereeId, 'REFEREE', campaign!.refereeRewardPiasters, now);
    // A referrer whose account was closed or disabled since gets nothing.
    if (await tx.user.findFirst({ where: { id: referral.referrerId, role: 'CUSTOMER', isActive: true }, select: { id: true } }))
      await grant(tx, referral.id, campaign!, referral.referrerId, 'REFERRER', campaign!.referrerRewardPiasters, now);
    return;
  }
  if (referral.orderId !== order.id || !['REWARDED', 'WOULD_QUALIFY'].includes(referral.outcome)) return;
  // Undone: the order was cancelled, a shop part came back (live), or a synthetic return case closed as returned.
  const returned = order.vendorOrders.some(v => v.status === 'RETURNED') || (await tx.$queryRaw<{ found: boolean }[]>`SELECT EXISTS (SELECT 1 FROM "SandboxReturnCase" c WHERE c."orderId" = ${order.id} AND sandbox_return_state(c.id) = 'CLOSED_RETURNED') AS found`)[0].found;
  if (order.status !== 'CANCELLED' && !returned) return;
  for (const reward of await tx.referralReward.findMany({ where: { referralId: referral.id, status: 'GRANTED' }, orderBy: { role: 'asc' } })) {
    // The promotion row is locked, so a redemption in flight either finished first (used) or now finds it ENDED.
    const [credit] = await tx.$queryRaw<{ redeemedCount: number; status: string; version: number }[]>`SELECT "redeemedCount", status::text AS status, version FROM "Promotion" WHERE id = ${reward.promotionId} FOR UPDATE`;
    const used = credit.redeemedCount > 0;
    if (credit.status !== 'ENDED') {
      await tx.promotion.update({ where: { id: reward.promotionId }, data: { status: 'ENDED', version: { increment: 1 } } });
      await tx.promotionEvent.create({ data: { promotionId: reward.promotionId, kind: 'ENDED', promotionVersion: credit.version + 1, note: 'Referral reversed' } });
    }
    await tx.referralReward.update({ where: { id: reward.id }, data: { status: used ? 'REVERSED_USED' : 'REVOKED', revokedAt: now } });
    await tx.referralEvent.create({ data: { kind: used ? 'USED_REWARD_REVERSED' : 'REWARD_REVOKED', referralId: referral.id, campaignId: reward.campaignId, rewardId: reward.id, orderId: order.id, amountPiasters: reward.amountPiasters, note: reward.role } });
  }
  await tx.referral.update({ where: { id: referral.id }, data: { outcome: 'REVERSED', reversedAt: now } });
  await tx.referralEvent.create({ data: { kind: 'REVERSED', referralId: referral.id, campaignId: referral.campaignId, orderId: order.id, note: order.status === 'CANCELLED' ? 'ORDER_CANCELLED' : 'GOODS_RETURNED' } });
}

const logger = new Logger('Referrals');
type Db = Pick<PrismaClient, '$transaction' | '$queryRaw'>;

/**
 * Settles the referral of an order whose delivery, cancellation or return has already committed. Never throws: a
 * failure is logged without personal data (only the error class and code) and the sweep retries it.
 */
export async function settleAfterCommit(db: Db, orderId: string): Promise<boolean> {
  try {
    await db.$transaction(tx => settleReferral(tx, orderId), { maxWait: 5000, timeout: 15000 });
    return true;
  } catch (error) {
    logger.warn({ event: 'referral.settle.failed', ...errorSummary(error) });
    return false;
  }
}

/**
 * The reconciliation sweep (run by the leader-locked worker tick): referrals still PENDING whose referee has a
 * delivered order (the earliest one decides), and decided referrals whose order was since cancelled or returned.
 * Each is settled in its own transaction, idempotently. Returns how many orders were looked at.
 */
export async function sweepReferrals(db: Db, limit = 100): Promise<number> {
  const pending = await db.$queryRaw<{ orderId: string }[]>`SELECT DISTINCT ON (r.id) o.id AS "orderId"
    FROM "Referral" r JOIN "Order" o ON o."customerId" = r."refereeId" AND o.status = 'DELIVERED' AND o.kind = 'STORE'
    WHERE r.outcome = 'PENDING' AND NOT EXISTS (SELECT 1 FROM "Ride" x WHERE x."orderId" = o.id) ORDER BY r.id, o."updatedAt" ASC, o.id ASC LIMIT ${limit}`;
  const undone = await db.$queryRaw<{ orderId: string }[]>`SELECT o.id AS "orderId"
    FROM "Referral" r JOIN "Order" o ON o.id = r."orderId"
    WHERE r.outcome IN ('REWARDED', 'WOULD_QUALIFY') AND (o.status = 'CANCELLED'
      OR EXISTS (SELECT 1 FROM "VendorOrder" v WHERE v."orderId" = o.id AND v.status = 'RETURNED')
      OR EXISTS (SELECT 1 FROM "SandboxReturnCase" c WHERE c."orderId" = o.id AND sandbox_return_state(c.id) = 'CLOSED_RETURNED'))
    ORDER BY o.id LIMIT ${limit}`;
  const ids = [...new Set([...pending, ...undone].map(row => row.orderId))];
  for (const id of ids) await settleAfterCommit(db, id);
  return ids.length;
}
