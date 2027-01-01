import { ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Prisma, VehicleType } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AttemptLimit, Principal } from '../identity/identity';
import { currentCustomer } from '../commerce/access';
import { assertInsideRegion } from '../commerce/service-area';
import { regionAdmin, vehicle } from '../logistics/controls';
import { DirectionsRouting } from '../logistics/directions';
import { routableVehicle, vehicleOrder as vehicles, vehiclesOnline } from '../logistics/region-vehicles';
import { RoadRouting } from '../logistics/routing';
import { tariffPrice } from '../logistics/tariff-math';
import { Mutations } from '../management/mutations';
import { requestOrigin } from '../request-context';
import { coordinate, integer, object, text } from '../validation';
import { assertRideRegion, isRideRegion } from './ride-config';
import { assertSwitchedOn, switchedOff } from '../management/region-services';

type Db = PrismaService | Prisma.TransactionClient;

/** The fare of a trip and the platform's commission on it: the same arithmetic as a delivery fee, with one pickup. */
export const rideFare = (tariff: { basePiasters: number; perStartedKmPiasters: number; minPiasters: number; commissionBps: number }, meters: number) => {
  const { fee, commission } = tariffPrice({ ...tariff, extraPickupPiasters: 0 }, meters, 1);
  return { fare: fee, commission };
};

/**
 * What a customer and a Rider may agree on for a trip quoted at `fare`: from 20% below to 50% above it (owner, 31 December
 * 2026), never above the region's cash limit. The database refuses a fare outside the same limits (ride_fare_allowed).
 */
export const rideFareLimits = (fare: number, maxOrderPiasters: number) => ({ min: Math.ceil(fare * 80 / 100), max: Math.min(Math.floor(fare * 150 / 100), maxOrderPiasters) });
export const rideCommission = (fare: number, bps: number) => Number(BigInt(fare) * BigInt(bps) / 10000n);

export const currentRideTariff = (db: Db, regionId: string, vehicleType: VehicleType) =>
  db.rideTariff.findFirst({ where: { regionId, vehicleType, effectiveFrom: { lte: new Date() } }, orderBy: { version: 'desc' } });

type Place = { lat: number; lng: number };
const place = (input: Record<string, unknown>, name: 'pickup' | 'destination'): Place => ({ lat: coordinate(input[`${name}Lat`], `${name}Lat`, 90), lng: coordinate(input[`${name}Lng`], `${name}Lng`, 180) });
const point = (input: Record<string, unknown>, name: 'pickup' | 'destination') => ({ text: text(input[`${name}Text`], `${name}Text`, 500), ...place(input, name) });
/** About a metre: what a phone can draw, and much less to send. */
const drawn = (line: [number, number][]) => line.map(([lng, lat]) => [Number(lng.toFixed(5)), Number(lat.toFixed(5))]).filter((at, i, all) => !i || at[0] !== all[i - 1][0] || at[1] !== all[i - 1][1]);

@Injectable()
export class RideQuotes {
  private readonly attempts = new AttemptLimit('ride:quote', 10, 'Too many fare requests; retry in a minute');
  private readonly plans = new AttemptLimit('ride:plan', 10, 'Too many fare requests; retry in a minute');
  /** The same budget as the Rider's map (route-views.ts): a provider that charges for a line draws six a minute for one person. */
  private readonly paidLines = new AttemptLimit('route:geometry', 6, 'Geometry refresh budget reached; retry later');
  constructor(private readonly db: PrismaService, private readonly routing: RoadRouting, private readonly directions: DirectionsRouting, private readonly mutations: Mutations) {}

  /** For the apps: whether rides are open here, for which vehicles a fare exists, and which of them have a Rider online. Never an error for a closed region. */
  async status(user: Principal, rawRegionId: string) {
    const regionId = text(rawRegionId, 'regionId', 64);
    const closed = { regionId, personalRide: false, paused: false, vehicles: [] as VehicleType[], onlineVehicles: [] as VehicleType[] };
    try { assertRideRegion(regionId); } catch { return closed; }
    if (await switchedOff(this.db, regionId, 'RIDES')) return closed;
    const region = await this.db.region.findFirst({ where: { id: regionId, isActive: true }, select: { livePausedAt: true } });
    if (!region) return closed;
    const [online, tariffs, policies] = await Promise.all([
      vehiclesOnline(this.db, regionId),
      this.db.rideTariff.findMany({ where: { regionId, effectiveFrom: { lte: new Date() } }, distinct: ['vehicleType'], select: { vehicleType: true } }),
      this.db.vehiclePolicy.findMany({ where: { regionId }, select: { vehicleType: true } }),
    ]);
    const routable = routableVehicle();
    const open = vehicles.filter(v => routable(v) && tariffs.some(t => t.vehicleType === v) && policies.some(p => p.vehicleType === v));
    return { regionId, personalRide: open.length > 0, paused: !!region.livePausedAt, vehicles: open, onlineVehicles: online };
  }

  /** A trip between these two places may be asked for here and now; otherwise the refusal says why not. */
  private async assertTrip(regionId: string, pickup: Place, destination: Place) {
    const region = await this.db.region.findFirst({ where: { id: regionId, isActive: true }, select: { livePausedAt: true } });
    if (!region) throw new NotFoundException();
    if (region.livePausedAt) throw new ServiceUnavailableException('New rides are paused in this region');
    await assertInsideRegion(this.db, regionId, pickup.lat, pickup.lng);
    await assertInsideRegion(this.db, regionId, destination.lat, destination.lng);
  }

  /**
   * A trip before it is asked for, in one read: the road as a line, and for each vehicle open here its time and its
   * suggested fare. Nothing is stored and no Rider is told. No fare is held either: the one that counts is the quote made
   * when the customer asks for the ride. The line is null when the road service gives none; a price never depends on it.
   */
  async plan(user: Principal, body: unknown) {
    await currentCustomer(this.db, user);
    const input = object(body, ['regionId', 'pickupLat', 'pickupLng', 'destinationLat', 'destinationLng']);
    const regionId = text(input.regionId, 'regionId', 64), pickup = place(input, 'pickup'), destination = place(input, 'destination');
    const rules = assertRideRegion(regionId);
    await assertSwitchedOn(this.db, regionId, 'RIDES', 'Personal rides are not open in this region');
    await this.plans.hit(this.db, user.id);
    await this.assertTrip(regionId, pickup, destination);
    const policies = await this.db.vehiclePolicy.findMany({ where: { regionId }, select: { vehicleType: true } }), routable = routableVehicle();
    const roads = (await Promise.all(vehicles.filter(v => routable(v) && policies.some(p => p.vehicleType === v)).map(async kind => {
      const tariff = await currentRideTariff(this.db, regionId, kind);
      // One vehicle without an answer does not hide the others.
      const road = tariff && await this.routing.matrix([pickup, destination], kind).catch(() => null);
      return tariff && { kind, road, fare: road ? rideFare(tariff, road.meters[0][1]).fare : 0 };
    }))).filter(row => row !== null);
    if (!roads.length) throw new ServiceUnavailableException('No ride fare is set for this vehicle here');
    const known = roads.flatMap(({ kind, road, fare }) => road ? [{ kind, road, fare, meters: road.meters[0][1], seconds: road.seconds[0][1] }] : []);
    if (!known.length) throw new ServiceUnavailableException('Reliable road routing unavailable');
    if (known.every(row => row.meters <= 0)) throw new ConflictException('The pickup point and the destination are the same place');
    const open = known.filter(row => row.meters > 0 && row.fare > 0 && row.fare <= rules.maxOrderPiasters);
    if (!open.length) throw known.some(row => row.fare > rules.maxOrderPiasters) ? new ConflictException('This trip is longer than the cash limit allows') : new ServiceUnavailableException('No ride fare is set for this vehicle here');
    const [{ kind, road }] = open;
    return { regionId, currency: 'EGP', line: await this.line(user, [pickup, destination], kind, road),
      vehicles: open.map(row => { const limits = rideFareLimits(row.fare, rules.maxOrderPiasters); return { vehicleType: row.kind, farePiasters: row.fare, minFarePiasters: limits.min, maxFarePiasters: limits.max, routeMeters: row.meters, routeSeconds: row.seconds }; }) };
  }

  private async line(user: Principal, points: Place[], kind: VehicleType, road: { profile: string; isMock: boolean }) {
    try {
      if (process.env.ROUTES_PROVIDER !== 'osrm') await this.paidLines.hit(this.db, user.id);
      return drawn((await this.directions.directions(points, kind, road.profile, road.isMock)).coordinates);
    } catch { return null; }
  }

  async create(user: Principal, key: unknown, body: unknown) {
    await currentCustomer(this.db, user);
    const input = object(body, ['regionId', 'vehicleType', 'pickupText', 'pickupLat', 'pickupLng', 'destinationText', 'destinationLat', 'destinationLng', 'locationConsent']);
    const regionId = text(input.regionId, 'regionId', 64), kind = vehicle(input.vehicleType);
    const pickup = point(input, 'pickup'), destination = point(input, 'destination');
    if (input.locationConsent !== true) throw new ConflictException('Customer location consent required');
    const rules = assertRideRegion(regionId);
    await assertSwitchedOn(this.db, regionId, 'RIDES', 'Personal rides are not open in this region');
    const replay = await this.mutations.replay(user, key, 'ride:quote', body);
    if (replay) return replay;
    await this.attempts.hit(this.db, user.id);
    await this.assertTrip(regionId, pickup, destination);
    const [policy, tariff] = await Promise.all([this.db.vehiclePolicy.findUnique({ where: { regionId_vehicleType: { regionId, vehicleType: kind } } }), currentRideTariff(this.db, regionId, kind)]);
    if (!policy || !tariff) throw new ServiceUnavailableException('No ride fare is set for this vehicle here');
    const road = await this.routing.matrix([pickup, destination], kind);
    const meters = road.meters[0][1], seconds = road.seconds[0][1];
    if (meters <= 0) throw new ConflictException('The pickup point and the destination are the same place');
    const { fare, commission } = rideFare(tariff, meters);
    if (fare <= 0) throw new ServiceUnavailableException('No ride fare is set for this vehicle here');
    if (fare > rules.maxOrderPiasters) throw new ConflictException('This trip is longer than the cash limit allows');
    const now = Date.now(), expiresAt = new Date(now + Math.min(policy.quoteTtlSeconds, policy.routeMaxAgeSeconds) * 1000);
    return this.mutations.run(user, key, 'ride:quote', body, async tx => {
      await currentCustomer(tx, user);
      const quote = await tx.rideQuote.create({ data: { customerId: user.id, regionId, vehicleType: kind, tariffId: tariff.id, tariffVersion: tariff.version, policyVersion: policy.version,
        pickupText: pickup.text, pickupLat: pickup.lat, pickupLng: pickup.lng, destinationText: destination.text, destinationLat: destination.lat, destinationLng: destination.lng,
        routeMeters: meters, routeSeconds: seconds, farePiasters: fare, commissionBps: tariff.commissionBps, commissionPiasters: commission, provider: road.provider, profile: road.profile, isMock: road.isMock, consentAt: new Date(now), expiresAt } });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'RIDE_QUOTE_CREATED', entityKind: 'RideQuote', entityId: quote.id, detailJson: { vehicleType: kind, provider: quote.provider, isMock: quote.isMock } } });
      // The customer sees the fare, never the platform's share of it.
      const limits = rideFareLimits(fare, rules.maxOrderPiasters);
      return { id: quote.id, regionId, vehicleType: kind, currency: 'EGP', farePiasters: fare, minFarePiasters: limits.min, maxFarePiasters: limits.max, routeMeters: meters, routeSeconds: seconds, expiresAt, paymentMethod: 'CASH',
        pickup: { text: pickup.text, lat: pickup.lat, lng: pickup.lng }, destination: { text: destination.text, lat: destination.lat, lng: destination.lng } };
    }, { ownRows: true });
  }

  // ---- Staff: the ride tariff ----------------------------------------------------------------------------------

  async tariffs(user: Principal, rawRegionId: string) {
    const regionId = text(rawRegionId, 'regionId', 64);
    await regionAdmin(this.db, user, regionId);
    const rows = await this.db.rideTariff.findMany({ where: { regionId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 100 });
    return { regionId, open: isRideRegion(regionId), tariffs: rows, current: vehicles.map(v => rows.find(r => r.vehicleType === v)).filter(Boolean),
      // The same fixed trips for every vehicle, so two versions can be compared at a glance.
      examples: vehicles.flatMap(v => { const t = rows.find(r => r.vehicleType === v); return t ? [2000, 5000, 12000].map(meters => ({ vehicleType: v, meters, ...rideFare(t, meters) })) : []; }) };
  }

  async setTariff(user: Principal, rawRegionId: string, kind: VehicleType, key: unknown, body: unknown) {
    const regionId = text(rawRegionId, 'regionId', 64);
    await regionAdmin(this.db, user, regionId);
    const input = object(body, ['basePiasters', 'perStartedKmPiasters', 'minPiasters', 'commissionBps', 'reason']);
    const data = { basePiasters: integer(input.basePiasters, 'basePiasters'), perStartedKmPiasters: integer(input.perStartedKmPiasters, 'perStartedKmPiasters'), minPiasters: integer(input.minPiasters, 'minPiasters'), commissionBps: integer(input.commissionBps, 'commissionBps') };
    if (data.commissionBps > 10000) throw new ConflictException('Invalid commission');
    if (data.basePiasters + data.perStartedKmPiasters + data.minPiasters === 0) throw new ConflictException('A ride fare cannot be zero');
    const reason = text(input.reason, 'reason', 500);
    return this.mutations.run(user, key, `ride-tariff:${regionId}:${kind}`, body, async tx => {
      await regionAdmin(tx, user, regionId);
      await tx.$queryRaw`SELECT id FROM "Region" WHERE id=${regionId} FOR UPDATE`;
      const old = await tx.rideTariff.findFirst({ where: { regionId, vehicleType: kind }, orderBy: { version: 'desc' } });
      const result = await tx.rideTariff.create({ data: { regionId, vehicleType: kind, version: (old?.version ?? 0) + 1, effectiveFrom: new Date(), ...data } });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'RIDE_TARIFF_VERSION_CREATED', entityKind: 'RideTariff', entityId: result.id, detailJson: { reason, vehicleType: kind, version: result.version } } });
      return result;
    });
  }
}
