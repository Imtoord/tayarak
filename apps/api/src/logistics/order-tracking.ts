import { Controller, Get, Header, Injectable, NotFoundException, Param, Req } from '@nestjs/common';
import { currentCustomer } from '../commerce/access';
import { PrismaService } from '../database/prisma.service';
import { AttemptLimit, AuthRequest, Principal } from '../identity/identity';
import { text } from '../validation';
import { Plan, RoadRouting, Stop } from './routing';

/// What the customer's app polls to follow the Rider carrying their order (TRACK-01, docs/production/TRACKING.md).
///
/// Only the customer who placed the order sees it, and only while a Rider is carrying it: from the accepted offer
/// until delivery, cancellation request, dispute or a frozen route. The Rider's position is the newest one the
/// Rider's phone sent, rounded to about 11 m, and is left out once it is older than the region's limit. Stops of
/// other customers on the same route are never returned, only how many come before this customer's door.
///
/// Arrival (ETA-01): while the Rider's position is fresh, the server asks the road provider (OSRM in production) for
/// the remaining legs, from the Rider through the stops still ahead to this customer's door, waiting at a pickup until
/// the shop's ready time. That is `basis: LIVE_ROUTE`. It is cached per route version and ~100 m of movement for a
/// minute, and each route has a request budget, so polling customers cannot multiply road requests. Without a fresh
/// position, or when the provider fails, the planned arrival is shown as `ROUTE_PLAN`, or none. No traffic is
/// guessed, nothing is promised and the price never changes.
export const trackingPollSeconds = 10;
const etaCacheMs = 60_000, etaCacheSize = 500;
const carrying = ['CONFIRMED', 'PICKING_UP', 'OUT_FOR_DELIVERY'];
const ended = ['DELIVERED', 'CANCELLED'];
const anythingCarrying = ['ACCEPTED', 'PURCHASED'], anythingEnded = ['DELIVERED', 'DISPUTED', 'CANCELLED'];
const round = (value: number) => Math.round(value * 10000) / 10000;

export type TrackingState = 'WAITING_FOR_RIDER' | 'ON_THE_WAY' | 'LOCATION_STALE' | 'PAUSED' | 'ENDED';

@Injectable()
export class OrderTracking {
  private readonly limit = new AttemptLimit('track:order', 30, 'Too many tracking requests; retry later');
  private readonly etaBudget = new AttemptLimit('track:eta-route', 6, 'ETA budget reached');
  private readonly etas = new Map<string, { expires: number; arrivesAt: Promise<number | null>; computedAt: number }>();
  constructor(private readonly db: PrismaService, private readonly routing: RoadRouting) {}

  /** The arrival at stop [dropoff] from the Rider's position along the planned order, or null when unknown. */
  private async liveArrival(routeKey: string, routeId: string, vehicle: Parameters<RoadRouting['matrix']>[1], from: { lat: number; lng: number }, stops: Stop[], now: number) {
    const key = `${routeKey}:${from.lat.toFixed(3)}:${from.lng.toFixed(3)}`;
    for (const [k, entry] of this.etas) if (entry.expires <= now) this.etas.delete(k);
    let entry = this.etas.get(key);
    if (!entry) {
      if (this.etas.size >= etaCacheSize) return null;
      try { await this.etaBudget.hit(this.db, routeId); } catch { return null; }
      const arrivesAt = (async () => {
        const points = [from, ...stops.map(s => ({ lat: s.lat, lng: s.lng }))];
        const matrix = await this.routing.matrix(points, vehicle);
        let at = now;
        for (let i = 1; i < points.length; i++) {
          at += matrix.seconds[i - 1][i] * 1000;
          const stop = stops[i - 1];
          if (stop.kind === 'PICKUP' && Number.isSafeInteger(stop.readyAt) && stop.readyAt > at) at = stop.readyAt;
        }
        return Number.isSafeInteger(at) ? at : null;
      })().catch(() => null);
      entry = { expires: now + etaCacheMs, arrivesAt, computedAt: now };
      this.etas.set(key, entry);
    }
    const at = await entry.arrivesAt;
    return at === null ? null : { at, computedAt: entry.computedAt };
  }

  async read(user: Principal, orderId: string) {
    await currentCustomer(this.db, user);
    await this.limit.hit(this.db, user.id);
    const order = await this.db.order.findFirst({
      where: { id: orderId, customerId: user.id },
      select: {
        id: true, status: true, isSandbox: true, kind: true, destinationLat: true, destinationLng: true, parcel: { select: { pickupLat: true, pickupLng: true, returnStartedAt: true } },
        cancellations: { where: { status: { in: ['REQUESTED', 'PROCESSING', 'DISPUTED'] } }, select: { id: true } },
        vendorOrders: { select: { id: true, branchId: true, branch: { select: { label: true, vendor: { select: { name: true } } } } } },
        dispatchAssignment: {
          select: {
            active: true,
            route: {
              select: {
                id: true, version: true, isFrozen: true, plan: true, updatedAt: true,
                rider: { select: { regionId: true, vehicleType: true, latitude: true, longitude: true, locationAt: true, locationConsentAt: true, online: true, status: true, user: { select: { isActive: true, role: true } } } },
              },
            },
          },
        },
      },
    });
    if (!order) throw new NotFoundException();
    const now = Date.now();
    // A parcel coming back goes to the sender's pickup address, not to the recipient.
    const back = order.parcel?.returnStartedAt ? order.parcel : null;
    const base = { orderId: order.id, kind: order.kind, mode: order.isSandbox ? 'SANDBOX' : 'LIVE', destination: back ? { lat: Number(back.pickupLat), lng: Number(back.pickupLng) } : { lat: Number(order.destinationLat), lng: Number(order.destinationLng) }, pollAfterSeconds: trackingPollSeconds, checkedAt: new Date(now).toISOString() };
    const quiet = (state: TrackingState) => ({ ...base, state, vehicleType: null, rider: null, lastLocationAt: null, pickups: [], stopsBeforeYou: null, eta: null, etaState: 'UNKNOWN' as const });
    if (ended.includes(order.status)) return quiet('ENDED');
    if (order.cancellations.length || !carrying.includes(order.status)) return quiet(order.status === 'PENDING_CONFIRMATION' || order.status === 'DRAFT' ? 'WAITING_FOR_RIDER' : 'PAUSED');
    const assignment = order.dispatchAssignment;
    if (!assignment?.active) return quiet('WAITING_FOR_RIDER');
    const { route } = assignment, rider = route.rider;
    const plan = route.plan as unknown as Plan;
    if (route.isFrozen || !rider.user.isActive || rider.user.role !== 'RIDER' || !Array.isArray(plan?.stops)) return quiet('PAUSED');
    const dropoff = plan.stops.findIndex(s => s.orderId === order.id && s.kind === 'DROPOFF');
    if (dropoff < 0) return quiet('PAUSED');
    const policy = await this.db.vehiclePolicy.findUnique({ where: { regionId_vehicleType: { regionId: rider.regionId, vehicleType: rider.vehicleType } }, select: { locationMaxAgeSeconds: true } });
    const age = rider.locationAt ? now - rider.locationAt.valueOf() : Infinity;
    const fresh = !!policy && rider.online && rider.status === 'ACTIVE' && !!rider.locationConsentAt && rider.latitude !== null && rider.longitude !== null && age >= 0 && age <= policy.locationMaxAgeSeconds * 1000;
    const titles = new Map<string, string>();
    for (const v of order.vendorOrders) { const title = v.branch.vendor.name === v.branch.label ? v.branch.label : `${v.branch.vendor.name} • ${v.branch.label}`; titles.set(v.id, title); titles.set(v.branchId, title); }
    const pickups = plan.stops.filter(s => s.orderId === order.id && s.kind === 'PICKUP').map(s => ({ lat: s.lat, lng: s.lng, title: order.kind === 'PARCEL' ? 'مكان استلام الطرد' : titles.get(s.vendorOrderId ?? s.key) ?? null }));
    const arrival = plan.arrivals?.[plan.stops[dropoff].key];
    const planned = Number.isSafeInteger(arrival) && arrival > now && Number.isSafeInteger(plan.road?.obtainedAt) ? { arrivesAt: new Date(arrival).toISOString(), basis: 'ROUTE_PLAN' as const, plannedAt: new Date(plan.road.obtainedAt).toISOString() } : null;
    const live = fresh ? await this.liveArrival(`${route.id}:${route.version}`, route.id, rider.vehicleType, { lat: Number(rider.latitude), lng: Number(rider.longitude) }, plan.stops.slice(0, dropoff + 1), now) : null;
    const eta = live && live.at > now ? { arrivesAt: new Date(live.at).toISOString(), basis: 'LIVE_ROUTE' as const, computedAt: new Date(live.computedAt).toISOString() } : planned;
    return {
      ...base,
      state: (fresh ? 'ON_THE_WAY' : 'LOCATION_STALE') as TrackingState,
      vehicleType: rider.vehicleType,
      rider: fresh ? { lat: round(Number(rider.latitude)), lng: round(Number(rider.longitude)), obtainedAt: rider.locationAt!.toISOString() } : null,
      lastLocationAt: rider.locationConsentAt && rider.locationAt ? rider.locationAt.toISOString() : null,
      pickups,
      stopsBeforeYou: plan.stops.slice(0, dropoff).filter(s => s.orderId !== order.id).length,
      eta, etaState: !eta ? 'UNKNOWN' as const : eta.basis === 'LIVE_ROUTE' ? 'LIVE' as const : 'PLANNED' as const,
    };
  }

  /**
   * The same answer for an "order anything" request (docs/production/ANYTHING_ORDERS.md). The Rider holds the request
   * itself (no dispatch route): from acceptance until delivery or cancellation. The shop pin is shown only until the
   * goods are bought. A cancellation the customer asked for after the purchase pauses it while its support request is
   * open. The live arrival goes Rider → shop (before buying) → door, and only while the Rider carries no shop order:
   * with other stops on the Rider's route there is no honest estimate, so none is shown. No plan, so no `ROUTE_PLAN`.
   * Every rule above holds: own request only, the shared 30-a-minute limit, rounding, freshness, nothing stored.
   */
  async readAnything(user: Principal, id: string) {
    await currentCustomer(this.db, user);
    await this.limit.hit(this.db, user.id);
    const row = await this.db.anythingOrder.findFirst({
      where: { id, customerId: user.id },
      select: {
        id: true, status: true, version: true, quoteExpiresAt: true, storeName: true, storeLat: true, storeLng: true, destinationLat: true, destinationLng: true,
        rider: { select: { id: true, regionId: true, vehicleType: true, latitude: true, longitude: true, locationAt: true, locationConsentAt: true, online: true, status: true, user: { select: { isActive: true, role: true } } } },
      },
    });
    // An expired quote is gone for the customer, as on the request screen.
    if (!row || (row.status === 'QUOTED' && row.quoteExpiresAt <= new Date())) throw new NotFoundException();
    const now = Date.now();
    const base = { orderId: row.id, kind: 'ANYTHING', mode: 'LIVE', destination: { lat: Number(row.destinationLat), lng: Number(row.destinationLng) }, pollAfterSeconds: trackingPollSeconds, checkedAt: new Date(now).toISOString() };
    const quiet = (state: TrackingState) => ({ ...base, state, vehicleType: null, rider: null, lastLocationAt: null, pickups: [], stopsBeforeYou: null, eta: null, etaState: 'UNKNOWN' as const });
    if (anythingEnded.includes(row.status)) return quiet('ENDED');
    const rider = row.rider;
    if (!anythingCarrying.includes(row.status) || !rider) return quiet('WAITING_FOR_RIDER');
    if (!rider.user.isActive || rider.user.role !== 'RIDER') return quiet('PAUSED');
    const asked = await this.db.anythingOrderEvent.findMany({ where: { anythingOrderId: row.id, kind: 'CANCELLATION_AFTER_PURCHASE_REQUESTED' }, select: { detail: true } });
    const tickets = asked.map(e => (e.detail as { supportTicketId?: unknown } | null)?.supportTicketId).filter((t): t is string => typeof t === 'string');
    if (tickets.length && await this.db.supportTicket.count({ where: { id: { in: tickets }, status: { not: 'RESOLVED' } } })) return quiet('PAUSED');
    const policy = await this.db.vehiclePolicy.findUnique({ where: { regionId_vehicleType: { regionId: rider.regionId, vehicleType: rider.vehicleType } }, select: { locationMaxAgeSeconds: true } });
    const age = rider.locationAt ? now - rider.locationAt.valueOf() : Infinity;
    const fresh = !!policy && rider.online && rider.status === 'ACTIVE' && !!rider.locationConsentAt && rider.latitude !== null && rider.longitude !== null && age >= 0 && age <= policy.locationMaxAgeSeconds * 1000;
    const shop = row.status === 'ACCEPTED' && row.storeLat !== null && row.storeLng !== null ? { lat: Number(row.storeLat), lng: Number(row.storeLng) } : null;
    const stop = (kind: Stop['kind'], at: { lat: number; lng: number }): Stop => ({ key: `${row.id}:${kind}`, orderId: row.id, kind, ...at, weightGrams: 0, volumeCm3: 0, readyAt: 0, deadline: 0 });
    const alone = fresh && !await this.db.dispatchAssignment.count({ where: { active: true, route: { riderId: rider.id } } });
    const live = alone ? await this.liveArrival(`anything:${row.id}:${row.status}`, `anything:${row.id}`, rider.vehicleType, { lat: Number(rider.latitude), lng: Number(rider.longitude) }, [...(shop ? [stop('PICKUP', shop)] : []), stop('DROPOFF', base.destination)], now) : null;
    const eta = live && live.at > now ? { arrivesAt: new Date(live.at).toISOString(), basis: 'LIVE_ROUTE' as const, computedAt: new Date(live.computedAt).toISOString() } : null;
    return {
      ...base,
      state: (fresh ? 'ON_THE_WAY' : 'LOCATION_STALE') as TrackingState,
      vehicleType: rider.vehicleType,
      rider: fresh ? { lat: round(Number(rider.latitude)), lng: round(Number(rider.longitude)), obtainedAt: rider.locationAt!.toISOString() } : null,
      lastLocationAt: rider.locationConsentAt && rider.locationAt ? rider.locationAt.toISOString() : null,
      pickups: shop ? [{ ...shop, title: row.storeName ?? 'المحل' }] : [],
      stopsBeforeYou: null,
      eta, etaState: eta ? 'LIVE' as const : 'UNKNOWN' as const,
    };
  }
}

@Controller('api')
export class OrderTrackingController {
  constructor(private readonly tracking: OrderTracking) {}
  @Get('orders/:id/tracking') @Header('Cache-Control', 'no-store') read(@Req() r: AuthRequest, @Param('id') id: string) { return this.tracking.read(r.principal, text(id, 'orderId', 64)); }
  @Get('anything/orders/:id/tracking') @Header('Cache-Control', 'no-store') readAnything(@Req() r: AuthRequest, @Param('id') id: string) { return this.tracking.readAnything(r.principal, text(id, 'anythingOrderId', 64)); }
}
