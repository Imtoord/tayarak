import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { DirectionsRouting } from '../dist/logistics/directions.js';
import { RoadRouting } from '../dist/logistics/routing.js';
import { loadConfig } from '../dist/config.js';
import { liveRideRegions, rideProblems } from '../dist/rides/ride-config.js';
import { rideFare } from '../dist/rides/ride-quotes.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// Personal ride (مشوار شخصي), part 1: the setting, the ride tariff and the fare quote. Synthetic data only.
const rules = { LIVE_COD_MAX_ORDER_PIASTERS: '1000000', LIVE_COD_MAX_OPEN_ORDERS: '5', LIVE_COD_SHOP_ACCEPT_MINUTES: '10', LIVE_COD_WEEK_START: '6' };
const names = ['LIVE_COD_REGIONS', 'LIVE_RIDE_REGIONS', ...Object.keys(rules)];
const A = { pickupText: 'Synthetic pickup', pickupLat: 27.002, pickupLng: 31.002 }, B = { destinationText: 'Synthetic destination', destinationLat: 27.02, destinationLng: 31.02 };
const tariff = { basePiasters: 1500, perStartedKmPiasters: 400, minPiasters: 2500, commissionBps: 1500, reason: 'Synthetic ride fare' };
let L, saved = {}, meters = 4200;

describe('Personal ride: setting, tariff and fare quote', { concurrency: false }, () => {
  before(async () => {
    for (const n of names) saved[n] = process.env[n];
    L = await openRecoveryLab({ vendors: 1 });
    // Real roads are not available in tests: a provider that is not marked mock stands in for them, as OSRM would.
    L.app.get(RoadRouting).provider = { matrix: async (points, vehicle) => ({ meters: points.map((a, i) => points.map((b, j) => i === j || (a.lat === b.lat && a.lng === b.lng) ? 0 : meters)), seconds: points.map((a, i) => points.map((b, j) => i === j || (a.lat === b.lat && a.lng === b.lng) ? 0 : 600)), provider: 'test-roads', profile: `osrm-${vehicle.toLowerCase()}`, isMock: false, obtainedAt: Date.now() }) };
    Object.assign(process.env, { LIVE_COD_REGIONS: '', LIVE_RIDE_REGIONS: '' });
  }, { timeout: 180_000 });
  after(async () => { await L?.close(); for (const n of names) if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; });

  const open = () => Object.assign(process.env, { LIVE_COD_REGIONS: L.region.id, LIVE_RIDE_REGIONS: L.region.id }, rules);
  const ask = (customer, extra = {}, key) => L.api(customer, '/live/rides/quotes', 'POST', { regionId: L.region.id, vehicleType: 'MOTORCYCLE', ...A, ...B, locationConsent: true, ...extra }, key);

  it('reads the setting strictly and refuses a ride region that is not a real-order region at start-up', () => {
    const id = 'c'.repeat(25), other = 'd'.repeat(25);
    assert.deepEqual(liveRideRegions({}), []);
    assert.deepEqual(liveRideRegions({ LIVE_RIDE_REGIONS: ` ${id} , ${id}` }), [id]);
    assert.throws(() => liveRideRegions({ LIVE_RIDE_REGIONS: 'all' }));
    assert.deepEqual(rideProblems({}), []);
    assert.deepEqual(rideProblems({ LIVE_RIDE_REGIONS: id, LIVE_COD_REGIONS: id }), []);
    assert.match(rideProblems({ LIVE_RIDE_REGIONS: id, LIVE_COD_REGIONS: other })[0], /must also be in LIVE_COD_REGIONS/);
    assert.match(rideProblems({ LIVE_RIDE_REGIONS: 'x' })[0], /LIVE_RIDE_REGIONS/);
    const base = { NODE_ENV: 'test', DATABASE_URL: 'postgresql://u:p@127.0.0.1:5432/tayarak_test' };
    assert.ok(loadConfig(base));
    assert.throws(() => loadConfig({ ...base, LIVE_RIDE_REGIONS: id }), /LIVE_COD_REGIONS/);
    assert.ok(loadConfig({ ...base, ...rules, LIVE_RIDE_REGIONS: id, LIVE_COD_REGIONS: id }));
  });

  it('prices a trip like a one-pickup delivery: started kilometres, a minimum, commission rounded down', () => {
    const t = { basePiasters: 1500, perStartedKmPiasters: 400, minPiasters: 2500, commissionBps: 1500 };
    assert.deepEqual(rideFare(t, 4200), { fare: 3500, commission: 525 });
    assert.deepEqual(rideFare(t, 1), { fare: 2500, commission: 375 }, 'the minimum');
    assert.deepEqual(rideFare(t, 5000), { fare: 3500, commission: 525 }, 'a whole kilometre is not a started one more');
    assert.deepEqual(rideFare({ ...t, commissionBps: 3333 }, 5001), { fare: 3900, commission: 1299 }, 'commission rounds down');
  });

  it('is closed by default: no quote, a closed status, and nothing stored', async () => {
    const customer = await L.user('CUSTOMER');
    assert.equal((await ask(customer)).status, 503);
    assert.deepEqual(await L.ok(customer, `/live/rides/regions/${L.region.id}/status`), { regionId: L.region.id, personalRide: false, paused: false, vehicles: [], onlineVehicles: [] });
    process.env.LIVE_RIDE_REGIONS = L.region.id; // a ride region whose real-order rules are missing stays closed
    assert.equal((await ask(customer)).status, 503);
    process.env.LIVE_RIDE_REGIONS = '';
    assert.equal(await L.db.rideQuote.count(), 0);
  });

  it('stays closed for a vehicle until staff set its ride tariff; only region staff may set or read it', async () => {
    open();
    const customer = await L.user('CUSTOMER'), rider = await L.rider(), outsider = await L.user('ADMIN', 'other region admin');
    assert.equal((await ask(customer)).status, 503, 'no fare without a tariff');
    assert.equal((await L.ok(customer, `/live/rides/regions/${L.region.id}/status`)).personalRide, false);
    const path = `/admin/regions/${L.region.id}/vehicles/MOTORCYCLE/ride-tariffs`;
    for (const actor of [customer, rider, L.merchants[0], L.support]) assert.equal((await L.api(actor, path, 'POST', tariff)).status, 403);
    assert.equal((await L.api(outsider, path, 'POST', tariff)).status, 404, 'staff of another region');
    assert.equal((await L.api(null, path, 'POST', tariff)).status, 401);
    assert.equal((await L.api(L.admin, path, 'POST', { ...tariff, commissionBps: 10001 })).status, 409);
    assert.equal((await L.api(L.admin, path, 'POST', { ...tariff, basePiasters: -1 })).status, 400);
    assert.equal((await L.api(L.admin, path, 'POST', { ...tariff, basePiasters: 0, perStartedKmPiasters: 0, minPiasters: 0 })).status, 409, 'a zero fare');
    assert.equal((await L.api(L.admin, path, 'POST', { ...tariff, extraPickupPiasters: 1 })).status, 400, 'unknown field');
    assert.equal((await L.api(L.admin, `/admin/regions/${L.region.id}/vehicles/BOAT/ride-tariffs`, 'POST', tariff)).status, 409);
    const key = randomUUID(), first = await L.ok(L.admin, path, 'POST', tariff, key);
    assert.equal(first.version, 1);
    assert.deepEqual(await L.ok(L.admin, path, 'POST', tariff, key), first, 'a double tap replays');
    const second = await L.ok(L.admin, path, 'POST', { ...tariff, basePiasters: 2000 });
    assert.equal(second.version, 2);
    await assert.rejects(L.db.rideTariff.update({ where: { id: first.id }, data: { basePiasters: 1 } }), /immutable/);
    await L.ok(L.admin, path, 'POST', tariff); // version 3: back to the fixture numbers
    const view = await L.ok(L.admin, `/admin/regions/${L.region.id}/ride-tariffs`);
    assert.equal(view.open, true);
    assert.equal(view.tariffs.length, 3);
    assert.deepEqual(view.current.map(t => [t.vehicleType, t.version]), [['MOTORCYCLE', 3]]);
    assert.deepEqual(view.examples.map(e => e.fare), [2500, 3500, 6300]);
    assert.equal((await L.api(customer, `/admin/regions/${L.region.id}/ride-tariffs`)).status, 403);
    assert.equal((await L.api(outsider, `/admin/regions/${L.region.id}/ride-tariffs`)).status, 404);
    assert.equal(await L.db.auditLog.count({ where: { action: 'RIDE_TARIFF_VERSION_CREATED' } }), 3);
    assert.deepEqual(await L.ok(customer, `/live/rides/regions/${L.region.id}/status`), { regionId: L.region.id, personalRide: true, paused: false, vehicles: ['MOTORCYCLE'], onlineVehicles: ['MOTORCYCLE'] });
    // The delivery tariff is a different table and did not move.
    assert.equal(await L.db.pricingRule.count({ where: { regionId: L.region.id, vehicleType: 'MOTORCYCLE' } }), 1);
  });

  it('quotes a fare from the road distance, replays a double tap, and never shows the commission', async () => {
    open();
    const customer = await L.user('CUSTOMER'), key = randomUUID();
    const r = await ask(customer, {}, key);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const q = r.body;
    assert.equal(q.farePiasters, 3500); assert.equal(q.routeMeters, 4200); assert.equal(q.routeSeconds, 600); assert.equal(q.currency, 'EGP'); assert.equal(q.paymentMethod, 'CASH');
    assert.deepEqual(q.pickup, { text: A.pickupText, lat: A.pickupLat, lng: A.pickupLng });
    assert.ok(!JSON.stringify(q).toLowerCase().includes('commission'));
    assert.ok(new Date(q.expiresAt) > new Date() && new Date(q.expiresAt) <= new Date(Date.now() + 300_000));
    assert.deepEqual((await ask(customer, {}, key)).body, q, 'same key, same quote');
    assert.equal((await ask(customer, { vehicleType: 'CAR' }, key)).status, 409, 'same key, other input');
    const row = await L.db.rideQuote.findUniqueOrThrow({ where: { id: q.id } });
    assert.equal(row.commissionPiasters, 525); assert.equal(row.commissionBps, 1500); assert.equal(row.tariffVersion, 3); assert.equal(row.isMock, false); assert.equal(row.customerId, customer.id);
    await assert.rejects(L.db.rideQuote.update({ where: { id: q.id }, data: { farePiasters: 1 } }), /immutable/);
    assert.equal(await L.db.auditLog.count({ where: { action: 'RIDE_QUOTE_CREATED', entityId: q.id } }), 1);
    assert.equal(await L.db.deliveryQuote.count({ where: { customerId: customer.id } }), 0, 'no delivery quote is made');
    assert.equal(await L.db.order.count({ where: { customerId: customer.id } }), 0, 'a quote is not a ride');
  });

  it('refuses wrong roles, bad input, missing consent, another vehicle, the same point and a fare above the cash limit', async () => {
    open();
    const customer = await L.user('CUSTOMER'), rider = await L.rider();
    for (const actor of [rider, L.admin, L.merchants[0]]) assert.equal((await ask(actor)).status, 403);
    assert.equal((await ask(null)).status, 401);
    assert.equal((await ask(customer, { locationConsent: false })).status, 409);
    assert.equal((await ask(customer, { pickupLat: 91 })).status, 400);
    assert.equal((await ask(customer, { destinationLng: '31' })).status, 400);
    assert.equal((await ask(customer, { pickupText: ' ' })).status, 400);
    assert.equal((await ask(customer, { cartVersion: 1 })).status, 400, 'unknown field');
    assert.equal((await ask(customer, { vehicleType: 'CAR' })).status, 503, 'no ride tariff for cars');
    assert.equal((await ask(customer, { regionId: 'c'.repeat(25) })).status, 503, 'another region is closed');
    assert.equal((await ask(customer, { destinationLat: A.pickupLat, destinationLng: A.pickupLng })).status, 409, 'same place');
    meters = 5_000_000;
    try { assert.equal((await ask(customer)).status, 409, 'above LIVE_COD_MAX_ORDER_PIASTERS'); } finally { meters = 4200; }
    assert.equal(await L.db.rideQuote.count({ where: { customerId: customer.id } }), 0);
    const good = L.app.get(RoadRouting).provider;
    L.app.get(RoadRouting).provider = { matrix: async () => { throw new Error('down'); } };
    try { assert.equal((await ask(customer)).status, 503, 'no road answer, no guessed fare'); } finally { L.app.get(RoadRouting).provider = good; }
  });

  it('keeps both points inside the region boundary, and stops while the region is paused or inactive', async () => {
    open();
    const customer = await L.user('CUSTOMER');
    const ring = [[30.99, 26.99], [31.01, 26.99], [31.01, 27.01], [30.99, 27.01], [30.99, 26.99]];
    await L.db.region.update({ where: { id: L.region.id }, data: { boundary: { type: 'Polygon', coordinates: [ring] }, boundaryMinLng: 30.99, boundaryMaxLng: 31.01, boundaryMinLat: 26.99, boundaryMaxLat: 27.01 } });
    try {
      assert.equal((await ask(customer)).status, 409, 'destination outside');
      assert.equal((await ask(customer, { pickupLat: 27.5, destinationLat: 27.005, destinationLng: 31.005 })).status, 409, 'pickup outside');
      assert.equal((await ask(customer, { destinationLat: 27.005, destinationLng: 31.005 })).status, 201);
    } finally { await L.db.region.update({ where: { id: L.region.id }, data: { boundary: null, boundaryMinLng: null, boundaryMaxLng: null, boundaryMinLat: null, boundaryMaxLat: null } }).catch(() => L.db.$executeRaw`UPDATE "Region" SET boundary=NULL,"boundaryMinLng"=NULL,"boundaryMaxLng"=NULL,"boundaryMinLat"=NULL,"boundaryMaxLat"=NULL WHERE id=${L.region.id}`); }
    await L.db.region.update({ where: { id: L.region.id }, data: { livePausedAt: new Date(), livePausedReason: 'Synthetic incident' } });
    try {
      assert.equal((await ask(customer)).status, 503);
      assert.equal((await L.ok(customer, `/live/rides/regions/${L.region.id}/status`)).paused, true);
    } finally { await L.db.region.update({ where: { id: L.region.id }, data: { livePausedAt: null, livePausedReason: null } }); }
    await L.db.region.update({ where: { id: L.region.id }, data: { isActive: false } });
    try { assert.equal((await ask(customer)).status, 404); } finally { await L.db.region.update({ where: { id: L.region.id }, data: { isActive: true } }); }
    assert.equal((await ask(customer)).status, 201);
  });

  it('plans a trip in one read: every vehicle with its fare and time, the road as a line, and nothing stored', async () => {
    open();
    const customer = await L.user('CUSTOMER'), rider = await L.rider();
    const trip = { regionId: L.region.id, pickupLat: A.pickupLat, pickupLng: A.pickupLng, destinationLat: B.destinationLat, destinationLng: B.destinationLng };
    const plan = (actor, extra = {}) => L.api(actor, '/live/rides/plan', 'POST', { ...trip, ...extra });
    const roads = L.app.get(RoadRouting), lines = L.app.get(DirectionsRouting), good = roads.provider, noLine = lines.provider;
    const line = [[31.002, 27.002], [31.0020000001, 27.0020000001], [31.0123456789, 27.0123456789], [31.02, 27.02]];
    const drawing = lines.provider = { directions: async (points, vehicle) => ({ coordinates: line, snappedWaypoints: points.map(p => [p.lng, p.lat]), meters: 4200, seconds: 600, provider: 'test-roads', profile: `osrm-${vehicle.toLowerCase()}`, obtainedAt: Date.now(), isMock: false }) };
    try {
      const only = await plan(customer);
      assert.equal(only.status, 200, JSON.stringify(only.body));
      assert.deepEqual(only.body, { regionId: L.region.id, currency: 'EGP', line: [[31.002, 27.002], [31.01235, 27.01235], [31.02, 27.02]],
        vehicles: [{ vehicleType: 'MOTORCYCLE', farePiasters: 3500, minFarePiasters: 2800, maxFarePiasters: 5250, routeMeters: 4200, routeSeconds: 600 }] });
      // Another vehicle with limits and a fare of its own joins the same answer, in the apps' order.
      const policy = await L.db.vehiclePolicy.findUniqueOrThrow({ where: { regionId_vehicleType: { regionId: L.region.id, vehicleType: 'MOTORCYCLE' } } });
      if (!await L.db.vehiclePolicy.findUnique({ where: { regionId_vehicleType: { regionId: L.region.id, vehicleType: 'CAR' } } })) { const { id, createdAt, updatedAt, ...same } = policy; await L.db.vehiclePolicy.create({ data: { ...same, vehicleType: 'CAR' } }); }
      await L.ok(L.admin, `/admin/regions/${L.region.id}/vehicles/CAR/ride-tariffs`, 'POST', { ...tariff, basePiasters: 4000, minPiasters: 5000 });
      assert.deepEqual((await plan(customer)).body.vehicles.map(v => [v.vehicleType, v.farePiasters]), [['MOTORCYCLE', 3500], ['CAR', 6000]]);
      // One vehicle the road service has no answer for does not hide the other, and no line is no reason to refuse.
      roads.provider = { matrix: (points, vehicle) => vehicle === 'MOTORCYCLE' ? Promise.reject(new Error('down')) : good.matrix(points, vehicle) };
      lines.provider = { directions: async () => { throw new Error('down'); } };
      const some = (await plan(customer)).body;
      assert.deepEqual(some.vehicles.map(v => v.vehicleType), ['CAR']); assert.equal(some.line, null);
      roads.provider = { matrix: async () => { throw new Error('down'); } };
      assert.equal((await plan(customer)).status, 503, 'no road answer, no guessed fare');
      roads.provider = good;
      meters = 5_000_000;
      try { assert.match((await plan(customer)).body.message, /cash limit/); } finally { meters = 4200; }
      assert.match((await plan(customer, { destinationLat: A.pickupLat, destinationLng: A.pickupLng })).body.message, /same place/);
      for (const actor of [rider, L.admin, L.merchants[0]]) assert.equal((await plan(actor)).status, 403);
      assert.equal((await plan(null)).status, 401);
      assert.equal((await plan(customer, { pickupLat: 91 })).status, 400);
      assert.equal((await plan(customer, { pickupText: 'a name' })).status, 400, 'no words: nobody reads them here');
      assert.equal((await plan(customer, { regionId: 'c'.repeat(25) })).status, 503, 'another region is closed');
      // The fare that counts is the quote's, and it is the same one.
      assert.equal((await ask(customer)).body.farePiasters, 3500);
      assert.equal(await L.db.rideQuote.count({ where: { customerId: customer.id } }), 1, 'only the quote is stored');
      assert.equal(await L.db.auditLog.count({ where: { actorId: customer.id } }), 1);
      // Ten reads a minute; where a line costs money only six of them carry one, and the fares still come.
      lines.provider = drawing;
      const busy = await L.user('CUSTOMER'), answers = [];
      for (let i = 0; i < 11; i++) answers.push(await plan(busy));
      assert.deepEqual(answers.map(answer => answer.status), [...Array(10).fill(200), 429]);
      assert.deepEqual(answers.slice(0, 10).map(answer => !!answer.body.line), Array.from({ length: 10 }, (_, i) => i < 6));
      assert.ok(answers.slice(0, 10).every(answer => answer.body.vehicles.length === 2));
    } finally { roads.provider = good; lines.provider = noLine; }
  });

  it('limits how often one customer may ask for a fare', async () => {
    open();
    const customer = await L.user('CUSTOMER');
    const answers = [];
    for (let i = 0; i < 12; i++) answers.push((await ask(customer)).status);
    assert.deepEqual(answers.slice(0, 10), Array(10).fill(201));
    assert.deepEqual(answers.slice(10), [429, 429]);
  });
});
