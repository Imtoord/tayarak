import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'node:test';
import { auditLabels, cairoDay, entityLabels, changePercent, changeText, chartScale, formatCount, formatEgp, formatPounds, metricInfo, metricOrder, niceMax, parseAudit, parseDay, parseMetrics, presetRange, rangeProblem, unavailableReasons } from '../src/app/insights.mjs';
import { ApiError } from '../src/app/web-session.mjs';

it('finds the Cairo calendar day, also just after Cairo midnight in summer and winter', () => {
  assert.equal(cairoDay(new Date('2026-07-10T20:59:59Z')), '2026-07-10'); assert.equal(cairoDay(new Date('2026-07-10T21:00:00Z')), '2026-07-11');
  assert.equal(cairoDay(new Date('2026-01-10T21:59:59Z')), '2026-01-10'); assert.equal(cairoDay(new Date('2026-01-10T22:00:00Z')), '2026-01-11');
});
it('builds preset ranges ending today and validates custom ranges', () => {
  assert.deepEqual(presetRange('today', '2026-03-05'), { from: '2026-03-05', to: '2026-03-05' });
  assert.deepEqual(presetRange('week', '2026-03-05'), { from: '2026-02-27', to: '2026-03-05' });
  assert.deepEqual(presetRange('month30', '2026-03-05'), { from: '2026-02-04', to: '2026-03-05' });
  assert.deepEqual(presetRange('month', '2026-03-05'), { from: '2026-03-01', to: '2026-03-05' });
  assert.deepEqual(presetRange('custom', '2026-03-05', { from: '2026-01-01', to: '2026-01-09' }), { from: '2026-01-01', to: '2026-01-09' });
  assert.equal(parseDay('2026-02-30'), null); assert.equal(parseDay('2026-2-3'), null); assert.notEqual(parseDay('2028-02-29'), null);
  assert.equal(rangeProblem('2026-01-01', '2026-04-02'), null); assert.match(rangeProblem('2026-01-01', '2026-04-03'), /92/);
  assert.ok(rangeProblem('2026-03-02', '2026-03-01')); assert.ok(rangeProblem('', '2026-03-01')); assert.ok(rangeProblem('2026-13-01', '2026-03-01'));
});
it('formats piasters as pounds exactly, including strings beyond the safe integer range', () => {
  assert.equal(formatEgp(0), '0 ج.م'); assert.equal(formatEgp(5), '0.05 ج.م'); assert.equal(formatEgp(12345), '123.45 ج.م'); assert.equal(formatEgp(100000000), '1,000,000 ج.م');
  assert.equal(formatEgp('900719925474099312345'), '9,007,199,254,740,993,123.45 ج.م');
  assert.equal(formatPounds(12345), '123.45'); assert.equal(formatPounds(-2002000), '-20,020'); assert.equal(formatPounds(0), '0');
  for (const value of [1.5, 'x', null, 2 ** 60]) assert.throws(() => formatEgp(value), ApiError);
  assert.equal(formatCount(1234567), '1,234,567');
});
it('describes the change against the previous period', () => {
  assert.deepEqual(changePercent(150, 100), { kind: 'up', pct: 50 }); assert.deepEqual(changePercent(1, 3), { kind: 'down', pct: 66.7 });
  assert.deepEqual(changePercent(5, 5), { kind: 'flat', pct: 0 }); assert.deepEqual(changePercent(0, 0), { kind: 'flat', pct: 0 });
  assert.deepEqual(changePercent(4, 0), { kind: 'new', pct: null }); assert.deepEqual(changePercent(0, 4), { kind: 'down', pct: 100 });
  assert.deepEqual(changePercent(null, 4), { kind: 'none', pct: null });
  assert.equal(changeText(changePercent(150, 100)), 'زيادة 50%'); assert.equal(changeText(changePercent(1, 3)), 'نقص 66.7%'); assert.equal(changeText({ kind: 'new', pct: null }), 'مفيش رقم قبل كده للمقارنة');
});
it('scales bars to a rounded maximum, flat for zero, side by side per day', () => {
  assert.deepEqual([0, 0.3, 1, 1.5, 7, 80, 1234].map(niceMax), [1, 0.5, 1, 2, 10, 100, 2000]);
  const chart = chartScale([[0, 5, 10], [1, 1, 1]], { width: 100, height: 60, left: 0, right: 0, top: 10, bottom: 0 });
  assert.equal(chart.max, 10); assert.equal(chart.baseline, 60); assert.equal(chart.bars[0][0].height, 0); assert.equal(chart.bars[0][2].height, 50); assert.equal(chart.bars[0][2].y, 10);
  assert.ok(chart.bars[1][0].x > chart.bars[0][0].x); assert.ok(chart.bars.flat().every(bar => bar.x >= 0 && bar.x + bar.width <= 100 && bar.y >= 10));
  assert.equal(chartScale([[]]).bars[0].length, 0); assert.equal(chartScale([['9007199254740993']]).bars[0].length, 1);
});
const day = date => ({ date, ordersPlaced: 1, ordersDelivered: 0, ordersCancelled: 0, grossMerchandiseValuePiasters: 0, deliveryFeesPiasters: '99999999999999999999', commissionAccruedPiasters: 0, commissionCollectedPiasters: 0 });
const body = () => ({ period: { from: '2026-07-10', to: '2026-07-10', days: 1 }, previousPeriod: { from: '2026-07-09', to: '2026-07-09', days: 1 }, series: { current: [day('2026-07-10')], previous: [day('2026-07-09')] },
  metrics: Object.fromEntries(metricOrder.map(key => [key, { definition: key, unit: /Value|Fees|Accrued|Collected/.test(key) ? 'piasters' : 'count', current: 1, previous: 0 }])) });
it('checks the metrics response shape and keeps unavailable reasons', () => {
  const ok = body(); ok.metrics.cancellationReasons = { definition: 'cancellationReasons', unit: 'count', current: null, previous: null, unavailable: 'FREE_TEXT_ONLY' };
  const parsed = parseMetrics(ok); assert.equal(parsed.metrics.cancellationReasons.unavailable, 'FREE_TEXT_ONLY'); assert.equal(parsed.metrics.ordersPlaced.unavailable, null);
  const broken = [b => delete b.metrics.ordersPlaced, b => { b.metrics.ordersPlaced.definition = 'other'; }, b => { b.metrics.ordersPlaced.current = -1; }, b => { b.metrics.deliveryFees.current = 1.5; }, b => { b.metrics.ordersPlaced.current = null; }, b => { b.metrics.ordersPlaced.unavailable = 'MADE_UP'; }, b => { b.series.current = []; }, b => { b.series.current[0].date = 'x'; }, b => { b.period.from = '2026-02-30'; }, b => { b.metrics.deliveryFees.unit = 'count'; }];
  for (const [n, mutate] of broken.entries()) { const b = body(); mutate(b); assert.throws(() => parseMetrics(b), ApiError, String(n)); }
  assert.throws(() => parseMetrics(null), ApiError);
});
it('keeps the definition texts identical to docs/production/METRICS.md', () => {
  const doc = readFileSync(new URL('../../../docs/production/METRICS.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  for (const [key, info] of Object.entries(metricInfo)) { const section = doc.split(`### ${key}\n`)[1]?.split('\n### ')[0]; assert.ok(section, key); assert.ok(section.includes(`Portal text (Arabic): ${info.definition}`), key); }
  for (const [code, text] of Object.entries(unavailableReasons)) assert.ok(doc.includes(`| \`${code}\` | ${text} |`), code);
});
it('names every event and record the service lets an auditor filter on, and every kind of record those events are about', () => {
  const read = file => readFileSync(new URL(`../../api/src/management/${file}`, import.meta.url), 'utf8'), names = text => [...text.matchAll(/'([A-Za-z_]+)'/g)].map(m => m[1]);
  const listed = [...names(read('overview.ts').match(/export const actions = \[([^\]]+)\]/)[1]), ...names(read('audit-explorer.ts').match(/explorerActions = \[([^\]]+)\]/)[1])];
  const entities = names(read('audit-explorer.ts').match(/explorerEntities = \[([^\]]+)\]/)[1]);
  assert.ok(listed.length > 40 && entities.includes('HomeBanner'));
  assert.deepEqual(listed.filter(action => !auditLabels[action]), []);
  // A report and a cancellation are not filters, but CHAT_REPORT_REVIEWED and SANDBOX_CANCELLATION_RESOLVED are written on them.
  assert.deepEqual([...entities, 'ChatReport', 'PharmacyChatReport', 'CancellationRequest'].filter(kind => !entityLabels[kind]), []);
});
it('checks the audit page and has a label for every allowlisted action it knows', () => {
  const row = { id: 'a1', action: 'BRANCH_UPDATED', entityKind: 'VendorBranch', entityId: 'b1', actorId: 'u1', actorName: 'س', actorRole: 'ADMIN', reason: null, createdAt: '2026-07-10T10:00:00.000Z' };
  const page = parseAudit({ items: [row], nextBefore: null, actions: ['BRANCH_UPDATED'], entities: ['VendorBranch'] }); assert.equal(page.items[0].reason, null); assert.equal(auditLabels.BRANCH_UPDATED, 'تعديل فرع');
  for (const bad of [null, { items: [{ ...row, createdAt: 'x' }], nextBefore: null, actions: [], entities: [] }, { items: [{ ...row, reason: 5 }], nextBefore: null, actions: [], entities: [] }, { items: [], nextBefore: 7, actions: [], entities: [] }, { items: [] }]) assert.throws(() => parseAudit(bad), ApiError);
});
