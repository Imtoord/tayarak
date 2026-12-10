import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { VehicleType } from '@prisma/client';
import { DirectionsProvider, GraphHopperDirections, LngLat, RoadGeometry, validateGeometry } from './directions';
import { GraphHopperProvider, Point, RoadMatrix, RoadProvider } from './routing';

/**
 * Self-hosted OSRM (roadmap F4a; owner decision D2 recommends it: no per-request cost, no key, no coordinates leaving
 * our servers). One OSRM server per road profile, built from the Egypt OpenStreetMap extract by deploy/routing.
 *
 * - ROUTES_PROVIDER=osrm selects it.
 * - OSRM_ENDPOINTS maps each vehicle to its server, as JSON. A plain URL means a graph built for that vehicle's own
 *   profile: {"CAR":"http://osrm-car:5000","BICYCLE":"http://osrm-bicycle:5000"}. A vehicle that uses another
 *   vehicle's graph says so: {"MOTORCYCLE":{"url":"http://osrm-car:5000","graph":"CAR"}}. Two vehicles cannot both
 *   claim their own graph on one server. A vehicle that is not listed has no road prices: it is refused, never guessed.
 * - OSRM_SHARED_GRAPH_APPROVED lists, comma-separated, the vehicles allowed to use another vehicle's graph (LOG-01).
 *   Empty by default: a motorcycle or tuk-tuk on the car graph is refused until there is profile evidence and an
 *   owner approval, and an approved one is labelled with the graph it really used (`osrm-car-graph-for-motorcycle`).
 * - OSRM_MATRIX_BLOCK (2–100, default 50) keeps each table request under the server's --max-table-size.
 *
 * Distances and durations are the server's road values; nothing here estimates a road.
 */
type Env = Record<string, string | undefined>;
const vehicles: VehicleType[] = ['BICYCLE', 'MOTORCYCLE', 'TUKTUK', 'CAR'];
export interface OsrmEndpoint { url: string; graph: VehicleType }

export function osrmEndpoints(env: Env = process.env): Partial<Record<VehicleType, OsrmEndpoint>> {
  const raw = env.OSRM_ENDPOINTS?.trim();
  if (!raw) return {};
  const parsed = JSON.parse(raw) as Record<string, unknown>;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
  const result: Partial<Record<VehicleType, OsrmEndpoint>> = {};
  for (const [vehicle, value] of Object.entries(parsed)) {
    if (!vehicles.includes(vehicle as VehicleType)) throw new Error();
    const entry = typeof value === 'string' ? { url: value, graph: vehicle } : value as { url?: unknown; graph?: unknown } | null;
    if (!entry || typeof entry !== 'object' || typeof entry.url !== 'string' || !vehicles.includes(entry.graph as VehicleType) || Object.keys(entry).some(k => !['url', 'graph'].includes(k))) throw new Error();
    const url = new URL(entry.url);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error();
    result[vehicle as VehicleType] = { url: url.href.replace(/\/$/, ''), graph: entry.graph as VehicleType };
  }
  return result;
}

/** Vehicles the owner approved to route on another vehicle's graph. */
export function sharedGraphApproved(env: Env = process.env): Set<VehicleType> {
  const names = (env.OSRM_SHARED_GRAPH_APPROVED ?? '').split(',').map(v => v.trim()).filter(Boolean);
  if (names.some(v => !vehicles.includes(v as VehicleType))) throw new Error();
  return new Set(names as VehicleType[]);
}

/** Startup check (config.ts). Names the setting, never its value. */
export function osrmProblems(env: Env = process.env): string[] {
  if (env.ROUTES_PROVIDER?.trim() !== 'osrm') return [];
  let endpoints: Partial<Record<VehicleType, OsrmEndpoint>>;
  try {
    endpoints = osrmEndpoints(env);
    if (!Object.keys(endpoints).length) return ['ROUTES_PROVIDER=osrm needs OSRM_ENDPOINTS for at least one vehicle'];
  } catch { return ['OSRM_ENDPOINTS must be JSON mapping BICYCLE, MOTORCYCLE, TUKTUK or CAR to an http(s) URL without credentials, query or fragment, or to {"url":…,"graph":<vehicle>}']; }
  const problems: string[] = [];
  const graphs = new Map<string, Set<VehicleType>>();
  for (const entry of Object.values(endpoints)) graphs.set(entry!.url, (graphs.get(entry!.url) ?? new Set()).add(entry!.graph));
  if ([...graphs.values()].some(set => set.size > 1)) problems.push('OSRM_ENDPOINTS gives one server two different graphs; name the shared graph with {"url":…,"graph":<vehicle>}');
  try { sharedGraphApproved(env); } catch { problems.push('OSRM_SHARED_GRAPH_APPROVED must list only BICYCLE, MOTORCYCLE, TUKTUK or CAR, comma-separated'); }
  const block = Number(env.OSRM_MATRIX_BLOCK?.trim() || 50);
  if (!(Number.isInteger(block) && block >= 2 && block <= 100)) problems.push('OSRM_MATRIX_BLOCK must be a whole number from 2 to 100');
  return problems;
}

const coordinates = (points: Point[]) => points.map(p => `${p.lng.toFixed(7)},${p.lat.toFixed(7)}`).join(';');
/** The server for [vehicle] and the label of the graph it really uses. A shared graph needs owner approval (LOG-01). */
function endpoint(vehicle: VehicleType): { base: string; profile: string } {
  if (process.env.ROUTES_PROVIDER !== 'osrm') throw new Error();
  const entry = osrmEndpoints()[vehicle];
  if (!entry) throw new Error();
  if (entry.graph === vehicle) return { base: entry.url, profile: `osrm-${vehicle.toLowerCase()}` };
  if (!sharedGraphApproved().has(vehicle)) throw new Error();
  return { base: entry.url, profile: `osrm-${entry.graph.toLowerCase()}-graph-for-${vehicle.toLowerCase()}` };
}
async function get(url: string, timeout: number): Promise<Record<string, unknown>> {
  const response = await fetch(url, { signal: AbortSignal.timeout(timeout), redirect: 'error' });
  if (!response.ok) throw new Error();
  const data = await response.json() as Record<string, unknown>;
  if (data.code !== 'Ok') throw new Error();
  return data;
}

@Injectable()
export class OsrmProvider implements RoadProvider {
  async matrix(points: Point[], vehicle: VehicleType): Promise<RoadMatrix> {
    try {
      const { base, profile } = endpoint(vehicle), block = Number(process.env.OSRM_MATRIX_BLOCK?.trim() || 50);
      if (!Number.isInteger(block) || block < 2 || block > 100) throw new Error();
      const meters = points.map(() => Array<number>(points.length)), seconds = points.map(() => Array<number>(points.length));
      const started = Date.now();
      // Each request sends at most `block` points: a block of sources and a block of destinations, together.
      const half = Math.max(1, Math.floor(block / 2));
      for (let from = 0; from < points.length; from += half) for (let to = 0; to < points.length; to += half) {
        const remaining = 15000 - (Date.now() - started);
        if (remaining <= 0) throw new Error();
        const sources = points.slice(from, from + half), targets = points.slice(to, to + half);
        const all = [...sources, ...targets];
        const query = `sources=${sources.map((_, i) => i).join(';')}&destinations=${targets.map((_, i) => sources.length + i).join(';')}&annotations=distance,duration`;
        const data = await get(`${base}/table/v1/driving/${coordinates(all)}?${query}`, Math.min(5000, remaining));
        const distances = data.distances as (number | null)[][] | undefined, durations = data.durations as (number | null)[][] | undefined;
        for (let i = 0; i < sources.length; i++) for (let j = 0; j < targets.length; j++) {
          // A null means OSRM found no road: left undefined, so RoadRouting refuses the whole matrix.
          meters[from + i][to + j] = distances?.[i]?.[j] ?? Number.NaN;
          seconds[from + i][to + j] = durations?.[i]?.[j] ?? Number.NaN;
        }
      }
      return { meters, seconds, provider: 'osrm-table', profile, isMock: false, obtainedAt: Date.now() };
    } catch { throw new ServiceUnavailableException('Reliable road routing is unavailable for this vehicle'); }
  }
}

@Injectable()
export class OsrmDirections implements DirectionsProvider {
  async directions(points: Point[], vehicle: VehicleType): Promise<RoadGeometry> {
    const unavailable = () => new ServiceUnavailableException('Ordered road geometry unavailable; no estimated-road fallback');
    try {
      if (process.env.ROUTE_GEOMETRY_ENABLED !== 'true' || points.length < 2 || points.length > 100) throw new Error();
      const started = Date.now(), { base, profile } = endpoint(vehicle);
      const data = await get(`${base}/route/v1/driving/${coordinates(points)}?overview=full&geometries=geojson&steps=false&continue_straight=default`, 10000);
      const route = (data.routes as { distance: number; duration: number; geometry: { type: string; coordinates: LngLat[] } }[] | undefined)?.[0];
      const waypoints = data.waypoints as { location: LngLat }[] | undefined;
      if (!route || route.geometry?.type !== 'LineString' || !Array.isArray(waypoints) || !Number.isFinite(route.distance) || !Number.isFinite(route.duration)) throw new Error();
      const result: RoadGeometry = { coordinates: route.geometry.coordinates, snappedWaypoints: waypoints.map(w => w.location), meters: Math.ceil(route.distance), seconds: Math.ceil(route.duration),
        provider: 'osrm-route', profile, obtainedAt: started, isMock: false };
      validateGeometry(result, points);
      return result;
    } catch { throw unavailable(); } // Never log the server address or coordinates.
  }
}

/** The road provider ROUTES_PROVIDER names, chosen per request so a restart is not needed to switch it off. */
@Injectable()
export class SelectedRoadProvider implements RoadProvider {
  constructor(private readonly osrm: OsrmProvider, private readonly graphhopper: GraphHopperProvider) {}
  matrix(points: Point[], vehicle: VehicleType) { return process.env.ROUTES_PROVIDER === 'osrm' ? this.osrm.matrix(points, vehicle) : this.graphhopper.matrix(points, vehicle); }
}
@Injectable()
export class SelectedDirections implements DirectionsProvider {
  constructor(private readonly osrm: OsrmDirections, private readonly graphhopper: GraphHopperDirections) {}
  directions(points: Point[], vehicle: VehicleType) { return process.env.ROUTES_PROVIDER === 'osrm' ? this.osrm.directions(points, vehicle) : this.graphhopper.directions(points, vehicle); }
}
