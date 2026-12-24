import assert from 'node:assert/strict';
import { test } from 'node:test';
import { liveStatementTotals, statementMove } from '../src/app/live-shop-totals.mjs';
import { open, service } from './screen.mjs';

const branch = (change = {}) => ({ branchId: 'b1', label: 'فرع', paidPiasters: 10000, refundedPiasters: 2000, refundedToCustomersPiasters: 0, netPiasters: 8000, unanswered: 1, disputed: 0, ...change });

test('the shop statement tiles add the branches up and keep paid and refunded apart', () => {
  assert.deepEqual(liveStatementTotals([branch(), branch({ paidPiasters: 5000, refundedPiasters: 0, netPiasters: 5000, unanswered: 0, disputed: 2 })]), { paidPiasters: 15000, refundedPiasters: 2000, refundedToCustomersPiasters: 0, netPiasters: 13000, unanswered: 1, disputed: 2 });
  assert.deepEqual(liveStatementTotals([]), { paidPiasters: 0, refundedPiasters: 0, refundedToCustomersPiasters: 0, netPiasters: 0, unanswered: 0, disputed: 0 });
});
test('money given back to customers is its own figure, so the figures explain the net, below zero too', () => {
  const totals = liveStatementTotals([branch({ refundedToCustomersPiasters: 1000, netPiasters: 7000 }), branch({ paidPiasters: 0, refundedPiasters: 9000, refundedToCustomersPiasters: 500, netPiasters: -9500 })]);
  assert.equal(totals.refundedToCustomersPiasters, 1500); assert.equal(totals.netPiasters, -2500);
  assert.equal(totals.paidPiasters - totals.refundedPiasters - totals.refundedToCustomersPiasters, totals.netPiasters);
});
test('a row says who the money went to and who still has to answer', () => {
  const said = (kind, change = {}) => { const { label, state } = statementMove({ kind, answer: null, reversed: false, ...change }); return [label, state?.label ?? null]; };
  assert.deepEqual(said('MERCHANT_GOODS_PAYMENT'), ['المندوب دفع', null]);
  assert.deepEqual(said('MERCHANT_GOODS_REFUND'), ['رجّعت للمندوب', 'مستني تأكيدك']);
  assert.deepEqual(said('SHOP_CUSTOMER_REFUND'), ['رجّعت للعميل (مرتجع)', 'مستني تأكيد العميل'], 'the shop cannot answer its own refund to a customer');
  assert.deepEqual(said('SHOP_CUSTOMER_REFUND', { answer: 'CONFIRMED' }), ['رجّعت للعميل (مرتجع)', 'اتأكد']);
  assert.deepEqual(said('SHOP_CUSTOMER_REFUND', { answer: 'DISPUTED' })[1], 'معترض عليه');
  assert.deepEqual(said('MERCHANT_GOODS_REFUND', { answer: 'DISPUTED', reversed: true })[1], 'قيد ملغي');
});
test('the statement opens on a day the shop gave back more than it received', async () => {
  const day = { ...branch({ paidPiasters: 0, refundedPiasters: 1500, refundedToCustomersPiasters: 500, netPiasters: -2000, unanswered: 0 }) };
  const rows = [{ id: 'e1', kind: 'SHOP_CUSTOMER_REFUND', amountPiasters: 500, orderId: 'cxyzabc123456', branchLabel: 'فرع', occurredAt: '2026-12-20T10:00:00.000Z', answer: null, reversed: false }];
  const screen = await open('app/live-shop-statement.tsx', { session: service(() => ({ from: '2026-12-20', to: '2026-12-20', branches: [day, { ...day, branchId: 'b2' }], rows }), 'MERCHANT') });
  assert.match(screen.words(), /رجّعت لمندوبين 30\.00 ج\.م رجّعت لعملاء 10\.00 ج\.م الصافي \u2066-40\.00\u2069 ج\.م/);
  assert.match(screen.words(), /5\.00 ج\.م \u2066-20\.00\u2069 ج\.م/, 'each branch too');
  assert.match(screen.words(), /رجّعت للعميل \(مرتجع\) 5\.00 ج\.م مستني تأكيد العميل/);
  screen.close();
});
test('a period that is too long or the wrong way round says why before anything is sent, and the figures stay', async () => {
  const session = service(() => ({ from: '2026-12-24', to: '2026-12-24', branches: [branch()], rows: [] }), 'MERCHANT'), screen = await open('app/live-shop-statement.tsx', { session });
  const rule = /اختار من يوم لـ 92 يوم، والبداية قبل النهاية\./, choose = async (from, to) => { await screen.type('من', from); await screen.type('لحد', to); };
  await screen.press('فترة تانية'); assert.doesNotMatch(screen.words(), rule);
  for (const period of [['2026-09-01', '2026-12-24'], ['2026-09-23', '2026-12-24'], ['2026-12-24', '2026-12-01'], ['', '2026-12-24']]) {
    await choose(...period); assert.equal(screen.button('اعرض').props.disabled, true, period.join()); assert.match(screen.words(), rule);
    assert.ok(screen.all().some(node => node.props.id === screen.field('من').props['aria-describedby']), 'the date fields name the reason');
  }
  assert.equal(session.calls.length, 1); assert.match(screen.words(), /المندوبين دفعولك 100\.00 ج\.م/);
  await choose('2026-09-24', '2026-12-24'); assert.doesNotMatch(screen.words(), rule); await screen.press('اعرض');
  assert.equal(session.calls[1].path, 'live/merchant/statement?from=2026-09-24&to=2026-12-24', '92 days, both of them included');
  screen.close();
});
test('a branch without whole numbers is refused, not shown as a total', () => {
  assert.throws(() => liveStatementTotals([branch({ paidPiasters: 10.5 })]));
  assert.throws(() => liveStatementTotals([branch({ netPiasters: undefined })]));
});
