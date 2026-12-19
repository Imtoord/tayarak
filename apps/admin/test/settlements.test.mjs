import assert from 'node:assert/strict';
import { it } from 'node:test';
import { RecoveryCommands } from '../src/app/recovery.mjs';
import { adjustmentCommand, adjustmentReasons, answerCommand, answerForms, cairoRange, closeCommand, eventLabels, noTransfer, ordersText, parseDetail, parseDue, parseGoods, parseReport, parseSettlement, parseSettlementPage, settlementFigures, waitingPayment, pounds, reasonLabels, settlementStates, shopsText } from '../src/app/settlements.mjs';
import { ApiError } from '../src/app/web-session.mjs';

const flags = { isSandbox: true, realMoneyMoved: false, payoutCreated: false, providerRequestSent: false };
const money = { deliveryFeePiasters: 10000, commissionPiasters: 2000, riderEarningsPiasters: 8000, goodsPiasters: 50000 };
const event = (version, kind, change = {}) => ({ version, kind, answersVersion: null, amountPiasters: null, reason: null, note: null, byMe: false, open: false, actions: [], occurredAtCairo: 'x', ...change });
const row = (change = {}) => ({ id: 's1', riderId: 'r1', riderName: 'مندوب', vehicleType: 'TUKTUK', cycle: 'WEEKLY', closeKind: 'SCHEDULED', version: 1, deliveries: 2, ...money, adjustmentsPiasters: 0, paidPiasters: 0, balancePiasters: 2000, waitingPiasters: 0, state: 'DUE', actions: [], events: [event(1, 'CLOSED')], ...flags, ...change });
const branch = (change = {}) => ({ branchId: 'b1', vendorName: 'محل', branchLabel: 'فرع', orders: 1, goodsPiasters: 900, receivedPiasters: 400, duePiasters: 500, reconciliationHold: false, returnedPiasters: 0, openReturns: 0, ...change });

it('refuses a statement whose numbers, history or safety flags do not agree', () => {
  assert.equal(parseSettlement(row()).balancePiasters, 2000);
  assert.equal(parseSettlement(row({ adjustmentsPiasters: -2500, balancePiasters: -500, state: 'RIDER_CREDIT' })).state, 'RIDER_CREDIT');
  for (const bad of [{ realMoneyMoved: true }, { payoutCreated: true }, { providerRequestSent: true }, { isSandbox: false }, { balancePiasters: 1999 }, { riderEarningsPiasters: 8001 }, { commissionPiasters: 10001, riderEarningsPiasters: -1 }, { paidPiasters: -1, balancePiasters: 2001 }, { state: 'PAID_OUT' }, { vehicleType: 'PLANE' }, { version: 2 }, { events: [] }, { events: [event(1, 'RIDER_DISPUTED')] }, { events: [event(1, 'CLOSED', { answersVersion: 1 })] }, { id: '../x' }])
    assert.throws(() => parseSettlement(row(bad)), ApiError, JSON.stringify(bad));
  assert.throws(() => parseSettlementPage({ items: [row()], nextBefore: 4, ...flags }), ApiError);
  assert.equal(parseSettlementPage({ items: [row()], nextBefore: null, ...flags }).items.length, 1);
});
it('checks each delivery line, the running accounts and the merchant goods figures', () => {
  const line = { deliveryId: 'd1', orderId: 'o1', vendorCount: 30, ...money };
  assert.equal(parseDetail({ settlement: row(), lines: [line], nextAfter: null, ...flags }).lines[0].vendorCount, 30);
  assert.throws(() => parseDetail({ settlement: row(), lines: [{ ...line, riderEarningsPiasters: 1 }], nextAfter: null, ...flags }), ApiError);
  const due = { riderId: 'r1', cycle: 'MONTHLY', vehicleType: 'CAR', periodEnded: true, deliveries: 1, ...money };
  assert.equal(parseDue({ items: [due], truncated: false, canClose: true, ...flags }).items.length, 1);
  assert.throws(() => parseDue({ items: [{ ...due, periodEnded: 1 }], truncated: false, canClose: true, ...flags }), ApiError);
  assert.equal(parseGoods({ branches: [branch(), branch({ reconciliationHold: true, receivedPiasters: null, duePiasters: null })], ...flags }).branches.length, 2);
  for (const bad of [{ duePiasters: 900 }, { reconciliationHold: true }, { openReturns: -1 }]) assert.throws(() => parseGoods({ branches: [branch(bad)], ...flags }), ApiError, JSON.stringify(bad));
});
it('refuses a period report whose vehicles do not add up to its totals', () => {
  const vehicle = vehicleType => ({ vehicleType, deliveries: 1, vendorOrders: 4, countedInStatements: 0, ...money });
  const report = { branches: [], vehicles: [vehicle('CAR'), vehicle('BICYCLE')], totals: { deliveries: 2, vendorOrders: 8, countedInStatements: 0, cancelledOrders: 1, deliveryFeePiasters: 20000, commissionPiasters: 4000, riderEarningsPiasters: 16000, goodsPiasters: 100000 }, statements: { commissionDuePiasters: 4000, riderCreditPiasters: 0 }, ...flags };
  assert.equal(parseReport(report).totals.deliveries, 2);
  assert.throws(() => parseReport({ ...report, vehicles: [vehicle('CAR')] }), ApiError);
  assert.throws(() => parseReport({ ...report, statements: {} }), ApiError);
});
it('shows signed pounds, including totals above one stored amount', () => {
  const plain = value => pounds(value).replace(/[⁦⁩]/g, '');
  assert.equal(plain(0), '0.00 ج.م'); assert.equal(plain(-5), '-0.05 ج.م'); assert.equal(plain(9_000_000_001), '90000000.01 ج.م'); assert.equal(pounds(-5), '⁦-0.05⁩ ج.م');
  assert.deepEqual([1, 2, 3, 10, 11, 30, 103].map(ordersText), ['طلب واحد', 'طلبين', '3 طلبات', '10 طلبات', '11 طلب', '30 طلب', '103 طلبات']); assert.equal(shopsText(4), '4 محلات'); assert.throws(() => pounds(1.5), ApiError);
});
it('sends exactly what the person reviewed', () => {
  const due = { riderId: 'r1', periodEnded: false, deliveries: 3, commissionPiasters: 700 };
  assert.deepEqual(closeCommand(due, 'سبب'), { riderId: 'r1', closeKind: 'EARLY', expectedDeliveries: 3, expectedCommissionPiasters: 700, note: 'سبب', confirm: true });
  assert.deepEqual(closeCommand({ ...due, periodEnded: true }, ''), { riderId: 'r1', closeKind: 'SCHEDULED', expectedDeliveries: 3, expectedCommissionPiasters: 700, confirm: true });
  const change = { amount: '٥٫٥', reason: 'WRONG_FEE', note: 'x' };
  assert.equal(adjustmentCommand(row(), { ...change, direction: 'LESS' }).amountPiasters, -550); assert.equal(adjustmentCommand(row(), { ...change, direction: 'MORE' }).amountPiasters, 550);
  for (const bad of [{ direction: '', amount: '1' }, { direction: 'LESS', amount: '-1' }, { direction: 'LESS', amount: '0' }]) assert.throws(() => adjustmentCommand(row(), { ...change, ...bad }), ApiError);
  // The confirmed amount comes from the declaration on the server, never from this form.
  assert.deepEqual(answerCommand(row({ version: 4 }), { version: 3 }, 'PAYMENT_CONFIRMED', ''), { expectedVersion: 4, action: 'PAYMENT_CONFIRMED', answersVersion: 3, confirm: true });
});
it('refuses a command answer that claims a payout', async () => {
  const session = reply => ({ revision: 1, request: async () => reply });
  await new RecoveryCommands(session({ ...flags }), undefined, noTransfer).send('a', {});
  await assert.rejects(new RecoveryCommands(session({ ...flags, payoutCreated: true }), undefined, noTransfer).send('a', {}), ApiError);
});
it('uses Cairo days and has Arabic wording for every value', () => {
  assert.deepEqual(cairoRange(6, new Date('2026-12-02T22:30:00Z')), { from: '2026-11-27', to: '2026-12-03' });
  assert.deepEqual(cairoRange(0, new Date('2026-07-01T20:59:00Z')), { from: '2026-07-01', to: '2026-07-01' });
  for (const map of [settlementStates, reasonLabels, eventLabels, answerForms]) for (const value of Object.values(map)) assert.match(value.label ?? value, /[؀-ۿ]/);
  for (const name of [...Object.keys(answerForms)]) assert.ok(eventLabels[name]); for (const name of adjustmentReasons) assert.ok(reasonLabels[name]);
});

it('finds the declared payment the reader may answer, and sums the tiles from the shown rows only', () => {
  const declared = event(2, 'RIDER_DECLARED_PAYMENT', { amountPiasters: 1500, open: true, actions: ['PAYMENT_CONFIRMED', 'PAYMENT_REJECTED'] });
  const waiting = row({ version: 2, waitingPiasters: 1500, state: 'IN_REVIEW', events: [event(1, 'CLOSED'), declared] });
  assert.equal(waitingPayment(waiting), declared);
  assert.equal(waitingPayment(row()), null);
  // Declared by a Rider but not answerable by this reader (no actions), or already answered: nothing to press.
  assert.equal(waitingPayment(row({ version: 2, events: [event(1, 'CLOSED'), { ...declared, actions: [] }] })), null);
  assert.equal(waitingPayment(row({ version: 2, events: [event(1, 'CLOSED'), { ...declared, open: false }] })), null);
  const credit = row({ adjustmentsPiasters: -2500, balancePiasters: -500, state: 'RIDER_CREDIT' }), disputed = row({ state: 'DISPUTED' });
  assert.deepEqual(settlementFigures([{ commissionPiasters: 300 }, { commissionPiasters: 450 }], [waiting, credit, disputed]), { runningCommissionPiasters: 750, waitingPiasters: 1500, owedPiasters: 4000, disputes: 1 });
  assert.deepEqual(settlementFigures(null, null), { runningCommissionPiasters: null, waitingPiasters: null, owedPiasters: null, disputes: null });
});
