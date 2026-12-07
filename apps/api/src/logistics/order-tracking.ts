import { Controller, Get, Header, Injectable, NotFoundException, Param, Req } from '@nestjs/common';
import { currentCustomer } from '../commerce/access';
import { PrismaService } from '../database/prisma.service';
import { AttemptLimit, AuthRequest, Principal } from '../identity/identity';
import { text } from '../validation';
import { Plan } from './routing';

/// What the customer's app polls to follow the Rider carrying their order (TRACK-01, docs/production/TRACKING.md).
///
/// Only the customer who placed the order sees it, and only while a Rider is carrying it: from the accepted offer
/// until delivery, cancellation request, dispute or a frozen route. The Rider's position is the newest one the
/// Rider's phone sent, rounded to about 11 m, and is left out once it is older than the region's limit. Stops of
/// other customers on the same route are never returned, only how many come before this customer's door.
export const trackingPollSeconds = 15;
const carrying = ['CONFIRMED', 'PICKING_UP', 'OUT_FOR_DELIVERY'];
const ended = ['DELIVERED', 'CANCELLED'];
const round = (value: number) => Math.round(value * 10000) / 10000;

export type TrackingState = 'WAITING_FOR_RIDER' | 'ON_THE_WAY' | 'LOCATION_STALE' | 'PAUSED' | 'ENDED';

@Injectable()
export class OrderTracking {
  private readonly limit = new AttemptLimit('track:order', 30, 'Too many tracking requests; retry later');
  constructor(private readonly db: PrismaService) {}

  async read(user: Principal, orderId: string) {
    await currentCustomer(this.db, user);
    await this.limit.hit(this.db, user.id);
    const order = await this.db.order.findFirst({
      where: { id: orderId, customerId: user.id },
      select: {
        id: true, status: true, isSandbox: true, destinationLat: true, destinationLng: true,
        cancellations: { where: { status: { in: ['REQUESTED', 'PROCESSING', 'DISPUTED'] } }, select: { id: true } },
        vendorOrders: { select: { id: true, branchId: true, branch: { select: { label: true, vendor: { select: { name: true } } } } } },
        dispatchAssignment: {
          select: {
            active: true,
            route: {
              select: {
                isFrozen: true, plan: true, updatedAt: true,
                rider: { select: { regionId: true, vehicleType: true, latitude: true, longitude: true, locationAt: true, locationConsentAt: true, online: true, status: true, user: { select: { isActive: true, role: true } } } },
              },
            },
          },
        },
      },
    });
    if (!order) throw new NotFoundException();
    const now = Date.now();
    const base = { orderId: order.id, mode: order.isSandbox ? 'SANDBOX' : 'LIVE', destination: { lat: Number(order.destinationLat), lng: Number(order.destinationLng) }, pollAfterSeconds: trackingPollSeconds, checkedAt: new Date(now).toISOString() };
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
    const pickups = plan.stops.filter(s => s.orderId === order.id && s.kind === 'PICKUP').map(s => ({ lat: s.lat, lng: s.lng, title: titles.get(s.vendorOrderId ?? s.key) ?? null }));
    const arrival = plan.arrivals?.[plan.stops[dropoff].key];
    const eta = Number.isSafeInteger(arrival) && arrival > now && Number.isSafeInteger(plan.road?.obtainedAt) ? { arrivesAt: new Date(arrival).toISOString(), basis: 'ROUTE_PLAN' as const, plannedAt: new Date(plan.road.obtainedAt).toISOString() } : null;
    return {
      ...base,
      state: (fresh ? 'ON_THE_WAY' : 'LOCATION_STALE') as TrackingState,
      vehicleType: rider.vehicleType,
      rider: fresh ? { lat: round(Number(rider.latitude)), lng: round(Number(rider.longitude)), obtainedAt: rider.locationAt!.toISOString() } : null,
      lastLocationAt: rider.locationConsentAt && rider.locationAt ? rider.locationAt.toISOString() : null,
      pickups,
      stopsBeforeYou: plan.stops.slice(0, dropoff).filter(s => s.orderId !== order.id).length,
      eta, etaState: eta ? 'PLANNED' as const : 'UNKNOWN' as const,
    };
  }
}

@Controller('api')
export class OrderTrackingController {
  constructor(private readonly tracking: OrderTracking) {}
  @Get('orders/:id/tracking') @Header('Cache-Control', 'no-store') read(@Req() r: AuthRequest, @Param('id') id: string) { return this.tracking.read(r.principal, text(id, 'orderId', 64)); }
}
