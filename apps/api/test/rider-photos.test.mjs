// A Rider's photo: taken by staff, private, shown to a customer only while the Rider carries their order.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import jpeg from 'jpeg-js';
import { openRecoveryLab } from './recovery-fixture.mjs';

let L, base;
const face = name => readFileSync(new URL(`../scripts/demo-pictures/${name}.jpg`, import.meta.url));
function wide() {
  const width = 1200, height = 450, data = Buffer.alloc(width * height * 4, 200);
  return Buffer.from(jpeg.encode({ data, width, height }, 80).data);
}
const tokens = new Map();
async function session(actor) {
  if (!tokens.has(actor.id)) { const { hashToken } = await import('../dist/identity/password.js'), token = randomBytes(32).toString('base64url'); await L.db.authSession.create({ data: { userId: actor.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 3600000) } }); tokens.set(actor.id, token); }
  return tokens.get(actor.id);
}
async function take(actor, riderId, body = face('milk')) {
  const r = await fetch(`${base}/api/admin/riders/${riderId}/photo`, { method: 'POST', headers: { Authorization: `Bearer ${await session(actor)}`, 'Content-Type': 'image/jpeg', 'Idempotency-Key': randomUUID() }, body }), raw = await r.text();
  return { status: r.status, body: raw ? JSON.parse(raw) : null };
}
const get = async (path, actor) => { const r = await fetch(`${base}/api/${path}`, { headers: actor ? { Authorization: `Bearer ${await session(actor)}` } : {} }); return { status: r.status, headers: r.headers, bytes: Buffer.from(await r.arrayBuffer()) }; };

describe('Rider photos', { concurrency: false }, () => {
  before(async () => {
    for (const name of ['SANDBOX_SETTLEMENTS_ENABLED', 'SANDBOX_SETTLEMENTS_WRITES_ENABLED']) process.env[name] = 'true';
    L = await openRecoveryLab({ vendors: 2 }); base = await L.app.getUrl();
  }, { timeout: 180_000 });
  after(() => L?.close());

  it('only staff of the Rider\'s region take it, about square, and it stays private', async () => {
    const r = await L.rider(), o = await L.order(1), before = await L.db.riderPhoto.count();
    for (const [actor, status] of [[L.merchants[0], 403], [o.customer, 403], [L.support, 403], [r, 403], [await L.user('ADMIN'), 404]]) assert.equal((await take(actor, r.profileId)).status, status);
    assert.equal((await take(L.admin, r.profileId, wide())).status, 400, 'a banner is not a face');
    assert.equal((await take(L.admin, 'missing')).status, 404);
    assert.equal(await L.db.riderPhoto.count(), before);
    const taken = await take(L.admin, r.profileId); assert.equal(taken.status, 201, JSON.stringify(taken.body));
    const staff = await get(`admin/riders/${r.profileId}/photo`, L.admin); assert.equal(staff.status, 200);
    assert.equal(staff.headers.get('content-type'), 'image/jpeg'); assert.equal(staff.headers.get('cache-control'), 'private, no-store');
    assert.ok(!staff.bytes.includes('Exif'));
    assert.equal((await get('rider/photo', r)).status, 200, 'the Rider sees their own photo');
    assert.equal((await get('rider/photo', await L.rider())).status, 404, 'another Rider has none');
    assert.equal((await get(`admin/riders/${r.profileId}/photo`)).status, 401);
    for (const actor of [L.merchants[0], o.customer, await L.user('ADMIN')]) assert.ok([403, 404].includes((await get(`admin/riders/${r.profileId}/photo`, actor)).status));
    const listed = (await L.ok(L.admin, `/admin/riders?regionId=${L.region.id}`)).find(row => row.id === r.profileId); assert.equal(listed.hasPhoto, true);
  });

  it('shows the customer the Rider carrying their order, and only then', async () => {
    const r = await L.rider(), o = await L.order(1), stranger = await L.user('CUSTOMER');
    await take(L.admin, r.profileId, face('bread'));
    assert.equal((await get(`orders/${o.id}/rider-photo`, o.customer)).status, 404, 'no Rider yet');
    await L.advance(o); await L.assign(o, r);
    const shown = await get(`orders/${o.id}/rider-photo`, o.customer);
    assert.equal(shown.status, 200); assert.equal(shown.headers.get('cache-control'), 'private, no-store');
    const stored = await L.db.riderPhoto.findFirstOrThrow({ where: { riderId: r.profileId, status: 'APPROVED' } }); assert.ok(shown.bytes.equals(Buffer.from(stored.bytes)));
    assert.equal((await get(`orders/${o.id}/rider-photo`, stranger)).status, 404, 'another customer');
    for (const actor of [r, L.merchants[0]]) assert.equal((await get(`orders/${o.id}/rider-photo`, actor)).status, 403);
    await L.db.dispatchRoute.update({ where: { riderId: r.profileId }, data: { isFrozen: true } });
    try { assert.equal((await get(`orders/${o.id}/rider-photo`, o.customer)).status, 404, 'a frozen route shows no Rider'); } finally { await L.db.dispatchRoute.update({ where: { riderId: r.profileId }, data: { isFrozen: false } }); }
    await L.db.order.update({ where: { id: o.id }, data: { status: 'DELIVERED' } });
    assert.equal((await get(`orders/${o.id}/rider-photo`, o.customer)).status, 404, 'not after delivery');
  });

  it('replaces and removes without keeping the picture, and logs who did it', async () => {
    const r = await L.rider();
    const first = (await take(L.admin, r.profileId, face('milk'))).body, second = (await take(L.admin, r.profileId, face('box'))).body;
    const old = await L.db.riderPhoto.findUniqueOrThrow({ where: { id: first.id } }); assert.deepEqual([old.status, old.bytes, old.removeReason], ['REMOVED', null, 'Replaced by a new photo']);
    assert.equal((await L.api(L.merchants[0], `/admin/riders/${r.profileId}/photo`, 'DELETE', { reason: 'x' }, randomUUID())).status, 403);
    assert.equal((await L.api(L.admin, `/admin/riders/${r.profileId}/photo`, 'DELETE', { reason: 'Left the service' }, randomUUID())).status, 200);
    assert.equal((await L.api(L.admin, `/admin/riders/${r.profileId}/photo`, 'DELETE', { reason: 'again' }, randomUUID())).status, 409);
    assert.equal((await get(`admin/riders/${r.profileId}/photo`, L.admin)).status, 404);
    const rows = await L.db.riderPhoto.findMany({ where: { riderId: r.profileId } }); assert.ok(rows.every(row => row.bytes === null)); assert.ok(rows.some(row => row.id === second.id));
    const log = (await L.ok(L.admin, `/admin/regions/${L.region.id}/activity`)).items.map(item => item.action); for (const action of ['RIDER_PHOTO_TAKEN', 'RIDER_PHOTO_REMOVED']) assert.ok(log.includes(action), action);
    await assert.rejects(L.db.riderPhoto.create({ data: { riderId: r.profileId, width: 600, height: 600, sha256: 'a'.repeat(64), takenById: L.admin.id } }), 'a photo in use has its picture');
  });
});
