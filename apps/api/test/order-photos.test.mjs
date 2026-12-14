import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { promisify } from 'node:util';
import { RoadRouting } from '../dist/logistics/routing.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// Private pictures of a real shop order (docs/production/MEDIA.md): at the door, on a return, and in a conversation.
// Every one is optional, sent once per key, and seen only by the people it concerns.
const set = { LOGISTICS_DISPATCH_ENABLED: 'true', LIVE_COD_MAX_ORDER_PIASTERS: '1000000', LIVE_COD_MAX_OPEN_ORDERS: '5', LIVE_COD_SHOP_ACCEPT_MINUTES: '10', LIVE_COD_WEEK_START: '6', LIVE_RETURN_WINDOW_HOURS: '48', LIVE_CHAT_ENABLED: 'true', CHAT_STAFF_INBOX_ENABLED: 'true', CHAT_SANDBOX_ENABLED: 'false', SUPPORT_DESK_ENABLED: 'true' };
const names = ['LIVE_COD_REGIONS', ...Object.keys(set)], saved = {};
const box = readFileSync(new URL('../scripts/demo-pictures/box.jpg', import.meta.url));
let L, base;

describe('Private pictures of a real order', { concurrency: false }, () => {
  before(async () => {
    for (const n of names) saved[n] = process.env[n];
    L = await openRecoveryLab({ vendors: 2 });
    base = await L.app.getUrl();
    L.app.get(RoadRouting).provider = { matrix: async (points, vehicle) => { const seconds = points.map(a => points.map(b => a.lat === b.lat && a.lng === b.lng ? 0 : 120)); return { seconds, meters: seconds.map(r => r.map(n => n * 8)), provider: 'test-roads', profile: `osrm-${vehicle.toLowerCase()}`, isMock: false, obtainedAt: Date.now() }; } };
    Object.assign(process.env, set, { LIVE_COD_REGIONS: L.region.id });
  }, { timeout: 180_000 });
  after(async () => { await L?.close(); for (const n of names) if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; });

  const url = path => `${base}/api${path}`;
  async function upload(actor, path, { body = box, type = 'image/jpeg', key = randomUUID() } = {}) {
    const r = await fetch(url(path), { method: 'POST', headers: { Authorization: `Bearer ${L.tokenOf(actor)}`, 'Content-Type': type, 'Idempotency-Key': key }, body });
    return { status: r.status, body: await r.json() };
  }
  const get = (actor, path) => fetch(url(path), { headers: { Authorization: `Bearer ${L.tokenOf(actor)}` } });
  const seen = async (actor, path) => (await get(actor, path)).status;

  async function carried() {
    const customer = await L.user('CUSTOMER'), rider = await L.rider();
    let c = await L.ok(customer, '/cart', 'POST', { regionId: L.region.id });
    for (const p of L.products.slice(0, 2)) c = await L.ok(customer, `/cart/items/${p.id}`, 'PUT', { qty: 2, expectedVersion: c.version });
    const quote = await L.ok(customer, '/quotes', 'POST', { cartVersion: c.version, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic', destinationLat: 27.009, destinationLng: 31.009, locationConsent: true });
    const o = await L.ok(customer, '/live/orders', 'POST', { cartVersion: c.version, quoteId: quote.id });
    const parts = () => L.db.vendorOrder.findMany({ where: { orderId: o.id }, orderBy: { id: 'asc' }, include: { items: true } });
    for (const v of await parts()) {
      let version = v.version;
      for (const status of ['ACCEPTED', 'PREPARING', 'READY']) version = (await L.ok(L.merchantOf(v.branchId), `/vendor-orders/${v.id}/status`, 'PATCH', { status, expectedVersion: version, reason: 'Synthetic preparation' })).version;
    }
    await L.assign(o, rider);
    const pickUp = async () => {
      for (const v of await parts()) {
        const paid = await L.ok(rider, `/live/rider/vendor-orders/${v.id}/payment`, 'POST', { amountPiasters: v.itemTotalPiasters });
        await L.ok(L.merchantOf(v.branchId), `/live/vendor-orders/${v.id}/answer`, 'POST', { entryId: paid.entryId, answer: 'CONFIRMED' });
        await L.ok(L.merchantOf(v.branchId), `/live/vendor-orders/${v.id}/handover`, 'POST', { expectedVersion: (await L.db.vendorOrder.findUniqueOrThrow({ where: { id: v.id } })).version });
      }
    };
    const deliver = async () => {
      const order = await L.db.order.findUniqueOrThrow({ where: { id: o.id } });
      await L.ok(rider, `/live/rider/orders/${o.id}/delivery`, 'POST', { goodsPiasters: (await parts()).reduce((s, v) => s + v.itemTotalPiasters, 0), feePiasters: order.deliveryFeePiasters });
    };
    return { id: o.id, customer, rider, parts, pickUp, deliver };
  }

  it('the Rider photographs the goods at the door; the customer and the region see it, the shop and strangers do not', async () => {
    const o = await carried(), path = `/live/rider/orders/${o.id}/photos`, stranger = await L.user('CUSTOMER'), other = await L.rider();
    assert.equal((await upload(o.rider, path)).status, 409, 'nothing picked up yet');
    await o.pickUp();
    assert.equal((await upload(other, path)).status, 404); assert.equal((await upload(o.customer, path)).status >= 403, true);
    assert.equal((await upload(o.rider, path, { type: 'image/png' })).status, 415);
    assert.equal((await upload(o.rider, path, { body: Buffer.alloc(400_001, 1) })).status, 413);
    const key = randomUUID(), first = await upload(o.rider, path, { key });
    assert.equal(first.status, 201);
    assert.equal((await upload(o.rider, path, { key })).body.id, first.body.id, 'a retry is the same photo');
    await o.deliver();
    assert.equal((await upload(o.rider, path)).status, 201, 'just after the delivery');
    assert.equal((await upload(o.rider, path)).status, 201);
    assert.equal((await upload(o.rider, path)).status, 409, 'at most three');
    const shown = (await L.ok(o.customer, '/live/customer/orders')).find(row => row.id === o.id).deliveryPhotos;
    assert.equal(shown.length, 3); assert.deepEqual(Object.keys(shown[0]).sort(), ['deletedAt', 'id', 'uploadedAt']);
    const picture = await get(o.customer, `/order-photos/${first.body.id}`);
    assert.equal(picture.headers.get('content-type'), 'image/jpeg'); assert.match(picture.headers.get('cache-control'), /no-store/);
    const bytes = Buffer.from(await picture.arrayBuffer()), row = await L.db.orderPhoto.findUniqueOrThrow({ where: { id: first.body.id } });
    assert.equal(createHash('sha256').update(bytes).digest('hex'), row.sha256);
    assert.equal(await seen(o.rider, `/order-photos/${row.id}`), 200); assert.equal(await seen(L.support, `/order-photos/${row.id}`), 200);
    for (const actor of [stranger, other, L.merchantOf((await o.parts())[0].branchId)]) assert.equal(await seen(actor, `/order-photos/${row.id}`), 404);
    assert.equal((await L.ok(L.support, `/support/orders/${o.id}`)).deliveryPhotos.length, 3);
    await assert.rejects(L.db.orderPhoto.delete({ where: { id: row.id } }), /never removed/);
    await assert.rejects(L.db.orderPhoto.update({ where: { id: row.id }, data: { stage: 'RETURN' } }));
  });

  it('the customer shows what is wrong on a return; only that shop and the region see it, until support answers', async () => {
    const o = await carried(); await o.pickUp(); await o.deliver();
    const [a, b] = await o.parts();
    const asked = await L.ok(o.customer, `/live/orders/${o.id}/returns`, 'POST', { vendorOrderId: a.id, items: [{ orderItemId: a.items[0].id, qty: 1 }], reason: 'DAMAGED' });
    assert.deepEqual(asked.photos, []);
    const path = `/live/returns/${asked.id}/photos`;
    assert.equal((await upload(await L.user('CUSTOMER'), path)).status, 404);
    const photo = await upload(o.customer, path); assert.equal(photo.status, 201);
    const at = `/order-photos/${photo.body.id}`;
    for (const actor of [o.customer, L.merchantOf(a.branchId), L.support]) assert.equal(await seen(actor, at), 200);
    for (const actor of [L.merchantOf(b.branchId), o.rider]) assert.equal(await seen(actor, at), 404);
    assert.equal((await L.ok(L.merchantOf(a.branchId), '/live/merchant/returns')).find(c => c.id === asked.id).photos.length, 1);
    assert.equal((await L.ok(L.support, `/live/regions/${L.region.id}/returns`)).find(c => c.id === asked.id).photos.length, 1);
    await L.ok(L.support, `/live/returns/${asked.id}/decision`, 'POST', { approve: true, note: 'Synthetic: seen in the photo', expectedVersion: 1 });
    assert.equal((await upload(o.customer, path)).status, 409, 'answered already');
  });

  it('a picture message reaches the other side once, with a notice, and stays inside the conversation', async () => {
    const o = await carried(), [a] = await o.parts(), path = `/orders/${o.id}/chat/rider`;
    assert.equal((await upload(await L.user('CUSTOMER'), `${path}/photos`)).status, 404);
    const key = randomUUID(), sent = await upload(o.customer, `${path}/photos`, { key });
    assert.equal(sent.status, 201);
    assert.equal((await upload(o.customer, `${path}/photos`, { key })).body.id, sent.body.id);
    assert.equal((await L.api(o.customer, path, 'POST', { text: 'صورة' }, key)).status, 409, 'that key sent a picture, not this word');
    const last = (await L.ok(o.rider, path)).items.at(-1);
    assert.deepEqual([last.kind, last.body, last.id], ['PHOTO', 'صورة', sent.body.id]);
    assert.equal(await L.db.chatNotice.count({ where: { messageId: sent.body.id, recipientId: o.rider.id } }), 1);
    assert.equal(await seen(o.rider, `${path}/photos/${sent.body.id}`), 200);
    assert.equal(await seen(L.merchantOf(a.branchId), `${path}/photos/${sent.body.id}`), 404);
    assert.equal(await seen(o.customer, `/orders/${o.id}/chat/${a.id}/photos/${sent.body.id}`), 404, 'not through another conversation');
    assert.equal(await seen(L.support, `/staff/chats/${o.id}/rider/photos/${sent.body.id}`), 200);
    assert.equal(await seen(o.rider, `/staff/chats/${o.id}/rider/photos/${sent.body.id}`), 404);
    // The shop's own routes, with the customer and with the Rider.
    const shop = L.merchantOf(a.branchId);
    const toCustomer = await upload(shop, `/vendor-orders/${a.id}/chat/photos`), toRider = await upload(shop, `/vendor-orders/${a.id}/chat/rider/photos`);
    assert.equal(await seen(o.customer, `/orders/${o.id}/chat/${a.id}/photos/${toCustomer.body.id}`), 200);
    assert.equal(await seen(o.rider, `/orders/${o.id}/chat/rs-${a.id}/photos/${toRider.body.id}`), 200);
    assert.equal(await seen(shop, `/vendor-orders/${a.id}/chat/rider/photos/${toRider.body.id}`), 200);
    await L.ok(o.customer, `${path}/block`, 'POST', { blocked: true });
    assert.equal((await upload(o.rider, `${path}/photos`)).status, 409, 'a stopped conversation takes no picture');
  });

  it('clears old order photos only when asked, never with a return open; a chat picture goes with its message', async () => {
    const o = await carried(); await o.pickUp();
    const photo = (await upload(o.rider, `/live/rider/orders/${o.id}/photos`)).body;
    const sent = (await upload(o.customer, `/orders/${o.id}/chat/rider/photos`)).body;
    await o.deliver();
    const [a] = await o.parts();
    const asked = await L.ok(o.customer, `/live/orders/${o.id}/returns`, 'POST', { vendorOrderId: a.id, items: [{ orderItemId: a.items[0].id, qty: 1 }], reason: 'DAMAGED' });
    const old = () => L.db.$executeRaw`UPDATE "Order" SET "updatedAt" = now() - interval '40 days' WHERE id = ${o.id}`;
    const purge = env => promisify(execFile)(process.execPath, ['scripts/retention.mjs'], { env: { ...process.env, ...Object.fromEntries(Object.keys(process.env).filter(k => k.startsWith('RETENTION_')).map(k => [k, ''])), ...env }, windowsHide: true });
    const bytes = async () => (await L.db.orderPhoto.findUniqueOrThrow({ where: { id: photo.id } })).bytes;
    await old();
    await purge({}); assert.ok(await bytes());
    await purge({ RETENTION_ORDER_PHOTOS_DAYS: '30' }); assert.ok(await bytes(), 'a return is open');
    await L.ok(L.support, `/live/returns/${asked.id}/decision`, 'POST', { approve: false, note: 'Synthetic', expectedVersion: 1 });
    await old();
    await purge({ RETENTION_ORDER_PHOTOS_DAYS: '30', RETENTION_CHAT_DAYS: '30' });
    assert.equal(await bytes(), null); assert.equal(await seen(o.customer, `/order-photos/${photo.id}`), 410);
    assert.ok((await L.ok(o.customer, '/live/customer/orders')).find(row => row.id === o.id).deliveryPhotos[0].deletedAt);
    assert.equal(await L.db.chatPhoto.count({ where: { messageId: sent.id } }), 0);
  });
});
