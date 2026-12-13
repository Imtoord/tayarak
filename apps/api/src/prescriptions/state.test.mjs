import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { IllegalTransition, createsOrder, mayDispatch, transition } from '../../dist/prescriptions/state.js';

describe('A prescription request becoming an order', () => {
  it('goes from submitted to offered when the pharmacist prices it', () => {
    assert.equal(transition('SUBMITTED', 'OFFER'), 'OFFERED');
  });
  it('becomes an order only when the customer accepts', () => {
    assert.equal(transition('OFFERED', 'ACCEPT'), 'ACCEPTED');
    assert.equal(createsOrder('ACCEPT'), true);
    for (const action of ['OFFER', 'REVISE', 'DECLINE', 'ABANDON']) assert.equal(createsOrder(action), false);
  });
  it('takes a revision after acceptance back to the customer, and nothing changes until they accept it', () => {
    assert.equal(transition('ACCEPTED', 'REVISE'), 'OFFERED');
    assert.equal(mayDispatch('OFFERED'), false);
    assert.equal(transition('OFFERED', 'ACCEPT'), 'ACCEPTED');
  });
  it('ends with no order when the customer declines', () => {
    assert.equal(transition('OFFERED', 'DECLINE'), 'DECLINED');
    assert.equal(mayDispatch('DECLINED'), false);
  });
  it('ends with no order when nobody answers', () => {
    assert.equal(transition('SUBMITTED', 'ABANDON'), 'CANCELLED');
    assert.equal(mayDispatch('CANCELLED'), false);
  });
  it('never dispatches a request that was not accepted', () => {
    for (const status of ['SUBMITTED', 'OFFERED', 'DECLINED', 'CANCELLED']) assert.equal(mayDispatch(status), false);
    assert.equal(mayDispatch('ACCEPTED'), true);
  });
  it('refuses to end a request once an order exists, and refuses anything after it ended', () => {
    assert.throws(() => transition('ACCEPTED', 'DECLINE'), IllegalTransition);
    assert.throws(() => transition('ACCEPTED', 'ABANDON'), IllegalTransition);
    assert.throws(() => transition('DECLINED', 'OFFER'), IllegalTransition);
    assert.throws(() => transition('CANCELLED', 'ACCEPT'), IllegalTransition);
  });
  it('refuses an acceptance with no offer on the table', () => {
    assert.throws(() => transition('SUBMITTED', 'ACCEPT'), IllegalTransition);
  });
});
