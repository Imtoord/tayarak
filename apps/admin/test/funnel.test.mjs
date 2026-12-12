import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'node:test';
import { barWidths, formatBps, funnelInfo, funnelOrder, parseFunnel } from '../src/app/funnel.mjs';
import { ApiError } from '../src/app/web-session.mjs';

const steps = counts => funnelOrder.map((step, i) => ({ step, count: counts[i], conversionBps: i === 0 ? null : counts[i - 1] ? Math.round(counts[i] * 10000 / counts[i - 1]) : null }));
const body = () => ({ region: 'r1', timeZone: 'Africa/Cairo', unit: 'customerDays', period: { from: '2026-07-10', to: '2026-07-11', days: 2 }, previousPeriod: { from: '2026-07-08', to: '2026-07-09', days: 2 },
  steps: steps([16, 7, 5, 2, 2]), previousSteps: steps([0, 0, 0, 0, 0]), overallBps: { current: 1250, previous: null },
  series: [{ date: '2026-07-10', shopViewed: 10, cartAdded: 4, checkoutOpened: 0, orderPlaced: 2, orderDelivered: 1 }, { date: '2026-07-11', shopViewed: 6, cartAdded: 3, checkoutOpened: 5, orderPlaced: 0, orderDelivered: 1 }] });

it('reads the funnel and refuses a broken answer', () => {
  const parsed = parseFunnel(body());
  assert.deepEqual(parsed.steps.map(s => s.count), [16, 7, 5, 2, 2]); assert.equal(parsed.steps[1].conversionBps, 4375); assert.equal(parsed.previousSteps[1].conversionBps, null);
  const broken = [b => { b.unit = 'orders'; }, b => { b.steps.pop(); }, b => { b.steps[0].conversionBps = 5; }, b => { b.steps[1].count = -1; }, b => { b.steps[1].count = 1.5; }, b => { b.series.pop(); },
    b => { b.series[0].date = 'x'; }, b => { b.overallBps.current = 'x'; }, b => { b.steps.reverse(); }, b => { b.period.from = '2026-02-30'; }];
  for (const [n, mutate] of broken.entries()) { const b = body(); mutate(b); assert.throws(() => parseFunnel(b), ApiError, String(n)); }
});

it('shows conversions as percentages and bars against the largest step', () => {
  assert.deepEqual([formatBps(4375), formatBps(10000), formatBps(0), formatBps(3333), formatBps(20000), formatBps(null)], ['43.8%', '100%', '0%', '33.3%', '200%', '—']);
  assert.deepEqual(barWidths(steps([16, 7, 5, 2, 2])), [100, 43.8, 31.3, 12.5, 12.5]);
  assert.deepEqual(barWidths(steps([0, 0, 0, 0, 0])), [0, 0, 0, 0, 0]);
});

it('keeps the step definitions identical to docs/production/METRICS.md', () => {
  const doc = readFileSync(new URL('../../../docs/production/METRICS.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  for (const [key, info] of Object.entries(funnelInfo)) { const section = doc.split(`#### ${key}\n`)[1]?.split('\n#### ')[0]; assert.ok(section, key); assert.ok(section.includes(`Portal text (Arabic): ${info.definition}`), key); }
});

it('never shows a step above 100% of the one before it, and flags it instead (1.0.0 QA B11)', () => {
  const b = body(); b.steps = steps([1, 2, 6, 2, 2]); b.overallBps.current = 20000;
  const parsed = parseFunnel(b);
  assert.deepEqual(parsed.steps.map(s => s.conversionBps), [null, 10000, 10000, 3333, 10000]);
  assert.deepEqual(parsed.steps.map(s => s.aboveEarlier), [false, true, true, false, false]);
  assert.equal(parsed.overallBps.current, 10000); assert.equal(formatBps(parsed.steps[1].conversionBps), '100%');
});
