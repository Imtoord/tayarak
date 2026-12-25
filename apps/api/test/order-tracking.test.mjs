// TRACK-01: the customer follows the Rider carrying their own order, and nothing more. Synthetic positions only.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { openRecoveryLab } from './recovery-fixture.mjs';

let L;
const track = (actor, o) => L.api(actor, `/orders/${o.id}/tracking`);
const read = async (actor, o) => { const r = await track(actor, o); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
const ageRider = (r, seconds) => L.db.rider.update({ where: { id: r.profileId }, data: { locationAt: new Date(Date.now() - seconds * 1000) } });

describe('Order tracking for the customer', { concurrency: false }, () => {
  before(async () => {
    for (const name of ['SANDBOX_SETTLEMENTS_ENABLED', 'SANDBOX_SETTLEMENTS_WRITES_ENABLED']) process.env[name] = 'true';
    L = await openRecoveryLab({ vendors: 4 });
  }, { timeout: 180_000 });
  after(() => L?.close());

  it('waits for a Rider and shows only the customer their own order', async () => {
    const o = await L.order(1), body = await read(o.customer, o);
    assert.deepEqual([body.state, body.rider, body.pickups, body.eta, body.etaState, body.mode], ['WAITING_FOR_RIDER', null, [], null, 'UNKNOWN', 'SANDBOX']);
    assert.deepEqual(body.destination, { lat: 27.008, lng: 31.008 }); assert.equal(body.pollAfterSeconds, 10);
    const stranger = await L.user('CUSTOMER'); assert.equal((await track(stranger, o)).status, 404);
    for (const actor of [L.admin, L.support, await L.rider()]) assert.equal((await track(actor, o)).status, 403);
    assert.equal((await L.api(o.customer, '/orders/not-an-order/tracking')).status, 404);
  });

  it('shows the Rider and the own stops, never another customer on the same route', async () => {
    const r = await L.rider(), first = await L.order(2), mine = await L.order(1, { from: 2 });
    for (const o of [first, mine]) { await L.advance(o); await L.assign(o, r); }
    await L.ok(r, '/rider/location', 'POST', { latitude: 27.0012345, longitude: 31.0016789 });
    const body = await read(mine.customer, mine);
    assert.equal(body.state, 'ON_THE_WAY'); assert.equal(body.vehicleType, 'MOTORCYCLE');
    assert.deepEqual([body.rider.lat, body.rider.lng], [27.0012, 31.0017], 'rounded to about 11 m');
    assert.ok(Date.parse(body.rider.obtainedAt) <= Date.now()); assert.equal(body.lastLocationAt, body.rider.obtainedAt);
    assert.deepEqual(body.pickups.map(p => p.title), ['Synthetic vendor 2 • Synthetic branch 2']);
    const plan = (await L.db.dispatchRoute.findUniqueOrThrow({ where: { riderId: r.profileId } })).plan;
    const before = plan.stops.slice(0, plan.stops.findIndex(s => s.orderId === mine.id && s.kind === 'DROPOFF')).filter(s => s.orderId !== mine.id).length;
    assert.ok(plan.stops.some(s => s.orderId === first.id), 'both orders share the route'); assert.equal(body.stopsBeforeYou, before);
    assert.equal(body.etaState, 'LIVE', 'a fresh position gives a live arrival'); assert.equal(body.eta.basis, 'LIVE_ROUTE');
    const json = JSON.stringify(body);
    for (const leak of [first.id, 'Synthetic vendor 0', 'Synthetic vendor 1', 'Synthetic destination', 'Synthetic address', r.profileId, r.id]) assert.ok(!json.includes(leak), `leaks ${leak}`);
    assert.ok(Date.parse(body.eta.arrivesAt) > Date.now());
    assert.equal((await track(first.customer, mine)).status, 404, 'the other customer on the route');
  });

  it('ETA-01: counts the remaining road legs from the Rider, caches them, and falls back to the plan', async () => {
    const { RoadRouting } = await import('../dist/logistics/routing.js'), routing = L.app.get(RoadRouting), real = routing.provider;
    let calls = 0, failing = false;
    routing.provider = { matrix: async (points, vehicle) => { calls++; if (failing) throw new Error('down'); return real.matrix(points, vehicle); } };
    try {
      const r = await L.rider(), o = await L.order(2, { from: 1 }); await L.advance(o); await L.assign(o, r);
      await L.ok(r, '/rider/location', 'POST', { latitude: 26.9, longitude: 30.9 });
      const plan = (await L.db.dispatchRoute.findUniqueOrThrow({ where: { riderId: r.profileId } })).plan;
      const legs = plan.stops.findIndex(s => s.orderId === o.id && s.kind === 'DROPOFF') + 1, before = Date.now(), first = calls;
      const body = await read(o.customer, o), at = Date.parse(body.eta.arrivesAt);
      assert.equal(body.etaState, 'LIVE');
      // The stand-in road provider answers 60 s for every leg between different points.
      assert.ok(at >= before + legs * 60_000 && at <= Date.now() + legs * 60_000, `${legs} legs of 60 s`);
      const again = await read(o.customer, o);
      assert.equal(again.eta.arrivesAt, body.eta.arrivesAt); assert.equal(calls, first + 1, 'one road request, and a second poll reuses its answer');
      await L.ok(r, '/rider/location', 'POST', { latitude: 27.2, longitude: 31.2 }); failing = true;
      const down = await read(o.customer, o);
      assert.equal(down.state, 'ON_THE_WAY'); assert.ok(['PLANNED', 'UNKNOWN'].includes(down.etaState), 'a routing failure falls back, never guesses');
      if (down.eta) assert.equal(down.eta.basis, 'ROUTE_PLAN');
      failing = false; await ageRider(r, 301); const callsBefore = calls;
      const stale = await read(o.customer, o);
      assert.notEqual(stale.etaState, 'LIVE'); assert.equal(calls, callsBefore, 'no road request without a fresh position');
    } finally { routing.provider = real; }
  });

  it('ETA-01: the customers of one route share one road request, and each reads the arrival at their own door', async () => {
    const { RoadRouting } = await import('../dist/logistics/routing.js'), routing = L.app.get(RoadRouting), real = routing.provider;
    let calls = 0;
    routing.provider = { matrix: async (points, vehicle) => { calls++; return real.matrix(points, vehicle); } };
    try {
      const r = await L.rider(), orders = [await L.order(1), await L.order(1, { from: 2 })];
      for (const o of orders) { await L.advance(o); await L.assign(o, r); }
      await L.ok(r, '/rider/location', 'POST', { latitude: 26.95, longitude: 30.95 });
      const plan = (await L.db.dispatchRoute.findUniqueOrThrow({ where: { riderId: r.profileId } })).plan, from = calls, seen = [];
      for (const o of orders) { const { eta } = await read(o.customer, o); seen.push({ legs: plan.stops.findIndex(s => s.orderId === o.id && s.kind === 'DROPOFF') + 1, at: Date.parse(eta.arrivesAt), basis: eta.basis }); }
      assert.equal(calls, from + 1, 'the second customer reads the same answer');
      assert.deepEqual(seen.map(s => s.basis), ['LIVE_ROUTE', 'LIVE_ROUTE']); assert.notEqual(seen[0].legs, seen[1].legs);
      assert.equal(seen[1].at - seen[0].at, (seen[1].legs - seen[0].legs) * 60_000, 'each their own stop');
    } finally { routing.provider = real; }
  });

  it('hides an old position and says when it was last seen', async () => {
    const r = await L.rider(), o = await L.order(1, { from: 3 }); await L.advance(o); await L.assign(o, r);
    await ageRider(r, 301);
    const body = await read(o.customer, o);
    assert.deepEqual([body.state, body.rider], ['LOCATION_STALE', null]); assert.ok(Date.parse(body.lastLocationAt) < Date.now() - 300000);
    await L.ok(r, '/rider/availability', 'POST', { online: false, locationConsent: false });
    const off = await read(o.customer, o);
    assert.deepEqual([off.state, off.rider, off.lastLocationAt], ['LOCATION_STALE', null, null], 'nothing is kept once the Rider stops sharing');
  });

  it('stops at a cancellation request and after delivery', async () => {
    const r = await L.rider(), o = await L.order(1); await L.advance(o); await L.assign(o, r); await L.fund(o, r);
    await L.collect(r, 1); assert.equal((await read(o.customer, o)).state, 'ON_THE_WAY');
    await L.deliver(o, r);
    const done = await read(o.customer, o);
    assert.deepEqual([done.state, done.rider, done.lastLocationAt, done.pickups, done.stopsBeforeYou], ['ENDED', null, null, [], null]);
    const r2 = await L.rider(), c = await L.order(1, { from: 1 }); await L.advance(c); await L.assign(c, r2);
    assert.equal((await read(c.customer, c)).state, 'ON_THE_WAY'); await L.cancel(c);
    const paused = await read(c.customer, c);
    assert.deepEqual([paused.state, paused.rider, paused.vehicleType], ['PAUSED', null, null]);
  });

  it('limits how often one customer can ask', async () => {
    const o = await L.order(1, { from: 1 }); let last;
    for (let i = 0; i < 31; i++) last = await track(o.customer, o);
    assert.equal(last.status, 429);
  });
});
