import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { openRecoveryLab } from './recovery-fixture.mjs';

describe('Favorites and reorder', { concurrency: false }, () => {
  let L, shopper, other, order;
  const fav = (actor, kind, id, method = 'PUT', key) => L.api(actor, `/customer/favorites/${kind}/${id}`, method, undefined, key);
  const list = actor => L.ok(actor, '/customer/favorites');
  before(async () => {
    L = await openRecoveryLab({ vendors: 3 });
    shopper = await L.user('CUSTOMER'); other = await L.user('CUSTOMER', 'other');
    order = await L.order(2, { qty: 3 });
  }, { timeout: 180_000 });
  after(async () => { await L?.close(); });

  it('allows customers only, and never shows one customer the rows of another', async () => {
    const [p] = L.products;
    for (const actor of [L.merchantOf(L.branches[0].id), L.admin, L.support, L.finance ?? L.support, await L.rider()]) {
      assert.equal((await L.api(actor, '/customer/favorites')).status, 403);
      assert.equal((await fav(actor, 'products', p.id)).status, 403);
      assert.equal((await fav(actor, 'branches', L.branches[0].id, 'DELETE')).status, 403);
    }
    assert.equal((await L.api(null, '/customer/favorites')).status, 401);
    assert.equal((await fav(null, 'products', p.id)).status, 401);
    assert.equal((await fav(shopper, 'products', p.id)).status, 200);
    assert.equal((await list(other)).items.length, 0);
    assert.equal((await fav(other, 'products', p.id, 'DELETE')).status, 200);
    assert.equal((await list(shopper)).items.length, 1, 'another customer cannot remove it');
    assert.equal((await fav(shopper, 'products', p.id, 'DELETE')).status, 200);
  });

  it('is idempotent, refuses duplicates under parallel requests, and shows current state', async () => {
    const [p0, p1] = L.products, b = L.branches[0];
    const same = randomUUID(); assert.equal((await fav(shopper, 'products', p0.id, 'PUT', same)).status, 200); assert.equal((await fav(shopper, 'products', p0.id, 'PUT', same)).status, 200);
    const results = await Promise.all(Array.from({ length: 8 }, () => fav(shopper, 'products', p1.id)));
    assert.ok(results.every(r => r.status === 200), JSON.stringify(results.map(r => r.status)));
    assert.equal((await Promise.all(Array.from({ length: 6 }, () => fav(shopper, 'branches', b.id)))).filter(r => r.status === 200).length, 6);
    assert.equal(await L.db.favorite.count({ where: { customerId: shopper.id } }), 3);
    const shown = await list(shopper), product = shown.items.find(i => i.id === p1.id), branch = shown.items.find(i => i.kind === 'BRANCH');
    assert.deepEqual([product.kind, product.name, product.pricePiasters, product.orderable], ['PRODUCT', p1.name, p1.pricePiasters, true]);
    assert.deepEqual([branch.label, branch.vendorName, branch.open], [b.label, 'Synthetic vendor 0', true]);
    await L.db.product.update({ where: { id: p1.id }, data: { pricePiasters: 1500, stockQuantity: 0 } });
    const changed = (await list(shopper)).items.find(i => i.id === p1.id); assert.deepEqual([changed.pricePiasters, changed.orderable, changed.available], [1500, false, false]);
    await L.db.product.update({ where: { id: p1.id }, data: { stockQuantity: 100, pricePiasters: p1.pricePiasters } });
    await L.db.vendorBranch.update({ where: { id: b.id }, data: { isActive: false } });
    assert.equal((await list(shopper)).items.find(i => i.kind === 'BRANCH').open, false);
    assert.equal((await fav(other, 'branches', b.id)).status, 404, 'a closed shop is not visible');
    await L.db.vendorBranch.update({ where: { id: b.id }, data: { isActive: true } });
    assert.equal((await fav(shopper, 'products', p0.id, 'DELETE')).status, 200); assert.equal((await fav(shopper, 'products', p0.id, 'DELETE')).status, 200);
    assert.equal((await fav(shopper, 'products', 'nothing-here')).status, 404);
  });

  it('hides unapproved, pharmacy and deleted items and refuses to favorite them', async () => {
    const hidden = await L.db.product.create({ data: { branchId: L.branches[1].id, name: 'Secret draft', pricePiasters: 777, stockQuantity: 5, isApproved: false } });
    assert.equal((await fav(shopper, 'products', hidden.id)).status, 404);
    const pharmacy = await L.db.vendor.create({ data: { name: 'Synthetic pharmacy', category: 'PHARMACY' } });
    const pb = await L.db.vendorBranch.create({ data: { vendorId: pharmacy.id, regionId: L.region.id, label: 'Synthetic pharmacy branch', addressText: 'x', latitude: 27.1, longitude: 31.1 } });
    const medicine = await L.db.product.create({ data: { branchId: pb.id, name: 'Secret medicine', pricePiasters: 888, stockQuantity: 5, isApproved: true } });
    assert.equal((await fav(shopper, 'products', medicine.id)).status, 404); assert.equal((await fav(shopper, 'branches', pb.id)).status, 404);
    const visible = await L.db.product.create({ data: { branchId: L.branches[1].id, name: 'Soon hidden', pricePiasters: 555, stockQuantity: 5, isApproved: true } });
    assert.equal((await fav(shopper, 'products', visible.id)).status, 200);
    await L.db.product.update({ where: { id: visible.id }, data: { isApproved: false } });
    const row = (await list(shopper)).items.find(i => i.id === visible.id);
    assert.deepEqual([row.available, row.name, row.pricePiasters, row.imageId, row.shop], [false, null, null, null, null], 'a hidden product links to no shop');
    assert.doesNotMatch(JSON.stringify(await list(shopper)), /Soon hidden|555/);
    await L.db.product.delete({ where: { id: visible.id } });
    assert.ok(!(await list(shopper)).items.some(i => i.id === visible.id), 'a deleted product leaves the list without an error');
    assert.equal((await L.api(shopper, '/customer/favorites')).status, 200);
  });

  it('links each favorite to the shop it opens, and to none once the shop is gone', async () => {
    const customer = await L.user('CUSTOMER'), b = L.branches[2], p = L.products[2];
    for (const [kind, id] of [['products', p.id], ['branches', b.id]]) assert.equal((await fav(customer, kind, id)).status, 200);
    let items = (await list(customer)).items;
    const expected = { id: b.id, regionId: L.region.id, label: b.label, vendor: { name: 'Synthetic vendor 2', category: 'GROCERY', logo: null, cover: null } };
    for (const item of items) { const { openNow, nextOpensAt, ...shop } = item.shop; assert.deepEqual(shop, expected, item.kind); assert.equal(typeof openNow, 'boolean'); }
    const catalog = (await L.ok(customer, `/catalog/branches?regionId=${L.region.id}`)).find?.(row => row.id === b.id) ?? null;
    if (catalog) assert.deepEqual(Object.keys(catalog).filter(k => k in items[0].shop).sort(), Object.keys(items[0].shop).filter(k => k in catalog).sort());
    await L.db.vendorBranch.update({ where: { id: b.id }, data: { isActive: false } });
    try {
      items = (await list(customer)).items;
      assert.ok(items.every(item => item.shop === null), 'a switched-off shop is not opened from favorites');
    } finally { await L.db.vendorBranch.update({ where: { id: b.id }, data: { isActive: true } }); }
  });

  it('shows a product sold by size at its cheapest size, not at the product price that nobody pays', async () => {
    const customer = await L.user('CUSTOMER'), size = (name, pricePiasters, position, isAvailable = true) => ({ name, pricePiasters, position, isAvailable });
    const pizza = await L.db.product.create({ data: { branchId: L.branches[2].id, name: 'Synthetic pizza', pricePiasters: 100, stockQuantity: 5, isApproved: true,
      optionGroups: { create: [{ kind: 'SIZE', name: 'Size', minChoices: 1, maxChoices: 1, position: 0, options: { create: [size('Mini', 4000, 0, false), size('Small', 6000, 1), size('Large', 9000, 2)] } }] } } });
    assert.equal((await fav(customer, 'products', pizza.id)).status, 200);
    assert.equal((await list(customer)).items[0].pricePiasters, 6000);
  });

  it('refuses beyond the cap with 409 and keeps the table honest', async () => {
    const full = await L.user('CUSTOMER', 'full'), branch = L.branches[2].id;
    const rows = Array.from({ length: 100 }, () => L.db.product.create({ data: { branchId: branch, name: 'Cap item', pricePiasters: 100, stockQuantity: 1, isApproved: true } }));
    const made = await Promise.all(rows);
    for (let i = 0; i < 100; i += 10) await L.db.favorite.createMany({ data: made.slice(i, i + 10).map(p => ({ customerId: full.id, productId: p.id })) });
    assert.equal((await fav(full, 'branches', branch)).status, 409);
    assert.equal((await fav(full, 'products', made[0].id)).status, 200, 'an existing favorite is not counted twice');
    assert.equal((await fav(full, 'products', made[0].id, 'DELETE')).status, 200);
    assert.equal((await fav(full, 'branches', branch)).status, 200);
    assert.equal((await fav(full, 'branches', branch, 'DELETE')).status, 200);
    const [a, b] = await Promise.all([fav(full, 'products', L.products[0].id), fav(full, 'products', L.products[1].id)]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409], 'two parallel adds cannot pass the cap');
    assert.equal(await L.db.favorite.count({ where: { customerId: full.id } }), 100);
    await assert.rejects(L.db.favorite.create({ data: { customerId: full.id } }), /one_target|Favorite/);
    await assert.rejects(L.db.favorite.create({ data: { customerId: full.id, productId: made[1].id, branchId: branch } }), /one_target|Favorite/);
    await assert.rejects(L.db.favorite.create({ data: { customerId: full.id, productId: made[1].id } }), /Unique|unique|Favorite/);
  });

  it('shows a reorder preview that never changes anything and never uses old prices', async () => {
    const [p0, p1] = L.products, before = JSON.stringify([await L.db.cart.count(), await L.db.cartItem.count(), await L.db.order.count(), await L.db.mutationReceipt.count({ where: { actorId: order.customer.id } })]);
    await L.db.product.update({ where: { id: p0.id }, data: { pricePiasters: 1234 } });
    await L.db.product.update({ where: { id: p1.id }, data: { stockQuantity: 2 } });
    const preview = (await L.api(order.customer, `/customer/orders/${order.id}/reorder-preview`, 'POST')).body;
    const a = preview.lines.find(l => l.productId === p0.id), b = preview.lines.find(l => l.productId === p1.id);
    assert.deepEqual([a.oldQty, a.oldUnitPricePiasters, a.currentUnitPricePiasters, a.orderable, a.reason, a.addableQty], [3, 1000, 1234, true, 'PRICE_CHANGED', 3]);
    assert.deepEqual([b.oldQty, b.currentUnitPricePiasters, b.orderable, b.addableQty, b.qtyLimitedByStock], [3, 1001, true, 2, true]);
    assert.equal(preview.totalAtCurrentPricesPiasters, 3 * 1234 + 2 * 1001);
    assert.deepEqual([preview.alternatives, preview.deliveryFeeIncluded], [[], false]); assert.equal(preview.cartVersion, (await L.ok(order.customer, '/cart')).version);
    assert.equal(JSON.stringify([await L.db.cart.count(), await L.db.cartItem.count(), await L.db.order.count(), await L.db.mutationReceipt.count({ where: { actorId: order.customer.id } })]), before);
    for (const [stock, reason] of [[0, 'OUT_OF_STOCK']]) { await L.db.product.update({ where: { id: p1.id }, data: { stockQuantity: stock } }); assert.equal((await L.api(order.customer, `/customer/orders/${order.id}/reorder-preview`, 'POST')).body.lines.find(l => l.productId === p1.id).reason, reason); }
    const cases = [[{ isAvailable: false }, 'UNAVAILABLE'], [{ isApproved: false }, 'UNAVAILABLE']];
    for (const [data, reason] of cases) {
      await L.db.product.update({ where: { id: p1.id }, data: { stockQuantity: 100, ...data } });
      const line = (await L.api(order.customer, `/customer/orders/${order.id}/reorder-preview`, 'POST')).body.lines.find(l => l.productId === p1.id);
      assert.deepEqual([line.reason, line.orderable, line.addableQty], [reason, false, 0]);
      await L.db.product.update({ where: { id: p1.id }, data: { isAvailable: true, isApproved: true } });
    }
    await L.db.vendorBranch.update({ where: { id: L.branches[1].id }, data: { isActive: false } });
    assert.equal((await L.api(order.customer, `/customer/orders/${order.id}/reorder-preview`, 'POST')).body.lines.find(l => l.productId === p1.id).reason, 'BRANCH_CLOSED');
    await L.db.vendorBranch.update({ where: { id: L.branches[1].id }, data: { isActive: true } });
    const far = await L.db.region.create({ data: { slug: `far-${randomUUID()}`, name: 'Synthetic far region' } });
    await L.db.vendorBranch.update({ where: { id: L.branches[1].id }, data: { regionId: far.id } });
    assert.equal((await L.api(order.customer, `/customer/orders/${order.id}/reorder-preview`, 'POST')).body.lines.find(l => l.productId === p1.id).reason, 'OTHER_REGION');
    await L.db.vendorBranch.update({ where: { id: L.branches[1].id }, data: { regionId: L.region.id } });
    const second = await L.order(1, { from: 2 });
    await L.db.product.delete({ where: { id: L.products[2].id } });
    const gone = (await L.api(second.customer, `/customer/orders/${second.id}/reorder-preview`, 'POST')).body.lines[0];
    assert.deepEqual([gone.productId, gone.reason, gone.orderable, gone.currentUnitPricePiasters, gone.oldUnitPricePiasters, gone.addableQty], [null, 'GONE', false, null, 1002, 0]);
    assert.equal((await L.api(second.customer, `/customer/orders/${second.id}/reorder`, 'POST', { expectedCartVersion: 0, productIds: [L.products[0].id] })).status, 400);
    await L.db.product.update({ where: { id: p0.id }, data: { pricePiasters: 1000 } }); await L.db.product.update({ where: { id: p1.id }, data: { stockQuantity: 100 } });
  });

  it('keeps previews and reorders to the order of the customer who made it', async () => {
    for (const actor of [other, L.merchantOf(L.branches[0].id), L.admin, L.support]) {
      const r = await L.api(actor, `/customer/orders/${order.id}/reorder-preview`, 'POST');
      assert.equal(r.status, actor.role === 'CUSTOMER' ? 404 : 403);
      assert.equal((await L.api(actor, `/customer/orders/${order.id}/reorder`, 'POST', { expectedCartVersion: 0, productIds: [L.products[0].id] })).status, actor.role === 'CUSTOMER' ? 404 : 403);
    }
    assert.equal((await L.api(null, `/customer/orders/${order.id}/reorder-preview`, 'POST')).status, 401);
    assert.equal((await L.api(order.customer, `/customer/orders/${order.id}/reorder`, 'POST', { expectedCartVersion: 0, productIds: [] })).status, 400);
    assert.equal((await L.api(order.customer, `/customer/orders/${order.id}/reorder`, 'POST', { expectedCartVersion: 0, productIds: ['not-in-order'] })).status, 400);
    assert.equal((await L.api(order.customer, `/customer/orders/${order.id}/reorder`, 'POST', { expectedCartVersion: 0, productIds: [L.products[0].id], extra: 1 })).status, 400);
    assert.equal(await L.db.cartItem.count({ where: { cart: { customerId: other.id } } }), 0);
  });

  it('adds chosen lines to the cart once, skips what became unorderable and refuses a stale cart', async () => {
    const [p0, p1] = L.products, key = randomUUID(), v0 = (await L.ok(order.customer, '/cart')).version, body = { expectedCartVersion: v0, productIds: [p0.id, p1.id] };
    await L.db.product.update({ where: { id: p1.id }, data: { stockQuantity: 2 } });
    const done = await L.api(order.customer, `/customer/orders/${order.id}/reorder`, 'POST', body, key);
    assert.equal(done.status, 201, JSON.stringify(done.body));
    assert.deepEqual(done.body.added.map(l => [l.productId, l.qty, l.unitPricePiasters]).sort(), [[p0.id, 3, 1000], [p1.id, 2, 1001]].sort());
    assert.deepEqual([done.body.skipped, done.body.cartVersion, done.body.cart.items.length], [[], v0 + 1, 2]);
    const again = await L.api(order.customer, `/customer/orders/${order.id}/reorder`, 'POST', body, key);
    assert.deepEqual(again.body, done.body); assert.equal(await L.db.cartItem.count({ where: { cart: { customerId: order.customer.id } } }), 2);
    assert.equal((await L.db.cartItem.findFirstOrThrow({ where: { productId: p0.id, cart: { customerId: order.customer.id } } })).qty, 3);
    const stale = await L.api(order.customer, `/customer/orders/${order.id}/reorder`, 'POST', body);
    assert.equal(stale.status, 409);
    assert.equal(await L.db.order.count({ where: { customerId: order.customer.id } }), 1, 'no order is placed');
    // A product that became unavailable after the preview is skipped, and the response says so.
    await L.db.product.update({ where: { id: p0.id }, data: { isAvailable: false } });
    const skip = await L.api(order.customer, `/customer/orders/${order.id}/reorder`, 'POST', { expectedCartVersion: v0 + 1, productIds: [p0.id] });
    assert.equal(skip.status, 201); assert.deepEqual([skip.body.added, skip.body.skipped, skip.body.cartVersion], [[], [{ productId: p0.id, reason: 'UNAVAILABLE' }], v0 + 1]);
    await L.db.product.update({ where: { id: p0.id }, data: { isAvailable: true } });
  });

  it('removes favorites when the account is deleted', async () => {
    const { hashPassword, hashToken } = await import('../dist/identity/password.js'), token = randomBytes(32).toString('base64url'), user = await L.user('CUSTOMER', 'leaving'), password = 'a long synthetic password 1';
    await L.db.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(password) } });
    await L.db.authSession.create({ data: { userId: user.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 3600000) } });
    assert.equal((await fav(user, 'products', L.products[0].id)).status, 200); assert.equal((await fav(user, 'branches', L.branches[0].id)).status, 200);
    assert.equal(await L.db.favorite.count({ where: { customerId: user.id } }), 2);
    const gone = await fetch(`${await L.app.getUrl()}/api/auth/account/deletion`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ password, confirm: 'DELETE' }) });
    assert.equal(gone.status, 204);
    assert.equal(await L.db.favorite.count({ where: { customerId: user.id } }), 0);
  });
});
