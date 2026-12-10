import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { VehicleType } from '@prisma/client';

export interface Point { lat: number; lng: number }
export interface RoadMatrix { meters: number[][]; seconds: number[][]; provider: string; profile: string; isMock: boolean; obtainedAt: number }
export interface RoadProvider { matrix(points: Point[], vehicle: VehicleType): Promise<RoadMatrix> }
export const ROAD_PROVIDER = Symbol('ROAD_PROVIDER');

@Injectable()
export class GraphHopperProvider implements RoadProvider {
  async matrix(points: Point[], vehicle: VehicleType): Promise<RoadMatrix> {
    try {
      const profiles = JSON.parse(process.env.GRAPHHOPPER_VERIFIED_PROFILES ?? '{}') as Record<string, string>;
      const profile = profiles[vehicle];
      const key = process.env.GRAPHHOPPER_API_KEY;
      if (process.env.ROUTES_PROVIDER !== 'graphhopper' || !key || !profile || !/^[a-zA-Z0-9_-]{1,100}$/.test(profile)) throw new Error();
      const block = Number(process.env.GRAPHHOPPER_MATRIX_BLOCK?.trim() || 25);
      if (!Number.isInteger(block) || block < 1 || block > 100) throw new Error();
      const meters = points.map(() => Array<number>(points.length));
      const seconds = points.map(() => Array<number>(points.length));
      const started = Date.now();
      for (let from = 0; from < points.length; from += block) for (let to = 0; to < points.length; to += block) {
        const remaining = 15000 - (Date.now() - started);
        if (remaining <= 0) throw new Error();
        const response = await fetch(`https://graphhopper.com/api/1/matrix?key=${encodeURIComponent(key)}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(Math.min(5000, remaining)),
          body: JSON.stringify({ profile, from_points: points.slice(from, from + block).map(p => [p.lng, p.lat]), to_points: points.slice(to, to + block).map(p => [p.lng, p.lat]), out_arrays: ['distances', 'times'], fail_fast: true }),
        });
        if (!response.ok) throw new Error();
        const data = await response.json() as { distances: number[][]; times: number[][] };
        for (let i = 0; i < Math.min(block, points.length - from); i++) for (let j = 0; j < Math.min(block, points.length - to); j++) {
          meters[from + i][to + j] = data.distances?.[i]?.[j]; seconds[from + i][to + j] = data.times?.[i]?.[j];
        }
      }
      return { meters, seconds, provider: 'graphhopper-matrix', profile, isMock: false, obtainedAt: Date.now() };
    } catch { throw new ServiceUnavailableException('Reliable road routing is unavailable for this vehicle'); }
  }
}

@Injectable()
export class RoadRouting {
  constructor(@Inject(ROAD_PROVIDER) private readonly provider: RoadProvider) {}
  async matrix(points: Point[], vehicle: VehicleType): Promise<RoadMatrix> {
    if (points.some(p => !Number.isFinite(p.lat) || Math.abs(p.lat) > 90 || !Number.isFinite(p.lng) || Math.abs(p.lng) > 180)) throw new ServiceUnavailableException('Invalid route coordinates');
    let result: RoadMatrix;
    try { result = await this.provider.matrix(points, vehicle); } catch { throw new ServiceUnavailableException('Reliable road routing unavailable'); }
    const test = process.env.NODE_ENV === 'test' && new URL(process.env.DATABASE_URL ?? 'file:///').pathname.endsWith('_test');
    if (typeof result.provider !== 'string' || !result.provider || typeof result.profile !== 'string' || !result.profile || typeof result.isMock !== 'boolean' || !Number.isSafeInteger(result.obtainedAt) || result.obtainedAt > Date.now() + 1000 || Date.now() - result.obtainedAt > 15000 || (result.isMock && !test)) throw new ServiceUnavailableException('Unreliable route metadata');
    for (const data of [result.meters, result.seconds]) {
      if (!Array.isArray(data) || data.length !== points.length || data.some(row => !Array.isArray(row) || row.length !== points.length)) throw new ServiceUnavailableException('Incomplete road matrix');
      for (let i = 0; i < points.length; i++) for (let j = 0; j < points.length; j++) {
        const n = data[i][j];
        if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > 2147483647 || (i === j && n !== 0) || (i !== j && (points[i].lat !== points[j].lat || points[i].lng !== points[j].lng) && n === 0)) throw new ServiceUnavailableException('Missing or unreliable road leg');
        data[i][j] = Math.ceil(n);
      }
    }
    return result;
  }
}

export interface Stop extends Point {
  key: string; orderId: string; kind: 'PICKUP' | 'DROPOFF'; vendorOrderId?: string;
  weightGrams: number; volumeCm3: number; readyAt: number; deadline: number;
}
export interface Limits { maxWeightGrams: number; maxVolumeCm3: number; maxReadyWaitSeconds: number }
export interface Plan { stops: Stop[]; meters: number; seconds: number; arrivals: Record<string, number>; road: Omit<RoadMatrix, 'meters' | 'seconds'> }

// Deterministic feasible multi-start greedy search over all possible first
// pickups for quotes. It is a heuristic, not a claim of global TSP optimality.
export async function roadPlan(routing: RoadRouting, stops: Stop[], vehicle: VehicleType, limits: Limits, now: number, start?: Point, initialWeight = 0, initialVolume = 0): Promise<Plan> {
  if (!stops.length) throw new ServiceUnavailableException('No outstanding route stops');
  const points = start ? [start, ...stops] : stops;
  const matrix = await routing.matrix(points, vehicle);
  const starts = start ? [-1] : stops.map((s, i) => s.kind === 'PICKUP' ? i : -1).filter(i => i >= 0);
  let best: Plan | undefined;
  for (const first of starts) {
    const remaining = new Set(stops.map((_, i) => i)); const chosen: Stop[] = []; const arrivals: Record<string, number> = {};
    let last = start ? 0 : first, elapsed = 0, distance = 0, weight = initialWeight, volume = initialVolume;
    let failed = weight > limits.maxWeightGrams || volume > limits.maxVolumeCm3;
    while (remaining.size && !failed) {
      const eligible = [...remaining].filter(i => stops[i].kind === 'PICKUP' || ![...remaining].some(j => stops[j].orderId === stops[i].orderId && stops[j].kind === 'PICKUP'));
      if (!eligible.length) { failed = true; break; }
      const candidates = chosen.length === 0 && !start ? [first] : eligible;
      const next = candidates.filter(i => eligible.includes(i)).map(i => {
        const target = start ? i + 1 : i;
        const travel = chosen.length === 0 && !start ? 0 : matrix.seconds[last][target];
        const wait = Math.max(0, Math.ceil((stops[i].readyAt - now) / 1000) - elapsed - travel);
        return { i, target, travel, wait, score: travel + wait };
      }).sort((a, b) => a.score - b.score || stops[a.i].key.localeCompare(stops[b.i].key));
      const candidate = next.find(c => {
        const w = weight + (stops[c.i].kind === 'PICKUP' ? 1 : -1) * stops[c.i].weightGrams;
        const v = volume + (stops[c.i].kind === 'PICKUP' ? 1 : -1) * stops[c.i].volumeCm3;
        return c.wait <= limits.maxReadyWaitSeconds && w >= 0 && v >= 0 && w <= limits.maxWeightGrams && v <= limits.maxVolumeCm3 && now + (elapsed + c.score) * 1000 <= stops[c.i].deadline;
      });
      if (!candidate) { failed = true; break; }
      const stop = stops[candidate.i];
      distance += chosen.length === 0 && !start ? 0 : matrix.meters[last][candidate.target];
      elapsed += candidate.score; last = candidate.target;
      if (!Number.isSafeInteger(distance) || distance > 2147483647 || !Number.isSafeInteger(elapsed) || elapsed > 2147483647) { failed = true; break; }
      weight += (stop.kind === 'PICKUP' ? 1 : -1) * stop.weightGrams; volume += (stop.kind === 'PICKUP' ? 1 : -1) * stop.volumeCm3;
      arrivals[stop.key] = now + elapsed * 1000; chosen.push(stop); remaining.delete(candidate.i);
    }
    if (!failed && (!best || elapsed < best.seconds || (elapsed === best.seconds && distance < best.meters))) best = { stops: chosen, meters: distance, seconds: elapsed, arrivals, road: { provider: matrix.provider, profile: matrix.profile, isMock: matrix.isMock, obtainedAt: matrix.obtainedAt } };
  }
  if (!best) throw new ServiceUnavailableException('No safe route meets precedence, capacity, readiness and deadlines');
  return best;
}

/**
 * Times an assigned route again from the Rider's current position, keeping its stop order (the Rider is already
 * following it). Without this a plan expires after the policy's routeMaxAgeSeconds and the road line and arrival
 * times disappear from the Rider's and the customer's maps on any longer trip.
 */
export async function retimedPlan(routing: RoadRouting, plan: Plan, vehicle: VehicleType, start: Point, now = Date.now()): Promise<Plan> {
  if (!plan.stops.length) throw new ServiceUnavailableException('No outstanding route stops');
  const matrix = await routing.matrix([start, ...plan.stops], vehicle);
  let elapsed = 0, meters = 0; const arrivals: Record<string, number> = {};
  plan.stops.forEach((stop, i) => {
    elapsed += matrix.seconds[i][i + 1]; meters += matrix.meters[i][i + 1];
    arrivals[stop.key] = now + elapsed * 1000;
  });
  return { stops: plan.stops, meters, seconds: elapsed, arrivals, road: { provider: matrix.provider, profile: matrix.profile, isMock: matrix.isMock, obtainedAt: matrix.obtainedAt } };
}
