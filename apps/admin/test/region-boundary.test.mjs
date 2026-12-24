import assert from 'node:assert/strict';
import { it } from 'node:test';
import { boundaryChange, MAX_VERTICES, outline, parseBoundaryText, parseBoundaryView, segmentsIntersect, validateBoundary } from '../src/app/region-boundary.mjs';
import { ApiError } from '../src/app/web-session.mjs';

// Synthetic shapes only; the real launch boundary is an owner decision.
const square = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
const poly = (...rings) => ({ type: 'Polygon', coordinates: rings });
const refuses = (value, pattern) => assert.throws(() => validateBoundary(value), error => error instanceof ApiError && error.status === 400 && pattern.test(error.message));

it('accepts a polygon, a multipolygon with a hole and a feature, and returns the box and the position count', () => {
  const ok = validateBoundary(poly(square(31, 27, 31.02, 27.02)));
  assert.equal(ok.vertices, 5); assert.deepEqual(ok.box, { minLng: 31, minLat: 27, maxLng: 31.02, maxLat: 27.02 });
  const multi = validateBoundary({ type: 'MultiPolygon', coordinates: [[square(0, 0, 10, 10), square(4, 4, 6, 6)], [square(20, 20, 22, 22)]] });
  assert.equal(multi.vertices, 15); assert.equal(multi.box.maxLng, 22);
  assert.equal(validateBoundary({ type: 'Feature', properties: {}, geometry: poly(square(0, 0, 1, 1)) }).boundary.type, 'Polygon');
});

it('refuses what the server refuses, in Arabic', () => {
  for (const bad of [null, 'x', [], {}, { type: 'Point', coordinates: [1, 2] }, { type: 'Polygon', coordinates: [] }, { type: 'MultiPolygon', coordinates: [[]] }]) assert.throws(() => validateBoundary(bad), ApiError);
  refuses(poly([[0, 0], [1, 0], [0, 0]]), /4 نقط/);
  refuses(poly([[0, 0], [1, 0], [1, 1], [0, 1]]), /تتقفل/);
  refuses(poly(square(181, 0, 182, 1)), /رقمها الأول بره الخريطة/);
  refuses(poly(square(0, 0, 1, 91)), /رقمها التاني بره الخريطة/);
  refuses(poly([[0, 0], [1, 0], [1, NaN], [0, 1], [0, 0]]), /لازم تبقى رقمين/);
  refuses(poly([[0, 0, 5], [1, 0], [1, 1], [0, 0]]), /لازم تبقى رقمين/);
  refuses(poly([[170, 0], [-170, 0], [-170, 10], [170, 10], [170, 0]]), /تغيير التاريخ/);
  refuses(poly([[0, 0], [0, 0], [0, 0], [0, 0]]), /متكررة/);
  refuses({ type: 'Polygon', coordinates: square(0, 0, 1, 1), note: 'x'.repeat(200_001) }, /كبير/);
});

it('refuses self-intersection and touching rings', () => {
  refuses(poly([[0, 0], [10, 10], [10, 0], [0, 10], [0, 0]]), /بتقطع نفسها/);
  refuses(poly([[0, 0], [10, 0], [5, 0], [5, 5], [0, 0]]), /بتقطع نفسها/);
  refuses(poly(square(0, 0, 10, 10), square(8, 8, 12, 12)), /تلمس/);
  refuses(poly(square(0, 0, 10, 10), square(20, 20, 22, 22)), /جوه/);
  refuses({ type: 'MultiPolygon', coordinates: [[square(0, 0, 10, 10)], [square(10, 0, 20, 10)]] }, /تلمس/);
  assert.equal(segmentsIntersect([0, 0], [4, 0], [2, 0], [6, 0]), true); assert.equal(segmentsIntersect([0, 0], [1, 0], [2, 0], [3, 0]), false);
});

it('refuses too many positions', () => {
  const many = Array.from({ length: MAX_VERTICES }, (_, i) => [Math.cos(i / MAX_VERTICES * 6.2831853) * 10, Math.sin(i / MAX_VERTICES * 6.2831853) * 10]); many.push(many[0]);
  refuses(poly(many), /الحد الأقصى/);
});

it('parses pasted text', () => {
  assert.equal(parseBoundaryText(JSON.stringify(poly(square(0, 0, 1, 1)))).vertices, 5);
  for (const text of ['', '   ', '{not json', '[]', undefined]) assert.throws(() => parseBoundaryText(text), ApiError);
  assert.throws(() => parseBoundaryText('x'.repeat(200_001)), /كبير/);
});

it('draws an outline that fits the picture, keeps holes and is not stretched', () => {
  const shape = outline(poly(square(31, 27, 31.02, 27.02), square(31.005, 27.005, 31.01, 27.01)), 320, 220, 12);
  assert.equal(shape.viewBox, '0 0 320 220'); assert.equal((shape.path.match(/M/g) ?? []).length, 2); assert.equal((shape.path.match(/Z/g) ?? []).length, 2);
  const numbers = shape.path.match(/-?\d+\.\d/g).map(Number); assert.ok(numbers.every(n => n >= 0 && n <= 320));
  assert.ok(Number.isFinite(outline({ type: 'Polygon', coordinates: [[[1, 1], [1, 1.0000001], [1.0000001, 1], [1, 1]]] }).path.length));
});

it('reads the history answer and prepares the change with the version it was based on', () => {
  const view = parseBoundaryView({ regionId: 'r1', version: 2, boundary: poly(square(0, 0, 1, 1)), box: {}, history: [{ version: 2, removed: false, vertices: 5, reason: 'سبب', at: '2026-12-08T10:00:00.000Z', by: 'سارة' }] });
  assert.equal(view.history[0].by, 'سارة'); assert.equal(parseBoundaryView({ regionId: 'r1', version: 0, boundary: null, history: [] }).boundary, null);
  for (const bad of [null, {}, { version: -1, history: [], boundary: null }, { version: 1, history: [], boundary: { type: 'Point' } }, { version: 1, history: [{ version: 'x' }], boundary: null }]) assert.throws(() => parseBoundaryView(bad), ApiError);
  assert.deepEqual(boundaryChange(2, null, 'x'), { expectedVersion: 2, boundary: null, reason: 'x' }); assert.throws(() => boundaryChange(-1, null, 'x'), ApiError);
});
