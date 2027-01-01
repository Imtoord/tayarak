import test from 'node:test';
import assert from 'node:assert/strict';
// The module is TypeScript; the build puts it in dist (the test script builds first).
import { clinicDay, clinicState, clinicWeek, expectedTime, followUpOn, instantOf, openingOf } from '../../dist/domain/clinic.js';

const at = iso => new Date(iso);

test('a clinic day ends at 4 in the morning in Cairo, in winter and in summer', () => {
  assert.equal(clinicDay(at('2026-12-31T21:59:00Z')), '2026-12-31'); // 23:59
  assert.equal(clinicDay(at('2027-01-01T01:59:00Z')), '2026-12-31'); // 03:59 the next morning
  assert.equal(clinicDay(at('2027-01-01T02:00:00Z')), '2027-01-01'); // 04:00
  assert.deepEqual([clinicDay(at('2026-07-05T00:59:00Z')), clinicDay(at('2026-07-05T01:00:00Z'))], ['2026-07-04', '2026-07-05']); // UTC+3
});
test('the opening of a day covers its evening and the hours after midnight', () => {
  const thursday = '2026-12-31', hours = [{ weekday: 4, openMinute: 660, closeMinute: 840 }, { weekday: 4, openMinute: 1020, closeMinute: 1500 }];
  const { opensAt, closesAt } = openingOf(thursday, hours);
  assert.deepEqual([opensAt.toISOString(), closesAt.toISOString()], ['2026-12-31T09:00:00.000Z', '2026-12-31T23:00:00.000Z']); // 11:00 and 01:00
  assert.equal(openingOf('2027-01-01', hours), null, 'Friday has no hours');
  assert.equal(instantOf('2026-04-23', 1500).toISOString(), '2026-04-23T22:00:00.000Z', 'the night the clocks go forward, 1 in the morning is an hour earlier');
});
test('a week is refused when a period is backwards, overlaps, starts before the day or ends after it', () => {
  const row = (weekday, openMinute, closeMinute) => ({ weekday, openMinute, closeMinute });
  assert.deepEqual(clinicWeek([row(1, 1020, 1320), row(1, 600, 780), row(0, 1020, 1560)]), [row(0, 1020, 1560), row(1, 600, 780), row(1, 1020, 1320)]);
  assert.deepEqual(clinicWeek([]), []);
  for (const bad of [null, {}, [null], [row(7, 600, 700)], [row(1, 700, 700)], [row(1, 200, 700)], [row(1, 600, 1681)], [row(1, 600, 700.5)], [row(1, 600, 800), row(1, 799, 900)], [{ ...row(1, 600, 700), extra: 1 }], [600, 700, 800, 900].map(m => row(1, m, m + 10))]) assert.equal(clinicWeek(bad), null, JSON.stringify(bad));
});
test('a follow-up needs a finished examination, inside its days and its count', () => {
  const rules = { followUpWindowDays: 14, maxFollowUps: 1 }, exam = { id: 'e', day: '2026-12-26' };
  assert.deepEqual(followUpOn('2026-12-31', exam, 0, rules), { allowed: true, examId: 'e', until: '2027-01-09' });
  assert.equal(followUpOn('2027-01-09', exam, 0, rules).allowed, true, 'the last day counts');
  assert.deepEqual(followUpOn('2027-01-10', exam, 0, rules), { allowed: false, reason: 'EXPIRED', until: '2027-01-09' });
  assert.equal(followUpOn('2026-12-31', exam, 1, rules).reason, 'USED');
  assert.equal(followUpOn('2026-12-31', exam, 1, { ...rules, maxFollowUps: 2 }).allowed, true);
  assert.equal(followUpOn('2026-12-31', null, 0, rules).reason, 'NO_EXAM');
});
test('the expected time counts from the latest of now, the opening and an announced delay', () => {
  const evening = { from: at('2026-12-31T15:00:00Z'), to: at('2026-12-31T20:00:00Z') };
  const base = { now: at('2026-12-31T10:00:00Z'), periods: [evening], delayUntil: null, ahead: 3, averageMinutes: 10 };
  assert.equal(expectedTime(base).toISOString(), '2026-12-31T15:30:00.000Z');
  assert.equal(expectedTime({ ...base, delayUntil: at('2026-12-31T15:30:00Z') }).toISOString(), '2026-12-31T16:00:00.000Z');
  assert.equal(expectedTime({ ...base, now: at('2026-12-31T17:00:00Z'), ahead: 0 }).toISOString(), '2026-12-31T17:00:00.000Z');
  assert.equal(expectedTime({ ...base, periods: [] }), null);
  // Later than the last hour: the doctor is still there, so it goes on from now.
  assert.equal(expectedTime({ ...base, now: at('2026-12-31T21:00:00Z') }).toISOString(), '2026-12-31T21:30:00.000Z');
});
test('a turn that does not fit before the break is after it', () => {
  const periods = [{ from: at('2026-12-31T08:00:00Z'), to: at('2026-12-31T09:00:00Z') }, { from: at('2026-12-31T15:00:00Z'), to: at('2026-12-31T20:00:00Z') }];
  const base = { now: at('2026-12-31T05:00:00Z'), periods, delayUntil: null, averageMinutes: 10 };
  assert.equal(expectedTime({ ...base, ahead: 5 }).toISOString(), '2026-12-31T08:50:00.000Z');
  assert.equal(expectedTime({ ...base, ahead: 6 }).toISOString(), '2026-12-31T15:00:00.000Z');
  assert.equal(expectedTime({ ...base, ahead: 8 }).toISOString(), '2026-12-31T15:20:00.000Z');
  assert.equal(expectedTime({ ...base, now: at('2026-12-31T12:00:00Z'), ahead: 2 }).toISOString(), '2026-12-31T15:20:00.000Z');
});
test('a clinic stands in one state at a time', () => {
  const periods = [{ from: at('2026-12-31T08:00:00Z'), to: at('2026-12-31T09:00:00Z') }, { from: at('2026-12-31T15:00:00Z'), to: at('2026-12-31T20:00:00Z') }];
  const base = { ready: true, active: true, now: at('2026-12-31T08:30:00Z'), periods, closed: false, delayUntil: null }, state = extra => clinicState({ ...base, ...extra });
  assert.equal(state({}), 'OPEN');
  assert.equal(state({ now: at('2026-12-31T07:00:00Z') }), 'SOON');
  assert.equal(state({ now: at('2026-12-31T12:00:00Z') }), 'SOON'); // the break
  assert.equal(state({ now: at('2026-12-31T20:00:00Z') }), 'DONE');
  assert.equal(state({ delayUntil: at('2026-12-31T09:00:00Z') }), 'LATE');
  assert.equal(state({ delayUntil: at('2026-12-31T08:00:00Z') }), 'OPEN'); // a delay that is over
  assert.equal(state({ closed: true, delayUntil: at('2026-12-31T09:00:00Z') }), 'CLOSED');
  assert.equal(state({ periods: [] }), 'DAY_OFF');
  assert.equal(state({ active: false }), 'OFF');
  assert.equal(state({ ready: false, active: false }), 'SETUP');
});
