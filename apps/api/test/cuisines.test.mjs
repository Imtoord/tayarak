import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { openRecoveryLab } from './recovery-fixture.mjs';

// «أنواع الأكل» (owner, 19 December 2026): a shop says what it cooks; customers filter restaurants by it.
let L;
describe('Vendor cuisines', { concurrency: false }, () => {
  before(async () => { L = await openRecoveryLab({ vendors: 3 }); }, { timeout: 180_000 });
  after(async () => { await L?.close(); });
  const vendorOf = async branch => (await L.db.vendorBranch.findUnique({ where: { id: branch.id }, select: { vendorId: true } })).vendorId;
  const set = (actor, vendorId, cuisines, expectedCuisines = [], key = randomUUID()) => L.api(actor, `/vendors/${vendorId}/cuisines`, 'PATCH', { cuisines, expectedCuisines }, key);

  it('lets the shop and its region admin set them, and nobody else', async () => {
    const [a, b] = L.branches, va = await vendorOf(a);
    const own = L.merchantOf(a.id), other = L.merchantOf(b.id), customer = await L.user('CUSTOMER'), rider = await L.rider(), finance = await L.user('FINANCE');
    const faraway = await L.user('ADMIN', 'far admin');
    await L.db.regionMembership.create({ data: { userId: faraway.id, regionId: (await L.db.region.create({ data: { slug: `far-${randomUUID()}`, name: 'Synthetic far region' } })).id } });
    for (const actor of [customer, rider, L.support, finance]) assert.equal((await set(actor, va, ['GRILL'])).status, 403, actor.role);
    for (const actor of [other, faraway]) assert.equal((await set(actor, va, ['GRILL'])).status, 404, actor.role);
    assert.equal((await set(null, va, ['GRILL'])).status, 401);
    assert.equal((await set(own, 'nope', ['GRILL'])).status, 404);
    const mine = await set(own, va, ['KOSHARY', 'PASTA']);
    assert.equal(mine.status, 200, JSON.stringify(mine.body));
    assert.deepEqual(mine.body.cuisines, ['KOSHARY', 'PASTA']);
    const staff = await set(L.admin, va, ['KOSHARY'], ['KOSHARY', 'PASTA']);
    assert.equal(staff.status, 200, JSON.stringify(staff.body));
    assert.ok(await L.db.auditLog.findFirst({ where: { action: 'VENDOR_CUISINES_SET', entityId: va, actorId: own.id } }));
    const listed = await L.ok(own, `/vendors?regionId=${L.region.id}`);
    assert.deepEqual(listed.find(v => v.id === va).cuisines, ['KOSHARY']);
  });

  it('refuses unknown, repeated, too many, a stale list and a reused key with a new body', async () => {
    const [, , c] = L.branches, vc = await vendorOf(c), shop = L.merchantOf(c.id);
    for (const bad of [['FALAFEL'], ['GRILL', 'GRILL'], ['GRILL', 'PIZZA', 'BURGER', 'CHICKEN'], 'GRILL', [1]]) assert.equal((await set(shop, vc, bad)).status, 400, JSON.stringify(bad));
    assert.equal((await L.api(shop, `/vendors/${vc}/cuisines`, 'PATCH', { cuisines: [], expectedCuisines: [], extra: 1 })).status, 400);
    assert.equal((await set(shop, vc, ['PIZZA'])).status, 200);
    const stale = await set(shop, vc, ['BURGER'], []);
    assert.equal(stale.status, 409, JSON.stringify(stale.body));
    const key = randomUUID();
    assert.equal((await set(shop, vc, ['BURGER'], ['PIZZA'], key)).status, 200);
    assert.equal((await set(shop, vc, ['BURGER'], ['PIZZA'], key)).status, 200, 'the same request again is answered the same');
    assert.equal((await set(shop, vc, ['GRILL'], ['BURGER'], key)).status, 409, 'a key reused for another body is refused');
    await assert.rejects(L.db.$executeRaw`UPDATE "Vendor" SET cuisines=ARRAY['A','B','C','D'] WHERE id=${vc}`, /Vendor_cuisines_count/);
  });

  it('shows the list, the preparation time and the lowest delivery fee, and filters by cuisine', async () => {
    const [a, b] = L.branches, va = await vendorOf(a), vb = await vendorOf(b);
    await L.db.vendor.update({ where: { id: va }, data: { cuisines: ['GRILL', 'CHICKEN'] } });
    await L.db.vendor.update({ where: { id: vb }, data: { cuisines: ['PIZZA'] } });
    const customer = await L.user('CUSTOMER');
    const all = await L.ok(customer, `/catalog/branches?regionId=${L.region.id}`);
    const row = all.find(r => r.id === a.id);
    assert.deepEqual(row.vendor.cuisines, ['GRILL', 'CHICKEN']);
    assert.ok('readyInSeconds' in row);
    const rules = await L.db.pricingRule.findMany({ where: { regionId: L.region.id } });
    assert.equal(row.deliveryFromPiasters, rules.length ? Math.min(...rules.map(r => r.minPiasters)) : null);
    const grill = await L.ok(customer, `/catalog/branches?regionId=${L.region.id}&cuisine=GRILL`);
    assert.deepEqual(grill.map(r => r.id), [a.id]);
    assert.deepEqual((await L.ok(customer, `/catalog/branches?regionId=${L.region.id}&cuisine=SEAFOOD`)), []);
    assert.equal((await L.api(customer, `/catalog/branches?regionId=${L.region.id}&cuisine=FALAFEL`)).status, 400);
  });
});
