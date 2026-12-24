import { BadRequestException, ConflictException, Controller, ForbiddenException, Get, Header, Injectable, NotFoundException, Param, Post, Body, Query, Req } from '@nestjs/common';
import { Prisma, PrismaClient, UserRole } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import { AttemptLimit, AuthRequest, Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { integer, object, text } from '../validation';
import { BRANCH_TIME_ZONE, cairoInstant } from '../domain/branch-hours';
import { currentCustomer } from './access';
import { cartInclude } from './cart';
import { hoursInclude, openState } from './hours';
import { emitOrderNotice } from './order-notices';
import { assertLiveRegion, endedOrderStatuses } from '../cod/live-config';
import { ScheduledRules, scheduledRules } from './scheduled-config';
import { requestOrigin } from '../request-context';

/**
 * Scheduled orders (directive F10.7, docs/production/SCHEDULED_ORDERS.md). Times are stored in UTC; slots are laid out
 * on the Africa/Cairo wall clock, from local midnight, in steps of SCHEDULED_SLOT_MINUTES.
 *
 * A slot is offered when every branch of the basket is open at its start (weekly hours minus closures), it starts
 * after now plus the longest preparation time and the dispatch lead, and it lies within SCHEDULED_MAX_DAYS_AHEAD.
 * Capacity is one counter row per region and slot, raised only by a conditional increment, so concurrent checkouts
 * can never take more places than SCHEDULED_SLOT_CAPACITY.
 */
type Tx = Prisma.TransactionClient;
const MINUTE = 60_000, DAY = 86_400_000;
const activeCancellation = { status: { in: ['REQUESTED', 'PROCESSING', 'DISPUTED'] as ('REQUESTED' | 'PROCESSING' | 'DISPUTED')[] } };
const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: BRANCH_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });
const clockFormat = new Intl.DateTimeFormat('en-US', { timeZone: BRANCH_TIME_ZONE, hourCycle: 'h23', hour: 'numeric', minute: 'numeric', second: 'numeric' });
/** The Cairo civil date of an instant, YYYY-MM-DD. */
export const cairoDay = (ms: number) => dayFormat.format(new Date(ms));

const timeFormat = new Intl.DateTimeFormat('en-GB', { timeZone: BRANCH_TIME_ZONE, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' });
/** Cairo wall-clock labels, so that apps show the shop's local time whatever the phone's zone. */
export const cairoLocal = (at: Date | null) => at ? { day: cairoDay(at.getTime()), time: timeFormat.format(at) } : null;

/** Off (null) while the owner has not set D15. */
export function rulesOrOff(): ScheduledRules | null { return scheduledRules().rules; }
export function requireRules(): ScheduledRules {
  const rules = rulesOrOff();
  if (!rules) throw new ConflictException('Scheduled orders are not available');
  return rules;
}

/** Every slot start between two instants, on the Cairo wall clock. */
export function slotStarts(slotMinutes: number, from: number, to: number): number[] {
  const [y, m, d] = cairoDay(from - DAY).split('-').map(Number), out = new Set<number>();
  for (let i = 0; ; i++) {
    const first = cairoInstant(y, m, d + i, 0);
    if (first > to) break;
    for (let minute = 0; minute < 1440; minute += slotMinutes) { const t = cairoInstant(y, m, d + i, minute); if (t >= from && t <= to) out.add(t); }
  }
  return [...out].sort((a, b) => a - b);
}
/** Whether an instant is exactly a slot start (to the millisecond). */
export function isSlotStart(slotMinutes: number, ms: number): boolean {
  if (ms % 1000) return false;
  const p: Record<string, number> = {};
  for (const part of clockFormat.formatToParts(new Date(ms))) if (part.type !== 'literal') p[part.type] = Number(part.value);
  const minute = p.hour * 60 + p.minute;
  if (p.second || minute % slotMinutes) return false;
  const [y, mo, d] = cairoDay(ms).split('-').map(Number);
  return cairoInstant(y, mo, d, minute) === ms;
}

type SlotBranch = { id: string; isActive: boolean; readyInSeconds: number | null; hours: { weekday: number; openMinute: number; closeMinute: number }[]; closures: { startsAt: Date; endsAt: Date }[] };
export const slotBranchSelect = { id: true, isActive: true, readyInSeconds: true, ...hoursInclude } satisfies Prisma.VendorBranchSelect;

/** The stretches in which a branch is open between two instants, walked with its own open/close changes. */
function openSpans(branch: SlotBranch, from: number, to: number): [number, number][] {
  const spans: [number, number][] = [];
  let t = from;
  for (let guard = 0; t <= to && guard < 400; guard++) {
    const s = openState(branch, new Date(t));
    if (s.open) { const end = s.nextClosesAt ? s.nextClosesAt.getTime() : t + 13 * DAY; spans.push([t, end]); t = end; }
    else if (!s.nextOpensAt) break;
    else t = s.nextOpensAt.getTime();
  }
  return spans;
}

/** The slot starts a basket of these branches may book now, before capacity. */
export function offeredStarts(rules: ScheduledRules, branches: SlotBranch[], now: number): number[] {
  if (!branches.length) return [];
  const prep = Math.max(0, ...branches.map(b => (b.readyInSeconds ?? 0) * 1000));
  const from = now + Math.max(prep, rules.dispatchLeadMinutes * MINUTE) + 1, to = now + rules.maxDaysAhead * DAY;
  const spans = branches.map(b => openSpans(b, from, to));
  return slotStarts(rules.slotMinutes, from, to).filter(t => spans.every(list => list.some(([a, b]) => a <= t && t < b)));
}

/** Refuses a time that is not one of the offered slot starts for these branches right now. */
export function assertSlotOffered(rules: ScheduledRules, branches: SlotBranch[], at: Date, now = Date.now()): void {
  const t = at.getTime();
  if (!isSlotStart(rules.slotMinutes, t)) throw new BadRequestException('scheduledFor must be the start of a slot');
  if (!offeredStarts(rules, branches, now).includes(t)) throw new ConflictException('This time is not available; choose another slot');
}

/** Takes one place in a slot, atomically: the increment happens only while the counter is under capacity. */
export async function takeSlot(tx: Tx, regionId: string, startsAt: Date, capacity: number): Promise<void> {
  const rows = await tx.$queryRaw<{ taken: number }[]>`
    INSERT INTO "ScheduledSlot" ("id", "regionId", "startsAt", "taken", "updatedAt") VALUES (${randomUUID()}, ${regionId}, ${startsAt}, 1, CURRENT_TIMESTAMP)
    ON CONFLICT ("regionId", "startsAt") DO UPDATE SET "taken" = "ScheduledSlot"."taken" + 1, "updatedAt" = CURRENT_TIMESTAMP
    WHERE "ScheduledSlot"."taken" < ${capacity}
    RETURNING "taken"`;
  if (!rows.length) throw new ConflictException('This slot is full; choose another one');
}
export async function releaseSlot(tx: Tx, regionId: string, startsAt: Date): Promise<void> {
  await tx.$executeRaw`UPDATE "ScheduledSlot" SET "taken" = "taken" - 1, "updatedAt" = CURRENT_TIMESTAMP WHERE "regionId" = ${regionId} AND "startsAt" = ${startsAt} AND "taken" > 0`;
}

/** Parses the optional `scheduledFor` of a checkout. Undefined or null: deliver now. */
export function scheduledInput(value: unknown): Date | null {
  if (value === undefined || value === null) return null;
  const raw = text(value, 'scheduledFor', 40), at = new Date(raw);
  if (!/^\d{4}-\d{2}-\d{2}T/.test(raw) || !Number.isFinite(at.getTime())) throw new BadRequestException('Invalid scheduledFor');
  return at;
}

/** Times of a scheduled order shifted from the quote's own clock (priced "now") to its dispatch start. */
export function shiftedFromQuote(consentAt: number, dispatchAt: Date, at: number): Date { return new Date(dispatchAt.getTime() + (at - consentAt)); }

const staff: UserRole[] = ['SUPPORT', 'ADMIN', 'SUPER_ADMIN'];
async function staffRegion(db: Tx, user: Principal, regionId: string) {
  if (!staff.includes(user.role)) throw new ForbiddenException();
  if (user.role === 'SUPER_ADMIN') return;
  if (!await db.regionMembership.findFirst({ where: { userId: user.id, regionId, user: { isActive: true, role: user.role } } })) throw new NotFoundException();
}

@Injectable()
export class ScheduledOrders {
  private readonly reschedules = new AttemptLimit('order:reschedule', 10, 'Too many changes; try again in a minute');
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations) {}

  /** The next slots for the customer's basket. Availability only: never how many orders others placed. */
  async slots(user: Principal) {
    await currentCustomer(this.db, user);
    const rules = rulesOrOff();
    if (!rules) return { enabled: false };
    const cart = await this.db.cart.findUnique({ where: { customerId: user.id }, include: cartInclude });
    if (!cart || !cart.items.length) throw new ConflictException('Cart empty; add something first');
    const branches = [...new Map(cart.items.map(i => [i.product.branch.id, i.product.branch])).values()];
    return { ...(await this.listing(rules, cart.regionId, branches)), cartVersion: cart.version };
  }

  /** The slots an existing scheduled order of this customer could move to. */
  async orderSlots(user: Principal, orderId: string) {
    await currentCustomer(this.db, user);
    const order = await this.db.order.findFirst({ where: { id: orderId, customerId: user.id }, include: { vendorOrders: { where: { status: { notIn: ['CANCELLED', 'RETURNED'] } }, include: { branch: { select: slotBranchSelect } } } } });
    if (!order) throw new NotFoundException();
    const rules = rulesOrOff();
    if (!rules) return { enabled: false };
    if (!order.scheduledFor) throw new ConflictException('This order is not scheduled');
    return { ...(await this.listing(rules, order.regionId, order.vendorOrders.map(v => v.branch))), orderVersion: order.version };
  }

  private async listing(rules: ScheduledRules, regionId: string, branches: SlotBranch[]) {
    const starts = offeredStarts(rules, branches, Date.now());
    const taken = starts.length ? await this.db.scheduledSlot.findMany({ where: { regionId, startsAt: { gte: new Date(starts[0]), lte: new Date(starts[starts.length - 1]) }, taken: { gte: rules.slotCapacity } }, select: { startsAt: true } }) : [];
    const full = new Set(taken.map(s => s.startsAt.getTime()));
    return { enabled: true, timeZone: BRANCH_TIME_ZONE, slotMinutes: rules.slotMinutes,
      slots: starts.map(t => { const end = new Date(t + rules.slotMinutes * MINUTE); return { startsAt: new Date(t).toISOString(), endsAt: end.toISOString(), day: cairoDay(t), from: timeFormat.format(new Date(t)), to: timeFormat.format(end), available: !full.has(t) }; }) };
  }

  /**
   * Moves a scheduled order to another slot: before any shop accepted it and before its dispatch starts. The new place
   * is taken and the old one given back in the same transaction; the delivery deadline and readiness move with it.
   */
  async reschedule(user: Principal, orderId: string, key: unknown, body: unknown) {
    await currentCustomer(this.db, user);
    const input = object(body, ['scheduledFor', 'expectedVersion']), expectedVersion = integer(input.expectedVersion, 'expectedVersion');
    const at = scheduledInput(input.scheduledFor);
    if (!at) throw new BadRequestException('scheduledFor is required');
    const replay = await this.mutations.replay(user, key, `order:${orderId}:reschedule`, body);
    if (replay) return replay;
    await this.reschedules.hit(this.db, user.id);
    return this.mutations.run(user, key, `order:${orderId}:reschedule`, body, async tx => {
      await currentCustomer(tx, user);
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
      const order = await tx.order.findFirst({ where: { id: orderId, customerId: user.id }, include: { vendorOrders: { include: { branch: { select: slotBranchSelect } } }, dispatchJob: { select: { id: true } }, cancellations: { where: activeCancellation, select: { id: true } } } });
      if (!order) throw new NotFoundException();
      if (!order.isSandbox) assertLiveRegion(order.regionId);
      const rules = requireRules();
      if (!order.scheduledFor || !order.dispatchAt || !order.slotHeld) throw new ConflictException('This order is not scheduled');
      if (order.version !== expectedVersion) throw new ConflictException('Order changed; reload it');
      if (order.status !== 'PENDING_CONFIRMATION' || order.cancellations.length || order.dispatchJob || order.vendorOrders.some(v => v.status !== 'PENDING') || order.dispatchAt.getTime() <= Date.now())
        throw new ConflictException('Too late to change the time: a shop already accepted it or its preparation started');
      if (at.getTime() === order.scheduledFor.getTime()) throw new ConflictException('This is already the time of the order');
      assertSlotOffered(rules, order.vendorOrders.map(v => v.branch), at);
      await takeSlot(tx, order.regionId, at, rules.slotCapacity);
      await releaseSlot(tx, order.regionId, order.scheduledFor);
      const delta = at.getTime() - order.scheduledFor.getTime(), dispatchAt = new Date(at.getTime() - rules.dispatchLeadMinutes * MINUTE);
      const updated = await tx.order.update({ where: { id: orderId }, data: { scheduledFor: at, dispatchAt, ...(order.deliveryBy ? { deliveryBy: new Date(order.deliveryBy.getTime() + delta) } : {}), version: { increment: 1 } }, select: { id: true, version: true, status: true, scheduledFor: true } });
      for (const v of order.vendorOrders) if (v.expectedReadyAt) await tx.vendorOrder.update({ where: { id: v.id }, data: { expectedReadyAt: new Date(v.expectedReadyAt.getTime() + delta) } });
      await emitOrderNotice(tx, orderId, 'SCHEDULE_CHANGED', `rescheduled:${orderId}:${updated.version}`);
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'SCHEDULED_ORDER_RESCHEDULED', entityKind: 'Order', entityId: orderId, detailJson: { from: order.scheduledFor.toISOString(), to: at.toISOString() } } });
      return updated;
    });
  }

  /** Staff: scheduled orders of a region whose slot is in the next `hours` hours (or already due), soonest first. */
  async upcoming(user: Principal, query: unknown) {
    const input = object(query ?? {}, ['regionId', 'hours']), regionId = text(input.regionId, 'regionId', 64);
    const hours = input.hours === undefined ? 12 : Number(input.hours);
    if (!Number.isInteger(hours) || hours < 1 || hours > 72) throw new BadRequestException('hours must be 1 to 72');
    await staffRegion(this.db, user, regionId);
    const rows = await this.db.order.findMany({ where: { regionId, scheduledFor: { not: null, lte: new Date(Date.now() + hours * 3_600_000) }, status: { notIn: endedOrderStatuses } },
      orderBy: [{ scheduledFor: 'asc' }, { id: 'asc' }], take: 200,
      select: { id: true, status: true, isSandbox: true, scheduledFor: true, dispatchAt: true, scheduleIssue: true, dispatchJob: { select: { state: true } },
        vendorOrders: { orderBy: { id: 'asc' }, select: { id: true, status: true, branch: { select: { label: true, vendor: { select: { name: true } } } } } } } });
    return rows.map(({ dispatchJob, id, ...row }) => ({ id, orderCode: id.slice(-6).toUpperCase(), ...row, scheduledLocal: cairoLocal(row.scheduledFor), dispatchStarted: !!dispatchJob, dispatchState: dispatchJob?.state ?? null }));
  }
}

/**
 * Called by the dispatch worker's tick (and the region-scoped staff tick): every scheduled order whose dispatch start
 * has come gets its DispatchJob, once (the job is unique per order, and the order row is locked). With
 * SCHEDULED_HOLD_STOCK=false its goods are taken now; if any is gone the order is frozen for staff and the customer is
 * told, instead of dispatching a Rider to an empty shelf.
 */
export async function activateScheduledOrders(db: PrismaClient, regionId?: string): Promise<number> {
  const due = await db.order.findMany({ where: { ...(regionId ? { regionId } : {}), scheduledFor: { not: null }, dispatchAt: { lte: new Date() }, dispatchJob: null, quoteId: { not: null }, scheduleIssue: null,
    status: { in: ['PENDING_CONFIRMATION', 'CONFIRMED'] }, cancellations: { none: activeCancellation } }, select: { id: true }, orderBy: { dispatchAt: 'asc' }, take: 100 });
  let started = 0;
  for (const { id } of due) {
    try {
      if (await db.$transaction(tx => activateOne(tx, id), { isolationLevel: 'Serializable', maxWait: 5000, timeout: 15000 })) started++;
    } catch (error) {
      // Another runner made the job first (unique order) or a concurrent change: the next tick looks again.
      if (!(error instanceof Prisma.PrismaClientKnownRequestError)) throw error;
    }
  }
  return started;
}

async function activateOne(tx: Tx, id: string): Promise<boolean> {
  await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${id} FOR UPDATE`;
  const order = await tx.order.findUniqueOrThrow({ where: { id }, include: { dispatchJob: { select: { id: true } }, cancellations: { where: activeCancellation, select: { id: true } }, vendorOrders: { include: { items: true } } } });
  if (order.dispatchJob || !order.dispatchAt || order.dispatchAt.getTime() > Date.now() || order.cancellations.length || order.scheduleIssue || !['PENDING_CONFIRMATION', 'CONFIRMED'].includes(order.status)) return false;
  if (!order.stockReserved) {
    const need = new Map<string, number>();
    for (const v of order.vendorOrders) if (!['CANCELLED', 'RETURNED'].includes(v.status)) for (const item of v.items) if (item.productId && item.qty > item.removedQty) need.set(item.productId, (need.get(item.productId) ?? 0) + item.qty - item.removedQty);
    const ids = [...need.keys()].sort();
    // Same product order as checkout, so the two never wait for each other.
    for (const productId of ids) await tx.$queryRaw`SELECT id FROM "Product" WHERE id = ${productId} FOR UPDATE`;
    const products = await tx.product.findMany({ where: { id: { in: ids } }, select: { id: true, stockQuantity: true, isAvailable: true, isApproved: true } });
    const short = ids.filter(pid => { const p = products.find(x => x.id === pid); return !p || !p.isAvailable || !p.isApproved || p.stockQuantity < need.get(pid)!; });
    if (short.length) {
      await tx.order.update({ where: { id }, data: { scheduleIssue: 'STOCK_UNAVAILABLE', version: { increment: 1 } } });
      // A frozen job dispatches nobody; staff see it in the scheduled list and the dispatch desk.
      const job = await tx.dispatchJob.create({ data: { orderId: id, regionId: order.regionId, state: 'FROZEN', reason: 'Scheduled order: goods no longer in stock' } });
      await tx.dispatchEvent.create({ data: { jobId: job.id, action: 'SCHEDULED_STOCK_UNAVAILABLE', detail: { orderId: id, products: short.length } } });
      await emitOrderNotice(tx, id, 'SCHEDULED_STOCK_UNAVAILABLE', `scheduled-stock:${id}`);
      await tx.auditLog.create({ data: { ...requestOrigin(), action: 'SCHEDULED_ORDER_STOCK_UNAVAILABLE', entityKind: 'Order', entityId: id, detailJson: { products: short.length } } });
      return false;
    }
    for (const productId of ids) await tx.product.update({ where: { id: productId }, data: { stockQuantity: { decrement: need.get(productId)! }, version: { increment: 1 } } });
    await tx.order.update({ where: { id }, data: { stockReserved: true } });
  }
  const job = await tx.dispatchJob.create({ data: { orderId: id, regionId: order.regionId, reason: 'Scheduled order: dispatch starts' } });
  await tx.dispatchEvent.create({ data: { jobId: job.id, action: 'SCHEDULED_DISPATCH_STARTED', detail: { orderId: id, scheduledFor: order.scheduledFor!.toISOString() } } });
  await tx.auditLog.create({ data: { ...requestOrigin(), action: 'SCHEDULED_ORDER_DISPATCH_STARTED', entityKind: 'Order', entityId: id, detailJson: { scheduledFor: order.scheduledFor!.toISOString() } } });
  return true;
}

const key = (r: AuthRequest) => r.headers['idempotency-key'];
@Controller('api')
export class ScheduledController {
  constructor(private readonly scheduled: ScheduledOrders) {}
  @Get('customer/cart/slots') @Header('Cache-Control', 'no-store') slots(@Req() r: AuthRequest) { return this.scheduled.slots(r.principal); }
  @Get('customer/orders/:id/slots') @Header('Cache-Control', 'no-store') orderSlots(@Req() r: AuthRequest, @Param('id') id: string) { return this.scheduled.orderSlots(r.principal, id); }
  @Post('customer/orders/:id/reschedule') @Header('Cache-Control', 'no-store') reschedule(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.scheduled.reschedule(r.principal, id, key(r), b); }
  @Get('admin/scheduled-orders') @Header('Cache-Control', 'no-store') upcoming(@Req() r: AuthRequest, @Query() q: unknown) { return this.scheduled.upcoming(r.principal, q); }
}
