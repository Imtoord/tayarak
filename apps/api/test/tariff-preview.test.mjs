import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { openRecoveryLab } from './recovery-fixture.mjs';

// Phase 6: a tariff preview over recent orders. With the tariff the orders were quoted under, it reproduces them.
describe('Tariff preview', { concurrency: false }, () => {
  let L;
  before(async () => { L = await openRecoveryLab({ vendors: 3 }); }, { timeout: 180_000 });
  after(async () => { await L?.close(); });
  const current = { basePiasters: 1000, perStartedKmPiasters: 100, extraPickupPiasters: 100, minPiasters: 1000, commissionBps: 2000 };

  it('recomputes recent orders exactly with the same tariff, and shows the change of a new one', async () => {
    for (const n of [1, 2, 3]) await L.order(n);
    const path = `/admin/regions/${L.region.id}/vehicles/MOTORCYCLE/tariffs/preview`;
    const same = await L.ok(L.admin, path, 'POST', current);
    assert.ok(same.test.orders >= 3);
    assert.equal(same.test.newFeesPiasters, same.test.feesPiasters, 'the same tariff gives the same fees');
    assert.equal(same.test.newCommissionPiasters, same.test.commissionPiasters);
    assert.equal(same.test.ordersCostingMore + same.test.ordersCostingLess, 0);
    const dearer = await L.ok(L.admin, path, 'POST', { ...current, basePiasters: 1500 });
    assert.equal(dearer.test.ordersCostingMore, dearer.test.orders);
    assert.deepEqual(dearer.examples[0], { meters: 3000, shops: 1, fee: 1800, commission: 360 });
    assert.equal(await L.db.pricingRule.count({ where: { regionId: L.region.id, basePiasters: 1500 } }), 0, 'a preview never saves');
    assert.equal((await L.api(L.support, path, 'POST', current)).status, 403);
    assert.equal((await L.api(L.admin, path, 'POST', { ...current, commissionBps: 10001 })).status, 400);
    assert.equal((await L.api(L.admin, `/admin/regions/${L.region.id}/vehicles/PLANE/tariffs/preview`, 'POST', current)).status, 400);
  });
});
