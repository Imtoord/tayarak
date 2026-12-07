import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Boundary, pointInBoundary } from '../domain/region-geometry';

type Db = Pick<Prisma.TransactionClient, 'region'>;
const boxAround = (lng: number, lat: number) => ({ boundaryMinLng: { lte: lng }, boundaryMaxLng: { gte: lng }, boundaryMinLat: { lte: lat }, boundaryMaxLat: { gte: lat } });

/** Whether a point is inside the delivery area of one region. A region without a boundary accepts every point, as before. */
export async function insideRegion(db: Db, regionId: string, lat: number, lng: number): Promise<boolean> {
  const hit = await db.region.findFirst({ where: { id: regionId, OR: [{ boundary: { equals: Prisma.DbNull } }, boxAround(lng, lat)] }, select: { boundary: true } });
  if (!hit) return false;
  return hit.boundary === null || pointInBoundary(hit.boundary as unknown as Boundary, lng, lat);
}

/** A saved address is not tied to a region yet, so it must be inside some active region. While any active region has no boundary
 * (or none is active) nothing is refused. */
export async function insideAnyActiveRegion(db: Db, lat: number, lng: number): Promise<boolean> {
  if (await db.region.count({ where: { isActive: true, boundary: { equals: Prisma.DbNull } } }) || !(await db.region.count({ where: { isActive: true } }))) return true;
  const candidates = await db.region.findMany({ where: { isActive: true, ...boxAround(lng, lat) }, select: { boundary: true }, take: 100 });
  return candidates.some(row => row.boundary !== null && pointInBoundary(row.boundary as unknown as Boundary, lng, lat));
}

export const outsideArea = () => new ConflictException('This address is outside the delivery area');
export async function assertInsideRegion(db: Db, regionId: string, lat: number, lng: number): Promise<void> { if (!await insideRegion(db, regionId, lat, lng)) throw outsideArea(); }
export async function assertInsideAnyRegion(db: Db, lat: number, lng: number): Promise<void> { if (!await insideAnyActiveRegion(db, lat, lng)) throw outsideArea(); }
