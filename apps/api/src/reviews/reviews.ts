import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Injectable, Module, NotFoundException, Param, Post, Put, Query, Req } from '@nestjs/common';
import { Prisma, ReviewStatus, ReviewSubjectKind } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AttemptLimit, AuthRequest, Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { activeBranch, customer, managedBranch } from '../commerce/access';
import { integer, object, text } from '../validation';
import { reviewWindowDays } from './review-config';
import { requestOrigin } from '../request-context';

type Db = Prisma.TransactionClient | PrismaService;
const kinds: ReviewSubjectKind[] = ['SHOP', 'RIDER'], reasons = ['ABUSIVE', 'SPAM', 'FAKE', 'PRIVACY', 'OTHER'], staffRoles = ['SUPPORT', 'ADMIN', 'SUPER_ADMIN'], day = 86_400_000;
const month = (at: Date) => at.toISOString().slice(0, 7);
const rate = (value: number | null) => (value === null ? null : Math.round(value * 10) / 10);

/** What counts in an average: published, and never a synthetic order. Hidden reviews and sandbox orders do not move it. */
const counted = (kind: ReviewSubjectKind, ids: string[]): Prisma.ReviewWhereInput => ({ kind, subjectId: { in: ids }, status: 'PUBLISHED', isSandbox: false });

export async function ratings(db: Db, kind: ReviewSubjectKind, ids: string[]): Promise<Map<string, { average: number | null; count: number }>> {
  const rows = ids.length ? await db.review.groupBy({ by: ['subjectId'], where: counted(kind, ids), _avg: { rating: true }, _count: { _all: true } }) : [];
  return new Map(ids.map(id => { const row = rows.find(r => r.subjectId === id); return [id, { average: rate(row?._avg.rating ?? null), count: row?._count._all ?? 0 }]; }));
}
export const rating = async (db: Db, kind: ReviewSubjectKind, id: string) => (await ratings(db, kind, [id])).get(id)!;

const comment = (value: unknown): string | null => {
  if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) return null;
  return text(value, 'comment', 500);
};

@Injectable()
export class ReviewService {
  private readonly writes = new AttemptLimit('review:write', 20, 'Too many review changes; wait a minute');
  private readonly reports = new AttemptLimit('review:report', 10, 'Too many reports; wait a minute');
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations) {}

  private regions(user: Principal): Prisma.RegionWhereInput { return user.role === 'SUPER_ADMIN' ? {} : { members: { some: { userId: user.id } } }; }
  private staff(user: Principal) { if (!staffRoles.includes(user.role)) throw new ForbiddenException(); }
  private async deskRegion(db: Db, user: Principal, raw: unknown) {
    this.staff(user);
    const id = text(raw, 'regionId', 64);
    if (!await db.region.findFirst({ where: { id, ...this.regions(user) }, select: { id: true } })) throw new NotFoundException();
    return id;
  }
  private kind(raw: string): ReviewSubjectKind { if (!kinds.includes(raw as ReviewSubjectKind)) throw new BadRequestException('Invalid kind'); return raw as ReviewSubjectKind; }

  private async deliveredAt(db: Db, order: { id: string; updatedAt: Date; deliveryCompletion: { occurredAt: Date } | null }) {
    if (order.deliveryCompletion) return order.deliveryCompletion.occurredAt;
    return (await db.auditLog.findFirst({ where: { action: 'LIVE_ORDER_DELIVERED', entityKind: 'Order', entityId: order.id }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } }))?.createdAt ?? order.updatedAt;
  }
  private async ownOrder(db: Db, user: Principal, orderId: string) {
    const order = await db.order.findFirst({ where: { id: orderId, customerId: user.id }, select: { id: true, regionId: true, status: true, isSandbox: true, updatedAt: true,
      deliveryCompletion: { select: { occurredAt: true } }, dispatchAssignment: { select: { route: { select: { riderId: true } } } },
      vendorOrders: { orderBy: { id: 'asc' }, select: { status: true, branchId: true, branch: { select: { label: true, vendor: { select: { name: true } } } } } } } });
    if (!order) throw new NotFoundException();
    return order;
  }
  /** Only what really belongs to the order: shops whose part was delivered, and the rider who delivered it. */
  private subjects(order: Awaited<ReturnType<ReviewService['ownOrder']>>) {
    if (order.status !== 'DELIVERED') return [];
    const shops = order.vendorOrders.filter(part => part.status === 'DELIVERED').map(part => ({ kind: 'SHOP' as const, subjectId: part.branchId, name: part.branch.vendor.name === part.branch.label ? part.branch.label : `${part.branch.vendor.name} • ${part.branch.label}` }));
    const riderId = order.dispatchAssignment?.route.riderId;
    return riderId ? [...shops, { kind: 'RIDER' as const, subjectId: riderId, name: 'المندوب' }] : shops;
  }
  private async windowOpen(db: Db, order: Parameters<ReviewService['deliveredAt']>[1]) {
    const days = reviewWindowDays();
    if (days === null) throw new ConflictException('Reviews are not open');
    if (Date.now() > (await this.deliveredAt(db, order)).getTime() + days * day) throw new ConflictException('The review window for this order has closed');
  }

  /** What the customer can rate on this order, and what they already rated. */
  async forOrder(user: Principal, rawOrderId: string) {
    customer(user);
    const order = await this.ownOrder(this.db, user, text(rawOrderId, 'orderId', 64)), subjects = this.subjects(order);
    const mine = await this.db.review.findMany({ where: { orderId: order.id, authorId: user.id }, select: { kind: true, subjectId: true, rating: true, comment: true, edited: true, version: true } });
    let open = reviewWindowDays() !== null && subjects.length > 0;
    if (open) try { await this.windowOpen(this.db, order); } catch { open = false; }
    return { orderId: order.id, open, items: subjects.map(subject => {
      const review = mine.find(row => row.kind === subject.kind && row.subjectId === subject.subjectId);
      return { ...subject, review: review ? { rating: review.rating, comment: review.comment, edited: review.edited, version: review.version } : null, canReview: open && (!review || !review.edited) };
    }) };
  }

  /** The stars, words and expected version of a rating write, checked before anything is read. */
  private ratingInput(body: unknown) {
    const input = object(body, ['rating', 'comment', 'expectedVersion']), stars = integer(input.rating, 'rating', 1);
    if (stars > 5) throw new BadRequestException('Invalid rating');
    const words = comment(input.comment), version = input.expectedVersion === undefined ? null : integer(input.expectedVersion, 'expectedVersion');
    if (reviewWindowDays() === null) throw new ConflictException('Reviews are not open');
    return { stars, words, version };
  }
  /** The first rating, or its one edit. The same rules for every source; `source` names the one row it belongs to. */
  private async write(tx: Prisma.TransactionClient, user: Principal, source: { orderId: string } | { anythingOrderId: string }, row: { regionId: string; isSandbox: boolean }, kind: ReviewSubjectKind, subjectId: string, input: ReturnType<ReviewService['ratingInput']>) {
    const { stars, words, version } = input;
    const existing = await tx.review.findFirst({ where: { ...source, kind, subjectId }, select: { id: true, version: true, edited: true, authorId: true } });
    if (!existing) {
      if (version !== null) throw new NotFoundException();
      const created = await tx.review.create({ data: { ...source, regionId: row.regionId, kind, subjectId, authorId: user.id, rating: stars, comment: words, isSandbox: row.isSandbox }, select: { id: true, version: true } });
      return { id: created.id, version: created.version, rating: stars };
    }
    if (existing.authorId !== user.id) throw new NotFoundException();
    if (version === null) throw new ConflictException('You already rated this; refresh to edit it');
    if (existing.edited) throw new ConflictException('A rating can be edited once');
    // Status is not touched: an edit keeps whatever moderation decided.
    const changed = await tx.review.updateMany({ where: { id: existing.id, version, edited: false }, data: { rating: stars, comment: words, edited: true, version: { increment: 1 } } });
    if (!changed.count) throw new ConflictException('Review changed; refresh');
    return { id: existing.id, version: version + 1, rating: stars };
  }

  /** Writes the customer's rating, or edits it once. The answer holds no text, so a stored receipt keeps none. */
  async rate(user: Principal, rawOrderId: string, rawKind: string, rawSubject: string, key: unknown, body: unknown) {
    customer(user);
    const orderId = text(rawOrderId, 'orderId', 64), kind = this.kind(rawKind), subjectId = text(rawSubject, 'subjectId', 64);
    const input = this.ratingInput(body);
    await this.writes.hit(this.db, user.id);
    return this.mutations.run(user, key, `review:${orderId}:${kind}:${subjectId}`, body, async tx => {
      const order = await this.ownOrder(tx, user, orderId);
      if (order.status !== 'DELIVERED') throw new ConflictException('Only a delivered order can be rated');
      if (!this.subjects(order).some(s => s.kind === kind && s.subjectId === subjectId)) throw new NotFoundException();
      await this.windowOpen(tx, order);
      return this.write(tx, user, { orderId }, order, kind, subjectId, input);
    });
  }

  // ---- Order anything (docs/production/ANYTHING_ORDERS.md) ----------------------------------------------------------
  // There is no shop to rate: the customer named it, the platform has no account for it. Only the Rider who held the
  // request, once it was delivered (also when the customer then disputed the receipt), within the same window.

  private async ownAnything(db: Db, user: Principal, id: string) {
    const row = await db.anythingOrder.findFirst({ where: { id, customerId: user.id }, select: { id: true, regionId: true, status: true, riderId: true, deliveredAt: true } });
    if (!row) throw new NotFoundException();
    return row;
  }
  private anythingSubjects(row: Awaited<ReturnType<ReviewService['ownAnything']>>) {
    return (row.status === 'DELIVERED' || row.status === 'DISPUTED') && row.riderId && row.deliveredAt ? [{ kind: 'RIDER' as const, subjectId: row.riderId, name: 'المندوب' }] : [];
  }
  private anythingWindowOpen(row: { deliveredAt: Date | null }) {
    const days = reviewWindowDays();
    if (days === null) throw new ConflictException('Reviews are not open');
    if (!row.deliveredAt || Date.now() > row.deliveredAt.getTime() + days * day) throw new ConflictException('The review window for this order has closed');
  }

  /** The same answer as for an order: the Rider to rate, and what the customer already said. */
  async forAnything(user: Principal, rawId: string) {
    customer(user);
    const row = await this.ownAnything(this.db, user, text(rawId, 'anythingOrderId', 64)), subjects = this.anythingSubjects(row);
    const mine = await this.db.review.findMany({ where: { anythingOrderId: row.id, authorId: user.id }, select: { kind: true, subjectId: true, rating: true, comment: true, edited: true, version: true } });
    let open = reviewWindowDays() !== null && subjects.length > 0;
    if (open) try { this.anythingWindowOpen(row); } catch { open = false; }
    return { orderId: row.id, open, items: subjects.map(subject => {
      const review = mine.find(r => r.kind === subject.kind && r.subjectId === subject.subjectId);
      return { ...subject, review: review ? { rating: review.rating, comment: review.comment, edited: review.edited, version: review.version } : null, canReview: open && (!review || !review.edited) };
    }) };
  }

  async rateAnything(user: Principal, rawId: string, rawKind: string, rawSubject: string, key: unknown, body: unknown) {
    customer(user);
    const id = text(rawId, 'anythingOrderId', 64), kind = this.kind(rawKind), subjectId = text(rawSubject, 'subjectId', 64);
    const input = this.ratingInput(body);
    await this.writes.hit(this.db, user.id);
    return this.mutations.run(user, key, `review:anything:${id}:${kind}:${subjectId}`, body, async tx => {
      const row = await this.ownAnything(tx, user, id);
      if (row.status !== 'DELIVERED' && row.status !== 'DISPUTED') throw new ConflictException('Only a delivered request can be rated');
      if (!this.anythingSubjects(row).some(s => s.kind === kind && s.subjectId === subjectId)) throw new NotFoundException();
      this.anythingWindowOpen(row);
      // Order-anything requests are real cash requests: never synthetic, so the rating counts in the Rider's average.
      return this.write(tx, user, { anythingOrderId: id }, { regionId: row.regionId, isSandbox: false }, kind, subjectId, input);
    });
  }

  /** What anybody browsing a shop sees: the average and a few words. No name, phone or id of the writer. */
  async publicShop(user: Principal, rawId: string) {
    customer(user);
    const id = text(rawId, 'branchId', 64);
    if (!await this.db.vendorBranch.findFirst({ where: { id, ...activeBranch }, select: { id: true } })) throw new NotFoundException();
    const [summary, recent] = await Promise.all([rating(this.db, 'SHOP', id),
      this.db.review.findMany({ where: { ...counted('SHOP', [id]), comment: { not: null } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 10, select: { rating: true, comment: true, createdAt: true } })]);
    return { ...summary, recent: recent.map(row => ({ rating: row.rating, comment: row.comment, month: month(row.createdAt) })) };
  }

  /** Who may see a review at all: its writer, the shop, the rider, staff of its region, and customers browsing a published shop review. */
  private async visible(db: Db, user: Principal, id: string) {
    const row = await db.review.findUnique({ where: { id }, select: { id: true, kind: true, subjectId: true, regionId: true, status: true, authorId: true, isSandbox: true, version: true } });
    if (!row) return null;
    let allowed = false;
    if (user.role === 'CUSTOMER') allowed = row.authorId === user.id || (row.kind === 'SHOP' && row.status === 'PUBLISHED' && !row.isSandbox && !!await db.vendorBranch.findFirst({ where: { id: row.subjectId, ...activeBranch }, select: { id: true } }));
    else if (user.role === 'MERCHANT') allowed = row.kind === 'SHOP' && !!await db.branchMembership.findFirst({ where: { userId: user.id, branchId: row.subjectId }, select: { userId: true } });
    else if (user.role === 'RIDER') allowed = row.kind === 'RIDER' && !!await db.rider.findFirst({ where: { id: row.subjectId, userId: user.id }, select: { id: true } });
    else if (staffRoles.includes(user.role)) allowed = user.role === 'SUPER_ADMIN' || !!await db.regionMembership.findFirst({ where: { userId: user.id, regionId: row.regionId }, select: { userId: true } });
    return allowed ? row : null;
  }

  async report(user: Principal, rawId: string, key: unknown, body: unknown) {
    const id = text(rawId, 'reviewId', 64), input = object(body, ['reasonCode', 'note']), reasonCode = String(input.reasonCode);
    if (!reasons.includes(reasonCode)) throw new BadRequestException('Invalid reasonCode');
    const note = input.note === undefined || input.note === null ? null : text(input.note, 'note', 200);
    await this.reports.hit(this.db, user.id);
    return this.mutations.run(user, key, `review:${id}:report`, body, async tx => {
      const review = await this.visible(tx, user, id);
      if (!review) throw new NotFoundException();
      if (review.authorId === user.id) throw new ForbiddenException('You cannot report your own review');
      if (await tx.reviewReport.count({ where: { reviewId: id, reporterId: user.id } })) throw new ConflictException('You already reported this review');
      const row = await tx.reviewReport.create({ data: { reviewId: id, reporterId: user.id, reasonCode, note }, select: { id: true } });
      return { id: row.id, reported: true };
    });
  }

  private shop(user: Principal) { if (user.role !== 'MERCHANT') throw new ForbiddenException(); }
  /** A shop sees the published ratings of its own branch, and whether an appeal is already open. */
  async forShop(user: Principal, query: unknown) {
    this.shop(user);
    const branchId = text(object(query, ['branchId']).branchId, 'branchId', 64);
    await managedBranch(this.db, user, branchId);
    const [summary, rows] = await Promise.all([rating(this.db, 'SHOP', branchId),
      this.db.review.findMany({ where: { kind: 'SHOP', subjectId: branchId, status: 'PUBLISHED' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 50, select: { id: true, rating: true, comment: true, createdAt: true, isSandbox: true, appeal: { select: { status: true, outcome: true } } } })]);
    return { ...summary, items: rows.map(row => ({ id: row.id, rating: row.rating, comment: row.comment, month: month(row.createdAt), synthetic: row.isSandbox, appeal: row.appeal })) };
  }
  async appeal(user: Principal, rawId: string, key: unknown, body: unknown) {
    this.shop(user);
    const id = text(rawId, 'reviewId', 64), note = text(object(body, ['note']).note, 'note', 300);
    await this.writes.hit(this.db, user.id);
    return this.mutations.run(user, key, `review:${id}:appeal`, body, async tx => {
      const review = await this.visible(tx, user, id);
      if (!review) throw new NotFoundException();
      if (review.status !== 'PUBLISHED') throw new ConflictException('Only a published review can be appealed');
      if (await tx.reviewAppeal.count({ where: { reviewId: id } })) throw new ConflictException('This review was already appealed');
      const row = await tx.reviewAppeal.create({ data: { reviewId: id, appellantId: user.id, note }, select: { id: true } });
      return { id: row.id, status: 'OPEN' };
    });
  }

  /** Riders see their own average and count. Nothing about who rated. */
  async forRider(user: Principal) {
    if (user.role !== 'RIDER') throw new ForbiddenException();
    const rider = await this.db.rider.findUnique({ where: { userId: user.id }, select: { id: true } });
    if (!rider) throw new NotFoundException();
    return rating(this.db, 'RIDER', rider.id);
  }
  async riderForStaff(user: Principal, rawId: string, query: unknown) {
    const regionId = await this.deskRegion(this.db, user, object(query, ['regionId']).regionId), id = text(rawId, 'riderId', 64);
    if (!await this.db.rider.findFirst({ where: { id, regionId }, select: { id: true } })) throw new NotFoundException();
    return rating(this.db, 'RIDER', id);
  }

  /** Reported reviews and appeals of one region, 50 at a time. WAITING (the default): what nobody decided yet, that is an
   *  open appeal (these come first, the bell counts them) or a report newer than the last decision on the review; oldest
   *  first. HANDLED: the rest, newest first. No writer is named; the report reasons are listed without who sent them.
   *  `source` says whether the rating came from an order or an order-anything request; neither id is returned. */
  async queue(user: Principal, query: unknown) {
    const input = object(query, ['regionId', 'state', 'after']), regionId = await this.deskRegion(this.db, user, input.regionId);
    const state = input.state === undefined ? 'WAITING' : input.state;
    if (state !== 'WAITING' && state !== 'HANDLED') throw new BadRequestException('Invalid state');
    // The cursor says which part of the list it was in, because an appeal may be decided between two pages.
    const after = input.after === undefined ? null : /^([01])-([a-z0-9]{1,64})$/.exec(text(input.after, 'after', 80));
    if (input.after !== undefined && !after) throw new BadRequestException('Invalid after');
    const from = after && await this.db.review.findFirst({ where: { id: after[2], regionId }, select: { id: true, createdAt: true } });
    if (after && !from) throw new NotFoundException();
    const found = await this.db.$queryRaw<{ id: string; part: number }[]>`
      SELECT q.id, q.part FROM (
        SELECT r.id, r."createdAt", CASE WHEN a.status = 'OPEN' THEN 0 ELSE 1 END AS part,
          COALESCE(a.status = 'OPEN', false) OR EXISTS (SELECT 1 FROM "ReviewReport" p WHERE p."reviewId" = r.id
            AND p."createdAt" >= COALESCE((SELECT max(e."createdAt") FROM "ReviewModerationEvent" e WHERE e."reviewId" = r.id), '-infinity')) AS waiting
        FROM "Review" r LEFT JOIN "ReviewAppeal" a ON a."reviewId" = r.id
        WHERE r."regionId" = ${regionId} AND (a.id IS NOT NULL OR EXISTS (SELECT 1 FROM "ReviewReport" p WHERE p."reviewId" = r.id))
      ) q WHERE q.waiting = ${state === 'WAITING'}
        ${!from ? Prisma.empty : state === 'WAITING' ? Prisma.sql`AND (q.part, q."createdAt", q.id) > (${Number(after![1])}::int, ${from.createdAt}::timestamptz, ${from.id})` : Prisma.sql`AND (q."createdAt", q.id) < (${from.createdAt}::timestamptz, ${from.id})`}
      ORDER BY ${state === 'WAITING' ? Prisma.sql`q.part, q."createdAt", q.id` : Prisma.sql`q."createdAt" DESC, q.id DESC`} LIMIT 51`;
    const page = found.slice(0, 50), last = page.at(-1);
    const unsorted = await this.db.review.findMany({ where: { id: { in: page.map(r => r.id) } },
      select: { id: true, kind: true, anythingOrderId: true, rating: true, comment: true, status: true, version: true, isSandbox: true, createdAt: true, reports: { orderBy: { createdAt: 'asc' }, select: { reasonCode: true, note: true } }, appeal: { select: { status: true, note: true, outcome: true } },
        events: { orderBy: { createdAt: 'desc' }, take: 3, select: { action: true, outcome: true, reason: true, createdAt: true } } } });
    const rows = page.flatMap(({ id }) => unsorted.find(row => row.id === id) ?? []);
    return { nextAfter: found.length > 50 && last ? `${last.part}-${last.id}` : null, items: rows.map(row => ({ id: row.id, kind: row.kind, source: row.anythingOrderId ? 'ANYTHING' : 'ORDER', rating: row.rating, comment: row.comment, status: row.status, version: row.version, synthetic: row.isSandbox, createdAt: row.createdAt, reports: row.reports, appeal: row.appeal, events: row.events })) };
  }
  private async scoped(tx: Prisma.TransactionClient, user: Principal, id: string) {
    const row = await tx.review.findFirst({ where: { id, region: this.regions(user) }, select: { id: true, status: true, version: true } });
    if (!row) throw new NotFoundException();
    return row;
  }
  async moderate(user: Principal, rawId: string, key: unknown, body: unknown) {
    this.staff(user);
    const id = text(rawId, 'reviewId', 64), input = object(body, ['action', 'reason', 'expectedVersion']), action = String(input.action);
    if (action !== 'HIDE' && action !== 'RESTORE') throw new BadRequestException('Invalid action');
    const reason = text(input.reason, 'reason', 300), version = integer(input.expectedVersion, 'expectedVersion');
    return this.mutations.run(user, key, `review:${id}:moderate`, body, async tx => {
      const row = await this.scoped(tx, user, id), from: ReviewStatus = action === 'HIDE' ? 'PUBLISHED' : 'HIDDEN', to: ReviewStatus = action === 'HIDE' ? 'HIDDEN' : 'PUBLISHED';
      if (row.version !== version || row.status !== from) throw new ConflictException('Review changed; refresh');
      // Only the state changes. The rating and the words stay exactly as the customer wrote them.
      const changed = await tx.review.updateMany({ where: { id, version, status: from }, data: { status: to, version: { increment: 1 } } });
      if (!changed.count) throw new ConflictException('Review changed; refresh');
      await tx.reviewModerationEvent.create({ data: { reviewId: id, actorId: user.id, action, reason } });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: action === 'HIDE' ? 'REVIEW_HIDDEN' : 'REVIEW_RESTORED', entityKind: 'Review', entityId: id, detailJson: { reason } } });
      return { id, status: to, version: version + 1 };
    });
  }
  async decide(user: Principal, rawId: string, key: unknown, body: unknown) {
    this.staff(user);
    const id = text(rawId, 'reviewId', 64), input = object(body, ['outcome', 'reason', 'expectedVersion']), outcome = String(input.outcome);
    if (outcome !== 'HIDE' && outcome !== 'KEEP') throw new BadRequestException('Invalid outcome');
    const reason = text(input.reason, 'reason', 300), version = integer(input.expectedVersion, 'expectedVersion');
    return this.mutations.run(user, key, `review:${id}:decide`, body, async tx => {
      const row = await this.scoped(tx, user, id);
      if (row.version !== version) throw new ConflictException('Review changed; refresh');
      const now = new Date(), closed = await tx.reviewAppeal.updateMany({ where: { reviewId: id, status: 'OPEN' }, data: { status: 'DECIDED', outcome, decidedById: user.id, decisionReason: reason, decidedAt: now } });
      if (!closed.count) { if (await tx.reviewAppeal.count({ where: { reviewId: id } })) throw new ConflictException('This appeal was already decided'); throw new NotFoundException(); }
      const status: ReviewStatus = outcome === 'HIDE' ? 'HIDDEN' : row.status;
      const changed = await tx.review.updateMany({ where: { id, version }, data: { status, version: { increment: 1 } } });
      if (!changed.count) throw new ConflictException('Review changed; refresh');
      await tx.reviewModerationEvent.create({ data: { reviewId: id, actorId: user.id, action: 'APPEAL_DECIDED', outcome, reason } });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'REVIEW_APPEAL_DECIDED', entityKind: 'Review', entityId: id, detailJson: { outcome, reason } } });
      return { id, status, version: version + 1, appeal: 'DECIDED' };
    });
  }
}

@Controller('api')
class ReviewController {
  constructor(private readonly reviews: ReviewService) {}
  @Get('orders/:orderId/reviews') forOrder(@Req() r: AuthRequest, @Param('orderId') id: string) { return this.reviews.forOrder(r.principal, id); }
  @Put('orders/:orderId/reviews/:kind/:subjectId') rate(@Req() r: AuthRequest, @Param('orderId') o: string, @Param('kind') k: string, @Param('subjectId') s: string, @Body() b: unknown) { return this.reviews.rate(r.principal, o, k, s, r.headers['idempotency-key'], b); }
  @Get('anything/orders/:id/reviews') forAnything(@Req() r: AuthRequest, @Param('id') id: string) { return this.reviews.forAnything(r.principal, id); }
  @Put('anything/orders/:id/reviews/:kind/:subjectId') rateAnything(@Req() r: AuthRequest, @Param('id') o: string, @Param('kind') k: string, @Param('subjectId') s: string, @Body() b: unknown) { return this.reviews.rateAnything(r.principal, o, k, s, r.headers['idempotency-key'], b); }
  @Get('catalog/branches/:id/reviews') shop(@Req() r: AuthRequest, @Param('id') id: string) { return this.reviews.publicShop(r.principal, id); }
  @Post('reviews/:id/reports') report(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.reviews.report(r.principal, id, r.headers['idempotency-key'], b); }
  @Get('merchant/reviews') forShop(@Req() r: AuthRequest, @Query() q: unknown) { return this.reviews.forShop(r.principal, q); }
  @Post('reviews/:id/appeal') appeal(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.reviews.appeal(r.principal, id, r.headers['idempotency-key'], b); }
  @Get('rider/rating') forRider(@Req() r: AuthRequest) { return this.reviews.forRider(r.principal); }
  @Get('moderation/riders/:id/rating') riderForStaff(@Req() r: AuthRequest, @Param('id') id: string, @Query() q: unknown) { return this.reviews.riderForStaff(r.principal, id, q); }
  @Get('moderation/reviews') queue(@Req() r: AuthRequest, @Query() q: unknown) { return this.reviews.queue(r.principal, q); }
  @Post('reviews/:id/moderation') moderate(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.reviews.moderate(r.principal, id, r.headers['idempotency-key'], b); }
  @Post('reviews/:id/appeal/decision') decide(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.reviews.decide(r.principal, id, r.headers['idempotency-key'], b); }
}

@Module({ controllers: [ReviewController], providers: [ReviewService, Mutations] })
export class ReviewModule {}
