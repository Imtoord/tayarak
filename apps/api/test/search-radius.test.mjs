import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { DispatchService, takenByAnother, topUpMs } from '../dist/logistics/dispatch.js';
import { RoadRouting } from '../dist/logistics/routing.js';
import { growthMs, metersBetween, searchRadius, unsafeSearch } from '../dist/logistics/search-radius.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// Expanding search (owner, 16 December 2026): a real shop order goes to the nearest Riders first, the circle around
// the shop grows every second, automatic offers never run out, and the first acceptance wins. Synthetic people only.
const rules = { LIVE_COD_MAX_ORDER_PIASTERS: '1000000', LIVE_COD_MAX_OPEN_ORDERS: '5', LIVE_COD_SHOP_ACCEPT_MINUTES: '10', LIVE_COD_WEEK_START: '6' };
const names = ['LIVE_COD_REGIONS', 'LOGISTICS_DISPATCH_ENABLED', ...Object.keys(rules)];
// The stand-in road is the straight line, so a nearer Rider is really nearer.
const metres = (a, b) => Math.round(metersBetween(a, b));
// The fixture's first shop is at 27.001, 31.001. Distances from it, north along the same meridian.
const SHOP = { lat: 27.001, lng: 31.001 };
const at = km => ({ latitude: 27.001 + km / 111.195, longitude: 31.001 });
let L, dispatch; const saved = {}, riders = [];

describe('Expanding search: nearest first, a circle that grows each second, offers that wait', { concurrency: false }, () => {
  before(async () => {
    for (const n of names) saved[n] = process.env[n];
    L = await openRecoveryLab({ vendors: 1 });
    L.app.get(RoadRouting).provider = { matrix: async (points, vehicle) => ({ meters: points.map(a => points.map(b => metres(a, b))), seconds: points.map(a => points.map(b => Math.ceil(metres(a, b) / 8))), provider: 'test-roads', profile: `osrm-${vehicle.toLowerCase()}`, isMock: false, obtainedAt: Date.now() }) };
    Object.assign(process.env, { LOGISTICS_DISPATCH_ENABLED: 'true', LIVE_COD_REGIONS: L.region.id }, rules);
    dispatch = L.app.get(DispatchService);
  }, { timeout: 180_000 });
  after(async () => { await L?.close(); for (const n of names) if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; });

  /** A real one-shop order that its shop accepted. Its job exists from checkout and waits for the first look. */
  async function placed() {
    const customer = await L.user('CUSTOMER');
    let c = await L.ok(customer, '/cart', 'POST', { regionId: L.region.id });
    c = await L.ok(customer, `/cart/items/${L.products[0].id}`, 'PUT', { qty: 1, expectedVersion: c.version });
    const quote = await L.ok(customer, '/quotes', 'POST', { cartVersion: c.version, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic real destination', destinationLat: 27.009, destinationLng: 31.009, locationConsent: true });
    const o = await L.ok(customer, '/live/orders', 'POST', { cartVersion: c.version, quoteId: quote.id });
    for (const v of await L.db.vendorOrder.findMany({ where: { orderId: o.id } })) {
      let version = v.version;
      for (const status of ['ACCEPTED', 'PREPARING', 'READY']) version = (await L.ok(L.merchantOf(v.branchId), `/vendor-orders/${v.id}/status`, 'PATCH', { status, expectedVersion: version, reason: 'Synthetic preparation' })).version;
    }
    const job = await L.db.dispatchJob.findUniqueOrThrow({ where: { orderId: o.id } });
    return { ...o, customer, jobId: job.id };
  }
  /** Only these Riders are online, each at its distance (km) from the shop. */
  async function ridersAt(...kms) {
    for (const r of riders.splice(0)) await L.ok(r, '/rider/availability', 'POST', { online: false, locationConsent: false });
    for (const km of kms) { const r = await L.rider(); await L.ok(r, '/rider/location', 'POST', at(km)); riders.push(r); }
    return [...riders];
  }
  const job = id => L.db.dispatchJob.findUniqueOrThrow({ where: { id }, include: { offers: true } });
  const holders = async id => (await job(id)).offers.filter(o => o.state === 'OFFERED' && new Date(o.expiresAt) > new Date()).map(o => o.riderId).sort();
  const sees = async (r, orderId) => (await L.ok(r, '/rider/self')).offers.some(v => v.job.orderId === orderId);
  /** Time passes for the search: the cycle started `ms` ago (createdAt and searchFrom are plain columns). */
  const searchedFor = (id, ms) => { const from = new Date(Date.now() - ms); return L.db.dispatchJob.update({ where: { id }, data: { createdAt: from, searchFrom: from } }); };
  const offered = (orderId, userId) => L.db.chatNotice.count({ where: { kind: 'DISPATCH_OFFERED', orderId, recipientId: userId } });

  it('computes the circle from the time since the search started, and refuses unsafe settings', () => {
    const p = { searchStartMeters: 1000, searchStepMeters: 1000, searchStepSeconds: 1, searchMaxMeters: 15000 };
    assert.deepEqual([0, 999, 1000, 1999, 7500, 14_000, 3_600_000].map(ms => searchRadius(p, ms)), [1000, 1000, 2000, 2000, 8000, 15000, 15000]);
    assert.equal(searchRadius({ ...p, searchStepSeconds: 5 }, 9_999), 2000);
    assert.equal(growthMs(p), 14_000); assert.equal(unsafeSearch(p), false);
    for (const bad of [{ searchStartMeters: 99 }, { searchMaxMeters: 900 }, { searchMaxMeters: 50_001 }, { searchStepMeters: 0 }, { searchStepSeconds: 601 }, { searchStepMeters: 1, searchStepSeconds: 600 }]) assert.equal(unsafeSearch({ ...p, ...bad }), true, JSON.stringify(bad));
    assert.ok(Math.abs(metersBetween(SHOP, { lat: at(2).latitude, lng: SHOP.lng }) - 2000) < 1);
  });

  it('keeps the four search settings per region and vehicle, checked like the other limits', async () => {
    const path = `/admin/regions/${L.region.id}/vehicles/MOTORCYCLE/policy`;
    const current = await L.db.vehiclePolicy.findUniqueOrThrow({ where: { regionId_vehicleType: { regionId: L.region.id, vehicleType: 'MOTORCYCLE' } } });
    assert.deepEqual([current.searchStartMeters, current.searchStepMeters, current.searchStepSeconds, current.searchMaxMeters], [1000, 1000, 1, 15000], 'the defaults');
    const { id: _id, regionId: _r, vehicleType: _v, version, updatedAt: _u, ...body } = current;
    assert.equal((await L.api(L.admin, path, 'PUT', { ...body, expectedVersion: version, searchMaxMeters: 500, reason: 'Synthetic' })).status, 409, 'the largest circle is never smaller than the first');
    assert.equal((await L.api(L.admin, path, 'PUT', { ...body, expectedVersion: version, searchStepSeconds: 1.5, reason: 'Synthetic' })).status, 400);
    assert.equal((await L.api(L.support, path, 'PUT', { ...body, expectedVersion: version, reason: 'Synthetic' })).status, 403);
    const saved = await L.ok(L.admin, path, 'PUT', { ...body, expectedVersion: version, searchStartMeters: 2000, searchStepMeters: 500, searchStepSeconds: 2, searchMaxMeters: 10000, reason: 'Synthetic wider start' });
    assert.deepEqual([saved.searchStartMeters, saved.searchStepMeters, saved.searchStepSeconds, saved.searchMaxMeters, saved.version], [2000, 500, 2, 10000, version + 1]);
    // Left out, they keep their saved values (an older portal page).
    const { searchStartMeters: _a, searchStepMeters: _b, searchStepSeconds: _c, searchMaxMeters: _d, ...older } = body;
    const kept = await L.ok(L.admin, path, 'PUT', { ...older, expectedVersion: version + 1, reason: 'Synthetic older form' });
    assert.equal(kept.searchStartMeters, 2000);
    // The new first circle reaches a Rider 1.5 km away at once.
    const [r] = await ridersAt(1.5), o = await placed();
    await dispatch.advance(o.jobId);
    assert.deepEqual(await holders(o.jobId), [r.profileId]);
    await L.ok(L.admin, path, 'PUT', { ...body, expectedVersion: version + 2, reason: 'Synthetic defaults again' });
  });

  it('offers a shop order to the nearest Rider first, and to farther ones only as the circle grows', async () => {
    const [near, mid, far, outside] = await ridersAt(0.2, 2.5, 11, 22), o = await placed();
    await dispatch.advance(o.jobId);
    assert.deepEqual(await holders(o.jobId), [near.profileId], 'one kilometre at first: only the nearest');
    assert.ok(await sees(near, o.id)); assert.equal(await sees(mid, o.id), false); assert.equal(await sees(far, o.id), false);
    // One second later the circle is 2 km: still nobody new; the next look of the one-second loop changes nothing.
    await searchedFor(o.jobId, 1500); await dispatch.advance(o.jobId, true);
    assert.deepEqual(await holders(o.jobId), [near.profileId]);
    // Three seconds: 4 km, the second Rider is added; the first is not offered or notified again.
    await searchedFor(o.jobId, 3500); await dispatch.advance(o.jobId, true);
    assert.deepEqual(await holders(o.jobId), [near.profileId, mid.profileId].sort());
    await dispatch.advance(o.jobId, true);
    await searchedFor(o.jobId, 11_500); await dispatch.advance(o.jobId, true);
    assert.equal((await holders(o.jobId)).includes(far.profileId), true, '12 km after ten seconds');
    // The largest circle is 15 km: a Rider 22 km away never gets it, however long it waits.
    await searchedFor(o.jobId, 3_600_000); await dispatch.advance(o.jobId); await dispatch.advance(o.jobId, true);
    assert.equal(await sees(outside, o.id), false);
    const created = await L.db.dispatchEvent.findMany({ where: { jobId: o.jobId, action: 'OFFERS_CREATED' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    assert.deepEqual(created.map(e => [e.detail.radiusMeters, e.detail.riderIds]), [[1000, [near.profileId]], [4000, [mid.profileId]], [12000, [far.profileId]]]);
    assert.equal(await offered(o.id, near.id), 1, 'never notified twice');
    // The first acceptance wins; the order leaves the other screens at once.
    const offer = (await job(o.jobId)).offers.find(f => f.riderId === mid.profileId);
    await L.ok(mid, `/dispatch/offers/${offer.id}/accept`, 'POST', {});
    for (const r of [near, far]) assert.equal(await sees(r, o.id), false);
    assert.deepEqual((await job(o.jobId)).offers.map(f => f.state).sort(), ['ACCEPTED', 'REVOKED', 'REVOKED']);
  });

  it('never offers to an offline Rider or one whose position is stale, and adds a Rider who comes online later', async () => {
    const [offline, stale] = await ridersAt(0.3, 0.3), o = await placed();
    await L.ok(offline, '/rider/availability', 'POST', { online: false, locationConsent: true });
    await L.db.rider.update({ where: { id: stale.profileId }, data: { locationAt: new Date(Date.now() - 3_600_000) } });
    await dispatch.advance(o.jobId); await dispatch.advance(o.jobId, true);
    assert.deepEqual(await holders(o.jobId), []); assert.equal((await job(o.jobId)).state, 'SINGLE', 'still searching, not handed to staff');
    // The worker round (every 5 s) finds them once they are back.
    await L.ok(offline, '/rider/availability', 'POST', { online: true, locationConsent: true }); await L.ok(offline, '/rider/location', 'POST', at(0.3));
    assert.equal(await dispatch.leaderTick(), true);
    assert.deepEqual(await holders(o.jobId), [offline.profileId]);
    assert.equal(await sees(stale, o.id), false);
    // Going offline takes it off their screen; coming back brings it again, with a new notice.
    await L.ok(offline, '/rider/availability', 'POST', { online: false, locationConsent: true });
    assert.deepEqual(await holders(o.jobId), []);
    await L.ok(offline, '/rider/availability', 'POST', { online: true, locationConsent: true }); await L.ok(offline, '/rider/location', 'POST', at(0.3));
    await dispatch.advance(o.jobId);
    assert.ok(await sees(offline, o.id)); assert.equal(await offered(o.id, offline.id), 2);
  });

  it('keeps the search going after a restart: a new service instance continues from the stored times', async () => {
    const [near, mid] = await ridersAt(0.2, 3), o = await placed();
    await dispatch.advance(o.jobId);
    assert.deepEqual(await holders(o.jobId), [near.profileId]);
    // A restarted API has no memory of the last look; the circle comes from the database alone.
    const fresh = new DispatchService(dispatch.db, dispatch.routing, dispatch.mutations);
    await searchedFor(o.jobId, 2500);
    assert.equal(await fresh.ringTick(), true);
    assert.deepEqual(await holders(o.jobId), [near.profileId, mid.profileId].sort());
    assert.equal(await offered(o.id, near.id), 1);
    // The one-second loop leaves alone a job whose circle stopped growing: the worker round handles that one.
    const late = await L.rider(); riders.push(late); await L.ok(late, '/rider/location', 'POST', at(0.1));
    await searchedFor(o.jobId, 3_600_000);
    assert.equal(await fresh.ringTick(), true);
    assert.equal(await sees(late, o.id), false);
    await L.db.dispatchJob.update({ where: { id: o.jobId }, data: { updatedAt: new Date(Date.now() - topUpMs - 1000) } });
    await fresh.leaderTick();
    assert.ok(await sees(late, o.id));
  });

  it('dispatches two orders at once, and two Riders accepting together get exactly one 201 and one 409', async () => {
    const [a, b] = await ridersAt(0.2, 0.4), first = await placed(), second = await placed();
    await Promise.all([dispatch.advance(first.jobId), dispatch.advance(second.jobId)]);
    for (const o of [first, second]) assert.deepEqual(await holders(o.jobId), [a.profileId, b.profileId].sort());
    const offerOf = async (o, r) => (await job(o.jobId)).offers.find(f => f.riderId === r.profileId).id;
    const results = await Promise.all([L.api(a, `/dispatch/offers/${await offerOf(first, a)}/accept`, 'POST', {}), L.api(b, `/dispatch/offers/${await offerOf(first, b)}/accept`, 'POST', {})]);
    assert.deepEqual(results.map(r => r.status).sort(), [201, 409], JSON.stringify(results.map(r => r.body)));
    assert.equal(results.find(r => r.status === 409).body.message, takenByAnother);
    assert.equal(await L.db.dispatchAssignment.count({ where: { orderId: first.id, active: true } }), 1);
    // The other order is untouched: both still have it, and the one who lost the race takes it.
    const loser = results[0].status === 409 ? a : b;
    assert.ok(await sees(loser, second.id));
    await L.ok(loser, `/dispatch/offers/${await offerOf(second, loser)}/accept`, 'POST', {});
    assert.equal((await job(second.jobId)).state, 'ASSIGNED');
  });

  it('asks the free Rider behind twenty nearer ones who cannot take the order, and times at most twenty on the road', async () => {
    // Twenty Riders at the shop's door without any cash left for goods; a free one a little farther.
    const all = await ridersAt(...Array(20).fill(0.1), 0.5), full = all.slice(0, 20), free = all[20], routing = L.app.get(RoadRouting), usual = routing.provider;
    await L.db.rider.updateMany({ where: { id: { in: full.map(r => r.profileId) } }, data: { cashLimitPiasters: 0 } });
    const o = await placed(); await dispatch.advance(o.jobId);
    assert.deepEqual(await holders(o.jobId), [free.profileId]);
    // The road provider is paid per question: the look stops after twenty, whatever the answers are.
    await L.db.rider.updateMany({ where: { id: { in: full.map(r => r.profileId) } }, data: { cashLimitPiasters: 10000000 } });
    const extra = await L.rider(); riders.push(extra); await L.ok(extra, '/rider/location', 'POST', at(0.4));
    const next = await placed(); let asked = 0;
    routing.provider = { matrix: async () => { asked++; throw new Error('synthetic outage'); } };
    try { await dispatch.advance(next.jobId); } finally { routing.provider = usual; }
    assert.equal(asked, 20); assert.deepEqual(await holders(next.jobId), []);
    await dispatch.advance(next.jobId);
    assert.deepEqual(await holders(next.jobId), full.map(r => r.profileId).sort(), 'the nearest twenty first');
    await dispatch.advance(next.jobId);
    assert.equal((await holders(next.jobId)).length, 22, 'the others in the next look');
  });
});
