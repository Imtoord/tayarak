import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { openRecoveryLab } from './recovery-fixture.mjs';

// The customer «عروض» tab (docs/production/OFFERS.md): product deals a shop marks with a price before the offer, and the
// region's promotion codes. Display only: the price a customer pays never changes.
describe('Customer offers tab', { concurrency: false }, () => {
  let L, shopper;
  const offers = (actor = shopper, region = L.region.id) => L.api(actor, `/catalog/regions/${region}/offers`);
  const edit = async (actor, product, change) => {
    const current = await L.db.product.findUniqueOrThrow({ where: { id: product.id } });
    return L.api(actor, `/products/${product.id}`, 'PATCH', { ...change, expectedVersion: current.version, reason: 'Synthetic offer' });
  };
  const soon = (ms = 86_400_000) => new Date(Date.now() + ms).toISOString();
  const make = (branch, data) => L.db.product.create({ data: { branchId: branch.id, name: 'Synthetic deal', pricePiasters: 2000, wasPricePiasters: 3000, stockQuantity: 5, isApproved: true, ...data } });
  before(async () => {
    L = await openRecoveryLab({ vendors: 3 });
    shopper = await L.user('CUSTOMER', 'offers shopper');
  }, { timeout: 180_000 });
  after(() => L?.close());

  it('lets the shop and the region staff put a product on offer, above its price, until a future time', async () => {
    const [merchant] = L.merchants, product = L.products[0];
    for (const bad of [{ pricePiasters: 0 }, { wasPricePiasters: 1000 }, { wasPricePiasters: 900 }, { wasPricePiasters: 0 }, { wasPricePiasters: 12.5 }, { wasPricePiasters: '1500' },
      { wasPricePiasters: 1500, offerEndsAt: '2020-01-01T00:00:00Z' }, { wasPricePiasters: 1500, offerEndsAt: 'tomorrow' }, { offerEndsAt: soon() }]) {
      assert.equal((await edit(merchant, product, bad)).status, 400, JSON.stringify(bad));
    }
    assert.equal((await edit(L.merchants[1], product, { wasPricePiasters: 1500 })).status, 404, 'another shop cannot touch it');
    assert.equal((await edit(shopper, product, { wasPricePiasters: 1500 })).status, 403);
    const ends = soon();
    const saved = await edit(merchant, product, { wasPricePiasters: 1500, offerEndsAt: ends });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.wasPricePiasters, 1500); assert.equal(saved.body.offerEndsAt, ends);
    assert.equal(saved.body.isApproved, true, 'an offer is a price change, not a content change: no new review');
    assert.equal(saved.body.pricePiasters, 1000, 'the price itself is untouched');
    // A price edit alone cannot leave the price before the offer at or under the price.
    assert.equal((await edit(merchant, product, { pricePiasters: 1500 })).status, 400);
    assert.equal((await L.db.product.findUniqueOrThrow({ where: { id: product.id } })).pricePiasters, 1000, 'refused as a whole');
    assert.equal((await edit(L.admin, product, { pricePiasters: 1200 })).status, 200, 'staff edit the price within the offer');
    // A new product can start on offer; a staff member sees the offer in the shop list.
    const created = await L.api(merchant, `/branches/${L.branches[0].id}/products`, 'POST', { name: 'Synthetic meal deal', pricePiasters: 5000, wasPricePiasters: 6500, stockQuantity: 3, weightGrams: 500, volumeCm3: 500, reason: 'Synthetic' });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.wasPricePiasters, 6500); assert.equal(created.body.offerEndsAt, null); assert.equal(created.body.isApproved, false);
    assert.equal((await L.api(merchant, `/branches/${L.branches[0].id}/products`, 'POST', { name: 'Synthetic bad deal', pricePiasters: 5000, wasPricePiasters: 5000, stockQuantity: 3, reason: 'Synthetic' })).status, 400);
    assert.equal((await L.api(merchant, `/branches/${L.branches[0].id}/products`, 'POST', { name: 'Synthetic free', pricePiasters: 0, stockQuantity: 3, reason: 'Synthetic' })).status, 400, 'a product is never free');
    const listed = (await L.ok(merchant, `/branches/${L.branches[0].id}/products`)).find(row => row.id === product.id);
    assert.equal(listed.wasPricePiasters, 1500);
    // Ending the offer clears its end too.
    const ended = await edit(merchant, { id: created.body.id }, { wasPricePiasters: null });
    assert.equal(ended.status, 200); assert.equal(ended.body.wasPricePiasters, null);
    await L.db.product.update({ where: { id: created.body.id }, data: { isApproved: true } });
    assert.ok(await L.db.auditLog.count({ where: { action: 'PRODUCT_UPDATED', entityId: product.id } }) >= 2);
  });

  it('lists only deals a customer could order now, with the shop, and the shop page marks them too', async () => {
    const [b0, b1, b2] = L.branches, now = Date.now();
    const meal = await make(b1, { name: 'Synthetic meal', pricePiasters: 4000, wasPricePiasters: 5500, offerEndsAt: new Date(now + 3_600_000), stockQuantity: 250, description: 'Synthetic two pieces' });
    const hidden = {
      unapproved: await make(b0, { isApproved: false }), outOfStock: await make(b0, { stockQuantity: 0 }), switchedOff: await make(b0, { isAvailable: false }),
      ended: await make(b0, { offerEndsAt: new Date(now - 60_000) }), notCheaper: await make(b0, { wasPricePiasters: 2000 }), noOffer: await make(b0, { wasPricePiasters: null }),
      sized: await make(b0, { name: 'Synthetic sized' }),
    };
    await L.db.productOptionGroup.create({ data: { productId: hidden.sized.id, kind: 'SIZE', name: 'Size', minChoices: 1, maxChoices: 1, position: 0, options: { create: [{ name: 'Big', pricePiasters: 2500, position: 0 }] } } });
    const addons = await make(b0, { name: 'Synthetic with sauce' });
    await L.db.productOptionGroup.create({ data: { productId: addons.id, kind: 'ADDONS', name: 'Sauce', minChoices: 1, maxChoices: 1, position: 0, options: { create: [{ name: 'Garlic', pricePiasters: 0, position: 0 }] } } });

    const answer = await offers();
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    const ids = answer.body.deals.map(d => d.id);
    for (const [why, row] of Object.entries(hidden)) assert.equal(ids.includes(row.id), false, why);
    assert.deepEqual(ids.slice(0, 2), [meal.id, L.products[0].id], 'ending soonest first');
    assert.ok(ids.includes(addons.id), 'a product with add-ons is a deal; the app opens its choices');
    const deal = answer.body.deals[0];
    assert.deepEqual(Object.keys(deal).sort(), ['branch', 'branchId', 'description', 'id', 'imageId', 'imageUrl', 'maxQty', 'name', 'offerEndsAt', 'optionGroups', 'pricePiasters', 'section', 'thumbUrl', 'wasPricePiasters']);
    assert.deepEqual([deal.pricePiasters, deal.wasPricePiasters, deal.maxQty, deal.description], [4000, 5500, 99, 'Synthetic two pieces']);
    assert.equal(deal.branch.id, b1.id); assert.equal(deal.branch.vendor.name, 'Synthetic vendor 1'); assert.equal(deal.branch.openNow, true);
    assert.equal('isActive' in deal.branch, false); assert.equal('stockQuantity' in deal, false, 'the exact stock stays with the shop');
    assert.equal(answer.body.deals.find(d => d.id === addons.id).maxQty, 5, 'never more than the stock');

    // The shop page shows the price before the offer on deals only.
    const shelf = await L.ok(shopper, `/branches/${b1.id}/products`);
    assert.equal(shelf.find(p => p.id === meal.id).wasPricePiasters, 5500);
    assert.equal('wasPricePiasters' in shelf.find(p => p.id === L.products[1].id), false);
    assert.equal('wasPricePiasters' in (await L.ok(shopper, `/branches/${b0.id}/products`)).find(p => p.id === hidden.sized.id), false, 'a sized product has no offer price');

    // A shop that is shut, switched off or a pharmacy drops its deals.
    const closure = await L.db.branchClosure.create({ data: { branchId: b1.id, startsAt: new Date(now - 60_000), endsAt: new Date(now + 3_600_000), reason: 'Synthetic closure', createdById: L.admin.id } });
    try { assert.equal((await L.ok(shopper, `/catalog/regions/${L.region.id}/offers`)).deals.some(d => d.id === meal.id), false, 'shut now'); }
    finally { await L.db.branchClosure.update({ where: { id: closure.id }, data: { removedAt: new Date(), removedById: L.admin.id } }); }
    await L.db.vendorBranch.update({ where: { id: b0.id }, data: { isActive: false } });
    await L.db.vendor.update({ where: { id: b1.vendorId }, data: { category: 'PHARMACY' } });
    try { assert.deepEqual((await L.ok(shopper, `/catalog/regions/${L.region.id}/offers`)).deals, []); }
    finally {
      await L.db.vendorBranch.update({ where: { id: b0.id }, data: { isActive: true } });
      await L.db.vendor.update({ where: { id: b1.vendorId }, data: { category: 'RESTAURANT' } });
    }
    // A shop of another region never shows here.
    const elsewhere = await L.db.region.create({ data: { slug: 'offers-' + randomUUID(), name: 'Synthetic other region' } });
    await L.db.vendorBranch.update({ where: { id: b2.id }, data: { regionId: elsewhere.id } });
    try {
      await make(b2, { name: 'Synthetic far deal' });
      const far = (await L.ok(shopper, `/catalog/regions/${elsewhere.id}/offers`)).deals;
      assert.deepEqual(far.map(d => d.name), ['Synthetic far deal']);
      assert.equal((await L.ok(shopper, `/catalog/regions/${L.region.id}/offers`)).deals.some(d => d.branchId === b2.id), false);
    } finally { await L.db.vendorBranch.update({ where: { id: b2.id }, data: { regionId: L.region.id } }); }
    assert.deepEqual((await offers(shopper, 'missing')).body, { deals: [], discounts: [], discountsEnabled: false });
  });

  it('is never filled by the deals of shops that are shut now', async () => {
    const [b0, , b2] = L.branches, now = Date.now(), data = { branchId: b2.id, pricePiasters: 1000, wasPricePiasters: 2000, stockQuantity: 5, isApproved: true, offerEndsAt: new Date(now + 1_800_000) };
    await L.db.product.createMany({ data: Array.from({ length: 101 }, (_, i) => ({ ...data, name: `Synthetic shut deal ${i}` })) });
    const open = await make(b0, { name: 'Synthetic open deal', offerEndsAt: new Date(now + 3_600_000) });
    const closure = await L.db.branchClosure.create({ data: { branchId: b2.id, startsAt: new Date(now - 60_000), endsAt: new Date(now + 3_600_000), reason: 'Synthetic closure', createdById: L.admin.id } });
    try {
      const { deals } = await L.ok(shopper, `/catalog/regions/${L.region.id}/offers`);
      assert.ok(deals.some(d => d.id === open.id), 'the open shop is shown, however many shut deals end sooner');
      assert.ok(deals.every(d => d.branchId !== b2.id));
    } finally {
      await L.db.branchClosure.update({ where: { id: closure.id }, data: { removedAt: new Date(), removedById: L.admin.id } });
      await L.db.product.deleteMany({ where: { name: { startsWith: 'Synthetic shut deal' } } });
    }
  });

  it('is for customers only', async () => {
    for (const actor of [L.merchants[0], L.admin, L.support, await L.user('RIDER')]) assert.equal((await offers(actor)).status, 403);
    assert.equal((await L.api(null, `/catalog/regions/${L.region.id}/offers`)).status, 401);
  });

  it('never changes what the customer pays', async () => {
    const meal = (await L.ok(shopper, `/catalog/regions/${L.region.id}/offers`)).deals.find(d => d.name === 'Synthetic meal');
    let cart = await L.ok(shopper, '/cart', 'POST', { regionId: L.region.id });
    cart = await L.ok(shopper, `/cart/items/${meal.id}`, 'PUT', { qty: 3, expectedVersion: cart.version });
    const line = cart.items.find(i => i.productId === meal.id);
    assert.equal(line.observedUnitPricePiasters, 4000); assert.equal(cart.productsTotalPiasters, 12000);
  });

  it('shows the region\'s codes in their public fields only, and only while real orders accept them (D12)', async () => {
    const now = Date.now(), promo = async (code, change = {}) => {
      const row = await L.db.promotion.create({ data: { regionId: L.region.id, code, kind: 'PERCENT_GOODS', percentBps: 2000, maxDiscountPiasters: 5000, minGoodsPiasters: 10000, startsAt: new Date(now - 60_000), endsAt: new Date(now + 86_400_000), perCustomerLimit: 1, totalLimit: 10, budgetPiasters: 100000, funding: 'PLATFORM', createdById: L.admin.id, updatedById: L.admin.id, ...change } });
      await L.db.promotion.update({ where: { id: row.id }, data: { status: 'ACTIVE', activatedById: L.support.id, activatedAt: new Date() } });
      return row;
    };
    const shop = await promo('SHOP-20', { branchId: L.branches[1].id, funding: 'MERCHANT' }), all = await promo('ALL-10', { kind: 'FIXED_GOODS', percentBps: null, maxDiscountPiasters: null, amountPiasters: 1000, minGoodsPiasters: 0, budgetPiasters: null, endsAt: new Date(now + 2 * 86_400_000), branchId: L.branches[1].id, funding: 'MERCHANT' });
    await promo('PLATFORM-10'); await promo('FEE-10', { kind: 'DELIVERY_FEE', percentBps: null, maxDiscountPiasters: null, amountPiasters: 500, branchId: L.branches[1].id, funding: 'MERCHANT' });
    await promo('MINE-20', { ownerCustomerId: shopper.id, totalLimit: 1 }); await promo('LATER-20', { startsAt: new Date(now + 3_600_000) });
    const used = await promo('USED-20'); await L.db.promotion.update({ where: { id: used.id }, data: { redeemedCount: 10 } });
    const spent = await promo('SPENT-20'); await L.db.promotion.update({ where: { id: spent.id }, data: { spentPiasters: 100000 } });
    await promo('OFF-20', { branchId: L.branches[0].id }); await L.db.vendorBranch.update({ where: { id: L.branches[0].id }, data: { isActive: false } });
    const draft = await L.db.promotion.create({ data: { regionId: L.region.id, code: 'DRAFT-20', kind: 'FIXED_GOODS', amountPiasters: 100, startsAt: new Date(now - 60_000), endsAt: new Date(now + 86_400_000), perCustomerLimit: 1, totalLimit: 10, funding: 'PLATFORM', createdById: L.admin.id, updatedById: L.admin.id } });
    const before = process.env.PROMOTIONS_ACCOUNTING_APPROVED;
    try {
      delete process.env.PROMOTIONS_ACCOUNTING_APPROVED;
      const closed = await L.ok(shopper, `/catalog/regions/${L.region.id}/offers`);
      assert.deepEqual([closed.discounts, closed.discountsEnabled], [[], false], 'no codes while D12 is open');
      assert.ok(closed.deals.length > 0, 'deals do not wait for D12: they change no price');
      process.env.PROMOTIONS_ACCOUNTING_APPROVED = 'true';
      const open = await L.ok(shopper, `/catalog/regions/${L.region.id}/offers`);
      assert.equal(open.discountsEnabled, true);
      assert.deepEqual(open.discounts.map(d => d.code), ['SHOP-20', 'ALL-10'], 'never personal, not started, used up, spent, draft, of a shop that is off, platform-funded or on the delivery fee: a real order could not take them');
      assert.equal(open.discounts.some(d => d.id === draft.id), false);
      for (const d of open.discounts) assert.deepEqual(Object.keys(d).sort(), ['amountPiasters', 'branch', 'code', 'endsAt', 'id', 'kind', 'maxDiscountPiasters', 'minGoodsPiasters', 'percentBps']);
      const [first, second] = open.discounts;
      assert.equal(first.id, shop.id); assert.deepEqual([first.percentBps, first.maxDiscountPiasters, first.minGoodsPiasters], [2000, 5000, 10000]);
      assert.equal(first.branch.id, L.branches[1].id); assert.equal(first.branch.vendor.name, 'Synthetic vendor 1'); assert.equal('isActive' in first.branch, false);
      assert.equal(second.id, all.id); assert.equal(second.branch.id, L.branches[1].id); assert.equal(second.amountPiasters, 1000);
      const raw = JSON.stringify(open.discounts);
      for (const secret of ['funding', 'budgetPiasters', 'spentPiasters', 'totalLimit', 'redeemedCount', 'perCustomerLimit', 'createdById', 'activatedById', 'ownerCustomerId', 'status']) assert.equal(raw.includes(secret), false, secret);
    } finally {
      if (before === undefined) delete process.env.PROMOTIONS_ACCOUNTING_APPROVED; else process.env.PROMOTIONS_ACCOUNTING_APPROVED = before;
      await L.db.vendorBranch.update({ where: { id: L.branches[0].id }, data: { isActive: true } });
    }
  });
});
