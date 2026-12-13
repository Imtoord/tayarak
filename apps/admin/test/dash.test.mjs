import assert from 'node:assert/strict';
import { test } from 'node:test';
import { arcPath, areaPath, averageOrder, axisTicks, compact, delta, donutArcs, niceMax, seriesDays, share, shiftDay, smoothPath, statusRing } from '../src/app/dash.mjs';

// The two dashboards read real numbers, so the arithmetic behind them is checked here rather than on a screen: a week
// with a day missing is still seven points, a chart never runs past its own top, and a ring always adds up to 100%.

test('a Cairo day moves by whole days across month and year ends', () => {
  assert.equal(shiftDay('2026-12-13', -6), '2026-12-07');
  assert.equal(shiftDay('2026-12-13', 0), '2026-12-13');
  assert.equal(shiftDay('2026-03-01', -1), '2026-02-28');
  assert.equal(shiftDay('2026-01-01', -1), '2025-12-31');
  assert.throws(() => shiftDay('13-12-2026', 1), RangeError);
});

test('a day nothing sold is a zero, not a missing day', () => {
  const rows = [{ day: '2026-12-08', goods: 1200 }, { day: '2026-12-10', goods: 800 }];
  const week = seriesDays(rows, '2026-12-07', '2026-12-13', row => row.goods);
  assert.equal(week.length, 7);
  assert.deepEqual(week.map(point => point.value), [0, 1200, 0, 800, 0, 0, 0]);
  assert.deepEqual(week.map(point => point.day).at(-1), '2026-12-13');
  assert.deepEqual(seriesDays([], '2026-12-13', '2026-12-13'), [{ day: '2026-12-13', value: 0 }]);
});

test('the top of a chart is a round number at or above the biggest value', () => {
  assert.equal(niceMax(0), 1);
  assert.equal(niceMax(8760), 10000);
  assert.equal(niceMax(1240), 2000);
  assert.equal(niceMax(2500), 2500);
  assert.equal(niceMax(0.4), 0.5);
  for (const value of [1, 7, 99, 1240, 8760, 128540]) assert.ok(niceMax(value) >= value);
});

test('axis ticks start at zero and end at the top', () => {
  assert.deepEqual(axisTicks(10000), [0, 2500, 5000, 7500, 10000]);
  assert.deepEqual(axisTicks(4, 2), [0, 2, 4]);
  assert.throws(() => axisTicks(10, 0), RangeError);
});

test('the figures stay short', () => {
  assert.equal(compact(999), '999');
  assert.equal(compact(1240), '1.2K');
  assert.equal(compact(2500), '2.5K');
  assert.equal(compact(128540), '129K');
  assert.equal(compact(1000000), '1M');
  assert.equal(compact(0), '0');
});

test('a line stays inside its box, marks the biggest day and never goes below zero', () => {
  const shape = areaPath([0, 400, 1200, 800, 300, 900, 1240]);
  assert.equal(shape.points.length, 7);
  assert.equal(shape.max, 2000);
  assert.equal(shape.peak.value, 1240);
  for (const point of shape.points) {
    assert.ok(point.x >= 0 && point.x <= shape.width, 'x inside the viewBox');
    assert.ok(point.y >= 0 && point.y <= shape.baseline, 'y inside the viewBox');
  }
  assert.equal(shape.points[0].y, shape.baseline, 'a zero sits on the baseline');
  assert.match(shape.line, /^M/);
  assert.match(shape.area, /Z$/);
  assert.equal(areaPath([]), null);
  assert.deepEqual(areaPath([-5, -1]).points.map(point => point.value), [0, 0], 'negative values are not drawn');
});

test('a ring adds up to a whole and leaves out what is zero', () => {
  const ring = donutArcs([102, 18, 0, 5, 3]);
  assert.equal(ring.total, 128);
  assert.equal(ring.slices.length, 4);
  const covered = ring.slices.reduce((sum, slice) => sum + slice.percent, 0);
  assert.ok(Math.abs(covered - 100) < 1e-9, 'the shares add up to 100%');
  for (const slice of ring.slices) assert.match(slice.d, /^M.*Z$/);
  assert.equal(donutArcs([0, 0]).total, 0);
  assert.deepEqual(donutArcs([]).slices, []);
});

test('one slice of a whole ring is a full ring, not an empty one', () => {
  const ring = donutArcs([7]);
  assert.equal(ring.slices.length, 1);
  assert.ok(ring.slices[0].end - ring.slices[0].start > 350, 'almost the whole circle');
  assert.match(arcPath(100, 100, 100, 70, 0, 359), /A100 100 0 1 1/);
});

test('a share is a percentage with one decimal, and nothing to divide is null', () => {
  assert.equal(share(102, 128), 79.7);
  assert.equal(share(1, 3), 33.3);
  assert.equal(share(0, 0), null);
  assert.equal(share(5, 0), null);
});

test('how a figure moved against the period before it', () => {
  assert.deepEqual(delta(1240, 1000), { kind: 'up', pct: 24 });
  assert.deepEqual(delta(800, 1000), { kind: 'down', pct: -20 });
  assert.deepEqual(delta(1000, 1000), { kind: 'flat', pct: 0 });
  assert.deepEqual(delta(50, 0), { kind: 'new', pct: null });
  assert.deepEqual(delta(0, 0), { kind: 'flat', pct: 0 });
  assert.deepEqual(delta(null, 10), { kind: 'none', pct: null });
  assert.deepEqual(delta(10, null), { kind: 'none', pct: null });
});

test('the status ring keeps what happened, biggest first', () => {
  const ring = statusRing([
    { key: 'new', label: 'جديد', value: 4 },
    { key: 'delivered', label: 'اتسلم', value: 12 },
    { key: 'ready', label: 'جاهز', value: 0 },
  ]);
  assert.deepEqual(ring.rows.map(row => row.key), ['delivered', 'new']);
  assert.equal(ring.total, 16);
  assert.deepEqual(statusRing([]).total, 0);
});

test('the average order is whole piasters, and nothing sold has no average', () => {
  assert.equal(averageOrder(124800, 24), 5200);
  assert.equal(averageOrder(100, 3), 33);
  assert.equal(averageOrder(0, 0), null);
  assert.equal(averageOrder(100, 0), null);
  assert.equal(averageOrder(10.5, 1), null);
});

test('the line is a curve through every day, starting and ending on the first and last point', () => {
  const shape = areaPath([2650, 4900, 4300, 6100, 3700, 6250, 8760]);
  assert.match(shape.curve, /^M/);
  assert.equal((shape.curve.match(/ C/g) ?? []).length, 6, 'one bend per gap between the seven days');
  const first = shape.points[0], last = shape.points.at(-1);
  assert.ok(shape.curve.startsWith(`M${Math.round(first.x * 100) / 100} ${Math.round(first.y * 100) / 100}`));
  assert.ok(shape.curve.endsWith(`${Math.round(last.x * 100) / 100} ${Math.round(last.y * 100) / 100}`));
  assert.equal(smoothPath([]), '', 'no points, no path');
  assert.equal(smoothPath([{ x: 4, y: 9 }]), 'M4 9', 'a single point is a move, not a curve');
});
