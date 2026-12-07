import test from 'node:test';
import assert from 'node:assert/strict';
// The module is TypeScript; the build puts it in dist (the test script builds first).
import { branchOpenState, cairoInstant, normalizeSchedule, ScheduleError } from '../../dist/domain/branch-hours.js';

const at = iso => new Date(iso);
const everyDay = (openMinute, closeMinute) => [0, 1, 2, 3, 4, 5, 6].map(weekday => ({ weekday, openMinute, closeMinute }));
const state = (intervals, now, closures = [], isActive = true) => branchOpenState({ isActive, intervals, closures: closures.map(([a, b]) => ({ startsAt: at(a), endsAt: at(b) })), now: at(now) });
const iso = d => d && d.toISOString();

test('winter: Cairo is UTC+2', () => {
  const daily = everyDay(600, 1320); // 10:00-22:00
  let s = state(daily, '2026-01-04T07:59:00Z');
  assert.deepEqual([s.open, s.reason, iso(s.nextOpensAt)], [false, 'HOURS', '2026-01-04T08:00:00.000Z']);
  s = state(daily, '2026-01-04T08:00:00Z');
  assert.deepEqual([s.open, s.reason, iso(s.nextClosesAt)], [true, null, '2026-01-04T20:00:00.000Z']);
  s = state(daily, '2026-01-04T20:00:00Z');
  assert.deepEqual([s.open, iso(s.nextOpensAt)], [false, '2026-01-05T08:00:00.000Z']);
});

test('summer: Cairo is UTC+3, so the same wall-clock hours are an hour earlier in UTC', () => {
  const daily = everyDay(600, 1320);
  const s = state(daily, '2026-07-05T06:59:00Z');
  assert.deepEqual([s.open, iso(s.nextOpensAt)], [false, '2026-07-05T07:00:00.000Z']);
  assert.equal(iso(state(daily, '2026-07-05T07:00:00Z').nextClosesAt), '2026-07-05T19:00:00.000Z');
});

test('across the spring change (Fri 24 Apr 2026, 00:00 becomes 01:00): the next open is still 09:00 on the wall', () => {
  const daily = everyDay(540, 1020); // 09:00-17:00
  // Thursday 23 Apr after closing (UTC+2): Friday 09:00 is UTC+3 = 06:00Z.
  const s = state(daily, '2026-04-23T16:00:00Z');
  assert.deepEqual([s.open, iso(s.nextOpensAt)], [false, '2026-04-24T06:00:00.000Z']);
  assert.equal(iso(state(daily, '2026-04-23T07:00:00Z').nextOpensAt), null, 'Thursday 09:00 at +2 = 07:00Z is open');
  assert.equal(state(daily, '2026-04-23T07:00:00Z').open, true);
  // Midnight does not exist on that day: an interval starting at 00:00 starts when the clock jumps.
  const night = state([{ weekday: 5, openMinute: 0, closeMinute: 120 }], '2026-04-23T21:00:00Z');
  assert.deepEqual([night.open, iso(night.nextOpensAt)], [false, '2026-04-23T22:00:00.000Z']);
});

test('across the autumn change (Thu 29 Oct 2026, 24:00 becomes 23:00): an overnight shift lasts a real extra hour', () => {
  // Thursday 22:00 to Friday 02:00, as two rows.
  const shift = [{ weekday: 4, openMinute: 1320, closeMinute: 1440 }, { weekday: 5, openMinute: 0, closeMinute: 120 }];
  const s = state(shift, '2026-10-29T20:00:00Z'); // 22:00 at +2? No: before the change it is still +3, so 23:00 on the wall.
  assert.equal(s.open, true);
  assert.equal(iso(s.nextClosesAt), '2026-10-30T00:00:00.000Z', 'Friday 02:00 is at +2');
  const before = state(shift, '2026-10-29T18:59:00Z'); // 21:59 at +3
  assert.deepEqual([before.open, iso(before.nextOpensAt)], [false, '2026-10-29T19:00:00.000Z']);
  assert.equal(state(everyDay(540, 1020), '2026-10-29T17:00:00Z').open, false);
  assert.equal(iso(state(everyDay(540, 1020), '2026-10-29T17:00:00Z').nextOpensAt), '2026-10-30T07:00:00.000Z');
});

test('across midnight: touching rows are one stretch', () => {
  const shift = [{ weekday: 6, openMinute: 1200, closeMinute: 1440 }, { weekday: 0, openMinute: 0, closeMinute: 180 }]; // Sat 20:00 to Sun 03:00
  const s = state(shift, '2026-01-03T22:30:00Z'); // Sunday 00:30 Cairo
  assert.equal(s.open, true);
  assert.equal(iso(s.nextClosesAt), '2026-01-04T01:00:00.000Z');
  assert.equal(state(shift, '2026-01-04T01:00:00Z').open, false);
  assert.equal(iso(state(shift, '2026-01-04T01:00:00Z').nextOpensAt), '2026-01-10T18:00:00.000Z');
});

test('several intervals in a day and a gap between them', () => {
  const split = [{ weekday: 1, openMinute: 540, closeMinute: 780 }, { weekday: 1, openMinute: 900, closeMinute: 1260 }]; // Mon 09-13, 15-21
  const morning = state(split, '2026-01-05T09:30:00Z'); // 11:30 Cairo
  assert.deepEqual([morning.open, iso(morning.nextClosesAt)], [true, '2026-01-05T11:00:00.000Z']);
  const gap = state(split, '2026-01-05T12:00:00Z'); // 14:00 Cairo
  assert.deepEqual([gap.open, gap.reason, iso(gap.nextOpensAt)], [false, 'HOURS', '2026-01-05T13:00:00.000Z']);
});

test('a closure overrides the hours, and shows when the shop is back', () => {
  const daily = everyDay(600, 1320);
  const closure = [['2026-01-04T10:00:00Z', '2026-01-05T08:00:00Z']];
  const during = state(daily, '2026-01-04T12:00:00Z', closure);
  assert.deepEqual([during.open, during.reason, iso(during.nextOpensAt)], [false, 'CLOSURE', '2026-01-05T08:00:00.000Z']);
  const before = state(daily, '2026-01-04T09:00:00Z', closure);
  assert.deepEqual([before.open, iso(before.nextClosesAt)], [true, '2026-01-04T10:00:00.000Z']);
  assert.equal(state(daily, '2026-01-05T08:00:00Z', closure).open, true, 'the end of a closure is exclusive');
});

test('without weekly rows the shop is open, as before; closures and the switch still count', () => {
  assert.deepEqual(state([], '2026-01-04T03:00:00Z'), { open: true, reason: null, nextOpensAt: null, nextClosesAt: null });
  const closed = state([], '2026-01-04T03:00:00Z', [['2026-01-04T00:00:00Z', '2026-01-04T06:00:00Z']]);
  assert.deepEqual([closed.open, closed.reason, iso(closed.nextOpensAt)], [false, 'CLOSURE', '2026-01-04T06:00:00.000Z']);
  assert.deepEqual(state(everyDay(0, 1440), '2026-01-04T03:00:00Z', [], false), { open: false, reason: 'MANUAL', nextOpensAt: null, nextClosesAt: null });
});

test('a shop that never closes has no closing time to show', () => {
  assert.equal(state(everyDay(0, 1440), '2026-01-04T03:00:00Z').nextClosesAt, null);
});

test('cairoInstant: skipped and repeated wall-clock times', () => {
  assert.equal(new Date(cairoInstant(2026, 1, 4, 600)).toISOString(), '2026-01-04T08:00:00.000Z');
  assert.equal(new Date(cairoInstant(2026, 7, 4, 600)).toISOString(), '2026-07-04T07:00:00.000Z');
  assert.equal(new Date(cairoInstant(2026, 10, 29, 1380 + 30)).toISOString(), '2026-10-29T20:30:00.000Z', 'ambiguous 23:30 is the first one');
});

test('schedule validation', () => {
  const row = (weekday, openMinute, closeMinute) => ({ weekday, openMinute, closeMinute });
  assert.deepEqual(normalizeSchedule([row(1, 900, 1000), row(1, 100, 200)]), [row(1, 100, 200), row(1, 900, 1000)]);
  assert.deepEqual(normalizeSchedule([row(1, 100, 200), row(1, 200, 300)]).length, 2, 'touching is allowed');
  assert.deepEqual(normalizeSchedule([]), []);
  const refuse = (value, problem) => assert.throws(() => normalizeSchedule(value), e => e instanceof ScheduleError && e.problem === problem, JSON.stringify(value));
  refuse('x', 'SHAPE'); refuse([1], 'SHAPE'); refuse([{ weekday: 1, openMinute: 1 }], 'SHAPE'); refuse([{ ...row(1, 1, 2), extra: 1 }], 'SHAPE'); refuse([row(1.5, 1, 2)], 'SHAPE'); refuse([row('1', 1, 2)], 'SHAPE');
  refuse([row(7, 1, 2)], 'RANGE'); refuse([row(-1, 1, 2)], 'RANGE'); refuse([row(1, -1, 2)], 'RANGE'); refuse([row(1, 1440, 1441)], 'RANGE'); refuse([row(1, 0, 1441)], 'RANGE'); refuse([row(1, 5, 0)], 'RANGE');
  refuse([row(1, 500, 500)], 'ORDER'); refuse([row(1, 600, 500)], 'ORDER');
  refuse([row(2, 0, 100), row(2, 200, 300), row(2, 400, 500), row(2, 600, 700)], 'TOO_MANY');
  refuse([row(2, 0, 300), row(2, 200, 400)], 'OVERLAP'); refuse([row(2, 0, 300), row(2, 0, 300)], 'OVERLAP');
  assert.equal(normalizeSchedule([row(2, 0, 100), row(2, 200, 300), row(2, 400, 500), row(3, 0, 100)]).length, 4);
});
