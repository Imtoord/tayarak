import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canConfirmCharge, canDecideFault, canReimburse, parseMoneyQueue, poundsToPiasters } from '../src/app/money-gaps.mjs';

// The finance desk for money after delivery (owner decisions D4 and D19). The API enforces every rule; these checks only
// hide buttons that would be refused.
test('reads the money queue and refuses a malformed amount', () => {
  const q = parseMoneyQueue({ faultsToDecide: [{ id: 'f', feePiasters: 1100, riderName: 'Synthetic', state: 'REQUESTED', requestedById: 'a' }], feeRefundsToPay: [], refusalsToReimburse: [{ id: 'r', receiptPiasters: 15000 }], unconfirmedChargePayments: [] });
  assert.equal(q.faultsToDecide[0].feePiasters, 1100);
  assert.throws(() => parseMoneyQueue({ faultsToDecide: [{ feePiasters: -1 }], feeRefundsToPay: [], refusalsToReimburse: [], unconfirmedChargePayments: [] }));
  assert.throws(() => parseMoneyQueue({ faultsToDecide: [] }));
});

test('turns pounds into whole piasters, never a float', () => {
  assert.equal(poundsToPiasters('12.5'), 1250);
  assert.equal(poundsToPiasters('11'), 1100);
  assert.equal(poundsToPiasters('0.07'), 7);
  for (const bad of ['', '0', '-5', '1.234', 'abc', '1e3']) assert.equal(poundsToPiasters(bad), null, bad);
});

test('two people: never decide your own request, pay back your own refusal, or confirm your own payment', () => {
  assert.equal(canDecideFault({ state: 'REQUESTED', requestedById: 'a' }, 'a'), false);
  assert.equal(canDecideFault({ state: 'REQUESTED', requestedById: 'a' }, 'b'), true);
  assert.equal(canDecideFault({ state: 'APPROVED', requestedById: 'a' }, 'b'), false);
  assert.equal(canReimburse({ reimbursement: null, decidedById: 'a' }, 'a'), false);
  assert.equal(canReimburse({ reimbursement: null, decidedById: 'a' }, 'b'), true);
  assert.equal(canReimburse({ reimbursement: { entryId: 'e' }, decidedById: 'a' }, 'b'), false);
  assert.equal(canConfirmCharge({ actorId: 'a' }, 'a'), false);
});
