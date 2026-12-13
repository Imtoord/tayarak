import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { IllegalInvoice, canRemoveLine, invoiceTransition, mayJoinBasket } from '../../dist/prescriptions/state.js';

const base = { status: 'ISSUED', codeUsedAt: null, codeExpiresAt: new Date(Date.now() + 3600_000), needsPrescription: true, prescriptionKey: 'photo-1' };

describe('A pharmacy invoice entering a basket', () => {
  it('joins the basket when the code is live and the prescription is attached', () => {
    assert.equal(invoiceTransition(base, 'REDEEM'), 'REDEEMED');
    assert.equal(mayJoinBasket(base), true);
  });
  it('refuses a second use of the same code', () => {
    assert.throws(() => invoiceTransition({ ...base, status: 'REDEEMED', codeUsedAt: new Date() }, 'REDEEM'), IllegalInvoice);
    assert.equal(mayJoinBasket({ ...base, status: 'REDEEMED' }), false);
  });
  it('refuses an expired code', () => {
    const expired = { ...base, codeExpiresAt: new Date(Date.now() - 1000) };
    assert.throws(() => invoiceTransition(expired, 'REDEEM'), IllegalInvoice);
    assert.equal(mayJoinBasket(expired), false);
  });
  it('refuses items that need a prescription when none is attached', () => {
    assert.throws(() => invoiceTransition({ ...base, prescriptionKey: null }, 'REDEEM'), IllegalInvoice);
  });
  it('refuses an invoice the pharmacy voided', () => {
    assert.throws(() => invoiceTransition({ ...base, status: 'VOID' }, 'REDEEM'), IllegalInvoice);
  });
  it('lets the customer drop a line before accepting, but not the last one', () => {
    assert.equal(canRemoveLine(3), true);
    assert.equal(canRemoveLine(1), false);
  });
});
