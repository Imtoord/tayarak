/**
 * Service-region boundaries: GeoJSON Polygon / MultiPolygon validation and point-in-polygon, with no database and no
 * dependency. The real launch boundary is an owner decision (D3); nothing here contains one.
 *
 * Coordinates are GeoJSON order: [longitude, latitude].
 *
 * Edge behaviour (tested): a point exactly on an outer edge or vertex is INSIDE; a point strictly inside a hole is
 * OUTSIDE; a point on a hole's edge or vertex is INSIDE (it lies on the boundary of the area, not in the hole).
 */
export type Position = [number, number];
export type Ring = Position[];
export type Boundary = { type: 'Polygon'; coordinates: Ring[] } | { type: 'MultiPolygon'; coordinates: Ring[][] };
export type BoundingBox = { minLng: number; minLat: number; maxLng: number; maxLat: number };

export const MAX_VERTICES = 2000;
export const MAX_JSON_CHARS = 200_000;

export class BoundaryError extends Error {}

const fail = (message: string): never => { throw new BoundaryError(message); };
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

function position(value: unknown): Position {
  if (!Array.isArray(value) || value.length !== 2 || !isNumber(value[0]) || !isNumber(value[1])) return fail('Each position must be [longitude, latitude]');
  if (Math.abs(value[0]) > 180) fail('Longitude must be between -180 and 180');
  if (Math.abs(value[1]) > 90) fail('Latitude must be between -90 and 90');
  return [value[0], value[1]];
}

function ring(value: unknown): Ring {
  if (!Array.isArray(value)) return fail('A ring must be a list of positions');
  if (value.length < 4) fail('A ring needs at least 4 positions');
  if (value.length > MAX_VERTICES) fail(`A boundary may have at most ${MAX_VERTICES} positions`);
  const points = value.map(position), first = points[0], last = points[points.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) fail('A ring must be closed (first position equals last)');
  // The antimeridian is not supported: Egypt never needs it, and a jump this large means the ring wraps the globe.
  for (let i = 1; i < points.length; i++) if (Math.abs(points[i][0] - points[i - 1][0]) > 180) fail('A boundary must not cross the antimeridian');
  return points;
}

const cross = (a: Position, b: Position, c: Position) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const within = (a: number, b: number, v: number) => v >= Math.min(a, b) && v <= Math.max(a, b);
const onSegment = (a: Position, b: Position, p: Position) => cross(a, b, p) === 0 && within(a[0], b[0], p[0]) && within(a[1], b[1], p[1]);
const same = (a: Position, b: Position) => a[0] === b[0] && a[1] === b[1];

/** True when the closed segments ab and cd share any point (touching and overlapping count). */
export function segmentsIntersect(a: Position, b: Position, c: Position, d: Position): boolean {
  const d1 = Math.sign(cross(a, b, c)), d2 = Math.sign(cross(a, b, d)), d3 = Math.sign(cross(c, d, a)), d4 = Math.sign(cross(c, d, b));
  if (d1 !== d2 && d3 !== d4) return true;
  return onSegment(a, b, c) || onSegment(a, b, d) || onSegment(c, d, a) || onSegment(c, d, b);
}

type Edge = { a: Position; b: Position; ring: number; index: number; length: number };

/** A ring may meet itself only where consecutive edges share their common vertex; the rings of a polygon and the polygons of a
 * MultiPolygon may not touch each other at all. O(n²) over at most MAX_VERTICES positions. */
function assertSimple(polygons: Ring[][]) {
  const edges: Edge[] = []; let id = 0;
  for (const rings of polygons) for (const points of rings) {
    for (let i = 0; i < points.length - 1; i++) edges.push({ a: points[i], b: points[i + 1], ring: id, index: i, length: points.length - 1 });
    id++;
  }
  for (const e of edges) if (same(e.a, e.b)) fail('A ring has a repeated position');
  for (let i = 0; i < edges.length; i++) for (let j = i + 1; j < edges.length; j++) {
    const p = edges[i], q = edges[j];
    if (p.ring === q.ring) {
      const neighbours = q.index === p.index + 1 || (p.index === 0 && q.index === p.length - 1);
      if (neighbours) {
        // They share exactly one vertex; folding back over each other (collinear overlap) is still self-intersection.
        const shared = same(p.b, q.a) ? p.b : p.a, pFar = same(shared, p.a) ? p.b : p.a, qFar = same(shared, q.a) ? q.b : q.a;
        if (onSegment(shared, pFar, qFar) || onSegment(shared, qFar, pFar)) fail('A boundary must not intersect itself');
        continue;
      }
    }
    if (segmentsIntersect(p.a, p.b, q.a, q.b)) fail(p.ring === q.ring ? 'A boundary must not intersect itself' : 'Rings and polygons of a boundary must not touch or cross');
  }
}

/** 1 inside, 0 on the edge, -1 outside a single ring (ray casting). */
function locate(points: Ring, lng: number, lat: number): 1 | 0 | -1 {
  let inside = false;
  const p: Position = [lng, lat];
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i], b = points[j];
    if (onSegment(a, b, p)) return 0;
    if ((a[1] > lat) !== (b[1] > lat) && lng < (b[0] - a[0]) * (lat - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside ? 1 : -1;
}

function polygonsOf(boundary: Boundary): Ring[][] { return boundary.type === 'Polygon' ? [boundary.coordinates] : boundary.coordinates; }

export function boundingBox(boundary: Boundary): BoundingBox {
  let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;
  for (const rings of polygonsOf(boundary)) for (const [lng, lat] of rings[0]) { minLng = Math.min(minLng, lng); maxLng = Math.max(maxLng, lng); minLat = Math.min(minLat, lat); maxLat = Math.max(maxLat, lat); }
  return { minLng, minLat, maxLng, maxLat };
}

export function inBox(box: BoundingBox, lng: number, lat: number): boolean { return lng >= box.minLng && lng <= box.maxLng && lat >= box.minLat && lat <= box.maxLat; }

/** Validates untrusted input (a Polygon, a MultiPolygon or a Feature holding one) and returns the clean geometry and its box. Throws BoundaryError. */
export function validateBoundary(input: unknown): { boundary: Boundary; box: BoundingBox } {
  let value = input;
  if (value && typeof value === 'object' && !Array.isArray(value) && (value as { type?: unknown }).type === 'Feature') value = (value as { geometry?: unknown }).geometry;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail('A boundary must be a GeoJSON Polygon or MultiPolygon');
  const geometry = value as { type?: unknown; coordinates?: unknown };
  let size: number;
  try { size = JSON.stringify(geometry).length; } catch { return fail('A boundary must be plain JSON'); }
  if (size > MAX_JSON_CHARS) fail('The boundary is too large');
  let polygons: Ring[][];
  if (geometry.type === 'Polygon') {
    if (!Array.isArray(geometry.coordinates) || !geometry.coordinates.length) return fail('A polygon needs an outer ring');
    polygons = [geometry.coordinates.map(ring)];
  } else if (geometry.type === 'MultiPolygon') {
    if (!Array.isArray(geometry.coordinates) || !geometry.coordinates.length) return fail('A multipolygon needs at least one polygon');
    polygons = geometry.coordinates.map(polygon => { if (!Array.isArray(polygon) || !polygon.length) return fail('A polygon needs an outer ring'); return polygon.map(ring); });
  } else return fail('A boundary must be a GeoJSON Polygon or MultiPolygon');
  if (polygons.reduce((sum, rings) => sum + rings.reduce((n, r) => n + r.length, 0), 0) > MAX_VERTICES) fail(`A boundary may have at most ${MAX_VERTICES} positions`);
  assertSimple(polygons);
  for (const rings of polygons) for (const hole of rings.slice(1)) if (locate(rings[0], hole[0][0], hole[0][1]) < 0) fail('A hole must lie inside its outer ring');
  const clean: Boundary = geometry.type === 'Polygon' ? { type: 'Polygon', coordinates: polygons[0] } : { type: 'MultiPolygon', coordinates: polygons };
  return { boundary: clean, box: boundingBox(clean) };
}

/** Whether the point is inside the boundary, edges included. Holes are outside. The boundary must already be validated. */
export function pointInBoundary(boundary: Boundary, lng: number, lat: number): boolean {
  if (!isNumber(lng) || !isNumber(lat)) return false;
  for (const rings of polygonsOf(boundary)) {
    if (locate(rings[0], lng, lat) < 0) continue;
    if (rings.slice(1).every(hole => locate(hole, lng, lat) <= 0)) return true;
  }
  return false;
}
