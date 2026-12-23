import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { RoadRouting } from '../dist/logistics/routing.js';
import { discountFor, percentOf } from '../dist/promotions/math.js';
import { promotionsProblems } from '../dist/promotions/gate.js';
import { ConfigError, loadConfig } from '../dist/config.js';
import { claimPromotion, releasePromotion } from '../dist/promotions/promotions.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// F10.6 coupons and promotions, end to end through the public API in an owned synthetic schema.
const minute = 60_000;
const iso = offset => new Date(Date.now() + offset).toISOString();
let L, admin2, admin3, far, farAdmin, finance, n = 0;
const code = prefix => `${prefix}-${(++n).toString(36)}${randomUUID().slice(0, 6)}`.toUpperCase();
const definition = (overrides = {}) => ({ regionId: L.region.id, code: code('P'), kind: 'FIXED_GOODS', amountPiasters: 300, minGoodsPiasters: 0, startsAt: iso(-minute), endsAt: iso(60 * minute), perCustomerLimit: 1, totalLimit: 100, funding: 'PLATFORM', reason: 'Synthetic promotion', ...overrides });
const draft = async (overrides = {}, by = L.admin) => L.ok(by, '/admin/promotions', 'POST', definition(overrides));
const activate = (row, by = admin2) => L.api(by, `/admin/promotions/${row.id}/activate`, 'POST', { expectedVersion: row.version });
const active = async (overrides = {}) => { const row = await draft(overrides); const r = await activate(row); assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body; };
const stored = id => L.db.promotion.findUniqueOrThrow({ where: { id } });
async function cartOf(customer, products = [L.products[0]], qty = 1) {
  let cart = await L.ok(customer, '/cart', 'POST', { regionId: L.region.id });
  for (const p of products) cart = await L.ok(customer, `/cart/items/${p.id}`, 'PUT', { qty, expectedVersion: cart.version });
  return cart;
}
const preview = (customer, body) => L.api(customer, '/customer/cart/promotion-preview', 'POST', body);
/** A sandbox order without a quote (no delivery fee). */
const simple = (customer, cart, promotionCode, key) => L.api(customer, '/orders', 'POST', { cartVersion: cart.version, destinationText: 'Synthetic promo destination', destinationLat: 27.008, destinationLng: 31.008, ...(promotionCode ? { promotionCode } : {}) }, key);
/** The full synthetic checkout: a mock quote, the review and the funded order. */
async function checkout(customer, products, promotionCode, key) {
  const cart = await cartOf(customer, products);
  const quote = await L.ok(customer, '/customer/sandbox-journey/quotes', 'POST', { cartVersion: cart.version, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic destination', destinationLat: 27.008, destinationLng: 31.008, locationConsent: true });
  const review = await L.ok(customer, `/customer/sandbox-journey/checkout-review?quoteId=${quote.id}`);
  const body = { cartVersion: cart.version, quoteId: quote.id, reviewVersion: review.reviewVersion, termsVersion: review.termsVersion, consent: true, branches: review.branches.map(b => ({ branchId: b.branchId, mode: 'CUSTOMER_DIRECT', rail: 'SANDBOX_MANUAL', expectedGoodsPiasters: b.goodsPiasters })), ...(promotionCode ? { promotionCode } : {}) };
  return { cart, quote, response: await L.api(customer, '/customer/sandbox-journey/checkout', 'POST', body, key) };
}

describe('Coupons and promotions', { concurrency: false }, () => {
  before(async () => {
    L = await openRecoveryLab({ vendors: 3 });
    admin2 = await L.user('ADMIN', 'second admin'); admin3 = await L.user('ADMIN', 'third admin'); finance = await L.user('FINANCE');
    for (const row of [admin2, admin3, finance]) await L.db.regionMembership.create({ data: { userId: row.id, regionId: L.region.id } });
    far = await L.db.region.create({ data: { slug: `promo-far-${randomUUID()}`, name: 'Synthetic far region' } });
    farAdmin = await L.user('ADMIN', 'far admin'); await L.db.regionMembership.create({ data: { userId: farAdmin.id, regionId: far.id } });
  }, { timeout: 180_000 });
  after(async () => { await L?.close(); });

  it('computes each kind in integer piasters, rounding down, within its caps', () => {
    assert.equal(percentOf(1001, 1250), 125, 'floor(125.125)');
    assert.deepEqual(discountFor({ kind: 'FIXED_GOODS', amountPiasters: 300, percentBps: null, maxDiscountPiasters: null }, 1000, null), { goodsDiscountPiasters: 300, deliveryDiscountPiasters: 0, deliveryNeedsQuote: false });
    assert.equal(discountFor({ kind: 'FIXED_GOODS', amountPiasters: 5000, percentBps: null, maxDiscountPiasters: null }, 1000, 500).goodsDiscountPiasters, 1000, 'never more than the goods');
    for (const rule of [{ kind: 'FIXED_GOODS', amountPiasters: 5000, percentBps: null, maxDiscountPiasters: null }, { kind: 'PERCENT_GOODS', amountPiasters: null, percentBps: 10000, maxDiscountPiasters: 5000 }]) assert.equal(discountFor(rule, 1000, 500, true).goodsDiscountPiasters, 999, 'a real order leaves the Rider something to pay the shop');
    assert.equal(discountFor({ kind: 'PERCENT_GOODS', amountPiasters: null, percentBps: 1250, maxDiscountPiasters: 1000 }, 1001, null).goodsDiscountPiasters, 125);
    assert.equal(discountFor({ kind: 'PERCENT_GOODS', amountPiasters: null, percentBps: 5000, maxDiscountPiasters: 200 }, 1001, null).goodsDiscountPiasters, 200, 'the cap wins');
    assert.equal(discountFor({ kind: 'PERCENT_GOODS', amountPiasters: null, percentBps: 10000, maxDiscountPiasters: 100000 }, 777, null).goodsDiscountPiasters, 777);
    assert.deepEqual(discountFor({ kind: 'DELIVERY_FEE', amountPiasters: 5000, percentBps: null, maxDiscountPiasters: null }, 1000, 1500), { goodsDiscountPiasters: 0, deliveryDiscountPiasters: 1500, deliveryNeedsQuote: false }, 'capped at the fee');
    assert.equal(discountFor({ kind: 'DELIVERY_FEE', amountPiasters: null, percentBps: 3333, maxDiscountPiasters: null }, 1000, 1001).deliveryDiscountPiasters, 333);
    assert.equal(discountFor({ kind: 'DELIVERY_FEE', amountPiasters: null, percentBps: 9000, maxDiscountPiasters: 400 }, 1000, 1000).deliveryDiscountPiasters, 400);
    assert.deepEqual(discountFor({ kind: 'DELIVERY_FEE', amountPiasters: 100, percentBps: null, maxDiscountPiasters: null }, 1000, null), { goodsDiscountPiasters: 0, deliveryDiscountPiasters: 0, deliveryNeedsQuote: true });
  });

  it('checks PROMOTIONS_ACCOUNTING_APPROVED at startup without a default', () => {
    const dev = { NODE_ENV: 'development', DATABASE_URL: 'postgresql://u:p@127.0.0.1:5432/tayarak_dev', IDENTITY_STAFF_MFA_REQUIRED: 'false' };
    const prod = { NODE_ENV: 'production', DATABASE_URL: 'postgresql://u:p@127.0.0.1:5432/tayarak', IDENTITY_MFA_KEY: 'ab'.repeat(32), CLIENT_ORIGINS: 'https://portal.example.test' };
    assert.deepEqual(promotionsProblems({}), []); assert.deepEqual(promotionsProblems({ PROMOTIONS_ACCOUNTING_APPROVED: 'false' }), []);
    assert.equal(promotionsProblems({ PROMOTIONS_ACCOUNTING_APPROVED: 'yes' }).length, 1);
    loadConfig(dev); loadConfig({ ...dev, PROMOTIONS_ACCOUNTING_APPROVED: 'true' }); loadConfig(prod);
    for (const env of [{ ...dev, PROMOTIONS_ACCOUNTING_APPROVED: 'maybe' }, { ...prod, PROMOTIONS_ACCOUNTING_APPROVED: 'true' }])
      assert.throws(() => loadConfig(env), error => error instanceof ConfigError && error.problems.some(p => p.startsWith('PROMOTIONS_ACCOUNTING_APPROVED')));
  });

  it('validates a definition and keeps codes unique per region, whatever their case', async () => {
    for (const [overrides, label] of [[{ code: 'x' }, 'short code'], [{ code: 'BAD CODE' }, 'space'], [{ kind: 'PERCENT_GOODS', amountPiasters: null, percentBps: 1000 }, 'percent without its cap'],
      [{ endsAt: iso(-2 * minute) }, 'ends before it starts'], [{ perCustomerLimit: 5, totalLimit: 2 }, 'customer limit above total'], [{ totalLimit: 0 }, 'zero total'],
      [{ funding: 'MERCHANT' }, 'shop funding without a branch'], [{ amountPiasters: -1 }, 'negative'], [{ startsAt: '2026-12-01' }, 'no time zone'], [{ budgetPiasters: 0 }, 'zero budget'],
      [{ kind: 'DELIVERY_FEE', amountPiasters: 100, percentBps: 500 }, 'fee with both amount and percent']])
      assert.equal((await L.api(L.admin, '/admin/promotions', 'POST', definition(overrides))).status, 400, label);
    const first = await draft({ code: 'save-' + n++ + 'x' });
    assert.equal(first.code, first.code.toUpperCase());
    assert.equal((await L.api(L.admin, '/admin/promotions', 'POST', definition({ code: first.code.toLowerCase() }))).status, 409, 'case-insensitive');
    assert.equal((await L.api(farAdmin, '/admin/promotions', 'POST', definition({ regionId: far.id, code: first.code }))).status, 201, 'another region may use the same code');
    assert.equal((await L.api(L.admin, '/admin/promotions', 'POST', definition({ branchId: (await L.db.vendorBranch.create({ data: { vendorId: (await L.db.vendor.create({ data: { name: 'Far vendor', category: 'GROCERY' } })).id, regionId: far.id, label: 'Far branch', addressText: 'Far', latitude: 1, longitude: 1 } })).id }))).status, 404, 'a branch of another region');
  });

  it('enforces the authorization matrix', async () => {
    const customer = await L.user('CUSTOMER'), body = definition();
    for (const actor of [customer, L.merchants[0], L.support, finance]) assert.equal((await L.api(actor, '/admin/promotions', 'POST', body)).status, 403, actor.role);
    assert.equal((await L.api(farAdmin, '/admin/promotions', 'POST', body)).status, 404, 'admin of another region');
    const row = await draft();
    for (const path of ['activate', 'pause', 'end']) assert.equal((await L.api(farAdmin, `/admin/promotions/${row.id}/${path}`, 'POST', { expectedVersion: row.version, ...(path === 'activate' ? {} : { reason: 'x' }) })).status, 404, path);
    assert.equal((await L.api(farAdmin, `/admin/promotions/${row.id}`, 'PATCH', { ...definition(), regionId: undefined, expectedVersion: row.version })).status, 404);
    assert.equal((await L.api(customer, `/admin/promotions/${row.id}/activate`, 'POST', { expectedVersion: row.version })).status, 403);
    assert.equal((await L.api(farAdmin, `/admin/promotions?regionId=${L.region.id}`)).status, 404);
    assert.equal((await L.api(L.support, `/admin/promotions?regionId=${L.region.id}`)).status, 403);
    assert.equal((await L.api(customer, `/admin/promotions?regionId=${L.region.id}`)).status, 403);
    assert.equal((await L.api(finance, `/admin/promotions?regionId=${L.region.id}`)).status, 200, 'finance reads the report');
    assert.equal((await L.api(L.admin, '/customer/cart/promotion-preview', 'POST', { code: row.code })).status, 403, 'staff do not preview');
    assert.equal((await L.api(L.admin, '/merchant/promotions')).status, 403);
    assert.equal((await L.api(customer, '/customer/cart/promotion-preview', 'POST', { code: row.code, extra: 1 })).status, 400);
    assert.equal((await L.api(customer, '/customer/cart/promotion-preview', 'POST', { code: row.code })).status, 409, 'no cart');
  });

  it('needs a second staff member to activate, and freezes the terms once active', async () => {
    const row = await draft();
    assert.equal((await activate(row, L.admin)).status, 403, 'the author cannot activate');
    const edited = await L.ok(admin2, `/admin/promotions/${row.id}`, 'PATCH', { ...definition({ code: row.code, amountPiasters: 250 }), regionId: undefined, expectedVersion: row.version });
    assert.equal(edited.amountPiasters, 250);
    assert.equal((await activate(edited, admin2)).status, 403, 'the last editor cannot activate');
    assert.equal((await activate(edited, admin3)).status, 201, 'a third staff member can');
    const now = await stored(row.id);
    assert.equal(now.status, 'ACTIVE'); assert.equal(now.activatedById, admin3.id);
    assert.equal((await L.api(L.admin, `/admin/promotions/${row.id}`, 'PATCH', { ...definition({ code: row.code }), regionId: undefined, expectedVersion: now.version })).status, 409, 'no edit after activation');
    await assert.rejects(L.db.promotion.update({ where: { id: row.id }, data: { amountPiasters: 9999 } }), /edited only while it is a draft/);
    await assert.rejects(L.db.promotion.update({ where: { id: row.id }, data: { activatedById: L.admin.id } }), /check constraint|Promotion_state_valid/i, 'the database refuses the author as activator');
    const paused = await L.ok(L.admin, `/admin/promotions/${row.id}/pause`, 'POST', { expectedVersion: now.version, reason: 'Synthetic pause' });
    assert.equal(paused.status, 'PAUSED');
    assert.equal((await activate(paused, L.admin)).status, 403, 'resuming is a second-person action too');
    const resumed = (await activate(paused, admin3)).body; assert.equal(resumed.status, 'ACTIVE');
    const ended = await L.ok(L.admin, `/admin/promotions/${row.id}/end`, 'POST', { expectedVersion: resumed.version, reason: 'Synthetic end' });
    assert.equal(ended.status, 'ENDED');
    assert.equal((await activate(ended, admin3)).status, 409, 'ENDED is final');
    const events = (await L.db.promotionEvent.findMany({ where: { promotionId: row.id }, orderBy: { createdAt: 'asc' } })).map(e => e.kind);
    assert.deepEqual(events, ['CREATED', 'EDITED', 'ACTIVATED', 'PAUSED', 'ACTIVATED', 'ENDED']);
    assert.equal(await L.db.auditLog.count({ where: { entityKind: 'Promotion', entityId: row.id } }), 6);
    await assert.rejects(L.db.promotionEvent.updateMany({ where: { promotionId: row.id }, data: { note: 'x' } }), /append-only/);
  });

  it('activates a shop-funded promotion only after that shop accepts its current terms', async () => {
    const [b0, b1] = L.branches, shop = L.merchants[0];
    const row = await draft({ funding: 'MERCHANT', branchId: b0.id, kind: 'PERCENT_GOODS', amountPiasters: null, percentBps: 1000, maxDiscountPiasters: 50 });
    assert.equal((await activate(row)).status, 409, 'not accepted yet');
    assert.equal((await L.api(L.merchants[1], `/merchant/promotions/${row.id}/decision`, 'POST', { expectedVersion: row.version, accept: true })).status, 404, 'another shop');
    assert.equal((await L.api(L.admin, `/merchant/promotions/${row.id}/decision`, 'POST', { expectedVersion: row.version, accept: true })).status, 403, 'staff cannot answer for the shop');
    assert.ok((await L.ok(shop, '/merchant/promotions')).items.some(p => p.id === row.id));
    assert.ok(!(await L.ok(L.merchants[1], '/merchant/promotions')).items.some(p => p.id === row.id));
    const declined = await L.ok(shop, `/merchant/promotions/${row.id}/decision`, 'POST', { expectedVersion: row.version, accept: false, note: 'Not this week' });
    assert.equal(declined.merchantAnswer, 'DECLINED');
    assert.equal((await activate(declined)).status, 409);
    const accepted = await L.ok(shop, `/merchant/promotions/${row.id}/decision`, 'POST', { expectedVersion: declined.version, accept: true });
    // New terms withdraw the answer.
    const edited = await L.ok(L.admin, `/admin/promotions/${row.id}`, 'PATCH', { ...definition({ code: row.code, funding: 'MERCHANT', branchId: b0.id, kind: 'PERCENT_GOODS', amountPiasters: null, percentBps: 2000, maxDiscountPiasters: 50 }), regionId: undefined, expectedVersion: accepted.version });
    assert.equal(edited.merchantAnswer, null);
    assert.equal((await activate(edited)).status, 409);
    const again = await L.ok(shop, `/merchant/promotions/${row.id}/decision`, 'POST', { expectedVersion: edited.version, accept: true });
    const on = await activate(again); assert.equal(on.status, 201); assert.equal(on.body.funding, 'MERCHANT');
    assert.equal((await L.api(shop, `/merchant/promotions/${row.id}/decision`, 'POST', { expectedVersion: on.body.version, accept: false })).status, 409, 'answered once active');
    // It applies to that shop's goods only: 20% of 1000, capped at 50.
    const customer = await L.user('CUSTOMER'); await cartOf(customer, [L.products[0], L.products[1]]);
    const seen = await L.ok(customer, '/customer/cart/promotion-preview', 'POST', { code: row.code.toLowerCase() });
    assert.deepEqual([seen.eligible, seen.appliesTo, seen.eligibleGoodsPiasters, seen.goodsDiscountPiasters], [true, 'BRANCH', 1000, 50]);
    assert.ok(b1);
  });

  it('answers every reason, and never reveals a code of another region', async () => {
    const customer = await L.user('CUSTOMER'); await cartOf(customer, [L.products[0]]);
    const reason = async c => { const r = await L.ok(customer, '/customer/cart/promotion-preview', 'POST', { code: c }); return r.eligible ? 'OK' : r.reason; };
    const elsewhere = code('FAR');
    const farRow = await L.ok(farAdmin, '/admin/promotions', 'POST', definition({ regionId: far.id, code: elsewhere }));
    const farAdmin2 = await L.user('ADMIN', 'far second'); await L.db.regionMembership.create({ data: { userId: farAdmin2.id, regionId: far.id } });
    assert.equal((await activate(farRow, farAdmin2)).status, 201);
    const unknown = await L.ok(customer, '/customer/cart/promotion-preview', 'POST', { code: 'NO-SUCH-CODE' }), foreign = await L.ok(customer, '/customer/cart/promotion-preview', 'POST', { code: elsewhere });
    assert.deepEqual({ ...foreign, code: null }, { ...unknown, code: null }, 'identical answers');
    assert.equal(foreign.reason, 'NOT_FOUND');
    assert.equal(await reason((await draft()).code), 'NOT_FOUND', 'a draft is not public');
    assert.equal(await reason((await active({ startsAt: iso(30 * minute) })).code), 'NOT_STARTED');
    assert.equal(await reason((await active({ minGoodsPiasters: 5000 })).code), 'MIN_TOTAL');
    assert.equal(await reason((await active({ branchId: L.branches[2].id })).code), 'OTHER_BRANCH');
    const paused = await active();
    await L.ok(L.admin, `/admin/promotions/${paused.id}/pause`, 'POST', { expectedVersion: paused.version, reason: 'Synthetic pause' });
    assert.equal(await reason(paused.code), 'PAUSED');
    const soon = await active({ endsAt: iso(3000) });
    await new Promise(resolve => setTimeout(resolve, 3200));
    assert.equal(await reason(soon.code), 'EXPIRED');
    // Fresh customers (each has ten tries a minute): the total limit, then the customer's own limit.
    const other = await L.user('CUSTOMER'), third = await L.user('CUSTOMER'), single = await active({ totalLimit: 1 }), mine = await active({ perCustomerLimit: 1, totalLimit: 5 });
    const ask = async (who, c) => (await L.ok(who, '/customer/cart/promotion-preview', 'POST', { code: c })).reason;
    assert.equal((await simple(other, await cartOf(other), single.code)).status, 201);
    await cartOf(third);
    assert.equal(await ask(third, single.code), 'LIMIT_REACHED');
    assert.equal((await simple(third, await L.ok(third, '/cart'), mine.code)).status, 201);
    await cartOf(third);
    assert.equal(await ask(third, mine.code), 'CUSTOMER_LIMIT');
    const refused = await simple(third, await L.ok(third, '/cart'), mine.code);
    assert.equal(refused.status, 409); assert.equal(refused.body.reason, 'CUSTOMER_LIMIT');
  });

  it('redeems atomically: parallel orders never pass the total, the customer limit or the budget', async () => {
    const one = await active({ totalLimit: 1 });
    const buyers = await Promise.all(Array.from({ length: 6 }, () => L.user('CUSTOMER')));
    const carts = await Promise.all(buyers.map(b => cartOf(b, [L.products[2]])));
    const results = await Promise.all(buyers.map((b, i) => simple(b, carts[i], one.code)));
    assert.equal(results.filter(r => r.status === 201).length, 1, JSON.stringify(results.map(r => r.status)));
    assert.ok(results.filter(r => r.status !== 201).every(r => r.status === 409 && r.body.reason === 'LIMIT_REACHED'));
    assert.equal((await stored(one.id)).redeemedCount, 1); assert.equal(await L.db.promotionRedemption.count({ where: { promotionId: one.id } }), 1);

    const budget = await active({ amountPiasters: 300, budgetPiasters: 600, totalLimit: 50 });
    const more = await Promise.all(Array.from({ length: 5 }, () => L.user('CUSTOMER')));
    const moreCarts = await Promise.all(more.map(b => cartOf(b, [L.products[2]])));
    const spent = await Promise.all(more.map((b, i) => simple(b, moreCarts[i], budget.code)));
    assert.equal(spent.filter(r => r.status === 201).length, 2);
    assert.ok(spent.filter(r => r.status !== 201).every(r => r.body.reason === 'LIMIT_REACHED'));
    assert.deepEqual([(await stored(budget.id)).spentPiasters, (await stored(budget.id)).redeemedCount], [600, 2]);

    // The customer's limit, straight against the database: parallel claims for one customer outside the order flow.
    const perCustomer = await active({ perCustomerLimit: 2, totalLimit: 50 }), customer = await L.user('CUSTOMER');
    const claims = await Promise.allSettled(Array.from({ length: 8 }, () => L.db.$transaction(tx => claimPromotion(tx, customer.id, L.region.id, perCustomer.code, { total: 1000, byBranch: new Map([[L.branches[0].id, 1000]]) }, 0, new Date()))));
    assert.equal(claims.filter(c => c.status === 'fulfilled').length, 2);
    assert.ok(claims.filter(c => c.status === 'rejected').every(c => c.reason.reason === 'CUSTOMER_LIMIT'));
    assert.equal((await L.db.promotionCustomerUsage.findUniqueOrThrow({ where: { promotionId_customerId: { promotionId: perCustomer.id, customerId: customer.id } } })).count, 2);
  });

  it('replays an order without counting the code twice, and keeps the money amounts apart', async () => {
    const row = await active({ kind: 'PERCENT_GOODS', amountPiasters: null, percentBps: 1250, maxDiscountPiasters: 10000, totalLimit: 10 });
    const customer = await L.user('CUSTOMER'), cart = await cartOf(customer, [L.products[1]]), key = randomUUID();
    const first = await simple(customer, cart, row.code, key), again = await simple(customer, cart, row.code, key);
    assert.equal(first.status, 201); assert.deepEqual(again.body, first.body);
    assert.deepEqual(first.body.promotion, { code: row.code, kind: 'PERCENT_GOODS', goodsDiscountPiasters: 125, deliveryDiscountPiasters: 0, discountPiasters: 125, payablePiasters: 1001 - 125, rounding: 'FLOOR' });
    assert.equal((await stored(row.id)).redeemedCount, 1); assert.equal(await L.db.promotionRedemption.count({ where: { promotionId: row.id } }), 1);
    const order = await L.db.order.findUniqueOrThrow({ where: { id: first.body.id }, include: { vendorOrders: true } });
    assert.deepEqual([order.productsTotalPiasters, order.vendorOrders[0].itemTotalPiasters, order.goodsDiscountPiasters, order.promotionCode, order.promotionKind, order.promotionFunding], [1001, 1001, 125, row.code, 'PERCENT_GOODS', 'PLATFORM'], 'goods principal untouched; the discount is its own amount');
    await assert.rejects(L.db.order.update({ where: { id: order.id }, data: { goodsDiscountPiasters: 5000 } }), /Order_promotion_valid|check constraint/i);
  });

  it('takes a delivery discount off the fee only, and releases it exactly once when the whole order is cancelled', async () => {
    const row = await active({ kind: 'DELIVERY_FEE', amountPiasters: null, percentBps: 5000, totalLimit: 10 });
    const customer = await L.user('CUSTOMER');
    const { response } = await checkout(customer, [L.products[0], L.products[1]], row.code);
    assert.equal(response.status, 201, JSON.stringify(response.body));
    const order = await L.db.order.findUniqueOrThrow({ where: { id: response.body.id } });
    assert.equal(order.deliveryDiscountPiasters, Math.floor(order.deliveryFeePiasters / 2)); assert.equal(order.goodsDiscountPiasters, 0);
    assert.equal(order.commissionPiasters, Number(BigInt(order.deliveryFeePiasters) * 2000n / 10000n), 'commission still on the full fee until D12');
    assert.equal(response.body.promotion.payablePiasters, order.productsTotalPiasters + order.deliveryFeePiasters - order.deliveryDiscountPiasters);
    assert.equal((await stored(row.id)).redeemedCount, 1);
    await L.cancel({ id: order.id, customer });
    assert.equal((await L.process({ id: order.id })).status, 201);
    assert.equal((await L.db.order.findUniqueOrThrow({ where: { id: order.id } })).status, 'CANCELLED');
    const redemption = await L.db.promotionRedemption.findUniqueOrThrow({ where: { orderId: order.id } });
    assert.ok(redemption.releasedAt); assert.equal(redemption.releaseReason, 'ORDER_CANCELLED');
    assert.deepEqual([(await stored(row.id)).redeemedCount, (await stored(row.id)).spentPiasters], [0, 0]);
    assert.equal(await L.db.$transaction(tx => releasePromotion(tx, order.id, null, 'ORDER_CANCELLED')), false, 'a second release does nothing');
    assert.deepEqual([(await stored(row.id)).redeemedCount, await L.db.promotionEvent.count({ where: { redemptionId: redemption.id, kind: 'RELEASED' } })], [0, 1]);
    await assert.rejects(L.db.promotionRedemption.update({ where: { id: redemption.id }, data: { releasedAt: null, releaseReason: null } }), /released once/);
    assert.equal((await L.db.promotionCustomerUsage.findUniqueOrThrow({ where: { promotionId_customerId: { promotionId: row.id, customerId: customer.id } } })).count, 0);
    await cartOf(customer); assert.equal((await L.ok(customer, '/customer/cart/promotion-preview', 'POST', { code: row.code })).eligible, true, 'the customer may use it again');
  });

  it('refuses a code on a real order while D12 is not approved', async () => {
    const names = ['LIVE_COD_REGIONS', 'LIVE_COD_MAX_ORDER_PIASTERS', 'LIVE_COD_MAX_OPEN_ORDERS', 'LIVE_COD_SHOP_ACCEPT_MINUTES', 'LIVE_COD_WEEK_START', 'LOGISTICS_DISPATCH_ENABLED', 'PROMOTIONS_ACCOUNTING_APPROVED'], saved = Object.fromEntries(names.map(k => [k, process.env[k]]));
    const routing = L.app.get(RoadRouting), mock = routing.provider;
    routing.provider = { matrix: async (points, vehicle) => { const seconds = points.map(a => points.map(b => a.lat === b.lat && a.lng === b.lng ? 0 : 120)); return { seconds, meters: seconds.map(r => r.map(x => x * 8)), provider: 'test-roads', profile: `osrm-${vehicle.toLowerCase()}`, isMock: false, obtainedAt: Date.now() }; } };
    Object.assign(process.env, { LIVE_COD_REGIONS: L.region.id, LIVE_COD_MAX_ORDER_PIASTERS: '1000000', LIVE_COD_MAX_OPEN_ORDERS: '5', LIVE_COD_SHOP_ACCEPT_MINUTES: '10', LIVE_COD_WEEK_START: '6', LOGISTICS_DISPATCH_ENABLED: 'true' });
    delete process.env.PROMOTIONS_ACCOUNTING_APPROVED;
    try {
      const row = await active({ totalLimit: 10 });
      const place = async (customer, promotionCode = row.code) => { const cart = await cartOf(customer, [L.products[0]]); const quote = await L.ok(customer, '/quotes', 'POST', { cartVersion: cart.version, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic real destination', destinationLat: 27.009, destinationLng: 31.009, locationConsent: true }); return L.api(customer, '/live/orders', 'POST', { cartVersion: cart.version, quoteId: quote.id, promotionCode }); };
      const customer = await L.user('CUSTOMER'), refused = await place(customer);
      assert.equal(refused.status, 409); assert.equal(refused.body.message, 'Promotions are not enabled for real orders');
      assert.equal(await L.db.order.count({ where: { customerId: customer.id } }), 0); assert.equal((await stored(row.id)).redeemedCount, 0);
      // Approved (test environment only): a platform code is still refused on a real order (only shop-funded product
      // discounts are, test/live-shop-discounts.test.mjs); a shop's code redeems, and a shop refusal that cancels the
      // order releases it.
      process.env.PROMOTIONS_ACCOUNTING_APPROVED = 'true';
      const platform = await place(await L.user('CUSTOMER'));
      assert.equal(platform.status, 409); assert.equal(platform.body.reason, 'NOT_FOR_REAL_ORDERS'); assert.equal((await stored(row.id)).redeemedCount, 0);
      const shopDraft = await draft({ totalLimit: 10, funding: 'MERCHANT', branchId: L.branches[0].id });
      const accepted = await L.ok(L.merchants[0], `/merchant/promotions/${shopDraft.id}/decision`, 'POST', { expectedVersion: shopDraft.version, accept: true });
      const shopCode = (await activate({ ...shopDraft, version: accepted.version })).body;
      const buyer = await L.user('CUSTOMER'), placed = await place(buyer, shopCode.code);
      assert.equal(placed.status, 201, JSON.stringify(placed.body)); assert.equal(placed.body.isSandbox, false); assert.equal(placed.body.promotion.goodsDiscountPiasters, 300);
      const part = await L.db.vendorOrder.findFirstOrThrow({ where: { orderId: placed.body.id } });
      await L.ok(L.merchantOf(part.branchId), `/vendor-orders/${part.id}/status`, 'PATCH', { status: 'CANCELLED', expectedVersion: part.version, reason: 'Synthetic: out of stock' });
      assert.equal((await L.db.order.findUniqueOrThrow({ where: { id: placed.body.id } })).status, 'CANCELLED');
      assert.ok((await L.db.promotionRedemption.findUniqueOrThrow({ where: { orderId: placed.body.id } })).releasedAt);
      assert.equal((await stored(shopCode.id)).redeemedCount, 0);
    } finally { routing.provider = mock; for (const k of names) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  });

  it('reports use by funder, budget left, and what each shop funds', async () => {
    const report = await L.ok(L.admin, `/admin/promotions?regionId=${L.region.id}`);
    assert.ok(report.items.length > 5); assert.equal(report.realOrdersEnabled, false);
    const budget = report.items.find(p => p.budgetPiasters === 600);
    assert.deepEqual([budget.remainingBudgetPiasters, budget.usage.redemptions, budget.usage.goodsDiscountPiasters], [0, 2, 600]);
    const platform = report.items.filter(p => p.funding === 'PLATFORM').reduce((s, p) => s + p.usage.goodsDiscountPiasters, 0);
    assert.equal(report.totals.PLATFORM.goodsDiscountPiasters, platform);
    assert.ok(report.items.every(p => p.regionId === L.region.id));
    const shop = await L.ok(L.merchants[0], '/merchant/promotions');
    assert.ok(shop.items.length >= 1 && shop.items.every(p => p.funding === 'MERCHANT' && p.branchId === L.branches[0].id));
    assert.ok(!('createdByMe' in shop.items[0]));
  });

  it('rate-limits code guessing per customer', async () => {
    const customer = await L.user('CUSTOMER'); const cart = await cartOf(customer);
    for (let i = 0; i < 10; i++) assert.equal((await preview(customer, { code: `GUESS-${i}AA` })).status, 201);
    assert.equal((await preview(customer, { code: 'GUESS-10AA' })).status, 429);
    assert.equal((await simple(customer, cart, 'GUESS-11AA')).status, 429, 'the order shares the limit');
    const other = await L.user('CUSTOMER'); await cartOf(other);
    assert.equal((await preview(other, { code: 'GUESS-12AA' })).status, 201, 'another customer is not affected');
  });
});
