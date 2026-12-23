import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { joinPhone } from '../dist/management/join-requests.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// Phase 6: "Join Tayarak" from the public page; staff of the region follow up.
describe('Join requests', { concurrency: false }, () => {
  let L, base;
  before(async () => { L = await openRecoveryLab({ vendors: 1 }); base = await L.app.getUrl(); await L.db.attemptCounter.deleteMany({ where: { scope: { startsWith: 'join:' } } }); }, { timeout: 180_000 });
  after(async () => { await L?.close(); });
  const send = body => fetch(`${base}/api/join`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  it('reads phones the way people write them', () => {
    assert.equal(joinPhone('01012345678'), '+201012345678'); assert.equal(joinPhone('٠١٠١٢٣٤٥٦٧٨'), '+201012345678'); assert.equal(joinPhone('۰۱۰۱۲۳۴۵۶۷۸'), '+201012345678', 'Persian digits too'); assert.equal(joinPhone('+44 7700 900123'), '+447700900123');
    for (const typed of ['+20 010 1234 5678', '0020 01012345678', '0020 1012345678', '+201012345678', '201012345678']) assert.equal(joinPhone(typed), '+201012345678', typed);
    assert.throws(() => joinPhone('12345')); assert.throws(() => joinPhone('1012345678'));
  });

  it('takes a request without signing in, shows it to staff of the region only, and records the follow-up', async () => {
    const regions = await (await fetch(`${base}/api/join/regions`)).json();
    assert.ok(regions.some(r => r.id === L.region.id)); assert.deepEqual(Object.keys(regions[0]).sort(), ['id', 'name']);
    const phone = '010' + String(Date.now()).slice(-8);
    assert.equal((await send({ kind: 'SHOP', regionId: L.region.id, name: 'مخبز تجريبي', phone, detail: 'مخبز' })).status, 201);
    assert.equal((await send({ kind: 'BOSS', regionId: L.region.id, name: 'x', phone })).status, 400);
    assert.equal((await send({ kind: 'SHOP', regionId: L.region.id, name: 'robot', phone, website: 'http://spam' })).status, 201, 'a robot is answered as if it worked');
    assert.equal(await L.db.joinRequest.count({ where: { name: 'robot' } }), 0);
    const list = await L.ok(L.support, `/admin/join-requests?regionId=${L.region.id}`);
    const mine = list.find(r => r.phone === `+2${phone}`); assert.ok(mine); assert.equal(mine.status, 'NEW');
    for (const actor of [L.merchants[0], await L.user('CUSTOMER')]) assert.equal((await L.api(actor, `/admin/join-requests?regionId=${L.region.id}`)).status, 403);
    await L.ok(L.admin, `/admin/join-requests/${mine.id}`, 'PATCH', { status: 'ACCEPTED', staffNote: 'Synthetic: visited the shop' });
    assert.equal((await L.api(L.admin, `/admin/join-requests/${mine.id}`, 'PATCH', { status: 'DECLINED' })).status, 409, 'closed stays closed');
    assert.equal(await L.db.auditLog.count({ where: { entityId: mine.id, action: 'JOIN_REQUEST_ACCEPTED' } }), 1);
    // The same number may send three a day.
    for (let i = 0; i < 2; i++) await send({ kind: 'RIDER', regionId: L.region.id, name: 'x', phone });
    assert.equal((await send({ kind: 'RIDER', regionId: L.region.id, name: 'x', phone })).status, 429);
  });
});
