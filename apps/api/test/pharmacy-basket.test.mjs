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
const mockRoads = () => { L.app.get(RoadRouting).provider = { matrix: async (points, vehicle) => { const seconds = points.map(a => points.map(b => a.lat === b.lat && a.lng === b.lng ? 0 : 120)); return { seconds, meters: seconds.map(r => r.map(n => n * 8)), provider: 'SYNTHETIC_RECOVERY_NOT_ROADS', profile: `test-${vehicle.toLowerCase()}`, isMock: true, obtainedAt: Date.now() }; } }; };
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

  it('places one sandbox order and one rider for the shop and the pharmacy together', async () => {
    mockRoads();
    const buyer = await L.user('CUSTOMER', 'sandbox rider');
    let cart = await L.ok(buyer, '/cart', 'POST', { regionId: L.region.id });
    cart = await L.ok(buyer, `/cart/items/${L.products[0].id}`, 'PUT', { qty: 1, expectedVersion: cart.version });
    const thread = await L.db.conversation.create({ data: { customerId: buyer.id, vendorId: pharmacy.vendor.id, regionId: L.region.id } });
    const issued = await invoice(pharmacist, thread.id);
    const redeemed = await L.ok(buyer, '/pharmacy/invoices/redeem', 'POST', { code: issued.code });
    const quote = await L.ok(buyer, '/customer/sandbox-journey/quotes', 'POST', { cartVersion: redeemed.cartVersion, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic mixed destination', destinationLat: 27.009, destinationLng: 31.009, locationConsent: true });
    assert.equal(quote.productsTotalPiasters, L.products[0].pricePiasters + 9000);
    const review = await L.ok(buyer, `/customer/sandbox-journey/checkout-review?quoteId=${quote.id}`);
    // The review names both merchants, and one fee covers the whole route: the pharmacy is a stop on it.
    assert.deepEqual(review.branches.map(b => b.branchId).sort(), [L.products[0].branchId, pharmacy.branch.id].sort());
    assert.equal(review.quote.deliveryFeePiasters, quote.deliveryFeePiasters);
    assert.equal(review.quote.grandTotalPiasters, quote.grandTotalPiasters);
    // The pharmacy's goods are never funded through the platform: that leg asks for no funding direction.
    assert.deepEqual(review.branches.filter(b => b.funded).map(b => b.branchId), [L.products[0].branchId]);
    assert.equal(review.branches.find(b => b.branchId === pharmacy.branch.id).funded, false);
    const created = await L.ok(buyer, '/customer/sandbox-journey/checkout', 'POST', { cartVersion: redeemed.cartVersion, quoteId: quote.id, reviewVersion: review.reviewVersion, termsVersion: review.termsVersion, consent: true, branches: review.branches.filter(b => b.funded).map(b => ({ branchId: b.branchId, mode: 'CUSTOMER_DIRECT', rail: 'SANDBOX_MANUAL', expectedGoodsPiasters: b.goodsPiasters })) });
    const order = await L.db.order.findUniqueOrThrow({ where: { id: created.id }, include: { vendorOrders: true } });
    assert.equal(order.vendorOrders.length, 2, 'one order, two sellers');
    assert.equal(order.deliveryFeePiasters, quote.deliveryFeePiasters, 'one delivery fee over the whole route');
    // Both sellers prepare: the shop through its own staff, the pharmacy through its pharmacist.
    for (const child of await L.db.vendorOrder.findMany({ where: { orderId: order.id } })) {
      const actor = child.branchId === pharmacy.branch.id ? pharmacist : L.merchantOf(child.branchId);
      let version = child.version;
      for (const status of ['ACCEPTED', 'PREPARING', 'READY']) version = (await L.ok(actor, `/vendor-orders/${child.id}/status`, 'PATCH', { status, expectedVersion: version, reason: 'Synthetic preparation' })).version;
    }
    const rider = await L.rider();
    await L.assign({ id: order.id }, rider);
    const assignment = await L.db.dispatchAssignment.findFirstOrThrow({ where: { orderId: order.id, active: true }, include: { route: true } });
    const stops = assignment.route.plan.stops.filter(s => s.kind === 'PICKUP');
    // The route keys a stop by the vendor order it collects, so both sellers appear once on the same route.
    assert.deepEqual(stops.map(s => s.vendorOrderId).sort(), order.vendorOrders.map(v => v.id).sort(), 'the one rider collects from the shop and the pharmacy');
    assert.equal(await L.db.dispatchAssignment.count({ where: { orderId: order.id, active: true } }), 1, 'one rider carries both');
  });

  it('refuses a quote taken before the code, so the fee cannot grow quietly at checkout', async () => {
    mockRoads();
    const buyer = await L.user('CUSTOMER', 'stale quote');
    let cart = await L.ok(buyer, '/cart', 'POST', { regionId: L.region.id });
    cart = await L.ok(buyer, `/cart/items/${L.products[0].id}`, 'PUT', { qty: 1, expectedVersion: cart.version });
    const thread = await L.db.conversation.create({ data: { customerId: buyer.id, vendorId: pharmacy.vendor.id, regionId: L.region.id } });
    const before = await L.ok(buyer, '/customer/sandbox-journey/quotes', 'POST', { cartVersion: cart.version, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic stale destination', destinationLat: 27.009, destinationLng: 31.009, locationConsent: true });
    const issued = await invoice(pharmacist, thread.id);
    const redeemed = await L.ok(buyer, '/pharmacy/invoices/redeem', 'POST', { code: issued.code });
    const refused = await L.api(buyer, '/customer/sandbox-journey/checkout', 'POST', { cartVersion: redeemed.cartVersion, quoteId: before.id, reviewVersion: 'SANDBOX_CHECKOUT_REVIEW_V1', termsVersion: 1, consent: true, branches: [] });
    assert.ok([409, 400].includes(refused.status), `a quote from before the code cannot be used: ${refused.status}`);
  });
});

describe('The pharmacy list a customer finds', { concurrency: false }, () => {
  let lab, thread, pharmacistUser, pharmacyBranch;
  before(async () => { lab = await openRecoveryLab({ vendors: 1 }); }, { timeout: 240_000 });
  after(async () => { await lab?.close(); });

  it('names the pharmacies that serve the area and leaves the catalogue alone', async () => {
    const buyer = await lab.user('CUSTOMER', 'pharmacy finder');
    await lab.ok(buyer, '/cart', 'POST', { regionId: lab.region.id });
    const vendor = await lab.db.vendor.create({ data: { name: 'صيدلية قريبة', category: 'PHARMACY' } });
    pharmacyBranch = await lab.db.vendorBranch.create({ data: { vendorId: vendor.id, regionId: lab.region.id, label: 'فرع الشارع', addressText: 'شارع الجامعة', latitude: 27.005, longitude: 31.005, readyInSeconds: 0 } });
    const listed = await lab.ok(buyer, '/pharmacies');
    assert.equal(listed.regionId, lab.region.id);
    assert.deepEqual(listed.pharmacies.map(p => p.branchId), [pharmacyBranch.id], 'the pharmacy is there');
    assert.equal(listed.pharmacies[0].name, 'صيدلية قريبة');
    assert.equal(typeof listed.pharmacies[0].openNow, 'boolean');
    // The shop catalogue is untouched: a pharmacy is not a shop, so the branches list for the region has only the shop.
    const shops = await lab.ok(buyer, `/catalog/branches?regionId=${lab.region.id}`);
    const listed2 = shops.items ?? shops.branches ?? [];
    assert.ok(!listed2.some(s => (s.id ?? s.branchId) === pharmacyBranch.id), 'a pharmacy is not in the shop list');
  });

  it('gives nothing to a customer with no area yet', async () => {
    const stranger = await lab.user('CUSTOMER', 'no area');
    const listed = await lab.ok(stranger, '/pharmacies');
    assert.deepEqual(listed.pharmacies, []);
  });
});
