import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { openRecoveryLab } from './recovery-fixture.mjs';

// Customer home (roadmap F10.1, docs/DISCOVERY_AND_ADDRESSES.md): product categories, featured shops and offers.
describe('Customer home discovery', { concurrency: false }, () => {
  let L, shopper;
  const home = (actor = shopper, region = L.region.id) => L.api(actor, `/catalog/home?regionId=${region}`);
  const categories = path => L.api(L.admin, `/admin/regions/${L.region.id}/product-categories${path ?? ''}`);
  const addCategory = (body, actor = L.admin, key = randomUUID()) => L.api(actor, `/admin/regions/${L.region.id}/product-categories`, 'POST', body, key);
  const feature = (body, actor = L.admin, key = randomUUID()) => L.api(actor, `/admin/regions/${L.region.id}/featured-shops`, 'POST', body, key);
  const audits = action => L.db.auditLog.count({ where: { action } });
  before(async () => {
    L = await openRecoveryLab({ vendors: 3 }); shopper = await L.user('CUSTOMER', 'home shopper');
    // Three shops write the same section three ways; a fourth product has another section.
    for (const [i, section, price] of [[0, 'مشروبات', 1500], [1, ' المشروبات ', 900], [2, 'مشروبـات', 1200]]) await L.db.product.update({ where: { id: L.products[i].id }, data: { section, pricePiasters: price } });
    await L.db.product.create({ data: { branchId: L.branches[0].id, name: 'جبنة بيضا', section: 'ألبان', pricePiasters: 3000, stockQuantity: 5, isApproved: true } });
  }, { timeout: 180_000 });
  after(() => L?.close());

  it('only the region staff curate categories, with real names and shop sections', async () => {
    for (const [actor, status] of [[shopper, 403], [L.merchants[0], 403], [L.support, 403], [await L.user('ADMIN', 'other region admin'), 404]]) assert.equal((await addCategory({ nameAr: 'مشروبات', nameEn: 'Drinks', sections: ['مشروبات'] }, actor)).status, status);
    for (const bad of [{ nameAr: 'م', nameEn: 'Drinks', sections: ['x'] }, { nameAr: 'مشروبات', nameEn: 'D', sections: ['x'] }, { nameAr: 'مشروبات', nameEn: 'Drinks', sections: [] }, { nameAr: 'مشروبات', nameEn: 'Drinks', sections: 'مشروبات' },
      { nameAr: 'مشروبات', nameEn: 'Drinks', sections: Array.from({ length: 21 }, (_, i) => `s${i}`) }, { nameAr: 'مشروبات', nameEn: 'Drinks', sections: ['x'], sortOrder: 100 }, { nameAr: 'مشروبات', nameEn: 'Drinks', sections: ['x'], extra: 1 }]) assert.equal((await addCategory(bad)).status, 400, JSON.stringify(bad));
    assert.equal(await L.db.productCategory.count(), 0);
    assert.equal((await L.api(L.admin, `/admin/regions/${L.region.id}/product-categories`, 'POST', { nameAr: 'مشروبات', nameEn: 'Drinks', sections: ['x'] }, 'bad key')).status, 400, 'an idempotency key is required');
  });

  it('gathers the same section from every shop, however it is typed, and lists only what can be ordered', async () => {
    const key = randomUUID(), body = { nameAr: 'مشروبات', nameEn: 'Drinks', sections: ['مشروبات', 'المشروبات'], sortOrder: 1 };
    const drinks = await addCategory(body, L.admin, key);
    assert.equal(drinks.status, 201, JSON.stringify(drinks.body));
    assert.deepEqual((await addCategory(body, L.admin, key)).body, drinks.body, 'the same key repeats the answer');
    assert.deepEqual(drinks.body.sections, ['المشروبات', 'مشروبات'].sort(), 'kept in search form, without repeats');
    assert.equal((await addCategory({ ...body, nameAr: 'مشروبـات' })).status, 409, 'one category of a name per region, however typed');
    const dairy = (await addCategory({ nameAr: 'ألبان', nameEn: 'Dairy', sections: ['البان'], sortOrder: 0 })).body;
    await addCategory({ nameAr: 'خضار', nameEn: 'Vegetables', sections: ['خضروات'], sortOrder: 2 });
    assert.equal(await audits('CATEGORY_CREATED'), 3);

    const shown = (await home()).body;
    assert.deepEqual(shown.categories, [{ id: dairy.id, name: 'ألبان', nameEn: 'Dairy', products: 1 }, { id: drinks.body.id, name: 'مشروبات', nameEn: 'Drinks', products: 3 }], 'by order; an empty category is left out');
    const page = await L.ok(shopper, `/catalog/categories/${drinks.body.id}/products`);
    assert.deepEqual(page.category, { id: drinks.body.id, name: 'مشروبات', nameEn: 'Drinks' });
    assert.deepEqual(page.products.map(p => p.pricePiasters), [900, 1200, 1500], 'cheapest first');
    assert.deepEqual(page.products.map(p => p.branch.id), [L.branches[1].id, L.branches[2].id, L.branches[0].id]);
    assert.equal(page.products[0].branch.vendor.name, 'Synthetic vendor 1'); assert.equal(page.products[0].branch.openNow, true);
    assert.deepEqual(Object.keys(page.products[0]).sort(), ['branch', 'branchId', 'description', 'id', 'imageId', 'imageUrl', 'name', 'optionGroups', 'pricePiasters', 'section', 'thumbUrl']);

    // Not orderable now: out of stock, a pharmacy, a shop switched off.
    await L.db.product.update({ where: { id: L.products[1].id }, data: { stockQuantity: 0 } });
    await L.db.vendor.update({ where: { id: L.branches[2].vendorId }, data: { category: 'PHARMACY' } });
    try {
      assert.deepEqual((await L.ok(shopper, `/catalog/categories/${drinks.body.id}/products`)).products.map(p => p.id), [L.products[0].id]);
      assert.equal((await home()).body.categories.find(c => c.id === drinks.body.id).products, 1);
    } finally {
      await L.db.product.update({ where: { id: L.products[1].id }, data: { stockQuantity: 100 } });
      await L.db.vendor.update({ where: { id: L.branches[2].vendorId }, data: { category: 'GROCERY' } });
    }
    // A shut shop stays, marked, after the open ones.
    const closure = await L.db.branchClosure.create({ data: { branchId: L.branches[1].id, startsAt: new Date(Date.now() - 60_000), endsAt: new Date(Date.now() + 3_600_000), reason: 'Synthetic closure', createdById: L.admin.id } });
    try {
      const products = (await L.ok(shopper, `/catalog/categories/${drinks.body.id}/products`)).products;
      assert.deepEqual(products.map(p => [p.branch.id, p.branch.openNow]), [[L.branches[2].id, true], [L.branches[0].id, true], [L.branches[1].id, false]]);
    } finally { await L.db.branchClosure.update({ where: { id: closure.id }, data: { removedAt: new Date(), removedById: L.admin.id } }); }

    // Staff see every category with what it gathers, and the region's sections with the category that takes each.
    const staff = (await categories()).body;
    assert.deepEqual(staff.categories.map(c => [c.nameAr, c.products]), [['ألبان', 1], ['مشروبات', 3], ['خضار', 0]]);
    const forms = Object.fromEntries(staff.sections.map(s => [s.form, s.categoryId]));
    assert.equal(forms['مشروبات'], drinks.body.id); assert.equal(forms['البان'], dairy.id);
    for (const actor of [L.merchants[0], L.support, shopper]) assert.equal((await L.api(actor, `/admin/regions/${L.region.id}/product-categories`)).status, 403);
    for (const actor of [L.merchants[0], L.admin]) assert.equal((await L.api(actor, `/catalog/home?regionId=${L.region.id}`)).status, 403);
    assert.equal((await L.api(shopper, '/catalog/categories/missing/products')).status, 404);
    assert.deepEqual((await home(shopper, 'elsewhere')).body, { categories: [], shopKinds: [], featured: [], offers: { enabled: false, items: [] } });
  });

  it('shows a category product as its own shop does, by the price a customer can pay, and never cuts an open shop out', async () => {
    const [b0, b1, b2] = L.branches, make = (branch, data) => L.db.product.create({ data: { branchId: branch.id, section: 'بيتزا', stockQuantity: 5, isApproved: true, ...data } });
    // Nobody pays the 1.00 of the sized product: its cheapest size on the menu is 60.00, dearer than the plain one on offer.
    const size = (name, pricePiasters, position, isAvailable = true) => ({ name, pricePiasters, position, isAvailable });
    const sized = await make(b0, { name: 'Synthetic pizza', description: 'Synthetic cheese', pricePiasters: 100,
      optionGroups: { create: [{ kind: 'SIZE', name: 'Size', minChoices: 1, maxChoices: 1, position: 0, options: { create: [size('Mini', 500, 0, false), size('Small', 6000, 1), size('Large', 9000, 2)] } }] } });
    const offer = await make(b1, { name: 'Synthetic pizza slice', pricePiasters: 2000, wasPricePiasters: 3000 });
    const { id } = (await addCategory({ nameAr: 'بيتزا', nameEn: 'Pizza', sections: ['بيتزا'] })).body;
    const products = async () => (await L.ok(shopper, `/catalog/categories/${id}/products`)).products;
    const page = await products();
    assert.deepEqual(page.map(p => p.id), [offer.id, sized.id]);
    for (const { branch, ...product } of page) assert.deepEqual(product, (await L.ok(shopper, `/branches/${branch.id}/products`)).find(p => p.id === product.id), 'the same product as on its shop page');
    assert.deepEqual(page[1].optionGroups[0].options.map(o => o.pricePiasters), [500, 6000, 9000]); assert.equal(page[0].wasPricePiasters, 3000);

    // Sixty cheaper products of a shut shop fill the page only after the open shops.
    const { count } = await L.db.product.createMany({ data: Array.from({ length: 60 }, (_, i) => ({ branchId: b2.id, name: `Synthetic shut ${i}`, section: 'بيتزا', pricePiasters: 50, stockQuantity: 5, isApproved: true })) });
    const closure = await L.db.branchClosure.create({ data: { branchId: b2.id, startsAt: new Date(Date.now() - 60_000), endsAt: new Date(Date.now() + 3_600_000), reason: 'Synthetic closure', createdById: L.admin.id } });
    try {
      const full = await products();
      assert.equal(full.length, count); assert.deepEqual(full.slice(0, 3).map(p => [p.id, p.branch.openNow]), [[offer.id, true], [sized.id, true], [full[2].id, false]]);
    } finally {
      await L.db.branchClosure.update({ where: { id: closure.id }, data: { removedAt: new Date(), removedById: L.admin.id } });
      await L.db.product.deleteMany({ where: { section: 'بيتزا' } });
    }
  });

  it('edits with a version and takes a category down with a reason, both audited', async () => {
    const row = (await categories()).body.categories.find(c => c.nameAr === 'خضار');
    const edit = { nameAr: 'خضار وفاكهة', nameEn: 'Fruit & veg', sections: ['خضروات', 'مشروبات'], sortOrder: 3, expectedVersion: row.version };
    const results = await Promise.all([1, 2].map(() => L.api(L.admin, `/product-categories/${row.id}`, 'PATCH', edit)));
    assert.deepEqual(results.map(r => r.status).sort(), [200, 409], 'one edit wins a race');
    assert.equal((await L.api(L.admin, `/product-categories/${row.id}`, 'PATCH', { ...edit, nameAr: 'مشروبات', expectedVersion: 1 })).status, 409, 'a name already taken');
    assert.equal((await L.api(L.merchants[0], `/product-categories/${row.id}`, 'PATCH', { ...edit, expectedVersion: 1 })).status, 403);
    assert.equal((await home()).body.categories.find(c => c.id === row.id).products, 2, 'now gathers two drinks too («المشروبات» is another section)');
    assert.equal((await L.api(L.admin, `/product-categories/${row.id}`, 'DELETE', {})).status, 400, 'a reason is required');
    assert.equal((await L.api(L.admin, `/product-categories/${row.id}`, 'DELETE', { reason: 'Synthetic: merged' })).status, 200);
    assert.equal((await L.api(L.admin, `/product-categories/${row.id}`, 'DELETE', { reason: 'again' })).status, 409);
    assert.equal((await home()).body.categories.some(c => c.id === row.id), false);
    assert.equal((await L.api(shopper, `/catalog/categories/${row.id}/products`)).status, 404);
    assert.equal(await audits('CATEGORY_UPDATED'), 1); assert.equal(await audits('CATEGORY_REMOVED'), 1);
    const stored = await L.db.productCategory.findUnique({ where: { id: row.id } });
    assert.ok(stored.removedAt && stored.removedById === L.admin.id && stored.removeReason === 'Synthetic: merged', 'taken down, not deleted');
    assert.equal((await addCategory({ nameAr: 'خضار وفاكهة', nameEn: 'Fruit', sections: ['فاكهة'] })).status, 201, 'a taken-down name is free again');
  });

  it('features active shops of the region in order until they end, audited', async () => {
    for (const [actor, status] of [[shopper, 403], [L.merchants[0], 403], [L.support, 403], [await L.user('ADMIN', 'outsider'), 404]]) assert.equal((await feature({ branchId: L.branches[0].id }, actor)).status, status);
    for (const bad of [{}, { branchId: L.branches[0].id, sortOrder: -1 }, { branchId: L.branches[0].id, endsAt: '2020-01-01T00:00:00Z' }, { branchId: L.branches[0].id, endsAt: 'soon' }, { branchId: L.branches[0].id, extra: 1 }]) assert.equal((await feature(bad)).status, 400, JSON.stringify(bad));
    assert.equal((await feature({ branchId: 'missing' })).status, 404);
    await L.db.vendor.update({ where: { id: L.branches[2].vendorId }, data: { category: 'PHARMACY' } });
    assert.equal((await feature({ branchId: L.branches[2].id })).status, 404, 'never a pharmacy');
    await L.db.vendor.update({ where: { id: L.branches[2].vendorId }, data: { category: 'GROCERY' } });

    const key = randomUUID(), second = await feature({ branchId: L.branches[0].id, sortOrder: 2 }, L.admin, key);
    assert.equal(second.status, 201, JSON.stringify(second.body));
    assert.deepEqual((await feature({ branchId: L.branches[0].id, sortOrder: 2 }, L.admin, key)).body, second.body);
    assert.equal((await feature({ branchId: L.branches[0].id, sortOrder: 5 })).status, 409, 'already featured');
    const first = (await feature({ branchId: L.branches[1].id, sortOrder: 1, endsAt: new Date(Date.now() + 86_400_000).toISOString() })).body;
    const shown = (await home()).body.featured;
    assert.deepEqual(shown.map(s => s.id), [L.branches[1].id, L.branches[0].id], 'by order');
    assert.equal(shown[0].vendor.name, 'Synthetic vendor 1'); assert.equal(shown[0].openNow, true); assert.ok('rating' in shown[0]);

    // An end date that passed hides it at once; featuring the shop again takes the ended row down first.
    await L.db.$executeRaw`UPDATE "FeaturedShop" SET "createdAt"=now()-interval '2 days', "endsAt"=now()-interval '1 minute' WHERE id=${first.id}`;
    assert.deepEqual((await home()).body.featured.map(s => s.id), [L.branches[0].id]);
    const staff = await L.ok(L.admin, `/admin/regions/${L.region.id}/featured-shops`);
    assert.deepEqual(staff.map(s => [s.branchId, s.ended, s.shown]), [[L.branches[1].id, true, false], [L.branches[0].id, false, true]]);
    assert.equal(staff[1].shopName, 'Synthetic vendor 0 – Synthetic branch 0');
    const again = (await feature({ branchId: L.branches[1].id, sortOrder: 0 })).body;
    assert.deepEqual((await home()).body.featured.map(s => s.id), [L.branches[1].id, L.branches[0].id]);
    assert.equal((await L.db.featuredShop.findUnique({ where: { id: first.id } })).removeReason, 'Ended');

    // A shop switched off drops out by itself; staff still see it, marked.
    await L.db.vendorBranch.update({ where: { id: L.branches[0].id }, data: { isActive: false } });
    try {
      assert.deepEqual((await home()).body.featured.map(s => s.id), [L.branches[1].id]);
      assert.equal((await L.ok(L.admin, `/admin/regions/${L.region.id}/featured-shops`)).find(s => s.id === second.body.id).shown, false);
    } finally { await L.db.vendorBranch.update({ where: { id: L.branches[0].id }, data: { isActive: true } }); }

    assert.equal((await L.api(L.merchants[0], `/featured-shops/${again.id}`, 'DELETE', { reason: 'x' })).status, 403);
    assert.equal((await L.api(L.admin, `/featured-shops/${again.id}`, 'DELETE', { reason: 'Synthetic: season over' })).status, 200);
    assert.equal((await L.api(L.admin, `/featured-shops/${again.id}`, 'DELETE', { reason: 'again' })).status, 409);
    assert.deepEqual((await home()).body.featured.map(s => s.id), [L.branches[0].id]);
    assert.equal(await audits('SHOP_FEATURED'), 3); assert.equal(await audits('SHOP_UNFEATURED'), 2);
    for (const actor of [L.merchants[0], shopper]) assert.equal((await L.api(actor, `/admin/regions/${L.region.id}/featured-shops`)).status, 403);
  });

  it('keeps the offers row empty and off while promotions are closed for real orders (D12)', async () => {
    const now = Date.now(), promo = async (code, change = {}) => {
      const row = await L.db.promotion.create({ data: { regionId: L.region.id, code, kind: 'FIXED_GOODS', amountPiasters: 500, startsAt: new Date(now - 60_000), endsAt: new Date(now + 86_400_000), perCustomerLimit: 1, totalLimit: 10, funding: 'PLATFORM', createdById: L.admin.id, updatedById: L.admin.id, ...change } });
      await L.db.promotion.update({ where: { id: row.id }, data: { status: 'ACTIVE', activatedById: L.support.id, activatedAt: new Date() } });
      return row;
    };
    const open = await promo('HOME-5', { branchId: L.branches[0].id, funding: 'MERCHANT' }), personal = await promo('MINE-5', { ownerCustomerId: shopper.id, totalLimit: 1 });
    await promo('LATER-5', { startsAt: new Date(now + 3_600_000) }); await promo('PLATFORM-5');
    const used = await promo('USED-5'); await L.db.promotion.update({ where: { id: used.id }, data: { redeemedCount: 10 } });
    const before = process.env.PROMOTIONS_ACCOUNTING_APPROVED;
    try {
      delete process.env.PROMOTIONS_ACCOUNTING_APPROVED;
      assert.deepEqual((await home()).body.offers, { enabled: false, items: [] }, 'no discounts are shown while D12 is open');
      process.env.PROMOTIONS_ACCOUNTING_APPROVED = 'true';
      const offers = (await home()).body.offers;
      assert.equal(offers.enabled, true);
      assert.deepEqual(offers.items.map(o => o.id), [open.id], 'never a personal credit, a code not started or used up, or a platform-funded one');
      assert.deepEqual([offers.items[0].code, offers.items[0].amountPiasters, offers.items[0].shop.id], ['HOME-5', 500, L.branches[0].id]);
      assert.equal(personal.ownerCustomerId, shopper.id);
    } finally { if (before === undefined) delete process.env.PROMOTIONS_ACCOUNTING_APPROVED; else process.env.PROMOTIONS_ACCOUNTING_APPROVED = before; }
  });
});
