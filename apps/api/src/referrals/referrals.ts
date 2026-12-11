import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Header, Injectable, Module, NotFoundException, Param, Post, Query, Req } from '@nestjs/common';
import { Prisma, ReferralCampaign, UserRole } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AttemptLimit, AuthRequest, Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { currentCustomer } from '../commerce/access';
import { staffRegion } from '../promotions/promotions';
import { promotionsApproved } from '../promotions/gate';
import { integer, object, text } from '../validation';
import { attachReferral, newReferralCode, REFERRAL_ADDRESS_RADIUS_METERS } from './engine';
import { referralLimits, referralRewardsApproved } from './gate';
import { requestOrigin } from '../request-context';

/**
 * Referrals and loyalty credits (directive F10.8, F13.12; docs/production/REFERRALS.md).
 *
 * - Each customer has one stable, random code. A new customer attaches someone's code once (at sign-up or later, before
 *   a first order); the referrer never sees who.
 * - Region staff write a campaign (rewards, qualifying minimum, credit validity); a second staff member activates it.
 * - The referee's first delivered order decides the referral (engine.ts). Credits are personal, single-use promotions.
 * - Owner decision D13 (REFERRAL_REWARDS_APPROVED) gates every grant; promotions' D12 still gates real orders.
 */
type Tx = Prisma.TransactionClient;
const admins: UserRole[] = ['ADMIN', 'SUPER_ADMIN'];
const readers: UserRole[] = ['ADMIN', 'SUPER_ADMIN', 'FINANCE'];
const campaignFields = ['startsAt', 'endsAt', 'referrerRewardPiasters', 'refereeRewardPiasters', 'minOrderGoodsPiasters', 'rewardMinGoodsPiasters', 'rewardValidDays'];

/** Codes can be guessed: ten tries a minute per customer. */
export const attachAttempts = new AttemptLimit('referral:attach', 10, 'Too many referral code attempts; wait a minute', 429);

function instant(value: unknown, name: string): Date {
  if (typeof value !== 'string' || value.length > 40 || !/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d{1,3})?)?(Z|[+-]\d\d:\d\d)$/.test(value) || Number.isNaN(Date.parse(value))) throw new BadRequestException(`Invalid ${name}: use an ISO time with a zone`);
  return new Date(value);
}
const bounded = (value: unknown, name: string, min: number, max: number) => { const n = integer(value, name, min); if (n > max) throw new BadRequestException(`Invalid ${name}`); return n; };
const optionalNote = (value: unknown) => value === undefined || value === null ? null : text(value, 'note', 500);

type Stats = { decided: number; rewarded: number; wouldQualify: number; notQualified: number; reversed: number; wouldGrantPiasters: number;
  rewards: { granted: number; grantedPiasters: number; used: number; usedPiasters: number; revoked: number; reversedUsed: number; reversedUsedPiasters: number } };
const emptyStats = (): Stats => ({ decided: 0, rewarded: 0, wouldQualify: 0, notQualified: 0, reversed: 0, wouldGrantPiasters: 0, rewards: { granted: 0, grantedPiasters: 0, used: 0, usedPiasters: 0, revoked: 0, reversedUsed: 0, reversedUsedPiasters: 0 } });

async function statsOf(db: Tx, ids: string[]): Promise<Map<string, Stats>> {
  const result = new Map(ids.map(id => [id, emptyStats()]));
  if (!ids.length) return result;
  const [outcomes, would, rewards] = await Promise.all([
    db.referral.groupBy({ by: ['campaignId', 'outcome'], where: { campaignId: { in: ids } }, _count: { _all: true } }),
    db.referralEvent.groupBy({ by: ['campaignId'], where: { campaignId: { in: ids }, kind: 'WOULD_QUALIFY' }, _sum: { amountPiasters: true } }),
    db.referralReward.findMany({ where: { campaignId: { in: ids } }, select: { campaignId: true, status: true, amountPiasters: true, promotion: { select: { redeemedCount: true } } } }),
  ]);
  for (const row of outcomes) {
    const s = result.get(row.campaignId!)!, n = row._count._all;
    s.decided += n;
    if (row.outcome === 'REWARDED') s.rewarded += n; else if (row.outcome === 'WOULD_QUALIFY') s.wouldQualify += n; else if (row.outcome === 'NOT_QUALIFIED') s.notQualified += n; else if (row.outcome === 'REVERSED') s.reversed += n;
  }
  for (const row of would) result.get(row.campaignId!)!.wouldGrantPiasters = row._sum.amountPiasters ?? 0;
  for (const r of rewards) {
    const s = result.get(r.campaignId)!.rewards;
    s.granted++; s.grantedPiasters += r.amountPiasters;
    if (r.status === 'GRANTED' && r.promotion.redeemedCount > 0) { s.used++; s.usedPiasters += r.amountPiasters; }
    if (r.status === 'REVOKED') s.revoked++;
    if (r.status === 'REVERSED_USED') { s.reversedUsed++; s.reversedUsedPiasters += r.amountPiasters; }
  }
  return result;
}
function view(row: ReferralCampaign, stats: Stats, viewer: Principal) {
  return { id: row.id, regionId: row.regionId, status: row.status, startsAt: row.startsAt, endsAt: row.endsAt, referrerRewardPiasters: row.referrerRewardPiasters, refereeRewardPiasters: row.refereeRewardPiasters,
    minOrderGoodsPiasters: row.minOrderGoodsPiasters, rewardMinGoodsPiasters: row.rewardMinGoodsPiasters, rewardValidDays: row.rewardValidDays, version: row.version,
    activatedAt: row.activatedAt, createdAt: row.createdAt, createdByMe: row.createdById === viewer.id, stats, currency: 'EGP' };
}

/** What a customer sees of a credit: never who brought whom. */
type CreditState = 'AVAILABLE' | 'USED' | 'EXPIRED' | 'REVOKED';
function creditState(status: string, redeemed: number, endsAt: Date, now: Date): CreditState {
  if (status !== 'GRANTED') return 'REVOKED';
  if (redeemed > 0) return 'USED';
  return endsAt <= now ? 'EXPIRED' : 'AVAILABLE';
}

@Injectable()
export class ReferralService {
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations) {}

  // ---- Customer -----------------------------------------------------------------------------------------------------

  /** The customer's own code (made on the first call), how many people used it, and their credits. */
  async mine(user: Principal) {
    await currentCustomer(this.db, user);
    let code = (await this.db.referralCode.findUnique({ where: { customerId: user.id } }))?.code;
    for (let attempt = 0; !code && attempt < 5; attempt++) {
      // A collision with another customer's code (or a parallel first call) inserts nothing; read and try again.
      await this.db.$executeRaw`INSERT INTO "ReferralCode" ("customerId", "code") VALUES (${user.id}, ${newReferralCode()}) ON CONFLICT DO NOTHING`;
      code = (await this.db.referralCode.findUnique({ where: { customerId: user.id } }))?.code;
    }
    if (!code) throw new ConflictException('Try again');
    const now = new Date();
    const [made, rewarded, own, rewards, me] = await Promise.all([
      this.db.referral.count({ where: { referrerId: user.id } }),
      this.db.referral.count({ where: { referrerId: user.id, outcome: 'REWARDED' } }),
      this.db.referral.findUnique({ where: { refereeId: user.id }, select: { attachedAt: true } }),
      this.db.referralReward.findMany({ where: { customerId: user.id }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 50, include: { promotion: { select: { code: true, endsAt: true, redeemedCount: true, minGoodsPiasters: true } } } }),
      this.db.user.findUniqueOrThrow({ where: { id: user.id }, select: { createdAt: true } }),
    ]);
    const limits = referralLimits();
    const canAttach = !own && limits !== null && now.getTime() - me.createdAt.getTime() <= limits.attachDays * 86_400_000
      && !await this.db.order.count({ where: { customerId: user.id, ride: null, status: { not: 'CANCELLED' } } });
    return {
      code, referredCount: made, rewardedCount: rewarded, hasReferrer: !!own, canAttach, rewardsEnabled: referralRewardsApproved(), realOrdersEnabled: promotionsApproved(),
      credits: rewards.map(r => ({ id: r.id, code: r.promotion.code, amountPiasters: r.amountPiasters, minGoodsPiasters: r.promotion.minGoodsPiasters, expiresAt: r.expiresAt, reason: r.role === 'REFERRER' ? 'YOU_INVITED' : 'YOU_JOINED', state: creditState(r.status, r.promotion.redeemedCount, r.promotion.endsAt, now) })),
      currency: 'EGP',
    };
  }

  async attach(user: Principal, key: unknown, body: unknown) {
    await currentCustomer(this.db, user);
    const input = object(body, ['code']);
    if (typeof input.code !== 'string' || input.code.length > 40) throw new BadRequestException('Invalid referral code');
    await attachAttempts.hit(this.db, user.id);
    return this.mutations.run(user, key, 'referral:attach', body, tx => attachReferral(tx, user.id, input.code, 'ACCOUNT'));
  }

  // ---- Staff --------------------------------------------------------------------------------------------------------

  /** Every campaign of a region with its referrals decided, would-qualify amounts, and credits granted, used, revoked. */
  async list(user: Principal, query: unknown) {
    const input = object(query ?? {}, ['regionId']), regionId = text(input.regionId, 'regionId', 64);
    await staffRegion(this.db, user, regionId, readers);
    const rows = await this.db.referralCampaign.findMany({ where: { regionId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 100 });
    const stats = await statsOf(this.db, rows.map(r => r.id));
    return { items: rows.map(r => view(r, stats.get(r.id)!, user)), rewardsEnabled: referralRewardsApproved(), realOrdersEnabled: promotionsApproved(), attachOpen: referralLimits() !== null, addressRadiusMeters: REFERRAL_ADDRESS_RADIUS_METERS, currency: 'EGP' };
  }

  async create(user: Principal, key: unknown, body: unknown) {
    if (!admins.includes(user.role)) throw new ForbiddenException();
    const input = object(body, ['regionId', ...campaignFields, 'reason']);
    const regionId = text(input.regionId, 'regionId', 64), reason = text(input.reason, 'reason', 500);
    const data = {
      startsAt: instant(input.startsAt, 'startsAt'), endsAt: instant(input.endsAt, 'endsAt'),
      referrerRewardPiasters: bounded(input.referrerRewardPiasters, 'referrerRewardPiasters', 1, 100_000_000), refereeRewardPiasters: bounded(input.refereeRewardPiasters, 'refereeRewardPiasters', 1, 100_000_000),
      minOrderGoodsPiasters: bounded(input.minOrderGoodsPiasters, 'minOrderGoodsPiasters', 0, 100_000_000), rewardMinGoodsPiasters: bounded(input.rewardMinGoodsPiasters, 'rewardMinGoodsPiasters', 0, 100_000_000),
      rewardValidDays: bounded(input.rewardValidDays, 'rewardValidDays', 1, 366),
    };
    if (data.endsAt <= data.startsAt) throw new BadRequestException('endsAt must be after startsAt');
    await staffRegion(this.db, user, regionId, admins);
    return this.mutations.run(user, key, 'referral-campaign:create', body, async tx => {
      await staffRegion(tx, user, regionId, admins);
      const row = await tx.referralCampaign.create({ data: { ...data, regionId, createdById: user.id } });
      await this.history(tx, user, row, 'CREATED', reason);
      return view(row, emptyStats(), user);
    });
  }

  /** Two-person rule: the author never switches a campaign on. One active campaign per region. */
  async activate(user: Principal, id: string, key: unknown, body: unknown) {
    if (!admins.includes(user.role)) throw new ForbiddenException();
    const input = object(body, ['expectedVersion', 'note']), version = integer(input.expectedVersion, 'expectedVersion'), note = optionalNote(input.note);
    await this.scoped(this.db, user, id, admins);
    return this.mutations.run(user, key, `referral-campaign:${id}:activate`, body, async tx => {
      const current = await this.scoped(tx, user, id, admins, true);
      if (!['DRAFT', 'PAUSED'].includes(current.status) || current.version !== version) throw new ConflictException('Campaign changed; refresh');
      if (current.createdById === user.id) throw new ForbiddenException('A second staff member activates this campaign');
      if (current.endsAt <= new Date()) throw new ConflictException('This campaign has already ended');
      if (await tx.referralCampaign.count({ where: { regionId: current.regionId, status: 'ACTIVE' } })) throw new ConflictException('Another referral campaign is active in this region; pause or end it first');
      const row = await tx.referralCampaign.update({ where: { id }, data: { status: 'ACTIVE', activatedById: current.activatedById ?? user.id, activatedAt: current.activatedAt ?? new Date(), version: { increment: 1 } } });
      await this.history(tx, user, row, 'ACTIVATED', note);
      return view(row, (await statsOf(tx, [id])).get(id)!, user);
    });
  }

  async pause(user: Principal, id: string, key: unknown, body: unknown) { return this.stop(user, id, key, body, 'PAUSED'); }
  async end(user: Principal, id: string, key: unknown, body: unknown) { return this.stop(user, id, key, body, 'ENDED'); }
  /** Stops new decisions under this campaign. Credits already granted keep their own expiry. */
  private async stop(user: Principal, id: string, key: unknown, body: unknown, status: 'PAUSED' | 'ENDED') {
    if (!admins.includes(user.role)) throw new ForbiddenException();
    const input = object(body, ['expectedVersion', 'reason']), version = integer(input.expectedVersion, 'expectedVersion'), reason = text(input.reason, 'reason', 500);
    await this.scoped(this.db, user, id, admins);
    return this.mutations.run(user, key, `referral-campaign:${id}:${status.toLowerCase()}`, body, async tx => {
      const current = await this.scoped(tx, user, id, admins, true);
      const allowed = status === 'PAUSED' ? current.status === 'ACTIVE' : current.status !== 'ENDED';
      if (!allowed || current.version !== version) throw new ConflictException('Campaign changed; refresh');
      const row = await tx.referralCampaign.update({ where: { id }, data: { status, version: { increment: 1 } } });
      await this.history(tx, user, row, status, reason);
      return view(row, (await statsOf(tx, [id])).get(id)!, user);
    });
  }

  /**
   * Reward-abuse alerts. Regional staff see the alerts of referrals decided on an order of their region; a referral not
   * decided yet has no region, so only SUPER_ADMIN sees it (with no regionId). Only opaque ids, never names or phones.
   */
  async alerts(user: Principal, query: unknown) {
    const input = object(query ?? {}, ['regionId']);
    let where: Prisma.ReferralAlertWhereInput = {};
    if (input.regionId === undefined) { if (user.role !== 'SUPER_ADMIN') { if (!readers.includes(user.role)) throw new ForbiddenException(); throw new BadRequestException('regionId is required'); } }
    else { const regionId = text(input.regionId, 'regionId', 64); await staffRegion(this.db, user, regionId, readers); where = { referral: { order: { regionId } } }; }
    const rows = await this.db.referralAlert.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 200, include: { referral: { select: { id: true, referrerId: true, refereeId: true, outcome: true, attachedAt: true, decisionNote: true, order: { select: { regionId: true } } } } } });
    return { items: rows.map(a => ({ id: a.id, kind: a.kind, detail: a.detail, createdAt: a.createdAt, referralId: a.referralId, referrerId: a.referral.referrerId, refereeId: a.referral.refereeId,
      outcome: a.referral.outcome, decisionNote: a.referral.decisionNote, attachedAt: a.referral.attachedAt, regionId: a.referral.order?.regionId ?? null })), addressRadiusMeters: REFERRAL_ADDRESS_RADIUS_METERS };
  }

  // ---- Helpers ------------------------------------------------------------------------------------------------------

  private async scoped(tx: Tx, user: Principal, id: string, roles: UserRole[], lock = false) {
    text(id, 'campaignId', 64);
    if (lock) await tx.$queryRaw`SELECT id FROM "ReferralCampaign" WHERE id = ${id} FOR UPDATE`;
    const row = await tx.referralCampaign.findUnique({ where: { id } });
    if (!row) throw new NotFoundException();
    await staffRegion(tx, user, row.regionId, roles);
    return row;
  }
  private async history(tx: Tx, user: Principal, row: ReferralCampaign, kind: 'CREATED' | 'ACTIVATED' | 'PAUSED' | 'ENDED', note: string | null) {
    await tx.referralEvent.create({ data: { kind: `CAMPAIGN_${kind}`, campaignId: row.id, actorId: user.id, note } });
    await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: `REFERRAL_CAMPAIGN_${kind}`, entityKind: 'ReferralCampaign', entityId: row.id, detailJson: { regionId: row.regionId, status: row.status, version: row.version, note } } });
  }
}

const key = (r: AuthRequest) => r.headers['idempotency-key'];

@Controller('api')
class ReferralController {
  constructor(private readonly referrals: ReferralService) {}
  @Get('customer/referral') @Header('Cache-Control', 'no-store') mine(@Req() r: AuthRequest) { return this.referrals.mine(r.principal); }
  @Post('customer/referral/attach') @Header('Cache-Control', 'no-store') attach(@Req() r: AuthRequest, @Body() b: unknown) { return this.referrals.attach(r.principal, key(r), b); }
  @Get('admin/referral-campaigns') list(@Req() r: AuthRequest, @Query() q: unknown) { return this.referrals.list(r.principal, q); }
  @Post('admin/referral-campaigns') create(@Req() r: AuthRequest, @Body() b: unknown) { return this.referrals.create(r.principal, key(r), b); }
  @Post('admin/referral-campaigns/:id/activate') activate(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.referrals.activate(r.principal, id, key(r), b); }
  @Post('admin/referral-campaigns/:id/pause') pause(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.referrals.pause(r.principal, id, key(r), b); }
  @Post('admin/referral-campaigns/:id/end') end(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.referrals.end(r.principal, id, key(r), b); }
  @Get('admin/referral-alerts') alerts(@Req() r: AuthRequest, @Query() q: unknown) { return this.referrals.alerts(r.principal, q); }
}

@Module({ controllers: [ReferralController], providers: [ReferralService, Mutations] })
export class ReferralsModule {}
