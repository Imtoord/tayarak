import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { RoadRouting } from '../dist/logistics/routing.js';
import { parcelProblems } from '../dist/parcels/parcel-config.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// Parcel delivery (docs/production/PARCELS.md), end to end through the public API: price, place, dispatch, pickup,
// delivery with the sender's code, return to the sender, cancellation, code lock, and the cash ledger rows. Every
// order here is synthetic; the road provider is a stand-in that is not marked mock, as in the real-order tests.
const rules = { LIVE_COD_MAX_ORDER_PIASTERS: '1000000', LIVE_COD_MAX_OPEN_ORDERS: '20', LIVE_COD_SHOP_ACCEPT_MINUTES: '10', LIVE_COD_WEEK_START: '6' };
const names = ['LIVE_COD_REGIONS', 'PARCEL_REGIONS', 'LOGISTICS_DISPATCH_ENABLED', ...Object.keys(rules)];
const pickupAt = { pickupText: 'Synthetic sender street 1', pickupLat: 27.002, pickupLng: 31.002 };
const dropAt = { dropoffText: 'Synthetic recipient street 9', dropoffLat: 27.009, dropoffLng: 31.009 };
let L, saved = {};
// The contract the apps and the portal are tested against (packages/tayarak_api/test/fixtures/parcel_api.json): real
// answers of this API. A change in their shape fails here; WRITE_PARCEL_CONTRACT=1 records the new shape on purpose.
const contractFile = new URL('../../../packages/tayarak_api/test/fixtures/parcel_api.json', import.meta.url);
const recorded = {};
const shape = value => Array.isArray(value) ? [value.length ? shape(value[0]) : null] : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(k => [k, shape(value[k])])) : value === null ? null : typeof value;
const contract = (name, body) => { recorded[name] = body; };
const roads = mock => { L.app.get(RoadRouting).provider = { matrix: async (points, vehicle) => { const seconds = points.map(a => points.map(b => a.lat === b.lat && a.lng === b.lng ? 0 : 120)); return { seconds, meters: seconds.map(r => r.map(n => n * 8)), provider: mock ? 'SYNTHETIC_NOT_ROADS' : 'test-roads', profile: `osrm-${vehicle.toLowerCase()}`, isMock: mock, obtainedAt: Date.now() }; } }; };

describe('Parcel delivery', { concurrency: false }, () => {
  before(async () => {
    for (const n of names) saved[n] = process.env[n];
    L = await openRecoveryLab({ vendors: 1 });
    roads(false);
    Object.assign(process.env, { LOGISTICS_DISPATCH_ENABLED: 'true', LIVE_COD_REGIONS: '', PARCEL_REGIONS: '' });
  }, { timeout: 180_000 });
  after(async () => {
    await L?.close(); for (const n of names) if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n];
    if (process.env.WRITE_PARCEL_CONTRACT === '1') writeFileSync(contractFile, JSON.stringify(recorded, null, 2) + '\n');
  });


  const open = () => Object.assign(process.env, { LIVE_COD_REGIONS: L.region.id, PARCEL_REGIONS: L.region.id }, rules);
  const quote = (customer, extra = {}) => L.ok(customer, '/parcels/quotes', 'POST', { regionId: L.region.id, vehicleType: 'MOTORCYCLE', size: 'SMALL', ...pickupAt, ...dropAt, locationConsent: true, ...extra });
  const details = (q, extra = {}) => ({ quoteId: q.id, recipientName: 'Synthetic recipient', recipientPhone: '+201000000999', description: 'Synthetic documents', feePayer: 'SENDER', noProhibitedItems: true, ...extra });
  async function place(extra = {}) {
    const customer = await L.user('CUSTOMER');
    const q = await quote(customer);
    const parcel = await L.ok(customer, '/parcels', 'POST', details(q, extra));
    return { ...parcel, customer, quote: q };
  }
  const ledger = id => L.db.cashLedgerEntry.findMany({ where: { orderId: id }, orderBy: { recordedAt: 'asc' } });
  const codeOf = async id => (await L.db.parcelDetail.findUniqueOrThrow({ where: { orderId: id } })).handoverCode;
  const wrong = code => String((Number(code) + 1) % 10000).padStart(4, '0');

  it('is closed by default, needs real orders open in the same region, and refuses at startup otherwise', async () => {
    const customer = await L.user('CUSTOMER');
    const shown = await L.ok(customer, `/parcels/availability?regionId=${L.region.id}`);
    assert.equal(shown.available, false);
    assert.equal((await L.api(customer, '/parcels/quotes', 'POST', { regionId: L.region.id, vehicleType: 'MOTORCYCLE', size: 'SMALL', ...pickupAt, ...dropAt, locationConsent: true })).status, 503);
    process.env.PARCEL_REGIONS = L.region.id;
    assert.equal((await L.api(customer, '/parcels/quotes', 'POST', { regionId: L.region.id, vehicleType: 'MOTORCYCLE', size: 'SMALL', ...pickupAt, ...dropAt, locationConsent: true })).status, 503, 'parcels without real orders stay closed');
    process.env.PARCEL_REGIONS = '';
    assert.deepEqual(parcelProblems({ PARCEL_REGIONS: '' }), []);
    assert.equal(parcelProblems({ PARCEL_REGIONS: 'not a region' }).length, 1);
    assert.equal(parcelProblems({ PARCEL_REGIONS: L.region.id, LIVE_COD_REGIONS: '' }).length, 1, 'a parcel region must also take real orders');
    assert.deepEqual(parcelProblems({ PARCEL_REGIONS: L.region.id, LIVE_COD_REGIONS: L.region.id }), []);
    assert.equal(await L.db.deliveryQuote.count({ where: { customerId: customer.id } }), 0);
  });

  it('shows what may be sent once open, and validates the price request', async () => {
    open();
    const customer = await L.user('CUSTOMER');
    const shown = await L.ok(customer, `/parcels/availability?regionId=${L.region.id}`);
    assert.equal(shown.available, true);
    assert.ok(shown.vehicles.some(v => v.vehicleType === 'MOTORCYCLE' && v.sizes.includes('SMALL')));
    assert.equal((await L.api(customer, '/parcels/quotes', 'POST', { regionId: L.region.id, vehicleType: 'MOTORCYCLE', size: 'SMALL', ...pickupAt, dropoffText: 'Same', dropoffLat: 27.002, dropoffLng: 31.002, locationConsent: true })).status, 400, 'pickup and drop-off at the same place');
    assert.equal((await L.api(customer, '/parcels/quotes', 'POST', { regionId: L.region.id, vehicleType: 'MOTORCYCLE', size: 'HUGE', ...pickupAt, ...dropAt, locationConsent: true })).status, 400);
    assert.equal((await L.api(customer, '/parcels/quotes', 'POST', { regionId: L.region.id, vehicleType: 'MOTORCYCLE', size: 'SMALL', ...pickupAt, ...dropAt })).status, 409, 'location consent');
    roads(true);
    assert.equal((await L.api(customer, '/parcels/quotes', 'POST', { regionId: L.region.id, vehicleType: 'MOTORCYCLE', size: 'SMALL', ...pickupAt, ...dropAt, locationConsent: true })).status, 503, 'a synthetic road never prices a real parcel');
    roads(false);
    const rider = await L.user('RIDER');
    assert.equal((await L.api(rider, '/parcels/quotes', 'POST', { regionId: L.region.id, vehicleType: 'MOTORCYCLE', size: 'SMALL', ...pickupAt, ...dropAt, locationConsent: true })).status, 403, 'only customers send parcels');
    const key = randomUUID(), q = await quote(customer);
    assert.equal(q.productsTotalPiasters, undefined);
    assert.ok(q.deliveryFeePiasters >= 1000);
    const stored = await L.db.deliveryQuote.findUniqueOrThrow({ where: { id: q.id } });
    assert.deepEqual([stored.kind, stored.cartId, stored.cartVersion, stored.productsPiasters], ['PARCEL', null, null, 0]);
    const again = await L.ok(customer, '/parcels/quotes', 'POST', { regionId: L.region.id, vehicleType: 'MOTORCYCLE', size: 'MEDIUM', ...pickupAt, ...dropAt, locationConsent: true }, key);
    assert.deepEqual(await L.ok(customer, '/parcels/quotes', 'POST', { regionId: L.region.id, vehicleType: 'MOTORCYCLE', size: 'MEDIUM', ...pickupAt, ...dropAt, locationConsent: true }, key), again, 'a double tap replays');
  });

  it('refuses a parcel without the declaration, with a bad phone, or with a used or foreign price', async () => {
    open();
    const customer = await L.user('CUSTOMER'), other = await L.user('CUSTOMER');
    const q = await quote(customer);
    assert.equal((await L.api(customer, '/parcels', 'POST', details(q, { noProhibitedItems: false }))).status, 409);
    assert.equal((await L.api(customer, '/parcels', 'POST', details(q, { recipientPhone: '01000000999' }))).status, 400, 'E.164 only; the app adds +20');
    assert.equal((await L.api(customer, '/parcels', 'POST', details(q, { feePayer: 'SHOP' }))).status, 400);
    assert.equal((await L.api(other, '/parcels', 'POST', details(q))).status, 404, 'another customer\'s price');
    await L.ok(customer, '/parcels', 'POST', details(q));
    assert.equal((await L.api(customer, '/parcels', 'POST', details(q))).status, 409, 'a price is used once');
    // A parcel price never buys a shop order, and a store price never sends a parcel.
    let cart = await L.ok(customer, '/cart', 'POST', { regionId: L.region.id });
    cart = await L.ok(customer, `/cart/items/${L.products[0].id}`, 'PUT', { qty: 1, expectedVersion: cart.version });
    assert.equal((await L.api(customer, '/live/orders', 'POST', { cartVersion: cart.version, quoteId: (await quote(customer)).id })).status, 404);
    const storeQuote = await L.ok(customer, '/quotes', 'POST', { cartVersion: cart.version, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic', destinationLat: 27.009, destinationLng: 31.009, locationConsent: true });
    assert.equal((await L.api(customer, '/parcels', 'POST', details(storeQuote))).status, 404);
  });

  it('runs a parcel the sender pays for: offer, pickup with the fee, delivery with the code, and the ledger', async () => {
    open();
    const p = await place(), r = await L.rider();
    contract('availability', await L.ok(p.customer, `/parcels/availability?regionId=${L.region.id}`));
    contract('quote', p.quote);
    contract('placed', (({ customer, quote, ...view }) => view)(p));
    assert.deepEqual([p.stage, p.status, p.feePayer, p.canCancel, p.feeCollected], ['AWAITING_RIDER', 'CONFIRMED', 'SENDER', true, false]);
    assert.match(p.handoverCode, /^\d{4}$/);
    const order = await L.db.order.findUniqueOrThrow({ where: { id: p.id } });
    assert.deepEqual([order.kind, order.isSandbox, order.productsTotalPiasters], ['PARCEL', false, 0]);
    assert.equal(await L.db.vendorOrder.count({ where: { orderId: p.id } }), 0);
    const job = await L.ok(L.admin, `/admin/dispatch/orders/${p.id}/match`, 'POST', { reason: 'Synthetic parcel matching' });
    const offered = job.offers.find(o => o.riderId === r.profileId) ?? { id: (await L.ok(L.admin, `/admin/dispatch/jobs/${job.id}/manual-assign`, 'POST', { riderId: r.profileId, reason: 'Synthetic manual offer', expectedVersion: job.version })).offerId };
    const self = await L.ok(r, '/rider/self');
    const card = self.offers.find(o => o.id === offered.id);
    assert.deepEqual([card.kind, card.parcelSize, card.shopCount, card.cashNeededPiasters], ['PARCEL', 'SMALL', 0, 0], 'the offer shows a parcel, no shop and no cash to advance');
    assert.equal(card.earningsPiasters, order.deliveryFeePiasters - order.commissionPiasters);
    await L.ok(r, `/dispatch/offers/${offered.id}/accept`, 'POST', {});
    assert.equal((await L.ok(p.customer, `/parcels/${p.id}`)).stage, 'RIDER_ASSIGNED');
    const route = await L.ok(r, '/rider/route');
    assert.deepEqual(route.route.stops.map(s => [s.kind, s.title, s.parcel]), [['PICKUP', 'استلام الطرد', true], ['DROPOFF', 'تسليم الطرد • Synthetic recipient', true]]);
    const [mine] = await L.ok(r, '/parcels/rider');
    contract('riderParcels', [mine]);
    contract('riderOffer', card);
    assert.deepEqual([mine.id, mine.collectAtPickupPiasters, mine.collectAtDropoffPiasters, mine.recipient.phone], [p.id, order.deliveryFeePiasters, 0, '+201000000999']);
    assert.equal(mine.handoverCode, undefined, 'the Rider never sees the code');
    assert.equal((await L.ok(r, '/live/rider/orders')).length, 0, 'store-order screens never list a parcel');
    assert.equal((await L.api(r, `/parcels/rider/${p.id}/delivery`, 'POST', { code: p.handoverCode })).status, 409, 'deliver after pickup');
    assert.equal((await L.api(r, `/parcels/rider/${p.id}/delivery`, 'POST', { code: wrong(p.handoverCode) })).status, 409, 'a try out of order is refused');
    assert.equal((await L.db.parcelDetail.findUniqueOrThrow({ where: { orderId: p.id } })).codeAttempts, 0, 'and not counted');
    assert.equal((await L.api(r, `/parcels/rider/${p.id}/pickup`, 'POST', {})).status, 409, 'the sender pays at pickup');
    assert.equal((await L.api(r, `/parcels/rider/${p.id}/pickup`, 'POST', { feePiasters: order.deliveryFeePiasters - 1 })).status, 409, 'exactly the fee');
    const key = randomUUID();
    const picked = await L.ok(r, `/parcels/rider/${p.id}/pickup`, 'POST', { feePiasters: order.deliveryFeePiasters }, key);
    assert.deepEqual(await L.ok(r, `/parcels/rider/${p.id}/pickup`, 'POST', { feePiasters: order.deliveryFeePiasters }, key), picked, 'a double tap replays');
    assert.equal((await ledger(p.id)).length, 1);
    assert.equal((await L.ok(p.customer, `/parcels/${p.id}`)).stage, 'PICKED_UP');
    assert.deepEqual((await L.ok(r, '/rider/route')).route.stops.map(s => s.kind), ['DROPOFF'], 'the pickup leaves the route');
    const tracking = await L.ok(p.customer, `/orders/${p.id}/tracking`);
    assert.equal(tracking.kind, 'PARCEL');
    const bad = await L.api(r, `/parcels/rider/${p.id}/delivery`, 'POST', { code: wrong(p.handoverCode) });
    assert.deepEqual([bad.status, bad.body.attemptsLeft], [422, 4]);
    assert.equal((await L.api(r, `/parcels/rider/${p.id}/delivery`, 'POST', { code: p.handoverCode, feePiasters: 5 })).status, 409, 'the sender already paid');
    const done = await L.ok(r, `/parcels/rider/${p.id}/delivery`, 'POST', { code: p.handoverCode });
    assert.equal(done.stage, 'DELIVERED');
    const rows = await ledger(p.id);
    assert.deepEqual(rows.map(e => [e.kind, e.amountPiasters]), [['CUSTOMER_FEE_COLLECTION', order.deliveryFeePiasters], ['RIDER_COMMISSION_ACCRUAL', order.commissionPiasters]]);
    assert.equal(rows[0].customerId, p.customer.id);
    assert.ok(rows.every(e => e.vendorOrderId === null && e.branchId === null), 'no goods row and no shop');
    const view = await L.ok(p.customer, `/parcels/${p.id}`);
    contract('delivered', view);
    contract('staffParcels', await L.ok(L.admin, `/parcels/staff?regionId=${L.region.id}`));
    contract('ordersPage', await L.ok(p.customer, '/orders'));
    assert.deepEqual([view.stage, view.status, view.handoverCode, view.feeCollected, view.canCancel], ['DELIVERED', 'DELIVERED', null, true, false]);
    assert.equal((await L.db.dispatchJob.findUniqueOrThrow({ where: { orderId: p.id } })).state, 'COMPLETED');
    const statement = await L.ok(r, '/live/rider/statement');
    assert.equal(statement.totals.feesCollectedPiasters, order.deliveryFeePiasters);
    assert.equal(statement.totals.commissionAccruedPiasters, order.commissionPiasters);
    const notices = await L.db.chatNotice.findMany({ where: { orderId: p.id, recipientId: p.customer.id }, select: { kind: true } });
    assert.ok(['ORDER_CREATED', 'ORDER_ASSIGNED', 'PARCEL_PICKED_UP', 'PARCEL_DELIVERED'].every(k => notices.some(n => n.kind === k)));
    assert.equal((await L.ok(p.customer, '/live/customer/orders')).length, 0, 'the store-order list never shows a parcel');
    assert.equal((await L.ok(p.customer, '/parcels')).length, 1);
    // Insights: the parcel is placed and delivered, its fee counts, and it leaves the goods-per-order average alone.
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
    const insight = (await L.ok(L.admin, `/admin/regions/${L.region.id}/metrics?from=${today}&to=${today}`)).metrics;
    assert.ok(insight.ordersDelivered.current >= 1);
    assert.ok(insight.deliveryFees.current >= order.deliveryFeePiasters);
    assert.equal(insight.averageOrderValue.current, null, 'no shop order in this region today, so no goods average');
    const listed = (await L.ok(p.customer, '/orders')).items;
    assert.deepEqual(listed.map(o => [o.id, o.kind, o.vendorOrderCount]), [[p.id, 'PARCEL', 0]], 'the orders list says which order is a parcel');
  });

  it('lets the recipient pay at the door, and refuses taking the fee at pickup', async () => {
    open();
    const p = await place({ feePayer: 'RECIPIENT' }), r = await L.rider();
    await L.assign({ id: p.id }, r);
    const order = await L.db.order.findUniqueOrThrow({ where: { id: p.id } });
    const [mine] = await L.ok(r, '/parcels/rider');
    assert.deepEqual([mine.collectAtPickupPiasters, mine.collectAtDropoffPiasters], [0, order.deliveryFeePiasters]);
    assert.equal((await L.api(r, `/parcels/rider/${p.id}/pickup`, 'POST', { feePiasters: order.deliveryFeePiasters })).status, 409);
    await L.ok(r, `/parcels/rider/${p.id}/pickup`, 'POST', {});
    assert.equal((await ledger(p.id)).length, 0, 'nothing is collected at pickup');
    assert.equal((await L.api(r, `/parcels/rider/${p.id}/delivery`, 'POST', { code: p.handoverCode })).status, 409, 'collect the fee at the door');
    await L.ok(r, `/parcels/rider/${p.id}/delivery`, 'POST', { code: p.handoverCode, feePiasters: order.deliveryFeePiasters });
    const rows = await ledger(p.id);
    assert.deepEqual(rows.map(e => e.kind), ['CUSTOMER_FEE_COLLECTION', 'RIDER_COMMISSION_ACCRUAL']);
    assert.equal(rows[0].note, 'Parcel fee paid by the recipient at the door');
  });

  it('brings a parcel back to the sender with the same code; the fee paid at pickup stays, an unpaid one is never taken', async () => {
    open();
    for (const feePayer of ['SENDER', 'RECIPIENT']) {
      const p = await place({ feePayer }), r = await L.rider();
      await L.assign({ id: p.id }, r);
      const order = await L.db.order.findUniqueOrThrow({ where: { id: p.id } });
      assert.equal((await L.api(r, `/parcels/rider/${p.id}/failed`, 'POST', { reason: 'Nobody answered' })).status, 409, 'only after pickup');
      await L.ok(r, `/parcels/rider/${p.id}/pickup`, 'POST', feePayer === 'SENDER' ? { feePiasters: order.deliveryFeePiasters } : {});
      await L.ok(r, `/parcels/rider/${p.id}/failed`, 'POST', { reason: 'Nobody answered the door' });
      const view = await L.ok(p.customer, `/parcels/${p.id}`);
      assert.deepEqual([view.stage, view.returnReason], ['RETURNING', 'Nobody answered the door']);
      const [stop] = (await L.ok(r, '/rider/route')).route.stops;
      assert.deepEqual([stop.kind, stop.lat, stop.lng, stop.title], ['DROPOFF', 27.002, 31.002, 'رجوع الطرد للراسل']);
      assert.deepEqual((await L.ok(p.customer, `/orders/${p.id}/tracking`)).destination, { lat: 27.002, lng: 31.002 });
      const [mine] = await L.ok(r, '/parcels/rider');
      assert.equal(mine.collectAtDropoffPiasters, 0, 'nothing to collect on the way back');
      assert.equal((await L.api(r, `/parcels/rider/${p.id}/delivery`, 'POST', { code: p.handoverCode, feePiasters: order.deliveryFeePiasters })).status, 409, 'no delivery once coming back');
      const back = await L.ok(r, `/parcels/rider/${p.id}/returned`, 'POST', { code: p.handoverCode });
      assert.equal(back.stage, 'RETURNED');
      const done = await L.ok(p.customer, `/parcels/${p.id}`);
      assert.deepEqual([done.stage, done.status], ['RETURNED', 'CANCELLED']);
      const kinds = (await ledger(p.id)).map(e => e.kind);
      assert.deepEqual(kinds, feePayer === 'SENDER' ? ['CUSTOMER_FEE_COLLECTION', 'RIDER_COMMISSION_ACCRUAL'] : []);
    }
  });

  it('cancels before pickup at no cost; after pickup the sender\'s request becomes a support case', async () => {
    open();
    const a = await place();
    const other = await L.user('CUSTOMER');
    assert.equal((await L.api(other, `/parcels/${a.id}/cancel`, 'POST', { reason: 'Not mine' })).status, 404);
    assert.equal((await L.api(other, `/parcels/${a.id}`)).status, 404, 'only the sender reads a parcel');
    assert.equal((await L.api(a.customer, `/live/orders/${a.id}/cancel`, 'POST', { reason: 'Wrong door' })).status, 404, 'the store cancellation never touches a parcel');
    assert.equal((await L.api(a.customer, `/orders/${a.id}/cancellation-requests`, 'POST', { reason: 'Wrong door' })).status, 404);
    const cancelled = await L.ok(a.customer, `/parcels/${a.id}/cancel`, 'POST', { reason: 'Changed my mind' });
    assert.deepEqual([cancelled.stage, cancelled.needsSupport], ['CANCELLED', false]);
    assert.equal((await L.db.dispatchJob.findUniqueOrThrow({ where: { orderId: a.id } })).state, 'COMPLETED');
    assert.equal((await ledger(a.id)).length, 0);
    assert.equal((await L.api(a.customer, `/parcels/${a.id}/cancel`, 'POST', { reason: 'Again' })).status, 409);

    const b = await place(), r = await L.rider();
    await L.assign({ id: b.id }, r);
    const cancelAssigned = await place(), r2 = await L.rider();
    await L.assign({ id: cancelAssigned.id }, r2);
    await L.ok(cancelAssigned.customer, `/parcels/${cancelAssigned.id}/cancel`, 'POST', { reason: 'Before pickup' });
    assert.equal((await L.ok(r2, '/parcels/rider')).length, 0, 'the Rider\'s parcel is gone after a cancellation');
    assert.equal((await L.ok(r2, '/rider/self')).route, null);
    const order = await L.db.order.findUniqueOrThrow({ where: { id: b.id } });
    await L.ok(r, `/parcels/rider/${b.id}/pickup`, 'POST', { feePiasters: order.deliveryFeePiasters });
    const late = await L.ok(b.customer, `/parcels/${b.id}/cancel`, 'POST', { reason: 'Too late' });
    assert.equal(late.needsSupport, true);
    assert.equal((await L.db.supportTicket.findUniqueOrThrow({ where: { id: late.supportTicketId } })).orderId, b.id);
    assert.equal((await L.ok(b.customer, `/parcels/${b.id}`)).stage, 'PICKED_UP', 'no change without support');
    assert.equal((await L.api(L.support, `/parcels/${b.id}/cancel`, 'POST', { reason: 'Staff' })).status, 409, 'staff bring it back through the return step');
  });

  it('locks the code after five wrong tries until support unlocks it; only the assigned Rider may try', async () => {
    open();
    const p = await place(), r = await L.rider(), stranger = await L.rider();
    await L.assign({ id: p.id }, r);
    const order = await L.db.order.findUniqueOrThrow({ where: { id: p.id } });
    await L.ok(r, `/parcels/rider/${p.id}/pickup`, 'POST', { feePiasters: order.deliveryFeePiasters });
    assert.equal((await L.api(stranger, `/parcels/rider/${p.id}/delivery`, 'POST', { code: wrong(p.handoverCode) })).status, 404);
    assert.equal((await L.db.parcelDetail.findUniqueOrThrow({ where: { orderId: p.id } })).codeAttempts, 0, 'a stranger\'s try is not counted');
    assert.equal((await L.api(r, `/parcels/rider/${p.id}/delivery`, 'POST', { code: '12' })).status, 400);
    for (let i = 4; i >= 0; i--) { const res = await L.api(r, `/parcels/rider/${p.id}/delivery`, 'POST', { code: wrong(p.handoverCode) }); assert.deepEqual([res.status, res.body.attemptsLeft], [422, i]); }
    assert.equal((await L.api(r, `/parcels/rider/${p.id}/delivery`, 'POST', { code: p.handoverCode })).status, 423, 'locked even with the right code');
    assert.equal((await L.ok(p.customer, `/parcels/${p.id}`)).codeLocked, true);
    const staff = await L.ok(L.support, `/parcels/staff?regionId=${L.region.id}`);
    assert.equal(staff.find(row => row.id === p.id).codeLocked, true);
    const farSupport = await L.user('SUPPORT', 'other region');
    assert.equal((await L.api(farSupport, `/parcels/staff?regionId=${L.region.id}`)).status, 404, 'support of another region sees nothing');
    assert.equal((await L.api(farSupport, `/parcels/${p.id}/unlock-code`, 'POST', { reason: 'Not mine' })).status, 404);
    assert.equal((await L.api(r, `/parcels/${p.id}/unlock-code`, 'POST', { reason: 'Rider' })).status, 403);
    await L.ok(L.support, `/parcels/${p.id}/unlock-code`, 'POST', { reason: 'Sender confirmed the code by phone' });
    assert.equal((await L.db.auditLog.count({ where: { entityId: p.id, action: 'PARCEL_CODE_UNLOCKED' } })), 1);
    await L.ok(r, `/parcels/rider/${p.id}/delivery`, 'POST', { code: await codeOf(p.id) });
  });

  it('keeps a parcel a parcel in the database: no shop orders, fixed details and kind', async () => {
    open();
    const p = await place();
    await assert.rejects(L.db.vendorOrder.create({ data: { orderId: p.id, branchId: L.branches[0].id, itemTotalPiasters: 0 } }), /no shop orders/);
    await assert.rejects(L.db.parcelDetail.update({ where: { orderId: p.id }, data: { handoverCode: '0000' } }), /fixed once it is placed/);
    await assert.rejects(L.db.parcelDetail.update({ where: { orderId: p.id }, data: { recipientPhone: '+201111111111' } }), /fixed once it is placed/);
    await assert.rejects(L.db.order.update({ where: { id: p.id }, data: { kind: 'STORE' } }), /kind cannot change/);
    await assert.rejects(L.db.order.update({ where: { id: p.id }, data: { productsTotalPiasters: 5 } }));
    await assert.rejects(L.db.parcelDetail.update({ where: { orderId: p.id }, data: { deliveredAt: new Date() } }), /ParcelDetail_steps_valid/);
    await assert.rejects(L.db.deliveryQuote.create({ data: { kind: 'STORE', customerId: p.customer.id, regionId: L.region.id, vehicleType: 'MOTORCYCLE', fingerprint: 'x', tariffId: p.quote.id, tariffVersion: 1, policyVersion: 1, routeMeters: 1, routeSeconds: 1, feePiasters: 1, commissionBps: 0, commissionPiasters: 0, productsPiasters: 0, snapshot: {}, provider: 'x', profile: 'x', isMock: false, expiresAt: new Date(Date.now() + 60_000) } }));
  });

  it('answers in the shape the apps and the portal are tested against', () => {
    assert.ok(Object.keys(recorded).length >= 8, 'the sender-pays journey records the contract');
    if (process.env.WRITE_PARCEL_CONTRACT === '1') return;
    const committed = JSON.parse(readFileSync(contractFile, 'utf8'));
    for (const [name, body] of Object.entries(recorded)) assert.deepEqual(shape(body), shape(committed[name]), `${name}: the API shape changed; update the apps, then WRITE_PARCEL_CONTRACT=1`);
  });

  it('pauses new parcels with the region, and lets open parcels finish when the region is taken off PARCEL_REGIONS', async () => {
    open();
    const p = await place(), r = await L.rider();
    await L.assign({ id: p.id }, r);
    await L.ok(L.admin, `/live/regions/${L.region.id}/pause`, 'POST', { paused: true, reason: 'Synthetic incident' });
    const customer = await L.user('CUSTOMER');
    assert.equal((await L.ok(customer, `/parcels/availability?regionId=${L.region.id}`)).paused, true);
    assert.equal((await L.api(customer, '/parcels/quotes', 'POST', { regionId: L.region.id, vehicleType: 'MOTORCYCLE', size: 'SMALL', ...pickupAt, ...dropAt, locationConsent: true })).status, 503);
    await L.ok(L.admin, `/live/regions/${L.region.id}/pause`, 'POST', { paused: false, reason: 'Synthetic incident over' });
    process.env.PARCEL_REGIONS = '';
    const order = await L.db.order.findUniqueOrThrow({ where: { id: p.id } });
    await L.ok(r, `/parcels/rider/${p.id}/pickup`, 'POST', { feePiasters: order.deliveryFeePiasters });
    await L.ok(r, `/parcels/rider/${p.id}/delivery`, 'POST', { code: p.handoverCode });
    assert.equal((await L.ok(p.customer, `/parcels/${p.id}`)).stage, 'DELIVERED');
  });
});
