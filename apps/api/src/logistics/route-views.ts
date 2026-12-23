import { ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import { AttemptLimit, Principal } from '../identity/identity';
import { regionAdmin } from './controls';
import { DirectionsRouting, RoadGeometry } from './directions';
import { Plan, Point } from './routing';
import { shopPlace } from '../commerce/shop-place';

@Injectable()
export class RouteViews {
  private readonly cache = new Map<string, { expires: number; result: Promise<RoadGeometry> }>();
  private readonly paidLines = new AttemptLimit('route:geometry', 6, 'Geometry refresh budget reached; retry later');
  /** Our own OSRM server costs nothing per line, so a Rider on the move keeps theirs; the limit only stops a loop. */
  private readonly ownLines = new AttemptLimit('route:geometry', 40, 'Geometry refresh budget reached; retry later');
  constructor(private readonly db: PrismaService, private readonly directions: DirectionsRouting) {}

  private async load(user: Principal, riderId?: string) {
    const actor = await this.db.user.findUnique({ where: { id: user.id }, select: { role: true, isActive: true } });
    if (!actor?.isActive || actor.role !== user.role) throw new ForbiddenException();
    if (riderId && !['ADMIN', 'SUPER_ADMIN'].includes(user.role)) throw new ForbiddenException();
    if (!riderId && user.role !== 'RIDER') throw new ForbiddenException();
    const rider = await this.db.rider.findFirst({
      where: riderId ? { id: riderId } : { userId: user.id },
      include: {
        user: { select: { isActive: true, role: true } },
        dispatchRoute: {
          include: {
            assignments: {
              where: { active: true },
              include: {
                order: {
                  select: {
                    id: true, regionId: true, isSandbox: true,
                    locationConsentAt: true, version: true, status: true,
                    cancellations: { where: { status: { in: ['REQUESTED', 'PROCESSING', 'DISPUTED'] } }, select: { id: true } },
                  },
                },
              },
            },
          },
        },
      },
    });
    if (!rider || !rider.user.isActive || rider.user.role !== 'RIDER') throw new NotFoundException();
    if (riderId) await regionAdmin(this.db, user, rider.regionId);
    const policy = await this.db.vehiclePolicy.findUnique({ where: { regionId_vehicleType: { regionId: rider.regionId, vehicleType: rider.vehicleType } } });
    const route = rider.dispatchRoute;
    if (route?.assignments.some(a => a.order.regionId !== rider.regionId || !a.order.locationConsentAt)) throw new ConflictException('Route participants need valid region and destination consent');
    return { rider, policy, route };
  }

  async read(user: Principal, riderId?: string) {
    const snapshot = await this.load(user, riderId);
    const { rider, policy, route } = snapshot;
    if (!route || !route.assignments.length) return { route: null, geometryState: 'NO_ROUTE', finalCheckoutAvailable: false };
    const plan = route.plan as unknown as Plan;
    const activeIds = new Set(route.assignments.map(a => a.orderId));
    if (!plan || !Array.isArray(plan.stops) || !plan.road || plan.stops.some(s => !activeIds.has(s.orderId)) || route.assignments.some(a => !plan.stops.some(s => s.orderId === a.orderId && s.kind === 'DROPOFF'))) throw new ConflictException('Route snapshot no longer matches current assignments');
    const fresh = !!policy && !!rider.locationConsentAt && !!rider.locationAt && rider.latitude !== null && rider.longitude !== null && Date.now() - rider.locationAt.valueOf() >= 0 && Date.now() - rider.locationAt.valueOf() <= policy.locationMaxAgeSeconds * 1000;
    const frozen = route.isFrozen || route.assignments.some(a => a.order.cancellations.length > 0 || ['CANCELLATION_REQUESTED', 'CANCELLED', 'DISPUTED', 'DELIVERED'].includes(a.order.status));
    let geometryState = frozen ? 'FROZEN' : !fresh || !policy || !Number.isSafeInteger(plan.road.obtainedAt) || Date.now() - plan.road.obtainedAt > policy.routeMaxAgeSeconds * 1000 || Date.now() - route.updatedAt.valueOf() > policy.routeMaxAgeSeconds * 1000 ? 'STALE' : process.env.ROUTE_GEOMETRY_ENABLED !== 'true' ? 'DISABLED' : 'AVAILABLE';
    const location = fresh ? { lat: Number(rider.latitude), lng: Number(rider.longitude), obtainedAt: rider.locationAt!.toISOString() } : null;
    let geometry: RoadGeometry | null = null;
    if (geometryState === 'AVAILABLE') {
      const points: Point[] = [{ lat: location!.lat, lng: location!.lng }, ...plan.stops.map(s => ({ lat: s.lat, lng: s.lng }))];
      const fingerprint = createHash('sha256').update(JSON.stringify({ id: route.id, version: route.version, rider: rider.operationVersion, policy: policy!.version, points, road: plan.road })).digest('hex');
      const now = Date.now();
      for (const [key, entry] of this.cache) if (entry.expires <= now) this.cache.delete(key);
      // The budget protects the road line's provider only. Past it, as when the provider fails, the stops still come without the
      // line: the Rider must see the next step, whatever the map shows.
      try {
        if (!this.cache.has(fingerprint)) {
          if (this.cache.size >= 100) throw new ServiceUnavailableException('Geometry request budget reached; retry later');
          await (process.env.ROUTES_PROVIDER === 'osrm' ? this.ownLines : this.paidLines).hit(this.db, user.id);
          const result = this.directions.directions(points, rider.vehicleType, plan.road.profile, plan.road.isMock);
          this.cache.set(fingerprint, { expires: now + 10000, result });
          void result.catch(() => this.cache.delete(fingerprint));
        }
        geometry = await this.cache.get(fingerprint)!.result;
      } catch { geometryState = 'UNAVAILABLE'; }
    }
    // Recheck after slow provider/cache awaits. Grant revocation, cancellation,
    // assignment or consent changes must not release an obsolete private route.
    const current = await this.load(user, riderId);
    const versions = (value: typeof snapshot) => JSON.stringify({ route: value.route?.id, version: value.route?.version, frozen: value.route?.isFrozen, rider: value.rider.operationVersion, policy: value.policy?.version, assignments: value.route?.assignments.map(a => [a.orderId, a.order.version, a.order.cancellations.length]).sort() });
    if (versions(current) !== versions(snapshot)) throw new ConflictException('Route or permissions changed; reload');
    // Names and addresses are for the Rider who carries the goods, not for the region map.
    const labels = new Map<string, { title: string; address: string }>(), parcels = new Set<string>();
    if (!riderId) for (const order of await this.db.order.findMany({ where: { id: { in: [...activeIds] } }, select: { id: true, destinationText: true, parcel: { select: { pickupText: true, recipientName: true, returnStartedAt: true } }, vendorOrders: { select: { id: true, branch: { select: { label: true, addressText: true, vendor: { select: { name: true } } } } } } } })) {
      labels.set(order.id, { title: 'العميل', address: order.destinationText ?? '' });
      // A parcel: pick it up from the sender, hand it to the recipient (or back to the sender if nobody took it).
      if (order.parcel) {
        parcels.add(order.id);
        labels.set(`${order.id}:pickup`, { title: 'استلام الطرد', address: order.parcel.pickupText });
        labels.set(order.id, order.parcel.returnStartedAt ? { title: 'رجوع الطرد للراسل', address: order.parcel.pickupText } : { title: `تسليم الطرد • ${order.parcel.recipientName}`, address: order.destinationText ?? '' });
      }
      for (const { id, branch } of order.vendorOrders) labels.set(id, { title: shopPlace(branch), address: branch.addressText });
    }
    // A personal ride has no shop: its first stop is where the customer waits (the stop key rides/rides.ts gives it).
    if (!riderId) for (const ride of await this.db.ride.findMany({ where: { orderId: { in: [...activeIds] } }, select: { orderId: true, pickupText: true } })) labels.set(`ride-pickup:${ride.orderId}`, { title: 'نقطة الركوب', address: ride.pickupText });
    const locationFreshAtReturn = !!location && !!policy && Date.now() - rider.locationAt!.valueOf() <= policy.locationMaxAgeSeconds * 1000;
    if (geometry && (!locationFreshAtReturn || Date.now() - plan.road.obtainedAt > policy!.routeMaxAgeSeconds * 1000 || Date.now() - geometry.obtainedAt > 15000)) { geometry = null; geometryState = 'STALE'; }
    return {
      route: { id: route.id, version: route.version, isFrozen: frozen, updatedAt: route.updatedAt, vehicleType: rider.vehicleType, mode: route.assignments.every(a => a.order.isSandbox) ? 'SANDBOX' : 'LIVE', activeMasterOrderCount: activeIds.size, maxOrders: rider.maxOrdersOverride ?? policy?.maxOrders ?? null, riderLocation: locationFreshAtReturn ? location : null, stops: plan.stops.map(s => ({ key: s.key, orderId: s.orderId, kind: s.kind, lat: s.lat, lng: s.lng, ...(labels.get(s.key) ?? {}), ...(parcels.has(s.orderId) ? { parcel: true } : {}) })), geometry },
      geometryState, finalCheckoutAvailable: false,
    };
  }
}
