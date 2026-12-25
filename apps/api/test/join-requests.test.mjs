import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { joinPhone } from '../dist/management/join-requests.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// Phase 6: "Join Tayarak" from the public page; staff of the region follow up.
describe('Join requests', { concurrency: false }, () => {
  let L, base;
  before(async () => { L = await openRecoveryLab({ vendors: 1 }); base = await L.app.getUrl(); await L.db.attemptCounter.deleteMany({ where: { scope: { startsWith: 'join:' } } }); }, { timeout: 180_000 });
  after(async () => { await L?.close(); });
  /** The next sends come from another address: only the counts of a phone number stay. */
  const elsewhere = () => L.db.attemptCounter.deleteMany({ where: { scope: { startsWith: 'join:address' } } });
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
    const away = await L.user('ADMIN', 'admin of another region'), otherRegion = await L.db.region.create({ data: { slug: 'join-away-' + randomUUID(), name: 'Synthetic other region' } });
    await L.db.regionMembership.create({ data: { userId: away.id, regionId: otherRegion.id } });
    assert.equal((await L.api(away, `/admin/join-requests?regionId=${L.region.id}`)).status, 404); assert.equal((await L.api(away, `/admin/join-requests/${mine.id}`, 'PATCH', { status: 'ACCEPTED' })).status, 404);
    await L.ok(L.admin, `/admin/join-requests/${mine.id}`, 'PATCH', { status: 'ACCEPTED', staffNote: 'Synthetic: visited the shop' });
    assert.equal((await L.api(L.admin, `/admin/join-requests/${mine.id}`, 'PATCH', { status: 'DECLINED' })).status, 409, 'closed stays closed');
    assert.equal(await L.db.auditLog.count({ where: { entityId: mine.id, action: 'JOIN_REQUEST_ACCEPTED' } }), 1);
    // The same number may send five a day, wherever it sends from.
    for (let i = 0; i < 4; i++) assert.equal((await send({ kind: 'RIDER', regionId: L.region.id, name: `x${i}`, phone })).status, 201);
    await elsewhere();
    assert.equal((await send({ kind: 'RIDER', regionId: L.region.id, name: 'x4', phone })).status, 429);
  });

  it('counts the same form sent twice as one request while it waits, and any other form as a new one', async () => {
    const phone = '011' + String(Date.now()).slice(-8), rows = () => L.db.joinRequest.findMany({ where: { phone: `+2${phone}` }, orderBy: { createdAt: 'asc' } });
    const form = { kind: 'SHOP', regionId: L.region.id, name: 'Synthetic shop', phone, detail: 'Bakery', note: '' };
    await elsewhere();
    // The answer got lost on the way, so the person sends the form again.
    for (let i = 0; i < 2; i++) { const answer = await send(form); assert.equal(answer.status, 201); assert.deepEqual(await answer.json(), { received: true }); }
    assert.equal((await rows()).length, 1);
    for (const change of [{ detail: 'Grocery' }, { note: 'Call after six' }]) assert.equal((await send({ ...form, ...change })).status, 201);
    assert.equal((await rows()).length, 3);
    // Staff answered the first one, so the same words are a new request.
    await L.ok(L.admin, `/admin/join-requests/${(await rows())[0].id}`, 'PATCH', { status: 'CONTACTED' });
    assert.equal((await send(form)).status, 201); assert.equal((await rows()).length, 4);
  });

  it('answers the same for a request that is waiting and for one nobody sent, also when a limit or a closed region refuses it', async () => {
    const region = await L.db.region.create({ data: { slug: 'join-' + randomUUID(), name: 'Synthetic region' } }), phones = ['012', '015'].map(start => start + String(Date.now()).slice(-8));
    const sent = phone => ({ kind: 'RIDER', regionId: region.id, name: 'Synthetic Rider', phone, detail: 'MOTORCYCLE' }), guess = phone => ({ ...sent(phone), name: 'Someone else' });
    const same = async (phone, status) => { await elsewhere(); const answers = [await send(sent(phone)), await send(guess(phone))]; assert.deepEqual(answers.map(a => a.status), [status, status]); assert.equal(await answers[0].text(), await answers[1].text()); };
    await elsewhere(); for (const phone of phones) assert.equal((await send(sent(phone))).status, 201);
    await L.db.region.update({ where: { id: region.id }, data: { isActive: false } }); await same(phones[0], 404);
    await L.db.region.update({ where: { id: region.id }, data: { isActive: true } });
    await elsewhere(); for (let i = 0; i < 4; i++) assert.equal((await send(sent(phones[1]))).status, 201);
    await same(phones[1], 429);
    assert.equal(await L.db.joinRequest.count({ where: { regionId: region.id } }), 2, 'and neither the repeats nor the refused ones left a row');
  });
});
