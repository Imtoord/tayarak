import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { openRecoveryLab } from './recovery-fixture.mjs';

// Synthetic square only; the real boundary is the owner's and is never in code or tests.
const AREA = { type: 'Polygon', coordinates: [[[31, 27], [31.02, 27], [31.02, 27.02], [31, 27.02], [31, 27]]] };
const HERE = { latitude: 27.008123, longitude: 31.008456 }, AWAY = { latitude: 28, longitude: 32 };

describe('The place of a shop on the map', { concurrency: false }, () => {
  let L, region, branch, other, shop;
  const move = (actor, id, body, key) => L.api(actor, `/branches/${id}/place`, 'PATCH', body, key);
  const edit = (actor, id, body, key) => L.api(actor, `/branches/${id}`, 'PATCH', { reason: 'Synthetic', ...body }, key);
  const covers = (actor, id, query) => L.api(actor, `/regions/${id}/covers?${query}`);
  const stored = async id => { const row = await L.db.vendorBranch.findUniqueOrThrow({ where: { id } }); return { latitude: Number(row.latitude), longitude: Number(row.longitude) }; };
  before(async () => {
    L = await openRecoveryLab({ vendors: 2 }); region = L.region; [branch, other] = L.branches; shop = L.merchantOf(branch.id);
    await L.ok(L.admin, `/admin/regions/${region.id}/boundary`, 'PUT', { expectedVersion: 0, boundary: AREA, reason: 'Synthetic boundary' });
  });
  after(async () => { await L?.close(); });

  it('the shop sets its own place, once per press, and the audit log keeps both places', async () => {
    const was = await stored(branch.id), key = randomUUID();
    const first = await move(shop, branch.id, HERE, key);
    assert.equal(first.status, 200, JSON.stringify(first.body)); assert.deepEqual([Number(first.body.latitude), Number(first.body.longitude)], [HERE.latitude, HERE.longitude]);
    assert.deepEqual((await move(shop, branch.id, HERE, key)).body, first.body, 'a retry replays');
    assert.deepEqual(await stored(branch.id), HERE);
    const rows = await L.db.auditLog.findMany({ where: { entityId: branch.id, action: 'BRANCH_PLACE_SET' } });
    assert.equal(rows.length, 1); assert.equal(rows[0].actorId, shop.id);
    assert.deepEqual([rows[0].detailJson.from, rows[0].detailJson.to], [[was.latitude, was.longitude], [HERE.latitude, HERE.longitude]]);
  });

  it('a place outside the region is refused for the shop and for staff', async () => {
    const before = await stored(branch.id);
    for (const answer of [await move(shop, branch.id, AWAY), await edit(L.admin, branch.id, AWAY)]) { assert.equal(answer.status, 409); assert.equal(answer.body.message, 'Branch location is outside the region boundary'); }
    assert.deepEqual(await stored(branch.id), before);
  });

  it('only a member of the branch moves it here, and only with the two numbers', async () => {
    assert.equal((await move(null, branch.id, HERE)).status, 401);
    assert.equal((await move(L.merchantOf(other.id), branch.id, HERE)).status, 404, 'another shop');
    for (const actor of [L.admin, L.support, await L.user('CUSTOMER'), await L.user('FINANCE')]) assert.equal((await move(actor, branch.id, HERE)).status, 403, actor.role);
    for (const body of [{}, { latitude: 27.01 }, { ...HERE, latitude: '27.01' }, { ...HERE, longitude: 181 }, { ...HERE, label: 'x' }, { ...HERE, regionId: region.id }]) assert.equal((await move(shop, branch.id, body)).status, 400, JSON.stringify(body));
    assert.equal((await move(shop, branch.id, HERE, 'short')).status, 400, 'Idempotency-Key required');
  });

  it('staff correct the place from the branch form; half a place is refused and other edits leave it alone', async () => {
    const there = { latitude: 27.011, longitude: 31.012 };
    assert.equal((await edit(L.admin, branch.id, { latitude: 27.011 })).status, 400);
    assert.equal((await edit(shop, branch.id, there)).status, 403, 'the shop uses its own path');
    const saved = await edit(L.admin, branch.id, { label: 'الفرع الرئيسي', ...there }); assert.equal(saved.status, 200); assert.equal(saved.body.label, 'الفرع الرئيسي');
    assert.deepEqual(await stored(branch.id), there);
    await L.ok(L.admin, `/branches/${branch.id}`, 'PATCH', { addressText: 'عنوان تجريبي', reason: 'Synthetic' });
    assert.deepEqual(await stored(branch.id), there);
    const rows = await L.db.auditLog.findMany({ where: { entityId: branch.id, action: 'BRANCH_UPDATED' }, orderBy: { createdAt: 'asc' } });
    assert.deepEqual(rows.map(row => 'to' in row.detailJson), [true, false]);
  });

  it('a shop with an open order waits, staff do not', async () => {
    await L.order(1, { from: L.branches.indexOf(other) });
    const refused = await move(L.merchantOf(other.id), other.id, HERE); assert.equal(refused.status, 409); assert.match(refused.body.message, /open orders/);
    assert.equal((await edit(L.admin, other.id, HERE)).status, 200);
  });

  it('says whether a point is in the region to the people who place shops there', async () => {
    const inside = 'lat=27.01&lng=31.01', outside = 'lat=28&lng=32', superAdmin = await L.user('SUPER_ADMIN');
    for (const actor of [shop, L.admin, superAdmin]) { assert.deepEqual((await covers(actor, region.id, inside)).body, { inside: true }, actor.role); assert.deepEqual((await covers(actor, region.id, outside)).body, { inside: false }); }
    for (const actor of [L.support, await L.user('CUSTOMER'), await L.user('FINANCE')]) assert.equal((await covers(actor, region.id, inside)).status, 403, actor.role);
    assert.equal((await covers(null, region.id, inside)).status, 401);
    assert.equal((await covers(await L.user('ADMIN', 'far admin'), region.id, inside)).status, 404);
    const far = await L.db.region.create({ data: { slug: `far-${randomUUID()}`, name: 'Synthetic far region' } });
    assert.equal((await covers(shop, far.id, inside)).status, 404, 'a region the shop is not in');
    for (const query of ['', 'lat=x&lng=1', 'lat=91&lng=1', 'lat=1', 'lat=1&lng=181', 'lat=1&lng=2&extra=3']) assert.equal((await covers(shop, region.id, query)).status, 400, query);
    let limited = 0; for (let i = 0; i < 70; i++) if ((await covers(superAdmin, region.id, inside)).status === 429) limited++;
    assert.ok(limited >= 9, `limited after 60 checks (${limited})`);
  });
});
