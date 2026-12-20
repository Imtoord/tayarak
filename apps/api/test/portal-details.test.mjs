import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { RoadRouting } from '../dist/logistics/routing.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// Design v5 (19 December 2026): what the new portal pages need from lists they already read.
const names = ['LIVE_COD_REGIONS', 'LOGISTICS_DISPATCH_ENABLED'];
const rules = { LIVE_COD_MAX_ORDER_PIASTERS: '1000000', LIVE_COD_MAX_OPEN_ORDERS: '5', LIVE_COD_SHOP_ACCEPT_MINUTES: '10', LIVE_COD_WEEK_START: '6' };
let L, saved = {};
describe('Portal list details', { concurrency: false }, () => {
  before(async () => { for (const n of [...names, ...Object.keys(rules)]) saved[n] = process.env[n]; L = await openRecoveryLab({ vendors: 3 }); }, { timeout: 180_000 });
  after(async () => { await L?.close(); for (const n of [...names, ...Object.keys(rules)]) if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; });

  it('gives the shop its answer deadline for a real order only, and only while the owner set one', async () => {
    const [a] = L.branches, shop = L.merchantOf(a.id);
    const mine = async id => (await L.ok(shop, '/vendor-orders?limit=50')).items.find(row => row.orderCode === id.slice(-6).toUpperCase());
    Object.assign(process.env, rules);
    const practice = await L.order(1, { from: 0 });
    assert.equal((await mine(practice.id)).answerBy, null, 'a practice order has no deadline');
    // A real cash-on-delivery order, placed the way test/branch-hours.test.mjs places one.
    Object.assign(process.env, { LOGISTICS_DISPATCH_ENABLED: 'true', LIVE_COD_REGIONS: L.region.id });
    const roads = L.app.get(RoadRouting).provider;
    L.app.get(RoadRouting).provider = { matrix: async (points, vehicle) => { const seconds = points.map(x => points.map(y => x.lat === y.lat && x.lng === y.lng ? 0 : 120)); return { seconds, meters: seconds.map(r => r.map(n => n * 8)), provider: 'test-roads', profile: `osrm-${vehicle.toLowerCase()}`, isMock: false, obtainedAt: Date.now() }; } };
    const customer = await L.user('CUSTOMER');
    let cart = await L.ok(customer, '/cart', 'POST', { regionId: L.region.id });
    cart = await L.ok(customer, `/cart/items/${L.products[0].id}`, 'PUT', { qty: 1, expectedVersion: cart.version });
    const priced = await L.ok(customer, '/quotes', 'POST', { cartVersion: cart.version, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic destination', destinationLat: 27.009, destinationLng: 31.009, locationConsent: true });
    const placed = await L.api(customer, '/live/orders', 'POST', { cartVersion: cart.version, quoteId: priced.id });
    L.app.get(RoadRouting).provider = roads;
    assert.equal(placed.status, 201, JSON.stringify(placed.body));
    const row = await mine(placed.body.id), at = (await L.db.order.findUniqueOrThrow({ where: { id: placed.body.id } })).createdAt;
    assert.equal(new Date(row.answerBy).getTime(), at.getTime() + 10 * 60_000);
    assert.equal(row.rider, null, 'nobody carries it yet');
    delete process.env.LIVE_COD_SHOP_ACCEPT_MINUTES;
    assert.equal((await mine(placed.body.id)).answerBy, null, 'no limit set');
    process.env.LIVE_COD_SHOP_ACCEPT_MINUTES = '10';
    await L.ok(shop, `/vendor-orders/${row.id}/status`, 'PATCH', { status: 'ACCEPTED', expectedVersion: row.version, reason: 'Synthetic' });
    assert.equal((await mine(placed.body.id)).answerBy, null, 'an answered order has no deadline');
  });

  it('names the Rider carrying a shop order, with the rating and never the phone', async () => {
    const [, b] = L.branches, shop = L.merchantOf(b.id), o = await L.order(1, { from: 1 }), rider = await L.rider();
    const profile = await L.db.rider.findFirstOrThrow({ where: { userId: rider.id } });
    const route = await L.db.dispatchRoute.upsert({ where: { riderId: profile.id }, update: {}, create: { riderId: profile.id, plan: {} } });
    await L.db.dispatchAssignment.create({ data: { orderId: o.id, routeId: route.id } });
    const row = (await L.ok(shop, '/vendor-orders?limit=50')).items.find(r => r.orderCode === o.id.slice(-6).toUpperCase());
    assert.deepEqual(Object.keys(row.rider).sort(), ['name', 'rating']);
    assert.equal(row.rider.name, (await L.db.user.findUniqueOrThrow({ where: { id: rider.id } })).displayName);
    assert.deepEqual(row.rider.rating, { average: null, count: 0 });
    assert.ok(!JSON.stringify(row).includes((await L.db.user.findUniqueOrThrow({ where: { id: rider.id } })).phone ?? 'no-phone'));
    await L.db.dispatchAssignment.update({ where: { orderId: o.id }, data: { active: false } });
    assert.equal((await L.ok(shop, '/vendor-orders?limit=50')).items.find(r => r.orderCode === o.id.slice(-6).toUpperCase()).rider, null, 'a released order shows no Rider');
  });

  it('lists each order\'s shops with their ratings for staff, and counts open shops', async () => {
    const o = await L.order(2, { from: 0 });
    const row = (await L.ok(L.admin, '/orders?limit=50')).items.find(r => r.id === o.id);
    assert.equal(row.shops.length, row.vendorOrderCount);
    for (const shop of row.shops) { assert.equal(typeof shop.name, 'string'); assert.deepEqual(Object.keys(shop.rating).sort(), ['average', 'count']); }
    const counts = await L.ok(L.admin, `/admin/regions/${L.region.id}/overview`);
    assert.equal(counts.branchesActive, L.branches.length);
    assert.equal(counts.branchesOpenNow, L.branches.length, 'no hours set: every branch is open');
    const [a] = L.branches;
    await L.api(L.merchantOf(a.id), `/branches/${a.id}/closures`, 'POST', { startsAt: new Date(Date.now() - 60_000).toISOString(), endsAt: new Date(Date.now() + 3_600_000).toISOString(), reason: 'جرد' });
    assert.equal((await L.ok(L.admin, `/admin/regions/${L.region.id}/overview`)).branchesOpenNow, L.branches.length - 1);
    assert.equal((await L.api(await L.user('CUSTOMER'), `/admin/regions/${L.region.id}/overview`)).status, 403);
  });
});
