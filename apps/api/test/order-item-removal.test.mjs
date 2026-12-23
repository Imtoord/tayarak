import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { RoadRouting } from '../dist/logistics/routing.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// The customer removes an item from a placed real order (owner, 17 December 2026; docs/production/ORDER_ITEM_REMOVAL.md).
// Every test checks the database sums: a shop order totals what its lines still hold, and the order totals its shops.
const rules = { LIVE_COD_MAX_ORDER_PIASTERS: '1000000', LIVE_COD_MAX_OPEN_ORDERS: '5', LIVE_COD_SHOP_ACCEPT_MINUTES: '10', LIVE_COD_WEEK_START: '6' };
const names = ['LIVE_COD_REGIONS', 'LOGISTICS_DISPATCH_ENABLED', ...Object.keys(rules)];
let L, saved = {}, superAdmin;
const roads = mock => { L.app.get(RoadRouting).provider = { matrix: async (points, vehicle) => { const seconds = points.map(a => points.map(b => a.lat === b.lat && a.lng === b.lng ? 0 : 120)); return { seconds, meters: seconds.map(r => r.map(n => n * 8)), provider: mock ? 'SYNTHETIC_NOT_ROADS' : 'test-roads', profile: `osrm-${vehicle.toLowerCase()}`, isMock: mock, obtainedAt: Date.now() }; } }; };

describe('Customer removes an item from a placed order', { concurrency: false }, () => {
  before(async () => {
    for (const n of names) saved[n] = process.env[n];
    L = await openRecoveryLab({ vendors: 3 });
    roads(false);
    Object.assign(process.env, { LOGISTICS_DISPATCH_ENABLED: 'true', LIVE_COD_REGIONS: L.region.id }, rules);
    superAdmin = await L.user('SUPER_ADMIN');
  }, { timeout: 180_000 });
  after(async () => { await L?.close(); for (const n of names) if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; });

  /** A real order over [product index, qty] lines (product i belongs to branch i). */
  async function place(lines = [[0, 3]], extra = {}) {
    const customer = await L.user('CUSTOMER');
    let c = await L.ok(customer, '/cart', 'POST', { regionId: L.region.id });
    for (const [i, qty] of lines) c = await L.ok(customer, `/cart/items/${L.products[i].id}`, 'PUT', { qty, expectedVersion: c.version });
    if (extra.fulfilment === 'PICKUP') return { ...await L.ok(customer, '/live/orders', 'POST', { cartVersion: c.version, fulfilment: 'PICKUP' }), customer };
    const quote = await L.ok(customer, '/quotes', 'POST', { cartVersion: c.version, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic real destination', destinationLat: 27.009, destinationLng: 31.009, locationConsent: true });
    return { ...await L.ok(customer, '/live/orders', 'POST', { cartVersion: c.version, quoteId: quote.id }), customer };
  }
  const shopOf = (o, i = 0) => L.db.vendorOrder.findFirstOrThrow({ where: { orderId: o.id, branchId: L.branches[i].id }, include: { items: { orderBy: { id: 'asc' } } } });
  const stock = id => L.db.product.findUniqueOrThrow({ where: { id } }).then(p => p.stockQuantity);
  const remove = async (o, { i = 0, line = 0, qty, actor, key, version } = {}) => {
    const v = await shopOf(o, i);
    return L.api(actor ?? o.customer, `/live/orders/${o.id}/items/${v.items[line].id}/removal`, 'POST', { expectedVersion: version ?? v.version, ...(qty ? { qty } : {}) }, key);
  };
  const step = async (o, status, i = 0) => { const v = await shopOf(o, i); return L.ok(L.merchantOf(v.branchId), `/vendor-orders/${v.id}/status`, 'PATCH', { status, expectedVersion: v.version, reason: 'Synthetic preparation', ...(status === 'ACCEPTED' && (await L.db.order.findUniqueOrThrow({ where: { id: o.id } })).fulfilment === 'PICKUP' ? { readyInMinutes: 15 } : {}) }); };
  async function consistent(o) {
    const row = await L.db.order.findUniqueOrThrow({ where: { id: o.id }, include: { vendorOrders: { include: { items: true } } } });
    let sum = 0;
    for (const v of row.vendorOrders) {
      assert.equal(v.itemTotalPiasters, v.items.reduce((s, i) => s + (i.qty - i.removedQty) * i.unitPricePiasters, 0), 'shop total = its remaining lines');
      sum += v.itemTotalPiasters;
    }
    assert.equal(row.productsTotalPiasters, sum, 'order goods = its shop orders');
    return row;
  }
  const notices = (o, kind) => L.db.chatNotice.findMany({ where: { orderId: o.id, kind } });

  it('removes a whole line of a two-shop order while PENDING, ACCEPTED or PREPARING; the fee and commission stay', async () => {
    for (const status of [null, 'ACCEPTED', 'PREPARING']) {
      const o = await place([[0, 2], [1, 1]]), was = await stock(L.products[0].id);
      if (status) { await step(o, 'ACCEPTED'); if (status === 'PREPARING') await step(o, 'PREPARING'); }
      const before = await L.db.order.findUniqueOrThrow({ where: { id: o.id } });
      const listed = (await L.ok(o.customer, '/live/customer/orders')).find(x => x.id === o.id);
      assert.equal(listed.vendorOrders.find(v => v.branch.label === L.branches[0].label).canRemoveItems, true);
      const r = await remove(o);
      assert.equal(r.status, 201, JSON.stringify(r.body));
      assert.equal(r.body.removedQty, 2); assert.equal(r.body.leftOnLine, 0);
      assert.equal(r.body.shopStatus, 'CANCELLED', 'its only line went: the shop part follows the refusal path');
      assert.equal(await stock(L.products[0].id), was + 2, 'back on the shelf once');
      const row = await consistent(o);
      assert.equal(row.status, 'PENDING_CONFIRMATION', 'the order goes on, waiting for the other shop');
      assert.equal(row.productsTotalPiasters, L.products[1].pricePiasters);
      assert.equal(row.deliveryFeePiasters, before.deliveryFeePiasters, 'the delivery fee stays as quoted');
      assert.equal(row.commissionPiasters, before.commissionPiasters, 'the commission stays as quoted');
      assert.equal(r.body.toPayPiasters, L.products[1].pricePiasters + row.deliveryFeePiasters);
      assert.equal(await L.db.cashLedgerEntry.count({ where: { orderId: o.id } }), 0, 'no money row is written');
      const audit = await L.db.auditLog.findFirstOrThrow({ where: { action: 'ORDER_ITEM_REMOVED', entityId: r.body.vendorOrderId } });
      assert.equal(audit.actorId, o.customer.id); assert.equal(audit.detailJson.removedQty, 2); assert.equal(audit.detailJson.shopCancelled, true);
    }
  });

  it('lowers the quantity of a line, tells only that shop, and every screen reads the new lines and totals', async () => {
    const o = await place([[0, 3], [1, 1]]), was = await stock(L.products[0].id);
    const r = await remove(o, { qty: 2 });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.leftOnLine, 1); assert.equal(r.body.shopStatus, 'PENDING');
    assert.equal(await stock(L.products[0].id), was + 2);
    const row = await consistent(o);
    assert.equal(row.vendorOrders.find(v => v.branchId === L.branches[0].id).itemTotalPiasters, L.products[0].pricePiasters);
    const told = await notices(o, 'ORDER_ITEM_REMOVED');
    const shopMembers = (await L.db.branchMembership.findMany({ where: { branchId: L.branches[0].id } })).map(m => m.userId);
    assert.ok(told.length >= 1);
    assert.ok(told.every(n => shopMembers.includes(n.recipientId)), 'only the shop of that part; never the customer who did it');
    const v = await shopOf(o);
    const seen = await L.ok(L.merchantOf(v.branchId), `/live/vendor-orders/${v.id}`);
    assert.equal(seen.goodsPiasters, L.products[0].pricePiasters, 'the shop portal reads the new total');
    const mine = (await L.ok(o.customer, '/live/customer/orders')).find(x => x.id === o.id);
    assert.equal(mine.vendorOrders.find(x => x.id === v.id).items[0].removedQty, 2);
    assert.equal(mine.toPayPiasters, row.productsTotalPiasters + row.deliveryFeePiasters);
    // The shop's in-app list shows it with its title.
    const list = await L.ok(L.merchantOf(v.branchId), '/notifications');
    assert.ok(list.items.some(n => n.kind === 'ORDER_ITEM_REMOVED' && /العميل شال منتج/.test(n.title)));
    assert.equal((await remove(o, { qty: 2 })).status, 400, 'more than is left');
  });

  it('«اطلب تاني» offers what the order ended with: removed units and products stay out', async () => {
    const o = await place([[0, 3], [1, 1]]), [kept, gone] = L.products;
    assert.equal((await remove(o, { qty: 2 })).status, 201); assert.equal((await remove(o, { i: 1 })).status, 201);
    const preview = await L.ok(o.customer, `/customer/orders/${o.id}/reorder-preview`, 'POST', {});
    assert.deepEqual(preview.lines.map(l => [l.productId, l.oldQty, l.addableQty]), [[kept.id, 1, 1]]);
    const add = id => L.api(o.customer, `/customer/orders/${o.id}/reorder`, 'POST', { expectedCartVersion: preview.cartVersion, productIds: [id] });
    assert.equal((await add(gone.id)).status, 400, 'a removed product is not a line of the order any more');
    const added = await add(kept.id);
    assert.equal(added.status, 201, JSON.stringify(added.body)); assert.deepEqual(added.body.added.map(l => [l.productId, l.qty]), [[kept.id, 1]]);
  });

  it('tells the assigned Rider, who reads the new amounts to pay the shop', async () => {
    const o = await place([[0, 2], [1, 1]]);
    await step(o, 'ACCEPTED'); await step(o, 'ACCEPTED', 1);
    const r = await L.rider();
    await L.assign(o, r);
    assert.equal((await remove(o, { qty: 1 })).status, 201);
    assert.ok((await notices(o, 'ORDER_ITEM_REMOVED')).some(n => n.recipientId === r.id && n.channel === 'route'));
    const ride = (await L.ok(r, '/live/rider/orders')).find(x => x.id === o.id);
    const v = await shopOf(o);
    assert.equal(ride.vendorOrders.find(x => x.id === v.id).itemTotalPiasters, L.products[0].pricePiasters);
    await step(o, 'PREPARING'); await step(o, 'READY');
    assert.equal((await L.api(r, `/live/rider/vendor-orders/${v.id}/payment`, 'POST', { amountPiasters: 2 * L.products[0].pricePiasters })).status, 409, 'the old amount is refused');
    await L.ok(r, `/live/rider/vendor-orders/${v.id}/payment`, 'POST', { amountPiasters: L.products[0].pricePiasters });
    assert.equal((await remove(o, { qty: 1 })).status, 409, 'not after the Rider paid the shop');
  });

  it('refuses after READY, once cancelled, on a sandbox order, and for anybody but the customer', async () => {
    const o = await place([[0, 2]]);
    await step(o, 'ACCEPTED'); await step(o, 'PREPARING'); await step(o, 'READY');
    const listed = (await L.ok(o.customer, '/live/customer/orders')).find(x => x.id === o.id);
    assert.equal(listed.vendorOrders[0].canRemoveItems, false);
    const ready = await remove(o, { qty: 1 });
    assert.equal(ready.status, 409); assert.match(ready.body.message, /ready or finished/);
    const c = await place([[0, 1], [1, 1]]);
    await L.ok(c.customer, `/live/orders/${c.id}/cancel`, 'POST', { reason: 'Synthetic change of mind' });
    assert.equal((await remove(c)).status, 409, 'a cancelled order');
    const other = await place([[0, 2]]), stranger = await L.user('CUSTOMER');
    assert.equal((await remove(other, { actor: stranger })).status, 404, 'another customer');
    assert.equal((await remove(other, { actor: L.merchantOf(L.branches[0].id) })).status, 403, 'the shop uses substitutions');
    assert.equal((await remove(other, { actor: L.admin })).status, 403);
    roads(true);
    const sandbox = await L.order(1);
    roads(false);
    const sv = await L.db.vendorOrder.findFirstOrThrow({ where: { orderId: sandbox.id }, include: { items: true } });
    assert.equal((await L.api(sandbox.customer, `/live/orders/${sandbox.id}/items/${sv.items[0].id}/removal`, 'POST', { expectedVersion: sv.version })).status, 404, 'a sandbox order');
    assert.equal((await remove(other, { version: 99 })).status, 409, 'a stale version');
  });

  it('the last item of the only shop cancels the whole order with the stock back, through the cancellation path', async () => {
    const o = await place([[0, 2]]), was = await stock(L.products[0].id);
    const r = await remove(o);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.orderStatus, 'CANCELLED'); assert.equal(r.body.toPayPiasters, 0);
    assert.equal(await stock(L.products[0].id), was + 2, 'restocked once, not again by the refusal');
    const row = await consistent(o);
    assert.equal(row.status, 'CANCELLED'); assert.equal(row.productsTotalPiasters, 0);
    assert.equal(await L.db.auditLog.count({ where: { entityId: r.body.vendorOrderId, action: 'LIVE_VENDOR_ORDER_REFUSED' } }), 1);
    assert.ok((await notices(o, 'ORDER_CANCELLATION')).length >= 1);
    const again = await L.ok(o.customer, `/customer/orders/${o.id}/reorder-preview`, 'POST', {});
    assert.deepEqual(again.lines.map(l => [l.productId, l.oldQty]), [[L.products[0].id, 2]], 'a cancelled order can be ordered again as it was, never as an empty page');
  });

  it('a pickup order: lines may go while preparing, but not the last one once the shop accepted', async () => {
    const service = async () => (await L.ok(superAdmin, '/admin/rollout')).regions.find(x => x.id === L.region.id).services.find(s => s.service === 'SHOP_PICKUP');
    await L.ok(superAdmin, `/admin/regions/${L.region.id}/services/SHOP_PICKUP`, 'PUT', { enabled: true, reason: 'Synthetic pickup', expectedVersion: (await service()).switch.version });
    const o = await place([[0, 3]], { fulfilment: 'PICKUP' });
    await step(o, 'ACCEPTED');
    assert.equal((await remove(o, { qty: 1 })).status, 201);
    const last = await remove(o, { qty: 2 });
    assert.equal(last.status, 409, 'that would be a cancellation the customer may not do alone');
    assert.match(last.body.message, /last item/);
    const row = await consistent(o);
    assert.equal(row.deliveryFeePiasters, 0); assert.equal(row.productsTotalPiasters, 2 * L.products[0].pricePiasters);
    await L.ok(superAdmin, `/admin/regions/${L.region.id}/services/SHOP_PICKUP`, 'PUT', { enabled: false, reason: 'Synthetic pickup off', expectedVersion: (await service()).switch.version });
  });

  it('the same key answers once, and a double tap with two keys removes only once', async () => {
    const o = await place([[0, 3], [1, 1]]), was = await stock(L.products[0].id);
    // One version for both: read apart, the second could already be the changed order, and so another request.
    const key = randomUUID(), { version } = await shopOf(o);
    const [a, b] = await Promise.all([remove(o, { qty: 1, key, version }), remove(o, { qty: 1, key, version })]);
    assert.deepEqual([a.status, b.status], [201, 201], JSON.stringify([a.body, b.body]));
    assert.deepEqual(a.body, b.body);
    assert.equal(await stock(L.products[0].id), was + 1);
    const v = await shopOf(o);
    const [c, d] = await Promise.all([remove(o, { qty: 1, version: v.version }), remove(o, { qty: 1, version: v.version })]);
    assert.deepEqual([c.status, d.status].sort(), [201, 409]);
    assert.equal(await stock(L.products[0].id), was + 2);
    assert.equal((await shopOf(o)).items[0].removedQty, 2);
    await consistent(o);
    assert.equal((await L.api(o.customer, `/live/orders/${o.id}/items/${v.items[0].id}/removal`, 'POST', { expectedVersion: (await shopOf(o)).version, qty: 1 }, key)).status, 409, 'a key reused for another request');
  });

  it('weighs for the Rider, and orders again, only what is left', async () => {
    const o = await place([[0, 3]]), again = async x => (await L.ok(x.customer, `/customer/orders/${x.id}/reorder-preview`, 'POST')).lines.map(l => [l.productId, l.oldQty]);
    assert.equal((await remove(o, { qty: 2 })).status, 201);
    assert.deepEqual(await again(o), [[L.products[0].id, 1]]);
    const two = await place([[0, 2], [1, 1]]); assert.equal((await remove(two)).status, 201);
    assert.deepEqual(await again(two), [[L.products[1].id, 1]], 'a line taken out whole is not ordered again');
    // This Rider can carry one unit of the three that were ordered.
    for (const status of ['ACCEPTED', 'PREPARING', 'READY']) await step(o, status);
    const [unit] = (await shopOf(o)).items, one = [unit.weightGramsSnapshot, unit.volumeCm3Snapshot], r = await L.rider();
    await L.db.rider.update({ where: { id: r.profileId }, data: { capacityWeightGrams: one[0], capacityVolumeCm3: one[1] } });
    await L.assign(o, r);
    const { plan } = await L.db.dispatchRoute.findUniqueOrThrow({ where: { riderId: r.profileId } });
    assert.deepEqual(plan.stops.map(s => [s.kind, s.weightGrams, s.volumeCm3]), [['PICKUP', ...one], ['DROPOFF', ...one]]);
  });

  it('a pending shop proposal on the line is closed by the removal', async () => {
    const o = await place([[0, 3], [1, 1]]);
    const v = await shopOf(o);
    await L.ok(L.merchantOf(v.branchId), `/vendor-orders/${v.id}/substitutions`, 'POST', { orderItemId: v.items[0].id, kind: 'REMOVE', keptQty: 1, expectedVersion: v.version });
    assert.equal(await L.db.substitutionProposal.count({ where: { orderItemId: v.items[0].id, status: 'PENDING' } }), 1);
    assert.equal((await remove(o)).status, 201);
    assert.equal(await L.db.substitutionProposal.count({ where: { orderItemId: v.items[0].id, status: 'PENDING' } }), 0);
    assert.equal(await L.db.substitutionProposal.count({ where: { orderItemId: v.items[0].id, status: 'CANCELLED' } }), 1);
    await consistent(o);
  });
});
