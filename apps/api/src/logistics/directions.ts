import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { VehicleType } from '@prisma/client';
import { Point } from './routing';

export type LngLat = [number, number];
export interface RoadGeometry {
  coordinates: LngLat[];
  snappedWaypoints: LngLat[];
  meters: number;
  seconds: number;
  provider: string;
  profile: string;
  obtainedAt: number;
  isMock: boolean;
}
export interface DirectionsProvider { directions(points: Point[], vehicle: VehicleType): Promise<RoadGeometry> }
export const DIRECTIONS_PROVIDER = Symbol('DIRECTIONS_PROVIDER');
const unavailable = () => new ServiceUnavailableException('Ordered road geometry unavailable; no estimated-road fallback');
const pair = (value: unknown): value is LngLat => Array.isArray(value) && value.length === 2 && value.every(Number.isFinite) && Math.abs(value[0]) <= 180 && Math.abs(value[1]) <= 90;

// Geographic distance is ONLY a sanity check on provider snapping/continuity.
// Billing/ETA use provider road distance/duration, never this value.
function separation(a: LngLat, b: LngLat): number {
  const rad = Math.PI / 180;
  const dLat = (a[1] - b[1]) * rad, dLng = (a[0] - b[0]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLng / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.sqrt(Math.min(1, h)));
}

export function validateGeometry(result: RoadGeometry, points: Point[]): void {
  if (!result || !Array.isArray(result.coordinates) || result.coordinates.length < 2 || result.coordinates.length > 100000 || !result.coordinates.every(pair) || !Array.isArray(result.snappedWaypoints) || result.snappedWaypoints.length !== points.length || !result.snappedWaypoints.every(pair)) throw unavailable();
  if (![result.meters, result.seconds].every(n => Number.isSafeInteger(n) && n >= 0 && n <= 2147483647) || (points.some(p => p.lat !== points[0].lat || p.lng !== points[0].lng) && (!result.meters || !result.seconds))) throw unavailable();
  if (!result.provider || !result.profile || typeof result.isMock !== 'boolean' || !Number.isSafeInteger(result.obtainedAt) || result.obtainedAt > Date.now() + 1000 || Date.now() - result.obtainedAt > 15000) throw unavailable();
  if (separation(result.coordinates[0], result.snappedWaypoints[0]) > 2 || separation(result.coordinates.at(-1)!, result.snappedWaypoints.at(-1)!) > 2) throw unavailable();
  let cursor = 0;
  for (let i = 0; i < points.length; i++) {
    if (separation(result.snappedWaypoints[i], [points[i].lng, points[i].lat]) > 100) throw unavailable();
    while (cursor < result.coordinates.length && separation(result.coordinates[cursor], result.snappedWaypoints[i]) > 2) cursor++;
    if (cursor === result.coordinates.length) throw unavailable();
  }
}

@Injectable()
export class GraphHopperDirections implements DirectionsProvider {
  async directions(points: Point[], vehicle: VehicleType): Promise<RoadGeometry> {
    try {
      const profile = (JSON.parse(process.env.GRAPHHOPPER_VERIFIED_PROFILES ?? '{}') as Record<string, string>)[vehicle];
      const secret = process.env.GRAPHHOPPER_API_KEY;
      if (process.env.ROUTE_GEOMETRY_ENABLED !== 'true' || process.env.ROUTES_PROVIDER !== 'graphhopper' || !secret || !profile || !/^[a-zA-Z0-9_-]{1,100}$/.test(profile)) throw unavailable();
      const block = Number(process.env.GRAPHHOPPER_ROUTE_BLOCK?.trim() || 25);
      if (!Number.isInteger(block) || block < 2 || block > 100 || points.length < 2 || points.some(p => !pair([p.lng, p.lat]))) throw unavailable();
      const started = Date.now();
      const combined: RoadGeometry = { coordinates: [], snappedWaypoints: [], meters: 0, seconds: 0, provider: 'graphhopper-routing', profile, obtainedAt: started, isMock: false };
      // Ordered blocks overlap by one stop; no vendor is silently dropped.
      // A provider/time/vertex budget failure rejects the entire result.
      for (let from = 0; from < points.length - 1; from += block - 1) {
        const slice = points.slice(from, from + block);
        const remaining = 15000 - (Date.now() - started);
        if (remaining <= 0) throw unavailable();
        const response = await fetch(`https://graphhopper.com/api/1/route?key=${encodeURIComponent(secret)}`, {
          method: 'POST', signal: AbortSignal.timeout(Math.min(5000, remaining)), headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ profile, points: slice.map(p => [p.lng, p.lat]), points_encoded: false, calc_points: true, instructions: false, elevation: false, way_point_max_distance: 0 }),
        });
        if (!response.ok) throw unavailable();
        const data = await response.json() as { paths?: { distance: number; time: number; points_encoded?: boolean; points: { type: string; coordinates: LngLat[] }; snapped_waypoints: { type: string; coordinates: LngLat[] } }[] };
        const path = data.paths?.[0];
        if (!path || path.points_encoded === true || path.points?.type !== 'LineString' || path.snapped_waypoints?.type !== 'LineString' || !Number.isFinite(path.distance) || !Number.isFinite(path.time) || path.distance < 0 || path.time < 0) throw unavailable();
        const part: RoadGeometry = { coordinates: path.points.coordinates, snappedWaypoints: path.snapped_waypoints.coordinates, meters: Math.ceil(path.distance), seconds: Math.ceil(path.time / 1000), provider: combined.provider, profile, obtainedAt: Date.now(), isMock: false };
        validateGeometry(part, slice);
        if (combined.coordinates.length && separation(combined.coordinates.at(-1)!, part.coordinates[0]) > 2) throw unavailable();
        combined.coordinates.push(...part.coordinates.slice(from ? 1 : 0));
        combined.snappedWaypoints.push(...part.snappedWaypoints.slice(from ? 1 : 0));
        combined.meters += part.meters; combined.seconds += part.seconds;
        if (combined.coordinates.length > 100000 || Date.now() - started > 15000) throw unavailable();
      }
      combined.obtainedAt = started; // conservatively date the oldest block
      validateGeometry(combined, points);
      return combined;
    } catch { throw unavailable(); } // Never log provider URL/key/coordinates.
  }
}

@Injectable()
export class DirectionsRouting {
  constructor(@Inject(DIRECTIONS_PROVIDER) private readonly provider: DirectionsProvider) {}
  async directions(points: Point[], vehicle: VehicleType, expectedProfile: string, expectedMock: boolean): Promise<RoadGeometry> {
    if (points.length < 2 || points.some(p => !pair([p.lng, p.lat]))) throw unavailable();
    let result: RoadGeometry;
    try { result = await this.provider.directions(points, vehicle); } catch { throw unavailable(); }
    validateGeometry(result, points);
    const isolatedTest = process.env.NODE_ENV === 'test' && new URL(process.env.DATABASE_URL ?? 'file:///').pathname.endsWith('_test');
    if (result.profile !== expectedProfile || result.isMock !== expectedMock || (result.isMock && !isolatedTest)) throw unavailable();
    return result;
  }
}
