import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { openRecoveryLab } from './recovery-fixture.mjs';

// «الأقسام والأنواع» (docs/production/SHOP_KINDS.md): kinds of shop the staff add, and the sections of a shop's menu.
describe('Shop kinds and menu sections', { concurrency: false }, () => {
  let L, owner, shopper, fruit;
  const kind = (body, actor = owner, key = randomUUID()) => L.api(actor, '/admin/shop-kinds', 'POST', body, key);
  const setKind = (vendorId, body, actor = L.admin) => L.api(actor, `/vendors/${vendorId}/kind`, 'PATCH', { reason: 'Synthetic', ...body });
  const section = (branchId, body, actor = L.admin) => L.api(actor, `/branches/${branchId}/sections`, 'PATCH', { reason: 'Synthetic', ...body });
  const audits = action => L.db.auditLog.count({ where: { action } });
  const veg = { nameAr: 'خضار وفاكهة', nameEn: 'Fruit and vegetables', emoji: '🥬', sortOrder: 1 };
  before(async () => {
    L = await openRecoveryLab({ vendors: 4 }); shopper = await L.user('CUSTOMER', 'kind shopper'); owner = await L.user('SUPER_ADMIN', 'owner');
    await L.db.vendor.updateMany({ where: { id: { in: [L.branches[0].vendorId, L.branches[1].vendorId] } }, data: { category: 'OTHER' } });
    await L.db.vendor.update({ where: { id: L.branches[3].vendorId }, data: { category: 'PHARMACY' } });
  }, { timeout: 180_000 });
  after(() => L?.close());

  it('only a super admin adds a kind, with a real name and one emoji', async () => {
    for (const actor of [shopper, L.merchants[0], L.support, L.admin]) assert.equal((await kind(veg, actor)).status, 403);
    for (const bad of [{ ...veg, nameAr: 'خ' }, { ...veg, nameEn: '' }, { ...veg, emoji: 'خضار' }, { ...veg, emoji: '<b>' }, { ...veg, emoji: undefined }, { ...veg, sortOrder: 100 }, { ...veg, extra: 1 }]) assert.equal((await kind(bad)).status, 400, JSON.stringify(bad));
    for (const nameAr of ['صيدلية', 'صيدليات', 'مطعم', 'بقالة', 'محل تاني']) assert.equal((await kind({ ...veg, nameAr })).status, 409, `${nameAr} is a fixed kind`);
    assert.equal(await L.db.shopKind.count(), 0);
    const key = randomUUID(), made = await kind(veg, owner, key);
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.deepEqual((await kind(veg, owner, key)).body, made.body, 'the same key repeats the answer');
    fruit = made.body;
    assert.equal((await kind({ ...veg, nameAr: 'خضار وفاكهه' })).status, 409, 'one kind of a name, however typed');
    for (const emoji of ['👨‍🍳', '✂️', '🧵']) { const row = await kind({ nameAr: `نوع ${emoji}`, nameEn: 'Kind', emoji }); assert.equal(row.status, 201, emoji); assert.equal((await L.api(owner, `/admin/shop-kinds/${row.body.id}`, 'DELETE', { reason: 'Synthetic' })).status, 200); }
    for (const actor of [shopper, L.merchants[0], L.support]) assert.equal((await L.api(actor, '/admin/shop-kinds')).status, 403);
    assert.deepEqual(await L.ok(L.admin, '/admin/shop-kinds'), [{ ...fruit, shops: 0 }]);
  });

  it('gives a kind to a shop outside the fixed kinds only, and never over somebody else\'s change', async () => {
    const [b0, , b2, b3] = L.branches;
    for (const [actor, status] of [[shopper, 403], [L.merchants[0], 403], [await L.user('ADMIN', 'elsewhere'), 404]]) assert.equal((await setKind(b0.vendorId, { kindId: fruit.id, expectedKindId: null }, actor)).status, status);
    for (const branch of [b2, b3]) assert.equal((await setKind(branch.vendorId, { kindId: fruit.id, expectedKindId: null })).status, 409, 'a grocery and a pharmacy stay what they are');
    await assert.rejects(L.db.vendor.update({ where: { id: b3.vendorId }, data: { kindId: fruit.id } }), /Vendor_kind_of_other/);
    assert.equal((await setKind(b0.vendorId, { kindId: 'missing', expectedKindId: null })).status, 409);
    assert.equal((await setKind(b0.vendorId, { kindId: fruit.id, expectedKindId: null })).status, 200);
    assert.equal((await setKind(b0.vendorId, { kindId: null, expectedKindId: null })).status, 409);
    const place = { regionId: L.region.id, label: 'Synthetic', addressText: 'Synthetic', latitude: 27, longitude: 31 };
    const add = body => L.api(L.admin, '/vendors', 'POST', { name: 'Synthetic fruit shop', branch: place, reason: 'Synthetic', ...body });
    assert.equal((await add({ category: 'GROCERY', kindId: fruit.id })).status, 400);
    assert.equal((await add({ category: 'OTHER', kindId: 'missing' })).status, 409);
    const made = await add({ category: 'OTHER', kindId: fruit.id });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const rows = await L.ok(L.admin, `/vendors?regionId=${L.region.id}`);
    assert.deepEqual(rows.find(v => v.id === made.body.id).kind, { id: fruit.id, nameAr: veg.nameAr, nameEn: veg.nameEn, emoji: '🥬' });
    assert.equal(rows.find(v => v.id === b2.vendorId).kind, null);
    assert.equal((await L.ok(L.admin, '/admin/shop-kinds'))[0].shops, 2);
    assert.equal(await audits('VENDOR_KIND_SET'), 1);
    const log = await L.ok(L.admin, `/admin/regions/${L.region.id}/activity`);
    assert.ok(log.items.some(row => row.action === 'VENDOR_KIND_SET'));
  });

  it('shows a customer only the kinds of their region that sell something, and lists the shops of one', async () => {
    const mine = [{ id: fruit.id, nameAr: veg.nameAr, nameEn: veg.nameEn, emoji: '🥬' }], read = region => L.ok(shopper, `/catalog/shop-kinds?regionId=${region}`);
    assert.deepEqual(await read(L.region.id), mine); assert.deepEqual(await read('elsewhere'), []);
    assert.deepEqual((await L.ok(shopper, `/catalog/home?regionId=${L.region.id}`)).shopKinds, mine);
    assert.equal((await L.api(L.admin, `/catalog/shop-kinds?regionId=${L.region.id}`)).status, 403);
    const shops = await L.ok(shopper, `/catalog/branches?regionId=${L.region.id}&kind=${fruit.id}`);
    assert.deepEqual(shops.map(b => [b.id, b.vendor.category]), [[L.branches[0].id, 'OTHER']], 'an installed app goes on reading OTHER');
    assert.equal((await L.ok(shopper, `/catalog/branches?regionId=${L.region.id}`)).length, 3, 'without the filter nothing changes');
    await L.db.product.update({ where: { id: L.products[0].id }, data: { stockQuantity: 0 } });
    assert.deepEqual(await read(L.region.id), [], 'a tap never opens an empty page');
    await L.db.product.update({ where: { id: L.products[0].id }, data: { stockQuantity: 100 } });
  });

  it('edits a kind by version, and taking it down leaves its shops open', async () => {
    const path = `/admin/shop-kinds/${fruit.id}`, next = { ...veg, nameAr: 'خضروات', expectedVersion: 0 };
    assert.equal((await L.api(L.admin, path, 'PATCH', next)).status, 403);
    assert.equal((await L.api(owner, path, 'PATCH', next)).status, 200);
    assert.equal((await L.api(owner, path, 'PATCH', { ...next, nameAr: 'فاكهة' })).status, 409, 'a stale version');
    assert.equal((await L.api(owner, '/admin/shop-kinds/missing', 'PATCH', { ...next, nameAr: 'فاكهة' })).status, 404);
    assert.equal((await L.api(L.admin, path, 'DELETE', { reason: 'Synthetic' })).status, 403);
    assert.deepEqual((await L.api(owner, path, 'DELETE', { reason: 'Synthetic' })).body, { id: fruit.id, removed: true, shops: 2 });
    assert.equal((await L.api(owner, path, 'DELETE', { reason: 'Synthetic' })).status, 404);
    const shop = await L.db.vendor.findUnique({ where: { id: L.branches[0].vendorId } });
    assert.deepEqual([shop.kindId, shop.category, shop.isActive], [null, 'OTHER', true]);
    assert.deepEqual(await L.ok(L.admin, '/admin/shop-kinds'), []);
    assert.equal((await kind({ ...veg, nameAr: 'خضروات' })).status, 201, 'its name is free again');
  });

  it('renames, joins and fills the sections of a menu without taking a product off it', async () => {
    const [b0, b1] = L.branches, make = (name, s, branchId = b0.id) => L.db.product.create({ data: { branchId, name, section: s, pricePiasters: 500, stockQuantity: 5, isApproved: true } });
    const a = await make('A', 'عصاير'), b = await make('B', ' عصاير '), c = await make('C', null), other = await make('D', 'عصاير', b1.id);
    const sections = async () => Object.fromEntries((await L.db.product.findMany({ where: { id: { in: [a.id, b.id, c.id, other.id] } } })).map(p => [p.name, p.section]));
    for (const actor of [shopper, L.merchants[0], L.support]) assert.equal((await section(b0.id, { name: 'مشروبات', from: 'عصاير' }, actor)).status, 403);
    assert.equal((await section(b0.id, { name: 'مشروبات', from: 'عصاير' }, await L.user('ADMIN', 'no region'))).status, 404);
    for (const bad of [{ name: 'x' }, { name: 'x', from: 'عصاير', productIds: [a.id] }, { name: 'عصاير', from: 'عصاير' }, { name: '', from: 'عصاير' }, { name: 'x', productIds: [] }, { name: 'x', productIds: [a.id, a.id] }, { name: 'س'.repeat(61), from: 'عصاير' }]) assert.equal((await section(b0.id, bad)).status, 400, JSON.stringify(bad));
    const home = await L.ok(L.admin, `/admin/regions/${L.region.id}/product-categories`, 'POST', { nameAr: 'عصاير', nameEn: 'Juice', sections: ['عصاير'] });
    assert.deepEqual((await section(b0.id, { name: 'مشروبات', from: 'عصاير' })).body, { branchId: b0.id, name: 'مشروبات', products: 2 });
    assert.deepEqual(await sections(), { A: 'مشروبات', B: 'مشروبات', C: null, D: 'عصاير' }, 'only this shop');
    assert.equal((await L.ok(shopper, `/catalog/categories/${home.id}/products`)).products.length, 3, 'the home category follows the new name');
    const row = await L.db.product.findUnique({ where: { id: a.id } });
    assert.deepEqual([row.version, row.isApproved], [1, true]);
    assert.equal((await section(b0.id, { name: 'مشروبات', from: 'عصاير' })).status, 409, 'nothing is left under the old name');
    assert.equal((await section(b0.id, { name: 'جديد', productIds: [c.id, other.id] })).status, 409, 'never a product of another shop');
    assert.deepEqual(await sections(), { A: 'مشروبات', B: 'مشروبات', C: null, D: 'عصاير' });
    assert.equal((await section(b0.id, { name: 'جديد', productIds: [c.id, a.id] })).body.products, 2);
    assert.equal((await section(b0.id, { name: null, from: 'جديد' })).body.products, 2);
    assert.deepEqual(await sections(), { A: null, B: 'مشروبات', C: null, D: 'عصاير' });
    assert.equal(await audits('MENU_SECTION_SET'), 3);
  });
});
