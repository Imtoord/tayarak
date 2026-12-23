import assert from 'node:assert/strict';
import { it } from 'node:test';
import { open, service } from './screen.mjs';
import { csv, csvCell, parseSalesReport, pounds, salesCsv } from '../src/app/sales-report.mjs';

const answer = (change = {}) => ({
  from: '2026-12-01', to: '2026-12-07', dayCount: 7, mode: 'LIVE', currency: 'EGP', basis: 'ORDER_DAY_DELIVERED_GOODS',
  totals: { orders: 2, units: 3, goodsPiasters: 4550 },
  branches: [{ branchId: 'b1', branch: 'مخبز النور • المعادي', orders: 2, units: 3, goodsPiasters: 4550 }],
  days: [{ day: '2026-12-07', orders: 2, units: 3, goodsPiasters: 4550 }],
  products: [{ productId: 'p1', name: '=HYPERLINK("http://x","اضغط")', branchId: 'b1', orders: 2, units: 3, goodsPiasters: 4550 }],
  productsTruncated: false, ...change,
});

it('keeps every cell text in a spreadsheet: no formula can run', () => {
  for (const [value, expected] of [['=1+1', `"'=1+1"`], ['+20100', `"'+20100"`], ['-5', `"'-5"`], ['@SUM(A1)', `"'@SUM(A1)"`], ['\tx', `"'\tx"`], ['\rx', `"'\rx"`], ['عيش "بلدي"', '"عيش ""بلدي"""'], [null, '""'], [12, '"12"']]) assert.equal(csvCell(value), expected, String(value));
  assert.ok(csv([['a']]).startsWith('﻿'), 'Excel reads the Arabic as UTF-8');
});

it('writes pounds from whole piasters exactly', () => {
  assert.deepEqual([pounds(0), pounds(5), pounds(4550), pounds(100000001), pounds(-250)], ['0.00', '0.05', '45.50', '1000000.01', '-2.50']);
  assert.throws(() => pounds(1.5)); assert.throws(() => pounds(Number.MAX_SAFE_INTEGER + 2));
});

it('reads the report and refuses anything unexpected', () => {
  const report = parseSalesReport(answer());
  assert.equal(report.totals.goodsPiasters, 4550);
  for (const bad of [answer({ currency: 'USD' }), answer({ mode: 'REAL' }), answer({ totals: { orders: -1, units: 0, goodsPiasters: 0 } }), answer({ days: [{ day: 'x', orders: 1.5, units: 0, goodsPiasters: 0 }] }), null]) assert.throws(() => parseSalesReport(bad));
});

it('downloads products, days and the total, with the product name kept as text', () => {
  const file = salesCsv(parseSalesReport(answer()));
  assert.ok(file.includes(`"'=HYPERLINK(""http://x"",""اضغط"")","مخبز النور • المعادي","2","3","45.50"`));
  assert.ok(file.includes('"2026-12-07","2","3","45.50"'));
  assert.ok(file.includes('"الإجمالي","2","3","45.50"'));
  assert.ok(file.includes('طلبات حقيقية'));
  assert.ok(salesCsv(parseSalesReport(answer({ mode: 'SANDBOX' }))).includes('طلبات تجريبية'));
});

it('downloads categories, branches, returns and refunds apart, and the region fees and commission apart again', async () => {
  const { presetRange } = await import('../src/app/sales-report.mjs');
  const report = parseSalesReport(answer({
    regionId: 'g1', categories: [{ category: 'مخبوزات', orders: 1, units: 2, goodsPiasters: 3000 }, { category: '', orders: 1, units: 1, goodsPiasters: 1550 }],
    returns: { requested: { cases: 1, goodsPiasters: 1500 }, approved: { cases: 0, goodsPiasters: 0 }, received: { cases: 0, goodsPiasters: 0 }, refused: { cases: 0, goodsPiasters: 0 } },
    refunds: { rows: 1, refundedPiasters: 700 }, delivery: { orders: 2, deliveryFeesPiasters: 6000, commissionPiasters: 1200 },
  }));
  const file = salesCsv(report);
  assert.ok(file.includes('"مخبوزات","1","2","30.00"'));
  assert.ok(file.includes('"من غير قسم","1","1","15.50"'));
  assert.ok(file.includes('"مرتجعات مستنية قرار","1","15.00"'));
  assert.ok(file.includes('"فلوس رجّعها المحل للمندوب","1","7.00"'));
  assert.ok(file.includes('"رسوم التوصيل (للمندوب)","2","60.00"'));
  assert.ok(file.includes('"عمولة طيارك من الرسوم","2","12.00"'));
  assert.ok(file.includes('"الإجمالي","2","3","45.50"'), 'the goods total is not changed by returns, fees or commission');
  assert.ok(!salesCsv(parseSalesReport(answer())).includes('رسوم التوصيل (للمندوب)'), 'the shop file has no fees or commission');
  assert.throws(() => parseSalesReport(answer({ refunds: { rows: 1, refundedPiasters: -5 } })));
  // Periods in Cairo time: at 23:30 UTC on 31 December it is already 1 January in Cairo.
  const now = new Date('2026-12-31T23:30:00Z');
  assert.deepEqual(presetRange('day', now), { from: '2027-01-01', to: '2027-01-01' });
  assert.deepEqual(presetRange('week', now), { from: '2026-12-26', to: '2027-01-01' });
  assert.deepEqual(presetRange('month', now), { from: '2027-01-01', to: '2027-01-01' });
  assert.deepEqual(presetRange('lastMonth', now), { from: '2026-12-01', to: '2026-12-31' });
  assert.deepEqual(presetRange('lastMonth', new Date('2026-03-10T10:00:00Z')), { from: '2026-02-01', to: '2026-02-28' });
});

const none = { cases: 0, goodsPiasters: 0 }, full = change => answer({ regionId: 'g1', categories: [{ category: 'مخبوزات', orders: 2, units: 3, goodsPiasters: 4550 }], returns: { requested: none, approved: none, received: none, refused: none }, refunds: { rows: 0, refundedPiasters: 0 }, delivery: null, ...change });
it('opens on the last seven days; one branch, one section and one day are not repeated under the totals', async () => {
  const session = service(() => full(), 'MERCHANT'), screen = await open('app/merchant/sales/page.tsx', { session });
  const { presetRange } = await import('../src/app/sales-report.mjs'), week = presetRange('week');
  assert.deepEqual(session.calls.map(c => c.path), [`merchant/sales-report?from=${week.from}&to=${week.to}`]);
  assert.match(screen.words(), /حسب المنتج/); assert.doesNotMatch(screen.words(), /حسب القسم|حسب الفرع|حسب اليوم/); assert.doesNotMatch(screen.words(), /من يوم/, 'no dates until they are asked for');
  screen.close();
});
it('another period asks for its two days, demo orders say so, and a chosen branch is read at once', async () => {
  const two = [{ branchId: 'b1', branch: 'مخبز النور • مخبز النور - المعادي', orders: 1, units: 1, goodsPiasters: 1000 }, { branchId: 'b2', branch: 'مخبز النور • الدقي', orders: 1, units: 2, goodsPiasters: 3550 }];
  const session = service(() => full({ branches: two }), 'MERCHANT'), screen = await open('app/merchant/sales/page.tsx', { session });
  assert.match(screen.words(), /حسب الفرع/); assert.doesNotMatch(screen.words(), /مخبز النور • مخبز النور/);
  await screen.type('الفرع', 'b2'); assert.match(session.calls.at(-1).path, /&branchId=b2$/);
  await screen.press('فترة تانية'); await screen.type('من يوم', '2026-12-01'); await screen.type('لحد يوم', '2026-12-05');
  const box = screen.all().find(n => n.type === 'input' && n.props.type === 'checkbox'); box.props.onChange({ target: { checked: true } }); await screen.settle();
  await screen.press('اعرض'); assert.equal(session.calls.at(-1).path, 'merchant/sales-report?from=2026-12-01&to=2026-12-05&mode=SANDBOX&branchId=b2');
  assert.match(screen.words(), /ظاهر الطلبات التجريبية بس/); screen.close();
});
