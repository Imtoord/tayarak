import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { RoadRouting } from '../dist/logistics/routing.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// A pharmacy's invoice lines join the customer's own basket (owner decision, 13 December 2026): one order, one rider,
// one delivery fee over the whole route. The pharmacy is the seller and the platform carries and delivers.
const rules = { LIVE_COD_MAX_ORDER_PIASTERS: '1000000', LIVE_COD_MAX_OPEN_ORDERS: '5', LIVE_COD_SHOP_ACCEPT_MINUTES: '10', LIVE_COD_WEEK_START: '6' };
const names = ['LIVE_COD_REGIONS', 'LOGISTICS_DISPATCH_ENABLED', ...Object.keys(rules)];
let L, saved = {}, pharmacy, pharmacist, conversation, secondRegion, secondPharmacy, secondConversation, customer;
const roads = () => { L.app.get(RoadRouting).provider = { matrix: async (points, vehicle) => { const seconds = points.map(a => points.map(b => a.lat === b.lat && a.lng === b.lng ? 0 : 120)); return { seconds, meters: seconds.map(r => r.map(n => n * 8)), provider: 'SYNTHETIC_NOT_ROADS', profile: `osrm-${vehicle.toLowerCase()}`, isMock: false, obtainedAt: Date.now() }; } }; };

async function openPharmacy(region) {
  const vendor = await L.db.vendor.create({ data: { name: 'Synthetic pharmacy ' + randomUUID().slice(0, 6), category: 'PHARMACY' } });
  const branch = await L.db.vendorBranch.create({ data: { vendorId: vendor.id, regionId: region.id, label: 'Synthetic pharmacy counter', addressText: 'Synthetic pharmacy address', latitude: 27.004, longitude: 31.004, readyInSeconds: 0 } });
  const member = await L.user('MERCHANT', 'pharmacist');
  await L.db.branchMembership.create({ data: { userId: member.id, branchId: branch.id } });
  return { vendor, branch, member };
}

describe('A basket that carries a pharmacy invoice', { concurrency: false }, () => {
  before(async () => {
    for (const n of names) saved[n] = process.env[n];
    L = await openRecoveryLab({ vendors: 2 });
    roads();
    Object.assign(process.env, { LOGISTICS_DISPATCH_ENABLED: 'true', LIVE_COD_REGIONS: L.region.id }, rules);
    pharmacy = await openPharmacy(L.region); pharmacist = pharmacy.member;
    customer = await L.user('CUSTOMER', 'pharmacy customer');
    conversation = await L.db.conversation.create({ data: { customerId: customer.id, vendorId: pharmacy.vendor.id, regionId: L.region.id } });
    secondRegion = await L.db.region.create({ data: { slug: 'pharmacy-elsewhere-' + randomUUID(), name: 'Synthetic other region' } });
    secondPharmacy = await openPharmacy(secondRegion);
    secondConversation = await L.db.conversation.create({ data: { customerId: customer.id, vendorId: secondPharmacy.vendor.id, regionId: secondRegion.id } });
  }, { timeout: 240_000 });
  after(async () => { await L?.close(); for (const n of names) if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; });

  const items = [{ name: 'Synthetic medicine', qty: 2, unitPricePiasters: 4500 }];
  const invoice = (actor, id, body = { items, needsPrescription: false }) => L.ok(actor, `/pharmacy/invoices/${id}`, 'POST', body);

  it('prices the pharmacy leg from the invoice, on the same route as the shop', async () => {
    let cart = await L.ok(customer, '/cart', 'POST', { regionId: L.region.id });
    cart = await L.ok(customer, `/cart/items/${L.products[0].id}`, 'PUT', { qty: 1, expectedVersion: cart.version });
    const issued = await invoice(pharmacist, conversation.id);
    const redeemed = await L.ok(customer, '/pharmacy/invoices/redeem', 'POST', { code: issued.code });
    assert.equal(redeemed.totalPiasters, 9000);
    assert.equal(redeemed.cartVersion, cart.version + 1, 'redeeming moves the basket version');

    const quote = await L.ok(customer, '/quotes', 'POST', { cartVersion: redeemed.cartVersion, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic mixed destination', destinationLat: 27.009, destinationLng: 31.009, locationConsent: true });
    assert.equal(quote.productsTotalPiasters, L.products[0].pricePiasters + 9000, 'the quote prices the invoice lines at the pharmacy prices');
    const stops = (await L.db.deliveryQuote.findUniqueOrThrow({ where: { id: quote.id } })).snapshot.plan.stops;
    assert.deepEqual(stops.filter(s => s.kind === 'PICKUP').map(s => s.key).sort(), [pharmacy.branch.id, L.products[0].branchId].sort(), 'the pharmacy branch is a pickup stop like the shop');

    const order = await L.ok(customer, '/live/orders', 'POST', { cartVersion: redeemed.cartVersion, quoteId: quote.id });
    assert.equal(order.productsTotalPiasters, quote.productsTotalPiasters);
    const children = await L.db.vendorOrder.findMany({ where: { orderId: order.id }, include: { items: true } });
    assert.equal(children.length, 2, 'one order, two sellers');
    const leg = children.find(v => v.branchId === pharmacy.branch.id);
    assert.ok(leg, 'the pharmacy is a seller on this order');
    assert.equal(leg.itemTotalPiasters, 9000);
    assert.deepEqual(leg.items.map(i => ({ product: i.productId, name: i.productNameSnapshot, qty: i.qty, total: i.totalPiasters })), [{ product: null, name: 'Synthetic medicine', qty: 2, total: 9000 }], 'the invoice line is kept in the pharmacy words, with no catalogue product behind it');
  });

  it('leaves a catalogue-only basket exactly as it was', async () => {
    const customer = await L.user('CUSTOMER', 'catalogue only');
    let cart = await L.ok(customer, '/cart', 'POST', { regionId: L.region.id });
    cart = await L.ok(customer, `/cart/items/${L.products[1].id}`, 'PUT', { qty: 1, expectedVersion: cart.version });
    const quote = await L.ok(customer, '/quotes', 'POST', { cartVersion: cart.version, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic catalogue destination', destinationLat: 27.009, destinationLng: 31.009, locationConsent: true });
    assert.equal(quote.productsTotalPiasters, L.products[1].pricePiasters);
    const order = await L.ok(customer, '/live/orders', 'POST', { cartVersion: cart.version, quoteId: quote.id });
    assert.equal((await L.db.vendorOrder.count({ where: { orderId: order.id } })), 1);
  });

  it('refuses a code whose pharmacy cannot deliver to the basket region', async () => {
    const issued = await invoice(secondPharmacy.member, secondConversation.id);
    const refused = await L.api(customer, '/pharmacy/invoices/redeem', 'POST', { code: issued.code });
    assert.equal(refused.status, 409, 'the code is refused at redemption, not accepted and then failing at checkout');
    assert.equal(await L.db.cartInvoiceLine.count({ where: { invoiceId: issued.id } }), 0, 'nothing entered the basket');
  });

  it('will not issue a code without a prescription when the pharmacy says one is needed', async () => {
    const refused = await L.api(pharmacist, `/pharmacy/invoices/${conversation.id}`, 'POST', { items, needsPrescription: true });
    assert.equal(refused.status, 400);
  });
});
