import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { RoadRouting } from '../dist/logistics/routing.js';
import { cacheMs } from '../dist/management/region-services.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// Roadmap F13.8: per-region rollout. The server settings stay the outer gate; inside it a super admin switches a
// service off and on for one region from the portal, with a version, a reason and an audit row, without a restart.
const rules = { LIVE_COD_MAX_ORDER_PIASTERS: '1000000', LIVE_COD_MAX_OPEN_ORDERS: '20', LIVE_COD_SHOP_ACCEPT_MINUTES: '10', LIVE_COD_WEEK_START: '6' };
const names = ['LIVE_COD_REGIONS', 'ANYTHING_ORDERS_REGIONS', 'ANYTHING_MAX_GOODS_PIASTERS', 'ANYTHING_UNPINNED_ROUTE_METERS', 'PARCEL_REGIONS', 'LIVE_RIDE_REGIONS', 'LIVE_CHAT_ENABLED', 'PHARMACY_INVOICES_ENABLED', 'CHAT_SANDBOX_ENABLED', 'LOGISTICS_DISPATCH_ENABLED', ...Object.keys(rules)];
let L, saved = {}, superAdmin, other, foreign;
const roads = () => { L.app.get(RoadRouting).provider = { matrix: async (points, vehicle) => { const seconds = points.map(a => points.map(b => a.lat === b.lat && a.lng === b.lng ? 0 : 120)); return { seconds, meters: seconds.map(r => r.map(n => n * 8)), provider: 'test-roads', profile: `osrm-${vehicle.toLowerCase()}`, isMock: false, obtainedAt: Date.now() }; } }; };
const closeAll = () => Object.assign(process.env, { LIVE_COD_REGIONS: '', ANYTHING_ORDERS_REGIONS: '', PARCEL_REGIONS: '', LIVE_RIDE_REGIONS: '' });
const openAll = () => Object.assign(process.env, { LIVE_COD_REGIONS: L.region.id, ANYTHING_ORDERS_REGIONS: L.region.id, ANYTHING_MAX_GOODS_PIASTERS: '200000', ANYTHING_UNPINNED_ROUTE_METERS: '', PARCEL_REGIONS: L.region.id, LIVE_RIDE_REGIONS: L.region.id }, rules);
const anythingBody = () => ({ regionId: L.region.id, items: [{ text: 'عيش بلدي', qty: 10 }], storeName: 'بقالة', storeLat: 27.002, storeLng: 31.002, destinationText: 'شارع ١٢', destinationLat: 27.009, destinationLng: 31.009, vehicleType: 'MOTORCYCLE', maxGoodsPiasters: 20000, locationConsent: true });
const parcelBody = () => ({ regionId: L.region.id, vehicleType: 'MOTORCYCLE', size: 'SMALL', pickupText: 'Synthetic sender street', pickupLat: 27.002, pickupLng: 31.002, dropoffText: 'Synthetic recipient street', dropoffLat: 27.009, dropoffLng: 31.009, locationConsent: true });
const rideBody = () => ({ regionId: L.region.id, vehicleType: 'MOTORCYCLE', pickupText: 'Synthetic pickup', pickupLat: 27.002, pickupLng: 31.002, destinationText: 'Synthetic destination', destinationLat: 27.02, destinationLng: 31.02, locationConsent: true });

async function cart(customer) {
  let c = await L.ok(customer, '/cart', 'POST', { regionId: L.region.id });
  c = await L.ok(customer, `/cart/items/${L.products[0].id}`, 'PUT', { qty: 1, expectedVersion: c.version });
  const quote = await L.ok(customer, '/quotes', 'POST', { cartVersion: c.version, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic real destination', destinationLat: 27.009, destinationLng: 31.009, locationConsent: true });
  return { cart: c, quote };
}
const tryPlace = async customer => { const { cart: c, quote } = await cart(customer); return L.api(customer, '/live/orders', 'POST', { cartVersion: c.version, quoteId: quote.id }); };
const rollout = async (actor = superAdmin) => L.ok(actor, '/admin/rollout');
const serviceOf = async (service, actor = superAdmin) => (await rollout(actor)).regions.find(r => r.id === L.region.id).services.find(s => s.service === service);
const flip = async (service, enabled, reason = 'Synthetic rollout check') => { const { switch: current } = await serviceOf(service); return L.ok(superAdmin, `/admin/regions/${L.region.id}/services/${service}`, 'PUT', { enabled, reason, expectedVersion: current.version }); };

describe('Per-region rollout', { concurrency: false }, () => {
  before(async () => {
    for (const n of names) saved[n] = process.env[n];
    L = await openRecoveryLab({ vendors: 2 });
    roads();
    superAdmin = await L.user('SUPER_ADMIN');
    other = await L.db.region.create({ data: { slug: 'rollout-other-' + randomUUID(), name: 'Synthetic other region' } });
    foreign = await L.user('ADMIN', 'foreign admin'); await L.db.regionMembership.create({ data: { userId: foreign.id, regionId: other.id } });
    Object.assign(process.env, { LOGISTICS_DISPATCH_ENABLED: 'true', CHAT_SANDBOX_ENABLED: 'false' }); delete process.env.LIVE_CHAT_ENABLED;
    closeAll();
    await L.ok(L.admin, `/admin/regions/${L.region.id}/vehicles/MOTORCYCLE/ride-tariffs`, 'POST', { basePiasters: 1500, perStartedKmPiasters: 400, minPiasters: 2500, commissionBps: 1500, reason: 'Synthetic ride fare' });
  }, { timeout: 180_000 });
  after(async () => { await L?.close(); for (const n of names) if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; });

  it('shows each region its services to its admins (read-only) and every region to a super admin', async () => {
    assert.equal((await L.api(null, '/admin/rollout')).status, 401);
    for (const actor of [L.support, await L.user('CUSTOMER'), L.merchants[0], await L.rider()]) assert.equal((await L.api(actor, '/admin/rollout')).status, 403);
    const mine = await rollout(L.admin);
    assert.equal(mine.canSwitch, false); assert.deepEqual(mine.regions.map(r => r.id), [L.region.id]);
    assert.deepEqual(mine.regions[0].services.map(s => s.service), ['SHOP_ORDERS', 'ANYTHING_ORDERS', 'PARCELS', 'RIDES', 'CHAT', 'SHOP_PICKUP', 'PHARMACY_CHAT', 'SHOP_CHAT', 'CLINICS', 'PHARMACY_INVOICES']);
    // Shop pickup is the one service closed until a switch opens it (default off).
    assert.ok(mine.regions[0].services.every(s => !s.open && s.closedBy === 'NOT_IN_SERVER_SETTINGS' && s.switch.enabled === !s.closedByDefault && s.switch.version === 0));
    assert.deepEqual(mine.regions[0].services.filter(s => s.closedByDefault).map(s => s.service), ['SHOP_PICKUP', 'PHARMACY_CHAT', 'SHOP_CHAT', 'CLINICS', 'PHARMACY_INVOICES']);
    const all = await rollout();
    assert.equal(all.canSwitch, true); assert.ok(all.regions.some(r => r.id === other.id)); assert.ok(all.regions.some(r => r.id === L.region.id));
    assert.deepEqual((await rollout(foreign)).regions.map(r => r.id), [other.id]);
  });

  it('leaves no region out of the lists that people choose from, however many there are', async () => {
    const run = randomUUID().slice(0, 8), many = Array.from({ length: 220 }, (_, i) => ({ id: `zz-${run}-${i}`, slug: `many-${run}-${i}`, name: `يي ${run} ${i}` })), ids = many.map(r => r.id);
    await L.db.region.createMany({ data: many });
    try {
      const lists = { staff: await L.ok(superAdmin, '/regions'), customers: await L.ok(await L.user('CUSTOMER'), '/regions'), switches: (await rollout()).regions };
      for (const [name, rows] of Object.entries(lists)) { const shown = new Set(rows.map(r => r.id)); assert.deepEqual(ids.filter(id => !shown.has(id)), [], name); }
    } finally { await L.db.region.deleteMany({ where: { id: { in: ids } } }); }
  });

  it('lets only a super admin switch, with a reason and the version last seen', async () => {
    const path = `/admin/regions/${L.region.id}/services/SHOP_ORDERS`, body = { enabled: false, reason: 'Synthetic', expectedVersion: 0 };
    for (const actor of [L.admin, L.support, foreign, await L.user('CUSTOMER')]) assert.equal((await L.api(actor, path, 'PUT', body)).status, 403);
    assert.equal((await L.api(superAdmin, `/admin/regions/${L.region.id}/services/TELEPORT`, 'PUT', body)).status, 400);
    for (const bad of [{ ...body, reason: '   ' }, { enabled: 'no', reason: 'x', expectedVersion: 0 }, { ...body, extra: 1 }, { enabled: false, reason: 'x' }]) assert.equal((await L.api(superAdmin, path, 'PUT', bad)).status, 400, JSON.stringify(bad));
    assert.equal((await L.api(superAdmin, `/admin/regions/missingregion000000000000/services/SHOP_ORDERS`, 'PUT', body)).status, 404);
    assert.equal((await L.api(superAdmin, path, 'PUT', { ...body, expectedVersion: 3 })).status, 409);
    assert.equal(await L.db.regionServiceSwitch.count(), 0);
  });

  it('never opens a service the server settings keep closed', async () => {
    closeAll();
    for (const service of ['SHOP_ORDERS', 'RIDES']) {
      assert.deepEqual(await flip(service, false), { regionId: L.region.id, service, enabled: false, version: 1 });
      assert.deepEqual(await flip(service, true, 'Synthetic: try to open it'), { regionId: L.region.id, service, enabled: true, version: 2 });
      const state = await serviceOf(service);
      assert.equal(state.open, false); assert.equal(state.serverOpen, false); assert.equal(state.closedBy, 'NOT_IN_SERVER_SETTINGS');
    }
    const customer = await L.user('CUSTOMER');
    assert.equal((await L.ok(customer, `/live/regions/${L.region.id}/status`)).liveCashOnDelivery, false);
    assert.equal((await tryPlace(customer)).status, 503);
    assert.equal((await L.ok(customer, `/live/rides/regions/${L.region.id}/status`)).personalRide, false);
    assert.equal((await L.api(customer, '/live/rides/quotes', 'POST', rideBody())).status, 503);
    // A region in the list without its money rules stays closed, with its own reason.
    process.env.LIVE_COD_REGIONS = L.region.id; for (const k of Object.keys(rules)) delete process.env[k];
    assert.equal((await serviceOf('SHOP_ORDERS')).closedBy, 'SERVER_RULES_MISSING');
    closeAll();
  });

  it('stops new real shop orders at once when switched off, lets open ones go on, and opens again', async () => {
    openAll();
    const first = await L.user('CUSTOMER');
    const placed = await tryPlace(first); assert.equal(placed.status, 201, JSON.stringify(placed.body));
    assert.equal((await serviceOf('SHOP_ORDERS')).open, true);
    await flip('SHOP_ORDERS', false, 'Synthetic: shops overloaded');
    const state = await serviceOf('SHOP_ORDERS');
    assert.equal(state.open, false); assert.equal(state.closedBy, 'STAFF_SWITCH'); assert.equal(state.serverOpen, true);
    assert.equal(state.switch.reason, 'Synthetic: shops overloaded'); assert.equal(state.switch.version, 3); assert.match(state.switch.updatedBy, /SUPER_ADMIN/);
    const customer = await L.user('CUSTOMER');
    assert.deepEqual(await L.ok(customer, `/live/regions/${L.region.id}/status`), { regionId: L.region.id, liveCashOnDelivery: false, paused: false, shopPickup: false }, 'the app sees it exactly as a closed setting');
    const refused = await tryPlace(customer); assert.equal(refused.status, 503); assert.equal(refused.body.message, 'Real orders are not open in this region');
    // The order placed before goes on: its shop still accepts it.
    const part = await L.db.vendorOrder.findFirstOrThrow({ where: { orderId: placed.body.id } });
    await L.ok(L.merchantOf(part.branchId), `/vendor-orders/${part.id}/status`, 'PATCH', { status: 'ACCEPTED', expectedVersion: part.version, reason: 'Synthetic' });
    // A stale version is refused; the current one switches it back on.
    assert.equal((await L.api(superAdmin, `/admin/regions/${L.region.id}/services/SHOP_ORDERS`, 'PUT', { enabled: true, reason: 'x', expectedVersion: 2 })).status, 409);
    await flip('SHOP_ORDERS', true, 'Synthetic: back to normal');
    assert.equal((await L.ok(customer, `/live/regions/${L.region.id}/status`)).liveCashOnDelivery, true);
    assert.equal((await tryPlace(customer)).status, 201);
    // Every change is audited with its reason, and the explorer shows it to the region's admins.
    const rows = await L.db.auditLog.findMany({ where: { action: 'REGION_SERVICE_SET', entityId: L.region.id, detailJson: { path: ['service'], equals: 'SHOP_ORDERS' } }, orderBy: { createdAt: 'asc' } });
    assert.deepEqual(rows.map(r => [r.detailJson.enabled, r.detailJson.version, r.actorId]), [[false, 1, superAdmin.id], [true, 2, superAdmin.id], [false, 3, superAdmin.id], [true, 4, superAdmin.id]]);
    const page = await L.ok(L.admin, `/admin/audit?regionId=${L.region.id}&action=REGION_SERVICE_SET`);
    assert.ok(page.items.some(i => i.reason === 'Synthetic: shops overloaded'));
  });

  it('closes order anything, parcels and rides the same way the settings do, and only in that region', async () => {
    openAll();
    const customer = await L.user('CUSTOMER');
    const checks = {
      ANYTHING_ORDERS: { status: async () => (await L.ok(customer, `/anything/regions/${L.region.id}/status`)).available, quote: () => L.api(customer, '/anything/quotes', 'POST', anythingBody()) },
      PARCELS: { status: async () => (await L.ok(customer, `/parcels/availability?regionId=${L.region.id}`)).available, quote: () => L.api(customer, '/parcels/quotes', 'POST', parcelBody()) },
      RIDES: { status: async () => (await L.ok(customer, `/live/rides/regions/${L.region.id}/status`)).personalRide, quote: () => L.api(customer, '/live/rides/quotes', 'POST', rideBody()) },
    };
    for (const [service, check] of Object.entries(checks)) {
      assert.equal(await check.status(), true, service);
      await flip(service, false, `Synthetic: ${service} off`);
      assert.equal(await check.status(), false, `${service} closed`);
      const refused = await check.quote(); assert.equal(refused.status, 503, `${service} quote`);
      assert.equal((await serviceOf('SHOP_ORDERS')).open, true, 'the other services stay open');
      await flip(service, true);
      assert.equal(await check.status(), true, `${service} open again`);
      assert.ok([200, 201].includes((await check.quote()).status), `${service} quotes again`);
    }
  });

  it('closes chat on real orders of the region, and opens it again', async () => {
    openAll(); process.env.LIVE_CHAT_ENABLED = 'true';
    try {
      const customer = await L.user('CUSTOMER'), placed = await tryPlace(customer), r = await L.rider();
      assert.equal(placed.status, 201);
      for (const v of await L.db.vendorOrder.findMany({ where: { orderId: placed.body.id } })) {
        let version = v.version;
        for (const status of ['ACCEPTED', 'PREPARING', 'READY']) version = (await L.ok(L.merchantOf(v.branchId), `/vendor-orders/${v.id}/status`, 'PATCH', { status, expectedVersion: version, reason: 'Synthetic' })).version;
      }
      await L.assign(placed.body, r);
      const say = () => L.api(customer, `/orders/${placed.body.id}/chat/rider`, 'POST', { text: 'أنا عند البوابة' }, randomUUID().replaceAll('-', ''));
      assert.equal((await say()).status, 201);
      const mine = async () => (await L.ok(customer, '/live/customer/orders')).find(o => o.id === placed.body.id).chatAvailable;
      assert.equal(await mine(), true);
      // The same for an order-anything request a Rider holds, in every answer the two of them read.
      const asker = await L.user('CUSTOMER'), buyer = await L.rider(), priced = await L.ok(asker, '/anything/quotes', 'POST', anythingBody());
      const request = await L.ok(asker, `/anything/orders/${priced.id}/confirm`, 'POST', { expectedVersion: priced.version, restrictedConsent: true });
      const held = await L.ok(buyer, `/anything/rider/orders/${request.id}/accept`, 'POST', { expectedVersion: request.version });
      const canChat = async () => [(await L.ok(asker, `/anything/orders/${request.id}`)).canChat, (await L.ok(asker, '/anything/orders'))[0].canChat, (await L.ok(buyer, `/anything/orders/${request.id}`)).canChat, (await L.ok(buyer, '/anything/rider/board')).mine[0].canChat];
      assert.equal(held.canChat, true); assert.deepEqual(await canChat(), [true, true, true, true]);
      await flip('CHAT', false, 'Synthetic: chat abuse wave');
      assert.equal((await say()).status, 503); assert.equal(await mine(), false); assert.deepEqual(await canChat(), [false, false, false, false]);
      assert.equal((await L.ok(r, '/live/rider/orders')).find(o => o.id === placed.body.id).chatAvailable, false);
      await flip('CHAT', true);
      assert.equal((await say()).status, 201); assert.equal(await mine(), true); assert.deepEqual(await canChat(), [true, true, true, true]);
    } finally { delete process.env.LIVE_CHAT_ENABLED; }
  });

  it('takes a change made by another API instance within the cache time, without a restart', { timeout: 30_000 }, async () => {
    openAll();
    const customer = await L.user('CUSTOMER');
    assert.equal((await L.ok(customer, `/live/regions/${L.region.id}/status`)).liveCashOnDelivery, true);
    // Another instance wrote the switch: this one has not forgotten its cache, so it learns within cacheMs.
    await L.db.regionServiceSwitch.update({ where: { regionId_service: { regionId: L.region.id, service: 'SHOP_ORDERS' } }, data: { enabled: false, version: { increment: 1 } } });
    await new Promise(resolve => setTimeout(resolve, cacheMs + 200));
    assert.equal((await L.ok(customer, `/live/regions/${L.region.id}/status`)).liveCashOnDelivery, false);
    await flip('SHOP_ORDERS', true, 'Synthetic: reopen');
    assert.equal((await L.ok(customer, `/live/regions/${L.region.id}/status`)).liveCashOnDelivery, true);
  });

  it('says a service is closed while the service it depends on is switched off', async () => {
    openAll(); process.env.LIVE_CHAT_ENABLED = 'true';
    const inside = { SHOP_PICKUP: 'SHOP_ORDERS', PHARMACY_CHAT: 'CHAT', SHOP_CHAT: 'CHAT', PHARMACY_INVOICES: 'PHARMACY_CHAT' };
    process.env.PHARMACY_INVOICES_ENABLED = 'true';
    try {
      for (const [service, parent] of Object.entries(inside)) {
        if (service === 'PHARMACY_INVOICES') await flip(parent, true);
        await flip(service, true); assert.equal((await serviceOf(service)).open, true, service);
        await flip(parent, false);
        const state = await serviceOf(service); assert.deepEqual([state.open, state.closedBy, state.switch.enabled], [false, 'PARENT_CLOSED', true], service);
        await flip(service, false); assert.equal((await serviceOf(service)).closedBy, 'STAFF_SWITCH', 'its own switch comes first');
        await flip(parent, true); assert.equal((await serviceOf(parent)).open, true);
        if (service === 'PHARMACY_INVOICES') await flip(parent, false);
      }
    } finally { delete process.env.LIVE_CHAT_ENABLED; delete process.env.PHARMACY_INVOICES_ENABLED; }
  });

  it('shows a pause while shop orders are switched off, and any region admin can lift it', async () => {
    openAll();
    const pause = paused => L.ok(L.admin, `/live/regions/${L.region.id}/pause`, 'POST', { paused, reason: 'Synthetic incident' });
    const plan = async () => (await rollout(L.admin)).regions.find(r => r.id === L.region.id), parcels = async () => (await plan()).services.find(s => s.service === 'PARCELS');
    await pause(true); await flip('SHOP_ORDERS', false, 'Synthetic: shops stay closed');
    assert.deepEqual([(await plan()).paused, (await parcels()).closedBy, (await parcels()).serverOpen], [true, 'REGION_PAUSED', true], 'the pause control reads this answer');
    await pause(false);
    assert.deepEqual([(await plan()).paused, (await parcels()).open], [false, true]);
    await flip('SHOP_ORDERS', true);
  });

  it('keeps a paused or inactive region closed whatever the switch says', async () => {
    openAll(); process.env.LIVE_CHAT_ENABLED = 'true'; process.env.CLINICS_ENABLED = 'true'; process.env.PHARMACY_INVOICES_ENABLED = 'true';
    await L.db.region.update({ where: { id: L.region.id }, data: { livePausedAt: new Date(), livePausedReason: 'Synthetic incident' } });
    assert.equal((await serviceOf('PARCELS')).closedBy, 'REGION_PAUSED'); assert.equal((await serviceOf('CHAT')).open, true, 'a pause stops new orders, not chat');
    await L.db.region.update({ where: { id: L.region.id }, data: { livePausedAt: null, livePausedReason: null, isActive: false } });
    assert.ok((await rollout()).regions.find(r => r.id === L.region.id).services.every(s => s.closedBy === 'REGION_INACTIVE'));
    await L.db.region.update({ where: { id: L.region.id }, data: { isActive: true } });
    delete process.env.LIVE_CHAT_ENABLED; delete process.env.CLINICS_ENABLED; delete process.env.PHARMACY_INVOICES_ENABLED;
  });
});
