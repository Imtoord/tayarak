import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, afterEach, before, describe, it } from 'node:test';
import { DirectionsRouting } from '../dist/logistics/directions.js';
import { RoadRouting } from '../dist/logistics/routing.js';
import { loadConfig } from '../dist/config.js';
import { rideProblems, ridePickupWaitMinutes, rideSearchMinutes } from '../dist/rides/ride-config.js';
import { RideService } from '../dist/rides/rides.js';
import { parcelPolicy } from '../dist/parcels/parcel-config.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// Personal ride (مشوار شخصي), part 2: the ride from the request to the cash fare. Synthetic people and places only.
const rules = { LIVE_COD_MAX_ORDER_PIASTERS: '1000000', LIVE_COD_MAX_OPEN_ORDERS: '5', LIVE_COD_SHOP_ACCEPT_MINUTES: '10', LIVE_COD_WEEK_START: '6' };
const names = ['LIVE_COD_REGIONS', 'LIVE_RIDE_REGIONS', 'LOGISTICS_DISPATCH_ENABLED', 'LIVE_RIDE_PICKUP_WAIT_MINUTES', 'LIVE_RIDE_SEARCH_MINUTES', 'LIVE_CHAT_ENABLED', 'REVIEW_WINDOW_DAYS', 'ANYTHING_ORDERS_REGIONS', 'ANYTHING_MAX_GOODS_PIASTERS', 'PARCEL_REGIONS', ...Object.keys(rules)];
const A = { pickupText: 'Synthetic pickup', pickupLat: 27.002, pickupLng: 31.002 }, B = { destinationText: 'Synthetic destination', destinationLat: 27.02, destinationLng: 31.02 };
// The stand-in road is the straight line, so a nearer Rider is really nearer. A to B is 2826 m: fare 2700, commission 405.
const metres = (a, b) => a.lat === b.lat && a.lng === b.lng ? 0 : Math.max(1, Math.round(Math.hypot(a.lat - b.lat, a.lng - b.lng) * 111_000));
const FARE = 2700, COMMISSION = 405;
let L, saved = {}, mockRoads, testRoads;

describe('Personal ride: request, search, trip, cash and cancellation', { concurrency: false }, () => {
  before(async () => {
    for (const n of names) saved[n] = process.env[n];
    L = await openRecoveryLab({ vendors: 1 });
    mockRoads = L.app.get(RoadRouting).provider;
    L.app.get(RoadRouting).provider = testRoads = { matrix: async (points, vehicle) => ({ meters: points.map(a => points.map(b => metres(a, b))), seconds: points.map(a => points.map(b => Math.ceil(metres(a, b) / 5))), provider: 'test-roads', profile: `osrm-${vehicle.toLowerCase()}`, isMock: false, obtainedAt: Date.now() }) };
    open();
    await L.ok(L.admin, `/admin/regions/${L.region.id}/vehicles/MOTORCYCLE/ride-tariffs`, 'POST', { basePiasters: 1500, perStartedKmPiasters: 400, minPiasters: 2500, commissionBps: 1500, reason: 'Synthetic ride fare' });
  }, { timeout: 180_000 });
  after(async () => { await L?.close(); for (const n of names) if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; });
  // Each test leaves no open ride and no Rider online behind it.
  afterEach(async () => {
    open();
    for (const ride of await L.db.ride.findMany({ where: { stage: { in: ['SEARCHING', 'ASSIGNED', 'ARRIVED', 'STARTED'] } }, select: { orderId: true } })) await L.ok(L.admin, `/admin/rides/${ride.orderId}/cancel`, 'POST', { reason: 'Synthetic clean-up' });
    await L.db.rider.updateMany({ data: { online: false } });
  });

  function open() {
    Object.assign(process.env, { LIVE_COD_REGIONS: L.region.id, LIVE_RIDE_REGIONS: L.region.id, LOGISTICS_DISPATCH_ENABLED: 'true' }, rules);
    for (const n of ['LIVE_RIDE_PICKUP_WAIT_MINUTES', 'LIVE_RIDE_SEARCH_MINUTES', 'LIVE_CHAT_ENABLED', 'REVIEW_WINDOW_DAYS', 'ANYTHING_ORDERS_REGIONS', 'PARCEL_REGIONS']) delete process.env[n];
  }
  const quote = (customer, extra = {}) => L.ok(customer, '/live/rides/quotes', 'POST', { regionId: L.region.id, vehicleType: 'MOTORCYCLE', ...A, ...B, locationConsent: true, ...extra });
  const ask = async (customer, key) => L.api(customer, '/live/rides', 'POST', { quoteId: (await quote(customer)).id }, key);
  const request = async () => { const customer = await L.user('CUSTOMER'), r = await ask(customer); assert.equal(r.status, 201, JSON.stringify(r.body)); return { customer, ride: r.body, id: r.body.id }; };
  const riderAt = async (latitude, longitude, vehicle = 'MOTORCYCLE') => { const r = await L.rider(vehicle); await L.ok(r, '/rider/location', 'POST', { latitude, longitude }); return r; };
  const home = rider => L.ok(rider, '/live/rides/rider');
  const view = (customer, id) => L.ok(customer, `/live/rides/${id}`);
  const tick = () => L.ok(L.admin, `/admin/regions/${L.region.id}/rides/tick`, 'POST');
  const step = (rider, id, name, body = {}, key) => L.api(rider, `/live/rides/${id}/${name}`, 'POST', body, key);
  const row = id => L.db.ride.findUniqueOrThrow({ where: { orderId: id } });
  const notices = async actor => (await L.ok(actor, '/notifications')).items;
  /** A ride that one Rider accepted: the Rider is asked first because nobody else is online. */
  const assigned = async () => {
    const rider = await riderAt(27.001, 31.001), made = await request();
    const [offer] = (await home(rider)).offers;
    assert.ok(offer, 'the only free Rider is asked at once');
    await L.ok(rider, `/live/rides/offers/${offer.id}/accept`, 'POST', {});
    return { ...made, rider, offer };
  };
  const started = async () => {
    const made = await assigned();
    await L.ok(made.rider, `/live/rides/${made.id}/arrived`, 'POST', {});
    await L.ok(made.rider, `/live/rides/${made.id}/start`, 'POST', {});
    return made;
  };
  /** A synthetic shop order, which is priced and dispatched on the fixture's mock roads. */
  const withMockRoads = async work => { L.app.get(RoadRouting).provider = mockRoads; try { return await work(); } finally { L.app.get(RoadRouting).provider = testRoads; } };
  const cairoDay = offset => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date(Date.now() + offset * 86_400_000));
  /** Rewrites a guarded row for a test that needs time to have passed. Never possible through the API. */
  const backdate = async (table, trigger, work) => {
    await L.db.$executeRawUnsafe(`ALTER TABLE "${table}" DISABLE TRIGGER ${trigger}`);
    try { await work(); } finally { await L.db.$executeRawUnsafe(`ALTER TABLE "${table}" ENABLE TRIGGER ${trigger}`); }
  };

  it('reads the two waiting times strictly: unset means off, a bad value stops the API', () => {
    assert.equal(ridePickupWaitMinutes({}), null); assert.equal(rideSearchMinutes({}), null);
    assert.equal(ridePickupWaitMinutes({ LIVE_RIDE_PICKUP_WAIT_MINUTES: ' 5 ' }), 5); assert.equal(rideSearchMinutes({ LIVE_RIDE_SEARCH_MINUTES: '120' }), 120);
    for (const bad of ['0', '61', '-1', '1.5', 'five']) assert.equal(ridePickupWaitMinutes({ LIVE_RIDE_PICKUP_WAIT_MINUTES: bad }), null, bad);
    assert.equal(rideSearchMinutes({ LIVE_RIDE_SEARCH_MINUTES: '121' }), null);
    assert.deepEqual(rideProblems({ LIVE_RIDE_PICKUP_WAIT_MINUTES: '', LIVE_RIDE_SEARCH_MINUTES: '30' }), []);
    assert.match(rideProblems({ LIVE_RIDE_PICKUP_WAIT_MINUTES: '0' })[0], /LIVE_RIDE_PICKUP_WAIT_MINUTES/);
    assert.match(rideProblems({ LIVE_RIDE_SEARCH_MINUTES: 'soon' })[0], /LIVE_RIDE_SEARCH_MINUTES/);
    assert.throws(() => loadConfig({ NODE_ENV: 'test', DATABASE_URL: 'postgresql://u:p@127.0.0.1:5432/tayarak_test', LIVE_RIDE_SEARCH_MINUTES: '999' }), /LIVE_RIDE_SEARCH_MINUTES/);
  });

  it('is closed unless the region is a ride region and dispatch is on; a closed region stores nothing', async () => {
    const customer = await L.user('CUSTOMER'), q = await quote(customer);
    process.env.LIVE_RIDE_REGIONS = '';
    assert.equal((await L.api(customer, '/live/rides', 'POST', { quoteId: q.id })).status, 503);
    open(); process.env.LOGISTICS_DISPATCH_ENABLED = 'false';
    assert.equal((await L.api(customer, '/live/rides', 'POST', { quoteId: q.id })).status, 503);
    assert.equal(await L.db.ride.count({ where: { customerId: customer.id } }), 0);
    assert.equal(await L.db.order.count({ where: { customerId: customer.id } }), 0);
    // Reading stays quiet rather than failing: the apps simply see nothing.
    assert.deepEqual((await L.ok(customer, '/live/rides')).items, []);
    assert.equal((await L.ok(customer, '/live/rides/active')).ride, null);
  });

  it('turns a quoted fare into a ride: its own real order, the fare as quoted, nothing private in the answer', async () => {
    const customer = await L.user('CUSTOMER'), q = await quote(customer), key = randomUUID();
    assert.equal(q.farePiasters, FARE);
    const r = await L.api(customer, '/live/rides', 'POST', { quoteId: q.id }, key);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const ride = r.body;
    assert.equal(ride.stage, 'SEARCHING'); assert.equal(ride.farePiasters, FARE); assert.equal(ride.paymentMethod, 'CASH'); assert.equal(ride.vehicleType, 'MOTORCYCLE');
    assert.deepEqual(ride.pickup, { text: A.pickupText, lat: A.pickupLat, lng: A.pickupLng });
    assert.deepEqual(ride.destination, { text: B.destinationText, lat: B.destinationLat, lng: B.destinationLng });
    assert.equal(ride.startCode, null, 'the code appears once a Rider is coming'); assert.equal(ride.rider, null); assert.equal(ride.canCancel, true); assert.equal(ride.code, ride.id.slice(-6).toUpperCase());
    assert.ok(!JSON.stringify(ride).toLowerCase().includes('commission'));
    assert.deepEqual((await L.api(customer, '/live/rides', 'POST', { quoteId: q.id }, key)).body, ride, 'a double tap replays');
    const order = await L.db.order.findUniqueOrThrow({ where: { id: ride.id }, include: { vendorOrders: true, dispatchJob: true } });
    assert.equal(order.isSandbox, false); assert.equal(order.quoteId, null); assert.equal(order.status, 'CONFIRMED'); assert.equal(order.productsTotalPiasters, 0);
    assert.equal(order.deliveryFeePiasters, FARE); assert.equal(order.commissionPiasters, COMMISSION); assert.equal(order.commissionBpsSnapshot, 1500); assert.equal(order.routeMeters, 2826);
    assert.equal(order.vendorOrders.length, 0); assert.equal(order.dispatchJob, null, 'the shop dispatch never sees a ride');
    const stored = await row(ride.id);
    assert.match(stored.startCode, /^\d{4}$/); assert.equal(stored.commissionPiasters, COMMISSION); assert.equal(stored.quoteId, q.id);
    assert.equal(await L.db.auditLog.count({ where: { action: 'RIDE_REQUESTED', entityId: ride.id } }), 1);
    assert.equal((await L.ok(customer, '/live/rides/active')).ride.id, ride.id);
    assert.deepEqual((await L.ok(customer, '/live/rides')).items.map(i => [i.id, i.stage]), [[ride.id, 'SEARCHING']]);
    // PostgreSQL itself keeps the fare, the points and the code as they were quoted.
    await assert.rejects(L.db.ride.update({ where: { orderId: ride.id }, data: { farePiasters: 1, version: { increment: 1 } } }), /near the suggested/);
    await assert.rejects(L.db.ride.update({ where: { orderId: ride.id }, data: { startCode: '0000', version: { increment: 1 } } }), /immutable/);
    await assert.rejects(L.db.ride.update({ where: { orderId: ride.id }, data: { stage: 'STARTED', version: { increment: 1 } } }), /stage|Ride_stage_valid/);
    await assert.rejects(L.db.ride.update({ where: { orderId: ride.id }, data: { searchRound: 1 } }), /version/);
    await assert.rejects(L.db.order.update({ where: { id: ride.id }, data: { deliveryFeePiasters: 1 } }), /ride order/);
    await assert.rejects(L.db.order.update({ where: { id: ride.id }, data: { commissionPiasters: 0 } }), /ride order/);
    await assert.rejects(L.db.rideEvent.updateMany({ where: { rideId: ride.id }, data: { action: 'X' } }), /append-only/);
    await assert.rejects(L.db.rideEvent.deleteMany({ where: { rideId: ride.id } }), /append-only/);
  });

  it('refuses a second open ride, a used, expired or foreign fare, wrong roles and bad input', async () => {
    const customer = await L.user('CUSTOMER'), other = await L.user('CUSTOMER'), rider = await L.rider();
    const first = await ask(customer); assert.equal(first.status, 201);
    assert.equal((await ask(customer)).status, 409, 'one open ride at a time');
    await L.ok(customer, `/live/rides/${first.body.id}/cancel`, 'POST', {});
    const used = (await row(first.body.id)).quoteId;
    assert.equal((await L.api(customer, '/live/rides', 'POST', { quoteId: used })).status, 409, 'a fare makes one ride');
    const q = await quote(customer);
    assert.equal((await L.api(other, '/live/rides', 'POST', { quoteId: q.id })).status, 404, 'somebody else\'s fare');
    for (const actor of [rider, L.admin, L.merchants[0], L.support]) assert.equal((await L.api(actor, '/live/rides', 'POST', { quoteId: q.id })).status, 403);
    assert.equal((await L.api(null, '/live/rides', 'POST', { quoteId: q.id })).status, 401);
    assert.equal((await L.api(customer, '/live/rides', 'POST', { quoteId: 'x' })).status, 400);
    assert.equal((await L.api(customer, '/live/rides', 'POST', { quoteId: q.id, tip: 5 })).status, 400, 'unknown field');
    assert.equal((await L.api(customer, '/live/rides', 'POST', { quoteId: 'c'.repeat(25) })).status, 404);
    await backdate('RideQuote', 'ride_quote_immutable', () => L.db.$executeRaw`UPDATE "RideQuote" SET "createdAt" = now() - interval '2 hours', "expiresAt" = now() - interval '1 hour' WHERE id = ${q.id}`);
    assert.equal((await L.api(customer, '/live/rides', 'POST', { quoteId: q.id })).status, 409, 'an expired fare');
    const fresh = await quote(customer);
    await L.db.region.update({ where: { id: L.region.id }, data: { livePausedAt: new Date(), livePausedReason: 'Synthetic incident' } });
    try { assert.equal((await L.api(customer, '/live/rides', 'POST', { quoteId: fresh.id })).status, 503, 'paused region'); } finally { await L.db.region.update({ where: { id: L.region.id }, data: { livePausedAt: null, livePausedReason: null } }); }
    assert.equal(await L.db.ride.count({ where: { customerId: customer.id } }), 1);
    // Two requests at the same moment, each with its own fare: exactly one ride.
    const racer = await L.user('CUSTOMER'), [q1, q2] = [await quote(racer), await quote(racer)];
    const race = await Promise.all([q1, q2].map(x => L.api(racer, '/live/rides', 'POST', { quoteId: x.id })));
    assert.deepEqual(race.map(r => r.status).sort(), [201, 409]);
    assert.equal(await L.db.ride.count({ where: { customerId: racer.id } }), 1);
  });

  it('asks the nearest free Rider first, farther ones as the circle grows, and shows a Rider only what they need to decide', async () => {
    // From the pickup point: near 0.15 km, far 7.1 km, third 8.6 km. The circle starts at 1 km and grows 1 km a second.
    const near = await riderAt(27.003, 31.003), far = await riderAt(27.05, 31.05), third = await riderAt(27.06, 31.06), car = await riderAt(27.002, 31.002, 'CAR');
    const { customer, id } = await request();
    assert.equal((await home(far)).offers.length, 0); assert.equal((await home(third)).offers.length, 0); assert.equal((await home(car)).offers.length, 0, 'another vehicle is never asked');
    const [offer] = (await home(near)).offers;
    assert.equal(offer.rideId, id); assert.equal(offer.farePiasters, FARE); assert.equal(offer.earningsPiasters, FARE - COMMISSION); assert.equal(offer.pickupMeters, metres({ lat: 27.003, lng: 31.003 }, { lat: A.pickupLat, lng: A.pickupLng }));
    assert.deepEqual(offer.pickup, { text: A.pickupText, lat: A.pickupLat, lng: A.pickupLng }); assert.equal(offer.routeMeters, 2826);
    assert.ok(new Date(offer.expiresAt) - Date.now() > 365 * 86_400_000, 'an automatic offer waits for an answer');
    const text = JSON.stringify(await home(near));
    assert.ok(!text.includes('Synthetic CUSTOMER') && !text.includes('startCode') && !text.includes(customer.id), 'no customer name, id or code in an offer');
    assert.equal((await row(id)).searchRound, 1);
    await tick();
    assert.equal((await row(id)).searchRound, 1, 'an open offer is waited for');
    assert.equal((await home(far)).offers.length, 0, 'still one kilometre');
    // The nearest says no: nobody else is that close yet, and the one who refused is not asked again.
    assert.equal((await L.api(far, `/live/rides/offers/${offer.id}/reject`, 'POST', {})).status, 404, 'not their offer');
    const key = randomUUID();
    assert.deepEqual(await L.ok(near, `/live/rides/offers/${offer.id}/reject`, 'POST', {}, key), { rejected: true });
    assert.deepEqual(await L.ok(near, `/live/rides/offers/${offer.id}/reject`, 'POST', {}, key), { rejected: true });
    assert.equal((await L.api(near, `/live/rides/offers/${offer.id}/reject`, 'POST', {})).status, 409);
    assert.equal((await L.api(near, `/live/rides/offers/${offer.id}/accept`, 'POST', {})).status, 409, 'a refused offer is closed');
    assert.equal((await home(far)).offers.length, 0);
    // Seven and a half seconds: 8 km, the far Rider is asked; a second more, the third one too.
    const service = L.app.get(RideService), searched = ms => L.db.ride.update({ where: { orderId: id }, data: { searchStartedAt: new Date(Date.now() - ms), version: { increment: 1 } } });
    await searched(7500); await service.advance(id, true, true);
    assert.equal((await home(far)).offers.length, 1); assert.equal((await home(third)).offers.length, 0);
    await searched(8500); await service.advance(id, true, true);
    assert.equal((await home(third)).offers.length, 1); assert.equal((await home(near)).offers.length, 0);
    // Ten minutes without an acceptance: staff are asked to step in, the offers stay and a Rider who comes free is still asked.
    await searched(11 * 60_000);
    await tick();
    const slow = await row(id);
    assert.equal(slow.searchRound, 3); assert.equal(slow.stage, 'SEARCHING');
    assert.equal((await view(customer, id)).searchSlow, true);
    assert.deepEqual((await L.db.rideOffer.findMany({ where: { rideId: id } })).map(o => o.state).sort(), ['OFFERED', 'OFFERED', 'REJECTED']);
    const list = await L.ok(L.admin, `/admin/regions/${L.region.id}/rides?stage=OPEN`);
    assert.equal(list.counts.needsStaff, 1); assert.equal(list.items.find(i => i.id === id).needsStaff, true);
    const late = await riderAt(27.004, 31.004);
    await tick();
    assert.equal((await home(late)).offers.length, 1); assert.equal((await home(far)).offers.length, 1);
    const events = await L.db.rideEvent.findMany({ where: { rideId: id }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    assert.deepEqual(events.map(e => e.action), ['REQUESTED', 'OFFERS_CREATED', 'OFFER_REJECTED', 'OFFERS_CREATED', 'OFFERS_CREATED', 'STAFF_NEEDED', 'OFFERS_CREATED']);
    assert.deepEqual(events.filter(e => e.action === 'OFFERS_CREATED').map(e => e.detail.radiusMeters), [1000, 8000, 9000, 15000]);
    assert.deepEqual((await notices(late)).map(n => [n.kind, n.resourceType, n.orderId]), [['RIDE_OFFER', 'RIDER_RIDE', id]]);
  });

  it('keeps growing from the stored start after a restart, never asks twice and never lets an offer run out', async () => {
    const near = await riderAt(27.003, 31.003), mid = await riderAt(27.025, 31.002), { id } = await request();
    assert.equal((await home(near)).offers.length, 1); assert.equal((await home(mid)).offers.length, 0);
    // A restarted API: a new service with no memory; the circle comes from searchStartedAt alone.
    const service = L.app.get(RideService), fresh = new RideService(service.db, service.routing, service.mutations);
    await L.db.ride.update({ where: { orderId: id }, data: { searchStartedAt: new Date(Date.now() - 2500), version: { increment: 1 } } });
    assert.equal(await fresh.ringTick(), true);
    assert.equal((await home(mid)).offers.length, 1, '2.6 km away: inside 3 km after two seconds');
    assert.equal(await L.db.rideOffer.count({ where: { rideId: id, riderId: near.profileId } }), 1, 'the nearest is not asked again');
    assert.equal((await notices(near)).filter(n => n.kind === 'RIDE_OFFER').length, 1);
    // Two hours on, with no search limit set: still searching, still offered.
    await L.db.ride.update({ where: { orderId: id }, data: { searchStartedAt: new Date(Date.now() - 2 * 3_600_000), version: { increment: 1 } } });
    assert.equal(await fresh.leaderTick(), true);
    assert.equal((await row(id)).stage, 'SEARCHING');
    assert.deepEqual((await L.db.rideOffer.findMany({ where: { rideId: id } })).map(o => o.state), ['OFFERED', 'OFFERED']);
    assert.equal((await home(near)).offers.length, 1); assert.equal((await home(mid)).offers.length, 1);
  });

  it('never asks a Rider who is offline, stale, suspended or already carrying an order', async () => {
    const offline = await riderAt(27.002, 31.002), stale = await riderAt(27.002, 31.002), suspended = await riderAt(27.002, 31.002), busy = await riderAt(27.002, 31.002);
    await L.ok(offline, '/rider/availability', 'POST', { online: false, locationConsent: true });
    await L.db.rider.update({ where: { id: stale.profileId }, data: { locationAt: new Date(Date.now() - 3_600_000) } });
    await L.db.rider.update({ where: { id: suspended.profileId }, data: { status: 'SUSPENDED' } });
    // A synthetic shop order in the Rider's hands, through the ordinary dispatch.
    const shop = await withMockRoads(async () => { const o = await L.order(1); await L.advance(o); await L.assign(o, busy); return o; });
    const { id } = await request();
    for (const r of [offline, stale, busy]) assert.equal((await home(r)).offers.length, 0);
    assert.equal(await L.db.rideOffer.count({ where: { rideId: id } }), 0);
    assert.equal((await row(id)).searchRound, 0, 'nobody free yet: the ride waits');
    await tick();
    assert.equal((await row(id)).searchRound, 3, 'staff asked for a search now: they are told nobody is free');
    // Staff cannot push the ride onto a Rider who may not take it either.
    for (const r of [offline, stale, suspended, busy]) assert.equal((await L.api(L.admin, `/admin/rides/${id}/offers`, 'POST', { riderId: r.profileId, reason: 'Synthetic' })).status, 409);
    assert.equal((await L.db.dispatchAssignment.findUniqueOrThrow({ where: { orderId: shop.id } })).active, true);
  });

  it('asks the free Rider behind twenty nearer ones who cannot take the ride', async () => {
    const full = []; for (let i = 0; i < 20; i++) full.push(await riderAt(27.0011, 31.0011));
    await L.db.dispatchRoute.createMany({ data: full.map(r => ({ riderId: r.profileId, plan: {}, isFrozen: true })) });
    const free = await riderAt(27.003, 31.003), { id } = await request();
    assert.deepEqual((await L.db.rideOffer.findMany({ where: { rideId: id } })).map(o => o.riderId), [free.profileId]);
  });

  it('gives the ride to exactly one of two Riders who accept together, and that Rider gets a real route', async () => {
    const first = await riderAt(27.003, 31.003), a = await riderAt(27.004, 31.004), b = await riderAt(27.005, 31.005);
    const { customer, id } = await request();
    await L.ok(first, `/live/rides/offers/${(await home(first)).offers[0].id}/reject`, 'POST', {});
    const [offerA] = (await home(a)).offers, [offerB] = (await home(b)).offers;
    const [ra, rb] = await Promise.all([L.api(a, `/live/rides/offers/${offerA.id}/accept`, 'POST', {}), L.api(b, `/live/rides/offers/${offerB.id}/accept`, 'POST', {})]);
    assert.deepEqual([ra.status, rb.status].sort(), [201, 409], JSON.stringify([ra.body, rb.body]));
    assert.equal((ra.status === 409 ? ra : rb).body.message, 'Another Rider already took this order');
    const winner = ra.status === 201 ? a : b, loser = winner === a ? b : a;
    // The winner's first answer was lost and the app asks again with a new key: the same answer, and nothing changes.
    const before = await row(id), again = offer => L.api(winner, `/live/rides/offers/${offer.id}/accept`, 'POST', {});
    const repeated = await again(winner === a ? offerA : offerB);
    assert.deepEqual([repeated.status, repeated.body], [201, winner === a ? ra.body : rb.body]); assert.deepEqual(await row(id), before);
    assert.equal((await L.api(loser, `/live/rides/offers/${(winner === a ? offerB : offerA).id}/accept`, 'POST', {})).body.message, 'Another Rider already took this order');
    assert.ok((await notices(loser)).some(n => n.kind === 'RIDE_OFFER_TAKEN' && n.orderId === id), 'the others are told');
    const stored = await row(id);
    assert.equal(stored.stage, 'ASSIGNED'); assert.equal(stored.riderId, winner.profileId);
    assert.deepEqual((await L.db.rideOffer.findMany({ where: { rideId: id } })).map(o => o.state).sort(), ['ACCEPTED', 'REJECTED', 'REVOKED']);
    // The first answer was lost and the Rider taps again: the ride is theirs, and nothing is written twice.
    const won = winner === a ? offerA : offerB, tap = await L.api(winner, `/live/rides/offers/${won.id}/accept`, 'POST', {});
    assert.deepEqual([tap.status, tap.body], [201, { rideId: id, stage: 'ASSIGNED' }], JSON.stringify(tap.body));
    assert.equal(await L.db.rideEvent.count({ where: { rideId: id, action: 'RIDER_ACCEPTED' } }), 1);
    assert.equal((await L.api(loser, `/live/rides/offers/${(winner === a ? offerB : offerA).id}/accept`, 'POST', {})).body.message, 'Another Rider already took this order');
    assert.equal((await home(loser)).offers.length, 0); assert.equal((await home(loser)).ride, null);
    assert.equal((await L.db.order.findUniqueOrThrow({ where: { id } })).status, 'PICKING_UP');
    // The customer now sees who is coming, where they are, and when.
    const seen = await view(customer, id);
    assert.equal(seen.stage, 'ASSIGNED'); assert.deepEqual(seen.rider, { name: 'Synthetic RIDER', vehicleType: 'MOTORCYCLE' });
    assert.ok(seen.riderPosition && Math.abs(seen.riderPosition.lat - 27.004) < 0.002); assert.ok(new Date(seen.etaAt) > new Date()); assert.equal(seen.chatAvailable, false);
    assert.ok(!JSON.stringify(seen).includes('+1997'), 'no phone');
    // The Rider's side: the ride in hand with their share, and the ordinary route screen with two named stops.
    const mine = (await home(winner)).ride;
    assert.equal(mine.id, id); assert.equal(mine.earningsPiasters, FARE - COMMISSION); assert.equal(mine.commissionPiasters, COMMISSION); assert.equal(mine.customerName, 'Synthetic CUSTOMER'); assert.equal(mine.canRelease, true); assert.equal(mine.noShowFrom, null);
    assert.equal(mine.startCode, undefined, 'the Rider is never sent the code');
    const route = (await L.ok(winner, '/rider/route')).route;
    assert.equal(route.mode, 'LIVE');
    assert.deepEqual(route.stops.map(s => [s.kind, s.title, s.address]), [['PICKUP', 'نقطة الركوب', A.pickupText], ['DROPOFF', 'العميل', B.destinationText]]);
    assert.equal((await L.ok(winner, '/rider/self')).activeMasterOrderCount, 1);
    assert.equal((await L.ok(customer, `/orders/${id}/tracking`)).state, 'ON_THE_WAY');
    // Until the ride ends this Rider takes nothing else: no second ride, and the shop dispatch refuses them too.
    const second = await request();
    assert.equal((await home(winner)).offers.length, 0);
    assert.equal((await L.api(L.admin, `/admin/rides/${second.id}/offers`, 'POST', { riderId: winner.profileId, reason: 'Synthetic' })).status, 409);
    await withMockRoads(async () => {
      const shop = await L.order(1); await L.advance(shop);
      const job = await L.ok(L.admin, `/admin/dispatch/orders/${shop.id}/match`, 'POST', { reason: 'Synthetic matching' });
      assert.ok(!job.offers.some(o => o.riderId === winner.profileId), 'a Rider on a ride is not offered a shop order');
      assert.ok([409, 503].includes((await L.api(L.admin, `/admin/dispatch/jobs/${job.id}/manual-assign`, 'POST', { riderId: winner.profileId, reason: 'Synthetic', expectedVersion: job.version })).status));
    });
    assert.deepEqual((await notices(customer)).map(n => [n.kind, n.resourceType]), [['RIDE_ACCEPTED', 'RIDE']]);
    // The ordinary customer and Rider conversation, when the owner has turned real-order chat on.
    assert.equal((await L.api(customer, `/orders/${id}/chat/rider`)).status, 503);
    process.env.LIVE_CHAT_ENABLED = 'true';
    assert.equal((await view(customer, id)).chatAvailable, true); assert.equal((await home(winner)).ride.chatAvailable, true);
    for (const actor of [customer, winner]) assert.equal((await L.api(actor, `/orders/${id}/chat/rider`)).status, 200);
    assert.equal((await L.api(loser, `/orders/${id}/chat/rider`)).status, 404);
    assert.equal((await step(loser, id, 'arrived')).status, 404, 'somebody else\'s ride does not exist');
  });

  it('runs the trip: arrival, the start with no code, the exact cash fare, one fee row and one commission row', async () => {
    const { customer, rider, id } = await assigned();
    assert.equal((await step(rider, id, 'start')).status, 409, 'not before arriving');
    assert.equal((await step(rider, id, 'complete', { farePiasters: FARE })).status, 409, 'not before starting');
    const key = randomUUID(), arrived = await L.ok(rider, `/live/rides/${id}/arrived`, 'POST', {}, key);
    assert.equal(arrived.stage, 'ARRIVED');
    assert.deepEqual(await L.ok(rider, `/live/rides/${id}/arrived`, 'POST', {}, key), arrived);
    assert.equal((await step(rider, id, 'arrived')).status, 409);
    assert.equal((await view(customer, id)).etaAt, null);
    const startKey = randomUUID(), begun = await L.ok(rider, `/live/rides/${id}/start`, 'POST', {}, startKey);
    assert.equal(begun.stage, 'STARTED');
    assert.deepEqual(await L.ok(rider, `/live/rides/${id}/start`, 'POST', {}, startKey), begun);
    assert.equal((await step(rider, id, 'start')).status, 409);
    assert.equal((await L.db.order.findUniqueOrThrow({ where: { id } })).status, 'OUT_FOR_DELIVERY');
    assert.deepEqual((await L.ok(rider, '/rider/route')).route.stops.map(s => s.kind), ['DROPOFF'], 'the pickup point is behind them');
    const moving = await view(customer, id);
    assert.equal(moving.startCode, null); assert.equal(moving.canCancel, false); assert.ok(new Date(moving.etaAt) > new Date());
    // The arrival follows the Rider: late by the plan, there is still one, worked out from where they are now.
    const route = await L.db.dispatchRoute.findUniqueOrThrow({ where: { riderId: rider.profileId } });
    await L.db.dispatchRoute.update({ where: { id: route.id }, data: { plan: { ...route.plan, arrivals: Object.fromEntries(Object.keys(route.plan.arrivals).map(k => [k, Date.now() - 60_000])) } } });
    assert.ok(new Date((await view(customer, id)).etaAt) > new Date());
    assert.equal((await L.api(customer, `/live/rides/${id}/cancel`, 'POST', {})).status, 409, 'not once the trip started');
    assert.equal((await step(rider, id, 'release', { reason: 'Synthetic' })).status, 409);
    // The cash: exactly the fare, nothing else.
    for (const bad of [FARE - 1, FARE + 1]) assert.equal((await step(rider, id, 'complete', { farePiasters: bad })).status, 409);
    assert.equal((await step(rider, id, 'complete', { farePiasters: 0 })).status, 400);
    assert.equal(await L.db.cashLedgerEntry.count({ where: { orderId: id } }), 0);
    const doneKey = randomUUID(), done = await L.ok(rider, `/live/rides/${id}/complete`, 'POST', { farePiasters: FARE }, doneKey);
    assert.equal(done.stage, 'COMPLETED'); assert.equal(done.farePiasters, FARE); assert.equal(done.commissionPiasters, COMMISSION); assert.equal(done.earningsPiasters, FARE - COMMISSION); assert.equal(done.entries.length, 2);
    assert.deepEqual(await L.ok(rider, `/live/rides/${id}/complete`, 'POST', { farePiasters: FARE }, doneKey), done, 'a double tap records nothing twice');
    assert.equal((await step(rider, id, 'complete', { farePiasters: FARE })).status, 409);
    const ledger = await L.db.cashLedgerEntry.findMany({ where: { orderId: id }, orderBy: { kind: 'asc' } });
    assert.deepEqual(ledger.map(e => [e.kind, e.amountPiasters, e.riderId, e.customerId, e.vendorOrderId, e.revision]), [['CUSTOMER_FEE_COLLECTION', FARE, rider.profileId, customer.id, null, 1], ['RIDER_COMMISSION_ACCRUAL', COMMISSION, rider.profileId, null, null, 1]]);
    const order = await L.db.order.findUniqueOrThrow({ where: { id }, include: { dispatchAssignment: true } });
    assert.equal(order.status, 'DELIVERED'); assert.equal(order.dispatchAssignment.active, false);
    assert.equal((await L.ok(rider, '/rider/route')).route, null); assert.equal((await home(rider)).ride, null);
    const closed = await view(customer, id);
    assert.equal(closed.stage, 'COMPLETED'); assert.equal(closed.rider.name, 'Synthetic RIDER'); assert.equal(closed.riderPosition, null); assert.equal(closed.canCancel, false); assert.ok(closed.completedAt);
    assert.equal((await L.ok(customer, '/live/rides/active')).ride, null);
    await assert.rejects(L.db.ride.update({ where: { orderId: id }, data: { cancelReason: 'x', version: { increment: 1 } } }), /finished ride/);
    // The Rider's statement owes the commission like any delivery, and the history shows what they earned.
    const statement = await L.ok(rider, '/live/rider/statement');
    assert.ok(JSON.stringify(statement).includes(String(COMMISSION)));
    assert.deepEqual((await L.ok(rider, '/live/rides/rider/history')).items.map(i => [i.id, i.stage, i.earningsPiasters]), [[id, 'COMPLETED', FARE - COMMISSION]]);
    assert.deepEqual((await notices(customer)).map(n => n.kind), ['RIDE_COMPLETED', 'RIDE_STARTED', 'RIDE_ARRIVED', 'RIDE_ACCEPTED']);
    assert.equal(await L.db.auditLog.count({ where: { entityId: id, action: { in: ['RIDE_REQUESTED', 'RIDE_ACCEPTED', 'RIDE_STARTED', 'RIDE_COMPLETED'] } } }), 4);
    assert.equal(await L.db.auditLog.count({ where: { entityId: id, action: 'LIVE_ORDER_DELIVERED' } }), 0, 'a ride is not counted as a shop delivery');
    // Free again: the same Rider is asked for the next ride, and the customer may ask for one.
    await L.ok(rider, '/rider/location', 'POST', { latitude: 27.001, longitude: 31.001 });
    const next = await ask(customer); assert.equal(next.status, 201);
    assert.equal((await home(rider)).offers[0].rideId, next.body.id);
  });

  it('draws the road still ahead for the customer alone, and a ride never waits for it', async () => {
    const lines = L.app.get(DirectionsRouting), noLine = lines.provider, asked = [];
    const P = [31.002, 27.002], D = [31.02, 27.02];
    lines.provider = { directions: async (points, vehicle) => { const coordinates = points.map(p => [p.lng, p.lat]); asked.push(coordinates); return { coordinates, snappedWaypoints: coordinates, meters: 2826, seconds: 566, provider: 'test-roads', profile: `osrm-${vehicle.toLowerCase()}`, obtainedAt: Date.now(), isMock: false }; } };
    const line = (actor, id) => L.api(actor, `/live/rides/${id}/line`);
    try {
      const searching = await request();
      assert.deepEqual((await line(searching.customer, searching.id)).body, { line: null }, 'nobody is coming yet');
      await L.ok(searching.customer, `/live/rides/${searching.id}/cancel`, 'POST', {});
      assert.deepEqual((await line(searching.customer, searching.id)).body, { line: null });
      assert.deepEqual(asked, [], 'no road is asked for where none is ahead');

      const { customer, rider, id } = await assigned();
      await L.ok(rider, '/rider/location', 'POST', { latitude: 27.0040049, longitude: 31.0040049 });
      const coming = await line(customer, id);
      assert.equal(coming.status, 200, JSON.stringify(coming.body));
      const place = (await view(customer, id)).riderPosition;
      assert.deepEqual(coming.body, { line: [[place.lng, place.lat], P] }, 'from the same rounded place the customer is shown');
      for (const other of [await L.user('CUSTOMER'), await L.rider()]) assert.ok([403, 404].includes((await line(other, id)).status));
      assert.equal((await line(rider, id)).status, 403); assert.equal((await line(L.admin, id)).status, 403); assert.equal((await line(null, id)).status, 401);

      // A Rider whose place is old: nothing to draw while they come, the whole trip once it runs.
      const old = () => L.db.rider.updateMany({ where: { userId: rider.id }, data: { locationAt: new Date(Date.now() - 86_400_000) } });
      await old();
      assert.deepEqual((await line(customer, id)).body, { line: null });
      await L.ok(rider, '/rider/location', 'POST', { latitude: 27.002, longitude: 31.002 });
      await L.ok(rider, `/live/rides/${id}/arrived`, 'POST', {});
      assert.deepEqual((await line(customer, id)).body, { line: null }, 'the Rider is there');
      await L.ok(rider, `/live/rides/${id}/start`, 'POST', {});
      await L.ok(rider, '/rider/location', 'POST', { latitude: 27.01, longitude: 31.01 });
      assert.deepEqual((await line(customer, id)).body, { line: [[31.01, 27.01], D] });
      await old();
      assert.deepEqual((await line(customer, id)).body, { line: [P, D] });

      // No line is never an error, and the ride itself is read as before.
      lines.provider = { directions: async () => { throw new Error('down'); } };
      assert.deepEqual((await line(customer, id)).body, { line: null }); assert.equal((await view(customer, id)).stage, 'STARTED');
      lines.provider = { directions: async points => ({ coordinates: points.map(p => [p.lng, p.lat]), snappedWaypoints: points.map(p => [p.lng, p.lat]), meters: 1, seconds: 1, provider: 'test-roads', profile: 'another-graph', obtainedAt: Date.now(), isMock: false }) };
      assert.deepEqual((await line(customer, id)).body, { line: null }, 'not the graph that priced the trip');
    } finally { lines.provider = noLine; }
  });

  it('lets the customer rate the Rider of a finished ride with the ordinary reviews, and nobody after a cancelled one', async () => {
    const { customer, rider, id } = await started();
    await L.ok(rider, `/live/rides/${id}/complete`, 'POST', { farePiasters: FARE });
    assert.equal((await L.ok(customer, `/orders/${id}/reviews`)).open, false, 'closed until the owner sets the review window');
    process.env.REVIEW_WINDOW_DAYS = '30';
    const page = await L.ok(customer, `/orders/${id}/reviews`);
    assert.equal(page.open, true);
    assert.deepEqual(page.items.map(i => [i.kind, i.subjectId, i.canReview]), [['RIDER', rider.profileId, true]], 'a ride has a Rider to rate and no shop');
    const saved = await L.api(customer, `/orders/${id}/reviews/RIDER/${rider.profileId}`, 'PUT', { rating: 5 });
    assert.ok([200, 201].includes(saved.status), JSON.stringify(saved.body));
    assert.equal((await L.ok(customer, `/orders/${id}/reviews`)).items[0].review.rating, 5);
    assert.equal((await L.api(await L.user('CUSTOMER'), `/orders/${id}/reviews`)).status, 404);
    await L.db.rider.updateMany({ data: { online: false } });
    const gone = await assigned();
    await L.ok(gone.customer, `/live/rides/${gone.id}/cancel`, 'POST', {});
    const none = await L.ok(gone.customer, `/orders/${gone.id}/reviews`);
    assert.deepEqual([none.open, none.items], [false, []]);
  });

  it('still serves the apps from before: an old customer app shows a code, an old Rider app sends any four digits', async () => {
    const { customer, rider, id } = await assigned();
    assert.match((await view(customer, id)).startCode, /^\d{4}$/);
    await L.ok(rider, `/live/rides/${id}/arrived`, 'POST', {});
    const wrong = (await row(id)).startCode === '0000' ? '0001' : '0000';
    assert.equal((await L.ok(rider, `/live/rides/${id}/start`, 'POST', { code: wrong })).stage, 'STARTED', 'nobody is held up by a code the customer cannot see');
    // That app asked for the ride without a price: nobody may propose one it cannot answer.
    await L.ok(rider, `/live/rides/${id}/complete`, 'POST', { farePiasters: FARE });
    await L.ok(rider, '/rider/location', 'POST', { latitude: 27.001, longitude: 31.001 });
    const plain = await request(), [offer] = (await home(rider)).offers;
    assert.equal((await row(plain.id)).askedPiasters, null); assert.equal(offer.maxFarePiasters, null); assert.equal((await view(plain.customer, plain.id)).maxFarePiasters, null);
    assert.equal((await L.api(rider, `/live/rides/offers/${offer.id}/propose`, 'POST', { farePiasters: 3000 })).status, 409);
  });

  // ---- Agreeing on the price. FARE is 2700: a customer may ask from 2160 to 4050; the commission is 15% of what they agree on.
  const askAt = async farePiasters => { const customer = await L.user('CUSTOMER'), q = await quote(customer), r = await L.api(customer, '/live/rides', 'POST', { quoteId: q.id, farePiasters }); return { customer, id: r.body.id, status: r.status, body: r.body, quote: q }; };
  const offerOf = async (rider, id) => (await home(rider)).offers.find(o => o.rideId === id);
  const propose = async (rider, id, farePiasters, key) => L.api(rider, `/live/rides/offers/${(await offerOf(rider, id)).id}/propose`, 'POST', { farePiasters }, key);
  const choose = (customer, id, price, key) => L.api(customer, `/live/rides/${id}/offers/${price.offerId}/choose`, 'POST', { farePiasters: price.farePiasters }, key);
  const money = async id => { const [ride, order] = [await row(id), await L.db.order.findUniqueOrThrow({ where: { id } })]; assert.deepEqual([order.deliveryFeePiasters, order.commissionPiasters], [ride.farePiasters, ride.commissionPiasters], 'the ride and its order say the same'); return [ride.farePiasters, ride.commissionPiasters]; };

  it('lets the customer name a fare near the suggested one, and a Rider who takes it has the ride at once', async () => {
    const rider = await riderAt(27.001, 31.001);
    for (const far of [2159, 4051, 1]) { const refused = await askAt(far); assert.equal(refused.status, 409, String(far)); assert.equal(refused.body.message, 'This price is too far from the suggested fare'); }
    for (const bad of [0, -5, 2500.5, '2500']) assert.equal((await askAt(bad)).status, 400, String(bad));
    const { customer, id, status, body, quote: q } = await askAt(2160);
    assert.equal(status, 201, JSON.stringify(body)); assert.deepEqual([q.minFarePiasters, q.maxFarePiasters], [2160, 4050]);
    assert.deepEqual([body.farePiasters, body.suggestedFarePiasters, body.maxFarePiasters, body.prices], [2160, FARE, 4050, []]);
    assert.deepEqual(await money(id), [2160, 324]);
    const offer = await offerOf(rider, id);
    assert.deepEqual([offer.farePiasters, offer.maxFarePiasters, offer.proposedPiasters], [2160, 4050, null]);
    await L.ok(rider, `/live/rides/offers/${offer.id}/accept`, 'POST', {});
    const seen = await view(customer, id);
    assert.deepEqual([seen.stage, seen.farePiasters, seen.maxFarePiasters], ['ASSIGNED', 2160, null]);
    // The price is fixed now, for the API and for PostgreSQL.
    assert.equal((await L.api(customer, `/live/rides/${id}/fare`, 'POST', { farePiasters: 3000 })).status, 409);
    await assert.rejects(L.db.ride.update({ where: { orderId: id }, data: { farePiasters: 3000, commissionPiasters: 450, version: { increment: 1 } } }), /agreed ride fare/);
    await assert.rejects(L.db.order.update({ where: { id }, data: { deliveryFeePiasters: 3000, commissionPiasters: 450 } }), /agreed fare/);
    await L.ok(rider, `/live/rides/${id}/arrived`, 'POST', {}); await L.ok(rider, `/live/rides/${id}/start`, 'POST', {});
    assert.equal((await step(rider, id, 'complete', { farePiasters: FARE })).status, 409, 'the agreed fare, not the suggested one');
    await L.ok(rider, `/live/rides/${id}/complete`, 'POST', { farePiasters: 2160 });
    assert.deepEqual((await L.db.cashLedgerEntry.findMany({ where: { orderId: id }, orderBy: { kind: 'asc' } })).map(e => e.amountPiasters), [2160, 324]);
  });

  it('shows the customer the prices of the Riders, and the one they choose has the ride at that price', async () => {
    const near = await riderAt(27.003, 31.003), far = await riderAt(27.006, 31.006), { customer, id } = await askAt(2200);
    await tick();
    const key = randomUUID(), first = await propose(near, id, 3000, key);
    assert.equal(first.status, 201, JSON.stringify(first.body)); assert.deepEqual((await propose(near, id, 3000, key)).body, first.body, 'a double tap replays');
    assert.equal((await propose(near, id, 2200)).status, 409, 'the customer pays this already'); assert.equal((await propose(near, id, 4051)).status, 409);
    assert.equal((await propose(far, id, 2500)).status, 201);
    assert.equal((await offerOf(near, id)).proposedPiasters, 3000);
    const seen = await view(customer, id);
    assert.equal(seen.stage, 'SEARCHING', 'a price alone agrees nothing'); assert.deepEqual(await money(id), [2200, 330]);
    assert.deepEqual(seen.prices.map(p => [p.riderName, p.vehicleType, p.farePiasters, p.pickupMeters, p.rating, p.ratingCount]), [['Synthetic', 'MOTORCYCLE', 2500, metres({ lat: 27.006, lng: 31.006 }, { lat: A.pickupLat, lng: A.pickupLng }), null, 0], ['Synthetic', 'MOTORCYCLE', 3000, metres({ lat: 27.003, lng: 31.003 }, { lat: A.pickupLat, lng: A.pickupLng }), null, 0]], 'the cheapest first, with a first name only');
    assert.ok(!JSON.stringify(seen).includes('+1997') && !JSON.stringify(seen).toLowerCase().includes('commission') && !JSON.stringify(seen).includes(far.profileId));
    assert.deepEqual((await notices(customer)).map(n => [n.kind, n.resourceType]), [['RIDE_PRICE_PROPOSED', 'RIDE'], ['RIDE_PRICE_PROPOSED', 'RIDE']]);
    const [cheap, dear] = seen.prices;
    // Only what the customer saw, only their own ride, only the customer.
    assert.equal((await choose(customer, id, { ...dear, farePiasters: 2999 })).status, 409);
    assert.equal((await propose(near, id, 3200)).status, 201);
    const moved = await choose(customer, id, dear); assert.equal(moved.status, 409); assert.equal(moved.body.message, 'The price changed; look at it again');
    assert.equal((await choose(await L.user('CUSTOMER'), id, cheap)).status, 404); assert.equal((await choose(near, id, cheap)).status, 403);
    // A Rider who went away is not offered to the customer, and cannot be chosen.
    await L.db.rider.update({ where: { id: far.profileId }, data: { online: false } });
    assert.deepEqual((await view(customer, id)).prices.map(p => p.farePiasters), [3200]);
    const gone = await choose(customer, id, cheap); assert.equal(gone.status, 409); assert.equal(gone.body.message, 'This Rider is no longer free; choose another');
    const pick = randomUUID(), done = await choose(customer, id, { ...dear, farePiasters: 3200 }, pick);
    assert.deepEqual([done.status, done.body], [201, { rideId: id, stage: 'ASSIGNED' }]); assert.deepEqual((await choose(customer, id, { ...dear, farePiasters: 3200 }, pick)).body, done.body);
    assert.deepEqual(await money(id), [3200, 480]); assert.equal((await row(id)).riderId, near.profileId);
    assert.equal((await home(near)).ride.farePiasters, 3200); assert.equal((await L.ok(near, '/rider/route')).route.stops.length, 2);
    assert.deepEqual((await view(customer, id)).prices, []);
    assert.equal((await notices(near))[0].kind, 'RIDE_PRICE_AGREED'); assert.equal((await notices(far))[0].kind, 'RIDE_OFFER_TAKEN');
    assert.equal((await L.api(far, `/live/rides/offers/${cheap.offerId}/accept`, 'POST', {})).body.message, 'Another Rider already took this order');
    // Given back: the search starts again at the customer's own price.
    await L.ok(near, `/live/rides/${id}/release`, 'POST', { reason: 'Synthetic flat tyre' });
    assert.deepEqual(await money(id), [2200, 330]);
  });

  it('lets the customer raise the price while nobody took the ride, and asks again the Riders who said no', async () => {
    const holds = await riderAt(27.001, 31.001), refuses = await riderAt(27.003, 31.003), { customer, id } = await askAt(2200);
    await tick();
    assert.equal((await propose(holds, id, 3000)).status, 201);
    await L.ok(refuses, `/live/rides/offers/${(await offerOf(refuses, id)).id}/reject`, 'POST', {});
    await tick(); assert.equal(await offerOf(refuses, id), undefined);
    const raise = (farePiasters, who = customer, key) => L.api(who, `/live/rides/${id}/fare`, 'POST', { farePiasters }, key);
    for (const no of [2200, 2100, 4051]) assert.equal((await raise(no)).status, 409, String(no));
    assert.equal((await raise(2600, await L.user('CUSTOMER'))).status, 404); assert.equal((await raise(2600, holds)).status, 403);
    const key = randomUUID(); assert.deepEqual([(await raise(2600, customer, key)).body, (await raise(2600, customer, key)).body], [{ rideId: id, farePiasters: 2600 }, { rideId: id, farePiasters: 2600 }]);
    assert.deepEqual(await money(id), [2600, 390]); assert.equal((await row(id)).askedPiasters, 2600);
    assert.deepEqual([(await offerOf(holds, id)).farePiasters, (await offerOf(holds, id)).proposedPiasters], [2600, 3000], 'a price stays for the customer to choose');
    assert.equal((await offerOf(refuses, id)).farePiasters, 2600, 'asked again at the better price');
    await L.ok(refuses, `/live/rides/offers/${(await offerOf(refuses, id)).id}/accept`, 'POST', {});
    assert.deepEqual(await money(id), [2600, 390]);
    assert.equal((await raise(3000)).status, 409, 'agreed');
  });

  it('gives the ride to one Rider when one takes it as the customer chooses another', async () => {
    const a = await riderAt(27.001, 31.001), b = await riderAt(27.003, 31.003), { customer, id } = await askAt(2700);
    await tick(); assert.equal((await propose(a, id, 3500)).status, 201);
    const [price] = (await view(customer, id)).prices, offer = await offerOf(b, id);
    const answers = await Promise.all([choose(customer, id, price), L.api(b, `/live/rides/offers/${offer.id}/accept`, 'POST', {})]);
    assert.deepEqual(answers.map(r => r.status).sort(), [201, 409], JSON.stringify(answers.map(r => r.body)));
    const won = answers[0].status === 201; assert.equal((await row(id)).riderId, won ? a.profileId : b.profileId); assert.deepEqual(await money(id), won ? [3500, 525] : [2700, 405]);
    assert.equal(await L.db.rideOffer.count({ where: { rideId: id, state: 'OFFERED' } }), 0);
  });

  it('lets the customer cancel free of charge before the trip starts, and tells the Rider', async () => {
    // While searching: the open offer is withdrawn.
    const waiting = await riderAt(27.001, 31.001), one = await request();
    assert.equal((await home(waiting)).offers.length, 1);
    const key = randomUUID(), body = { reason: 'Synthetic change of plan' };
    assert.deepEqual(await L.ok(one.customer, `/live/rides/${one.id}/cancel`, 'POST', body, key), { rideId: one.id, stage: 'CANCELLED' });
    assert.deepEqual(await L.ok(one.customer, `/live/rides/${one.id}/cancel`, 'POST', body, key), { rideId: one.id, stage: 'CANCELLED' });
    assert.equal((await L.api(one.customer, `/live/rides/${one.id}/cancel`, 'POST', body)).status, 409);
    assert.equal((await home(waiting)).offers.length, 0);
    assert.equal((await L.api(waiting, `/live/rides/offers/${(await L.db.rideOffer.findFirstOrThrow({ where: { rideId: one.id } })).id}/accept`, 'POST', {})).status, 409);
    const first = await row(one.id);
    assert.equal(first.cancelledBy, 'CUSTOMER'); assert.equal(first.cancelReason, body.reason);
    assert.equal((await L.db.order.findUniqueOrThrow({ where: { id: one.id } })).status, 'CANCELLED');
    await L.db.rider.updateMany({ data: { online: false } });
    // After a Rider arrived: their route is freed and they are told.
    const two = await assigned();
    await L.ok(two.rider, `/live/rides/${two.id}/arrived`, 'POST', {});
    const stranger = await L.user('CUSTOMER');
    assert.equal((await L.api(stranger, `/live/rides/${two.id}/cancel`, 'POST', {})).status, 404);
    assert.equal((await L.api(stranger, `/live/rides/${two.id}`)).status, 404);
    assert.equal((await L.api(two.rider, `/live/rides/${two.id}/cancel`, 'POST', {})).status, 403);
    await L.ok(two.customer, `/live/rides/${two.id}/cancel`, 'POST', {});
    assert.equal((await row(two.id)).cancelReason, 'Cancelled by the customer');
    assert.equal((await L.ok(two.rider, '/rider/route')).route, null); assert.equal((await home(two.rider)).ride, null);
    assert.equal((await step(two.rider, two.id, 'start')).status, 409);
    assert.deepEqual((await notices(two.rider)).map(n => [n.kind, n.resourceType]), [['RIDE_CANCELLED', 'RIDER_RIDE'], ['RIDE_OFFER', 'RIDER_RIDE']]);
    assert.equal((await view(two.customer, two.id)).rider, null, 'a cancelled ride names nobody');
    assert.equal(await L.db.cashLedgerEntry.count({ where: { orderId: { in: [one.id, two.id] } } }), 0, 'a cancellation moves no money');
    assert.deepEqual((await L.ok(two.rider, '/live/rides/rider/history')).items.map(i => [i.stage, i.earningsPiasters]), [['CANCELLED', 0]]);
  });

  it('sends a ride back to searching when its Rider gives it back, and never to that Rider again', async () => {
    const { customer, rider, id } = await assigned();
    // What support reads to the caller: who has the ride now, not who gave it back.
    const desk = async () => { const o = await L.ok(L.support, `/support/orders/${id}`); return [o.kind, o.riderName, o.acceptedAt !== null]; };
    const nameOf = async who => (await L.db.user.findUniqueOrThrow({ where: { id: who.id } })).displayName;
    assert.deepEqual(await desk(), ['RIDE', await nameOf(rider), true]);
    assert.deepEqual((await L.ok(L.admin, `/admin/search?regionId=${L.region.id}&q=${id.slice(-6)}`)).orders.map(o => [o.id, o.kind]), [[id, 'RIDE']], 'the portal search opens it on /rides');
    await L.ok(rider, `/live/rides/${id}/arrived`, 'POST', {});
    assert.equal((await step(rider, id, 'release', {})).status, 400, 'a reason is required');
    const key = randomUUID(), body = { reason: 'Synthetic flat tyre' };
    assert.deepEqual(await L.ok(rider, `/live/rides/${id}/release`, 'POST', body, key), { rideId: id, stage: 'SEARCHING' });
    assert.deepEqual(await L.ok(rider, `/live/rides/${id}/release`, 'POST', body, key), { rideId: id, stage: 'SEARCHING' });
    const back = await row(id);
    assert.equal(back.stage, 'SEARCHING'); assert.equal(back.riderId, null); assert.equal(back.searchNo, 2); assert.equal(back.arrivedAt, null); assert.equal(back.searchRound, 0, 'a new search');
    assert.equal((await L.db.order.findUniqueOrThrow({ where: { id } })).status, 'CONFIRMED'); assert.deepEqual(await desk(), ['RIDE', null, false], 'nobody has it now');
    assert.equal((await L.ok(rider, '/rider/route')).route, null); assert.equal((await home(rider)).offers.length, 0);
    const seen = await view(customer, id);
    assert.equal(seen.stage, 'SEARCHING'); assert.equal(seen.rider, null); assert.equal(seen.startCode, null);
    assert.equal((await notices(customer))[0].kind, 'RIDE_RIDER_LEFT');
    assert.equal((await step(rider, id, 'arrived')).status, 404, 'no longer theirs');
    const other = await riderAt(27.004, 31.004);
    await tick();
    assert.equal((await home(rider)).offers.length, 0); assert.equal((await home(other)).offers.length, 1);
    await L.ok(other, `/live/rides/offers/${(await home(other)).offers[0].id}/accept`, 'POST', {}); assert.deepEqual(await desk(), ['RIDE', await nameOf(other), true]);
    await L.ok(other, `/live/rides/${id}/arrived`, 'POST', {});
    await L.ok(other, `/live/rides/${id}/start`, 'POST', {});
    await L.ok(other, `/live/rides/${id}/complete`, 'POST', { farePiasters: FARE });
    assert.deepEqual((await L.db.cashLedgerEntry.findMany({ where: { orderId: id } })).map(e => e.riderId), [other.profileId, other.profileId]);
    assert.deepEqual((await L.db.rideOffer.findMany({ where: { rideId: id }, orderBy: { createdAt: 'asc' } })).map(o => [o.state, o.searchNo]), [['RELEASED', 1], ['ACCEPTED', 2]]);
    // The finished ride's conversation stays readable for a day, for the Rider who finished it.
    process.env.LIVE_CHAT_ENABLED = 'true';
    for (const actor of [customer, other]) assert.equal((await L.ok(actor, `/orders/${id}/chat/rider`)).closed, true);
    assert.equal((await L.api(rider, `/orders/${id}/chat/rider`)).status, 404);
  });

  it('closes the conversation at once to a Rider who gave the ride back, also when the customer then cancels', async () => {
    process.env.LIVE_CHAT_ENABLED = 'true';
    const { customer, rider, id } = await assigned(), chat = `/orders/${id}/chat/rider`;
    await L.ok(rider, chat, 'POST', { text: 'أنا في الطريق' });
    await L.ok(rider, `/live/rides/${id}/release`, 'POST', { reason: 'Synthetic flat tyre' });
    for (const actor of [customer, rider]) assert.equal((await L.api(actor, chat)).status, 404);
    await L.ok(customer, `/live/rides/${id}/cancel`, 'POST', { reason: 'Synthetic: too slow' });
    for (const actor of [customer, rider]) { assert.equal((await L.api(actor, chat)).status, 404); assert.ok(!(await L.ok(actor, '/chats')).items.some(i => i.orderId === id)); }
  });

  /** An open order-anything request, and a Rider taking it. */
  const errand = async () => {
    Object.assign(process.env, { ANYTHING_ORDERS_REGIONS: L.region.id, ANYTHING_MAX_GOODS_PIASTERS: '200000' });
    const customer = await L.user('CUSTOMER'), priced = await L.ok(customer, '/anything/quotes', 'POST', { regionId: L.region.id, items: [{ text: 'عيش بلدي', qty: 10 }], storeName: 'بقالة', storeLat: 27.002, storeLng: 31.002, destinationText: 'Synthetic', destinationLat: 27.009, destinationLng: 31.009, vehicleType: 'MOTORCYCLE', maxGoodsPiasters: 5000, locationConsent: true });
    return L.ok(customer, `/anything/orders/${priced.id}/confirm`, 'POST', { expectedVersion: priced.version, restrictedConsent: true });
  };
  const take = (rider, request) => L.api(rider, `/anything/rider/orders/${request.id}/accept`, 'POST', { expectedVersion: request.version });
  it('offers and gives no ride to a Rider holding an order-anything request', async () => {
    const holds = async rider => (await L.ok(L.admin, `/admin/riders?regionId=${L.region.id}`)).find(r => r.id === rider.profileId).holdsAnything;
    // Offered a ride first, then busy with a request: the offer is refused and no new one comes.
    const busy = await riderAt(27.001, 31.001), first = await request(), [offer] = (await home(busy)).offers;
    assert.equal(await holds(busy), false);
    assert.equal((await take(busy, await errand())).status, 201);
    assert.equal(await holds(busy), true, 'the portal leaves this Rider out of «offer to a Rider»');
    const late = await L.api(busy, `/live/rides/offers/${offer.id}/accept`, 'POST', {});
    assert.deepEqual([late.status, late.body.message], [409, 'You cannot take a ride now']);
    assert.equal((await L.api(L.admin, `/admin/rides/${first.id}/offers`, 'POST', { riderId: busy.profileId, reason: 'Synthetic' })).status, 409);
    const second = await request(); await tick();
    assert.equal(await L.db.rideOffer.count({ where: { rideId: second.id } }), 0);
  });

  it('gives no order-anything request to a Rider on a ride, by accepting or from staff', async () => {
    const { rider } = await assigned(), waiting = await errand(), refused = await take(rider, waiting);
    assert.deepEqual([refused.status, refused.body.message], [409, 'Finish the ride you are on first']);
    assert.equal((await L.api(L.admin, `/anything/orders/${waiting.id}/assign`, 'POST', { riderId: rider.profileId, reason: 'Synthetic', expectedVersion: waiting.version })).status, 409);
  });

  it('gives a Rider who accepts a ride and an order-anything request at the same moment only one of them', async () => {
    const rider = await riderAt(27.001, 31.001), { id } = await request(), [offer] = (await home(rider)).offers, waiting = await errand();
    const answers = await Promise.all([L.api(rider, `/live/rides/offers/${offer.id}/accept`, 'POST', {}), take(rider, waiting)]);
    assert.deepEqual(answers.map(a => a.status).sort(), [201, 409], JSON.stringify(answers.map(a => a.body)));
    assert.equal([(await row(id)).riderId, (await L.db.anythingOrder.findUniqueOrThrow({ where: { id: waiting.id } })).riderId].filter(held => held === rider.profileId).length, 1);
  });

  it('lets a Rider close a no-show only when the owner set a waiting time, and only after it passed', async () => {
    const { customer, rider, id } = await assigned();
    assert.equal((await step(rider, id, 'no-show')).status, 409, 'no waiting time is set');
    process.env.LIVE_RIDE_PICKUP_WAIT_MINUTES = '5';
    assert.equal((await step(rider, id, 'no-show')).status, 409, 'not before arriving');
    await L.ok(rider, `/live/rides/${id}/arrived`, 'POST', {});
    assert.ok(new Date((await home(rider)).ride.noShowFrom) > new Date());
    assert.equal((await step(rider, id, 'no-show')).status, 409, 'not before the wait is over');
    await backdate('Ride', 'ride_guard', () => L.db.$executeRaw`UPDATE "Ride" SET "arrivedAt" = now() - interval '6 minutes' WHERE "orderId" = ${id}`);
    assert.deepEqual(await L.ok(rider, `/live/rides/${id}/no-show`, 'POST', {}), { rideId: id, stage: 'CANCELLED' });
    const closed = await row(id);
    assert.equal(closed.cancelledBy, 'RIDER'); assert.equal(closed.stage, 'CANCELLED');
    assert.equal((await notices(customer))[0].kind, 'RIDE_CANCELLED');
    assert.equal(await L.db.cashLedgerEntry.count({ where: { orderId: id } }), 0);
    assert.equal((await home(rider)).ride, null);
  });

  it('cancels a ride that searched too long only when the owner set a search time', async () => {
    const { customer, id } = await request();
    await L.db.ride.update({ where: { orderId: id }, data: { searchStartedAt: new Date(Date.now() - 3 * 3_600_000), version: { increment: 1 } } });
    await tick();
    assert.equal((await row(id)).stage, 'SEARCHING', 'unset: it keeps searching');
    process.env.LIVE_RIDE_SEARCH_MINUTES = '30';
    await tick();
    const closed = await row(id);
    assert.equal(closed.stage, 'CANCELLED'); assert.equal(closed.cancelledBy, 'SYSTEM');
    assert.deepEqual((await notices(customer)).map(n => n.kind), ['RIDE_CANCELLED']);
    assert.equal((await L.db.auditLog.findFirstOrThrow({ where: { action: 'RIDE_CANCELLED', entityId: id } })).actorId, null);
  });

  it('gives staff the list, the history, a hand-made offer and a cancellation; nobody else', async () => {
    const rider = await riderAt(27.001, 31.001), outsider = await L.user('ADMIN', 'other region admin'), { customer, id } = await request();
    await L.ok(rider, `/live/rides/offers/${(await home(rider)).offers[0].id}/reject`, 'POST', {});
    // Ten minutes without an acceptance: staff are asked to step in.
    await L.db.ride.update({ where: { orderId: id }, data: { searchStartedAt: new Date(Date.now() - 11 * 60_000), version: { increment: 1 } } });
    assert.equal(await L.app.get(RideService).leaderTick(), true);
    const list = `/admin/regions/${L.region.id}/rides`;
    for (const actor of [customer, rider, L.merchants[0]]) { assert.equal((await L.api(actor, list)).status, 403); assert.equal((await L.api(actor, `/admin/rides/${id}`)).status, 403); assert.equal((await L.api(actor, `/admin/rides/${id}/cancel`, 'POST', { reason: 'x' })).status, 403); assert.equal((await L.api(actor, `${list}/tick`, 'POST')).status, 403); }
    for (const path of [list, `/admin/rides/${id}`]) assert.equal((await L.api(outsider, path)).status, 404);
    assert.equal((await L.api(outsider, `/admin/rides/${id}/cancel`, 'POST', { reason: 'x' })).status, 404);
    assert.equal((await L.api(outsider, `/admin/rides/${id}/offers`, 'POST', { riderId: rider.profileId, reason: 'x' })).status, 404);
    assert.equal((await L.api(null, list)).status, 401);
    assert.equal((await L.api(L.admin, `${list}?stage=FLYING`)).status, 400);
    // Support may look, not act.
    assert.equal((await L.ok(L.support, list)).items[0].id, id);
    assert.equal((await L.api(L.support, `/admin/rides/${id}/cancel`, 'POST', { reason: 'x' })).status, 403);
    assert.equal((await L.api(L.support, `/admin/rides/${id}/offers`, 'POST', { riderId: rider.profileId, reason: 'x' })).status, 403);
    const page = await L.ok(L.admin, `${list}?stage=SEARCHING`);
    assert.equal(page.open, true); assert.equal(page.dispatchEnabled, true); assert.equal(page.counts.searching, 1);
    const item = page.items[0];
    assert.equal(item.customerName, 'Synthetic CUSTOMER'); assert.equal(item.commissionPiasters, COMMISSION); assert.equal(item.needsStaff, true); assert.equal(item.startCode, undefined, 'staff never see the code');
    // The Rider who said no may still be asked by a person; they must accept it themselves.
    assert.equal((await L.api(L.admin, `/admin/rides/${id}/offers`, 'POST', { riderId: rider.profileId })).status, 400);
    const key = randomUUID(), made = await L.ok(L.admin, `/admin/rides/${id}/offers`, 'POST', { riderId: rider.profileId, reason: 'Synthetic phone call' }, key);
    assert.equal(made.requiresRiderAcceptance, true);
    assert.deepEqual(await L.ok(L.admin, `/admin/rides/${id}/offers`, 'POST', { riderId: rider.profileId, reason: 'Synthetic phone call' }, key), made);
    assert.equal((await row(id)).stage, 'SEARCHING');
    assert.equal((await home(rider)).offers[0].id, made.offerId);
    await L.ok(rider, `/live/rides/offers/${made.offerId}/accept`, 'POST', {});
    const detail = await L.ok(L.admin, `/admin/rides/${id}`);
    assert.equal(detail.stage, 'ASSIGNED'); assert.equal(detail.riderName, 'Synthetic RIDER');
    assert.deepEqual(detail.offers.map(o => [o.state, o.byStaff]), [['REJECTED', false], ['ACCEPTED', true]]);
    assert.deepEqual(detail.events.map(e => e.action), ['REQUESTED', 'OFFERS_CREATED', 'OFFER_REJECTED', 'STAFF_NEEDED', 'STAFF_OFFER_CREATED', 'RIDER_ACCEPTED']);
    assert.equal((await L.api(L.admin, `/admin/rides/${id}/offers`, 'POST', { riderId: rider.profileId, reason: 'again' })).status, 409, 'not while a Rider has it');
    // Staff may stop a ride even after the trip started; no money row is written.
    await L.ok(rider, `/live/rides/${id}/arrived`, 'POST', {});
    await L.ok(rider, `/live/rides/${id}/start`, 'POST', {});
    assert.equal((await L.api(L.admin, `/admin/rides/${id}/cancel`, 'POST', {})).status, 400, 'a reason is required');
    assert.deepEqual(await L.ok(L.admin, `/admin/rides/${id}/cancel`, 'POST', { reason: 'Synthetic safety report' }), { rideId: id, stage: 'CANCELLED' });
    assert.equal((await L.api(L.admin, `/admin/rides/${id}/cancel`, 'POST', { reason: 'again' })).status, 409);
    const closed = await L.ok(L.admin, `/admin/rides/${id}`);
    assert.equal(closed.cancelledBy, 'STAFF'); assert.equal(closed.cancelReason, 'Synthetic safety report');
    assert.equal(await L.db.cashLedgerEntry.count({ where: { orderId: id } }), 0);
    assert.equal((await step(rider, id, 'complete', { farePiasters: FARE })).status, 409);
    assert.equal(await L.db.auditLog.count({ where: { entityId: id, action: { in: ['RIDE_STAFF_OFFER', 'RIDE_CANCELLED'] }, actorId: L.admin.id } }), 2);
    assert.equal((await L.ok(L.admin, `${list}?stage=CANCELLED`)).items.some(i => i.id === id), true);
  });

  it('stays out of every shop-order screen, count and rule', async () => {
    const { customer, rider, id } = await started();
    // The shop-order endpoints do not know a ride.
    assert.deepEqual(await L.ok(customer, '/live/customer/orders'), []);
    assert.deepEqual(await L.ok(rider, '/live/rider/orders'), []);
    assert.equal((await L.api(customer, `/live/orders/${id}/cancel`, 'POST', { reason: 'Synthetic' })).status, 404);
    assert.equal((await L.api(L.admin, `/live/orders/${id}/cancel`, 'POST', { reason: 'Synthetic' })).status, 404);
    assert.equal((await L.api(customer, `/live/orders/${id}/receipt`, 'POST', { answer: 'CONFIRMED' })).status, 404);
    assert.equal((await L.api(customer, `/orders/${id}/cancellation-requests`, 'POST', { reason: 'Synthetic' })).status, 404);
    assert.equal((await L.api(rider, `/live/rider/orders/${id}/delivery`, 'POST', { goodsPiasters: 0, feePiasters: FARE })).status, 404);
    assert.equal((await L.ok(L.admin, '/orders')).items.some(o => o.id === id), false);
    assert.equal((await L.api(L.admin, `/orders/${id}`)).status, 404);
    assert.equal((await row(id)).stage, 'STARTED', 'none of that touched the ride');
    // An open ride does not use up the customer's open shop orders, and a referral never waits on a ride.
    assert.equal(await L.db.order.count({ where: { customerId: customer.id, isSandbox: false, ride: null } }), 0);
    const before = await L.ok(L.admin, `/admin/regions/${L.region.id}/overview`);
    await L.ok(rider, `/live/rides/${id}/complete`, 'POST', { farePiasters: FARE });
    const afterwards = await L.ok(L.admin, `/admin/regions/${L.region.id}/overview`);
    assert.equal(afterwards.activeOrders, before.activeOrders, 'a ride was never an active shop order');
    assert.equal(await L.db.order.count({ where: { regionId: L.region.id, isSandbox: false, ride: null } }), 0, 'this suite made no real shop order');
    assert.equal(afterwards.newToday, await L.db.order.count({ where: { regionId: L.region.id, ride: null, status: { not: 'DRAFT' } } }));
    // The shop figures of the region do not move; the commission is real money owed, so it is counted.
    const { metrics } = await L.ok(L.admin, `/admin/regions/${L.region.id}/metrics?from=${cairoDay(-1)}&to=${cairoDay(1)}`);
    for (const name of ['ordersPlaced', 'ordersDelivered', 'ordersCancelled', 'activeCustomers', 'returningCustomers']) assert.equal(metrics[name].current, 0, name);
    assert.equal(Number(metrics.deliveryFees.current), 0); assert.equal(Number(metrics.grossMerchandiseValue.current), 0);
    assert.equal(Number(metrics.platformCommissionAccrued.current), (await L.db.cashLedgerEntry.aggregate({ where: { kind: 'RIDER_COMMISSION_ACCRUAL' }, _sum: { amountPiasters: true } }))._sum.amountPiasters);
    assert.equal(await L.db.cashLedgerEntry.count({ where: { kind: 'RIDER_COMMISSION_ACCRUAL', orderId: id, amountPiasters: COMMISSION } }), 1);
    assert.equal(await L.db.referral.count(), 0);
    assert.equal(await L.db.dispatchJob.count({ where: { order: { ride: { isNot: null } } } }), 0);
  });

  it('leaves the customer room to send a parcel, however few open orders are allowed', async () => {
    const { customer } = await request();
    Object.assign(process.env, { PARCEL_REGIONS: L.region.id, LIVE_COD_MAX_OPEN_ORDERS: '1' });
    const send = async () => {
      const q = await L.ok(customer, '/parcels/quotes', 'POST', { regionId: L.region.id, vehicleType: 'MOTORCYCLE', size: 'SMALL', ...A, dropoffText: B.destinationText, dropoffLat: B.destinationLat, dropoffLng: B.destinationLng, locationConsent: true });
      return L.api(customer, '/parcels', 'POST', { quoteId: q.id, recipientName: 'Synthetic recipient', recipientPhone: '+201000000999', description: 'Synthetic documents', feePayer: 'SENDER', noProhibitedItems: true, policyVersion: parcelPolicy.version });
    };
    assert.equal((await send()).status, 201, 'a ride takes no place of an order');
    const second = await send();
    assert.deepEqual([second.status, second.body.message], [409, 'Finish your open orders first'], 'the parcel took the only place');
  });

  it('tells a Rider on a ride to finish it when they accept a shop order that was offered before', async () => {
    const rider = await riderAt(27.001, 31.001);
    const { shop, offer } = await withMockRoads(async () => {
      const o = await L.order(1); await L.advance(o);
      const job = await L.ok(L.admin, `/admin/dispatch/orders/${o.id}/match`, 'POST', { reason: 'Synthetic matching' });
      return { shop: o, offer: job.offers.find(v => v.riderId === rider.profileId && v.state === 'OFFERED') };
    });
    assert.ok(offer, 'the shop order is on the screen of the Rider');
    const { id } = await request(), [ride] = (await home(rider)).offers;
    await L.ok(rider, `/live/rides/offers/${ride.id}/accept`, 'POST', {});
    const late = await withMockRoads(() => L.api(rider, `/dispatch/offers/${offer.id}/accept`, 'POST', {}));
    assert.deepEqual([late.status, late.body.message], [409, 'Finish the ride you are on first']);
    // Staff get the same answer for this Rider, and the order still waits for another one.
    const job = await L.db.dispatchJob.findUniqueOrThrow({ where: { orderId: shop.id } });
    const byStaff = await withMockRoads(() => L.api(L.admin, `/admin/dispatch/jobs/${job.id}/manual-assign`, 'POST', { riderId: rider.profileId, reason: 'Synthetic manual offer', expectedVersion: job.version }));
    assert.deepEqual([byStaff.status, byStaff.body.message], [409, 'Finish the ride you are on first']);
    assert.equal(await L.db.dispatchAssignment.count({ where: { orderId: shop.id } }), 0);
    assert.equal((await row(id)).stage, 'ASSIGNED');
  });

  it('stops new steps when the region is closed mid-ride, but a cancellation always works', async () => {
    const rider = await riderAt(27.001, 31.001), { customer, id } = await request(), [offer] = (await home(rider)).offers;
    process.env.LIVE_RIDE_REGIONS = '';
    assert.equal((await home(rider)).offers.length, 0);
    assert.equal((await L.api(rider, `/live/rides/offers/${offer.id}/accept`, 'POST', {})).status, 503);
    assert.equal((await L.api(L.admin, `/admin/rides/${id}/offers`, 'POST', { riderId: rider.profileId, reason: 'Synthetic' })).status, 503);
    await tick();
    assert.equal(await L.db.rideOffer.count({ where: { rideId: id } }), 1, 'nobody new is asked');
    assert.equal((await view(customer, id)).stage, 'SEARCHING');
    assert.deepEqual(await L.ok(customer, `/live/rides/${id}/cancel`, 'POST', {}), { rideId: id, stage: 'CANCELLED' });
  });

  it('runs its own leader-locked round, and forgets fares nobody used a day after they expired', async () => {
    const rider = await riderAt(27.001, 31.001), customer = await L.user('CUSTOMER'), kept = await quote(customer), old = await quote(customer), usedOld = await quote(customer);
    const made = await L.ok(customer, '/live/rides', 'POST', { quoteId: usedOld.id });
    await L.db.rideOffer.updateMany({ where: { rideId: made.id }, data: { createdAt: new Date(Date.now() - 600_000), expiresAt: new Date(Date.now() - 1000) } });
    await backdate('RideQuote', 'ride_quote_immutable', () => L.db.$executeRaw`UPDATE "RideQuote" SET "createdAt" = now() - interval '3 days', "expiresAt" = now() - interval '2 days' WHERE id IN (${old.id}, ${usedOld.id})`);
    const service = L.app.get(RideService);
    assert.equal(await service.leaderTick(), true);
    // An offer that ran out before automatic offers stopped running out is closed, and the Rider is asked again.
    assert.deepEqual((await L.db.rideOffer.findMany({ where: { rideId: made.id } })).map(o => o.state).sort(), ['EXPIRED', 'OFFERED']);
    assert.equal((await row(made.id)).searchRound, 1);
    assert.equal(await L.db.rideQuote.count({ where: { id: old.id } }), 0, 'unused and long expired: forgotten');
    assert.equal(await L.db.rideQuote.count({ where: { id: { in: [kept.id, usedOld.id] } } }), 2, 'a fresh fare and the fare of a ride are kept');
    assert.equal((await home(rider)).offers.length, 1);
    // With nobody to ask at all, the round waits ten minutes before it calls staff.
    await L.ok(L.admin, `/admin/rides/${made.id}/cancel`, 'POST', { reason: 'Synthetic' });
    await L.db.rider.updateMany({ data: { online: false } });
    const lonely = await request();
    assert.equal(await service.leaderTick(), true);
    assert.equal((await row(lonely.id)).searchRound, 0);
    await L.db.ride.update({ where: { orderId: lonely.id }, data: { searchStartedAt: new Date(Date.now() - 11 * 60_000), version: { increment: 1 } } });
    assert.equal(await service.leaderTick(), true);
    assert.equal((await row(lonely.id)).searchRound, 3);
    assert.equal((await view(lonely.customer, lonely.id)).searchSlow, true);
  });
});
