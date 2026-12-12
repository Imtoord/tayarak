import assert from 'node:assert/strict';
import { it } from 'node:test';
import { parseRiderStatement, riderStatementCsv, riderStatementFileName, riderStatementHtml, statementLines } from '../src/app/rider-statement.mjs';

// What GET /api/live/rider/statement answers (synthetic numbers): the summary leaves the reversed payment out.
const answer = (change = {}) => ({
  riderId: 'r1', currency: 'EGP', period: 'WEEK', periodStart: '2026-12-04T22:00:00.000Z', periodEnd: '2026-12-11T22:00:00.000Z',
  summary: { trips: 2, goodsCollectedPiasters: 45000, feesCollectedPiasters: 6000, cashCollectedPiasters: 51000, goodsPaidToShopsPiasters: 45000, goodsRefundedByShopsPiasters: 0, commissionAccruedPiasters: 1200, commissionPaidPiasters: 0 },
  position: { net_cash_piasters: 4800, commission_outstanding_piasters: 1200 },
  rows: [
    { id: 'e1', kind: 'CUSTOMER_FEE_COLLECTION', amountPiasters: 3000, orderId: 'o1', evidenceReference: null, recordedAt: '2026-12-05T10:00:00.000Z', acknowledgement: null, reversedBy: null },
    { id: 'e2', kind: 'RIDER_COMMISSION_PAYMENT', amountPiasters: 1200, orderId: null, evidenceReference: '=cmd|"/c calc"!A1', recordedAt: '2026-12-06T10:00:00.000Z', acknowledgement: { answer: 'CONFIRMED' }, reversedBy: { id: 'e3' } },
  ],
  ...change,
});

it('shows the same numbers on the screen and in both files', () => {
  const s = parseRiderStatement(answer());
  const lines = Object.fromEntries(statementLines(s));
  assert.equal(lines['عدد المشاوير'], '2');
  assert.equal(lines['إجمالي الكاش اللي اتحصّل'], '510.00');
  assert.equal(lines['عمولة اتحسبت عليك'], '12.00');
  assert.equal(lines['عمولة لسه عليك (كل الفترات)'], '12.00');
  const file = riderStatementCsv(s);
  assert.ok(file.startsWith('﻿'));
  assert.ok(file.includes('"إجمالي الكاش اللي اتحصّل","510.00"'));
  assert.ok(file.includes('"2026-12-05 12:00"'), 'Cairo time');
  assert.ok(file.includes(`"'=cmd|""/c calc""!A1"`), 'a typed reference never runs as a formula');
  assert.ok(file.includes('"نعم"'), 'the reversed row is marked');
});

it('escapes everything in the printable page and loads nothing from outside', () => {
  const page = riderStatementHtml(parseRiderStatement(answer({ rows: [{ ...answer().rows[0], evidenceReference: '<script>alert(1)</script>' }] })));
  assert.ok(!page.includes('<script>'));
  assert.ok(page.includes('&lt;script&gt;'));
  assert.match(page, /default-src 'none'/);
  assert.ok(page.includes('510.00'));
});

it('refuses an answer without the summary or with bad amounts', () => {
  for (const bad of [answer({ summary: undefined }), answer({ currency: 'USD' }), answer({ summary: { ...answer().summary, trips: -1 } }), answer({ rows: [{ ...answer().rows[0], amountPiasters: 1.5 }] }), null]) assert.throws(() => parseRiderStatement(bad));
});

it('names the file with the Cairo day the week starts on, not the UTC day before (1.0.0 QA B12)', () => {
  assert.equal(riderStatementFileName({ periodStart: '2026-12-11T22:00:00.000Z' }, 'csv'), 'tayarak-rider-statement-2026-12-12.csv');
  assert.equal(riderStatementFileName({ periodStart: '2026-07-10T21:00:00.000Z' }, 'html'), 'tayarak-rider-statement-2026-07-11.html', 'summer time');
});
