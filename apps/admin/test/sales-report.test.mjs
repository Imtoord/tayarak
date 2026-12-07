import assert from 'node:assert/strict';
import { it } from 'node:test';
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
