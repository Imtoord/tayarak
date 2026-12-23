import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFileSync, writeFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { RoadRouting } from '../dist/logistics/routing.js';
import { parcelPolicy, parcelProblems } from '../dist/parcels/parcel-config.js';
import { claimUntil } from '../dist/parcels/parcels.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// Parcel delivery (docs/production/PARCELS.md), end to end through the public API: price, place, dispatch, pickup,
// delivery with the sender's code, return to the sender, cancellation, code lock, and the cash ledger rows. Every
// order here is synthetic; the road provider is a stand-in that is not marked mock, as in the real-order tests.
const rules = { LIVE_COD_MAX_ORDER_PIASTERS: '1000000', LIVE_COD_MAX_OPEN_ORDERS: '20', LIVE_COD_SHOP_ACCEPT_MINUTES: '10', LIVE_COD_WEEK_START: '6' };
const names = ['LIVE_COD_REGIONS', 'PARCEL_REGIONS', 'LOGISTICS_DISPATCH_ENABLED', ...Object.keys(rules)];
const pickupAt = { pickupText: 'Synthetic sender street 1', pickupLat: 27.002, pickupLng: 31.002 };
const dropAt = { dropoffText: 'Synthetic recipient street 9', dropoffLat: 27.009, dropoffLng: 31.009 };
let L, saved = {}, base;
// The contract the apps and the portal are tested against (packages/tayarak_api/test/fixtures/parcel_api.json): real
// answers of this API. A change in their shape fails here; WRITE_PARCEL_CONTRACT=1 records the new shape on purpose.
const boxPhoto = readFileSync(new URL('../scripts/demo-pictures/box.jpg', import.meta.url));
const contractFile = new URL('../../../packages/tayarak_api/test/fixtures/parcel_api.json', import.meta.url);
const recorded = {};
const shape = value => Array.isArray(value) ? [value.length ? shape(value[0]) : null] : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(k => [k, shape(value[k])])) : value === null ? null : typeof value;
const contract = (name, body) => { recorded[name] = body; };
const roads = mock => { L.app.get(RoadRouting).provider = { matrix: async (points, vehicle) => { const seconds = points.map(a => points.map(b => a.lat === b.lat && a.lng === b.lng ? 0 : 120)); return { seconds, meters: seconds.map(r => r.map(n => n * 8)), provider: mock ? 'SYNTHETIC_NOT_ROADS' : 'test-roads', profile: `osrm-${vehicle.toLowerCase()}`, isMock: mock, obtainedAt: Date.now() }; } }; };

describe('Parcel delivery', { concurrency: false }, () => {
  before(async () => {
    for (const n of names) saved[n] = process.env[n];
    L = await openRecoveryLab({ vendors: 1 });
    base = await L.app.getUrl();
    roads(false);
    Object.assign(process.env, { LOGISTICS_DISPATCH_ENABLED: 'true', LIVE_COD_REGIONS: '', PARCEL_REGIONS: '' });
  }, { timeout: 180_000 });
  after(async () => {
    await L?.close(); for (const n of names) if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n];
    if (process.env.WRITE_PARCEL_CONTRACT === '1') writeFileSync(contractFile, JSON.stringify(recorded, null, 2) + '\n');
  });


  const open = () => Object.assign(process.env, { LIVE_COD_REGIONS: L.region.id, PARCEL_REGIONS: L.region.id }, rules);
  const quote = (customer, extra = {}) => L.ok(customer, '/parcels/quotes', 'POST', { regionId: L.region.id, vehicleType: 'MOTORCYCLE', size: 'SMALL', ...pickupAt, ...dropAt, locationConsent: true, ...extra });
  const details = (q, extra = {}) => ({ quoteId: q.id, recipientName: 'Synthetic recipient', recipientPhone: '+201000000999', description: 'Synthetic documents', feePayer: 'SENDER', noProhibitedItems: true, policyVersion: parcelPolicy.version, ...extra });
  async function place(extra = {}) {
    const customer = await L.user('CUSTOMER');
    const q = await quote(customer);
    const parcel = await L.ok(customer, '/parcels', 'POST', details(q, extra));
    return { ...parcel, customer, quote: q };
  }
  const ledger = id => L.db.cashLedgerEntry.findMany({ where: { orderId: id }, orderBy: { recordedAt: 'asc' } });
  const codeOf = async id => (await L.db.parcelDetail.findUniqueOrThrow({ where: { orderId: id } })).handoverCode;
  /** Sends a photo as the apps do: one JPEG as the body. */
  async function photo(actor, path, { body = boxPhoto, type = 'image/jpeg', key = randomUUID() } = {}) {
    const r = await fetch(`${base}/api${path}`, { method: 'POST', headers: { Authorization: `Bearer ${L.tokenOf(actor)}`, 'Content-Type': type, 'Idempotency-Key': key }, body });
    return { status: r.status, body: await r.json() };
  }
  const fetchPhoto = (actor, id, photoId) => fetch(`${base}/api/parcels/${id}/photos/${photoId}`, { headers: { Authorization: `Bearer ${L.tokenOf(actor)}` } });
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
    // The sending rules (D17): what may not be sent, the value cap, and 10 kg at most on two wheels even where the
    // region's motorcycle policy allows more.
    assert.equal(shown.policy.version, parcelPolicy.version);
    assert.equal(shown.policy.maxValuePiasters, 500_000);
    assert.ok(['WEAPONS', 'MONEY', 'MEDICINES', 'VALUABLES'].every(k => shown.policy.prohibited.includes(k)));
    assert.deepEqual(shown.vehicles.find(v => v.vehicleType === 'MOTORCYCLE').sizes, ['SMALL', 'MEDIUM']);
    assert.equal((await L.api(customer, '/parcels/quotes', 'POST', { regionId: L.region.id, vehicleType: 'MOTORCYCLE', size: 'LARGE', ...pickupAt, ...dropAt, locationConsent: true })).status, 409, '20 kg never goes on a motorcycle');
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
    assert.equal(q.returnFeePiasters, q.deliveryFeePiasters, 'the trip back costs what the trip there costs');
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
    assert.equal((await L.api(customer, '/parcels', 'POST', details(q, { policyVersion: undefined }))).status, 409, 'the sender accepts the rules shown');
    assert.equal((await L.api(customer, '/parcels', 'POST', details(q, { policyVersion: '2020-01-01' }))).status, 409, 'and only the current rules');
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
    const shot = await photo(r, `/parcels/rider/${p.id}/photos`);
    assert.equal(shot.status, 201, JSON.stringify(shot.body));
    contract('photoAdded', shot.body);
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

  it('brings a parcel back to the sender with the same code, and the sender pays for the trip back', async () => {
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
      const fee = order.deliveryFeePiasters, owed = feePayer === 'SENDER' ? fee : 2 * fee;
      assert.equal(mine.collectAtDropoffPiasters, 0, 'nothing to collect from the recipient on the way back');
      assert.equal(mine.collectAtReturnPiasters, owed, 'the sender pays the trip back, and the trip there if the recipient was to pay');
      assert.equal((await L.api(r, `/parcels/rider/${p.id}/delivery`, 'POST', { code: p.handoverCode, feePiasters: order.deliveryFeePiasters })).status, 409, 'no delivery once coming back');
      assert.equal((await L.api(r, `/parcels/rider/${p.id}/returned`, 'POST', { code: p.handoverCode })).status, 409, 'collect the return fee');
      assert.equal((await L.api(r, `/parcels/rider/${p.id}/returned`, 'POST', { code: p.handoverCode, feePiasters: owed - 1 })).status, 409, 'exactly the return fee');
      const key = randomUUID();
      const back = await L.ok(r, `/parcels/rider/${p.id}/returned`, 'POST', { code: p.handoverCode, feePiasters: owed }, key);
      assert.deepEqual(await L.ok(r, `/parcels/rider/${p.id}/returned`, 'POST', { code: p.handoverCode, feePiasters: owed }, key), back, 'a double tap replays');
      assert.equal(back.stage, 'RETURNED');
      const done = await L.ok(p.customer, `/parcels/${p.id}`);
      assert.deepEqual([done.stage, done.status, done.returnFeePiasters], ['RETURNED', 'CANCELLED', fee]);
      assert.ok(done.claimUntil, 'a parcel brought back may still be reported');
      // One live fee row with both trips; a fee paid at pickup is reversed and recorded again, never counted twice.
      const rows = await ledger(p.id);
      assert.deepEqual(rows.map(e => [e.kind, e.amountPiasters]), feePayer === 'SENDER'
        ? [['CUSTOMER_FEE_COLLECTION', fee], ['REVERSAL', fee], ['CUSTOMER_FEE_COLLECTION', 2 * fee], ['RIDER_COMMISSION_ACCRUAL', 2 * order.commissionPiasters]]
        : [['CUSTOMER_FEE_COLLECTION', 2 * fee], ['RIDER_COMMISSION_ACCRUAL', 2 * order.commissionPiasters]]);
      assert.ok(rows.filter(e => e.kind === 'CUSTOMER_FEE_COLLECTION').every(e => e.customerId === p.customer.id), 'the sender is the payer');
      const [position] = await L.db.$queryRaw`SELECT fees_collected_piasters::int AS fees, commission_accrued_piasters::int AS commission FROM tayarak_cash_ledger_rider_position(${r.profileId})`;
      assert.deepEqual([position.fees, position.commission], [2 * fee, 2 * order.commissionPiasters], 'the Rider holds both trips once');
    }
  });

  it('lets the Rider refuse a parcel that breaks the rules before pickup, at no cost to anyone', async () => {
    open();
    const p = await place(), r = await L.rider();
    await L.assign({ id: p.id }, r);
    assert.equal((await L.api(r, `/parcels/rider/${p.id}/refuse`, 'POST', { reason: 'BORED' })).status, 400);
    assert.equal((await L.api(p.customer, `/parcels/rider/${p.id}/refuse`, 'POST', { reason: 'PROHIBITED' })).status, 403, 'only the Rider refuses');
    const refused = await L.ok(r, `/parcels/rider/${p.id}/refuse`, 'POST', { reason: 'PROHIBITED', note: 'Synthetic: a bottle of perfume' });
    assert.deepEqual([refused.stage, refused.refusedReason], ['CANCELLED', 'PROHIBITED']);
    const view = await L.ok(p.customer, `/parcels/${p.id}`);
    assert.deepEqual([view.stage, view.refusedReason, view.handoverCode, view.claimUntil], ['CANCELLED', 'PROHIBITED', null, null]);
    assert.equal((await ledger(p.id)).length, 0, 'no fee for a refused parcel');
    assert.equal((await L.ok(r, '/parcels/rider')).length, 0);
    assert.equal((await L.db.auditLog.count({ where: { entityId: p.id, action: 'PARCEL_REFUSED_AT_PICKUP' } })), 1);
    assert.equal((await L.ok(L.support, `/parcels/staff?regionId=${L.region.id}`)).find(row => row.id === p.id).refusedReason, 'PROHIBITED');
    // After pickup the parcel is the Rider's to deliver or bring back, never to refuse.
    const q = await place(), r2 = await L.rider();
    await L.assign({ id: q.id }, r2);
    await L.ok(r2, `/parcels/rider/${q.id}/pickup`, 'POST', { feePiasters: (await L.db.order.findUniqueOrThrow({ where: { id: q.id } })).deliveryFeePiasters });
    assert.equal((await L.api(r2, `/parcels/rider/${q.id}/refuse`, 'POST', { reason: 'NOT_SEALED' })).status, 409);
    await assert.rejects(L.db.parcelDetail.update({ where: { orderId: q.id }, data: { refusedReason: 'NOT_SEALED' } }), /ParcelDetail_policy_valid/);
  });

  it('takes a damaged or incomplete parcel report within 72 hours of the end, as one support case', async () => {
    open();
    const p = await place(), r = await L.rider();
    await L.assign({ id: p.id }, r);
    assert.equal((await L.api(p.customer, `/parcels/${p.id}/claim`, 'POST', { problem: 'DAMAGED', details: 'Too early' })).status, 409, 'only once it ended');
    const order = await L.db.order.findUniqueOrThrow({ where: { id: p.id } });
    await L.ok(r, `/parcels/rider/${p.id}/pickup`, 'POST', { feePiasters: order.deliveryFeePiasters });
    await L.ok(r, `/parcels/rider/${p.id}/delivery`, 'POST', { code: p.handoverCode });
    const view = await L.ok(p.customer, `/parcels/${p.id}`);
    assert.equal(Date.parse(view.claimUntil) - Date.parse(view.deliveredAt), 72 * 3600_000);
    assert.equal((await L.api(p.customer, `/parcels/${p.id}/claim`, 'POST', { problem: 'LATE', details: 'x' })).status, 400);
    assert.equal((await L.api(await L.user('CUSTOMER'), `/parcels/${p.id}/claim`, 'POST', { problem: 'DAMAGED', details: 'Not mine' })).status, 404);
    const first = await L.ok(p.customer, `/parcels/${p.id}/claim`, 'POST', { problem: 'DAMAGED', details: 'Synthetic: the box arrived crushed' });
    const second = await L.ok(p.customer, `/parcels/${p.id}/claim`, 'POST', { problem: 'MISSING_ITEMS', details: 'Synthetic: one item is missing' });
    assert.equal(first.supportTicketId, second.supportTicketId, 'one case per parcel');
    const ticket = await L.db.supportTicket.findUniqueOrThrow({ where: { id: first.supportTicketId }, include: { messages: true } });
    assert.deepEqual([ticket.topic, ticket.orderId, ticket.messages.length], ['ITEMS', p.id, 2]);
    assert.equal((await ledger(p.id)).length, 2, 'a report moves no money; support decides');
    // The window closes 72 hours after delivery or return.
    const end = new Date('2026-12-01T10:00:00Z');
    assert.ok(claimUntil({ deliveredAt: end, returnedAt: null }, end.valueOf() + 71 * 3600_000));
    assert.equal(claimUntil({ deliveredAt: end, returnedAt: null }, end.valueOf() + 72 * 3600_000), null);
    assert.equal(claimUntil({ deliveredAt: null, returnedAt: null }), null);
  });

  it('sends a Rider for a parcel whose promised time has passed', async () => {
    open();
    const p = await place(), r = await L.rider();
    await L.db.$transaction(async tx => {
      await tx.$executeRaw`ALTER TABLE "Order" DISABLE TRIGGER USER`;
      await tx.$executeRaw`UPDATE "Order" SET "deliveryBy" = now() - interval '1 minute' WHERE id = ${p.id}`;
      await tx.$executeRaw`ALTER TABLE "Order" ENABLE TRIGGER USER`;
    });
    await L.assign(p, r);
    assert.equal((await L.ok(p.customer, `/parcels/${p.id}`)).stage, 'RIDER_ASSIGNED');
    await L.ok(p.customer, `/parcels/${p.id}/cancel`, 'POST', { reason: 'Synthetic clean-up' });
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

  it('counts code tries sent together one by one, and at most ten a minute', async () => {
    open();
    const p = await place({ feePayer: 'RECIPIENT' }), r = await L.rider(), path = `/parcels/rider/${p.id}/delivery`;
    await L.assign({ id: p.id }, r); await L.ok(r, `/parcels/rider/${p.id}/pickup`, 'POST', {});
    const answers = await Promise.all(Array.from({ length: 30 }, () => L.api(r, path, 'POST', { code: wrong(p.handoverCode) })));
    assert.deepEqual(answers.filter(a => a.status === 422).map(a => a.body.attemptsLeft).sort(), [0, 1, 2, 3, 4], 'five tries were compared');
    assert.deepEqual(answers.map(a => a.status).filter(s => s !== 422).sort(), [...Array(5).fill(423), ...Array(20).fill(429)]);
    const stored = await L.db.parcelDetail.findUniqueOrThrow({ where: { orderId: p.id } });
    assert.equal(stored.codeAttempts, 5); assert.ok(stored.codeLockedAt);
    assert.equal(await L.db.auditLog.count({ where: { entityId: p.id, action: { in: ['PARCEL_CODE_WRONG', 'PARCEL_CODE_LOCKED'] } } }), 5);
    const right = { code: p.handoverCode, feePiasters: p.deliveryFeePiasters };
    assert.equal((await L.api(r, path, 'POST', right)).status, 429);
    await L.db.attemptCounter.deleteMany({ where: { scope: 'parcel:code' } });
    assert.equal((await L.api(r, path, 'POST', right)).status, 423, 'locked for the right code too, until support unlocks it');
    await L.ok(L.support, `/parcels/${p.id}/unlock-code`, 'POST', { reason: 'Sender confirmed the code by phone' });
    await L.ok(r, path, 'POST', right);
  });

  it('answers 429 to an eleventh price request in a minute', async () => {
    open();
    const customer = await L.user('CUSTOMER');
    for (let i = 0; i < 10; i++) await quote(customer);
    const eleventh = await L.api(customer, '/parcels/quotes', 'POST', { regionId: L.region.id, vehicleType: 'MOTORCYCLE', size: 'SMALL', ...pickupAt, ...dropAt, locationConsent: true });
    assert.deepEqual([eleventh.status, eleventh.body.message], [429, 'Too many parcel price requests; retry later']);
  });

  it('keeps a parcel a parcel in the database: no shop orders, fixed details and kind', async () => {
    open();
    const p = await place();
    await assert.rejects(L.db.vendorOrder.create({ data: { orderId: p.id, branchId: L.branches[0].id, itemTotalPiasters: 0 } }), /no shop orders/);
    await assert.rejects(L.db.parcelDetail.update({ where: { orderId: p.id }, data: { handoverCode: '0000' } }), /fixed once it is placed/);
    await assert.rejects(L.db.parcelDetail.update({ where: { orderId: p.id }, data: { recipientPhone: '+201111111111' } }), /fixed once it is placed/);
    assert.equal((await L.db.parcelDetail.findUniqueOrThrow({ where: { orderId: p.id } })).policyVersion, parcelPolicy.version, 'the rules the sender accepted are kept');
    await assert.rejects(L.db.parcelDetail.update({ where: { orderId: p.id }, data: { policyVersion: '2030-01-01' } }), /fixed once it is placed/);
    await assert.rejects(L.db.parcelDetail.update({ where: { orderId: p.id }, data: { refusedReason: 'BORED' } }), /ParcelDetail_policy_valid/);
    await assert.rejects(L.db.order.update({ where: { id: p.id }, data: { kind: 'STORE' } }), /kind cannot change/);
    await assert.rejects(L.db.order.update({ where: { id: p.id }, data: { productsTotalPiasters: 5 } }));
    await assert.rejects(L.db.parcelDetail.update({ where: { orderId: p.id }, data: { deliveredAt: new Date() } }), /ParcelDetail_steps_valid/);
    await assert.rejects(L.db.deliveryQuote.create({ data: { kind: 'STORE', customerId: p.customer.id, regionId: L.region.id, vehicleType: 'MOTORCYCLE', fingerprint: 'x', tariffId: p.quote.id, tariffVersion: 1, policyVersion: 1, routeMeters: 1, routeSeconds: 1, feePiasters: 1, commissionBps: 0, commissionPiasters: 0, productsPiasters: 0, snapshot: {}, provider: 'x', profile: 'x', isMock: false, expiresAt: new Date(Date.now() + 60_000) } }));
  });

  it('keeps optional photos of the parcel: the Rider\'s at each step, the sender\'s with a report, private to the people of the parcel', async () => {
    open();
    const p = await place(), r = await L.rider(), stranger = await L.rider();
    await L.assign({ id: p.id }, r);
    const order = await L.db.order.findUniqueOrThrow({ where: { id: p.id } });
    assert.equal((await photo(r, `/parcels/rider/${p.id}/photos`, { type: 'image/png' })).status, 415, 'one JPEG only');
    assert.equal((await photo(r, `/parcels/rider/${p.id}/photos`, { body: Buffer.from('not a picture at all, just text that is long enough to pass the size check'.repeat(3)) })).status, 400, 'not a usable JPEG');
    assert.equal((await photo(stranger, `/parcels/rider/${p.id}/photos`)).status, 404, 'only the assigned Rider');
    assert.equal((await photo(p.customer, `/parcels/${p.id}/photos`)).status, 409, 'the sender adds photos to a report, after the end');
    // At pickup: up to three, and a double tap is one photo.
    const key = randomUUID();
    const first = await photo(r, `/parcels/rider/${p.id}/photos`, { key });
    assert.deepEqual(await photo(r, `/parcels/rider/${p.id}/photos`, { key }), { status: 201, body: first.body }, 'a double tap replays');
    assert.equal(first.body.stage, 'PICKUP');
    await photo(r, `/parcels/rider/${p.id}/photos`); await photo(r, `/parcels/rider/${p.id}/photos`);
    assert.equal((await photo(r, `/parcels/rider/${p.id}/photos`)).status, 409, 'three photos a step');
    assert.equal((await L.ok(r, '/parcels/rider'))[0].photoStage, 'PICKUP');
    // After pickup the next photo is of the handover.
    await L.ok(r, `/parcels/rider/${p.id}/pickup`, 'POST', { feePiasters: order.deliveryFeePiasters });
    const [mine] = await L.ok(r, '/parcels/rider');
    assert.deepEqual([mine.photoStage, mine.photos.length], ['HANDOVER', 3]);
    const handover = await photo(r, `/parcels/rider/${p.id}/photos`);
    assert.equal(handover.body.stage, 'HANDOVER');
    // Who sees them: the sender, the Rider carrying it, staff of the region. Nobody else, and never cached.
    const seen = await fetchPhoto(p.customer, p.id, handover.body.photoId);
    assert.deepEqual([seen.status, seen.headers.get('content-type'), seen.headers.get('cache-control')], [200, 'image/jpeg', 'private, no-store']);
    const bytes = Buffer.from(await seen.arrayBuffer());
    assert.equal(createHash('sha256').update(bytes).digest('hex'), (await L.db.parcelPhoto.findUniqueOrThrow({ where: { id: handover.body.photoId } })).sha256, 'served exactly as stored, after cleaning');
    assert.equal((await fetchPhoto(r, p.id, handover.body.photoId)).status, 200);
    assert.equal((await fetchPhoto(L.support, p.id, handover.body.photoId)).status, 200);
    assert.equal((await fetchPhoto(stranger, p.id, handover.body.photoId)).status, 404);
    assert.equal((await fetchPhoto(await L.user('CUSTOMER'), p.id, handover.body.photoId)).status, 404);
    assert.equal((await fetchPhoto(p.customer, p.id, 'no-such-photo')).status, 404);
    await L.ok(r, `/parcels/rider/${p.id}/delivery`, 'POST', { code: p.handoverCode });
    assert.equal((await photo(r, `/parcels/rider/${p.id}/photos`)).status, 404, 'nothing to photograph once delivered');
    assert.equal((await fetchPhoto(r, p.id, handover.body.photoId)).status, 404, 'the Rider no longer carries it');
    const view = await L.ok(p.customer, `/parcels/${p.id}`);
    assert.deepEqual(view.photos.map(f => f.stage), ['PICKUP', 'PICKUP', 'PICKUP', 'HANDOVER']);
    // The sender's report photos: within the window, three at most, counted in the support case.
    const evidence = await photo(p.customer, `/parcels/${p.id}/photos`);
    assert.deepEqual([evidence.status, evidence.body.stage], [201, 'CLAIM']);
    assert.equal((await photo(await L.user('CUSTOMER'), `/parcels/${p.id}/photos`)).status, 404);
    const claim = await L.ok(p.customer, `/parcels/${p.id}/claim`, 'POST', { problem: 'DAMAGED', details: 'Synthetic: see the photo' });
    assert.equal(claim.photos, 1);
    const ticket = await L.db.supportTicket.findUniqueOrThrow({ where: { id: claim.supportTicketId }, include: { messages: true } });
    assert.match(ticket.messages[0].body, /\[1 photo\(s\) on the parcel\]/);
    const staffRow = (await L.ok(L.support, `/parcels/staff?regionId=${L.region.id}`)).find(row => row.id === p.id);
    assert.deepEqual(staffRow.photos.map(f => f.stage), ['PICKUP', 'PICKUP', 'PICKUP', 'HANDOVER', 'CLAIM']);
    assert.equal(await L.db.auditLog.count({ where: { entityId: p.id, action: 'PARCEL_PHOTO_ADDED' } }), 5);
    // The database keeps photos on parcels only, with a known step and a cleaned size.
    const stored = await L.db.parcelPhoto.findUniqueOrThrow({ where: { id: evidence.body.photoId } });
    await assert.rejects(L.db.parcelPhoto.create({ data: { orderId: p.id, stage: 'SELFIE', bytes: stored.bytes, width: stored.width, height: stored.height, sha256: stored.sha256, uploadedById: p.customer.id } }), /ParcelPhoto_stage/);
    await assert.rejects(L.db.parcelPhoto.create({ data: { orderId: p.id, stage: 'CLAIM', bytes: new Uint8Array(10), width: stored.width, height: stored.height, sha256: stored.sha256, uploadedById: p.customer.id } }), /ParcelPhoto_size/);
    const store = await L.db.order.findFirstOrThrow({ where: { kind: 'STORE' }, select: { id: true } }).catch(() => null);
    if (store) await assert.rejects(L.db.parcelPhoto.create({ data: { orderId: store.id, stage: 'CLAIM', bytes: stored.bytes, width: stored.width, height: stored.height, sha256: stored.sha256, uploadedById: p.customer.id } }), /ParcelPhoto_orderId_fkey|Foreign key/);
  });

  it('clears the photos of parcels finished long ago (RETENTION_PARCEL_PHOTOS_DAYS), never while a report may come or is open', async () => {
    open();
    const purge = days => promisify(execFile)(process.execPath, ['scripts/retention.mjs'], { env: { ...process.env, ...Object.fromEntries(['RETENTION_RIDER_LOCATION_HOURS', 'RETENTION_CHAT_DAYS', 'RETENTION_SUPPORT_DAYS', 'RETENTION_RECEIPTS_DAYS', 'RETENTION_CHALLENGES_DAYS', 'RETENTION_JOIN_REQUESTS_DAYS', 'RETENTION_ANYTHING_RECEIPTS_DAYS'].map(k => [k, ''])), RETENTION_PARCEL_PHOTOS_DAYS: days }, windowsHide: true });
    const pickedUp = async () => {
      const p = await place(), r = await L.rider();
      await L.assign({ id: p.id }, r);
      const shot = await photo(r, `/parcels/rider/${p.id}/photos`);
      const order = await L.db.order.findUniqueOrThrow({ where: { id: p.id } });
      await L.ok(r, `/parcels/rider/${p.id}/pickup`, 'POST', { feePiasters: order.deliveryFeePiasters });
      return { ...p, r, photoId: shot.body.photoId };
    };
    const delivered = async () => { const p = await pickedUp(); await L.ok(p.r, `/parcels/rider/${p.id}/delivery`, 'POST', { code: p.handoverCode }); return p; };
    const old = await delivered(), recent = await delivered(), reported = await delivered(), justDone = await delivered(), onTheWay = await pickedUp();
    await L.ok(reported.customer, `/parcels/${reported.id}/claim`, 'POST', { problem: 'DAMAGED', details: 'Synthetic: still being looked at' });
    await L.db.$executeRaw`UPDATE "Order" SET "updatedAt" = now() - interval '91 days' WHERE id IN (${old.id}, ${reported.id}, ${onTheWay.id})`;
    await L.db.$executeRaw`UPDATE "Order" SET "updatedAt" = now() - interval '2 days' WHERE id = ${justDone.id}`;
    const bytesOf = id => L.db.parcelPhoto.findUniqueOrThrow({ where: { id } });
    const money = async id => ({ ledger: await ledger(id), order: await L.db.order.findUniqueOrThrow({ where: { id } }), audit: await L.db.auditLog.count({ where: { entityId: id } }) });
    const before = await money(old.id);
    assert.ok(before.ledger.length >= 2);

    assert.match((await purge('')).stdout, /RETENTION_PARCEL_PHOTOS_DAYS: not set, nothing deleted/);
    assert.ok((await bytesOf(old.photoId)).bytes, 'unset deletes nothing');

    // One day: still never inside the sender's 72-hour report window.
    assert.match((await purge('1')).stdout, /RETENTION_PARCEL_PHOTOS_DAYS=1 days: \d+ rows/);
    const cleared = await bytesOf(old.photoId);
    assert.equal(cleared.bytes, null); assert.ok(cleared.bytesDeletedAt); assert.match(cleared.sha256, /^[a-f0-9]{64}$/);
    assert.deepEqual(await money(old.id), before, 'the order, the ledger and the audit stay');
    assert.ok((await bytesOf(justDone.photoId)).bytes, 'inside the report window');
    assert.ok((await bytesOf(recent.photoId)).bytes, 'finished recently');
    assert.ok((await bytesOf(reported.photoId)).bytes, 'a report is still open');
    assert.ok((await bytesOf(onTheWay.photoId)).bytes, 'still on its way');

    // The apps are told the photo was deleted.
    for (const actor of [old.customer, L.support]) {
      const r = await fetchPhoto(actor, old.id, old.photoId);
      assert.equal(r.status, 410); assert.match((await r.json()).message, /deleted when its keeping period ended/);
    }
    assert.equal((await fetchPhoto(await L.user('CUSTOMER'), old.id, old.photoId)).status, 404, 'a stranger still learns nothing');
    const [seen] = (await L.ok(old.customer, `/parcels/${old.id}`)).photos;
    assert.deepEqual([seen.id, typeof seen.deletedAt], [old.photoId, 'string']);
    assert.equal((await L.ok(recent.customer, `/parcels/${recent.id}`)).photos[0].deletedAt, null);

    // Resolving the report lets the next run clear them; PostgreSQL refuses anything but clearing the picture.
    await L.db.supportTicket.updateMany({ where: { orderId: reported.id }, data: { status: 'RESOLVED' } });
    assert.match((await purge('90')).stdout, /RETENTION_PARCEL_PHOTOS_DAYS=90 days: 1 rows/);
    assert.equal((await bytesOf(reported.photoId)).bytes, null);
    await assert.rejects(L.db.parcelPhoto.update({ where: { id: recent.photoId }, data: { stage: 'CLAIM' } }), /only has its picture cleared/);
    await assert.rejects(L.db.parcelPhoto.update({ where: { id: old.photoId }, data: { bytes: new Uint8Array(200), bytesDeletedAt: null } }), /only has its picture cleared/);
    await assert.rejects(L.db.parcelPhoto.delete({ where: { id: old.photoId } }), /never removed/);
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
