import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { openRecoveryLab } from './recovery-fixture.mjs';

// Phase 6: the operations map. Online Riders with a fresh position, rounded, for administrators of the region only.
describe('Operations rider map', { concurrency: false }, () => {
  let L;
  before(async () => { L = await openRecoveryLab({ vendors: 1 }); }, { timeout: 180_000 });
  after(async () => { await L?.close(); });

  it('shows fresh online Riders, rounded, hides stale or offline ones, and records each look', async () => {
    const fresh = await L.rider(), stale = await L.rider(), offline = await L.rider();
    await L.ok(fresh, '/rider/location', 'POST', { latitude: 27.0123456, longitude: 31.0123456 });
    await L.db.rider.update({ where: { id: stale.profileId }, data: { locationAt: new Date(Date.now() - 3_600_000) } });
    await L.ok(offline, '/rider/availability', 'POST', { online: false, locationConsent: true });
    const map = await L.ok(L.admin, `/admin/regions/${L.region.id}/riders/map`);
    const ids = map.riders.map(r => r.riderId);
    assert.ok(ids.includes(fresh.profileId)); assert.ok(!ids.includes(stale.profileId)); assert.ok(!ids.includes(offline.profileId));
    const shown = map.riders.find(r => r.riderId === fresh.profileId);
    assert.equal(shown.lat, 27.0123); assert.equal(shown.lng, 31.0123);
    assert.ok(map.hiddenStaleOrNoConsent >= 1);
    for (const actor of [L.support, fresh, L.merchants[0]]) assert.equal((await L.api(actor, `/admin/regions/${L.region.id}/riders/map`)).status, 403);
    const row = await L.db.auditLog.findFirstOrThrow({ where: { actorId: L.admin.id, action: 'ADMIN_RIDER_MAP_VIEWED' } });
    assert.doesNotMatch(JSON.stringify(row.detailJson), /27\.01|31\.01/, 'the audit row never keeps a position');
  });
});
