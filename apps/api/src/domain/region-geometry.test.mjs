import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BoundaryError, MAX_VERTICES, pointInBoundary, segmentsIntersect, validateBoundary } from '../../dist/domain/region-geometry.js';

// Synthetic shapes only. Nothing here is a real boundary.
const square = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
const poly = (...rings) => ({ type: 'Polygon', coordinates: rings });
const refuses = (value, pattern) => assert.throws(() => validateBoundary(value), error => error instanceof BoundaryError && pattern.test(error.message));
const inside = (value, lng, lat) => pointInBoundary(validateBoundary(value).boundary, lng, lat);

test('a simple polygon: inside, outside, edges and vertices count as inside', () => {
  const p = poly(square(0, 0, 10, 10));
  assert.equal(inside(p, 5, 5), true); assert.equal(inside(p, 11, 5), false); assert.equal(inside(p, 5, -0.0001), false);
  assert.equal(inside(p, 0, 5), true, 'left edge'); assert.equal(inside(p, 10, 10), true, 'vertex'); assert.equal(inside(p, 5, 10), true, 'top edge');
  assert.equal(inside(p, Number.NaN, 5), false);
});

test('concave polygon (ray passes through a vertex)', () => {
  const l = poly([[0, 0], [10, 0], [10, 4], [4, 4], [4, 10], [0, 10], [0, 0]]);
  assert.equal(inside(l, 2, 8), true); assert.equal(inside(l, 8, 2), true); assert.equal(inside(l, 8, 8), false); assert.equal(inside(l, 4, 4), true);
  assert.equal(inside(l, 6, 4), true, 'on the inner edge'); assert.equal(inside(l, -1, 4), false, 'ray through a vertex height');
});

test('a hole is outside; its edge and vertices are inside', () => {
  const p = poly(square(0, 0, 10, 10), square(4, 4, 6, 6));
  assert.equal(inside(p, 2, 2), true); assert.equal(inside(p, 5, 5), false); assert.equal(inside(p, 4, 5), true); assert.equal(inside(p, 6, 6), true);
});

test('MultiPolygon: any polygon counts, holes belong to their own polygon', () => {
  const m = { type: 'MultiPolygon', coordinates: [[square(0, 0, 4, 4)], [square(10, 10, 20, 20), square(14, 14, 16, 16)]] };
  assert.equal(inside(m, 2, 2), true); assert.equal(inside(m, 12, 12), true); assert.equal(inside(m, 15, 15), false); assert.equal(inside(m, 7, 7), false);
});

test('a Feature wrapper is accepted and unwrapped; the box is computed', () => {
  const { boundary, box } = validateBoundary({ type: 'Feature', properties: { name: 'x' }, geometry: poly(square(-1, 2, 3, 8)) });
  assert.equal(boundary.type, 'Polygon'); assert.deepEqual(box, { minLng: -1, minLat: 2, maxLng: 3, maxLat: 8 });
});

test('refuses malformed input', () => {
  for (const bad of [null, 'x', [], {}, { type: 'Point', coordinates: [1, 2] }, { type: 'Polygon' }, { type: 'Polygon', coordinates: [] }, { type: 'MultiPolygon', coordinates: [] }, { type: 'MultiPolygon', coordinates: [[]] }])
    assert.throws(() => validateBoundary(bad), BoundaryError);
  refuses(poly([[0, 0], [1, 0], [0, 0]]), /at least 4/);
  refuses(poly([[0, 0], [1, 0], [1, 1], [0, 1]]), /closed/);
  refuses(poly([[0, 0], [1, 0], [1, 1], [0, 1], [0, 0.5]]), /closed/);
  refuses(poly(square(0, 0, 1, 1).map(([x, y]) => [x + 181, y])), /Longitude/);
  refuses(poly(square(0, 0, 1, 91)), /Latitude/);
  refuses(poly([[0, 0], [1, 0], [1, Number.NaN], [0, 1], [0, 0]]), /\[longitude, latitude\]/);
  refuses(poly([[0, 0, 5], [1, 0], [1, 1], [0, 0]]), /\[longitude, latitude\]/);
  refuses(poly([['0', 0], [1, 0], [1, 1], [0, 0]]), /\[longitude, latitude\]/);
  refuses(poly([[0, 0], [0, 0], [0, 0], [0, 0]]), /repeated/);
});

test('refuses self-intersection: bow-tie, spike back over an edge, touching ring', () => {
  refuses(poly([[0, 0], [10, 10], [10, 0], [0, 10], [0, 0]]), /intersect itself/);
  refuses(poly([[0, 0], [10, 0], [10, 10], [5, 0], [5, 10], [0, 10], [0, 0]]), /intersect itself/);
  refuses(poly([[0, 0], [10, 0], [5, 0], [5, 5], [0, 0]]), /intersect itself/, 'fold-back over an edge');
  refuses(poly([[0, 0], [10, 0], [10, 10], [0, 10], [5, 0], [0, 0]]), /intersect itself/);
});

test('refuses rings that touch or cross each other and holes outside their polygon', () => {
  refuses(poly(square(0, 0, 10, 10), square(8, 8, 12, 12)), /touch or cross/);
  refuses(poly(square(0, 0, 10, 10), square(0, 2, 3, 4)), /touch or cross/, 'hole sharing the outer edge');
  refuses(poly(square(0, 0, 10, 10), square(20, 20, 22, 22)), /inside its outer/);
  refuses(poly(square(0, 0, 10, 10), square(2, 2, 4, 4), square(3, 3, 5, 5)), /touch or cross/);
  refuses({ type: 'MultiPolygon', coordinates: [[square(0, 0, 10, 10)], [square(5, 5, 15, 15)]] }, /touch or cross/);
  refuses({ type: 'MultiPolygon', coordinates: [[square(0, 0, 10, 10)], [square(10, 0, 20, 10)]] }, /touch or cross/);
});

test('refuses a boundary that crosses the antimeridian', () => {
  refuses(poly([[170, 0], [-170, 0], [-170, 10], [170, 10], [170, 0]]), /antimeridian/);
});

test('refuses too many positions and oversized JSON', () => {
  const many = Array.from({ length: MAX_VERTICES }, (_, i) => [Math.cos(i / MAX_VERTICES * 6.2831853) * 10, Math.sin(i / MAX_VERTICES * 6.2831853) * 10]);
  many.push(many[0]);
  refuses(poly(many), /at most/);
  refuses(poly(square(0, 0, 1, 1), ...Array.from({ length: 3 }, () => many.slice(0, 1500).concat([many[0]]))), /at most|too large/);
  refuses({ type: 'Polygon', coordinates: square(0, 0, 1, 1), note: 'x'.repeat(200_001) }, /too large/);
});

test('a ring of a few hundred positions validates and answers correctly', () => {
  const n = 400, ring = Array.from({ length: n }, (_, i) => [Math.cos(i / n * 6.2831853) * 10, Math.sin(i / n * 6.2831853) * 10]); ring.push(ring[0]);
  assert.equal(inside(poly(ring), 0, 0), true); assert.equal(inside(poly(ring), 9.9, 9.9), false);
});

test('segmentsIntersect', () => {
  assert.equal(segmentsIntersect([0, 0], [4, 4], [0, 4], [4, 0]), true);
  assert.equal(segmentsIntersect([0, 0], [4, 0], [4, 0], [4, 4]), true, 'touching endpoints');
  assert.equal(segmentsIntersect([0, 0], [4, 0], [2, 0], [6, 0]), true, 'collinear overlap');
  assert.equal(segmentsIntersect([0, 0], [1, 0], [2, 0], [3, 0]), false, 'collinear apart');
  assert.equal(segmentsIntersect([0, 0], [4, 0], [0, 1], [4, 1]), false);
});
