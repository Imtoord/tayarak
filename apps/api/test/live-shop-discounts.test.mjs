import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { RoadRouting } from '../dist/logistics/routing.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// Shop-funded product discounts on real cash orders (owner, 17 December 2026; docs/production/PROMOTIONS.md): the shop
// receives, and the Rider collects, the shop's goods minus the discount; the delivery fee and the commission stay as
// quoted; platform-funded and delivery-fee codes stay off real orders; a return refunds what the customer paid.
const rules = { LIVE_COD_MAX_ORDER_PIASTERS: '1000000', LIVE_COD_MAX_OPEN_ORDERS: '5', LIVE_COD_SHOP_ACCEPT_MINUTES: '10', LIVE_COD_WEEK_START: '6' };
const names = ['LIVE_COD_REGIONS', 'LOGISTICS_DISPATCH_ENABLED', 'PROMOTIONS_ACCOUNTING_APPROVED', 'LIVE_RETURN_WINDOW_HOURS', ...Object.keys(rules)];
const minute = 60_000, iso = offset => new Date(Date.now() + offset).toISOString();
let L, admin2, n = 0; const saved = {};
const code = () => `SHOP-${(++n).toString(36)}${randomUUID().slice(0, 5)}`.toUpperCase();

describe('Shop-funded discounts on real cash orders', { concurrency: false }, () => {
  before(async () => {
    for (const k of names) saved[k] = process.env[k];
    L = await openRecoveryLab({ vendors: 2 });
    L.app.get(RoadRouting).provider = { matrix: async (points, vehicle) => { const seconds = points.map(a => points.map(b => a.lat === b.lat && a.lng === b.lng ? 0 : 120)); return { seconds, meters: seconds.map(r => r.map(x => x * 8)), provider: 'test-roads', profile: `osrm-${vehicle.toLowerCase()}`, isMock: false, obtainedAt: Date.now() }; } };
    admin2 = await L.user('ADMIN', 'second admin'); await L.db.regionMembership.create({ data: { userId: admin2.id, regionId: L.region.id } });
    Object.assign(process.env, { LOGISTICS_DISPATCH_ENABLED: 'true', LIVE_COD_REGIONS: L.region.id, LIVE_RETURN_WINDOW_HOURS: '48' }, rules);
    delete process.env.PROMOTIONS_ACCOUNTING_APPROVED;
  }, { timeout: 180_000 });
  after(async () => { await L?.close(); for (const k of names) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; });

  /** An active promotion; a shop-funded one is accepted by its shop first. */
  async function promotion(overrides = {}) {
    const row = await L.ok(L.admin, '/admin/promotions', 'POST', { regionId: L.region.id, code: code(), kind: 'FIXED_GOODS', amountPiasters: 333, minGoodsPiasters: 0, startsAt: iso(-minute), endsAt: iso(60 * minute), perCustomerLimit: 5, totalLimit: 100, funding: 'PLATFORM', reason: 'Synthetic promotion', ...overrides });
    let version = row.version;
    if (row.funding === 'MERCHANT') version = (await L.ok(L.merchantOf(row.branchId), `/merchant/promotions/${row.id}/decision`, 'POST', { expectedVersion: version, accept: true })).version;
    return L.ok(admin2, `/admin/promotions/${row.id}/activate`, 'POST', { expectedVersion: version });
  }
  /** Two shops, two units each: shop A 2 × 1000, shop B 2 × 1001. */
  async function cart(customer) {
    let c = await L.ok(customer, '/cart', 'POST', { regionId: L.region.id });
    for (const p of L.products.slice(0, 2)) c = await L.ok(customer, `/cart/items/${p.id}`, 'PUT', { qty: 2, expectedVersion: c.version });
    const quote = await L.ok(customer, '/quotes', 'POST', { cartVersion: c.version, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic real destination', destinationLat: 27.009, destinationLng: 31.009, locationConsent: true });
    const stored = await L.db.deliveryQuote.findUniqueOrThrow({ where: { id: quote.id } });
    return { c, quote: { ...quote, feePiasters: stored.feePiasters, commissionPiasters: stored.commissionPiasters } };
  }
  const parts = id => L.db.vendorOrder.findMany({ where: { orderId: id }, orderBy: { id: 'asc' }, include: { items: { orderBy: { id: 'asc' } } } });
  async function ready(id) {
    for (const v of await parts(id)) {
      let version = v.version;
      for (const status of ['ACCEPTED', 'PREPARING', 'READY']) version = (await L.ok(L.merchantOf(v.branchId), `/vendor-orders/${v.id}/status`, 'PATCH', { status, expectedVersion: version, reason: 'Synthetic preparation' })).version;
    }
  }

  it('keeps every code off real orders while the setting is unset', async () => {
    const shopCode = await promotion({ funding: 'MERCHANT', branchId: L.branches[0].id });
    const customer = await L.user('CUSTOMER'), { c, quote } = await cart(customer);
    const r = await L.api(customer, '/live/orders', 'POST', { cartVersion: c.version, quoteId: quote.id, promotionCode: shopCode.code });
    assert.equal(r.status, 409); assert.match(r.body.message, /not enabled for real orders/);
    assert.equal((await L.ok(customer, `/live/regions/${L.region.id}/status`)).promotionCodes, false);
    assert.equal((await L.ok(customer, '/customer/cart/promotion-preview', 'POST', { code: shopCode.code, live: true })).reason, 'NOT_FOR_REAL_ORDERS');
  });

  it('refuses a platform-funded or a delivery-fee code on a real order, and changes nothing', async () => {
    process.env.PROMOTIONS_ACCOUNTING_APPROVED = 'true';
    const customer = await L.user('CUSTOMER'), { c, quote } = await cart(customer);
    const stock = (await L.db.product.findUniqueOrThrow({ where: { id: L.products[0].id } })).stockQuantity;
    for (const p of [await promotion(), await promotion({ kind: 'DELIVERY_FEE', amountPiasters: 200, funding: 'MERCHANT', branchId: L.branches[0].id })]) {
      const shown = await L.ok(customer, '/customer/cart/promotion-preview', 'POST', { code: p.code, live: true });
      assert.deepEqual([shown.eligible, shown.reason], [false, 'NOT_FOR_REAL_ORDERS']);
      assert.equal((await L.ok(customer, '/customer/cart/promotion-preview', 'POST', { code: p.code })).realOrdersEnabled, false, 'the sandbox preview says it is not for real orders');
      const r = await L.api(customer, '/live/orders', 'POST', { cartVersion: c.version, quoteId: quote.id, promotionCode: p.code });
      assert.equal(r.status, 409); assert.equal(r.body.reason, 'NOT_FOR_REAL_ORDERS');
      assert.equal((await L.db.promotion.findUniqueOrThrow({ where: { id: p.id } })).redeemedCount, 0, 'the use was rolled back');
    }
    assert.equal(await L.db.order.count({ where: { customerId: customer.id } }), 0);
    assert.equal((await L.db.product.findUniqueOrThrow({ where: { id: L.products[0].id } })).stockQuantity, stock);
  });

  it('runs a two-shop order with one shop’s discount: the shop gets less, the Rider collects less, fee and commission unchanged', async () => {
    process.env.PROMOTIONS_ACCOUNTING_APPROVED = 'true';
    const p = await promotion({ funding: 'MERCHANT', branchId: L.branches[0].id });
    const customer = await L.user('CUSTOMER'), { c, quote } = await cart(customer);
    assert.equal((await L.ok(customer, `/live/regions/${L.region.id}/status`)).promotionCodes, true);
    const shown = await L.ok(customer, '/customer/cart/promotion-preview', 'POST', { code: p.code, quoteId: quote.id, live: true });
    assert.deepEqual([shown.eligible, shown.goodsDiscountPiasters, shown.deliveryDiscountPiasters, shown.realOrdersEnabled], [true, 333, 0, true]);
    const o = await L.ok(customer, '/live/orders', 'POST', { cartVersion: c.version, quoteId: quote.id, promotionCode: p.code });
    assert.equal(o.promotion.payablePiasters, 4002 + quote.feePiasters - 333);
    const [a, b] = await parts(o.id);
    assert.deepEqual([a.branchId, a.itemTotalPiasters, a.shopDiscountPiasters, b.itemTotalPiasters, b.shopDiscountPiasters], [L.branches[0].id, 2000, 333, 2002, 0]);
    const stored = await L.db.order.findUniqueOrThrow({ where: { id: o.id } });
    assert.deepEqual([stored.productsTotalPiasters, stored.goodsDiscountPiasters, stored.deliveryFeePiasters, stored.commissionPiasters], [4002, 333, quote.feePiasters, quote.commissionPiasters], 'goods principal, fee and commission as quoted');
    assert.equal((await L.ok(customer, '/live/customer/orders')).find(x => x.id === o.id).toPayPiasters, 4002 - 333 + quote.feePiasters);
    assert.equal((await L.ok(customer, '/orders')).items.find(x => x.id === o.id).totalPiasters, 4002 - 333 + quote.feePiasters, 'the list shows the same amount');
    await ready(o.id);
    const r = await L.rider();
    await L.ok(L.admin, `/admin/dispatch/orders/${o.id}/match`, 'POST', { reason: 'Synthetic matching' });
    assert.equal((await L.ok(r, '/rider/self')).offers.find(f => f.job.orderId === o.id).cashNeededPiasters, 1667 + 2002, 'the offer names the cash the shops really take');
    await L.assign(o, r);
    const mine = (await L.ok(r, '/live/rider/orders')).find(x => x.id === o.id);
    assert.deepEqual(mine.vendorOrders.map(v => [v.itemTotalPiasters, v.shopDiscountPiasters, v.cashPiasters]), [[2000, 333, 1667], [2002, 0, 2002]]);
    assert.equal((await L.api(r, `/live/rider/vendor-orders/${a.id}/payment`, 'POST', { amountPiasters: 2000 })).status, 409, 'not the list price');
    await L.ok(r, `/live/rider/vendor-orders/${a.id}/payment`, 'POST', { amountPiasters: 1667 });
    await L.ok(r, `/live/rider/vendor-orders/${b.id}/payment`, 'POST', { amountPiasters: 2002 });
    const shopView = await L.ok(L.merchantOf(a.branchId), `/live/vendor-orders/${a.id}`);
    assert.deepEqual([shopView.goodsPiasters, shopView.shopDiscountPiasters, shopView.toReceivePiasters, shopView.payment.amountPiasters], [2000, 333, 1667, 1667]);
    assert.equal((await L.ok(r, '/live/rider/orders')).find(x => x.id === o.id).toCollectPiasters, 3669 + quote.feePiasters);
    assert.equal((await L.api(r, `/live/rider/orders/${o.id}/delivery`, 'POST', { goodsPiasters: 4002, feePiasters: quote.feePiasters })).status, 409, 'not the list price');
    await L.ok(r, `/live/rider/orders/${o.id}/delivery`, 'POST', { goodsPiasters: 3669, feePiasters: quote.feePiasters });
    const rows = await L.db.cashLedgerEntry.findMany({ where: { orderId: o.id }, orderBy: [{ kind: 'asc' }, { vendorOrderId: 'asc' }] });
    const by = kind => rows.filter(x => x.kind === kind).map(x => x.amountPiasters);
    assert.deepEqual(by('MERCHANT_GOODS_PAYMENT').sort(), [1667, 2002]);
    assert.deepEqual(by('CUSTOMER_GOODS_COLLECTION').sort(), [1667, 2002], 'collected exactly what was paid to each shop');
    assert.deepEqual(by('CUSTOMER_FEE_COLLECTION'), [quote.feePiasters]);
    assert.deepEqual(by('RIDER_COMMISSION_ACCRUAL'), quote.commissionPiasters ? [quote.commissionPiasters] : []);
    // Returns refund what the customer paid for the goods, cumulatively: everything back is exactly 1667.
    const line = a.items[0];
    const first = await L.ok(customer, `/live/orders/${o.id}/returns`, 'POST', { vendorOrderId: a.id, items: [{ orderItemId: line.id, qty: 1 }], reason: 'DAMAGED' });
    assert.equal(first.goodsPiasters, 833, 'floor(1000 × 1667 / 2000)');
    await L.ok(L.support, `/live/returns/${first.id}/decision`, 'POST', { approve: true, note: 'Synthetic approval', expectedVersion: 1 });
    await L.ok(L.merchantOf(a.branchId), `/live/returns/${first.id}/received`, 'POST', { expectedVersion: 2, restock: true });
    const second = await L.ok(customer, `/live/orders/${o.id}/returns`, 'POST', { vendorOrderId: a.id, items: [{ orderItemId: line.id, qty: 1 }], reason: 'DAMAGED' });
    assert.equal(first.goodsPiasters + second.goodsPiasters, 1667);
  });

  it('leaves the Rider something to pay a shop whose discount covers its goods, so the order can still leave the shop', async () => {
    process.env.PROMOTIONS_ACCOUNTING_APPROVED = 'true';
    const all = await promotion({ funding: 'MERCHANT', branchId: L.branches[0].id, amountPiasters: 2000 }), most = await promotion({ funding: 'MERCHANT', branchId: L.branches[0].id, amountPiasters: 1500 });
    const place = async p => {
      const customer = await L.user('CUSTOMER'), { c, quote } = await cart(customer);
      const shown = await L.ok(customer, '/customer/cart/promotion-preview', 'POST', { code: p.code, quoteId: quote.id, live: true });
      const o = await L.ok(customer, '/live/orders', 'POST', { cartVersion: c.version, quoteId: quote.id, promotionCode: p.code });
      assert.equal(o.promotion.goodsDiscountPiasters, shown.goodsDiscountPiasters, 'the order takes what the cart showed');
      return { customer, quote, o, shown };
    };
    // The whole basket of the shop is off: one piaster stays.
    const first = await place(all); assert.equal(first.shown.goodsDiscountPiasters, 1999);
    // Two units with 1500 off, and one of them is missing: 1000 of goods are left, and the discount follows below them.
    const second = await place(most); assert.equal(second.shown.goodsDiscountPiasters, 1500);
    const [part] = await parts(second.o.id), shop = L.merchantOf(part.branchId);
    const { version } = await L.ok(shop, `/vendor-orders/${part.id}/status`, 'PATCH', { status: 'ACCEPTED', expectedVersion: part.version, reason: 'Synthetic preparation' });
    await L.ok(shop, `/vendor-orders/${part.id}/substitutions`, 'POST', { orderItemId: part.items[0].id, kind: 'REMOVE', keptQty: 1, expectedVersion: version, reason: 'Synthetic: one is missing' });
    const asked = (await L.ok(second.customer, `/orders/${second.o.id}/substitutions`)).substitutions.find(p => p.needsCustomer);
    await L.ok(second.customer, `/substitutions/${asked.id}/decision`, 'POST', { approve: true, expectedVersion: asked.version });
    const shrunk = (await parts(second.o.id))[0]; assert.deepEqual([shrunk.itemTotalPiasters, shrunk.shopDiscountPiasters], [1000, 999]);
    assert.equal((await L.db.order.findUniqueOrThrow({ where: { id: second.o.id } })).goodsDiscountPiasters, 999);
    await ready(first.o.id);
    const r = await L.rider(); await L.assign(first.o, r);
    for (const v of (await L.ok(r, '/live/rider/orders')).find(x => x.id === first.o.id).vendorOrders) await L.ok(r, `/live/rider/vendor-orders/${v.id}/payment`, 'POST', { amountPiasters: v.cashPiasters });
    const due = (await L.ok(r, '/live/rider/orders')).find(x => x.id === first.o.id); assert.equal(due.toCollectPiasters, 1 + 2002 + first.quote.feePiasters);
    await L.ok(r, `/live/rider/orders/${first.o.id}/delivery`, 'POST', { goodsPiasters: 2003, feePiasters: first.quote.feePiasters });
  });

  it('never lets a shop discount exceed its goods (database check)', async () => {
    const v = await L.db.vendorOrder.findFirstOrThrow({ where: { shopDiscountPiasters: { gt: 0 } } });
    await assert.rejects(L.db.vendorOrder.update({ where: { id: v.id }, data: { shopDiscountPiasters: v.itemTotalPiasters + 1 } }), /VendorOrder_shop_discount_valid/);
    await assert.rejects(L.db.vendorOrder.update({ where: { id: v.id }, data: { shopDiscountPiasters: -1 } }), /VendorOrder_shop_discount_valid/);
  });
});
