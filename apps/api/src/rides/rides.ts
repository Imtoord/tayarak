import { BadRequestException, ConflictException, ForbiddenException, HttpException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { Prisma, Rider, RideStage, UserRole, VehiclePolicy, VehicleType } from '@prisma/client';
import { createHash, randomInt } from 'node:crypto';
import { liveChatEnabled } from '../chat/chat';
import { commissionDue } from '../cod/commission-due';
import { assertOrderingOpen, currentCustomer } from '../commerce/access';
import { OrderNoticeKind } from '../commerce/order-notices';
import { closeLiveOrder } from '../commerce/orders';
import { PrismaService } from '../database/prisma.service';
import { AttemptLimit, Principal } from '../identity/identity';
import { errorSummary } from '../logger';
import { regionAdmin, riderSelf } from '../logistics/controls';
import { LiveArrivals } from '../logistics/live-arrivals';
import { Plan, roadPlan, RoadRouting, Stop } from '../logistics/routing';
import { oneLook, takenByAnother } from '../logistics/dispatch';
import { growMarginMs, growthMs, metersBetween, openOfferMs, searchRadius } from '../logistics/search-radius';
import { Mutations } from '../management/mutations';
import { requestOrigin } from '../request-context';
import { integer, object, text } from '../validation';
import { ratings } from '../reviews/reviews';
import { assertRideRegion, isRideRegion, ridePickupWaitMinutes, rideSearchMinutes } from './ride-config';
import { RideLines } from './ride-lines';
import { rideCommission, rideFareLimits } from './ride-quotes';
import { assertSwitchedOn, switchedOff, withRegionChat } from '../management/region-services';

/**
 * The life of a personal ride (مشوار شخصي, docs/production/PERSONAL_RIDE.md), after its fare was quoted.
 *
 * A ride is a real order with no shop part (the fare is its delivery fee) and one Ride row beside it:
 *
 *   SEARCHING → ASSIGNED → ARRIVED → STARTED → COMPLETED        (any open stage → CANCELLED)
 *
 * - Searching has its own offers (RideOffer) and its own round; the shop dispatch (logistics/dispatch.ts) is not
 *   involved. A ride is offered only to a Rider who carries nothing, inside a circle around the pickup point that
 *   grows every second (logistics/search-radius.ts, the region's policy for the vehicle). The offer stays until a Rider
 *   accepts or says no, or the ride ends; after ten minutes without an acceptance staff are asked to step in while the
 *   search goes on.
 * - Accepting gives the Rider an ordinary route and assignment, so the map, the live position, the chat and the
 *   reviews work as for an order, and the shop dispatch gives that Rider nothing else until the ride ends.
 * - The price is agreed while searching: the customer names it near the suggested fare and may raise it; a Rider takes
 *   it, which gives them the ride at once, or proposes a higher one that the customer may choose. Then it is fixed.
 * - The Rider starts the trip when the customer is in; the customer is told, in case they are not.
 * - Ending it records the cash fare and the commission in the cash ledger, exactly as a delivery fee is recorded.
 * - A cancellation before the trip starts costs nothing (owner decision D18). After it started only staff cancel.
 */

type Tx = Prisma.TransactionClient;
const open: RideStage[] = ['SEARCHING', 'ASSIGNED', 'ARRIVED', 'STARTED'];
const inHand: RideStage[] = ['ASSIGNED', 'ARRIVED', 'STARTED'];
const stages = Object.values(RideStage);
export const ridePollSeconds = 5;
export const ridePickupKey = (orderId: string) => `ride-pickup:${orderId}`;
const dispatchOn = () => process.env.LOGISTICS_DISPATCH_ENABLED === 'true';
const ledgerKey = (user: Principal, key: unknown, operation: string) => createHash('sha256').update(`${user.id}:${String(key)}:${operation}`).digest('hex');
const round = (value: number) => Math.round(value * 10000) / 10000;
const shortCode = (id: string) => id.slice(-6).toUpperCase();
const firstName = (name: string) => name.trim().split(/\s+/)[0];
/** Prices shown to a customer at once; the cheapest first. */
const shownPrices = 10;
const priceMoved = 'The price changed; look at it again', riderBusy = 'This Rider is no longer free; choose another', farOff = 'This price is too far from the suggested fare';

const rideInclude = {
  order: { select: { id: true, regionId: true, status: true, destinationText: true, destinationLat: true, destinationLng: true, chosenVehicleType: true, routeMeters: true, commissionBpsSnapshot: true, pricingRuleVersion: true } },
  quote: { select: { routeSeconds: true, farePiasters: true } },
  customer: { select: { displayName: true } },
} satisfies Prisma.RideInclude;
type RideRow = Prisma.RideGetPayload<{ include: typeof rideInclude }>;

/** What every party may see of a ride. Never the commission, the start code or a person's phone. */
const base = (r: RideRow) => ({
  id: r.orderId, code: shortCode(r.orderId), stage: r.stage, version: r.version, vehicleType: r.order.chosenVehicleType, currency: 'EGP', farePiasters: r.farePiasters, paymentMethod: 'CASH',
  pickup: { text: r.pickupText, lat: Number(r.pickupLat), lng: Number(r.pickupLng) },
  destination: { text: r.order.destinationText, lat: Number(r.order.destinationLat), lng: Number(r.order.destinationLng) },
  routeMeters: r.order.routeMeters, routeSeconds: r.quote.routeSeconds,
  createdAt: r.createdAt, acceptedAt: r.acceptedAt, arrivedAt: r.arrivedAt, startedAt: r.startedAt, completedAt: r.completedAt, cancelledAt: r.cancelledAt, cancelledBy: r.cancelledBy,
});
const riderView = (r: RideRow) => {
  const wait = ridePickupWaitMinutes();
  return { ...base(r), commissionPiasters: r.commissionPiasters, earningsPiasters: r.farePiasters - r.commissionPiasters, customerName: r.customer.displayName,
    canRelease: r.stage === 'ASSIGNED' || r.stage === 'ARRIVED', noShowFrom: r.stage === 'ARRIVED' && wait !== null && r.arrivedAt ? new Date(r.arrivedAt.valueOf() + wait * 60_000) : null,
    chatAvailable: liveChatEnabled() && inHand.includes(r.stage) };
};

async function rideEvent(tx: Tx, rideId: string, action: string, actorId: string | null, detail: Prisma.InputJsonValue = {}) {
  await tx.rideEvent.create({ data: { rideId, action, actorId, detail } });
}
/** In-app notices (and push, when it is on). The customer's go to the ride screen; a Rider's to their rides. */
async function rideNotice(tx: Tx, orderId: string, kind: OrderNoticeKind, event: string, to: { customerId?: string | null; riderUserIds?: (string | null | undefined)[] }) {
  const rows: Prisma.ChatNoticeCreateManyInput[] = [];
  if (to.customerId) rows.push({ orderId, kind, channel: 'order', recipientId: to.customerId, messageId: `event:${event}:customer` });
  for (const id of to.riderUserIds ?? []) if (id) rows.push({ orderId, kind, channel: 'ride', recipientId: id, messageId: `event:${event}:rider` });
  if (rows.length) await tx.chatNotice.createMany({ data: rows, skipDuplicates: true });
}
/** Takes the ride off the Rider's route without closing its order (the Rider gave it back). */
async function unassign(tx: Tx, orderId: string) {
  const assignment = await tx.dispatchAssignment.findUnique({ where: { orderId }, include: { route: true } });
  if (!assignment?.active) return;
  await tx.dispatchAssignment.update({ where: { orderId }, data: { active: false } });
  const plan = assignment.route.plan as unknown as { stops?: { orderId?: string }[] } & Record<string, unknown>;
  const stops = Array.isArray(plan?.stops) ? plan.stops.filter(stop => stop.orderId !== orderId) : plan?.stops;
  await tx.dispatchRoute.update({ where: { id: assignment.routeId }, data: { plan: JSON.parse(JSON.stringify({ ...plan, stops })), version: { increment: 1 } } });
}

@Injectable()
export class RideService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  private ring?: ReturnType<typeof setInterval>;
  private ticking = false;
  private ringing = false;
  /** The circle each searching ride was last looked at with (see DispatchService.looked). */
  private readonly looked = new Map<string, { start: number; radius: number }>();
  private readonly logger = new Logger('Rides');
  private readonly creates = new AttemptLimit('ride:create', 6, 'Too many ride requests; retry in a minute');
  private readonly views = new AttemptLimit('ride:view', 90, 'Too many requests; retry shortly');
  private readonly prices = new AttemptLimit('ride:price', 12, 'Too many prices in a minute; wait a little');
  constructor(private readonly db: PrismaService, private readonly routing: RoadRouting, private readonly mutations: Mutations, private readonly arrivals: LiveArrivals, private readonly lines: RideLines) {}

  onModuleInit() { if (process.env.NODE_ENV !== 'test' && process.env.DISPATCH_WORKER_ENABLED === 'true') this.startWorker(); }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); if (this.ring) clearInterval(this.ring); }
  startWorker() {
    if (this.timer) return;
    this.timer = setInterval(() => { void this.leaderTick().catch(error => this.logger.warn({ event: 'ride.tick.failed', ...errorSummary(error) })); }, 5000); this.timer.unref();
    this.ring = setInterval(() => { void this.ringTick().catch(error => this.logger.warn({ event: 'ride.ring.failed', ...errorSummary(error) })); }, 1000); this.ring.unref();
  }
  /** The one-second loop of the expanding search: only rides whose circle still grows, only the new ring of Riders. */
  async ringTick(): Promise<boolean> {
    if (this.ringing) return false; this.ringing = true;
    try {
      return await this.db.$transaction(async tx => {
        const [row] = await tx.$queryRaw<{ leader: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtextextended('tayarak:ride-ring', 0)) AS leader`;
        if (!row?.leader) return false;
        const policies = await this.db.vehiclePolicy.findMany({ select: { searchStartMeters: true, searchStepMeters: true, searchStepSeconds: true, searchMaxMeters: true } });
        const since = new Date(Date.now() - Math.max(0, ...policies.map(growthMs)) - growMarginMs);
        const rides = policies.length ? await this.db.ride.findMany({ where: { stage: 'SEARCHING', searchStartedAt: { gte: since } }, orderBy: { searchStartedAt: 'asc' }, take: 100, select: { orderId: true } }) : [];
        for (const ride of rides) try { await this.advance(ride.orderId, true, true); } catch (error) { this.logger.debug({ event: 'ride.ring.failed', rideId: ride.orderId, ...errorSummary(error) }); }
        const growing = new Set(rides.map(ride => ride.orderId));
        for (const id of this.looked.keys()) if (!growing.has(id)) this.looked.delete(id);
        return true;
      }, { maxWait: 2000, timeout: 30_000 });
    } finally { this.ringing = false; }
  }
  /** With several API instances only one runs each round (a PostgreSQL advisory lock held for the round). */
  async leaderTick(): Promise<boolean> {
    return this.db.$transaction(async tx => {
      const [row] = await tx.$queryRaw<{ leader: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtextextended('tayarak:ride-worker', 0)) AS leader`;
      if (!row?.leader) return false;
      await this.tickSystem(undefined, true);
      return true;
    }, { maxWait: 5000, timeout: 55_000 });
  }

  private load(db: Tx, orderId: string) { return db.ride.findUnique({ where: { orderId }, include: rideInclude }); }

  // ---- Customer ------------------------------------------------------------------------------------------------

  /** With [live] the arrival is worked out from where the Rider is now. It may ask for roads, so never inside a transaction. */
  private async customerView(db: Tx, r: RideRow, live = false) {
    let rider: { name: string; vehicleType: VehicleType } | null = null, riderPosition: { lat: number; lng: number; obtainedAt: string } | null = null, etaAt: string | null = null;
    if (r.riderId && r.stage !== 'CANCELLED') {
      const row = await db.rider.findUnique({ where: { id: r.riderId }, select: { regionId: true, vehicleType: true, latitude: true, longitude: true, locationAt: true, locationConsentAt: true, online: true, status: true, user: { select: { displayName: true, isActive: true } }, dispatchRoute: { select: { id: true, version: true, plan: true, isFrozen: true } } } });
      if (row) {
        rider = { name: row.user.displayName, vehicleType: row.vehicleType };
        if (inHand.includes(r.stage)) {
          const now = Date.now();
          const policy = await db.vehiclePolicy.findUnique({ where: { regionId_vehicleType: { regionId: row.regionId, vehicleType: row.vehicleType } }, select: { locationMaxAgeSeconds: true } });
          const age = row.locationAt ? now - row.locationAt.valueOf() : Infinity;
          if (policy && row.user.isActive && row.online && row.status === 'ACTIVE' && row.locationConsentAt && row.latitude !== null && row.longitude !== null && age >= 0 && age <= policy.locationMaxAgeSeconds * 1000)
            riderPosition = { lat: round(Number(row.latitude)), lng: round(Number(row.longitude)), obtainedAt: row.locationAt!.toISOString() };
          // The arrival at the next point of this ride: the pickup while the Rider is coming, then the destination. From
          // where the Rider is now, or else as the route planned it.
          const route = row.dispatchRoute, plan = route?.plan as unknown as Plan | undefined, next = r.stage === 'STARTED' ? r.orderId : ridePickupKey(r.orderId);
          if (route && !route.isFrozen && r.stage !== 'ARRIVED') {
            const stops = Array.isArray(plan?.stops) ? plan.stops : [], index = stops.findIndex(s => s.key === next), arrival = plan?.arrivals?.[next];
            etaAt = live && riderPosition && index >= 0 ? (await this.arrivals.at(`${route.id}:${route.version}`, route.id, row.vehicleType, { lat: Number(row.latitude), lng: Number(row.longitude) }, stops, index, now))?.arrivesAt ?? null : null;
            if (!etaAt && typeof arrival === 'number' && Number.isSafeInteger(arrival) && arrival > now) etaAt = new Date(arrival).toISOString();
          }
        }
      }
    }
    const bargain = await this.bargain(db, r);
    return { ...base(r), ...bargain, startCode: r.stage === 'ASSIGNED' || r.stage === 'ARRIVED' ? r.startCode : null, canCancel: ['SEARCHING', 'ASSIGNED', 'ARRIVED'].includes(r.stage),
      searchSlow: r.stage === 'SEARCHING' && r.searchRound === 3, rider, riderPosition, etaAt, chatAvailable: liveChatEnabled() && inHand.includes(r.stage) && !await switchedOff(db, r.order.regionId, 'CHAT'), pollAfterSeconds: ridePollSeconds };
  }

  /** While searching: the suggested fare, how high the customer may go, and the prices the Riders ask for. */
  private async bargain(db: Tx, r: RideRow) {
    const none = { suggestedFarePiasters: r.quote.farePiasters, maxFarePiasters: null as number | null, prices: [] as object[] };
    if (r.stage !== 'SEARCHING' || r.askedPiasters === null || !isRideRegion(r.order.regionId)) return none;
    const regionId = r.order.regionId, kind = r.order.chosenVehicleType!;
    const [policy, offers] = [await db.vehiclePolicy.findUnique({ where: { regionId_vehicleType: { regionId, vehicleType: kind } }, select: { locationMaxAgeSeconds: true } }),
      await db.rideOffer.findMany({ where: { rideId: r.orderId, state: 'OFFERED', expiresAt: { gt: new Date() }, proposedPiasters: { not: null } }, orderBy: [{ proposedPiasters: 'asc' }, { pickupSeconds: 'asc' }, { id: 'asc' }], take: shownPrices * 2, include: { rider: { select: { vehicleType: true, user: { select: { displayName: true } } } } } })];
    // A Rider who took other work or went offline since is not shown: choosing them would only be refused.
    const free: typeof offers = [];
    for (const o of offers) if (policy && free.length < shownPrices && await this.eligible(db, o.riderId, regionId, kind, policy.locationMaxAgeSeconds)) free.push(o);
    const stars = await ratings(db, 'RIDER', free.map(o => o.riderId));
    return { ...none, maxFarePiasters: rideFareLimits(r.quote.farePiasters, assertRideRegion(regionId).maxOrderPiasters).max,
      prices: free.map(o => ({ offerId: o.id, riderName: firstName(o.rider.user.displayName), vehicleType: o.rider.vehicleType, farePiasters: o.proposedPiasters, pickupMeters: o.pickupMeters, pickupSeconds: o.pickupSeconds, rating: stars.get(o.riderId)!.average, ratingCount: stars.get(o.riderId)!.count })) };
  }

  async create(user: Principal, key: unknown, body: unknown) {
    await currentCustomer(this.db, user);
    const input = object(body, ['quoteId', 'farePiasters']);
    if (typeof input.quoteId !== 'string' || !/^[a-z0-9]{20,40}$/.test(input.quoteId)) throw new BadRequestException('Invalid quoteId');
    const quoteId = input.quoteId, asked = input.farePiasters === undefined ? null : integer(input.farePiasters, 'farePiasters', 1);
    const replay = await this.mutations.replay(user, key, 'ride:create', body);
    if (replay) return replay;
    const quote = await this.db.rideQuote.findFirst({ where: { id: quoteId, customerId: user.id } });
    if (!quote) throw new NotFoundException();
    const rules = assertRideRegion(quote.regionId), limits = rideFareLimits(quote.farePiasters, rules.maxOrderPiasters);
    if (asked !== null && (asked < limits.min || asked > limits.max)) throw new ConflictException(farOff);
    const farePiasters = asked ?? quote.farePiasters, commissionPiasters = rideCommission(farePiasters, quote.commissionBps);
    await assertOrderingOpen(this.db, user.id);
    if (!dispatchOn()) throw new ServiceUnavailableException('Rides are not being dispatched now');
    await this.creates.hit(this.db, user.id);
    const result = await this.mutations.run(user, key, 'ride:create', body, async tx => {
      await currentCustomer(tx, user);
      await assertSwitchedOn(tx, quote.regionId, 'RIDES', 'Personal rides are not open in this region');
      const region = await tx.region.findFirst({ where: { id: quote.regionId, isActive: true }, select: { livePausedAt: true } });
      if (!region) throw new NotFoundException();
      if (region.livePausedAt) throw new ServiceUnavailableException('New rides are paused in this region');
      if (quote.isMock) throw new ConflictException('A real fare is required; ask for it again');
      if (quote.expiresAt <= new Date()) throw new ConflictException('This fare expired; ask for it again');
      if (await tx.ride.count({ where: { quoteId } })) throw new ConflictException('This fare was already used');
      if (await tx.ride.count({ where: { customerId: user.id, stage: { in: open } } })) throw new ConflictException('Finish your current ride first');
      const order = await tx.order.create({ data: { customerId: user.id, regionId: quote.regionId, status: 'CONFIRMED', isSandbox: false, productsTotalPiasters: 0,
        destinationText: quote.destinationText, destinationLat: quote.destinationLat, destinationLng: quote.destinationLng, locationConsentAt: quote.consentAt,
        chosenVehicleType: quote.vehicleType, routeMeters: quote.routeMeters, pricingRuleVersion: quote.tariffVersion, deliveryFeePiasters: farePiasters, commissionBpsSnapshot: quote.commissionBps, commissionPiasters,
        idempotencyKey: createHash('sha256').update(`${user.id}:${String(key)}:ride`).digest('hex') }, select: { id: true } });
      await tx.ride.create({ data: { orderId: order.id, quoteId, customerId: user.id, pickupText: quote.pickupText, pickupLat: quote.pickupLat, pickupLng: quote.pickupLng,
        farePiasters, commissionPiasters, askedPiasters: asked, startCode: String(randomInt(0, 10_000)).padStart(4, '0') } });
      await rideEvent(tx, order.id, 'REQUESTED', user.id, { quoteId, vehicleType: quote.vehicleType, farePiasters });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'RIDE_REQUESTED', entityKind: 'Order', entityId: order.id, detailJson: { quoteId, farePiasters, suggestedPiasters: quote.farePiasters, vehicleType: quote.vehicleType } } });
      return this.customerView(tx, (await this.load(tx, order.id))!);
    }) as { id: string };
    // The first Rider is asked at once; if that fails the round asks within seconds.
    await this.advance(result.id).catch(error => this.logger.debug({ event: 'ride.advance.failed', rideId: result.id, ...errorSummary(error) }));
    return result;
  }

  async mine(user: Principal) {
    await currentCustomer(this.db, user); await this.views.hit(this.db, user.id);
    const rows = await this.db.ride.findMany({ where: { customerId: user.id }, orderBy: [{ createdAt: 'desc' }, { orderId: 'desc' }], take: 30, include: rideInclude });
    return { items: rows.map(base) };
  }
  async active(user: Principal) {
    await currentCustomer(this.db, user); await this.views.hit(this.db, user.id);
    const row = await this.db.ride.findFirst({ where: { customerId: user.id, stage: { in: open } }, include: rideInclude });
    return { ride: row ? await this.customerView(this.db, row, true) : null, pollAfterSeconds: ridePollSeconds };
  }
  async one(user: Principal, rawId: string) {
    await currentCustomer(this.db, user); await this.views.hit(this.db, user.id);
    const row = await this.db.ride.findFirst({ where: { orderId: text(rawId, 'rideId', 64), customerId: user.id }, include: rideInclude });
    if (!row) throw new NotFoundException();
    return this.customerView(this.db, row, true);
  }

  /**
   * The road still ahead of this ride, for the customer's map: the Rider to the pickup, then to the destination; the whole
   * trip once it ended. From the same rounded place of the Rider that the customer is shown. Null when nothing is ahead,
   * when the Rider's place is not fresh, or when the road service gives no line: no time or price depends on it.
   */
  async line(user: Principal, rawId: string) {
    await currentCustomer(this.db, user); await this.views.hit(this.db, user.id);
    const row = await this.db.ride.findFirst({ where: { orderId: text(rawId, 'rideId', 64), customerId: user.id }, include: { ...rideInclude, quote: { select: { ...rideInclude.quote.select, profile: true, isMock: true } } } });
    if (!row) throw new NotFoundException();
    if (!['ASSIGNED', 'STARTED', 'COMPLETED'].includes(row.stage)) return { line: null };
    const { pickup, destination, riderPosition } = await this.customerView(this.db, row);
    const from = riderPosition ?? (row.stage === 'ASSIGNED' ? null : pickup), to = row.stage === 'ASSIGNED' ? pickup : destination;
    return { line: from && await this.lines.between(user, [from, to].map(({ lat, lng }) => ({ lat, lng })), row.order.chosenVehicleType!, row.quote) };
  }

  /** Free before the trip starts. Once it started the customer asks support, as with goods already picked up. */
  async cancel(user: Principal, rawId: string, key: unknown, body: unknown) {
    await currentCustomer(this.db, user);
    const id = text(rawId, 'rideId', 64), input = object(body, ['reason']), reason = input.reason === undefined ? 'Cancelled by the customer' : text(input.reason, 'reason', 500);
    return this.mutations.run(user, key, `ride:${id}:cancel`, body, async tx => {
      await currentCustomer(tx, user);
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${id} FOR UPDATE`;
      const ride = await this.load(tx, id);
      if (!ride || ride.customerId !== user.id) throw new NotFoundException();
      if (!open.includes(ride.stage)) throw new ConflictException('This ride is already finished');
      if (ride.stage === 'STARTED') throw new ConflictException('The trip has started; contact support to stop it');
      await this.close(tx, ride, 'CUSTOMER', reason, user.id);
      return { rideId: id, stage: 'CANCELLED' };
    });
  }

  /** While nobody took the ride the customer may offer more. Riders who hold it see the new price; those who said no are asked again. */
  async raise(user: Principal, rawId: string, key: unknown, body: unknown) {
    await currentCustomer(this.db, user);
    const id = text(rawId, 'rideId', 64), input = object(body, ['farePiasters']), fare = integer(input.farePiasters, 'farePiasters', 1), operation = `ride:${id}:fare`;
    const replay = await this.mutations.replay(user, key, operation, body);
    if (replay) return replay;
    await this.prices.hit(this.db, user.id);
    const result = await this.mutations.run(user, key, operation, body, async tx => {
      await currentCustomer(tx, user);
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${id} FOR UPDATE`;
      const ride = await this.load(tx, id);
      if (!ride || ride.customerId !== user.id) throw new NotFoundException();
      const rules = assertRideRegion(ride.order.regionId);
      if (ride.stage !== 'SEARCHING') throw new ConflictException('The price is agreed already');
      if (fare <= ride.farePiasters) throw new ConflictException('A new price must be higher than the one you offered');
      if (fare > rideFareLimits(ride.quote.farePiasters, rules.maxOrderPiasters).max) throw new ConflictException(farOff);
      const commissionPiasters = rideCommission(fare, ride.order.commissionBpsSnapshot ?? 0);
      await tx.order.update({ where: { id }, data: { deliveryFeePiasters: fare, commissionPiasters, version: { increment: 1 } } });
      await tx.ride.update({ where: { orderId: id }, data: { farePiasters: fare, commissionPiasters, askedPiasters: fare, version: { increment: 1 } } });
      await tx.rideOffer.updateMany({ where: { rideId: id, state: 'REJECTED' }, data: { state: 'EXPIRED' } });
      await rideEvent(tx, id, 'FARE_RAISED', user.id, { from: ride.farePiasters, farePiasters: fare });
      return { rideId: id, farePiasters: fare };
    });
    await this.advance(id).catch(error => this.logger.debug({ event: 'ride.advance.failed', rideId: id, ...errorSummary(error) }));
    return result;
  }

  /** The customer takes one Rider's price: the ride is that Rider's at once, for exactly the price the customer saw. */
  async choose(user: Principal, rawId: string, rawOffer: string, key: unknown, body: unknown) {
    await currentCustomer(this.db, user);
    const orderId = text(rawId, 'rideId', 64), offerId = text(rawOffer, 'offerId', 64), input = object(body, ['farePiasters']), fare = integer(input.farePiasters, 'farePiasters', 1);
    const operation = `ride:${orderId}:choose:${offerId}`;
    const offer = await this.db.rideOffer.findFirst({ where: { id: offerId, rideId: orderId, ride: { customerId: user.id } }, include: { ride: { include: rideInclude } } });
    if (!offer) throw new NotFoundException();
    const replay = await this.mutations.replay(user, key, operation, body);
    if (replay) return replay;
    const regionId = offer.ride.order.regionId, kind = offer.ride.order.chosenVehicleType!;
    assertRideRegion(regionId);
    if (!dispatchOn()) throw new ServiceUnavailableException('Rides are not being dispatched now');
    const refuse = (stage: RideStage) => new ConflictException(inHand.includes(stage) ? 'A Rider is coming already' : riderBusy);
    if (offer.ride.stage !== 'SEARCHING' || offer.state !== 'OFFERED') throw refuse(offer.ride.stage);
    if (offer.proposedPiasters !== fare) throw new ConflictException(priceMoved);
    const policy = await this.db.vehiclePolicy.findUnique({ where: { regionId_vehicleType: { regionId, vehicleType: kind } } });
    const me = policy && await this.eligible(this.db, offer.riderId, regionId, kind, policy.locationMaxAgeSeconds);
    if (!policy || !me) throw new ConflictException(riderBusy);
    const plan = await this.planFor(offer.ride, me, kind, policy);
    return this.mutations.run(user, key, operation, body, async tx => {
      await currentCustomer(tx, user);
      await this.lockPair(tx, orderId, me.id);
      return this.settle(tx, { offerId, orderId, me, policy, plan, regionId, kind, actorId: user.id, chosen: fare, refuse });
    });
  }

  /** Ends an open ride without money: offers are withdrawn, the Rider's route is freed and the order is closed. */
  private async close(tx: Tx, ride: RideRow, by: 'CUSTOMER' | 'RIDER' | 'STAFF' | 'SYSTEM', reason: string, actorId: string | null) {
    const id = ride.orderId;
    await tx.rideOffer.updateMany({ where: { rideId: id, state: 'OFFERED' }, data: { state: 'REVOKED' } });
    const riderUserId = ride.riderId ? (await tx.rider.findUnique({ where: { id: ride.riderId }, select: { userId: true } }))?.userId : null;
    await closeLiveOrder(tx, id, 'CANCELLED');
    await tx.ride.update({ where: { orderId: id }, data: { stage: 'CANCELLED', cancelledAt: new Date(), cancelledBy: by, cancelReason: reason, version: { increment: 1 } } });
    await rideEvent(tx, id, 'CANCELLED', actorId, { by, stageBefore: ride.stage });
    await rideNotice(tx, id, 'RIDE_CANCELLED', `ride-cancelled:${id}`, { customerId: by === 'CUSTOMER' ? null : ride.customerId, riderUserIds: by === 'RIDER' ? [] : [riderUserId] });
    await tx.auditLog.create({ data: { ...requestOrigin(), actorId, action: 'RIDE_CANCELLED', entityKind: 'Order', entityId: id, detailJson: { by, reason, stageBefore: ride.stage } } });
  }

  // ---- Searching for a Rider -----------------------------------------------------------------------------------

  /** A Rider who may be offered a ride now: active, online, a fresh position, the right vehicle, and carrying nothing: no order, no order-anything request, no other ride. */
  private async eligible(db: Tx, riderId: string, regionId: string, kind: VehicleType, locationMaxAgeSeconds: number) {
    const rider = await db.rider.findFirst({ where: { id: riderId, regionId, vehicleType: kind, status: 'ACTIVE', online: true, locationConsentAt: { not: null }, locationAt: { gte: new Date(Date.now() - locationMaxAgeSeconds * 1000) }, latitude: { not: null }, longitude: { not: null },
      user: { isActive: true, role: 'RIDER' }, rides: { none: { stage: { in: inHand } } }, anythingOrders: { none: { status: { in: ['ACCEPTED', 'PURCHASED'] } } }, OR: [{ dispatchRoute: null }, { dispatchRoute: { isFrozen: false, assignments: { none: { active: true } } } }] } });
    if (!rider) return null;
    if ((await db.$queryRaw<{ cases: number }[]>`SELECT cases FROM sandbox_rider_held_returns(${riderId})`)[0].cases > 0) return null;
    if ((await commissionDue(db, riderId)).overdue) return null;
    return rider;
  }

  /**
   * One look of the search: every free Rider inside the circle around the pickup point who has not been asked in this
   * search is asked at once, and the offer does not run out (owner, 16 December 2026). `ring` (the one-second loop)
   * checks only the Riders who came inside since the last look. A staff offer that ran out is closed. After ten minutes
   * without an acceptance staff are asked to step in (round 3) and the search goes on; `patient: false` (staff
   * pressing "search now") marks it at once when nobody at all holds an offer.
   */
  async advance(orderId: string, patient = true, ring = false) {
    const ride = await this.db.ride.findUnique({ where: { orderId }, include: { order: { select: { regionId: true, chosenVehicleType: true } }, offers: { select: { riderId: true, state: true, expiresAt: true } } } });
    if (!ride || ride.stage !== 'SEARCHING' || !ride.order.chosenVehicleType) return;
    const now = new Date(), regionId = ride.order.regionId, kind = ride.order.chosenVehicleType;
    const limit = rideSearchMinutes();
    if (limit !== null && now.valueOf() - ride.searchStartedAt.valueOf() > limit * 60_000) {
      await this.db.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
        const current = await this.load(tx, orderId);
        if (current?.stage === 'SEARCHING' && current.version === ride.version) await this.close(tx, current, 'SYSTEM', 'No Rider was found in time', null);
      });
      return;
    }
    const policy = await this.db.vehiclePolicy.findUnique({ where: { regionId_vehicleType: { regionId, vehicleType: kind } } });
    const searching = dispatchOn() && isRideRegion(regionId) && !!policy;
    const start = ride.searchStartedAt.valueOf(), radius = policy ? searchRadius(policy, now.valueOf() - start) : 0;
    const seen = this.looked.get(orderId), inner = ring && seen?.start === start ? seen.radius : -1;
    if (ring && (!searching || inner >= radius)) return;
    const ranked: { riderId: string; meters: number; seconds: number }[] = [];
    if (searching) {
      // Not again: whoever holds it now, said no to this ride or gave it back.
      const skip = ride.offers.filter(o => (o.state === 'OFFERED' && o.expiresAt > now) || o.state === 'REJECTED' || o.state === 'RELEASED').map(o => o.riderId);
      const riders = await this.db.rider.findMany({ where: { regionId, vehicleType: kind, status: 'ACTIVE', online: true, id: { notIn: skip }, locationConsentAt: { not: null }, latitude: { not: null }, longitude: { not: null }, locationAt: { gte: new Date(now.valueOf() - policy.locationMaxAgeSeconds * 1000) } }, select: { id: true, latitude: true, longitude: true } });
      const pickup = { lat: Number(ride.pickupLat), lng: Number(ride.pickupLng) };
      // The straight line picks whom to check; the road decides the order. One road request for all of them.
      const near = riders.map(r => ({ id: r.id, lat: Number(r.latitude), lng: Number(r.longitude) })).map(r => ({ ...r, meters: metersBetween(pickup, r) })).filter(r => r.meters <= radius && r.meters > inner).sort((a, b) => a.meters - b.meters || a.id.localeCompare(b.id)).slice(0, oneLook.checked);
      const free: typeof near = [];
      for (const r of near) if (free.length < oneLook.onRoad && await this.eligible(this.db, r.id, regionId, kind, policy.locationMaxAgeSeconds)) free.push(r);
      if (free.length) try {
        const road = await this.routing.matrix([pickup, ...free], kind);
        free.forEach((r, i) => ranked.push({ riderId: r.id, meters: road.meters[i + 1][0], seconds: road.seconds[i + 1][0] }));
        ranked.sort((a, b) => a.seconds - b.seconds || a.meters - b.meters || a.riderId.localeCompare(b.riderId));
      } catch (error) { this.logger.debug({ event: 'ride.search.no-road', rideId: orderId, ...errorSummary(error) }); if (ring) return; } // nobody is asked on a guess; the next look tries again
    }
    if (ring && !ranked.length) { this.looked.set(orderId, { start, radius }); return; }
    const done = await this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
      const current = await tx.ride.findUnique({ where: { orderId } });
      if (!current || current.stage !== 'SEARCHING' || current.version !== ride.version) return false;
      // Staff offers keep their time (offerTtlSeconds); an automatic offer does not run out.
      const expiring = await tx.rideOffer.findMany({ where: { rideId: orderId, state: 'OFFERED', expiresAt: { lte: now } }, select: { id: true } });
      if (expiring.length) {
        await tx.rideOffer.updateMany({ where: { id: { in: expiring.map(o => o.id) }, state: 'OFFERED' }, data: { state: 'EXPIRED' } });
        await rideEvent(tx, orderId, 'OFFERS_EXPIRED', null, { offerIds: expiring.map(o => o.id) });
      }
      const chosen: typeof ranked = [];
      for (const candidate of ranked) {
        await tx.$queryRaw`SELECT id FROM "Rider" WHERE id = ${candidate.riderId} FOR UPDATE`;
        if (await this.eligible(tx, candidate.riderId, regionId, kind, policy!.locationMaxAgeSeconds)) chosen.push(candidate);
      }
      const holding = chosen.length > 0 || await tx.rideOffer.count({ where: { rideId: orderId, state: 'OFFERED', expiresAt: { gt: now } } }) > 0;
      // Round 3 is the staff signal only: it stays until the search starts again, and the Riders are still asked.
      const next = !searching || current.searchRound === 3 ? current.searchRound : now.valueOf() - current.searchStartedAt.valueOf() >= 10 * 60_000 || (!patient && !holding) ? 3 : holding ? 1 : current.searchRound;
      if (!chosen.length && !expiring.length && next === current.searchRound) return true;
      await tx.ride.update({ where: { orderId }, data: { searchRound: next, version: { increment: 1 } } });
      const offers = [];
      for (const c of chosen) offers.push(await tx.rideOffer.create({ data: { rideId: orderId, riderId: c.riderId, searchNo: current.searchNo, pickupMeters: c.meters, pickupSeconds: c.seconds, expiresAt: new Date(Date.now() + openOfferMs) }, select: { id: true, rider: { select: { userId: true } } } }));
      if (offers.length) {
        await rideEvent(tx, orderId, 'OFFERS_CREATED', null, { round: next, radiusMeters: radius, offerIds: offers.map(o => o.id) });
        await rideNotice(tx, orderId, 'RIDE_OFFER', `ride-offer:${offers.map(o => o.id).join(',')}`.slice(0, 180), { riderUserIds: offers.map(o => o.rider.userId) });
      }
      if (next === 3 && current.searchRound !== 3) await rideEvent(tx, orderId, 'STAFF_NEEDED', null, { reason: holding ? 'NO_ACCEPTANCE' : 'NO_FREE_RIDER' });
      return true;
    });
    if (done && searching) this.looked.set(orderId, { start, radius });
  }

  private async tickSystem(regionId: string | undefined, patient: boolean) {
    if (this.ticking) return; this.ticking = true;
    try {
      const rides = await this.db.ride.findMany({ where: { stage: 'SEARCHING', ...(regionId ? { order: { regionId } } : {}) }, orderBy: { updatedAt: 'asc' }, take: 100, select: { orderId: true } });
      for (const ride of rides) try { await this.advance(ride.orderId, patient); } catch (error) { const entry = { event: 'ride.search.failed', rideId: ride.orderId, ...errorSummary(error) }; if (error instanceof HttpException) this.logger.debug(entry); else this.logger.warn(entry); }
      // A fare nobody used is forgotten a day after it expired.
      await this.db.rideQuote.deleteMany({ where: { ...(regionId ? { regionId } : {}), expiresAt: { lt: new Date(Date.now() - 86_400_000) }, ride: null } });
    } finally { this.ticking = false; }
  }

  // ---- Rider ---------------------------------------------------------------------------------------------------

  /** The Rider's open ride offers and the ride in hand. An offer shows the two points, the road and the Rider's share; nothing about the person. */
  async riderHome(user: Principal) {
    const rider = await riderSelf(this.db, user);
    const [offers, current] = await Promise.all([
      this.db.rideOffer.findMany({ where: { riderId: rider.id, state: 'OFFERED', expiresAt: { gt: new Date() }, ride: { stage: 'SEARCHING' } }, orderBy: { createdAt: 'asc' }, take: 20, include: { ride: { include: rideInclude } } }),
      this.db.ride.findFirst({ where: { riderId: rider.id, stage: { in: inHand } }, include: rideInclude }),
    ]);
    return { pollAfterSeconds: ridePollSeconds, ride: current ? await withRegionChat(this.db, current.order.regionId, riderView(current)) : null,
      offers: offers.filter(o => dispatchOn() && isRideRegion(o.ride.order.regionId)).map(o => ({ id: o.id, rideId: o.rideId, expiresAt: o.expiresAt, pickupMeters: o.pickupMeters, pickupSeconds: o.pickupSeconds, vehicleType: o.ride.order.chosenVehicleType, currency: 'EGP', paymentMethod: 'CASH',
        pickup: { text: o.ride.pickupText, lat: Number(o.ride.pickupLat), lng: Number(o.ride.pickupLng) }, destination: { text: o.ride.order.destinationText, lat: Number(o.ride.order.destinationLat), lng: Number(o.ride.order.destinationLng) },
        routeMeters: o.ride.order.routeMeters, routeSeconds: o.ride.quote.routeSeconds, farePiasters: o.ride.farePiasters, earningsPiasters: o.ride.farePiasters - o.ride.commissionPiasters,
        // How high this Rider may ask; null while the customer's app cannot answer a price.
        maxFarePiasters: o.ride.askedPiasters === null ? null : rideFareLimits(o.ride.quote.farePiasters, assertRideRegion(o.ride.order.regionId).maxOrderPiasters).max, proposedPiasters: o.proposedPiasters })) };
  }
  async riderHistory(user: Principal) {
    const rider = await riderSelf(this.db, user);
    const rows = await this.db.ride.findMany({ where: { riderId: rider.id, stage: { in: ['COMPLETED', 'CANCELLED'] } }, orderBy: [{ updatedAt: 'desc' }, { orderId: 'desc' }], take: 30, include: rideInclude });
    return { items: rows.map(r => ({ ...base(r), commissionPiasters: r.commissionPiasters, earningsPiasters: r.stage === 'COMPLETED' ? r.farePiasters - r.commissionPiasters : 0 })) };
  }

  async reject(user: Principal, rawId: string, key: unknown, body: unknown) {
    const rider = await riderSelf(this.db, user), id = text(rawId, 'offerId', 64); object(body, []);
    const offer = await this.db.rideOffer.findFirst({ where: { id, riderId: rider.id }, select: { rideId: true } });
    if (!offer) throw new NotFoundException();
    const result = await this.mutations.run(user, key, `ride-offer:${id}:reject`, body, async tx => {
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${offer.rideId} FOR UPDATE`;
      if ((await tx.rideOffer.updateMany({ where: { id, riderId: rider.id, state: 'OFFERED', expiresAt: { gt: new Date() } }, data: { state: 'REJECTED' } })).count !== 1) throw new ConflictException('Offer expired or closed');
      await rideEvent(tx, offer.rideId, 'OFFER_REJECTED', user.id, { offerId: id });
      return { rejected: true };
    });
    await this.advance(offer.rideId).catch(error => this.logger.debug({ event: 'ride.advance.failed', rideId: offer.rideId, ...errorSummary(error) }));
    return result;
  }

  async accept(user: Principal, rawId: string, key: unknown, body: unknown) {
    const me = await riderSelf(this.db, user), id = text(rawId, 'offerId', 64); object(body, []);
    const operation = `ride-offer:${id}:accept`;
    const offer = await this.db.rideOffer.findFirst({ where: { id, riderId: me.id }, include: { ride: { include: { order: { select: { regionId: true, chosenVehicleType: true, destinationLat: true, destinationLng: true } } } } } });
    if (!offer) throw new NotFoundException();
    const replay = await this.mutations.replay(user, key, operation, body);
    if (replay) return replay;
    // A second tap after a lost answer: the ride is this Rider's already, and they are told so again.
    const mine = async (db: Tx) => {
      const own = await db.rideOffer.findFirst({ where: { id, state: 'ACCEPTED', ride: { riderId: me.id, stage: { in: inHand } } }, select: { rideId: true, ride: { select: { stage: true } } } });
      return own && { rideId: own.rideId, stage: own.ride.stage };
    };
    const held = await mine(this.db);
    if (held) return held;
    const orderId = offer.rideId, regionId = offer.ride.order.regionId, kind = offer.ride.order.chosenVehicleType!;
    assertRideRegion(regionId);
    if (!dispatchOn()) throw new ServiceUnavailableException('Rides are not being dispatched now');
    const closed = () => new ConflictException('Offer expired or closed');
    // Two Riders pressing at once: the one who came second is told the ride was taken, not a technical reason.
    const lost = (stage: RideStage, state: string) => state === 'REVOKED' && inHand.includes(stage) ? new ConflictException(takenByAnother) : closed();
    if (offer.state !== 'OFFERED' || offer.expiresAt <= new Date() || offer.ride.stage !== 'SEARCHING') throw lost(offer.ride.stage, offer.state);
    const policy = await this.db.vehiclePolicy.findUnique({ where: { regionId_vehicleType: { regionId, vehicleType: kind } } });
    if (!policy || !await this.eligible(this.db, me.id, regionId, kind, policy.locationMaxAgeSeconds)) {
      const taken = await mine(this.db); // the first tap ended a moment ago
      if (taken) return taken;
      throw new ConflictException('You cannot take a ride now');
    }
    const plan = await this.planFor(offer.ride, me, kind, policy);
    return this.mutations.run(user, key, operation, body, async tx => {
      const own = await this.lockPair(tx, orderId, me.id).then(() => mine(tx));
      if (own) return own;
      return this.settle(tx, { offerId: id, orderId, me, policy, plan, regionId, kind, actorId: user.id, refuse: lost });
    });
  }

  private async lockPair(tx: Tx, orderId: string, riderId: string) {
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM "Rider" WHERE id = ${riderId} FOR UPDATE`;
  }
  /** The Rider's route for this ride: to the pickup point, then to the destination. Timed on real roads, or refused. */
  private planFor(ride: { orderId: string; pickupLat: Prisma.Decimal; pickupLng: Prisma.Decimal; order: { destinationLat: Prisma.Decimal; destinationLng: Prisma.Decimal } }, rider: Rider, kind: VehicleType, policy: VehiclePolicy) {
    const now = Date.now(), far = now + 86_400_000, orderId = ride.orderId;
    const stops: Stop[] = [
      { key: ridePickupKey(orderId), orderId, kind: 'PICKUP', lat: Number(ride.pickupLat), lng: Number(ride.pickupLng), weightGrams: 0, volumeCm3: 0, readyAt: now, deadline: far },
      { key: orderId, orderId, kind: 'DROPOFF', lat: Number(ride.order.destinationLat), lng: Number(ride.order.destinationLng), weightGrams: 0, volumeCm3: 0, readyAt: now, deadline: far },
    ];
    return roadPlan(this.routing, stops, kind, { maxWeightGrams: policy.maxWeightGrams, maxVolumeCm3: policy.maxVolumeCm3, maxReadyWaitSeconds: policy.maxReadyWaitSeconds }, now, { lat: Number(rider.latitude), lng: Number(rider.longitude) });
  }

  /**
   * Gives a searching ride to the Rider of one offer, with the order and the Rider locked already. The Rider took the
   * customer's price, or `chosen`: the customer took theirs, which becomes the fare. Everything is checked again here.
   */
  private async settle(tx: Tx, { offerId: id, orderId, me, policy, plan, regionId, kind, actorId, chosen, refuse }: { offerId: string; orderId: string; me: Rider; policy: VehiclePolicy; plan: Awaited<ReturnType<typeof roadPlan>>; regionId: string; kind: VehicleType; actorId: string; chosen?: number; refuse: (stage: RideStage, state: string) => Error }) {
    // One trusted database instant for the assignment and the ride, as the shop dispatch does.
    const [{ acceptedAt }] = await tx.$queryRaw<{ acceptedAt: Date }[]>`SELECT transaction_timestamp()::timestamptz(3) AS "acceptedAt"`;
    const [current, ride, order] = [await tx.rideOffer.findUniqueOrThrow({ where: { id } }), await tx.ride.findUniqueOrThrow({ where: { orderId } }), await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { status: true, customerId: true, commissionBpsSnapshot: true } })];
    if (current.state !== 'OFFERED' || current.expiresAt <= new Date() || ride.stage !== 'SEARCHING' || order.status !== 'CONFIRMED') throw refuse(ride.stage, current.state);
    if (chosen !== undefined && current.proposedPiasters !== chosen) throw new ConflictException(priceMoved);
    const rider = await this.eligible(tx, me.id, regionId, kind, policy.locationMaxAgeSeconds);
    if (!rider || rider.userId !== me.userId || rider.operationVersion !== me.operationVersion) throw new ConflictException(chosen === undefined ? 'You cannot take a ride now' : riderBusy);
    const currentPolicy = await tx.vehiclePolicy.findUnique({ where: { regionId_vehicleType: { regionId, vehicleType: kind } }, select: { version: true } });
    if (currentPolicy?.version !== policy.version || Date.now() - plan.road.obtainedAt > policy.routeMaxAgeSeconds * 1000) throw new ConflictException('The route changed; open the offer again');
    const route = await tx.dispatchRoute.upsert({ where: { riderId: rider.id }, create: { riderId: rider.id, plan: JSON.parse(JSON.stringify(plan)) }, update: { plan: JSON.parse(JSON.stringify(plan)), version: { increment: 1 } } });
    await tx.dispatchAssignment.upsert({ where: { orderId }, create: { orderId, routeId: route.id, acceptedAt }, update: { routeId: route.id, active: true, acceptedAt } });
    await tx.rideOffer.update({ where: { id }, data: { state: 'ACCEPTED' } });
    // Everyone else's offer of this ride closes, and they are told; this Rider's other ride offers close too.
    const others = await tx.rideOffer.findMany({ where: { rideId: orderId, state: 'OFFERED', id: { not: id } }, select: { rider: { select: { userId: true } } } });
    await tx.rideOffer.updateMany({ where: { state: 'OFFERED', id: { not: id }, OR: [{ rideId: orderId }, { riderId: rider.id }] }, data: { state: 'REVOKED' } });
    await rideNotice(tx, orderId, 'RIDE_OFFER_TAKEN', `ride-taken:${id}`, { riderUserIds: others.map(o => o.rider.userId) });
    const farePiasters = chosen ?? ride.farePiasters, money = chosen === undefined ? null : { farePiasters, commissionPiasters: rideCommission(farePiasters, order.commissionBpsSnapshot ?? 0) };
    await tx.order.update({ where: { id: orderId }, data: { status: 'PICKING_UP', ...(money && { deliveryFeePiasters: money.farePiasters, commissionPiasters: money.commissionPiasters }), version: { increment: 1 } } });
    await tx.ride.update({ where: { orderId }, data: { stage: 'ASSIGNED', riderId: rider.id, acceptedAt, ...money, version: { increment: 1 } } });
    await rideEvent(tx, orderId, chosen === undefined ? 'RIDER_ACCEPTED' : 'CUSTOMER_CHOSE_RIDER', actorId, { offerId: id, riderId: rider.id, routeId: route.id, farePiasters });
    // Whoever did not press is told.
    if (chosen === undefined) await rideNotice(tx, orderId, 'RIDE_ACCEPTED', `ride-accepted:${id}`, { customerId: order.customerId });
    else await rideNotice(tx, orderId, 'RIDE_PRICE_AGREED', `ride-agreed:${id}`, { riderUserIds: [rider.userId] });
    await tx.auditLog.create({ data: { ...requestOrigin(), actorId, action: 'RIDE_ACCEPTED', entityKind: 'Order', entityId: orderId, detailJson: { offerId: id, riderId: rider.id, farePiasters, chosenByCustomer: chosen !== undefined } } });
    return { rideId: orderId, stage: 'ASSIGNED' as const };
  }

  /** The Rider asks for a higher price than the customer's. Nothing is agreed until the customer takes it; a new price replaces the old one. */
  async propose(user: Principal, rawId: string, key: unknown, body: unknown) {
    const rider = await riderSelf(this.db, user), id = text(rawId, 'offerId', 64), input = object(body, ['farePiasters']), fare = integer(input.farePiasters, 'farePiasters', 1);
    const operation = `ride-offer:${id}:propose`;
    const offer = await this.db.rideOffer.findFirst({ where: { id, riderId: rider.id }, include: { ride: { include: rideInclude } } });
    if (!offer) throw new NotFoundException();
    const replay = await this.mutations.replay(user, key, operation, body);
    if (replay) return replay;
    const regionId = offer.ride.order.regionId, kind = offer.ride.order.chosenVehicleType!, rules = assertRideRegion(regionId);
    if (!dispatchOn()) throw new ServiceUnavailableException('Rides are not being dispatched now');
    if (offer.ride.askedPiasters === null) throw new ConflictException('This customer cannot answer another price; take their price or leave it');
    await this.prices.hit(this.db, user.id);
    const policy = await this.db.vehiclePolicy.findUnique({ where: { regionId_vehicleType: { regionId, vehicleType: kind } } });
    const now = policy && await this.eligible(this.db, rider.id, regionId, kind, policy.locationMaxAgeSeconds);
    if (!now) throw new ConflictException('You cannot take a ride now');
    // The customer chooses by how soon the Rider comes, so the road is timed from where the Rider is now.
    const road = await this.routing.matrix([{ lat: Number(offer.ride.pickupLat), lng: Number(offer.ride.pickupLng) }, { lat: Number(now.latitude), lng: Number(now.longitude) }], kind).catch(() => null);
    return this.mutations.run(user, key, operation, body, async tx => {
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${offer.rideId} FOR UPDATE`;
      const [current, ride] = [await tx.rideOffer.findUniqueOrThrow({ where: { id } }), (await this.load(tx, offer.rideId))!];
      if (current.state !== 'OFFERED' || current.expiresAt <= new Date() || ride.stage !== 'SEARCHING') throw current.state === 'REVOKED' && inHand.includes(ride.stage) ? new ConflictException(takenByAnother) : new ConflictException('Offer expired or closed');
      const { max } = rideFareLimits(ride.quote.farePiasters, rules.maxOrderPiasters);
      if (fare <= ride.farePiasters) throw new ConflictException('The customer already pays this much; take the ride');
      if (fare > max) throw new ConflictException(farOff);
      // An offer by staff runs out in seconds; one with a price waits for the customer like any other.
      await tx.rideOffer.update({ where: { id }, data: { proposedPiasters: fare, expiresAt: new Date(Date.now() + openOfferMs), ...(road && { pickupMeters: road.meters[1][0], pickupSeconds: road.seconds[1][0] }) } });
      await rideEvent(tx, offer.rideId, 'PRICE_PROPOSED', user.id, { offerId: id, riderId: rider.id, farePiasters: fare });
      await rideNotice(tx, offer.rideId, 'RIDE_PRICE_PROPOSED', `ride-price:${id}:${fare}`, { customerId: ride.customerId });
      return { offerId: id, proposedPiasters: fare };
    });
  }

  /** The Rider's own ride in hand, locked. A ride of somebody else does not exist for them. */
  private async riderRide(tx: Tx, user: Principal, id: string) {
    const rider = await riderSelf(tx, user);
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${id} FOR UPDATE`;
    const ride = await this.load(tx, id);
    if (!ride || ride.riderId !== rider.id) throw new NotFoundException();
    if (!inHand.includes(ride.stage)) throw new ConflictException('This ride is already finished');
    return { rider, ride };
  }

  async arrived(user: Principal, rawId: string, key: unknown, body: unknown) {
    await riderSelf(this.db, user); const id = text(rawId, 'rideId', 64); object(body, []);
    return this.mutations.run(user, key, `ride:${id}:arrived`, body, async tx => {
      const { ride } = await this.riderRide(tx, user, id);
      assertRideRegion(ride.order.regionId);
      if (ride.stage !== 'ASSIGNED') throw new ConflictException('Already at the pickup point');
      const arrivedAt = new Date();
      await tx.ride.update({ where: { orderId: id }, data: { stage: 'ARRIVED', arrivedAt, version: { increment: 1 } } });
      await rideEvent(tx, id, 'RIDER_ARRIVED', user.id);
      await rideNotice(tx, id, 'RIDE_ARRIVED', `ride-arrived:${id}:${ride.searchNo}`, { customerId: ride.customerId });
      return { rideId: id, stage: 'ARRIVED', arrivedAt };
    });
  }

  /** The customer is in, and the Rider says so. Apps from before 1 January 2027 still send a code; it is not looked at. */
  async start(user: Principal, rawId: string, key: unknown, body: unknown) {
    await riderSelf(this.db, user); const id = text(rawId, 'rideId', 64); object(body, ['code']);
    return this.mutations.run(user, key, `ride:${id}:start`, body, async tx => {
      const { ride } = await this.riderRide(tx, user, id);
      assertRideRegion(ride.order.regionId);
      if (ride.stage !== 'ARRIVED') throw new ConflictException(ride.stage === 'ASSIGNED' ? 'Record that you reached the pickup point first' : 'The trip already started');
      const startedAt = new Date();
      // The pickup point is done: the route now leads to the destination only.
      const assignment = await tx.dispatchAssignment.findUnique({ where: { orderId: id }, include: { route: true } });
      const plan = assignment?.route.plan as unknown as { stops?: { key?: string }[] } & Record<string, unknown> | undefined;
      if (assignment?.active && Array.isArray(plan?.stops)) await tx.dispatchRoute.update({ where: { id: assignment.routeId }, data: { plan: JSON.parse(JSON.stringify({ ...plan, stops: plan.stops.filter(stop => stop.key !== ridePickupKey(id)) })), version: { increment: 1 } } });
      await tx.order.update({ where: { id }, data: { status: 'OUT_FOR_DELIVERY', version: { increment: 1 } } });
      await tx.ride.update({ where: { orderId: id }, data: { stage: 'STARTED', startedAt, version: { increment: 1 } } });
      await rideEvent(tx, id, 'TRIP_STARTED', user.id);
      await rideNotice(tx, id, 'RIDE_STARTED', `ride-started:${id}`, { customerId: ride.customerId });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'RIDE_STARTED', entityKind: 'Order', entityId: id } });
      return { rideId: id, stage: 'STARTED', startedAt };
    });
  }

  /** The trip ended and the customer paid the fare in cash: one fee row and one commission row, as for a delivery. */
  async complete(user: Principal, rawId: string, key: unknown, body: unknown) {
    await riderSelf(this.db, user); const id = text(rawId, 'rideId', 64), input = object(body, ['farePiasters']), fare = integer(input.farePiasters, 'farePiasters', 1);
    const operation = `ride:${id}:complete`;
    return this.mutations.run(user, key, operation, body, async tx => {
      const { rider, ride } = await this.riderRide(tx, user, id);
      assertRideRegion(ride.order.regionId);
      if (ride.stage !== 'STARTED') throw new ConflictException('Start the trip first');
      if (fare !== ride.farePiasters) throw new ConflictException('Collect exactly the fare shown');
      const at = new Date(), entries: string[] = [];
      entries.push((await tx.cashLedgerEntry.create({ data: { kind: 'CUSTOMER_FEE_COLLECTION', revision: 1, amountPiasters: fare, riderId: rider.id, orderId: id, customerId: ride.customerId,
        actorId: user.id, actorRole: user.role, note: 'Personal ride fare', occurredAt: at, idempotencyKey: ledgerKey(user, key, `${operation}:fee`) } })).id);
      if (ride.commissionPiasters > 0) entries.push((await tx.cashLedgerEntry.create({ data: { kind: 'RIDER_COMMISSION_ACCRUAL', revision: 1, amountPiasters: ride.commissionPiasters, riderId: rider.id, orderId: id,
        actorId: user.id, actorRole: user.role, note: `Commission at ${ride.order.commissionBpsSnapshot ?? 0} bps of the ride fare, ride tariff version ${ride.order.pricingRuleVersion ?? 0}`, occurredAt: at, idempotencyKey: ledgerKey(user, key, `${operation}:commission`) } })).id);
      await closeLiveOrder(tx, id, 'DELIVERED');
      await tx.ride.update({ where: { orderId: id }, data: { stage: 'COMPLETED', completedAt: at, version: { increment: 1 } } });
      await rideEvent(tx, id, 'TRIP_COMPLETED', user.id, { entries });
      await rideNotice(tx, id, 'RIDE_COMPLETED', `ride-completed:${id}`, { customerId: ride.customerId });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'RIDE_COMPLETED', entityKind: 'Order', entityId: id, detailJson: { farePiasters: fare, commissionPiasters: ride.commissionPiasters, entries } } });
      return { rideId: id, stage: 'COMPLETED', farePiasters: fare, commissionPiasters: ride.commissionPiasters, earningsPiasters: fare - ride.commissionPiasters, entries };
    });
  }

  /** The Rider cannot do this ride after all (before the trip starts): it goes back to searching, without them. */
  async release(user: Principal, rawId: string, key: unknown, body: unknown) {
    await riderSelf(this.db, user); const id = text(rawId, 'rideId', 64), input = object(body, ['reason']), reason = text(input.reason, 'reason', 500);
    const result = await this.mutations.run(user, key, `ride:${id}:release`, body, async tx => {
      const { rider, ride } = await this.riderRide(tx, user, id);
      if (ride.stage === 'STARTED') throw new ConflictException('The trip has started; finish it or contact support');
      await unassign(tx, id);
      await tx.rideOffer.updateMany({ where: { rideId: id, riderId: rider.id, state: 'ACCEPTED' }, data: { state: 'RELEASED' } });
      // The next search is at the price the customer asked for, not the one agreed with this Rider.
      const farePiasters = ride.askedPiasters ?? ride.farePiasters, commissionPiasters = rideCommission(farePiasters, ride.order.commissionBpsSnapshot ?? 0);
      await tx.order.update({ where: { id }, data: { status: 'CONFIRMED', deliveryFeePiasters: farePiasters, commissionPiasters, version: { increment: 1 } } });
      await tx.ride.update({ where: { orderId: id }, data: { stage: 'SEARCHING', farePiasters, commissionPiasters, riderId: null, acceptedAt: null, arrivedAt: null, searchNo: { increment: 1 }, searchRound: 0, searchStartedAt: new Date(), version: { increment: 1 } } });
      await rideEvent(tx, id, 'RIDER_RELEASED', user.id, { riderId: rider.id, stageBefore: ride.stage, reason });
      await rideNotice(tx, id, 'RIDE_RIDER_LEFT', `ride-released:${id}:${ride.searchNo}`, { customerId: ride.customerId });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'RIDE_RELEASED', entityKind: 'Order', entityId: id, detailJson: { riderId: rider.id, stageBefore: ride.stage, reason } } });
      return { rideId: id, stage: 'SEARCHING' };
    });
    await this.advance(id).catch(error => this.logger.debug({ event: 'ride.advance.failed', rideId: id, ...errorSummary(error) }));
    return result;
  }

  /** The customer did not come. Allowed only once the owner set how long a Rider waits (LIVE_RIDE_PICKUP_WAIT_MINUTES). */
  async noShow(user: Principal, rawId: string, key: unknown, body: unknown) {
    await riderSelf(this.db, user); const id = text(rawId, 'rideId', 64); object(body, []);
    return this.mutations.run(user, key, `ride:${id}:no-show`, body, async tx => {
      const { ride } = await this.riderRide(tx, user, id);
      const wait = ridePickupWaitMinutes();
      if (wait === null) throw new ConflictException('Ask support to close this ride');
      if (ride.stage !== 'ARRIVED' || !ride.arrivedAt) throw new ConflictException('Only after you reached the pickup point and before the trip starts');
      if (Date.now() < ride.arrivedAt.valueOf() + wait * 60_000) throw new ConflictException('Wait for the customer a little longer');
      await this.close(tx, ride, 'RIDER', 'The customer did not come to the pickup point', user.id);
      return { rideId: id, stage: 'CANCELLED' };
    });
  }

  // ---- Staff ---------------------------------------------------------------------------------------------------

  private async staffRead(db: Tx, user: Principal, regionId: string) {
    const roles: UserRole[] = ['SUPPORT', 'ADMIN', 'SUPER_ADMIN'];
    if (!roles.includes(user.role)) throw new ForbiddenException();
    if (!await db.user.findFirst({ where: { id: user.id, role: user.role, isActive: true }, select: { id: true } })) throw new ForbiddenException();
    if (user.role !== 'SUPER_ADMIN' && !await db.regionMembership.findFirst({ where: { userId: user.id, regionId } })) throw new NotFoundException();
  }
  private staffView(r: RideRow & { rider: { user: { displayName: string } } | null }) {
    return { ...base(r), regionId: r.order.regionId, suggestedFarePiasters: r.quote.farePiasters, commissionPiasters: r.commissionPiasters, customerName: r.customer.displayName, riderId: r.riderId, riderName: r.rider?.user.displayName ?? null,
      searchRound: r.searchRound, searchNo: r.searchNo, needsStaff: r.stage === 'SEARCHING' && r.searchRound === 3, cancelReason: r.cancelReason };
  }

  async staffList(user: Principal, rawRegionId: string, query: unknown) {
    const regionId = text(rawRegionId, 'regionId', 64), input = object(query ?? {}, ['stage', 'before']);
    await this.staffRead(this.db, user, regionId);
    if (input.stage !== undefined && input.stage !== 'OPEN' && !stages.includes(input.stage as RideStage)) throw new BadRequestException('Invalid stage');
    const cursor = input.before === undefined ? null : await this.db.ride.findFirst({ where: { orderId: text(input.before, 'before', 64), order: { regionId } }, select: { orderId: true, createdAt: true } });
    if (input.before !== undefined && !cursor) throw new NotFoundException();
    const where: Prisma.RideWhereInput = { order: { regionId }, ...(input.stage === 'OPEN' ? { stage: { in: open } } : input.stage ? { stage: input.stage as RideStage } : {}),
      ...(cursor ? { OR: [{ createdAt: { lt: cursor.createdAt } }, { createdAt: cursor.createdAt, orderId: { lt: cursor.orderId } }] } : {}) };
    const [rows, searching, needsStaff, moving] = await Promise.all([
      this.db.ride.findMany({ where, orderBy: [{ createdAt: 'desc' }, { orderId: 'desc' }], take: 51, include: { ...rideInclude, rider: { select: { user: { select: { displayName: true } } } } } }),
      this.db.ride.count({ where: { order: { regionId }, stage: 'SEARCHING' } }),
      this.db.ride.count({ where: { order: { regionId }, stage: 'SEARCHING', searchRound: 3 } }),
      this.db.ride.count({ where: { order: { regionId }, stage: { in: inHand } } }),
    ]);
    return { regionId, open: isRideRegion(regionId), dispatchEnabled: dispatchOn(), counts: { searching, needsStaff, inHand: moving },
      items: rows.slice(0, 50).map(r => this.staffView(r)), nextBefore: rows.length > 50 ? rows[49].orderId : null };
  }

  async staffOne(user: Principal, rawId: string) {
    const id = text(rawId, 'rideId', 64);
    const ride = await this.db.ride.findUnique({ where: { orderId: id }, include: { ...rideInclude, rider: { select: { user: { select: { displayName: true } } } },
      offers: { orderBy: { createdAt: 'asc' }, select: { id: true, riderId: true, state: true, searchNo: true, byStaff: true, pickupMeters: true, pickupSeconds: true, proposedPiasters: true, expiresAt: true, createdAt: true, rider: { select: { user: { select: { displayName: true } } } } } },
      events: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, action: true, actorId: true, detail: true, createdAt: true } } } });
    if (!ride) throw new NotFoundException();
    await this.staffRead(this.db, user, ride.order.regionId);
    const { offers, events } = ride;
    return { ...this.staffView(ride), offers: offers.map(({ rider, ...o }) => ({ ...o, riderName: rider.user.displayName })), events };
  }

  /** Staff stop a ride at any open stage. No money row is written or undone: what was paid by hand is a support matter. */
  async staffCancel(user: Principal, rawId: string, key: unknown, body: unknown) {
    const id = text(rawId, 'rideId', 64), input = object(body, ['reason']), reason = text(input.reason, 'reason', 500);
    const found = await this.db.ride.findUnique({ where: { orderId: id }, select: { order: { select: { regionId: true } } } });
    if (!found) { if (!['ADMIN', 'SUPER_ADMIN'].includes(user.role)) throw new ForbiddenException(); throw new NotFoundException(); }
    await regionAdmin(this.db, user, found.order.regionId);
    return this.mutations.run(user, key, `ride:${id}:staff-cancel`, body, async tx => {
      await regionAdmin(tx, user, found.order.regionId);
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${id} FOR UPDATE`;
      const ride = await this.load(tx, id);
      if (!ride || !open.includes(ride.stage)) throw new ConflictException('This ride is already finished');
      await this.close(tx, ride, 'STAFF', reason, user.id);
      return { rideId: id, stage: 'CANCELLED' };
    });
  }

  /** Staff offer a searching ride to one Rider. The Rider still has to accept it. */
  async staffOffer(user: Principal, rawId: string, key: unknown, body: unknown) {
    const id = text(rawId, 'rideId', 64), input = object(body, ['riderId', 'reason']), riderId = text(input.riderId, 'riderId', 64), reason = text(input.reason, 'reason', 500);
    const ride = await this.db.ride.findUnique({ where: { orderId: id }, include: { order: { select: { regionId: true, chosenVehicleType: true } } } });
    if (!ride) { if (!['ADMIN', 'SUPER_ADMIN'].includes(user.role)) throw new ForbiddenException(); throw new NotFoundException(); }
    const regionId = ride.order.regionId, kind = ride.order.chosenVehicleType!, operation = `ride:${id}:staff-offer`;
    await regionAdmin(this.db, user, regionId);
    const replay = await this.mutations.replay(user, key, operation, body);
    if (replay) return replay;
    assertRideRegion(regionId);
    if (!dispatchOn()) throw new ServiceUnavailableException('Rides are not being dispatched now');
    if (ride.stage !== 'SEARCHING') throw new ConflictException('This ride is not searching for a Rider');
    const policy = await this.db.vehiclePolicy.findUnique({ where: { regionId_vehicleType: { regionId, vehicleType: kind } } });
    const rider = policy ? await this.eligible(this.db, riderId, regionId, kind, policy.locationMaxAgeSeconds) : null;
    if (!policy || !rider) throw new ConflictException('This Rider cannot take a ride now');
    const road = await this.routing.matrix([{ lat: Number(ride.pickupLat), lng: Number(ride.pickupLng) }, { lat: Number(rider.latitude), lng: Number(rider.longitude) }], kind);
    return this.mutations.run(user, key, operation, body, async tx => {
      await regionAdmin(tx, user, regionId);
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${id} FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM "Rider" WHERE id = ${riderId} FOR UPDATE`;
      const current = await tx.ride.findUniqueOrThrow({ where: { orderId: id } });
      if (current.stage !== 'SEARCHING') throw new ConflictException('This ride is not searching for a Rider');
      if (!await this.eligible(tx, riderId, regionId, kind, policy.locationMaxAgeSeconds)) throw new ConflictException('This Rider cannot take a ride now');
      await tx.rideOffer.updateMany({ where: { rideId: id, riderId, state: 'OFFERED' }, data: { state: 'REVOKED' } });
      const offer = await tx.rideOffer.create({ data: { rideId: id, riderId, searchNo: current.searchNo, byStaff: true, pickupMeters: road.meters[1][0], pickupSeconds: road.seconds[1][0], expiresAt: new Date(Date.now() + policy.offerTtlSeconds * 1000) } });
      await tx.ride.update({ where: { orderId: id }, data: { version: { increment: 1 } } });
      await rideEvent(tx, id, 'STAFF_OFFER_CREATED', user.id, { offerId: offer.id, riderId, reason });
      await rideNotice(tx, id, 'RIDE_OFFER', `ride-offer:${offer.id}`, { riderUserIds: [rider.userId] });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'RIDE_STAFF_OFFER', entityKind: 'Order', entityId: id, detailJson: { offerId: offer.id, riderId, reason } } });
      return { offerId: offer.id, expiresAt: offer.expiresAt, requiresRiderAcceptance: true };
    });
  }

  /** Staff run one search round now for the region, without the worker's patience. */
  async tick(user: Principal, rawRegionId: string) {
    const regionId = text(rawRegionId, 'regionId', 64);
    await regionAdmin(this.db, user, regionId);
    await this.tickSystem(regionId, false);
    return { processed: true };
  }
}
