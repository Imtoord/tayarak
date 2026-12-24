import assert from 'node:assert/strict';
import { test } from 'node:test';
import { durationText, parsePerformance, percentText, performancePresets, performanceQuery, performanceRows } from '../src/app/rider-performance.mjs';
import { ApiError } from '../src/app/web-session.mjs';

const full = (change = {}) => ({
  period: { from: '2026-01-04', to: '2026-01-10', days: 7, timeZone: 'Africa/Cairo' }, informationalOnly: true, completedDeliveries: 12,
  offers: { received: 20, accepted: 12, rejected: 3, expired: 3, revoked: 2, open: 0, acceptanceRateBps: 6667, acceptanceRateReason: null },
  failedDeliveryRate: { value: null, reason: 'not recorded' },
  onTime: { eligible: 10, onTime: 9, rateBps: 9000, reason: null },
  deliveryDuration: { samples: 8, averageSeconds: 1500, reason: null },
  rating: { average: 4.5, count: 6, scope: 'ALL_TIME' }, ...change
});
const empty = () => full({ completedDeliveries: 0,
  offers: { received: 0, accepted: 0, rejected: 0, expired: 0, revoked: 0, open: 0, acceptanceRateBps: null, acceptanceRateReason: 'No offer' },
  onTime: { eligible: 0, onTime: null, rateBps: null, reason: 'No deadline' }, deliveryDuration: { samples: 0, averageSeconds: null, reason: 'No pickup' }, rating: { average: null, count: 0, scope: 'ALL_TIME' } });

test('reads a Rider\'s figures strictly', () => {
  assert.equal(parsePerformance(full()).completedDeliveries, 12);
  assert.equal(parsePerformance(empty()).onTime.rateBps, null);
  const offers = change => full({ offers: { ...full().offers, ...change } });
  for (const bad of [null, {}, full({ informationalOnly: false }), full({ completedDeliveries: -1 }), full({ completedDeliveries: 1.5 }), offers({ acceptanceRateBps: 10001 }),
    offers({ acceptanceRateReason: 'both' }), offers({ acceptanceRateBps: null }),
    full({ onTime: { eligible: 1, onTime: 1, rateBps: null, reason: null } }), full({ deliveryDuration: { samples: 1, averageSeconds: 5, reason: 'both' } }),
    full({ failedDeliveryRate: { value: 0, reason: 'x' } }), full({ rating: { average: 6, count: 1 } }), full({ rating: { average: null, count: 3 } }), full({ rating: { average: 4, count: 0 } }),
    full({ period: { from: 'x', to: '2026-01-10', days: 1 } })]) assert.throws(() => parsePerformance(bad), ApiError);
});
test('asks for Cairo days ending today', () => {
  assert.equal(performanceQuery(7, new Date('2026-01-10T12:00:00Z')), 'from=2026-01-04&to=2026-01-10');
  assert.equal(performanceQuery(30, new Date('2026-01-10T22:30:00Z')), 'from=2025-12-13&to=2026-01-11', 'after 22:00 UTC it is already the next Cairo day');
  assert.equal(performanceQuery(92, new Date('2026-03-31T12:00:00Z')), 'from=2025-12-30&to=2026-03-31');
  assert.deepEqual(performancePresets.map(p => p.days), [7, 30, 92]);
  for (const days of [0, 8, 93, '7']) assert.throws(() => performanceQuery(days), ApiError);
});
test('writes percentages and durations in Arabic', () => {
  assert.equal(percentText(9000), '90%'); assert.equal(percentText(6667), '66.7%'); assert.equal(percentText(0), '0%');
  assert.equal(durationText(20), 'أقل من دقيقة'); assert.equal(durationText(1500), '25 دقيقة'); assert.equal(durationText(3600), 'ساعة'); assert.equal(durationText(5400), 'ساعة و30 دقيقة'); assert.equal(durationText(7200), 'ساعتين'); assert.equal(durationText(7500), 'ساعتين و5 دقايق');
  assert.throws(() => durationText(-1), ApiError);
});
test('shows "مش متاح" with a reason instead of a figure that is not recorded', () => {
  const rows = Object.fromEntries(performanceRows(parsePerformance(full())).map(r => [r.key, r]));
  assert.equal(rows.completed.value, '12'); assert.equal(rows.acceptance.value, '66.7%'); assert.equal(rows.onTime.value, '90%'); assert.match(rows.onTime.note, /9 من 10/);
  assert.equal(rows.duration.value, '25 دقيقة'); assert.equal(rows.rating.value, '4.5 من 5'); assert.equal(rows.failed.value, 'مش متاح');
  const none = Object.fromEntries(performanceRows(parsePerformance(empty())).map(r => [r.key, r]));
  for (const key of ['acceptance', 'onTime', 'duration', 'failed', 'rating']) assert.equal(none[key].value, 'مش متاح', key);
  assert.equal(none.completed.value, '0'); assert.match(none.rating.note, /لسه مفيش/);
});
