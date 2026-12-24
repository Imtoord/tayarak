import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { DispatchService, dispatchRetry } from '../dist/logistics/dispatch.js';
import { RoadRouting } from '../dist/logistics/routing.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// 1.0.0 QA B1 + B2, open offers (15 December 2026) and the expanding search (16 December 2026): a real order keeps
// searching until a Rider accepts (automatic offers never run out, staff are told after ten minutes), and staff can
// offer it to a chosen Rider or restart it, with the same reason, version and audit rules as sandbox orders. Nobody is
// ever assigned without the Rider's own acceptance. The growing circle itself: search-radius.test.mjs.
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
  async function placed(accept = true, to = 27.009) {
    const customer = await L.user('CUSTOMER');
    let c = await L.ok(customer, '/cart', 'POST', { regionId: L.region.id });
    c = await L.ok(customer, `/cart/items/${L.products[0].id}`, 'PUT', { qty: 1, expectedVersion: c.version });
    const quote = await L.ok(customer, '/quotes', 'POST', { cartVersion: c.version, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic real destination', destinationLat: to, destinationLng: 31.009, locationConsent: true });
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
    await dispatch.advance(queued.id); await dispatch.advance(queued.id, true);
    let now = await job(queued.id);
    assert.equal(now.offers.length, 0, 'nothing offered before the shop accepts'); assert.notEqual(now.state, 'ADMIN', 'and no staff alert either');
    assert.ok(!(await L.ok(r, '/rider/self')).offers.some(v => v.job.orderId === o.id));
    await L.db.dispatchJob.update({ where: { id: queued.id }, data: { createdAt: new Date(Date.now() - dispatchRetry.windowMs - 1000) } });
    assert.ok(!((await L.ok(L.admin, '/admin/inbox')).items.find(row => row.key === 'needsDispatch')?.count), 'a shop that has not answered is not a dispatch problem');
    const [v] = await L.db.vendorOrder.findMany({ where: { orderId: o.id } });
    await L.ok(L.merchantOf(v.branchId), `/vendor-orders/${v.id}/status`, 'PATCH', { status: 'PREPARING', expectedVersion: v.version, reason: 'Synthetic: taken' });
    const accepted = (await job(queued.id)).searchFrom;
    assert.ok(accepted && Date.now() - accepted.valueOf() < 10_000, 'the search starts in the shop\'s own transaction, not at the next worker round');
    assert.ok(!((await L.ok(L.admin, '/admin/inbox')).items.find(row => row.key === 'needsDispatch')?.count), 'right after the shop accepts, nobody is "late" yet');
    await dispatch.advance(queued.id);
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
    await dispatch.advance(first.id);
    let now = await job(first.id);
    assert.equal(now.state, 'GROUP'); assert.equal(open(now).length, 2);
    const bell = await L.ok(L.admin, '/admin/inbox');
    assert.ok((bell.items.find(row => row.key === 'needsDispatch')?.count ?? 0) >= 1, 'staff may step in');
    assert.ok((await L.ok(L.admin, `/admin/regions/${L.region.id}/overview`)).needsDispatch >= 1);
    // A Rider who comes online later gets it too.
    const c = await L.rider(); riders.push(c);
    await dispatch.advance(first.id);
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

  it('never lets an automatic offer run out: past the window and past the old hour the order stays offered and searching', async () => {
    const [r] = await onlyRiders(1), o = await placed();
    const first = await L.ok(L.admin, `/admin/dispatch/orders/${o.id}/match`, 'POST', { reason: 'Synthetic matching' });
    assert.equal(first.state, 'GROUP'); assert.equal(open(first)[0]?.riderId, r.profileId);
    assert.ok(new Date(open(first)[0].expiresAt) - Date.now() > 365 * 86_400_000, 'until somebody answers, not an hour');
    // Two hours later (the old offers ended after one): nothing expired, nobody else asked, staff only told.
    const two = new Date(Date.now() - 2 * 3_600_000);
    await L.db.dispatchJob.update({ where: { id: first.id }, data: { createdAt: two, searchFrom: two } });
    await dispatch.advance(first.id); await dispatch.advance(first.id, true); assert.equal(await dispatch.leaderTick(), true);
    await L.ok(L.admin, `/admin/dispatch/tick/${L.region.id}`, 'POST', {}); // a staff tick does not hand it to staff either
    const now = await job(first.id);
    assert.equal(now.state, 'GROUP'); assert.deepEqual(open(now).map(v => v.id), [open(first)[0].id]);
    assert.equal(await L.db.dispatchEvent.count({ where: { jobId: first.id, action: { in: ['OFFERS_EXPIRED', 'ADMIN_ASSISTANCE_REQUIRED'] } } }), 0);
    assert.ok((await L.ok(r, '/rider/self')).offers.some(v => v.job.orderId === o.id), 'still on the Rider\'s screen');
    assert.ok(((await L.ok(L.admin, '/admin/inbox')).items.find(row => row.key === 'needsDispatch')?.count ?? 0) >= 1, 'staff see it in the bell');
    // An offer made before this change (an hour, already over) is closed and the Rider is asked again, for good.
    await L.db.dispatchOffer.updateMany({ where: { jobId: first.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await dispatch.advance(first.id);
    const again = open(await job(first.id));
    assert.equal(again[0]?.riderId, r.profileId); assert.ok(new Date(again[0].expiresAt) - Date.now() > 365 * 86_400_000);
    await L.ok(r, `/dispatch/offers/${again[0].id}/accept`, 'POST', {});
    assert.equal((await job(first.id)).state, 'ASSIGNED');
  });

  it('lets staff take an order over with their own offer, and restart the search afterwards (B1)', async () => {
    const [r] = await onlyRiders(1), o = await placed();
    const first = await L.ok(L.admin, `/admin/dispatch/orders/${o.id}/match`, 'POST', { reason: 'Synthetic matching' });
    assert.equal(open(first)[0]?.riderId, r.profileId);
    // Staff's own offer to the Rider replaces the automatic one and keeps the region's short time (offerTtlSeconds).
    const manual = await L.ok(L.admin, `/admin/dispatch/jobs/${first.id}/manual-assign`, 'POST', { riderId: r.profileId, reason: 'Synthetic manual offer', expectedVersion: first.version });
    let now = await job(first.id);
    assert.equal(now.state, 'ADMIN'); assert.equal(open(now)[0].id, manual.offerId); assert.ok(new Date(open(now)[0].expiresAt) - Date.now() <= 300_000);
    const refused = await L.api(L.admin, `/admin/dispatch/orders/${o.id}/match`, 'POST', { reason: 'Again' });
    assert.equal(refused.status, 409); assert.match(refused.body.message, /still waiting/);
    // It runs out: the job stays with staff, and the search does not add anyone by itself.
    await expire(first.id, 1000); await L.ok(L.admin, `/admin/dispatch/tick/${L.region.id}`, 'POST', {}); await dispatch.advance(first.id);
    now = await job(first.id);
    assert.equal(now.state, 'ADMIN'); assert.equal(open(now).length, 0);
    assert.equal(await L.db.dispatchEvent.count({ where: { jobId: first.id, action: 'ADMIN_OFFER_EXPIRED' } }), 1);
    // Support has no dispatch powers.
    assert.equal((await L.api(L.support, `/admin/dispatch/orders/${o.id}/match`, 'POST', { reason: 'Synthetic' })).status, 403);
    assert.equal((await L.api(L.admin, `/admin/dispatch/orders/${o.id}/match`, 'POST', {})).status, 400, 'a reason is required');
    const restarted = await L.ok(L.admin, `/admin/dispatch/orders/${o.id}/match`, 'POST', { reason: 'Rider is back, search again' });
    assert.equal(restarted.state, 'GROUP'); assert.equal(open(restarted)[0]?.riderId, r.profileId, 'a fresh cycle asks the same Rider again');
    assert.ok(new Date(restarted.searchFrom) > new Date(first.createdAt), 'the circle starts small again');
    const event = await L.db.dispatchEvent.findFirstOrThrow({ where: { jobId: first.id, action: 'DISPATCH_RESTARTED' } });
    assert.equal(event.actorId, L.admin.id); assert.equal(event.detail.reason, 'Rider is back, search again');
    await L.ok(r, `/dispatch/offers/${open(restarted)[0].id}/accept`, 'POST', {});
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
    assert.notEqual(now.state, 'ADMIN', 'nobody free: keep searching'); assert.equal(open(now).length, 0);
    await dispatch.advance(first.id); assert.equal(await dispatch.leaderTick(), true);
    assert.equal(open(await job(first.id)).length, 0, 'a Rider who said no is not asked again');
    // Staff press «ابدأ البحث» on the job that is still searching: a fresh cycle asks both again.
    const again = await L.ok(L.admin, `/admin/dispatch/orders/${o.id}/match`, 'POST', { reason: 'Synthetic: ask again' });
    assert.deepEqual(open(again).map(v => v.riderId).sort(), [a.profileId, b.profileId].sort(), 'staff restart asks the Riders who said no');
  });

  /** The promised delivery time is `ms` from now (before now: the order is late). A trigger keeps this column, so the test lifts it. */
  const promised = (o, ms) => L.db.$transaction(async tx => {
    await tx.$executeRaw`ALTER TABLE "Order" DISABLE TRIGGER USER`;
    await tx.$executeRaw`UPDATE "Order" SET "deliveryBy"=${new Date(Date.now() + ms)} WHERE id=${o.id}`;
    await tx.$executeRaw`ALTER TABLE "Order" ENABLE TRIGGER USER`;
  });
  const search = o => L.ok(L.admin, `/admin/dispatch/orders/${o.id}/match`, 'POST', { reason: 'Synthetic matching' });
  const offerTo = async (o, r) => open(await L.db.dispatchJob.findUniqueOrThrow({ where: { orderId: o.id }, include: { offers: true } })).find(f => f.riderId === r.profileId);

  it('a late order can still be taken, offered by staff and found by a Rider who comes online; the promise stays as it was', async () => {
    const [r] = await onlyRiders(1), o = await placed();
    await search(o); await promised(o, -60_000);
    const { deliveryBy } = await L.db.order.findUniqueOrThrow({ where: { id: o.id } });
    const taken = await L.api(r, `/dispatch/offers/${(await offerTo(o, r)).id}/accept`, 'POST', {});
    assert.equal(taken.status, 201, JSON.stringify(taken.body));
    assert.equal((await L.db.order.findUniqueOrThrow({ where: { id: o.id } })).deliveryBy.toISOString(), deliveryBy.toISOString(), 'late stays late in the figures');

    const [a] = await onlyRiders(1), other = await placed(), first = await search(other);
    await promised(other, -60_000);
    const fresh = await L.rider(); riders.push(fresh);
    await dispatch.advance(first.id);
    assert.ok(await offerTo(other, fresh), 'the search still finds Riders');
    const manual = await L.api(L.admin, `/admin/dispatch/jobs/${first.id}/manual-assign`, 'POST', { riderId: a.profileId, reason: 'Synthetic: late, send it now', expectedVersion: (await job(first.id)).version });
    assert.equal(manual.status, 201, JSON.stringify(manual.body));
    // Minutes before the promise ends, too: the road takes four of them (the shop, then the customer).
    const [b] = await onlyRiders(1), close = await placed(); await promised(close, 60_000); await search(close);
    assert.ok(await offerTo(close, b));
  });

  it('a Rider carrying a late order still gets the next one, but never one that makes an order on time late', async () => {
    const routing = L.app.get(RoadRouting), usual = routing.provider;
    // Ten minutes to the first customer, one minute between any other two places.
    const far = 27.012, leg = (a, b) => a.lat === b.lat && a.lng === b.lng ? 0 : a.lat === far || b.lat === far ? 600 : 60;
    routing.provider = { matrix: async (points, vehicle) => { const seconds = points.map(a => points.map(b => leg(a, b))); return { seconds, meters: seconds.map(r => r.map(n => n * 8)), provider: 'test-roads', profile: `osrm-${vehicle.toLowerCase()}`, isMock: false, obtainedAt: Date.now() }; } };
    try {
      const [r] = await onlyRiders(1), a = await placed(true, far);
      await search(a); await L.ok(r, `/dispatch/offers/${(await offerTo(a, r)).id}/accept`, 'POST', {});
      // Alone it arrives after 11 minutes; with a second delivery on the way after 12.
      await promised(a, 690_000);
      const b = await placed(); await search(b);
      assert.equal(await offerTo(b, r), undefined, 'on time alone, late with the second order');
      await promised(a, 900_000); await search(b);
      assert.ok(await offerTo(b, r), 'time for both');
      await L.ok(r, `/dispatch/offers/${(await offerTo(b, r)).id}/reject`, 'POST', { reason: 'Synthetic' });
      await promised(a, -60_000);
      const c = await placed(); await search(c);
      assert.ok(await offerTo(c, r), 'one late order does not stop the Rider\'s work');
    } finally { routing.provider = usual; }
  });

  it('a second tap after a lost answer tells the Rider the order is theirs, and only them', async () => {
    const [a, b] = await onlyRiders(2), o = await placed(), first = await search(o);
    const mine = await offerTo(o, a), theirs = await offerTo(o, b);
    const accept = (r, offer) => L.api(r, `/dispatch/offers/${offer.id}/accept`, 'POST', {});
    const won = await accept(a, mine); assert.equal(won.status, 201);
    const again = await accept(a, mine);
    assert.deepEqual([again.status, again.body], [201, won.body], 'the same answer as the first tap');
    assert.deepEqual([(await accept(b, theirs)).status, (await accept(b, theirs)).body.message], [409, 'Another Rider already took this order']);
    assert.equal(await L.db.dispatchEvent.count({ where: { jobId: first.id, action: 'RIDER_ACCEPTED_ASSIGNMENT' } }), 1, 'nothing is written twice');
    assert.equal(await L.db.dispatchAssignment.count({ where: { orderId: o.id, active: true } }), 1);
    // Three taps at once, each with its own key.
    const [c] = await onlyRiders(1), next = await placed(); await search(next);
    const offer = await offerTo(next, c), taps = await Promise.all([1, 2, 3].map(() => accept(c, offer)));
    assert.deepEqual(taps.map(t => t.status), [201, 201, 201], JSON.stringify(taps.map(t => t.body)));
    // Over: neither theirs any more nor anybody else's.
    await L.ok(L.admin, `/live/orders/${next.id}/cancel`, 'POST', { reason: 'Synthetic' });
    const late = await accept(c, offer);
    assert.equal(late.status, 409); assert.notEqual(late.body.message, 'Another Rider already took this order');
  });

  it('puts the shop back on the Rider\'s route when staff undo its payment', async () => {
    const [r] = await onlyRiders(1), o = await placed(); await search(o);
    await L.ok(r, `/dispatch/offers/${(await offerTo(o, r)).id}/accept`, 'POST', {});
    const [v] = await L.db.vendorOrder.findMany({ where: { orderId: o.id } });
    const route = async () => (await L.ok(r, '/rider/route')).route, before = await route();
    const paid = await L.ok(r, `/live/rider/vendor-orders/${v.id}/payment`, 'POST', { amountPiasters: v.itemTotalPiasters }), without = await route();
    assert.deepEqual(without.stops.map(s => s.kind), ['DROPOFF']);
    const finance = await L.user('FINANCE'); await L.db.regionMembership.create({ data: { userId: finance.id, regionId: L.region.id } });
    const request = await L.ok(finance, `/live/ledger/${paid.entryId}/reversal-requests`, 'POST', { reason: 'Synthetic: the Rider never paid' });
    await L.ok(L.admin, `/live/reversal-requests/${request.requestId}/decision`, 'POST', { approve: true });
    const after_ = await route();
    assert.deepEqual(after_.stops, before.stops, 'the shop first, then the customer, as before'); assert.ok(after_.version > without.version);
    assert.equal((await L.ok(o.customer, `/orders/${o.id}/tracking`)).pickups.length, 1, 'the customer sees the shop again');
    // The plan is whole again: it is timed afresh, and the Rider can take a second order with it.
    await L.db.$executeRaw`UPDATE "DispatchRoute" SET "updatedAt" = now() - interval '1 hour' WHERE "riderId" = ${r.profileId}`;
    await L.ok(L.admin, `/admin/dispatch/tick/${L.region.id}`, 'POST', {});
    const { plan } = await L.db.dispatchRoute.findUniqueOrThrow({ where: { riderId: r.profileId } });
    assert.deepEqual(Object.keys(plan.arrivals).sort(), [o.id, v.id].sort());
    const second = await placed(); await search(second);
    await L.ok(r, `/dispatch/offers/${(await offerTo(second, r)).id}/accept`, 'POST', {});
    await L.ok(r, `/live/rider/vendor-orders/${v.id}/payment`, 'POST', { amountPiasters: v.itemTotalPiasters });
    assert.ok(!(await route()).stops.some(s => s.key === v.id));
  });

  it('goes on looking for a Rider for the orders a shop already has when staff correct its pin', async () => {
    const [r] = await onlyRiders(1), o = await placed(), [branch] = L.branches, was = await L.db.vendorBranch.findUniqueOrThrow({ where: { id: branch.id }, select: { latitude: true, longitude: true } });
    const pin = { latitude: Number(was.latitude) + 0.0004, longitude: Number(was.longitude) + 0.0004 };
    try {
      await L.ok(L.admin, `/branches/${branch.id}`, 'PATCH', { ...pin, reason: 'Synthetic: the pin was across the street' });
      await search(o); const offer = await offerTo(o, r); assert.ok(offer, 'offered at the place it was priced with');
      await L.ok(r, `/dispatch/offers/${offer.id}/accept`, 'POST', {});
      const shop = async id => (await L.db.dispatchRoute.findUniqueOrThrow({ where: { riderId: r.profileId } })).plan.stops.find(s => s.kind === 'PICKUP' && s.orderId === id);
      assert.deepEqual((({ lat, lng }) => [lat, lng])(await shop(o.id)), [Number(was.latitude), Number(was.longitude)]);
      // The next order is priced with the new pin, and the same Rider can take it too.
      const second = await placed(); await search(second);
      await L.ok(r, `/dispatch/offers/${(await offerTo(second, r)).id}/accept`, 'POST', {});
      assert.deepEqual((({ lat, lng }) => [lat, lng])(await shop(second.id)), [pin.latitude, pin.longitude]);
    } finally { await L.db.vendorBranch.update({ where: { id: branch.id }, data: was }); }
  });

  it('finishes the round when one order fails: the next order is offered and the worker still reports itself', async () => {
    const [r] = await onlyRiders(1), broken = await placed(), next = await placed();
    const jobs = await L.db.dispatchJob.findMany({ where: { orderId: { in: [broken.id, next.id] } } }), of = o => jobs.find(j => j.orderId === o.id).id;
    // The broken one is the first of the round.
    await L.db.$executeRaw`UPDATE "DispatchJob" SET "updatedAt" = now() - interval '1 hour' WHERE id = ${of(broken)}`;
    await L.db.serviceHeartbeat.deleteMany({ where: { name: 'dispatch-worker' } });
    const { advance } = dispatch, tried = [];
    dispatch.advance = async (id, ...rest) => { tried.push(id); if (id === of(broken)) throw new Error('Synthetic failure'); return advance.call(dispatch, id, ...rest); };
    try { assert.equal(await dispatch.leaderTick(), true); } finally { delete dispatch.advance; }
    assert.ok(tried.indexOf(of(broken)) >= 0 && tried.indexOf(of(broken)) < tried.indexOf(of(next)), 'the failing order came first');
    assert.deepEqual([open(await job(of(broken))).length, open(await job(of(next))).map(f => f.riderId)], [0, [r.profileId]]);
    assert.equal(await L.db.serviceHeartbeat.count({ where: { name: 'dispatch-worker' } }), 1);
    await dispatch.leaderTick(); assert.deepEqual(open(await job(of(broken))).map(f => f.riderId), [r.profileId], 'tried again in the next round');
  });
});
