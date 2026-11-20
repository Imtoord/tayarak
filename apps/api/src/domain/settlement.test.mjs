import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateRiderTripSettlement } from './settlement.mjs';

test('platform commission is on the delivery fee only', () => {
  const result = calculateRiderTripSettlement({ deliveryFeePiasters: 6000, commissionBps: 2000 });
  assert.deepEqual(result, { deliveryFeePiasters: 6000, commissionPiasters: 1200, riderNetDeliveryPiasters: 4800 });
});

test('supports zero commission and avoids float rounding', () => {
  assert.equal(calculateRiderTripSettlement({ deliveryFeePiasters: 1234, commissionBps: 0 }).commissionPiasters, 0);
  assert.equal(calculateRiderTripSettlement({ deliveryFeePiasters: 199, commissionBps: 1000 }).commissionPiasters, 19);
});

test('rejects invalid amounts and commission rates', () => {
  for (const value of [-1, 1.5, Number.MAX_SAFE_INTEGER+1]) {
    assert.throws(() => calculateRiderTripSettlement({ deliveryFeePiasters: value, commissionBps: 1500 }));
  }
  for (const value of [-1, 10001, 20.1]) {
    assert.throws(() => calculateRiderTripSettlement({ deliveryFeePiasters: 5000, commissionBps: value }));
  }
});
