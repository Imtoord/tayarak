import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { openRecoveryLab } from './recovery-fixture.mjs';

const place = (change = {}) => ({ label: 'البيت', details: 'شارع تجريبي 5، الدور التاني', latitude: 27.008, longitude: 31.008, ...change });
describe('Saved addresses and search', () => {
  let L, owner, other;
  const add = (actor, body = place(), key) => L.api(actor, '/customer/addresses', 'POST', body, key);
  const list = async actor => (await L.ok(actor, '/customer/addresses')).items;
  before(async () => { L = await openRecoveryLab({ vendors: 3 }); owner = await L.user('CUSTOMER', 'address owner'); other = await L.user('CUSTOMER', 'someone else'); });
  after(async () => { await L?.close(); });

  it('keeps addresses private, versioned and limited, and forgets a removed one', async () => {
    const key = randomUUID(), first = await add(owner, place(), key); assert.equal(first.status, 201); assert.equal((await add(owner, place(), key)).body.id, first.body.id);
    const second = (await add(owner, place({ label: 'الشغل' }))).body, id = first.body.id;
    assert.deepEqual((await list(owner)).map(row => row.label), ['الشغل', 'البيت']); await L.ok(owner, `/customer/addresses/${id}/used`, 'POST'); assert.deepEqual((await list(owner)).map(row => row.label), ['البيت', 'الشغل']);
    assert.deepEqual(await list(other), []);
    for (const [method, path, body] of [['PATCH', id, { ...place(), expectedVersion: 0 }], ['POST', `${id}/used`]]) assert.equal((await L.api(other, `/customer/addresses/${path}`, method, body)).status, 404);
    await L.ok(other, `/customer/addresses/${id}`, 'DELETE'); assert.equal((await list(owner)).length, 2, 'removing never reaches another account');
    for (const actor of [L.admin, L.support, L.merchants[0]]) assert.equal((await L.api(actor, '/customer/addresses')).status, 403);
    const edits = await Promise.all(['أ', 'ب'].map(label => L.api(owner, `/customer/addresses/${id}`, 'PATCH', { ...place({ label }), expectedVersion: 0 }))); assert.deepEqual(edits.map(row => row.status).sort(), [200, 409]);
    for (const bad of [{ latitude: 91 }, { longitude: '31' }, { label: '' }, { label: 'x'.repeat(41) }, { details: 'x'.repeat(401) }, { phone: '1' }]) assert.equal((await add(owner, place(bad))).status, 400);
    const many = await Promise.all(Array.from({ length: 12 }, () => add(owner))); assert.ok(many.every(row => [201, 409].includes(row.status))); assert.ok((await list(owner)).length <= 10); assert.ok(await L.db.customerAddress.count({ where: { customerId: owner.id } }) <= 10);
    await L.ok(owner, `/customer/addresses/${second.id}`, 'DELETE'); assert.equal(await L.db.customerAddress.count({ where: { id: second.id } }), 0);
    assert.equal(await L.db.mutationReceipt.count({ where: { actorId: owner.id, result: { string_contains: 'شارع' } } }), 0);
    const receipts = await L.db.mutationReceipt.findMany({ where: { actorId: owner.id } }); assert.doesNotMatch(JSON.stringify(receipts), /شارع/);
  });

  it('finds shops and products the way people type, and only what can be ordered now', async () => {
    const find = (q, actor = owner, regionId = L.region.id) => L.api(actor, `/catalog/search?regionId=${regionId}&q=${encodeURIComponent(q)}`), names = async q => (await find(q)).body.products.map(row => row.name);
    const set = (i, data) => L.db.product.update({ where: { id: L.products[i].id }, data });
    await set(0, { name: 'قهوة أصلية' }); await set(1, { name: 'بسكوت بالقهوة', pricePiasters: 1 }); await set(2, { name: '100% عصير' });
    for (const q of ['قهوه', 'قهوة', 'قهـوة']) assert.deepEqual(await names(q), ['قهوة أصلية', 'بسكوت بالقهوة'], q); assert.deepEqual(await names('اصليه'), ['قهوة أصلية']);
    assert.deepEqual(await names('0%'), ['100% عصير']); assert.deepEqual(await names('%%'), []); assert.deepEqual(await names('__'), []); assert.deepEqual(await names("' OR '1'='1"), []);
    const hit = (await find('اصليه')).body.products[0]; assert.equal(hit.branch.id, L.branches[0].id); assert.equal(hit.imageId, null); assert.deepEqual(Object.keys(hit).sort(), ['branch', 'branchId', 'id', 'imageId', 'imageUrl', 'name', 'pricePiasters', 'thumbUrl']);
    assert.equal((await find('SYNTHETIC BRANCH')).body.shops.length, 3);
    for (const data of [{ isApproved: false }, { isAvailable: false }, { stockQuantity: 0 }]) { await set(0, data); assert.deepEqual(await names('اصليه'), []); await set(0, { isApproved: true, isAvailable: true, stockQuantity: 100 }); }
    await L.db.vendor.update({ where: { id: L.branches[0].vendorId }, data: { category: 'PHARMACY' } }); assert.deepEqual(await names('اصليه'), []); assert.equal((await find('synthetic vendor 0')).body.shops.length, 0);
    assert.deepEqual((await find('قهوه', owner, 'elsewhere')).body, { shops: [], products: [] });
    for (const q of ['', 'ق', 'x'.repeat(61)]) assert.equal((await find(q)).status, 400); assert.equal((await find('قهوه', L.merchants[0])).status, 403);
  });
  it('filters to shops open now, sorts products by price, and suggests names as people type (Phase 4)', async () => {
    const q = (query, actor = owner) => L.api(actor, `/catalog/search?regionId=${L.region.id}&${query}`);
    for (const [i, name, price] of [[1, 'شاي أخضر', 900], [2, 'شاي فتلة', 300]]) await L.db.product.update({ where: { id: L.products[i].id }, data: { name, pricePiasters: price, isApproved: true, isAvailable: true, stockQuantity: 5 } });
    const cheap = (await q('q=' + encodeURIComponent('شاي') + '&sort=price')).body.products.map(p => p.pricePiasters);
    assert.deepEqual(cheap, [...cheap].sort((a, b) => a - b));
    const closure = await L.db.branchClosure.create({ data: { branchId: L.branches[2].id, startsAt: new Date(Date.now() - 60_000), endsAt: new Date(Date.now() + 3_600_000), reason: 'Synthetic closure', createdById: L.admin.id } });
    try {
      const open = (await q('q=' + encodeURIComponent('شاي') + '&openNow=true')).body;
      assert.ok(open.products.every(p => p.branch.openNow) && !open.products.some(p => p.branchId === L.branches[2].id));
      assert.ok((await q('q=' + encodeURIComponent('شاي'))).body.products.some(p => p.branchId === L.branches[2].id), 'without the filter a shut shop is shown, marked');
    } finally { await L.db.branchClosure.update({ where: { id: closure.id }, data: { removedAt: new Date(), removedById: L.admin.id } }); }
    for (const bad of ['q=xx&openNow=yes', 'q=xx&sort=rating']) assert.equal((await q(bad)).status, 400);
    const suggest = async text => (await L.ok(owner, `/catalog/suggest?regionId=${L.region.id}&q=${encodeURIComponent(text)}`)).suggestions;
    assert.ok((await suggest('شاى')).includes('شاي فتلة'), 'the way people type');
    assert.deepEqual(await suggest('ش'), []);
    assert.ok((await suggest('synthetic v')).some(n => n.startsWith('Synthetic vendor')));
    assert.equal((await L.api(L.merchants[0], `/catalog/suggest?regionId=${L.region.id}&q=xx`)).status, 403);
  });
});
