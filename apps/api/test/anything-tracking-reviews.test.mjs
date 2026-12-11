// Order anything (docs/production/ANYTHING_ORDERS.md): the customer follows the Rider holding their request (TRACK-01
// rules) and rates that Rider once it is delivered (F10.5 rules). Synthetic people, positions, roads and receipt only.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { RoadRouting } from '../dist/logistics/routing.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

const rules = { LIVE_COD_MAX_ORDER_PIASTERS: '1000000', LIVE_COD_MAX_OPEN_ORDERS: '3', LIVE_COD_SHOP_ACCEPT_MINUTES: '10', LIVE_COD_WEEK_START: '6' };
const names = ['LIVE_COD_REGIONS', 'ANYTHING_ORDERS_REGIONS', 'ANYTHING_MAX_GOODS_PIASTERS', 'ANYTHING_UNPINNED_ROUTE_METERS', 'REVIEW_WINDOW_DAYS', ...Object.keys(rules)];
const receiptPhoto = readFileSync(new URL('../scripts/demo-pictures/box.jpg', import.meta.url));
const day = 86_400_000;
let L, base, labRoads, saved = {};

const open = () => Object.assign(process.env, { LIVE_COD_REGIONS: L.region.id, ANYTHING_ORDERS_REGIONS: L.region.id, ANYTHING_MAX_GOODS_PIASTERS: '200000', ANYTHING_UNPINNED_ROUTE_METERS: '' }, rules);
const request = (extra = {}) => ({ regionId: L.region.id, items: [{ text: 'عيش بلدي', qty: 10 }], storeName: 'بقالة الحاج', storeLat: 27.002, storeLng: 31.002,
  destinationText: 'شارع ١٢، عمارة ٣', destinationLat: 27.009, destinationLng: 31.009, vehicleType: 'MOTORCYCLE', maxGoodsPiasters: 20000, locationConsent: true, ...extra });
async function placed(extra) {
  const customer = await L.user('CUSTOMER');
  const quote = await L.ok(customer, '/anything/quotes', 'POST', request(extra));
  const order = await L.ok(customer, `/anything/orders/${quote.id}/confirm`, 'POST', { expectedVersion: quote.version, restrictedConsent: true });
  return { customer, order };
}
async function buy(r, id) {
  const res = await fetch(`${base}/api/anything/rider/orders/${id}/receipt-image`, { method: 'POST', headers: { Authorization: `Bearer ${L.tokenOf(r)}`, 'Content-Type': 'image/jpeg', 'Idempotency-Key': randomUUID() }, body: receiptPhoto });
  const { imageId } = await res.json();
  return L.ok(r, `/anything/rider/orders/${id}/purchase`, 'POST', { receiptPiasters: 15000, imageId });
}
const deliver = (r, o) => L.ok(r, `/anything/rider/orders/${o.id}/delivery`, 'POST', { goodsPiasters: 15000, feePiasters: o.feePiasters });
/** A request accepted by a fresh Rider of its own; `to` = 'PURCHASED' or 'DELIVERED' goes further. */
async function held(to = 'ACCEPTED') {
  const { customer, order } = await placed(), r = await L.rider();
  await L.ok(r, `/anything/rider/orders/${order.id}/accept`, 'POST', { expectedVersion: order.version });
  if (to !== 'ACCEPTED') await buy(r, order.id);
  if (to === 'DELIVERED') await deliver(r, order);
  return { customer, order, r };
}
const track = (actor, o) => L.api(actor, `/anything/orders/${o.id}/tracking`);
const read = async (actor, o) => { const r = await track(actor, o); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
const ageRider = (r, seconds) => L.db.rider.update({ where: { id: r.profileId }, data: { locationAt: new Date(Date.now() - seconds * 1000) } });
const put = (actor, o, subject, body, kind = 'RIDER', key) => L.api(actor, `/anything/orders/${o.id}/reviews/${kind}/${subject}`, 'PUT', body, key);

describe('Order anything: tracking the Rider and rating the Rider', { concurrency: false }, () => {
  before(async () => {
    for (const n of names) saved[n] = process.env[n];
    delete process.env.REVIEW_WINDOW_DAYS;
    L = await openRecoveryLab({ vendors: 1 });
    base = await L.app.getUrl();
    labRoads = L.app.get(RoadRouting).provider;
    L.app.get(RoadRouting).provider = { matrix: async (points, vehicle) => { const seconds = points.map(a => points.map(b => a.lat === b.lat && a.lng === b.lng ? 0 : 120)); return { seconds, meters: seconds.map(r => r.map(n => n * 8)), provider: 'test-roads', profile: `osrm-${vehicle.toLowerCase()}`, isMock: false, obtainedAt: Date.now() }; } };
    open();
  }, { timeout: 180_000 });
  after(async () => { await L?.close(); for (const n of names) if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; });

  it('waits for a Rider, and shows only the customer their own request', async () => {
    const { customer, order } = await placed(), body = await read(customer, order);
    assert.deepEqual([body.kind, body.mode, body.state, body.rider, body.pickups, body.eta, body.etaState, body.stopsBeforeYou], ['ANYTHING', 'LIVE', 'WAITING_FOR_RIDER', null, [], null, 'UNKNOWN', null]);
    assert.deepEqual(body.destination, { lat: 27.009, lng: 31.009 }); assert.equal(body.pollAfterSeconds, 10);
    const stranger = await L.user('CUSTOMER');
    assert.equal((await track(stranger, order)).status, 404);
    for (const actor of [L.admin, L.support, await L.rider()]) assert.equal((await track(actor, order)).status, 403);
    assert.equal((await L.api(customer, '/anything/orders/not-a-request/tracking')).status, 404);
    assert.equal((await L.api(null, `/anything/orders/${order.id}/tracking`)).status, 401);
    await L.ok(customer, `/anything/orders/${order.id}/cancel`, 'POST', { reason: 'Synthetic: done' });
    assert.equal((await read(customer, order)).state, 'ENDED');
  });

  it('shows the Rider rounded, the shop until the purchase, a live arrival, and stale positions as stale', async () => {
    const { customer, order, r } = await held();
    await L.ok(r, '/rider/location', 'POST', { latitude: 27.0012345, longitude: 31.0016789 });
    let body = await read(customer, order);
    assert.equal(body.state, 'ON_THE_WAY'); assert.equal(body.vehicleType, 'MOTORCYCLE');
    assert.deepEqual([body.rider.lat, body.rider.lng], [27.0012, 31.0017], 'rounded to about 11 m');
    assert.equal(body.lastLocationAt, body.rider.obtainedAt);
    assert.deepEqual(body.pickups, [{ lat: 27.002, lng: 31.002, title: 'بقالة الحاج' }]);
    assert.equal(body.etaState, 'LIVE'); assert.equal(body.eta.basis, 'LIVE_ROUTE');
    const at = Date.parse(body.eta.arrivesAt);
    assert.ok(at >= Date.now() + 2 * 120_000 - 5000 && at <= Date.now() + 2 * 120_000 + 5000, 'Rider → shop → door, 120 s a leg');
    const json = JSON.stringify(body);
    for (const leak of [r.profileId, r.id, 'Synthetic', customer.id]) assert.ok(!json.includes(leak), `leaks ${leak}`);

    await ageRider(r, 301);
    body = await read(customer, order);
    assert.deepEqual([body.state, body.rider, body.eta, body.etaState], ['LOCATION_STALE', null, null, 'UNKNOWN'], 'an old position is never shown as current');
    assert.ok(Date.parse(body.lastLocationAt) < Date.now() - 300_000);
    await L.ok(r, '/rider/availability', 'POST', { online: false, locationConsent: false });
    body = await read(customer, order);
    assert.deepEqual([body.state, body.lastLocationAt], ['LOCATION_STALE', null], 'consent withdrawn: not even the time');

    await L.ok(r, '/rider/availability', 'POST', { online: true, locationConsent: true });
    await L.ok(r, '/rider/location', 'POST', { latitude: 27.004, longitude: 31.004 });
    await buy(r, order.id);
    body = await read(customer, order);
    assert.deepEqual([body.state, body.pickups], ['ON_THE_WAY', []], 'the shop is gone once the goods are bought');
    assert.ok(Date.parse(body.eta.arrivesAt) <= Date.now() + 120_000 + 5000, 'one leg left');
  });

  it('gives no arrival estimate while the Rider also carries shop orders', async () => {
    const { customer, order, r } = await held(), routing = L.app.get(RoadRouting), ours = routing.provider;
    routing.provider = labRoads;
    try { const o = await L.order(1); await L.advance(o); await L.assign(o, r); } finally { routing.provider = ours; }
    await L.ok(r, '/rider/location', 'POST', { latitude: 27.003, longitude: 31.003 });
    const body = await read(customer, order);
    assert.deepEqual([body.state, body.eta, body.etaState, body.stopsBeforeYou], ['ON_THE_WAY', null, 'UNKNOWN', null], 'other stops come first: no honest estimate');
    assert.ok(!JSON.stringify(body).includes('Synthetic'), 'nothing of the shop order');
  });

  it('pauses while a cancellation asked after the purchase is open, and ends at delivery', async () => {
    const { customer, order, r } = await held('PURCHASED');
    await L.ok(r, '/rider/location', 'POST', { latitude: 27.004, longitude: 31.004 });
    const asked = await L.ok(customer, `/anything/orders/${order.id}/cancel`, 'POST', { reason: 'Synthetic: not needed' });
    assert.equal(asked.needsSupport, true);
    let body = await read(customer, order);
    assert.deepEqual([body.state, body.rider], ['PAUSED', null]);
    await L.db.supportTicket.update({ where: { id: asked.supportTicketId }, data: { status: 'RESOLVED' } });
    assert.equal((await read(customer, order)).state, 'ON_THE_WAY', 'support settled it; the Rider still carries the goods');
    await deliver(r, order);
    body = await read(customer, order);
    assert.deepEqual([body.state, body.rider, body.lastLocationAt, body.pickups, body.eta], ['ENDED', null, null, [], null], 'no position after delivery');
    await L.ok(customer, `/anything/orders/${order.id}/receipt`, 'POST', { answer: 'DISPUTED', note: 'Synthetic: one bag missing' });
    assert.equal((await read(customer, order)).state, 'ENDED');
  });

  it('pauses when the Rider account is switched off, and keeps to the shared limit of 30 a minute', async () => {
    const { customer, order, r } = await held();
    await L.db.user.update({ where: { id: r.id }, data: { isActive: false } });
    assert.equal((await read(customer, order)).state, 'PAUSED');
    await L.db.user.update({ where: { id: r.id }, data: { isActive: true } });
    let limited = 0;
    for (let i = 0; i < 31; i++) if ((await track(customer, order)).status === 429) limited++;
    assert.ok(limited >= 1, 'the 31st request in a minute is refused');
    assert.equal((await L.api(customer, `/orders/${order.id}/tracking`)).status, 429, 'one budget for shop orders and requests');
  });

  it('keeps ratings closed while the review window is unset', async () => {
    const { customer, order, r } = await held('DELIVERED');
    const res = await put(customer, order, r.profileId, { rating: 5 });
    assert.equal(res.status, 409); assert.match(res.body.message, /Reviews are not open/);
    const list = await L.ok(customer, `/anything/orders/${order.id}/reviews`);
    assert.equal(list.open, false); assert.deepEqual(list.items.map(i => [i.kind, i.subjectId, i.name, i.canReview, i.review]), [['RIDER', r.profileId, 'المندوب', false, null]]);
    assert.equal(await L.db.review.count({ where: { anythingOrderId: order.id } }), 0);
  });

  it('lets only the request customer rate its Rider once delivered, once, with one edit, counted in the Rider average', async () => {
    process.env.REVIEW_WINDOW_DAYS = '30';
    const accepted = await held();
    assert.equal((await put(accepted.customer, accepted.order, accepted.r.profileId, { rating: 4 })).status, 409, 'not delivered yet');
    assert.deepEqual((await L.ok(accepted.customer, `/anything/orders/${accepted.order.id}/reviews`)).items, []);

    const { customer, order, r } = await held('DELIVERED'), stranger = await L.user('CUSTOMER'), other = await L.rider();
    assert.equal((await put(stranger, order, r.profileId, { rating: 4 })).status, 404, 'another customer');
    assert.equal((await L.api(stranger, `/anything/orders/${order.id}/reviews`)).status, 404);
    assert.equal((await put(customer, order, other.profileId, { rating: 4 })).status, 404, 'a Rider who did not hold it');
    assert.equal((await put(customer, order, r.profileId, { rating: 4 }, 'SHOP')).status, 404, 'no shop to rate on a request');
    assert.equal((await put(customer, order, r.profileId, { rating: 4 }, 'DRIVER')).status, 400);
    for (const rating of [0, 6, 2.5, '5', null]) assert.equal((await put(customer, order, r.profileId, { rating })).status, 400, `rating ${rating}`);
    for (const actor of [L.support, L.admin, r]) assert.equal((await put(actor, order, r.profileId, { rating: 4 })).status, 403);
    assert.equal(await L.db.review.count({ where: { anythingOrderId: order.id } }), 0);

    const key = randomUUID(), first = await put(customer, order, r.profileId, { rating: 2, comment: 'اتأخر شوية' }, 'RIDER', key);
    assert.equal(first.status, 200); assert.deepEqual(Object.keys(first.body).sort(), ['id', 'rating', 'version']);
    assert.equal((await put(customer, order, r.profileId, { rating: 2, comment: 'اتأخر شوية' }, 'RIDER', key)).body.id, first.body.id, 'replay');
    assert.equal((await put(customer, order, r.profileId, { rating: 5 })).status, 409, 'a second rating without the version');
    const stored = await L.db.review.findUniqueOrThrow({ where: { id: first.body.id } });
    assert.deepEqual([stored.orderId, stored.anythingOrderId, stored.kind, stored.subjectId, stored.regionId, stored.isSandbox], [null, order.id, 'RIDER', r.profileId, L.region.id, false]);
    assert.deepEqual(await L.ok(r, '/rider/rating'), { average: 2, count: 1 });

    assert.equal((await put(customer, order, r.profileId, { rating: 4, comment: 'لا، كان كويس', expectedVersion: 0 })).status, 200);
    assert.match((await put(customer, order, r.profileId, { rating: 5, expectedVersion: 1 })).body.message, /edited once/);
    const list = await L.ok(customer, `/anything/orders/${order.id}/reviews`);
    assert.deepEqual([list.open, list.items[0].canReview, list.items[0].review], [true, false, { rating: 4, comment: 'لا، كان كويس', edited: true, version: 1 }]);
    assert.deepEqual(await L.ok(r, '/rider/rating'), { average: 4, count: 1 });

    // The Rider reports it; support sees it marked as an order-anything rating and hides it: the average drops it.
    assert.equal((await L.api(other, `/reviews/${first.body.id}/reports`, 'POST', { reasonCode: 'ABUSIVE' })).status, 404, 'another Rider cannot see it');
    await L.ok(r, `/reviews/${first.body.id}/reports`, 'POST', { reasonCode: 'FAKE' });
    const queue = await L.ok(L.support, `/moderation/reviews?regionId=${L.region.id}`), item = queue.items.find(i => i.id === first.body.id);
    assert.deepEqual([item.kind, item.source, item.rating], ['RIDER', 'ANYTHING', 4]);
    assert.ok(!JSON.stringify(item).includes(order.id) && !JSON.stringify(item).includes(customer.id), 'neither the request nor the writer is named');
    await L.ok(L.support, `/reviews/${first.body.id}/moderation`, 'POST', { action: 'HIDE', reason: 'Synthetic moderation', expectedVersion: 1 });
    assert.deepEqual(await L.ok(r, '/rider/rating'), { average: null, count: 0 });
    assert.deepEqual(await L.ok(L.support, `/moderation/riders/${r.profileId}/rating?regionId=${L.region.id}`), { average: null, count: 0 });
  });

  it('allows a disputed request to be rated, and closes the window after REVIEW_WINDOW_DAYS', async () => {
    process.env.REVIEW_WINDOW_DAYS = '2';
    const { customer, order, r } = await held('DELIVERED');
    await L.ok(customer, `/anything/orders/${order.id}/receipt`, 'POST', { answer: 'DISPUTED', note: 'Synthetic: wrong bread' });
    assert.equal((await L.ok(customer, `/anything/orders/${order.id}/reviews`)).open, true);
    await L.db.anythingOrder.update({ where: { id: order.id }, data: { deliveredAt: new Date(Date.now() - 3 * day) } });
    const late = await put(customer, order, r.profileId, { rating: 3 });
    assert.equal(late.status, 409); assert.match(late.body.message, /window/);
    assert.equal((await L.ok(customer, `/anything/orders/${order.id}/reviews`)).open, false);
    process.env.REVIEW_WINDOW_DAYS = '30';
    assert.equal((await put(customer, order, r.profileId, { rating: 3 })).status, 200, 'the window is read at the moment of use');
  });

  it('keeps exactly one source per review in the database, and only Riders for requests', async () => {
    const { customer, order, r } = await held('DELIVERED');
    const data = { regionId: L.region.id, kind: 'RIDER', subjectId: r.profileId, authorId: customer.id, rating: 3 };
    await assert.rejects(L.db.review.create({ data }), /Review_one_source|check constraint/i, 'no source');
    const routing = L.app.get(RoadRouting), ours = routing.provider;
    routing.provider = labRoads; // shop-order quotes in the lab need its synthetic road provider
    const shopOrder = await L.order(1).finally(() => { routing.provider = ours; });
    await assert.rejects(L.db.review.create({ data: { ...data, orderId: shopOrder.id, anythingOrderId: order.id } }), /Review_one_source|check constraint/i, 'two sources');
    await assert.rejects(L.db.review.create({ data: { ...data, kind: 'SHOP', subjectId: L.branches[0].id, anythingOrderId: order.id } }), /Review_one_source|check constraint/i, 'a shop on a request');
    await L.db.review.create({ data: { ...data, anythingOrderId: order.id } });
    await assert.rejects(L.db.review.create({ data: { ...data, anythingOrderId: order.id } }), /Unique constraint/i, 'one per request and Rider');
  });
});
