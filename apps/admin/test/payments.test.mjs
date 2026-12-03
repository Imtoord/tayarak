import assert from 'node:assert/strict';
import { test } from 'node:test';
import { orderCode, parsePayments, paymentStep } from '../src/app/payments.mjs';
import { ApiError } from '../src/app/web-session.mjs';

const row = (change = {}) => ({ id: 'c1', orderId: 'cmabc123xyz', flow: 'RIDER_TO_MERCHANT', amountPiasters: 5000, version: 1, createdAt: '2026-12-03T10:00:00.000Z', shop: 'مخبز', paidBy: 'كريم', canConfirm: false, canAcknowledge: false, acknowledgedByPayee: false, ...change });
const page = (items = [row()], extra = {}) => ({ items, nextBefore: null, simulatedProvider: true, isSandbox: true, ...extra });
test('reads open payments strictly and only from the sandbox', () => {
  assert.equal(parsePayments(page()).items.length, 1);
  for (const bad of [null, page([row({ amountPiasters: 0 })]), page([row({ flow: 'PLATFORM_TO_RIDER' })]), page([row({ canConfirm: 1 })]), page([row({ id: '../x' })]), page([], { isSandbox: false }), page([], { simulatedProvider: undefined })]) assert.throws(() => parsePayments(bad), ApiError);
});
test('names who acts next', () => {
  assert.equal(paymentStep(row()).label, 'مستني المحل يأكد الاستلام'); assert.equal(paymentStep(row({ flow: 'CUSTOMER_TO_RIDER' })).label, 'مستني المندوب يأكد الاستلام');
  assert.equal(paymentStep(row({ flow: 'CUSTOMER_TO_PLATFORM', canAcknowledge: true })).tone, 'danger'); assert.equal(paymentStep(row({ acknowledgedByPayee: true, canConfirm: true })).label, 'جاهز للتأكيد'); assert.equal(paymentStep(row({ acknowledgedByPayee: true })).label, 'محتاج مراجع تاني'); assert.equal(orderCode('cmabc123xyz'), '123XYZ');
});
