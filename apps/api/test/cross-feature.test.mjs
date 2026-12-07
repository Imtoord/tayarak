// V4 phase 2: features working together on one real cash-on-delivery order, synthetic data only.
// A scheduled order holding stock, a missing-item removal by the shop, then the customer's cancellation:
// stock comes back exactly once, the slot is freed, the totals agree at every step, and repeats change nothing.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { RoadRouting } from '../dist/logistics/routing.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

const settings = {
  SCHEDULED_SLOT_MINUTES: '60', SCHEDULED_MAX_DAYS_AHEAD: '2', SCHEDULED_SLOT_CAPACITY: '2', SCHEDULED_HOLD_STOCK: 'true', SCHEDULED_DISPATCH_LEAD_MINUTES: '30',
  LIVE_COD_MAX_ORDER_PIASTERS: '1000000', LIVE_COD_MAX_OPEN_ORDERS: '5', LIVE_COD_SHOP_ACCEPT_MINUTES: '10', LIVE_COD_WEEK_START: '6', LOGISTICS_DISPATCH_ENABLED: 'true',
};
let L;
const saved = {};
const stock = id => L.db.product.findUniqueOrThrow({ where: { id } }).then(p => p.stockQuantity);

describe('Scheduled order, substitution and cancellation together', { concurrency: false }, () => {
  before(async () => {
    for (const n of [...Object.keys(settings), 'LIVE_COD_REGIONS']) saved[n] = process.env[n];
    L = await openRecoveryLab({ vendors: 2 });
    Object.assign(process.env, settings, { LIVE_COD_REGIONS: L.region.id });
    L.app.get(RoadRouting).provider = { matrix: async points => { const seconds = points.map(a => points.map(b => a.lat === b.lat && a.lng === b.lng ? 0 : 120)); return { seconds, meters: seconds.map(r => r.map(n => n * 8)), provider: 'test-roads', profile: 'test', isMock: false, obtainedAt: Date.now() }; } };
  }, { timeout: 180_000 });
  after(async () => { await L?.close(); for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v; });

  it('returns stock once, frees the slot and keeps every total consistent', async () => {
    const product = L.products[0], start = await stock(product.id);
    const customer = await L.user('CUSTOMER');
    let cart = await L.ok(customer, '/cart', 'POST', { regionId: L.region.id });
    cart = await L.ok(customer, `/cart/items/${product.id}`, 'PUT', { qty: 3, expectedVersion: cart.version });
    const quote = await L.ok(customer, '/quotes', 'POST', { cartVersion: cart.version, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic destination', destinationLat: 27.009, destinationLng: 31.009, locationConsent: true });
    const slot = (await L.ok(customer, '/customer/cart/slots')).slots.find(s => s.available).startsAt;
    const placed = await L.ok(customer, '/live/orders', 'POST', { cartVersion: cart.version, quoteId: quote.id, scheduledFor: slot, substitutionPreference: 'REMOVE_MISSING' });
    const taken = async () => (await L.db.scheduledSlot.findUnique({ where: { regionId_startsAt: { regionId: L.region.id, startsAt: new Date(slot) } } }))?.taken ?? 0;
    assert.equal(await stock(product.id), start - 3, 'the slot holds the stock');
    assert.equal(await taken(), 1);

    // The shop has only one: a removal applies at once under REMOVE_MISSING, and gives back two units once.
    let shop = await L.db.vendorOrder.findFirstOrThrow({ where: { orderId: placed.id }, include: { items: true } });
    const merchant = L.merchantOf(shop.branchId), key = randomUUID();
    const body = { orderItemId: shop.items[0].id, kind: 'REMOVE', keptQty: 1, expectedVersion: shop.version, reason: 'Synthetic: only one left' };
    const removed = await L.api(merchant, `/vendor-orders/${shop.id}/substitutions`, 'POST', body, key);
    assert.equal(removed.status, 201, JSON.stringify(removed.body));
    assert.equal((await L.api(merchant, `/vendor-orders/${shop.id}/substitutions`, 'POST', body, key)).status, 201, 'a replay is answered, not applied again');
    assert.equal(await stock(product.id), start - 1);
    const order = await L.db.order.findUniqueOrThrow({ where: { id: placed.id }, include: { vendorOrders: { include: { items: true } } } });
    shop = order.vendorOrders[0];
    assert.equal(shop.itemTotalPiasters, product.pricePiasters, 'the shop total is what is left');
    assert.equal(order.productsTotalPiasters, shop.itemTotalPiasters, 'the order total is its shops');
    const mine = (await L.ok(customer, '/live/customer/orders')).find(o => o.id === placed.id);
    assert.equal(mine.toPayPiasters, product.pricePiasters + order.deliveryFeePiasters, 'the customer pays the new goods total plus the unchanged fee');

    // The customer cancels before any pickup: the last unit comes back once and the slot is freed.
    const cancelKey = randomUUID();
    const cancelled = await L.api(customer, `/live/orders/${placed.id}/cancel`, 'POST', { reason: 'Synthetic change of plan' }, cancelKey);
    assert.equal(cancelled.status, 201, JSON.stringify(cancelled.body));
    assert.equal((await L.api(customer, `/live/orders/${placed.id}/cancel`, 'POST', { reason: 'Synthetic change of plan' }, cancelKey)).status, 201, 'a replay is answered');
    assert.equal((await L.api(customer, `/live/orders/${placed.id}/cancel`, 'POST', { reason: 'Again' })).status, 409, 'a new request on a finished order is refused');
    assert.equal(await stock(product.id), start, 'every unit is back, none twice');
    assert.equal((await L.db.order.findUniqueOrThrow({ where: { id: placed.id } })).status, 'CANCELLED');
    assert.equal(await taken(), 0, 'the slot is free again');
    assert.equal(await L.db.cashLedgerEntry.count({ where: { orderId: placed.id } }), 0, 'no money row for an order nobody paid for');
  });
});
