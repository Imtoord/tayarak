import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { asPharmacy, openRecoveryLab } from './recovery-fixture.mjs';

let L, base, clean;
const picture = name => readFileSync(new URL(`../scripts/demo-pictures/${name}.jpg`, import.meta.url));
const segment = (marker, body) => Buffer.concat([Buffer.from([0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255]), body]);
/** The same drawing as a phone would save it: with place, device, preview, comment and a hidden tail. */
const fromPhone = jpeg => Buffer.concat([jpeg.subarray(0, 2), segment(0xe1, Buffer.from('Exif\0\0GPS 30.0444 31.2357 SECRET-PHONE')), segment(0xe2, Buffer.from('ICC_PROFILE\0SECRET-PROFILE')), segment(0xfe, Buffer.from('SECRET-COMMENT')), jpeg.subarray(2), Buffer.from('SECRET-TAIL<script>')]);
async function send(actor, productId, body, { type = 'image/jpeg', key = randomUUID() } = {}) {
  const token = await session(actor), r = await fetch(`${base}/api/products/${productId}/image`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': type, 'Idempotency-Key': key }, body }), raw = await r.text();
  return { status: r.status, body: raw ? JSON.parse(raw) : null };
}
const tokens = new Map();
async function session(actor) {
  if (!tokens.has(actor.id)) { const { hashToken } = await import('../dist/identity/password.js'), token = randomBytes(32).toString('base64url'); await L.db.authSession.create({ data: { userId: actor.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 3600000) } }); tokens.set(actor.id, token); }
  return tokens.get(actor.id);
}
const get = async (path, actor) => { const r = await fetch(`${base}/api/${path}`, { headers: actor ? { Authorization: `Bearer ${await session(actor)}` } : {} }); return { status: r.status, headers: r.headers, bytes: Buffer.from(await r.arrayBuffer()) }; };
const review = (actor, id, approve, key) => L.api(actor, `/product-images/${id}/review`, 'POST', { approve, reason: approve ? 'Clear picture' : 'Blurred picture' }, key);

describe('Product pictures', { concurrency: false }, () => {
  before(async () => { L = await openRecoveryLab({ vendors: 2 }); base = await L.app.getUrl(); ({ cleanJpeg: clean } = await import('../dist/commerce/jpeg.js')); }, { timeout: 180_000 });
  after(() => L?.close());

  it('keeps only what draws the picture', () => {
    for (const name of ['bread', 'milk', 'vegetables', 'box']) {
      const original = picture(name), result = clean(fromPhone(original)); assert.deepEqual([result.width, result.height], [600, 600]); assert.ok(!result.bytes.includes('SECRET') && !result.bytes.includes('Exif') && !result.bytes.includes('JFIF')); assert.ok(result.bytes.length < original.length);
      assert.deepEqual(clean(result.bytes).bytes, result.bytes, 'cleaning twice changes nothing'); assert.equal(result.bytes.readUInt16BE(result.bytes.length - 2), 0xffd9);
      assert.ok(original.subarray(original.lastIndexOf(Buffer.from([0xff, 0xda])), -2).equals(result.bytes.subarray(result.bytes.lastIndexOf(Buffer.from([0xff, 0xda])), -2)), 'the drawing itself is untouched');
    }
  });
  it('refuses anything that is not one whole picture of a useful size', () => {
    const good = picture('milk'), frame = good.indexOf(Buffer.from([0xff, 0xc0])), resized = (w, h) => { const copy = Buffer.from(good); copy.writeUInt16BE(h, frame + 5); copy.writeUInt16BE(w, frame + 7); return copy; };
    for (const bad of [Buffer.alloc(0), Buffer.from('<svg onload=alert(1)>'.repeat(20)), Buffer.from('\x89PNG\r\n\x1a\n'.repeat(30), 'latin1'), good.subarray(0, -2), good.subarray(0, 300), Buffer.concat([good.subarray(0, 2), Buffer.from([0xff, 0xe1, 0xff, 0xff]), good.subarray(2)]), resized(199, 600), resized(600, 1601), resized(0, 0), Buffer.concat([good, Buffer.alloc(400_001)])]) assert.throws(() => clean(bad), error => error.status === 400);
    for (let i = 0; i < 300; i++) { const noisy = Buffer.from(good); for (let n = 0; n < 6; n++) noisy[Math.floor(Math.random() * noisy.length)] = Math.floor(Math.random() * 256); try { clean(noisy); } catch (error) { assert.equal(error.status, 400); } }
  });
  it('shows a shop picture to customers at once, in place of the one before', async () => {
    const product = L.products[1], merchant = L.merchants[1], o = await L.order(1), listed = async actor => (await L.ok(actor, `/branches/${product.branchId}/products`)).find(row => row.id === product.id);
    const first = (await send(merchant, product.id, picture('milk'))).body; assert.equal(first.status, 'APPROVED'); assert.equal((await get(`product-images/${first.id}`)).status, 200); assert.equal((await get(`product-images/${first.id}?size=small`)).status, 200);
    const next = (await send(merchant, product.id, picture('box'))).body; assert.deepEqual([(await listed(o.customer)).imageId, (await listed(merchant)).pendingImageId], [next.id, null]); assert.equal((await get(`product-images/${first.id}`)).status, 404);
    assert.ok(!(await L.ok(L.admin, `/admin/regions/${L.region.id}/products-to-review`)).items.some(row => row.id === product.id));
    assert.equal((await L.api(L.admin, `/products/${product.id}/image`, 'DELETE', { reason: 'Not suitable' })).status, 200, 'staff take it down afterwards'); assert.equal((await get(`product-images/${next.id}`)).status, 404);
    await L.db.productImage.deleteMany({ where: { productId: product.id } });
  });
  it('shows a pharmacy picture to customers only after staff approve it', async () => {
    const [product] = L.products, merchant = L.merchants[0], o = await L.order(1), key = randomUUID(), waits = (image, options) => asPharmacy(L, product.branchId, () => send(merchant, product.id, image, options)), sent = await waits(fromPhone(picture('bread')), { key });
    assert.equal(sent.status, 201, JSON.stringify(sent.body)); assert.equal(sent.body.status, 'PENDING'); assert.deepEqual((await waits(fromPhone(picture('bread')), { key })).body, sent.body); assert.equal((await waits(picture('milk'), { key })).status, 409);
    const id = sent.body.id, listed = async actor => (await L.ok(actor, `/branches/${product.branchId}/products`)).find(row => row.id === product.id);
    assert.equal((await get(`product-images/${id}`)).status, 404); assert.equal((await get(`product-images/${id}/preview`)).status, 401); assert.equal((await get(`product-images/${id}/preview`, L.merchants[1])).status, 404); assert.equal((await get(`product-images/${id}/preview`, o.customer)).status, 403);
    const preview = await get(`product-images/${id}/preview`, merchant); assert.equal(preview.headers.get('content-type'), 'image/jpeg'); assert.equal(preview.headers.get('cache-control'), 'no-store'); assert.ok(!preview.bytes.includes('SECRET'));
    assert.deepEqual([(await listed(merchant)).pendingImageId, (await listed(merchant)).imageId, (await listed(o.customer)).imageId, (await listed(o.customer)).pendingImageId], [id, null, null, undefined]);
    const waiting = await L.ok(L.admin, `/admin/regions/${L.region.id}/products-to-review`); assert.deepEqual(waiting.items.map(row => [row.id, row.pendingImageId, row.vendorName]), [[product.id, id, 'Synthetic vendor 0']]); assert.equal((await L.ok(L.admin, `/admin/regions/${L.region.id}/overview`)).productsToReview, 1);
    for (const actor of [merchant, L.support, await L.user('ADMIN')]) assert.ok([403, 404].includes((await review(actor, id, true)).status));
    assert.equal((await review(L.admin, id, true)).status, 200); assert.equal((await review(L.admin, id, true)).status, 409);
    const shown = await get(`product-images/${id}`); assert.equal(shown.status, 200); assert.equal(shown.headers.get('cache-control'), 'public, max-age=3600'); assert.equal(shown.headers.get('x-content-type-options'), 'nosniff'); assert.equal((await listed(o.customer)).imageId, id);
    let cart = await L.ok(o.customer, '/cart', 'POST', { regionId: L.region.id }); cart = await L.ok(o.customer, `/cart/items/${product.id}`, 'PUT', { qty: 1, expectedVersion: cart.version }); assert.equal(cart.items[0].imageId, id);
    await L.db.product.update({ where: { id: product.id }, data: { isApproved: false } }); assert.equal((await get(`product-images/${id}`)).status, 404); await L.db.product.update({ where: { id: product.id }, data: { isApproved: true } });
  });
  it('replaces, refuses and removes pictures without keeping their content', async () => {
    const product = L.products[1], merchant = L.merchants[1], waits = image => asPharmacy(L, product.branchId, () => send(merchant, product.id, image)), first = (await send(L.admin, product.id, picture('milk'))).body; assert.equal(first.status, 'APPROVED');
    const one = (await waits(picture('box'))).body, two = (await waits(picture('vegetables'))).body; assert.equal((await review(L.admin, one.id, true)).status, 409, 'a newer one replaced it'); assert.equal((await get(`product-images/${first.id}`)).status, 200, 'customers keep the old one meanwhile');
    assert.equal((await review(L.admin, two.id, false)).body.status, 'REJECTED'); const view = async () => (await L.ok(merchant, `/branches/${product.branchId}/products`)).find(row => row.id === product.id); assert.equal((await view()).imageRefusedBecause, 'Blurred picture');
    const three = (await waits(picture('vegetables'))).body; assert.equal((await view()).imageRefusedBecause, null); await review(L.admin, three.id, true); assert.equal((await get(`product-images/${first.id}`)).status, 404); assert.equal((await get(`product-images/${three.id}`)).status, 200);
    assert.equal((await L.api(L.merchants[0], `/products/${product.id}/image`, 'DELETE', { reason: 'x' })).status, 404); assert.equal((await L.api(merchant, `/products/${product.id}/image`, 'DELETE', { reason: 'Old package' })).status, 200); assert.equal((await L.api(merchant, `/products/${product.id}/image`, 'DELETE', { reason: 'x' })).status, 409); assert.equal((await get(`product-images/${three.id}`)).status, 404);
    const rows = await L.db.productImage.findMany({ where: { productId: product.id } }); assert.equal(rows.length, 4); assert.ok(rows.every(row => row.bytes === null));
    const log = (await L.ok(L.admin, `/admin/regions/${L.region.id}/activity`)).items.map(item => item.action); for (const action of ['UPLOADED', 'APPROVED', 'REJECTED', 'REMOVED']) assert.ok(log.includes(`PRODUCT_IMAGE_${action}`), action);
  });
  it('checks who sends, what and how much before storing anything', async () => {
    const [product] = L.products, merchant = L.merchants[0], before = await L.db.productImage.count(), o = await L.order(1);
    for (const [actor, status] of [[L.merchants[1], 404], [o.customer, 403], [await L.user('RIDER'), 403], [L.support, 403]]) assert.equal((await send(actor, product.id, picture('milk'))).status, status);
    assert.equal((await send(merchant, product.id, picture('milk'), { type: 'image/png' })).status, 415); assert.equal((await send(merchant, product.id, Buffer.alloc(400_001, 1))).status, 413); assert.equal((await send(merchant, product.id, 'not a picture')).status, 400); assert.equal((await send(merchant, 'missing', picture('milk'))).status, 404);
    assert.equal(await L.db.productImage.count(), before);
    const both = await Promise.all(['milk', 'box', 'bread'].map(name => send(merchant, product.id, picture(name)))); assert.deepEqual(both.map(r => r.status), [201, 201, 201]); assert.equal(await L.db.productImage.count({ where: { productId: product.id, status: 'APPROVED' } }), 1, 'three at once leave one picture');
    await assert.rejects(L.db.productImage.create({ data: { productId: product.id, status: 'APPROVED', width: 600, height: 600, sha256: 'a'.repeat(64), uploadedById: merchant.id } }));
  });
});
