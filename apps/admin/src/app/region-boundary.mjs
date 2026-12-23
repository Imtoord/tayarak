import { ApiError } from './web-session.mjs';
import { fill } from '../l10n/text.mjs';

/** Mirrors apps/api/src/domain/region-geometry.ts: the server decides, this only saves a round trip and explains in Arabic. */
export const MAX_VERTICES = 2000;
export const MAX_JSON_CHARS = 200_000;
const refuse = message => { throw new ApiError(400, message); };
const num = value => typeof value === 'number' && Number.isFinite(value);

const position = value => {
  if (!Array.isArray(value) || value.length !== 2 || !num(value[0]) || !num(value[1])) refuse('كل نقطة في الملف لازم تبقى رقمين: الطول وبعده العرض.');
  if (Math.abs(value[0]) > 180) refuse('في نقطة في الملف رقمها الأول بره الخريطة (بين -180 و180).');
  if (Math.abs(value[1]) > 90) refuse('في نقطة في الملف رقمها التاني بره الخريطة (بين -90 و90).');
  return value;
};
const ring = value => {
  if (!Array.isArray(value)) refuse('الحلقة لازم تكون قايمة نقط.');
  if (value.length < 4) refuse('الحلقة محتاجة 4 نقط على الأقل.');
  if (value.length > MAX_VERTICES) refuse(fill('الحدود فيها نقط كتير. الحد الأقصى {max} نقطة.', { max: MAX_VERTICES }));
  const points = value.map(position), first = points[0], last = points[points.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) refuse('الحلقة لازم تتقفل: آخر نقطة تساوي أول نقطة.');
  for (let i = 1; i < points.length; i++) if (Math.abs(points[i][0] - points[i - 1][0]) > 180) refuse('الحدود ما ينفعش تعدّي خط تغيير التاريخ.');
  return points;
};
const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const within = (a, b, v) => v >= Math.min(a, b) && v <= Math.max(a, b);
const onSegment = (a, b, p) => cross(a, b, p) === 0 && within(a[0], b[0], p[0]) && within(a[1], b[1], p[1]);
const same = (a, b) => a[0] === b[0] && a[1] === b[1];
export function segmentsIntersect(a, b, c, d) {
  const d1 = Math.sign(cross(a, b, c)), d2 = Math.sign(cross(a, b, d)), d3 = Math.sign(cross(c, d, a)), d4 = Math.sign(cross(c, d, b));
  if (d1 !== d2 && d3 !== d4) return true;
  return onSegment(a, b, c) || onSegment(a, b, d) || onSegment(c, d, a) || onSegment(c, d, b);
}
function assertSimple(polygons) {
  const edges = []; let id = 0;
  for (const rings of polygons) for (const points of rings) { for (let i = 0; i < points.length - 1; i++) edges.push({ a: points[i], b: points[i + 1], ring: id, index: i, length: points.length - 1 }); id++; }
  for (const e of edges) if (same(e.a, e.b)) refuse('في نقطة متكررة ورا بعض.');
  for (let i = 0; i < edges.length; i++) for (let j = i + 1; j < edges.length; j++) {
    const p = edges[i], q = edges[j];
    if (p.ring === q.ring && (q.index === p.index + 1 || (p.index === 0 && q.index === p.length - 1))) {
      const shared = same(p.b, q.a) ? p.b : p.a, pFar = same(shared, p.a) ? p.b : p.a, qFar = same(shared, q.a) ? q.b : q.a;
      if (onSegment(shared, pFar, qFar) || onSegment(shared, qFar, pFar)) refuse('الحدود بتقطع نفسها.');
      continue;
    }
    if (segmentsIntersect(p.a, p.b, q.a, q.b)) refuse(p.ring === q.ring ? 'الحدود بتقطع نفسها.' : 'الحلقات والمضلعات ما ينفعش تلمس بعض أو تتقاطع.');
  }
}
/** 1 inside, 0 on the edge, -1 outside. */
function locate(points, lng, lat) {
  let inside = false; const p = [lng, lat];
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i], b = points[j];
    if (onSegment(a, b, p)) return 0;
    if ((a[1] > lat) !== (b[1] > lat) && lng < (b[0] - a[0]) * (lat - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside ? 1 : -1;
}
const polygonsOf = boundary => boundary.type === 'Polygon' ? [boundary.coordinates] : boundary.coordinates;

/** Accepts a Polygon, a MultiPolygon or a Feature holding one; returns the clean geometry, its box and its position count. Throws ApiError(400, Arabic). */
export function validateBoundary(input) {
  let value = input;
  if (value && typeof value === 'object' && !Array.isArray(value) && value.type === 'Feature') value = value.geometry;
  if (!value || typeof value !== 'object' || Array.isArray(value)) refuse('الحدود لازم تكون GeoJSON من نوع Polygon أو MultiPolygon.');
  if (JSON.stringify(value).length > MAX_JSON_CHARS) refuse('ملف الحدود كبير أوي.');
  let polygons;
  if (value.type === 'Polygon') {
    if (!Array.isArray(value.coordinates) || !value.coordinates.length) refuse('المضلع محتاج حلقة خارجية.');
    polygons = [value.coordinates.map(ring)];
  } else if (value.type === 'MultiPolygon') {
    if (!Array.isArray(value.coordinates) || !value.coordinates.length) refuse('المضلع المتعدد محتاج مضلع واحد على الأقل.');
    polygons = value.coordinates.map(polygon => { if (!Array.isArray(polygon) || !polygon.length) refuse('المضلع محتاج حلقة خارجية.'); return polygon.map(ring); });
  } else refuse('الحدود لازم تكون GeoJSON من نوع Polygon أو MultiPolygon.');
  const vertices = polygons.reduce((sum, rings) => sum + rings.reduce((n, r) => n + r.length, 0), 0);
  if (vertices > MAX_VERTICES) refuse(fill('الحدود فيها نقط كتير. الحد الأقصى {max} نقطة.', { max: MAX_VERTICES }));
  assertSimple(polygons);
  for (const rings of polygons) for (const hole of rings.slice(1)) if (locate(rings[0], hole[0][0], hole[0][1]) < 0) refuse('الفتحة لازم تكون جوه الحلقة الخارجية بتاعتها.');
  const boundary = value.type === 'Polygon' ? { type: 'Polygon', coordinates: polygons[0] } : { type: 'MultiPolygon', coordinates: polygons };
  let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;
  for (const rings of polygons) for (const [lng, lat] of rings[0]) { minLng = Math.min(minLng, lng); maxLng = Math.max(maxLng, lng); minLat = Math.min(minLat, lat); maxLat = Math.max(maxLat, lat); }
  return { boundary, box: { minLng, minLat, maxLng, maxLat }, vertices };
}

/** The text a person pasted or uploaded. Empty text is not a boundary. */
export function parseBoundaryText(text) {
  if (typeof text !== 'string' || !text.trim()) refuse('الصق ملف GeoJSON الأول.');
  if (text.length > MAX_JSON_CHARS) refuse('ملف الحدود كبير أوي.');
  let parsed; try { parsed = JSON.parse(text); } catch { refuse('النص مش JSON صحيح.'); }
  return validateBoundary(parsed);
}

/** SVG paths for a plain outline preview (no map tiles, no network). Longitude is scaled by cos(latitude) so shapes are not stretched. */
export function outline(boundary, width = 320, height = 220, pad = 12) {
  const { box } = validateBoundary(boundary), middle = (box.minLat + box.maxLat) / 2 * Math.PI / 180;
  const w = Math.max((box.maxLng - box.minLng) * Math.cos(middle), 1e-9), h = Math.max(box.maxLat - box.minLat, 1e-9);
  const scale = Math.min((width - 2 * pad) / w, (height - 2 * pad) / h), left = (width - w * scale) / 2, top = (height - h * scale) / 2;
  const point = ([lng, lat]) => `${(left + (lng - box.minLng) * Math.cos(middle) * scale).toFixed(1)},${(top + (box.maxLat - lat) * scale).toFixed(1)}`;
  return { viewBox: `0 0 ${width} ${height}`, path: polygonsOf(boundary).flatMap(rings => rings.map(points => `M${points.map(point).join('L')}Z`)).join(' ') };
}

const bad = () => { throw new ApiError(502, 'استجابة غير صالحة من الخدمة.'); };
const int = value => Number.isSafeInteger(value) && value >= 0 ? value : bad();
/** The answer of GET admin/regions/:id/boundary. */
export function parseBoundaryView(row) {
  if (!row || typeof row !== 'object' || !Array.isArray(row.history)) bad();
  int(row.version);
  if (row.boundary !== null) { try { validateBoundary(row.boundary); } catch { bad(); } }
  return { regionId: String(row.regionId), version: row.version, boundary: row.boundary, history: row.history.map(h => ({ version: int(h.version), removed: h.removed === true, vertices: int(h.vertices), reason: String(h.reason), at: String(h.at), by: String(h.by) })) };
}
export const boundaryChange = (current, boundary, reason) => ({ expectedVersion: int(current), boundary, reason });
