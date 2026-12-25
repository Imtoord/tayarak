import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { RoadRouting } from '../dist/logistics/routing.js';
import { anythingProblems } from '../dist/anything/anything-config.js';
import { restrictedTerms } from '../dist/anything/restricted.js';
import { hashPassword } from '../dist/identity/password.js';
import { fakePushOutbox, sendPendingPushes } from '../dist/notifications/push.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// "اطلب أي حاجة" (docs/production/ANYTHING_ORDERS.md), end to end through the public API with synthetic people, a
// synthetic road provider and a synthetic receipt photo. No real money, GPS or shop is involved.
const rules = { LIVE_COD_MAX_ORDER_PIASTERS: '1000000', LIVE_COD_MAX_OPEN_ORDERS: '3', LIVE_COD_SHOP_ACCEPT_MINUTES: '10', LIVE_COD_WEEK_START: '6' };
const names = ['LIVE_COD_REGIONS', 'ANYTHING_ORDERS_REGIONS', 'ANYTHING_MAX_GOODS_PIASTERS', 'ANYTHING_UNPINNED_ROUTE_METERS', 'PUSH_PROVIDER', ...Object.keys(rules)];
const receiptPhoto = readFileSync(new URL('../scripts/demo-pictures/box.jpg', import.meta.url));
let L, saved = {}, base;

const roads = () => { L.app.get(RoadRouting).provider = { matrix: async (points, vehicle) => { const seconds = points.map(a => points.map(b => a.lat === b.lat && a.lng === b.lng ? 0 : 120)); return { seconds, meters: seconds.map(r => r.map(n => n * 8)), provider: 'test-roads', profile: `osrm-${vehicle.toLowerCase()}`, isMock: false, obtainedAt: Date.now() }; } }; };
const open = (extra = {}) => Object.assign(process.env, { LIVE_COD_REGIONS: L.region.id, ANYTHING_ORDERS_REGIONS: L.region.id, ANYTHING_MAX_GOODS_PIASTERS: '200000', ANYTHING_UNPINNED_ROUTE_METERS: '' }, rules, extra);
const request = (extra = {}) => ({ regionId: L.region.id, items: [{ text: 'عيش بلدي', qty: 10 }, { text: 'جبنة رومي ربع', qty: 1 }, { text: 'كيس سكر', qty: 2 }], storeName: 'بقالة الحاج', storeLat: 27.002, storeLng: 31.002,
  destinationText: 'شارع ١٢، عمارة ٣', destinationLat: 27.009, destinationLng: 31.009, vehicleType: 'MOTORCYCLE', maxGoodsPiasters: 20000, locationConsent: true, ...extra });
async function upload(actor, id, body = receiptPhoto, key = randomUUID()) {
  const r = await fetch(`${base}/api/anything/rider/orders/${id}/receipt-image`, { method: 'POST', headers: { Authorization: `Bearer ${L.tokenOf(actor)}`, 'Content-Type': 'image/jpeg', 'Idempotency-Key': key }, body });
  return { status: r.status, body: await r.json() };
}
async function placed(extra) {
  const customer = await L.user('CUSTOMER');
  const quote = await L.ok(customer, '/anything/quotes', 'POST', request(extra));
  const order = await L.ok(customer, `/anything/orders/${quote.id}/confirm`, 'POST', { expectedVersion: quote.version, restrictedConsent: true });
  return { customer, quote, order };
}
const position = async rider => Object.fromEntries(Object.entries((await L.db.$queryRaw`SELECT * FROM tayarak_cash_ledger_rider_position(${rider.profileId})`)[0]).map(([k, v]) => [k, Number(v)]));
const row = id => L.db.anythingOrder.findUniqueOrThrow({ where: { id } });

describe('Order anything', { concurrency: false }, () => {
  before(async () => {
    for (const n of names) saved[n] = process.env[n];
    L = await openRecoveryLab({ vendors: 1 });
    base = await L.app.getUrl();
    roads();
    Object.assign(process.env, { LIVE_COD_REGIONS: '', ANYTHING_ORDERS_REGIONS: '' });
  }, { timeout: 180_000 });
  after(async () => { await L?.close(); for (const n of names) if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; });

  it('checks its settings at startup and never names their values', () => {
    const id = 'c'.repeat(25), other = 'd'.repeat(25);
    assert.deepEqual(anythingProblems({}), []);
    assert.deepEqual(anythingProblems({ ANYTHING_ORDERS_REGIONS: 'not a region' }), ['ANYTHING_ORDERS_REGIONS must be a comma-separated list of region IDs']);
    assert.match(anythingProblems({ ANYTHING_ORDERS_REGIONS: id, LIVE_COD_REGIONS: id }).join(), /ANYTHING_MAX_GOODS_PIASTERS must be set/);
    assert.match(anythingProblems({ ANYTHING_ORDERS_REGIONS: id, LIVE_COD_REGIONS: other, ANYTHING_MAX_GOODS_PIASTERS: '5000' }).join(), /must also be in LIVE_COD_REGIONS/);
    assert.deepEqual(anythingProblems({ ANYTHING_ORDERS_REGIONS: id, LIVE_COD_REGIONS: id, ANYTHING_MAX_GOODS_PIASTERS: '5000', ANYTHING_UNPINNED_ROUTE_METERS: '3000' }), []);
    for (const bad of [{ ANYTHING_MAX_GOODS_PIASTERS: '12.5' }, { ANYTHING_UNPINNED_ROUTE_METERS: '10' }]) assert.equal(anythingProblems(bad).length, 1, JSON.stringify(bad));
    assert.ok(!anythingProblems({ ANYTHING_MAX_GOODS_PIASTERS: 'secret-123' }).join().includes('secret-123'));
  });

  it('refuses forbidden goods by whole word, in Arabic spellings and English', () => {
    assert.deepEqual(restrictedTerms(['دواجن مجمدة', 'دوائر كهربا', 'حبل غسيل']), [], 'poultry and wires are not medicine');
    assert.deepEqual(restrictedTerms(['علبة سجائر']), ['سجاير']);
    assert.deepEqual(restrictedTerms(['والدواء بتاع ماما']), ['دواء']);
    assert.deepEqual(restrictedTerms(['زجاجة بيرة']), ['بيره']);
    assert.deepEqual(restrictedTerms(['Cigarettes please']), ['cigarettes']);
  });

  it('is closed by default and in a region without real orders', async () => {
    const customer = await L.user('CUSTOMER');
    assert.equal((await L.ok(customer, `/anything/regions/${L.region.id}/status`)).available, false);
    assert.equal((await L.api(customer, '/anything/quotes', 'POST', request())).status, 503);
    process.env.ANYTHING_ORDERS_REGIONS = L.region.id; process.env.ANYTHING_MAX_GOODS_PIASTERS = '200000';
    assert.equal((await L.api(customer, '/anything/quotes', 'POST', request())).status, 503, 'only where real cash-on-delivery orders are open');
    const r = await L.rider();
    assert.equal((await L.ok(r, '/anything/rider/board')).reason, 'CLOSED');
    process.env.ANYTHING_ORDERS_REGIONS = '';
    assert.equal(await L.db.anythingOrder.count(), 0);
  });

  it('quotes a fixed fee, then runs request → Rider → receipt → delivery with every amount on the ledger', async () => {
    open();
    const customer = await L.user('CUSTOMER');
    const status = await L.ok(customer, `/anything/regions/${L.region.id}/status`);
    assert.deepEqual([status.available, status.pinRequired, status.maxGoodsPiasters, status.vehicles.map(v => v.vehicleType)[0]], [true, true, 200000, 'MOTORCYCLE']);
    assert.equal((await L.api(customer, '/anything/quotes', 'POST', request({ storeLat: undefined, storeLng: undefined }))).status, 400, 'pin the shop while no fixed distance is set');
    const forbidden = await L.api(customer, '/anything/quotes', 'POST', request({ items: [{ text: 'علبة سجاير', qty: 1 }] }));
    assert.equal(forbidden.status, 422); assert.deepEqual(forbidden.body.terms, ['سجاير']);
    assert.equal((await L.api(customer, '/anything/quotes', 'POST', request({ maxGoodsPiasters: 200001 }))).status, 400, 'above the owner limit');
    const key = randomUUID();
    const quote = await L.ok(customer, '/anything/quotes', 'POST', request(), key);
    assert.deepEqual(await L.ok(customer, '/anything/quotes', 'POST', request(), key), quote, 'a double tap replays');
    assert.equal(quote.status, 'QUOTED');
    assert.equal(quote.routeMeters, 960); assert.equal(quote.feePiasters, 1100, 'base 10 EGP + 1 started km × 1 EGP');
    assert.equal(quote.maxToPayPiasters, 21100);
    assert.equal((await L.ok(customer, '/anything/orders')).length, 1);

    const r = await L.rider(), other = await L.rider();
    assert.equal((await L.ok(r, '/anything/rider/board')).open.length, 0, 'a quote is not a request yet');
    assert.equal((await L.api(customer, `/anything/orders/${quote.id}/confirm`, 'POST', { expectedVersion: quote.version })).status, 400, 'the no-forbidden-goods confirmation is required');
    const order = await L.ok(customer, `/anything/orders/${quote.id}/confirm`, 'POST', { expectedVersion: quote.version, restrictedConsent: true });
    assert.equal(order.status, 'OPEN'); assert.equal(order.feePiasters, quote.feePiasters);

    const board = await L.ok(r, '/anything/rider/board');
    const seen = board.open.find(o => o.id === order.id);
    assert.ok(seen); assert.equal(seen.earningsPiasters, 1100 - 220); assert.equal(seen.customerName, 'Synthetic'); assert.ok(seen.distanceMeters > 0);
    const car = await L.rider('CAR');
    assert.ok(!(await L.ok(car, '/anything/rider/board')).open.some(o => o.id === order.id), 'another vehicle does not see it');
    assert.equal((await L.api(car, `/anything/orders/${order.id}`)).status, 404);

    // Two Riders tap accept at the same moment: exactly one holds it.
    const [a, b] = await Promise.all([L.api(r, `/anything/rider/orders/${order.id}/accept`, 'POST', { expectedVersion: order.version }), L.api(other, `/anything/rider/orders/${order.id}/accept`, 'POST', { expectedVersion: order.version })]);
    assert.deepEqual([a.status, b.status].sort(), [201, 409]);
    const holder = a.status === 201 ? r : other, loser = holder === r ? other : r;
    // The first answer was lost and the Rider taps again: the request is theirs, and nothing is written twice.
    const again = await L.api(holder, `/anything/rider/orders/${order.id}/accept`, 'POST', { expectedVersion: order.version });
    assert.equal(again.status, 201, JSON.stringify(again.body)); assert.deepEqual(again.body, (a.status === 201 ? a : b).body);
    assert.equal(await L.db.anythingOrderEvent.count({ where: { anythingOrderId: order.id, kind: 'ACCEPTED' } }), 1);
    assert.equal((await L.api(loser, `/anything/rider/orders/${order.id}/accept`, 'POST', { expectedVersion: order.version })).status, 409);
    assert.equal((await L.api(loser, `/anything/rider/orders/${order.id}/purchase`, 'POST', { receiptPiasters: 100, imageId: 'x' })).status, 404, 'only the holder works it');
    assert.equal((await L.ok(customer, `/anything/orders/${order.id}`)).rider.name, 'Synthetic', 'the customer sees a first name only');

    // The goods cost more than the limit: the Rider asks, the customer agrees.
    assert.equal((await L.api(holder, `/anything/rider/orders/${order.id}/budget-request`, 'POST', { amountPiasters: 20000 })).status, 400, 'a raise must be above the limit');
    await L.ok(holder, `/anything/rider/orders/${order.id}/budget-request`, 'POST', { amountPiasters: 25000, note: 'الجبنة غليت' });
    assert.equal((await L.api(holder, `/anything/rider/orders/${order.id}/budget-request`, 'POST', { amountPiasters: 26000 })).status, 409, 'one question at a time');
    let mine = await L.ok(customer, `/anything/orders/${order.id}`);
    assert.deepEqual([mine.canAnswerBudget, mine.requestedGoodsPiasters, mine.requestedNote], [true, 25000, 'الجبنة غليت']);
    mine = await L.ok(customer, `/anything/orders/${order.id}/budget`, 'POST', { approve: true });
    assert.deepEqual([mine.maxGoodsPiasters, mine.requestedGoodsPiasters], [25000, null]);

    // Receipt photo: cleaned like product pictures; a wrong type is refused.
    const bad = await fetch(`${base}/api/anything/rider/orders/${order.id}/receipt-image`, { method: 'POST', headers: { Authorization: `Bearer ${L.tokenOf(holder)}`, 'Content-Type': 'image/png', 'Idempotency-Key': randomUUID() }, body: receiptPhoto });
    assert.equal(bad.status, 415);
    const photo = await upload(holder, order.id);
    assert.equal(photo.status, 201, JSON.stringify(photo.body));
    assert.equal((await upload(loser, order.id)).status, 404);
    assert.equal((await L.api(holder, `/anything/rider/orders/${order.id}/purchase`, 'POST', { receiptPiasters: 25001, imageId: photo.body.imageId })).status, 409, 'never above the limit');
    assert.equal((await L.api(holder, `/anything/rider/orders/${order.id}/purchase`, 'POST', { receiptPiasters: 100, imageId: photo.body.imageId, unavailableItems: [0, 1, 2] })).status, 400, 'nothing found means giving it back');
    const buyKey = randomUUID();
    const bought = await L.ok(holder, `/anything/rider/orders/${order.id}/purchase`, 'POST', { receiptPiasters: 23450, imageId: photo.body.imageId, unavailableItems: [2] }, buyKey);
    assert.deepEqual(await L.ok(holder, `/anything/rider/orders/${order.id}/purchase`, 'POST', { receiptPiasters: 23450, imageId: photo.body.imageId, unavailableItems: [2] }, buyKey), bought, 'a double tap replays');
    assert.equal(await L.db.cashLedgerEntry.count({ where: { anythingOrderId: order.id } }), 1);
    mine = await L.ok(customer, `/anything/orders/${order.id}`);
    assert.deepEqual([mine.status, mine.receiptPiasters, mine.toPayPiasters, mine.hasReceiptImage, mine.items[2].unavailable, mine.canCancel, mine.needsSupportToCancel], ['PURCHASED', 23450, 24550, true, true, false, true]);
    const seenPhoto = await fetch(`${base}/api/anything/orders/${order.id}/receipt-image`, { headers: { Authorization: `Bearer ${L.tokenOf(customer)}` } });
    assert.equal(seenPhoto.headers.get('content-type'), 'image/jpeg'); assert.ok((await seenPhoto.arrayBuffer()).byteLength > 100);
    const stranger = await L.user('CUSTOMER');
    assert.equal((await fetch(`${base}/api/anything/orders/${order.id}/receipt-image`, { headers: { Authorization: `Bearer ${L.tokenOf(stranger)}` } })).status, 404);
    let p = await position(holder);
    assert.equal(p.goods_paid_to_shops_piasters, 23450); assert.equal(p.net_cash_piasters, -23450, 'the Rider\'s own cash went out');

    assert.equal((await L.api(holder, `/anything/rider/orders/${order.id}/delivery`, 'POST', { goodsPiasters: 23451, feePiasters: 1100 })).status, 409);
    const done = await L.ok(holder, `/anything/rider/orders/${order.id}/delivery`, 'POST', { goodsPiasters: 23450, feePiasters: 1100 });
    assert.equal(done.status, 'DELIVERED'); assert.equal(done.entries.length, 3);
    const rows = await L.db.cashLedgerEntry.findMany({ where: { anythingOrderId: order.id } });
    const sum = kind => rows.filter(x => x.kind === kind).reduce((s, x) => s + x.amountPiasters, 0);
    assert.deepEqual([sum('ANYTHING_GOODS_PURCHASE'), sum('ANYTHING_GOODS_COLLECTION'), sum('CUSTOMER_FEE_COLLECTION'), sum('RIDER_COMMISSION_ACCRUAL')], [23450, 23450, 1100, 220]);
    assert.ok(rows.every(x => x.orderId === null && x.vendorOrderId === null));
    p = await position(holder);
    assert.deepEqual([p.net_cash_piasters, p.commission_outstanding_piasters], [1100, 220], 'goods in = goods out; the fee stays, commission owed');
    const week = await L.ok(holder, '/live/rider/statement');
    assert.ok(week.rows.some(x => x.anythingOrderId === order.id && x.kind === 'ANYTHING_GOODS_COLLECTION'), 'on the Rider\'s statement');
    assert.equal(week.totals.feesCollectedPiasters, 1100);

    await L.ok(customer, `/anything/orders/${order.id}/receipt`, 'POST', { answer: 'CONFIRMED' });
    assert.equal((await L.api(customer, `/anything/orders/${order.id}/receipt`, 'POST', { answer: 'DISPUTED', note: 'late' })).status, 409, 'answered once');
    const events = (await L.ok(L.admin, `/anything/orders/${order.id}`)).events.map(e => e.kind);
    assert.deepEqual(events, ['QUOTED', 'CONFIRMED', 'ACCEPTED', 'BUDGET_REQUESTED', 'BUDGET_APPROVED', 'RECEIPT_PHOTO', 'PURCHASED', 'DELIVERED', 'RECEIPT_CONFIRMED']);
    const kinds = (await L.db.anythingOrderNotice.findMany({ where: { anythingOrderId: order.id, recipientId: customer.id }, orderBy: { createdAt: 'asc' } })).map(n => n.kind);
    assert.deepEqual(kinds, ['ANYTHING_ACCEPTED', 'ANYTHING_BUDGET_REQUEST', 'ANYTHING_PURCHASED', 'ANYTHING_DELIVERED']);

    // Push goes through the same worker as order notices.
    process.env.PUSH_PROVIDER = 'fake';
    await L.db.deviceToken.create({ data: { userId: customer.id, token: 'anything-phone-' + randomUUID(), platform: 'ANDROID' } });
    fakePushOutbox.length = 0;
    assert.ok(await sendPendingPushes(L.db) >= 4);
    assert.ok(fakePushOutbox.some(m => m.data.anythingOrderId === order.id && m.title.includes('اتسلّم')));
    delete process.env.PUSH_PROVIDER;
  });

  it('keeps each request to its own customer, Rider and region staff', async () => {
    open();
    const { customer, order } = await placed();
    const stranger = await L.user('CUSTOMER'), outsider = await L.user('ADMIN');
    for (const [actor, path, method, body] of [[stranger, `/anything/orders/${order.id}`], [stranger, `/anything/orders/${order.id}/cancel`, 'POST', { reason: 'x' }], [outsider, `/anything/orders/${order.id}`], [outsider, `/anything/regions/${L.region.id}/orders`]])
      assert.equal((await L.api(actor, path, method, body)).status, 404, `${path} by a stranger`);
    assert.equal((await L.api(customer, `/anything/rider/board`)).status, 403);
    assert.equal((await L.api(customer, `/anything/orders/${order.id}/assign`, 'POST', { riderId: 'x', reason: 'x', expectedVersion: 0 })).status, 403);
    assert.ok((await L.ok(L.support, `/anything/regions/${L.region.id}/orders`)).some(o => o.id === order.id), 'support of the region sees it');
    assert.equal((await L.ok(customer, `/anything/orders`)).filter(o => o.id === order.id).length, 1);
    assert.equal((await L.ok(stranger, `/anything/orders`)).length, 0);
    await L.ok(customer, `/anything/orders/${order.id}/cancel`, 'POST', { reason: 'Synthetic: changed my mind' });
  });

  it('refuses a stale or changed quote, and limits open requests per customer', async () => {
    open();
    const customer = await L.user('CUSTOMER');
    const quote = await L.ok(customer, '/anything/quotes', 'POST', request());
    await L.ok(L.admin, `/admin/regions/${L.region.id}/vehicles/MOTORCYCLE/tariffs`, 'POST', { basePiasters: 1500, perStartedKmPiasters: 100, extraPickupPiasters: 100, minPiasters: 1000, commissionBps: 2000, reason: 'Synthetic new tariff' });
    assert.equal((await L.api(customer, `/anything/orders/${quote.id}/confirm`, 'POST', { expectedVersion: quote.version, restrictedConsent: true })).status, 409, 'the price changed');
    const fresh = await L.ok(customer, '/anything/quotes', 'POST', request());
    assert.equal(fresh.feePiasters, 1600);
    // A quote past its time (written directly: the API never back-dates one) is gone for the customer.
    const { id: _id, createdAt: _c, updatedAt: _u, ...copy } = await row(fresh.id);
    const stale = await L.db.anythingOrder.create({ data: { ...copy, quoteExpiresAt: new Date(Date.now() - 1000) } });
    assert.equal((await L.api(customer, `/anything/orders/${stale.id}/confirm`, 'POST', { expectedVersion: stale.version, restrictedConsent: true })).status, 404, 'an expired quote is gone');
    assert.ok(!(await L.ok(customer, '/anything/orders')).some(o => o.id === stale.id));
    for (let i = 0; i < 3; i++) { const q = await L.ok(customer, '/anything/quotes', 'POST', request()); await L.ok(customer, `/anything/orders/${q.id}/confirm`, 'POST', { expectedVersion: q.version, restrictedConsent: true }); }
    const fourth = await L.ok(customer, '/anything/quotes', 'POST', request());
    assert.equal((await L.api(customer, `/anything/orders/${fourth.id}/confirm`, 'POST', { expectedVersion: fourth.version, restrictedConsent: true })).status, 409, 'LIVE_COD_MAX_OPEN_ORDERS');
    process.env.ANYTHING_UNPINNED_ROUTE_METERS = '3000';
    const unpinned = await L.ok(await L.user('CUSTOMER'), '/anything/quotes', 'POST', request({ storeName: null, storeLat: null, storeLng: null }));
    assert.deepEqual([unpinned.routeMeters, unpinned.feePiasters, unpinned.storeLat], [3000, 1800, null], 'the owner\'s fixed distance when no shop is pinned');
    for (const o of await L.db.anythingOrder.findMany({ where: { customerId: customer.id, status: 'OPEN' } })) await L.ok(customer, `/anything/orders/${o.id}/cancel`, 'POST', { reason: 'Synthetic tidy-up' });
  });

  it('lets the customer cancel until purchase, then only through support; staff and the forbidden-goods report end it', async () => {
    open();
    const r = await L.rider();
    // Before purchase: the Rider is told, the customer pays nothing.
    let { customer, order } = await placed();
    let held = await L.ok(r, `/anything/rider/orders/${order.id}/accept`, 'POST', { expectedVersion: order.version });
    assert.equal((await L.ok(customer, `/anything/orders/${order.id}/cancel`, 'POST', { reason: 'Synthetic: found it at home' })).status, 'CANCELLED');
    assert.equal((await L.db.anythingOrderNotice.count({ where: { anythingOrderId: order.id, kind: 'ANYTHING_CANCELLED' } })), 1);
    for (const refused of [await L.api(r, `/anything/rider/orders/${order.id}/purchase`, 'POST', { receiptPiasters: 100, imageId: 'x' }), await upload(r, order.id)]) assert.deepEqual([refused.status, refused.body.message], [409, 'This request is cancelled'], 'the Rider in the shop reads why');

    // Giving it back makes it OPEN for others; a forbidden request is reported and ends.
    ({ customer, order } = await placed());
    held = await L.ok(r, `/anything/rider/orders/${order.id}/accept`, 'POST', { expectedVersion: order.version });
    const back = await L.ok(r, `/anything/rider/orders/${order.id}/release`, 'POST', { reason: 'Synthetic: bike broke down' });
    assert.deepEqual([back.status, (await row(order.id)).riderId], ['OPEN', null]);
    held = await L.ok(r, `/anything/rider/orders/${order.id}/accept`, 'POST', { expectedVersion: back.version });
    await L.ok(r, `/anything/rider/orders/${order.id}/report`, 'POST', { reason: 'Synthetic: the note asks for medicine' });
    assert.deepEqual([(await row(order.id)).status, (await row(order.id)).cancelledBy], ['CANCELLED', 'RESTRICTED']);

    // After purchase: the customer's cancel opens one support request and changes nothing.
    ({ customer, order } = await placed());
    held = await L.ok(r, `/anything/rider/orders/${order.id}/accept`, 'POST', { expectedVersion: order.version });
    const photo = await upload(r, order.id);
    await L.ok(r, `/anything/rider/orders/${order.id}/purchase`, 'POST', { receiptPiasters: 5000, imageId: photo.body.imageId });
    const ask = await L.ok(customer, `/anything/orders/${order.id}/cancel`, 'POST', { reason: 'Synthetic: too late' });
    assert.deepEqual([ask.needsSupport, (await row(order.id)).status], [true, 'PURCHASED']);
    assert.equal((await L.ok(customer, `/anything/orders/${order.id}/cancel`, 'POST', { reason: 'Synthetic: again' })).supportTicketId, ask.supportTicketId, 'one request, not two');
    // Staff end it; the Rider's purchase stays on the ledger for support (owner decision D19).
    assert.equal((await L.ok(L.admin, `/anything/orders/${order.id}/cancel`, 'POST', { reason: 'Synthetic: customer unreachable' })).status, 'CANCELLED');
    assert.equal((await position(r)).goods_paid_to_shops_piasters >= 5000, true);
    assert.equal((await L.ok(r, '/anything/rider/board')).mine.length, 0, 'the Rider is free again');
    void held;
  });

  it('respects the Rider cash limit, staff assignment checks and the database rules', async () => {
    open();
    const small = await L.rider();
    await L.db.rider.update({ where: { id: small.profileId }, data: { cashLimitPiasters: 10000 } });
    const { order } = await placed();
    assert.equal((await L.api(small, `/anything/rider/orders/${order.id}/accept`, 'POST', { expectedVersion: order.version })).status, 409, 'cash exposure limit');
    const offline = await L.rider();
    await L.ok(offline, '/rider/availability', 'POST', { online: false, locationConsent: true });
    assert.equal((await L.ok(offline, '/anything/rider/board')).reason, 'OFFLINE');
    assert.equal((await L.api(L.support, `/anything/orders/${order.id}/assign`, 'POST', { riderId: small.profileId, reason: 'x', expectedVersion: order.version })).status, 403, 'admins assign, support does not');
    const r = await L.rider();
    const assigned = await L.ok(L.admin, `/anything/orders/${order.id}/assign`, 'POST', { riderId: r.profileId, reason: 'Synthetic: nobody took it', expectedVersion: order.version });
    assert.equal(assigned.status, 'ACCEPTED');
    // The Rider reads that a job was given to them; the customer reads that a Rider took the request.
    const told = await L.db.anythingOrderNotice.findMany({ where: { anythingOrderId: order.id, kind: { not: 'ANYTHING_OFFER' } }, select: { recipientId: true, kind: true } });
    assert.deepEqual(told.map(n => [n.recipientId === r.id ? 'RIDER' : 'CUSTOMER', n.kind]).sort(), [['CUSTOMER', 'ANYTHING_ACCEPTED'], ['RIDER', 'ANYTHING_ASSIGNED']]);
    assert.equal((await L.ok(r, '/notifications?anything=1')).items[0].title, 'اتعيّن عليك طلب «اطلب أي حاجة» جديد');
    // Accepting a request one already holds (the first answer was lost) answers with it and changes nothing.
    const again = await L.ok(r, `/anything/rider/orders/${order.id}/accept`, 'POST', { expectedVersion: order.version });
    assert.deepEqual([again.id, again.status, again.version, (await row(order.id)).version], [order.id, 'ACCEPTED', assigned.version, assigned.version]);
    assert.equal(await L.db.anythingOrderEvent.count({ where: { anythingOrderId: order.id, kind: 'ACCEPTED' } }), 0);
    const { order: second } = await placed();
    assert.equal((await L.api(r, `/anything/rider/orders/${second.id}/accept`, 'POST', { expectedVersion: second.version })).status, 409, 'one request at a time');

    // PostgreSQL refuses what the API never does.
    await assert.rejects(L.db.anythingOrder.update({ where: { id: order.id }, data: { feePiasters: 1 } }), /keeps what was quoted/);
    await assert.rejects(L.db.anythingOrder.update({ where: { id: order.id }, data: { maxGoodsPiasters: 100 } }), /only rises/);
    await assert.rejects(L.db.anythingOrder.update({ where: { id: order.id }, data: { status: 'DELIVERED' } }), /cannot go from ACCEPTED to DELIVERED/);
    await assert.rejects(L.db.anythingOrder.update({ where: { id: order.id }, data: { receiptPiasters: order.maxGoodsPiasters + 1 } }), /AnythingOrder_values_valid/);
    const base = { amountPiasters: 100, riderId: r.profileId, actorId: r.id, actorRole: 'RIDER', occurredAt: new Date() };
    await assert.rejects(L.db.cashLedgerEntry.create({ data: { ...base, kind: 'ANYTHING_GOODS_PURCHASE', idempotencyKey: randomUUID() } }), /parties_by_kind/, 'a purchase names its request');
    await assert.rejects(L.db.cashLedgerEntry.create({ data: { ...base, kind: 'ANYTHING_GOODS_PURCHASE', anythingOrderId: order.id, riderId: small.profileId, actorId: small.id, idempotencyKey: randomUUID() } }), /request's Rider/);
    const first = await L.db.cashLedgerEntry.create({ data: { ...base, kind: 'ANYTHING_GOODS_PURCHASE', anythingOrderId: order.id, idempotencyKey: randomUUID() } });
    await assert.rejects(L.db.cashLedgerEntry.create({ data: { ...base, kind: 'ANYTHING_GOODS_PURCHASE', anythingOrderId: order.id, revision: 2, idempotencyKey: randomUUID() } }), /Only one live/);
    const event = await L.db.anythingOrderEvent.findFirstOrThrow({ where: { anythingOrderId: order.id } });
    await assert.rejects(L.db.anythingOrderEvent.update({ where: { id: event.id }, data: { kind: 'EDITED' } }), /append-only/);

    // A wrong purchase row is corrected the usual way: one staff member asks, another approves.
    const finance = await L.user('FINANCE'); await L.db.regionMembership.create({ data: { userId: finance.id, regionId: L.region.id } });
    const asked = await L.ok(finance, `/live/ledger/${first.id}/reversal-requests`, 'POST', { reason: 'Synthetic: recorded by hand in a test' });
    await L.ok(L.admin, `/live/reversal-requests/${asked.requestId}/decision`, 'POST', { approve: true });
    assert.equal((await position(r)).goods_paid_to_shops_piasters, 0);
  });

  it('offers a request to the free Riders of its vehicle, and only while they could take it', async () => {
    open();
    const offers = async (id, rider) => (await L.db.anythingOrderNotice.findMany({ where: { anythingOrderId: id, recipientId: rider.id, kind: 'ANYTHING_OFFER' }, orderBy: { createdAt: 'asc' } })).map(n => n.readAt === null);
    const list = async rider => (await L.ok(rider, '/anything/rider/board')).open.map(o => o.id);
    const near = await L.rider(), other = await L.rider(), driver = await L.rider('TUKTUK'), poor = await L.rider(), away = await L.rider();
    await L.db.rider.update({ where: { id: poor.profileId }, data: { cashLimitPiasters: 10000 } });
    await L.ok(away, '/rider/availability', 'POST', { online: false, locationConsent: true });
    const { order } = await placed();
    assert.deepEqual([await offers(order.id, near), await offers(order.id, other), await offers(order.id, driver), await offers(order.id, away), await offers(order.id, poor)], [[true], [true], [], [], []]);
    assert.equal((await L.ok(near, '/notifications?anything=1')).items[0].title, 'طلب «اطلب أي حاجة» جديد قريب منك • راجعه وقرّر');
    assert.deepEqual([(await list(near)).includes(order.id), (await list(driver)).includes(order.id), (await list(poor)).includes(order.id)], [true, false, false], 'another vehicle, or no room for the goods, never sees it');
    // However many wait that are above their cash room, one that fits is on their list, and they are told of it.
    const { id: _id, createdAt: _c, updatedAt: _u, ...like } = await row(order.id);
    await L.db.anythingOrder.createMany({ data: Array.from({ length: 31 }, () => ({ ...like, unavailableItems: [], notes: 'waits longer', confirmedAt: new Date(Date.now() - 3_600_000) })) });
    const { order: small } = await placed({ maxGoodsPiasters: 9000 });
    assert.deepEqual([await list(poor), await offers(small.id, poor)], [[small.id], [true]]);
    await L.db.anythingOrder.deleteMany({ where: { notes: 'waits longer' } });
    // A tuk-tuk request goes to the tuk-tuk only.
    const { order: big } = await placed({ vehicleType: 'TUKTUK' });
    assert.deepEqual([await offers(big.id, driver), await offers(big.id, near)], [[true], []]);
    assert.deepEqual([(await list(driver)).includes(big.id), (await list(near)).includes(big.id)], [true, false]);
    assert.equal((await L.api(near, `/anything/rider/orders/${big.id}/accept`, 'POST', { expectedVersion: big.version })).status, 409);
    assert.equal((await L.api(near, `/anything/rider/orders/${big.id}/decline`, 'POST', {})).status, 404);
    // «مش هقدر» takes it off this Rider's list only, however often it is said.
    for (let i = 0; i < 2; i++) assert.deepEqual(await L.ok(near, `/anything/rider/orders/${order.id}/decline`, 'POST', {}), { id: order.id, declined: true });
    assert.equal(await L.db.anythingOrderEvent.count({ where: { anythingOrderId: order.id, kind: 'DECLINED' } }), 1);
    assert.deepEqual([(await list(near)).includes(order.id), (await list(other)).includes(order.id), (await row(order.id)).status, await offers(order.id, near)], [false, true, 'OPEN', [false]]);
    // Taken: nobody is still told of it, and the Rider who holds it is offered nothing more.
    const { order: later } = await placed();
    await L.ok(other, `/anything/rider/orders/${order.id}/accept`, 'POST', { expectedVersion: order.version });
    assert.equal(await L.db.anythingOrderNotice.count({ where: { anythingOrderId: order.id, kind: 'ANYTHING_OFFER', readAt: null } }), 0);
    assert.deepEqual([await list(other), (await list(near)).includes(later.id)], [[], true]);
    assert.equal((await L.api(other, `/anything/rider/orders/${order.id}/decline`, 'POST', {})).status, 409, 'giving it back is another step');
    // Given back: offered again to whoever is free now, not to the two who let it go.
    const fresh = await L.rider();
    await L.ok(other, `/anything/rider/orders/${order.id}/release`, 'POST', { reason: 'Synthetic: a flat tyre' });
    assert.deepEqual([await offers(order.id, fresh), await offers(order.id, near), await offers(order.id, other)], [[true], [false], [false]]);
    assert.deepEqual([(await list(fresh)).includes(order.id), (await list(near)).includes(order.id), (await list(other)).includes(order.id)], [true, false, false]);
  });

  it('closes the customer\'s receipt answer 7 days after delivery; support can still help', async () => {
    open();
    const { customer, order } = await placed(), rider = await L.rider();
    await L.ok(rider, `/anything/rider/orders/${order.id}/accept`, 'POST', { expectedVersion: order.version });
    const photo = await upload(rider, order.id);
    await L.ok(rider, `/anything/rider/orders/${order.id}/purchase`, 'POST', { receiptPiasters: 9000, imageId: photo.body.imageId });
    await L.ok(rider, `/anything/rider/orders/${order.id}/delivery`, 'POST', { goodsPiasters: 9000, feePiasters: order.feePiasters });
    const fresh = await L.ok(customer, `/anything/orders/${order.id}`);
    assert.equal(fresh.canAnswerReceipt, true);
    assert.equal(new Date(fresh.receiptAnswerUntil).getTime() - new Date(fresh.deliveredAt).getTime(), 7 * 86_400_000);
    await L.db.$executeRaw`UPDATE "AnythingOrder" SET "deliveredAt" = now() - interval '7 days 1 minute' WHERE id = ${order.id}`;
    assert.equal((await L.ok(customer, `/anything/orders/${order.id}`)).canAnswerReceipt, false);
    const late = await L.api(customer, `/anything/orders/${order.id}/receipt`, 'POST', { answer: 'DISPUTED', note: 'Synthetic: noticed late' });
    assert.equal(late.status, 409); assert.match(late.body.message, /contact support/);
    assert.equal((await L.api(customer, `/anything/orders/${order.id}/receipt`, 'POST', { answer: 'CONFIRMED' })).status, 409);
    assert.equal((await row(order.id)).receiptAnswer, null);
  });

  /** Asks to delete an account the way the apps do. The answer's status: 204 deleted, 409 something is still open. */
  async function leave(who) {
    const password = 'Nile-boat-' + randomUUID().slice(0, 8);
    await L.db.user.update({ where: { id: who.id }, data: { passwordHash: await hashPassword(password) } });
    return (await fetch(`${base}/api/auth/account/deletion`, { method: 'POST', headers: { Authorization: `Bearer ${L.tokenOf(who)}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ password, confirm: 'DELETE' }) })).status;
  }
  async function bought(r, order, receiptPiasters = 15000) {
    await L.ok(r, `/anything/rider/orders/${order.id}/accept`, 'POST', { expectedVersion: order.version });
    return L.ok(r, `/anything/rider/orders/${order.id}/purchase`, 'POST', { receiptPiasters, imageId: (await upload(r, order.id)).body.imageId });
  }

  it('an account with an open request stays until it is over, for the customer and for the Rider who holds it', async () => {
    open();
    const undecided = await L.user('CUSTOMER'); await L.ok(undecided, '/anything/quotes', 'POST', request());
    assert.equal(await leave(undecided), 204, 'a price nobody accepted is not an open request');

    const { customer, order } = await placed(), r = await L.rider();
    assert.equal(await leave(customer), 409, 'waiting for a Rider');
    const accepted = await L.ok(r, `/anything/rider/orders/${order.id}/accept`, 'POST', { expectedVersion: order.version });
    assert.deepEqual([await leave(customer), await leave(r)], [409, 409], 'a Rider is on the way');
    const purchased = await L.ok(r, `/anything/rider/orders/${order.id}/purchase`, 'POST', { receiptPiasters: 15000, imageId: (await upload(r, order.id)).body.imageId });
    assert.equal(accepted.status, 'ACCEPTED');
    assert.deepEqual([await leave(customer), await leave(r)], [409, 409], 'the Rider carries goods they paid for');
    await L.ok(r, `/anything/rider/orders/${order.id}/delivery`, 'POST', { goodsPiasters: 15000, feePiasters: purchased.feePiasters });
    // A disputed one waits for its support request, like an order.
    const { ticketId } = await L.ok(customer, `/anything/orders/${order.id}/receipt`, 'POST', { answer: 'DISPUTED', note: 'ناقص كيس سكر' });
    assert.equal(await leave(customer), 409, 'support has not answered the complaint');
    await L.db.supportTicket.update({ where: { id: ticketId }, data: { status: 'RESOLVED' } });
    assert.equal(await leave(customer), 204);

    const given = await placed(), back = await L.rider();
    await L.ok(back, `/anything/rider/orders/${given.order.id}/accept`, 'POST', { expectedVersion: given.order.version });
    await L.ok(back, `/anything/rider/orders/${given.order.id}/release`, 'POST', { reason: 'Synthetic: flat tyre' });
    assert.equal(await leave(back), 204, 'a request handed back holds nobody');
    await L.ok(given.customer, `/anything/orders/${given.order.id}/cancel`, 'POST', { reason: 'Synthetic' });
    assert.equal(await leave(given.customer), 204);
  });

  it('a Rider leaves with the fees they earned, and not while goods money, commission or a fault charge is open', async () => {
    open();
    const finance = await L.user('FINANCE'), second = await L.user('FINANCE');
    for (const f of [finance, second]) await L.db.regionMembership.create({ data: { userId: f.id, regionId: L.region.id } });
    const pay = async (r, kind, amountPiasters) => {
      const paid = await L.ok(finance, `/live/riders/${r.profileId}/${kind}`, 'POST', { amountPiasters, evidenceReference: `synthetic-slip-${randomUUID()}` });
      await L.ok(second, `/live/ledger/${paid.entryId}/answer`, 'POST', { answer: 'CONFIRMED' });
    };
    const r = await L.rider(), { order } = await placed(), { feePiasters } = await bought(r, order);
    await L.ok(r, `/anything/rider/orders/${order.id}/delivery`, 'POST', { goodsPiasters: 15000, feePiasters });
    assert.equal(await leave(r), 409, 'commission is due');
    await pay(r, 'commission-payments', (await position(r)).commission_outstanding_piasters);
    const fault = await L.ok(L.support, '/live/rider-faults', 'POST', { anythingOrderId: order.id, reason: 'Synthetic: damaged on the way' });
    await L.ok(finance, `/live/rider-faults/${fault.id}/decision`, 'POST', { approve: true, note: 'Synthetic: photos confirm' });
    assert.equal(await leave(r), 409, 'a fault charge is owed to the platform');
    await pay(r, 'charge-payments', feePiasters);

    // Goods nobody took: what the Rider paid is still out until the platform pays it back.
    const refused = await placed(); await bought(r, refused.order);
    await L.ok(L.support, `/anything/orders/${refused.order.id}/refusal`, 'POST', { note: 'Synthetic: refused at the door' });
    assert.equal((await position(r)).commission_outstanding_piasters, 0);
    assert.equal(await leave(r), 409, 'the Rider is still owed for the goods');
    await L.ok(finance, `/anything/orders/${refused.order.id}/reimbursement`, 'POST', { evidenceReference: 'synthetic-office-cash' });

    // A second delivery, so that kept fees remain after everything is paid.
    const again = await placed(), fee = (await bought(r, again.order)).feePiasters;
    await L.ok(r, `/anything/rider/orders/${again.order.id}/delivery`, 'POST', { goodsPiasters: 15000, feePiasters: fee });
    await pay(r, 'commission-payments', (await position(r)).commission_outstanding_piasters);
    const settled = await position(r);
    assert.deepEqual([settled.commission_outstanding_piasters, settled.charges_outstanding_piasters], [0, 0]); assert.ok(settled.net_cash_piasters > 0, 'their own earnings');
    assert.equal(await leave(r), 204);
    assert.deepEqual(await position(r), settled, 'the ledger stays as it was');
  });

  it('clears the receipt photo of a long-finished request (RETENTION_ANYTHING_RECEIPTS_DAYS) and keeps every money record', async () => {
    open();
    const purge = days => promisify(execFile)(process.execPath, ['scripts/retention.mjs'], { env: { ...process.env, ...Object.fromEntries(['RETENTION_RIDER_LOCATION_HOURS', 'RETENTION_CHAT_DAYS', 'RETENTION_SUPPORT_DAYS', 'RETENTION_RECEIPTS_DAYS', 'RETENTION_CHALLENGES_DAYS', 'RETENTION_JOIN_REQUESTS_DAYS', 'RETENTION_PARCEL_PHOTOS_DAYS'].map(k => [k, ''])), RETENTION_ANYTHING_RECEIPTS_DAYS: days }, windowsHide: true });
    const bought = async () => {
      const { customer, order } = await placed(), rider = await L.rider();
      await L.ok(rider, `/anything/rider/orders/${order.id}/accept`, 'POST', { expectedVersion: order.version });
      const photo = await upload(rider, order.id);
      await L.ok(rider, `/anything/rider/orders/${order.id}/purchase`, 'POST', { receiptPiasters: 12000, imageId: photo.body.imageId });
      return { customer, rider, id: order.id, imageId: photo.body.imageId, fee: order.feePiasters };
    };
    const delivered = async () => { const x = await bought(); await L.ok(x.rider, `/anything/rider/orders/${x.id}/delivery`, 'POST', { goodsPiasters: 12000, feePiasters: x.fee }); return x; };
    const old = await delivered(), recent = await delivered(), active = await bought();
    const cancelled = await bought(); await L.ok(L.admin, `/anything/orders/${cancelled.id}/cancel`, 'POST', { reason: 'Synthetic: customer unreachable' });
    // Evidence a customer may still need: still inside the answer window, disputed, or under an open support request.
    const unanswered = await delivered(), confirmed = await delivered(), disputed = await delivered(), supported = await delivered();
    await L.ok(confirmed.customer, `/anything/orders/${confirmed.id}/receipt`, 'POST', { answer: 'CONFIRMED' });
    await L.ok(disputed.customer, `/anything/orders/${disputed.id}/receipt`, 'POST', { answer: 'DISPUTED', note: 'Synthetic: wrong brand' });
    const now = new Date();
    await L.db.supportTicket.create({ data: { regionId: L.region.id, openedById: supported.customer.id, topic: 'ITEMS', createdAt: now, lastMessageAt: now, messages: { create: { authorId: supported.customer.id, fromStaff: false, body: `Order anything ${supported.id}: synthetic question about the receipt`, createdAt: now } } } });
    await L.db.$executeRaw`UPDATE "AnythingOrder" SET "updatedAt" = now() - interval '91 days' WHERE id IN (${old.id}, ${active.id}, ${cancelled.id}, ${unanswered.id}, ${confirmed.id}, ${disputed.id}, ${supported.id})`;
    await L.db.$executeRaw`UPDATE "AnythingOrder" SET "deliveredAt" = now() - interval '91 days' WHERE id IN (${old.id}, ${disputed.id}, ${supported.id})`;
    await L.db.$executeRaw`UPDATE "AnythingOrder" SET "deliveredAt" = now() - interval '3 days' WHERE id IN (${unanswered.id}, ${confirmed.id})`;
    const money = async id => ({ order: await row(id), ledger: await L.db.cashLedgerEntry.findMany({ where: { anythingOrderId: id }, orderBy: { id: 'asc' } }), events: await L.db.anythingOrderEvent.count({ where: { anythingOrderId: id } }), audit: await L.db.auditLog.count({ where: { entityId: id } }) });
    const before = await money(old.id);
    assert.equal(before.ledger.length, 4);
    const bytesOf = id => L.db.anythingReceiptImage.findUniqueOrThrow({ where: { id } });

    // Unset: named in the output, nothing cleared.
    assert.match((await purge('')).stdout, /RETENTION_ANYTHING_RECEIPTS_DAYS: not set, nothing deleted/);
    assert.ok((await bytesOf(old.imageId)).bytes);

    const { stdout } = await purge('90');
    assert.match(stdout, /RETENTION_ANYTHING_RECEIPTS_DAYS=90 days: \d+ rows/);
    const cleared = await bytesOf(old.imageId);
    assert.equal(cleared.bytes, null); assert.ok(cleared.bytesDeletedAt);
    assert.match(cleared.sha256, /^[a-f0-9]{64}$/, 'the row stays as evidence that the photo existed');
    assert.deepEqual(await money(old.id), before, 'amount, ledger, history and audit untouched');
    assert.equal((await bytesOf(cancelled.imageId)).bytes, null, 'a request cancelled long ago loses its photo too');
    assert.ok((await bytesOf(recent.imageId)).bytes, 'a recently delivered request keeps its photo');
    assert.ok((await bytesOf(active.imageId)).bytes, 'a request still on its way keeps its photo, however old');
    assert.ok((await bytesOf(unanswered.imageId)).bytes, 'the customer may still dispute: the photo stays');
    assert.equal((await bytesOf(confirmed.imageId)).bytes, null, 'a confirmed receipt needs no evidence after the period');
    assert.ok((await bytesOf(disputed.imageId)).bytes, 'a disputed request keeps its photo');
    assert.ok((await bytesOf(supported.imageId)).bytes, 'an open support request on the request keeps its photo');
    await L.db.supportTicket.updateMany({ where: { openedById: supported.customer.id }, data: { status: 'RESOLVED' } });
    await L.db.$executeRaw`UPDATE "AnythingOrder" SET "deliveredAt" = now() - interval '8 days' WHERE id = ${unanswered.id}`;
    await purge('90');
    assert.equal((await bytesOf(supported.imageId)).bytes, null, 'once support resolved it');
    assert.equal((await bytesOf(unanswered.imageId)).bytes, null, 'once the answer window is over');

    // The apps are told the photo was deleted, not that something failed.
    for (const actor of [old.customer, old.rider, L.admin]) {
      const r = await fetch(`${base}/api/anything/orders/${old.id}/receipt-image`, { headers: { Authorization: `Bearer ${L.tokenOf(actor)}` } });
      assert.equal(r.status, 410); assert.match((await r.json()).message, /deleted when its keeping period ended/);
    }
    const seen = await L.ok(old.customer, `/anything/orders/${old.id}`);
    assert.deepEqual([seen.hasReceiptImage, seen.receiptPiasters, typeof seen.receiptImageDeletedAt], [true, 12000, 'string']);
    assert.equal((await L.ok(recent.customer, `/anything/orders/${recent.id}`)).receiptImageDeletedAt, null);
    assert.equal((await fetch(`${base}/api/anything/orders/${recent.id}/receipt-image`, { headers: { Authorization: `Bearer ${L.tokenOf(recent.customer)}` } })).status, 200);

    // A second run finds nothing more; PostgreSQL refuses anything but clearing the picture, once.
    assert.match((await purge('90')).stdout, /RETENTION_ANYTHING_RECEIPTS_DAYS=90 days: 0 rows/);
    await assert.rejects(L.db.anythingReceiptImage.update({ where: { id: old.imageId }, data: { bytes: new Uint8Array(200), bytesDeletedAt: null } }), /only has its picture cleared/);
    await assert.rejects(L.db.anythingReceiptImage.update({ where: { id: recent.imageId }, data: { sha256: 'f'.repeat(64) } }), /only has its picture cleared/);
    await assert.rejects(L.db.anythingReceiptImage.update({ where: { id: recent.imageId }, data: { bytes: null } }), /only has its picture cleared/, 'never without the time it was cleared');
    await assert.rejects(L.db.anythingReceiptImage.delete({ where: { id: old.imageId } }), /append-only/);
  });
});
