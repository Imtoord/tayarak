import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { RoadRouting } from '../dist/logistics/routing.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// «استلام من المحل» (owner, 15 December 2026): a real one-shop order the customer collects and pays at the shop. No quote,
// no fee or commission on one, no Rider, no dispatch job and no cash ledger row; a per-region switch that is off by default.
const rules = { LIVE_COD_MAX_ORDER_PIASTERS: '1000000', LIVE_COD_MAX_OPEN_ORDERS: '20', LIVE_COD_SHOP_ACCEPT_MINUTES: '10', LIVE_COD_WEEK_START: '6' };
const names = ['LIVE_COD_REGIONS', 'LOGISTICS_DISPATCH_ENABLED', ...Object.keys(rules)];
let L, superAdmin, saved = {};
const roads = () => { L.app.get(RoadRouting).provider = { matrix: async (points, vehicle) => { const seconds = points.map(a => points.map(b => a.lat === b.lat && a.lng === b.lng ? 0 : 120)); return { seconds, meters: seconds.map(r => r.map(n => n * 8)), provider: 'test-roads', profile: `osrm-${vehicle.toLowerCase()}`, isMock: false, obtainedAt: Date.now() }; } }; };

describe('Shop pickup («استلام من المحل»)', { concurrency: false }, () => {
  before(async () => {
    for (const n of names) saved[n] = process.env[n];
    L = await openRecoveryLab({ vendors: 2 });
    roads();
    superAdmin = await L.user('SUPER_ADMIN');
    Object.assign(process.env, { LOGISTICS_DISPATCH_ENABLED: 'true', LIVE_COD_REGIONS: L.region.id }, rules);
  }, { timeout: 180_000 });
  after(async () => { await L?.close(); for (const n of names) if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; });

  const service = async () => (await L.ok(superAdmin, '/admin/rollout')).regions.find(r => r.id === L.region.id).services.find(s => s.service === 'SHOP_PICKUP');
  const pickupSwitch = async enabled => L.ok(superAdmin, `/admin/regions/${L.region.id}/services/SHOP_PICKUP`, 'PUT', { enabled, reason: 'Synthetic pickup rollout', expectedVersion: (await service()).switch.version });
  /** A cart over `count` shops (from the first), one of each product. */
  async function cart(count = 1) {
    const customer = await L.user('CUSTOMER');
    let c = await L.ok(customer, '/cart', 'POST', { regionId: L.region.id });
    for (const p of L.products.slice(0, count)) c = await L.ok(customer, `/cart/items/${p.id}`, 'PUT', { qty: 2, expectedVersion: c.version });
    return { customer, cart: c };
  }
  const placePickup = async () => { const { customer, cart: c } = await cart(1); const o = await L.ok(customer, '/live/orders', 'POST', { cartVersion: c.version, fulfilment: 'PICKUP' }); return { ...o, customer }; };
  const part = async o => L.db.vendorOrder.findFirstOrThrow({ where: { orderId: o.id } });
  const step = async (o, status, extra = {}) => { const v = await part(o); return L.api(L.merchantOf(v.branchId), `/vendor-orders/${v.id}/status`, 'PATCH', { status, expectedVersion: v.version, reason: 'Synthetic pickup', ...extra }); };
  const stock = () => L.db.product.findUniqueOrThrow({ where: { id: L.products[0].id } }).then(p => p.stockQuantity);
  const notices = (o, kind) => L.db.chatNotice.findMany({ where: { orderId: o.id, kind } });
  const shown = async o => (await L.ok(o.customer, '/live/customer/orders')).find(x => x.id === o.id);

  it('is closed until staff switch it on for the region, even with real orders open', async () => {
    const { customer, cart: c } = await cart(1);
    assert.equal((await L.ok(customer, `/live/regions/${L.region.id}/status`)).shopPickup, false);
    const before = await service();
    assert.deepEqual([before.open, before.closedBy, before.switch.enabled, before.closedByDefault], [false, 'STAFF_SWITCH', false, true]);
    assert.equal((await L.api(customer, '/live/orders', 'POST', { cartVersion: c.version, fulfilment: 'PICKUP' })).status, 503);
    assert.equal(await L.db.order.count({ where: { customerId: customer.id } }), 0);
    assert.equal((await L.api(L.admin, `/admin/regions/${L.region.id}/services/SHOP_PICKUP`, 'PUT', { enabled: true, reason: 'x', expectedVersion: 0 })).status, 403, 'a super admin switches it');
    await pickupSwitch(true);
    assert.equal((await service()).open, true);
    assert.equal((await L.ok(customer, `/live/regions/${L.region.id}/status`)).shopPickup, true);
    const audit = await L.db.auditLog.findFirstOrThrow({ where: { action: 'REGION_SERVICE_SET', entityId: L.region.id, detailJson: { path: ['service'], equals: 'SHOP_PICKUP' } } });
    assert.deepEqual([audit.detailJson.enabled, audit.detailJson.before], [true, false]);
  });

  it('refuses a cart from more than one shop, a delivery price, a schedule and a bad choice', async () => {
    const { customer, cart: c } = await cart(2);
    const two = await L.api(customer, '/live/orders', 'POST', { cartVersion: c.version, fulfilment: 'PICKUP' });
    assert.equal(two.status, 409); assert.match(two.body.message, /one shop/);
    assert.equal((await L.api(customer, '/live/orders', 'POST', { cartVersion: c.version, fulfilment: 'BY_DRONE' })).status, 400);
    const one = await cart(1);
    const quote = await L.ok(one.customer, '/quotes', 'POST', { cartVersion: one.cart.version, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic home', destinationLat: 27.009, destinationLng: 31.009, locationConsent: true });
    const priced = await L.api(one.customer, '/live/orders', 'POST', { cartVersion: one.cart.version, fulfilment: 'PICKUP', quoteId: quote.id });
    assert.equal(priced.status, 400, JSON.stringify(priced.body));
    assert.equal((await L.api(one.customer, '/live/orders', 'POST', { cartVersion: one.cart.version, fulfilment: 'PICKUP', scheduledFor: new Date(Date.now() + 86400000).toISOString() })).status, 400);
    assert.equal(await L.db.order.count({ where: { customerId: { in: [customer.id, one.customer.id] } } }), 0);
  });

  it('places a pickup order without a quote, never dispatches it, and ends at the shop with no money row', async () => {
    const start = await stock();
    const o = await placePickup();
    assert.deepEqual([o.fulfilment, o.paymentMethod, o.deliveryFeePiasters, o.grandTotalPiasters, o.isSandbox], ['PICKUP', 'CASH_AT_SHOP', 0, o.productsTotalPiasters, false]);
    assert.equal(await stock(), start - 2, 'the goods are held like any order');
    const row = await L.db.order.findUniqueOrThrow({ where: { id: o.id }, include: { vendorOrders: { include: { branch: true } } } });
    assert.deepEqual([row.fulfilment, row.quoteId, row.deliveryFeePiasters, row.commissionPiasters, row.chosenVehicleType], ['PICKUP', null, 0, 0, null]);
    assert.equal(row.destinationText, row.vendorOrders[0].branch.addressText, "the order's place is the shop");
    assert.equal(await L.db.dispatchJob.count({ where: { orderId: o.id } }), 0);
    assert.equal((await L.api(L.admin, `/admin/dispatch/orders/${o.id}/match`, 'POST', { reason: 'Synthetic try' })).status, 409, 'staff cannot send it to a Rider');
    await assert.rejects(L.db.dispatchJob.create({ data: { orderId: o.id, regionId: L.region.id, reason: 'bypass' } }), /no dispatch/);
    assert.equal(await L.db.dispatchOffer.count({ where: { job: { orderId: o.id } } }), 0);

    // The orders list and the order's page always agree about «طلب إلغاء الطلب بالكامل».
    const mayCancel = async () => [(await L.ok(o.customer, '/orders')).items.find(x => x.id === o.id).canRequestCancellation, (await L.ok(o.customer, `/orders/${o.id}`)).canRequestCancellation];
    assert.deepEqual(await mayCancel(), [true, true], 'until the shop accepts');

    // The shop accepts with the time it will be ready, from the fixed choices only.
    assert.equal((await step(o, 'PREPARING')).status, 400, 'a ready time is required');
    assert.equal((await step(o, 'PREPARING', { readyInMinutes: 25 })).status, 400);
    const t0 = Date.now(), taken = await step(o, 'PREPARING', { readyInMinutes: 15 });
    assert.equal(taken.status, 200);
    let v = await part(o);
    assert.ok(Math.abs(v.expectedReadyAt.valueOf() - (t0 + 15 * 60_000)) < 10_000);
    assert.equal((await notices(o, 'PICKUP_ACCEPTED')).length, 1);
    let seen = await shown(o);
    assert.equal(seen.fulfilment, 'PICKUP'); assert.equal(seen.pickup.addressText, 'Synthetic address 0'); assert.equal(seen.pickup.latitude, 27.001);
    assert.equal(Date.parse(seen.pickup.readyBy), v.expectedReadyAt.valueOf()); assert.equal(seen.toPayPiasters, o.productsTotalPiasters); assert.equal(seen.deliveryFeePiasters, 0);
    assert.equal(seen.canCancel, false, 'after the shop accepts, the customer goes through the shop');
    assert.equal((await L.api(o.customer, `/live/orders/${o.id}/cancel`, 'POST', { reason: 'Synthetic late change' })).status, 409);
    assert.equal((await L.api(o.customer, `/orders/${o.id}/cancellation-requests`, 'POST', { reason: 'Synthetic late change' })).status, 409);
    assert.deepEqual(await mayCancel(), [false, false], 'then only through the shop or support');
    const detail = await L.ok(o.customer, `/orders/${o.id}`);
    assert.equal(detail.pickup.branchLabel, 'Synthetic branch 0'); assert.equal(detail.canRequestCancellation, false); assert.equal(detail.deliveryFeePiasters, null);

    // Ready: the customer is told to come; a plain refusal no longer ends it.
    assert.equal((await step(o, 'READY', { readyInMinutes: 10 })).status, 400, 'the ready time is set once, when accepting');
    assert.equal((await step(o, 'READY')).status, 200);
    v = await part(o);
    assert.ok(v.readyAt);
    assert.equal((await notices(o, 'PICKUP_READY')).length, 1);
    assert.equal((await L.db.chatNotice.findFirstOrThrow({ where: { orderId: o.id, kind: 'PICKUP_READY' } })).recipientId, o.customer.id);
    assert.equal((await step(o, 'CANCELLED')).status, 409, 'ready goods wait for the customer');
    const shop = L.merchantOf(v.branchId);
    const card = await L.ok(shop, `/live/vendor-orders/${v.id}`);
    assert.equal(card.fulfilment, 'PICKUP'); assert.equal(card.payment, null); assert.ok(Date.parse(card.noShowFrom) >= v.readyAt.valueOf() + 2 * 3600_000);
    assert.equal((await L.api(shop, `/live/vendor-orders/${v.id}/pickup-no-show`, 'POST', { expectedVersion: v.version })).status, 409, 'not before two hours');
    assert.equal((await L.api(L.merchantOf(L.branches[1].id), `/live/vendor-orders/${v.id}/pickup-collected`, 'POST', { expectedVersion: v.version })).status, 404, 'another shop cannot');
    assert.equal((await L.api(shop, `/live/vendor-orders/${v.id}/pickup-collected`, 'POST', { expectedVersion: v.version - 1 })).status, 409);
    const key = randomUUID(), done = await L.ok(shop, `/live/vendor-orders/${v.id}/pickup-collected`, 'POST', { expectedVersion: v.version }, key);
    assert.deepEqual(done, { vendorOrderId: v.id, status: 'DELIVERED', orderStatus: 'DELIVERED' });
    assert.deepEqual(await L.ok(shop, `/live/vendor-orders/${v.id}/pickup-collected`, 'POST', { expectedVersion: v.version }, key), done, 'a double tap replays');
    assert.equal((await L.db.order.findUniqueOrThrow({ where: { id: o.id } })).status, 'DELIVERED');
    assert.equal(await L.db.cashLedgerEntry.count({ where: { orderId: o.id } }), 0, 'the platform records no money');
    const rider = await L.rider();
    await assert.rejects(L.db.cashLedgerEntry.create({ data: { kind: 'CUSTOMER_GOODS_COLLECTION', amountPiasters: 1, riderId: rider.profileId, orderId: o.id, vendorOrderId: v.id, customerId: o.customer.id, actorId: shop.id, actorRole: 'MERCHANT', occurredAt: new Date(), idempotencyKey: randomUUID() } }), /no cash ledger/);
    const audit = await L.db.auditLog.findFirstOrThrow({ where: { action: 'PICKUP_COLLECTED_STATED_BY_SHOP', entityKind: 'Order', entityId: o.id } });
    assert.equal(audit.detailJson.vendorOrderId, v.id);
    assert.equal((await L.ok(L.admin, `/admin/regions/${L.region.id}/overview`)).deliveredToday >= 1, true, 'counted among today\'s delivered orders');
    assert.equal(audit.actorId, shop.id); assert.equal(audit.detailJson.platformLedgerRows, 0); assert.equal(audit.detailJson.goodsPiasters, v.itemTotalPiasters);
    assert.equal((await notices(o, 'PICKUP_COLLECTED')).length, 1);
    seen = await shown(o);
    assert.deepEqual([seen.status, seen.returnsOpen, seen.riderAssigned], ['DELIVERED', false, false]);
    assert.equal(await L.db.dispatchJob.count({ where: { orderId: o.id } }), 0);
    assert.equal(await stock(), start - 2, 'the goods left with the customer');
  });

  it('lets the shop cancel for «العميل ما جاش» only two hours after ready, and puts the goods back', async () => {
    const start = await stock();
    const o = await placePickup();
    assert.equal((await step(o, 'PREPARING', { readyInMinutes: 10 })).status, 200);
    assert.equal((await step(o, 'READY')).status, 200);
    let v = await part(o);
    const shop = L.merchantOf(v.branchId), noShow = () => L.api(shop, `/live/vendor-orders/${v.id}/pickup-no-show`, 'POST', { expectedVersion: v.version });
    // The clock is moved back instead of waiting: ready 1h59 ago is still too early, 2h01 is not.
    const ago = ms => new Date(Date.now() - ms);
    await L.db.vendorOrder.update({ where: { id: v.id }, data: { readyAt: ago(119 * 60_000), expectedReadyAt: ago(125 * 60_000) } });
    assert.equal((await noShow()).status, 409);
    await L.db.vendorOrder.update({ where: { id: v.id }, data: { readyAt: ago(121 * 60_000) } });
    v = await part(o);
    const cancelled = await noShow();
    assert.equal(cancelled.status, 201, JSON.stringify(cancelled.body));
    assert.deepEqual([cancelled.body.status, cancelled.body.orderStatus], ['CANCELLED', 'CANCELLED']);
    assert.equal(await stock(), start, 'stock goes back like any cancellation');
    assert.equal((await notices(o, 'PICKUP_NO_SHOW')).length, 1);
    assert.equal((await L.db.auditLog.findFirstOrThrow({ where: { action: 'LIVE_VENDOR_ORDER_REFUSED', entityId: v.id } })).detailJson.reason, 'العميل ما جاش');
    assert.equal(await L.db.cashLedgerEntry.count({ where: { orderId: o.id } }), 0);
    assert.equal((await shown(o)).toPayPiasters, 0);
  });

  it('lets the customer cancel before the shop accepts, with the goods back on the shelf', async () => {
    const start = await stock();
    const o = await placePickup();
    assert.equal((await shown(o)).canCancel, true);
    const r = await L.ok(o.customer, `/live/orders/${o.id}/cancel`, 'POST', { reason: 'Synthetic change of plan' });
    assert.equal(r.status, 'CANCELLED');
    assert.equal(await stock(), start);
    // The shop's plain refusal still works before ready, like any order.
    const p = await placePickup();
    assert.equal((await step(p, 'CANCELLED')).status, 200);
    assert.equal((await L.db.order.findUniqueOrThrow({ where: { id: p.id } })).status, 'CANCELLED');
    assert.equal(await stock(), start);
  });

  it('keeps delivery orders as they were, and closes again when switched off', async () => {
    const { customer, cart: c } = await cart(1);
    const quote = await L.ok(customer, '/quotes', 'POST', { cartVersion: c.version, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic home', destinationLat: 27.009, destinationLng: 31.009, locationConsent: true });
    const o = await L.ok(customer, '/live/orders', 'POST', { cartVersion: c.version, quoteId: quote.id });
    assert.deepEqual([o.fulfilment, o.paymentMethod], ['DELIVERY', 'CASH_ON_DELIVERY']);
    assert.ok(o.deliveryFeePiasters > 0);
    assert.equal(await L.db.dispatchJob.count({ where: { orderId: o.id } }), 1);
    const d = { ...o, customer };
    assert.equal((await step(d, 'PREPARING', { readyInMinutes: 15 })).status, 400, 'only a pickup order takes a ready time');
    assert.equal((await step(d, 'PREPARING')).status, 200);
    const v = await part(d);
    assert.equal((await L.api(L.merchantOf(v.branchId), `/live/vendor-orders/${v.id}/pickup-collected`, 'POST', { expectedVersion: v.version })).status, 409);
    assert.equal((await shown(d)).pickup, null);
    await pickupSwitch(false);
    const next = await cart(1);
    assert.equal((await L.api(next.customer, '/live/orders', 'POST', { cartVersion: next.cart.version, fulfilment: 'PICKUP' })).status, 503);
    assert.equal((await L.ok(next.customer, `/live/regions/${L.region.id}/status`)).shopPickup, false);
  });
});
