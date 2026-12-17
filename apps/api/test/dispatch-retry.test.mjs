import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { DispatchService, dispatchRetry } from '../dist/logistics/dispatch.js';
import { RoadRouting } from '../dist/logistics/routing.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// 1.0.0 QA B1 + B2: a real order's search retries before it asks staff, and staff can restart it or offer it to a
// chosen Rider, with the same reason, version and audit rules as sandbox orders. Nobody is ever assigned without the
// Rider's own acceptance.
const rules = { LIVE_COD_MAX_ORDER_PIASTERS: '1000000', LIVE_COD_MAX_OPEN_ORDERS: '5', LIVE_COD_SHOP_ACCEPT_MINUTES: '10', LIVE_COD_WEEK_START: '6' };
const names = ['LIVE_COD_REGIONS', 'LOGISTICS_DISPATCH_ENABLED', ...Object.keys(rules)];
let L, dispatch; const saved = {}, riders = [];

describe('Real-order dispatch: retries, staff restart and manual offers', { concurrency: false }, () => {
  before(async () => {
    for (const n of names) saved[n] = process.env[n];
    L = await openRecoveryLab({ vendors: 1 });
    L.app.get(RoadRouting).provider = { matrix: async (points, vehicle) => { const seconds = points.map(a => points.map(b => a.lat === b.lat && a.lng === b.lng ? 0 : 120)); return { seconds, meters: seconds.map(r => r.map(n => n * 8)), provider: 'test-roads', profile: `osrm-${vehicle.toLowerCase()}`, isMock: false, obtainedAt: Date.now() }; } };
    Object.assign(process.env, { LOGISTICS_DISPATCH_ENABLED: 'true', LIVE_COD_REGIONS: L.region.id }, rules);
    dispatch = L.app.get(DispatchService);
  }, { timeout: 180_000 });
  after(async () => { await L?.close(); for (const n of names) if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; });

  /** A real one-shop order, ready for pickup ([accept] false: the shop has not answered yet). */
  async function placed(accept = true) {
    const customer = await L.user('CUSTOMER');
    let c = await L.ok(customer, '/cart', 'POST', { regionId: L.region.id });
    c = await L.ok(customer, `/cart/items/${L.products[0].id}`, 'PUT', { qty: 1, expectedVersion: c.version });
    const quote = await L.ok(customer, '/quotes', 'POST', { cartVersion: c.version, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic real destination', destinationLat: 27.009, destinationLng: 31.009, locationConsent: true });
    const o = await L.ok(customer, '/live/orders', 'POST', { cartVersion: c.version, quoteId: quote.id });
    if (accept) for (const v of await L.db.vendorOrder.findMany({ where: { orderId: o.id } })) {
      let version = v.version;
      for (const status of ['ACCEPTED', 'PREPARING', 'READY']) version = (await L.ok(L.merchantOf(v.branchId), `/vendor-orders/${v.id}/status`, 'PATCH', { status, expectedVersion: version, reason: 'Synthetic preparation' })).version;
    }
    return { ...o, customer };
  }
  /** Only the Riders of the current test are online. */
  async function onlyRiders(n) {
    for (const r of riders.splice(0)) await L.ok(r, '/rider/availability', 'POST', { online: false, locationConsent: false });
    for (let i = 0; i < n; i++) riders.push(await L.rider());
    return [...riders];
  }
  const job = id => L.db.dispatchJob.findUniqueOrThrow({ where: { id }, include: { offers: true } });
  const expire = (jobId, msAgo) => L.db.dispatchOffer.updateMany({ where: { jobId }, data: { expiresAt: new Date(Date.now() - msAgo) } });
  const open = j => j.offers.filter(o => o.state === 'OFFERED' && new Date(o.expiresAt) > new Date());
  /** Past the retry window, which starts when the shop accepted. */
  const aged = async id => { const at = new Date(Date.now() - dispatchRetry.windowMs - 1000); await L.db.dispatchJob.update({ where: { id }, data: { createdAt: at } }); await L.db.dispatchJob.updateMany({ where: { id, searchFrom: { not: null } }, data: { searchFrom: at } }); };

  it('waits for the shop: no Rider sees a real order before the shop accepts it, and the window starts then', async () => {
    const [r] = await onlyRiders(1), o = await placed(false);
    const queued = await L.db.dispatchJob.findUniqueOrThrow({ where: { orderId: o.id } });
    await dispatch.advance(queued.id, true); await dispatch.advance(queued.id, false);
    let now = await job(queued.id);
    assert.equal(now.offers.length, 0, 'nothing offered before the shop accepts'); assert.notEqual(now.state, 'ADMIN', 'and no staff alert either');
    assert.ok(!(await L.ok(r, '/rider/self')).offers.some(v => v.job.orderId === o.id));
    await L.db.dispatchJob.update({ where: { id: queued.id }, data: { createdAt: new Date(Date.now() - dispatchRetry.windowMs - 1000) } });
    assert.ok(!((await L.ok(L.admin, '/admin/inbox')).items.find(row => row.key === 'needsDispatch')?.count), 'a shop that has not answered is not a dispatch problem');
    const [v] = await L.db.vendorOrder.findMany({ where: { orderId: o.id } });
    await L.ok(L.merchantOf(v.branchId), `/vendor-orders/${v.id}/status`, 'PATCH', { status: 'PREPARING', expectedVersion: v.version, reason: 'Synthetic: taken' });
    await dispatch.advance(queued.id, true);
    now = await job(queued.id);
    assert.equal(open(now)[0]?.riderId, r.profileId, 'offered as soon as the shop took it');
    assert.ok((await job(queued.id)).searchFrom, 'the search starts from the shop\'s acceptance');
  });

  it('keeps an order on every free Rider\'s screen until one accepts, adds Riders who come online, and tells the late one', async () => {
    const [a, b] = await onlyRiders(2), o = await placed();
    const first = await L.ok(L.admin, `/admin/dispatch/orders/${o.id}/match`, 'POST', { reason: 'Synthetic matching' });
    assert.equal(first.state, 'GROUP'); assert.deepEqual(open(first).map(f => f.riderId).sort(), [a.profileId, b.profileId].sort());
    // Past the retry window with nobody accepting: the offers stay, and staff see the order in their bell.
    await aged(first.id);
    await dispatch.advance(first.id, true);
    let now = await job(first.id);
    assert.equal(now.state, 'GROUP'); assert.equal(open(now).length, 2);
    const bell = await L.ok(L.admin, '/admin/inbox');
    assert.ok((bell.items.find(row => row.key === 'needsDispatch')?.count ?? 0) >= 1, 'staff may step in');
    assert.ok((await L.ok(L.admin, `/admin/regions/${L.region.id}/overview`)).needsDispatch >= 1);
    // A Rider who comes online later gets it too.
    const c = await L.rider(); riders.push(c);
    await dispatch.advance(first.id, true);
    now = await job(first.id);
    assert.ok(open(now).some(f => f.riderId === c.profileId), 'added on the next look');
    const offerOf = r => open(now).find(f => f.riderId === r.profileId).id;
    await L.ok(b, `/dispatch/offers/${offerOf(b)}/reject`, 'POST', { reason: 'Synthetic: busy' });
    assert.ok((await L.ok(a, '/rider/self')).offers.some(v => v.job.orderId === o.id), 'a "no" takes it off one screen only');
    const late = offerOf(c);
    await L.ok(a, `/dispatch/offers/${offerOf(a)}/accept`, 'POST', {});
    const refused = await L.api(c, `/dispatch/offers/${late}/accept`, 'POST', {});
    assert.equal(refused.status, 409); assert.equal(refused.body.message, 'Another Rider already took this order');
    assert.ok(!(await L.ok(c, '/rider/self')).offers.some(v => v.job.orderId === o.id));
    assert.equal(await L.db.dispatchAssignment.count({ where: { orderId: o.id, active: true } }), 1);
  });

  it('retries a lone Rider once after a cool-down, then keeps waiting, and asks staff only after the retry window', async () => {
    const [r] = await onlyRiders(1), o = await placed();
    const first = await L.ok(L.admin, `/admin/dispatch/orders/${o.id}/match`, 'POST', { reason: 'Synthetic matching' });
    assert.equal(first.state, 'GROUP'); assert.equal(open(first).length, 1); assert.equal(first.offers[0].riderId, r.profileId);
    // Expired a moment ago: the Rider cools down, nobody else is free, the worker keeps the job searching.
    await expire(first.id, 1000); await dispatch.advance(first.id, true);
    let now = await job(first.id);
    assert.notEqual(now.state, 'ADMIN', 'B2: one expired offer no longer goes straight to staff'); assert.equal(open(now).length, 0);
    // After the cool-down the same Rider is asked once more (round 2, a group round of one).
    await expire(first.id, dispatchRetry.cooldownMs + 1000); await dispatch.advance(first.id, true);
    now = await job(first.id);
    assert.equal(now.state, 'GROUP'); assert.equal(open(now)[0]?.riderId, r.profileId);
    assert.ok((await L.ok(r, '/rider/self')).offers.some(v => v.job.orderId === o.id), 'the Rider sees the new offer');
    // Two automatic offers per Rider per cycle: no third one, still searching inside the window.
    await expire(first.id, dispatchRetry.cooldownMs + 1000); await dispatch.advance(first.id, true);
    now = await job(first.id);
    assert.equal(now.state, 'GROUP'); assert.equal(open(now).length, 0);
    assert.equal(await L.db.dispatchEvent.count({ where: { jobId: first.id, action: 'OFFERS_CREATED' } }), 2);
    // The window ends: staff are asked.
    await aged(first.id);
    await dispatch.advance(first.id, true);
    assert.equal((await job(first.id)).state, 'ADMIN');
    assert.equal(await L.db.dispatchAssignment.count({ where: { orderId: o.id } }), 0, 'never assigned without acceptance');
  });

  it('lets staff restart the search of a real order waiting for them, and refuses while an offer is open (B1)', async () => {
    const [r] = await onlyRiders(1), o = await placed();
    const first = await L.ok(L.admin, `/admin/dispatch/orders/${o.id}/match`, 'POST', { reason: 'Synthetic matching' });
    await expire(first.id, 1000);
    await L.ok(L.admin, `/admin/dispatch/tick/${L.region.id}`, 'POST', {}); // a staff tick does not wait: straight to ADMIN
    assert.equal((await job(first.id)).state, 'ADMIN');
    // Support has no dispatch powers.
    assert.equal((await L.api(L.support, `/admin/dispatch/orders/${o.id}/match`, 'POST', { reason: 'Synthetic' })).status, 403);
    assert.equal((await L.api(L.admin, `/admin/dispatch/orders/${o.id}/match`, 'POST', {})).status, 400, 'a reason is required');
    const restarted = await L.ok(L.admin, `/admin/dispatch/orders/${o.id}/match`, 'POST', { reason: 'Rider is back, search again' });
    assert.equal(restarted.state, 'GROUP'); assert.equal(open(restarted)[0]?.riderId, r.profileId, 'a fresh cycle may ask the same Rider again');
    const event = await L.db.dispatchEvent.findFirstOrThrow({ where: { jobId: first.id, action: 'DISPATCH_RESTARTED' } });
    assert.equal(event.actorId, L.admin.id); assert.equal(event.detail.reason, 'Rider is back, search again');
    // ADMIN with a still-open manual offer: no restart over it.
    await expire(first.id, 1000); await L.ok(L.admin, `/admin/dispatch/tick/${L.region.id}`, 'POST', {});
    const waiting = await job(first.id); assert.equal(waiting.state, 'ADMIN');
    await L.ok(L.admin, `/admin/dispatch/jobs/${first.id}/manual-assign`, 'POST', { riderId: r.profileId, reason: 'Synthetic manual offer', expectedVersion: waiting.version });
    const refused = await L.api(L.admin, `/admin/dispatch/orders/${o.id}/match`, 'POST', { reason: 'Again' });
    assert.equal(refused.status, 409); assert.match(refused.body.message, /still waiting/);
    // The Rider accepts the manual offer: assigned, and only then.
    const offer = open(await job(first.id))[0];
    await L.ok(r, `/dispatch/offers/${offer.id}/accept`, 'POST', {});
    assert.equal((await job(first.id)).state, 'ASSIGNED');
    assert.equal(await L.db.dispatchAssignment.count({ where: { orderId: o.id, active: true } }), 1);
  });

  it('after a "no" moves on to the next Rider, and never asks the one who said no again in that cycle', async () => {
    const [a, b] = await onlyRiders(2), o = await placed();
    const first = await L.ok(L.admin, `/admin/dispatch/orders/${o.id}/match`, 'POST', { reason: 'Synthetic matching' });
    const [offer] = open(first), asked = offer.riderId === a.profileId ? a : b, other = asked === a ? b : a;
    await L.ok(asked, `/dispatch/offers/${offer.id}/reject`, 'POST', { reason: 'Busy' });
    let now = await job(first.id);
    assert.equal(now.state, 'GROUP'); assert.deepEqual(open(now).map(v => v.riderId), [other.profileId]);
    await L.ok(other, `/dispatch/offers/${open(now)[0].id}/reject`, 'POST', { reason: 'Busy too' });
    now = await job(first.id);
    assert.notEqual(now.state, 'ADMIN', 'nobody free: keep searching for the window'); assert.equal(open(now).length, 0);
    await expire(first.id, dispatchRetry.cooldownMs + 1000); await dispatch.advance(first.id, true);
    assert.equal(open(await job(first.id)).length, 0, 'a Rider who said no is not asked again');
  });
});
