import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { openRecoveryLab } from './recovery-fixture.mjs';

describe('Busy days and shop hours', () => {
  let L;
  before(async () => { L = await openRecoveryLab({ vendors: 3 }); });
  after(async () => { await L?.close(); });
  const opening = (actor, branch, body, key) => L.api(actor, `/branches/${branch.id}/opening`, 'PATCH', body, key);

  it('sells every last piece exactly once when many people buy together', async () => {
    const product = L.products[0], pieces = 8; await L.db.product.update({ where: { id: product.id }, data: { stockQuantity: pieces } });
    const before = await L.db.order.count(), people = []; for (let i = 0; i < 20; i++) people.push(await L.user('CUSTOMER', `buyer ${i}`));
    const place = { destinationText: 'Synthetic place', destinationLat: 27.008, destinationLng: 31.008 };
    const answers = await Promise.all(people.map(async person => {
      const cart = await L.ok(person, '/cart', 'POST', { regionId: L.region.id }), filled = await L.ok(person, `/cart/items/${product.id}`, 'PUT', { qty: 1, expectedVersion: cart.version });
      const quote = await L.ok(person, '/quotes', 'POST', { cartVersion: filled.version, vehicleType: 'MOTORCYCLE', ...place, locationConsent: true });
      return L.api(person, '/orders', 'POST', { cartVersion: filled.version, quoteId: quote.id, ...place });
    }));
    assert.equal(answers.filter(row => row.status === 201).length, pieces);
    // The others learn the real reason, not "somebody else changed something, try again".
    assert.ok(answers.filter(row => row.status !== 201).every(row => row.status === 409 && /insufficient stock/.test(row.body.message)));
    assert.equal((await L.db.product.findUniqueOrThrow({ where: { id: product.id } })).stockQuantity, 0); assert.equal(await L.db.order.count() - before, pieces);
    await L.db.product.update({ where: { id: product.id }, data: { stockQuantity: 100 } });
  });

  it('lets a shop open and close its own branch, after its open orders and never against staff', async () => {
    const [branch, other, third] = L.branches, shop = L.merchants[0], key = randomUUID();
    const shown = async () => (await L.ok(await L.user('CUSTOMER', 'looker'), `/catalog/branches?regionId=${L.region.id}`)).some(row => row.id === branch.id);
    await L.db.vendorOrder.updateMany({ where: { branchId: branch.id }, data: { status: 'CANCELLED' } });
    const closed = await opening(shop, branch, { open: false }, key); assert.equal(closed.status, 200); assert.equal(closed.body.isActive, false); assert.equal(closed.body.closedByStaff, false); assert.deepEqual((await opening(shop, branch, { open: false }, key)).body, closed.body); assert.equal(await shown(), false);
    const opened = await opening(shop, branch, { open: true, readyInSeconds: 1200 }); assert.equal(opened.body.readyInSeconds, 1200); assert.equal(await shown(), true);
    assert.equal(await L.db.auditLog.count({ where: { entityId: branch.id, actorId: shop.id, action: { in: ['BRANCH_OPENED', 'BRANCH_CLOSED'] } } }), 2);
    assert.equal((await opening(shop, other, { open: false })).status, 404); for (const actor of [L.admin, L.support, await L.user('CUSTOMER', 'curious')]) assert.equal((await opening(actor, branch, { open: false })).status, 403);
    for (const body of [{}, { open: 'yes' }, { open: true, label: 'x' }, { open: true, readyInSeconds: -1 }]) assert.equal((await opening(shop, branch, body)).status, 400);
    await L.order(1, { from: 1 }); assert.equal((await opening(L.merchants[1], other, { open: false })).status, 409, 'an open order would be stuck');
    assert.equal((await L.ok(L.admin, `/branches/${third.id}`, 'PATCH', { isActive: false, reason: 'Synthetic staff closure' })).closedByStaff, true);
    assert.equal((await opening(L.merchants[2], third, { open: true })).status, 409); assert.equal((await opening(L.merchants[2], third, { open: false })).status, 200); assert.equal((await opening(L.merchants[2], third, { open: true })).status, 409, 'closing again does not remove the staff decision');
    await L.ok(L.admin, `/branches/${third.id}`, 'PATCH', { isActive: true, reason: 'Synthetic staff opening' }); assert.equal((await opening(L.merchants[2], third, { open: false })).status, 200); assert.equal((await opening(L.merchants[2], third, { open: true })).status, 200);
  });

  it('does not turn a staff text correction into a staff closure', async () => {
    const branch = L.branches[2], shop = L.merchants[2]; assert.equal((await opening(shop, branch, { open: false })).status, 200);
    const fixed = await L.ok(L.admin, `/branches/${branch.id}`, 'PATCH', { addressText: 'Synthetic corrected address', isActive: false, reason: 'Synthetic correction' });
    assert.equal(fixed.closedByStaff, false); assert.equal((await opening(shop, branch, { open: true })).status, 200);
  });

  it('lists every Rider of a large region', async () => {
    await L.db.$executeRawUnsafe(`INSERT INTO "User"(id,phone,"displayName",role,"passwordHash","updatedAt") SELECT 'many-r'||i,'+1994'||lpad(i::text,10,'0'),'Synthetic rider '||i,'RIDER','NO_LOGIN_SYNTHETIC',now() FROM generate_series(1,130) i`);
    await L.db.$executeRawUnsafe(`INSERT INTO "Rider"(id,"userId","regionId","vehicleType",status) SELECT 'many-rider'||i,'many-r'||i,$1,'MOTORCYCLE','ACTIVE' FROM generate_series(1,130) i`, L.region.id);
    const first = await L.ok(L.admin, `/admin/riders?regionId=${L.region.id}`), second = await L.ok(L.admin, `/admin/riders?regionId=${L.region.id}&after=${first.at(-1).id}`);
    assert.equal(first.length, 100); assert.equal(new Set([...first, ...second].map(row => row.id)).size, 130);
  });
});
