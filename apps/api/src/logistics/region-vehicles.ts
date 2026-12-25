import { Prisma, UserRole, VehicleType } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { osrmEndpoints, sharedGraphApproved } from './osrm';

/** The order the apps offer vehicles in: the motorcycle first, because most Riders have one. */
export const vehicleOrder: VehicleType[] = ['MOTORCYCLE', 'TUKTUK', 'CAR', 'BICYCLE'];

/** Whether the road service can answer for a vehicle: with OSRM, a graph of its own or one it is approved to share. */
export function routableVehicle(): (vehicle: VehicleType) => boolean {
  if (process.env.ROUTES_PROVIDER !== 'osrm') return () => true;
  const roads = osrmEndpoints(), shared = sharedGraphApproved();
  return vehicle => !!roads[vehicle] && (roads[vehicle].graph === vehicle || shared.has(vehicle));
}

/**
 * The vehicles that have a Rider on the road in a region right now: active, online and with a fresh position, as every
 * search asks. A choice for the customer, not a promise: that Rider may be busy. Never says how many, who or where.
 */
export async function vehiclesOnline(db: PrismaService | Prisma.TransactionClient, regionId: string, now = Date.now()): Promise<VehicleType[]> {
  const [seen, policies] = await Promise.all([
    db.rider.groupBy({ by: ['vehicleType'], where: { regionId, status: 'ACTIVE', online: true, locationConsentAt: { not: null }, user: { isActive: true, role: UserRole.RIDER } }, _max: { locationAt: true } }),
    db.vehiclePolicy.findMany({ where: { regionId }, select: { vehicleType: true, locationMaxAgeSeconds: true } }),
  ]);
  return vehicleOrder.filter(v => {
    const at = seen.find(r => r.vehicleType === v)?._max.locationAt, age = policies.find(p => p.vehicleType === v)?.locationMaxAgeSeconds;
    return !!at && age !== undefined && at.valueOf() >= now - age * 1000;
  });
}
