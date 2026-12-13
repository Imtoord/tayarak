import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { canStack, regionDensity, stackCap } from '../../dist/logistics/stacking.js';

describe('The cap on orders a rider may carry', () => {
  it('allows the policy number while the region is calm', () => {
    assert.equal(stackCap(3, null, { activeOrders: 10, onlineRiders: 10 }), 3);
  });
  it('lowers the policy number to the rider override', () => {
    assert.equal(stackCap(3, 2, { activeOrders: 1, onlineRiders: 10 }), 2);
  });
  it('allows at most two while the region is busy', () => {
    assert.equal(stackCap(4, null, { activeOrders: 25, onlineRiders: 10 }), 2);
    assert.equal(stackCap(1, null, { activeOrders: 25, onlineRiders: 10 }), 1);
  });
  it('refuses stacking entirely while the region is strained', () => {
    assert.equal(stackCap(4, 3, { activeOrders: 31, onlineRiders: 10 }), 1);
  });
  it('treats a region with waiting orders and no riders online as strained', () => {
    assert.equal(regionDensity({ activeOrders: 4, onlineRiders: 0 }), 4);
    assert.equal(stackCap(5, null, { activeOrders: 4, onlineRiders: 0 }), 1);
  });
  it('counts only orders still waiting, so a rider already carrying does not strain the region alone', () => {
    assert.equal(stackCap(3, null, { activeOrders: 0, onlineRiders: 1 }), 3);
  });
  it('never allows a fractional or zero cap', () => {
    assert.equal(stackCap(1, null, { activeOrders: 0, onlineRiders: 5 }), 1);
    assert.ok(canStack(0, 1));
    assert.ok(!canStack(1, 1));
  });
});
