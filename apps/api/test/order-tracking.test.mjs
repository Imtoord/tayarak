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
    assert.deepEqual(body.destination, { lat: 27.008, lng: 31.008 }); assert.equal(body.pollAfterSeconds, 15);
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
    assert.equal(body.etaState, 'PLANNED', 'the synthetic plan has an arrival estimate');
    const json = JSON.stringify(body);
    for (const leak of [first.id, 'Synthetic vendor 0', 'Synthetic vendor 1', 'Synthetic destination', 'Synthetic address', r.profileId, r.id]) assert.ok(!json.includes(leak), `leaks ${leak}`);
    if (body.eta) { assert.equal(body.etaState, 'PLANNED'); assert.equal(body.eta.basis, 'ROUTE_PLAN'); assert.ok(Date.parse(body.eta.arrivesAt) > Date.now()); } else assert.equal(body.etaState, 'UNKNOWN');
    assert.equal((await track(first.customer, mine)).status, 404, 'the other customer on the route');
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
