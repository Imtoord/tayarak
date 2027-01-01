import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import jpeg from 'jpeg-js';
import { asPharmacy, openRecoveryLab } from './recovery-fixture.mjs';

let L, base;
const square = name => readFileSync(new URL(`../scripts/demo-pictures/${name}.jpg`, import.meta.url));
/** A wide synthetic banner, as a phone would send a shop front. */
function wide(width = 1200, height = 450) {
  const data = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i++) { data[i * 4] = (i % width) / 5; data[i * 4 + 1] = 120; data[i * 4 + 2] = Math.floor(i / width) / 2; data[i * 4 + 3] = 255; }
  return Buffer.from(jpeg.encode({ data, width, height }, 85).data);
}
const tokens = new Map();
async function session(actor) {
  if (!tokens.has(actor.id)) { const { hashToken } = await import('../dist/identity/password.js'), token = randomBytes(32).toString('base64url'); await L.db.authSession.create({ data: { userId: actor.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 3600000) } }); tokens.set(actor.id, token); }
  return tokens.get(actor.id);
}
async function send(actor, vendorId, kind, body, { type = 'image/jpeg', key = randomUUID() } = {}) {
  const r = await fetch(`${base}/api/vendors/${vendorId}/images/${kind}`, { method: 'POST', headers: { Authorization: `Bearer ${await session(actor)}`, 'Content-Type': type, 'Idempotency-Key': key }, body }), raw = await r.text();
  return { status: r.status, body: raw ? JSON.parse(raw) : null };
}
const get = async (path, actor) => { const r = await fetch(`${base}/api/${path}`, { redirect: 'manual', headers: actor ? { Authorization: `Bearer ${await session(actor)}` } : {} }); return { status: r.status, headers: r.headers, bytes: Buffer.from(await r.arrayBuffer()) }; };
const review = (actor, id, approve, reason = approve ? 'Clear logo' : 'Not the shop') => L.api(actor, `/shop-images/${id}/review`, 'POST', { approve, reason }, randomUUID());
const vendorOf = async i => (await L.db.vendorBranch.findUniqueOrThrow({ where: { id: L.branches[i].id } })).vendorId;
const shopInList = async (customer, i) => (await L.ok(customer, `/catalog/branches?regionId=${L.region.id}`)).find(row => row.id === L.branches[i].id);

describe('Shop logos and covers', { concurrency: false }, () => {
  before(async () => { L = await openRecoveryLab({ vendors: 2 }); base = await L.app.getUrl(); }, { timeout: 180_000 });
  after(() => L?.close());

  it('lets only the shop itself and staff of its region send pictures, in the right shape', async () => {
    const vendor = await vendorOf(0), o = await L.order(1), before = await L.db.shopImage.count();
    for (const [actor, status] of [[L.merchants[1], 404], [o.customer, 403], [await L.user('RIDER'), 403], [L.support, 403], [await L.user('ADMIN'), 404]]) assert.equal((await send(actor, vendor, 'logo', square('milk'))).status, status);
    assert.equal((await send(L.merchants[0], vendor, 'banner', square('milk'))).status, 400);
    assert.equal((await send(L.merchants[0], vendor, 'logo', square('milk'), { type: 'image/png' })).status, 415);
    assert.equal((await send(L.merchants[0], vendor, 'logo', wide())).status, 400, 'a banner is not a logo');
    assert.equal((await send(L.merchants[0], vendor, 'cover', square('milk'))).status, 400, 'a square is not a cover');
    assert.equal((await send(L.merchants[0], vendor, 'logo', 'not a picture')).status, 400);
    assert.equal((await send(L.merchants[0], 'missing', 'logo', square('milk'))).status, 404);
    assert.equal(await L.db.shopImage.count(), before);
  });

  it('shows what a shop sends at once, in place of the one before', async () => {
    const vendor = await vendorOf(1), merchant = L.merchants[1], o = await L.order(1), first = (await send(merchant, vendor, 'logo', square('milk'))).body, next = (await send(merchant, vendor, 'logo', square('box'))).body;
    assert.deepEqual([first.status, next.status], ['APPROVED', 'APPROVED']); assert.equal((await shopInList(o.customer, 1)).vendor.logo.imageId, next.id); assert.equal((await get(`shop-images/${first.id}`)).status, 404); assert.equal((await get(`shop-images/${next.id}?size=small`)).status, 200);
    assert.deepEqual(await L.ok(L.admin, `/admin/regions/${L.region.id}/shop-images-to-review`), []);
    await L.db.shopImage.deleteMany({ where: { vendorId: vendor } });
  });

  it('shows the logo and cover of a pharmacy to customers only after staff approve them', async () => {
    const vendor = await vendorOf(0), merchant = L.merchants[0], o = await L.order(1), key = randomUUID();
    const waits = (...sent) => asPharmacy(L, L.branches[0].id, () => send(merchant, vendor, ...sent)), logo = await waits('logo', square('bread'), { key });
    assert.equal(logo.status, 201, JSON.stringify(logo.body)); assert.deepEqual([logo.body.status, logo.body.kind], ['PENDING', 'LOGO']);
    assert.deepEqual((await waits('logo', square('bread'), { key })).body, logo.body, 'the same key repeats the answer');
    const cover = await waits('cover', wide()); assert.equal(cover.status, 201);
    assert.equal((await get(`shop-images/${logo.body.id}`)).status, 404); assert.equal((await get(`shop-images/${logo.body.id}/preview`)).status, 401);
    assert.equal((await get(`shop-images/${logo.body.id}/preview`, L.merchants[1])).status, 404); assert.equal((await get(`shop-images/${logo.body.id}/preview`, merchant)).status, 200);
    assert.deepEqual([(await shopInList(o.customer, 0)).vendor.logo, (await shopInList(o.customer, 0)).vendor.cover], [null, null]);
    const state = await L.ok(merchant, `/vendors/${vendor}/images`); assert.deepEqual([state.logo.pendingImageId, state.cover.pendingImageId, state.logo.shown], [logo.body.id, cover.body.id, null]);
    const waiting = await L.ok(L.admin, `/admin/regions/${L.region.id}/shop-images-to-review`); assert.deepEqual(waiting.map(row => [row.id, row.kind, row.vendorId]), [[logo.body.id, 'LOGO', vendor], [cover.body.id, 'COVER', vendor]]);
    for (const actor of [merchant, L.support, await L.user('ADMIN')]) assert.ok([403, 404].includes((await review(actor, logo.body.id, true)).status));
    assert.equal((await review(L.admin, logo.body.id, true)).status, 200); assert.equal((await review(L.admin, logo.body.id, true)).status, 409);
    assert.equal((await review(L.admin, cover.body.id, true)).status, 200);
    const row = await L.db.shopImage.findUniqueOrThrow({ where: { id: logo.body.id } }); assert.ok(row.smallBytes && row.smallBytes.length <= row.bytes.length);
    const shop = await shopInList(o.customer, 0);
    assert.deepEqual(shop.vendor.logo, { imageId: logo.body.id, imageUrl: `shop-images/${logo.body.id}`, thumbUrl: `shop-images/${logo.body.id}?size=small` });
    assert.equal(shop.vendor.cover.imageId, cover.body.id);
    const shown = await get(`shop-images/${logo.body.id}?size=small`); assert.equal(shown.status, 200); assert.equal(shown.headers.get('content-type'), 'image/jpeg'); assert.ok(shown.bytes.equals(Buffer.from(row.smallBytes)));
    const found = await L.ok(o.customer, `/catalog/search?regionId=${L.region.id}&q=${encodeURIComponent('Synthetic')}`);
    assert.equal(found.shops.find(s => s.id === L.branches[0].id)?.vendor.logo?.imageId ?? found.products.find(p => p.branchId === L.branches[0].id)?.branch.vendor.logo.imageId, logo.body.id);
    const vendors = await L.ok(merchant, '/vendors'); assert.equal(vendors[0].pictures.logo.shown.imageId, logo.body.id);
  });

  it('replaces, refuses and removes without keeping content, and logs each step', async () => {
    const vendor = await vendorOf(1), merchant = L.merchants[1], waits = (...sent) => asPharmacy(L, L.branches[1].id, () => send(merchant, vendor, ...sent));
    const first = (await send(L.admin, vendor, 'logo', square('milk'))).body; assert.equal(first.status, 'APPROVED', 'staff pictures need no review');
    const refused = (await waits('logo', square('box'))).body; assert.equal((await review(L.admin, refused.id, false)).body.status, 'REJECTED');
    assert.equal((await L.ok(merchant, `/vendors/${vendor}/images`)).logo.refusedBecause, 'Not the shop'); assert.equal((await get(`shop-images/${first.id}`)).status, 200, 'customers keep the old one meanwhile');
    const next = (await waits('logo', square('vegetables'))).body; await review(L.admin, next.id, true);
    assert.equal((await get(`shop-images/${first.id}`)).status, 404); assert.equal((await get(`shop-images/${next.id}`)).status, 200);
    assert.equal((await L.api(L.merchants[0], `/vendors/${vendor}/images/logo`, 'DELETE', { reason: 'x' }, randomUUID())).status, 404);
    assert.equal((await L.api(merchant, `/vendors/${vendor}/images/logo`, 'DELETE', { reason: 'New brand' }, randomUUID())).status, 200);
    assert.equal((await L.api(merchant, `/vendors/${vendor}/images/logo`, 'DELETE', { reason: 'x' }, randomUUID())).status, 409);
    assert.equal((await get(`shop-images/${next.id}`)).status, 404);
    const rows = await L.db.shopImage.findMany({ where: { vendorId: vendor } }); assert.ok(rows.every(row => row.bytes === null && row.smallBytes === null));
    const log = (await L.ok(L.admin, `/admin/regions/${L.region.id}/activity`)).items.map(item => item.action);
    for (const action of ['UPLOADED', 'APPROVED', 'REJECTED', 'REMOVED']) assert.ok(log.includes(`SHOP_IMAGE_${action}`), action);
  });

  it('hides the pictures of a shop that is switched off, and keeps the database rules', async () => {
    const vendor = await vendorOf(0), { logo } = await L.ok(L.merchants[0], `/vendors/${vendor}/images`);
    await L.db.vendor.update({ where: { id: vendor }, data: { isActive: false } });
    try { assert.equal((await get(`shop-images/${logo.shown.imageId}`)).status, 404); } finally { await L.db.vendor.update({ where: { id: vendor }, data: { isActive: true } }); }
    const waiting = (await asPharmacy(L, L.branches[0].id, () => send(L.merchants[0], vendor, 'logo', square('box')))).body;
    await assert.rejects(L.db.shopImage.update({ where: { id: waiting.id }, data: { storedAt: new Date() } }));
    await assert.rejects(L.db.shopImage.create({ data: { vendorId: vendor, kind: 'LOGO', status: 'APPROVED', width: 600, height: 600, sha256: 'a'.repeat(64), uploadedById: L.admin.id, reviewedById: L.admin.id, reviewedAt: new Date() } }));
  });
});
