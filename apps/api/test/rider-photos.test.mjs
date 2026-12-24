// A Rider's photo: taken by staff, or by the Rider and reviewed by staff; private, shown to a customer only while the
// Rider carries their order.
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
async function submit(actor, body = face('bread'), key = randomUUID()) {
  const r = await fetch(`${base}/api/rider/photo`, { method: 'POST', headers: { Authorization: `Bearer ${await session(actor)}`, 'Content-Type': 'image/jpeg', 'Idempotency-Key': key }, body }), raw = await r.text();
  return { status: r.status, body: raw ? JSON.parse(raw) : null };
}
const review = (actor, id, approve, reason = 'Same person as at onboarding') => L.api(actor, `/rider-photos/${id}/review`, 'POST', { approve, reason });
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

  it('a Rider sends their own photo, which waits for staff of the region while the old one stays in use', async () => {
    const r = await L.rider(), o = await L.order(1), elsewhere = await L.user('ADMIN');
    await take(L.admin, r.profileId, face('milk'));
    const inUse = await get('rider/photo', r);
    for (const actor of [o.customer, L.merchants[0], L.admin]) assert.equal((await submit(actor)).status, 403);
    assert.equal((await submit(r, wide())).status, 400, 'a banner is not a face');
    const key = randomUUID(), first = await submit(r, face('bread'), key); assert.equal(first.status, 201, JSON.stringify(first.body)); assert.equal(first.body.status, 'PENDING');
    assert.equal((await submit(r, face('bread'), key)).body.id, first.body.id, 'a retry is the same photo');
    const second = (await submit(r, face('box'))).body;
    const dropped = await L.db.riderPhoto.findUniqueOrThrow({ where: { id: first.body.id } }); assert.deepEqual([dropped.status, dropped.bytes, dropped.removeReason], ['REMOVED', null, 'Replaced by a newer photo']);
    const status = await L.ok(r, '/rider/photo/status'); assert.equal(status.inUse, true); assert.ok(status.waitingSince); assert.equal(status.refusedBecause, null);
    assert.ok((await get('rider/photo', r)).bytes.equals(inUse.bytes), 'customers still see the photo in use');
    const mine = await get('rider/photo/waiting', r); assert.equal(mine.status, 200); assert.equal(mine.headers.get('cache-control'), 'private, no-store');
    const waiting = await L.ok(L.admin, `/admin/regions/${L.region.id}/rider-photos-to-review`), row = waiting.find(w => w.id === second.id);
    assert.deepEqual([row.riderId, row.hasPhoto], [r.profileId, true]); assert.ok(row.riderName);
    assert.equal((await L.api(L.merchants[0], `/admin/regions/${L.region.id}/rider-photos-to-review`)).status, 403);
    assert.equal((await L.api(elsewhere, `/admin/regions/${L.region.id}/rider-photos-to-review`)).status, 404);
    const seen = await get(`rider-photos/${second.id}`, L.admin); assert.equal(seen.status, 200); assert.ok(seen.bytes.equals(mine.bytes)); assert.equal(seen.headers.get('cache-control'), 'private, no-store');
    for (const [actor, code] of [[elsewhere, 404], [r, 403], [o.customer, 403], [undefined, 401]]) assert.equal((await get(`rider-photos/${second.id}`, actor)).status, code);
    assert.equal((await L.ok(L.admin, `/admin/riders?regionId=${L.region.id}`)).find(x => x.id === r.profileId).waitingPhotoId, second.id);
    assert.equal((await review(elsewhere, second.id, true)).status, 404);
    assert.equal((await L.api(L.admin, `/rider-photos/${second.id}/review`, 'POST', { approve: true })).status, 400, 'a reason is required');
    const approved = await L.ok(L.admin, `/rider-photos/${second.id}/review`, 'POST', { approve: true, reason: 'Same person as at onboarding' }); assert.equal(approved.status, 'APPROVED');
    assert.ok((await get('rider/photo', r)).bytes.equals(mine.bytes), 'the reviewed photo is now in use');
    const old = await L.db.riderPhoto.findFirstOrThrow({ where: { riderId: r.profileId, removeReason: 'Replaced by a reviewed photo' } }); assert.equal(old.bytes, null);
    assert.equal((await review(L.admin, second.id, false)).status, 409, 'reviewed once');
    const after = await L.ok(r, '/rider/photo/status'); assert.deepEqual([after.inUse, after.waitingSince, after.refusedBecause], [true, null, null]);
    assert.equal((await get('rider/photo/waiting', r)).status, 404);
    assert.equal((await L.db.riderPhoto.count({ where: { riderId: r.profileId, status: 'APPROVED' } })), 1);
  });

  it('refusals do not hide that the photo from before is still in use', async () => {
    const r = await L.rider(); await take(L.admin, r.profileId, face('milk'));
    for (let n = 1; n <= 3; n++) await L.ok(L.admin, `/rider-photos/${(await submit(r)).body.id}/review`, 'POST', { approve: false, reason: `Blurred ${n}` });
    assert.deepEqual(await L.ok(r, '/rider/photo/status'), { inUse: true, waitingSince: null, refusedBecause: 'Blurred 3' });
    assert.equal((await get('rider/photo', r)).status, 200, 'customers still see it');
  });

  it('a refused photo is dropped and the Rider is told why; staff in person settle a waiting one', async () => {
    const r = await L.rider();
    const sent = (await submit(r)).body;
    assert.equal((await L.ok(r, '/rider/photo/status')).inUse, false);
    const refused = await L.ok(L.admin, `/rider-photos/${sent.id}/review`, 'POST', { approve: false, reason: 'The face is not clear' }); assert.equal(refused.status, 'REJECTED');
    const row = await L.db.riderPhoto.findUniqueOrThrow({ where: { id: sent.id } }); assert.deepEqual([row.bytes, row.reviewedById, row.reviewNote], [null, L.admin.id, 'The face is not clear']);
    const status = await L.ok(r, '/rider/photo/status'); assert.deepEqual([status.inUse, status.waitingSince, status.refusedBecause], [false, null, 'The face is not clear']);
    assert.equal((await get('rider/photo', r)).status, 404);
    const again = (await submit(r, face('box'))).body;
    assert.equal((await L.ok(r, '/rider/photo/status')).refusedBecause, null, 'a newer photo hides the old refusal');
    await take(L.admin, r.profileId, face('milk'));
    const settled = await L.db.riderPhoto.findUniqueOrThrow({ where: { id: again.id } }); assert.deepEqual([settled.status, settled.bytes, settled.removeReason], ['REMOVED', null, 'Staff took a photo in person']);
    const log = (await L.ok(L.admin, `/admin/regions/${L.region.id}/activity`)).items.map(item => item.action); for (const action of ['RIDER_PHOTO_SUBMITTED', 'RIDER_PHOTO_APPROVED', 'RIDER_PHOTO_REJECTED']) assert.ok(log.includes(action), action);
    const base = { riderId: r.profileId, width: 600, height: 600, sha256: 'b'.repeat(64), takenById: r.id };
    await assert.rejects(L.db.riderPhoto.create({ data: { ...base, status: 'PENDING' } }), 'a waiting photo has its picture');
    await assert.rejects(L.db.riderPhoto.create({ data: { ...base, status: 'REJECTED' } }), 'a refusal names who and why');
    await L.db.riderPhoto.create({ data: { ...base, status: 'PENDING', bytes: new Uint8Array(face('box')) } });
    await assert.rejects(L.db.riderPhoto.create({ data: { ...base, status: 'PENDING', bytes: new Uint8Array(face('box')) } }), 'one waiting photo at most');
  });

  it('no picture of the face stays when the account is deleted, neither the one in use nor the waiting one', async () => {
    const { hashPassword } = await import('../dist/identity/password.js'), r = await L.rider(), other = await L.rider(), password = randomBytes(12).toString('hex');
    for (const one of [r, other]) { await take(L.admin, one.profileId, face('milk')); assert.equal((await submit(one)).status, 201); }
    await L.db.user.update({ where: { id: r.id }, data: { passwordHash: await hashPassword(password) } });
    const deleted = await fetch(`${base}/api/auth/account/deletion`, { method: 'POST', headers: { Authorization: `Bearer ${await session(r)}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ password, confirm: 'DELETE' }) });
    assert.equal(deleted.status, 204, await deleted.text());
    const rows = await L.db.riderPhoto.findMany({ where: { riderId: r.profileId } }); assert.equal(rows.length, 2);
    for (const p of rows) { assert.deepEqual([p.status, p.bytes === null, p.removedById, p.removeReason], ['REMOVED', true, r.id, 'Account deleted']); assert.ok(p.removedAt); }
    assert.equal((await L.db.rider.findUniqueOrThrow({ where: { id: r.profileId } })).status, 'INACTIVE');
    assert.equal(await L.db.riderPhoto.count({ where: { riderId: other.profileId, bytes: { not: null } } }), 2, 'another Rider keeps theirs');
  });

  it('the migration takes down the pictures of accounts that were closed before, and only those', async () => {
    const sql = readFileSync(new URL('../prisma/migrations/20261224130000_closed_rider_photos/migration.sql', import.meta.url), 'utf8');
    const [gone, declined, here] = [await L.rider(), await L.rider(), await L.rider()];
    for (const one of [gone, declined, here]) { await take(L.admin, one.profileId, face('milk')); await submit(one); }
    await L.db.user.update({ where: { id: gone.id }, data: { deletedAt: new Date(), isActive: false, phone: `deleted:${gone.id}`, email: null, displayName: 'حساب محذوف' } });
    await L.db.user.update({ where: { id: declined.id }, data: { isActive: false, phone: `declined:${declined.id}` } });
    for (let i = 0; i < 2; i++) await L.db.$executeRawUnsafe(sql);
    const state = async one => (await L.db.riderPhoto.findMany({ where: { riderId: one.profileId }, orderBy: { status: 'asc' } })).map(p => [p.status, p.bytes === null, p.removedById === one.id]);
    for (const one of [gone, declined]) assert.deepEqual(await state(one), [['REMOVED', true, true], ['REMOVED', true, true]]);
    assert.deepEqual((await state(here)).map(([status, empty]) => [status, empty]).sort(), [['APPROVED', false], ['PENDING', false]]);
  });
});
