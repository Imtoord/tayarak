import 'reflect-metadata';
import '../dist/env.js';
import assert from 'node:assert/strict';
import { describe, it, before, after } from 'node:test';
import { randomUUID, randomBytes } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { PrismaClient } from '@prisma/client';
import { AppModule } from '../dist/app.module.js';
import { hashPassword, hashToken } from '../dist/identity/password.js';

if (!process.env.TEST_DATABASE_URL || !new URL(process.env.TEST_DATABASE_URL).pathname.endsWith('_test')) throw new Error('Dedicated TEST_DATABASE_URL required');
if (process.env.DATABASE_URL && new URL(process.env.DATABASE_URL).pathname === new URL(process.env.TEST_DATABASE_URL).pathname) throw new Error('Test/development databases must differ');
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
// Staff two-step sign-in is required outside NODE_ENV=test (config.ts); this suite signs staff in with a password only.
process.env.NODE_ENV = 'test';
// This suite never enables sandbox checkout; fixtures are persisted privately.
delete process.env.PHASE2_TEST_CHECKOUT;
const db = new PrismaClient();
const prefix = `discover-${randomUUID()}`;
const tokens = new Map();
let app, base, hash, buyer, otherBuyer, admin, foreignAdmin, superAdmin, merchant, otherMerchant, emptyAdmin;
let region, foreignRegion, branch, siblingBranch, foreignBranch, ownOrders;
const allOrders = [];
async function person(role = 'CUSTOMER', extra = {}) {
  const user = await db.user.create({ data: { phone: '+1996' + String(BigInt('0x' + randomBytes(5).toString('hex'))).padStart(13, '0').slice(-10), displayName: `${prefix}-person`, role, passwordHash: hash, ...extra } });
  const token = randomBytes(32).toString('base64url');
  await db.authSession.create({ data: { userId: user.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 3600_000) } });
  tokens.set(user.id, token); return user;
}
async function get(user, path) {
  const response = await fetch(base + '/api' + path, { headers: user ? { Authorization: `Bearer ${tokens.get(user.id)}` } : {} });
  return { status: response.status, body: await response.json() };
}
async function createOrder(customer, regionId, branchIds, day, status = 'PENDING_CONFIRMATION') {
  const order = await db.order.create({ data: {
    id: `${prefix}-order-${allOrders.length}`, customerId: customer.id, regionId, status, isSandbox: true, version: 3,
    destinationText: 'Private destination text', destinationLat: 30, destinationLng: 31, idempotencyKey: randomUUID(),
    createdAt: new Date(`2026-01-${String(day).padStart(2, '0')}T12:00:00.000Z`), productsTotalPiasters: branchIds.length * 100,
    vendorOrders: { create: branchIds.map((branchId, index) => ({ branchId, status: day % 2 ? 'PENDING' : 'READY', version: 3, itemTotalPiasters: 100,
      items: { create: { productNameSnapshot: index === 0 ? 'Assigned branch item' : 'Other vendor private item', qty: 2, unitPricePiasters: 50, totalPiasters: 100 } },
    })) },
  }, include: { vendorOrders: true } });
  allOrders.push(order); return order;
}
async function pages(user, path, limit = 2) {
  const items = []; let cursor;
  do {
    const response = await get(user, `${path}${path.includes('?') ? '&' : '?'}limit=${limit}${cursor ? '&cursor=' + encodeURIComponent(cursor) : ''}`);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.ok(response.body.items.length <= limit);
    assert.equal(response.body.pageInfo.hasMore, response.body.pageInfo.nextCursor !== null);
    items.push(...response.body.items); cursor = response.body.pageInfo.nextCursor;
    assert.ok(items.length <= 100, 'pagination must terminate');
  } while (cursor);
  return items;
}
const sorted = rows => [...rows].sort((a, b) => b.createdAt.valueOf() - a.createdAt.valueOf() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));

describe('Scoped, paginated master/vendor order discovery', { concurrency: false }, () => {
  before(async () => {
    hash = await hashPassword(randomBytes(24).toString('base64url'));
    region = await db.region.create({ data: { name: prefix, slug: `${prefix}-a` } });
    foreignRegion = await db.region.create({ data: { name: prefix, slug: `${prefix}-b` } });
    const vendor = await db.vendor.create({ data: { name: prefix, category: 'GROCERY', branches: { create: [region.id, region.id, foreignRegion.id].map((regionId, i) => ({ regionId, label: `Branch ${i}`, addressText: 'Store address', latitude: 30, longitude: 31 })) } }, include: { branches: { orderBy: { id: 'asc' } } } });
    [branch, siblingBranch] = vendor.branches.filter(b => b.regionId === region.id);
    foreignBranch = vendor.branches.find(b => b.regionId === foreignRegion.id);
    buyer = await person(); otherBuyer = await person();
    admin = await person('ADMIN', { regions: { create: { regionId: region.id } } });
    foreignAdmin = await person('ADMIN', { regions: { create: { regionId: foreignRegion.id } } });
    emptyAdmin = await person('ADMIN'); superAdmin = await person('SUPER_ADMIN');
    merchant = await person('MERCHANT', { branches: { create: { branchId: branch.id } } });
    otherMerchant = await person('MERCHANT', { branches: { create: { branchId: siblingBranch.id } } });
    ownOrders = [];
    for (let i = 0; i < 5; i++) ownOrders.push(await createOrder(buyer, region.id, [branch.id, siblingBranch.id], [1, 2, 3, 3, 4][i], ['PENDING_CONFIRMATION', 'DELIVERED', 'PENDING_CONFIRMATION', 'DELIVERED', 'CANCELLATION_REQUESTED'][i]));
    ownOrders.push(await createOrder(buyer, foreignRegion.id, [foreignBranch.id], 5));
    await createOrder(otherBuyer, region.id, [branch.id, siblingBranch.id], 7);
    await createOrder(otherBuyer, foreignRegion.id, [foreignBranch.id], 8);
    await db.cancellationRequest.create({ data: { orderId: ownOrders[4].id, activeOrderId: ownOrders[4].id, requestedById: buyer.id, statusBefore: 'PENDING_CONFIRMATION', reason: 'Private cancellation reason', idempotencyKey: randomUUID() } });
    app = await NestFactory.create(AppModule, { logger: false }); await app.listen(0, '127.0.0.1'); base = await app.getUrl();
  }, { timeout: 120000 });
  after(async () => {
    if (app) await app.close();
    const users = await db.user.findMany({ where: { displayName: `${prefix}-person` }, select: { id: true } });
    const ids = users.map(u => u.id);
    const regionIds = (await db.region.findMany({ where: { slug: { startsWith: prefix } }, select: { id: true } })).map(r => r.id);
    await db.$transaction(async tx => {
      await tx.cancellationRequest.deleteMany({ where: { order: { regionId: { in: regionIds } } } });
      await tx.orderItem.deleteMany({ where: { vendorOrder: { order: { regionId: { in: regionIds } } } } });
      await tx.vendorOrder.deleteMany({ where: { order: { regionId: { in: regionIds } } } });
      await tx.order.deleteMany({ where: { regionId: { in: regionIds } } });
      await tx.branchMembership.deleteMany({ where: { userId: { in: ids } } });
      await tx.regionMembership.deleteMany({ where: { userId: { in: ids } } });
      await tx.vendorBranch.deleteMany({ where: { regionId: { in: regionIds } } });
      await tx.vendor.deleteMany({ where: { name: prefix } });
      await tx.user.deleteMany({ where: { id: { in: ids } } });
      await tx.region.deleteMany({ where: { id: { in: regionIds } } });
    }, { timeout: 15000 });
    await db.$disconnect();
  }, { timeout: 30000 });

  it('paginates customer history newest-first with stable ID ties and ownership on every page', async () => {
    const rows = await pages(buyer, '/orders');
    assert.deepEqual(rows.map(r => r.id), sorted(ownOrders).map(r => r.id));
    assert.equal(new Set(rows.map(r => r.id)).size, ownOrders.length);
    assert.ok(rows.every(r => r.vendorOrderCount >= 1 && r.currency === 'EGP' && r.version === 3 && r.isSandbox && r.deliveryQuote === null && r.finalCheckoutAvailable === false));
    const latest = rows.find(r => r.id === ownOrders[4].id).latestCancellation;
    assert.equal(latest.status, 'REQUESTED'); assert.equal(latest.statusBefore, 'PENDING_CONFIRMATION');
    const raw = JSON.stringify(rows);
    for (const value of [buyer.phone, otherBuyer.phone, buyer.displayName, 'Private destination text', 'Private cancellation reason']) assert.ok(!raw.includes(value));
    for (const row of rows) for (const key of ['customerId', 'customer', 'destinationText', 'destinationLat', 'destinationLng', 'idempotencyKey', 'vendorOrders', 'deliveryFeePiasters']) assert.equal(row[key], undefined);
    const first = (await get(buyer, '/orders?limit=1')).body;
    const borrowed = await get(otherBuyer, `/orders?limit=100&cursor=${first.pageInfo.nextCursor}`);
    assert.equal(borrowed.status, 200); assert.ok(borrowed.body.items.every(row => allOrders.find(o => o.id === row.id).customerId === otherBuyer.id));
  });
  it('filters master status before pagination and gives correct empty/end-of-list metadata', async () => {
    const rows = await pages(buyer, '/orders?status=DELIVERED', 1);
    assert.deepEqual(rows.map(r => r.id), sorted(ownOrders.filter(o => o.status === 'DELIVERED')).map(o => o.id));
    const empty = await get(buyer, '/orders?status=DISPUTED');
    assert.deepEqual(empty.body, { items: [], pageInfo: { limit: 20, hasMore: false, nextCursor: null } });
    const all = await get(buyer, '/orders?limit=100');
    assert.equal(all.body.pageInfo.hasMore, false); assert.equal(all.body.pageInfo.nextCursor, null);
    const first = await get(buyer, '/orders?status=DELIVERED&limit=1');
    assert.equal((await get(buyer, `/orders?cursor=${first.body.pageInfo.nextCursor}`)).status, 400);
  });
  it('restricts regional admins, permits the explicit global role and applies grant revocation to cursors', async () => {
    const a = await pages(admin, '/orders'); const b = await pages(foreignAdmin, '/orders');
    assert.ok(a.length && a.every(o => o.regionId === region.id)); assert.ok(b.length && b.every(o => o.regionId === foreignRegion.id));
    assert.deepEqual((await get(emptyAdmin, '/orders')).body.items, []);
    const global = await pages(superAdmin, '/orders', 100);
    assert.ok(ownOrders.every(o => global.some(r => r.id === o.id)));
    const first = await get(admin, '/orders?limit=1');
    await db.regionMembership.delete({ where: { userId_regionId: { userId: admin.id, regionId: region.id } } });
    try { assert.deepEqual((await get(admin, `/orders?cursor=${first.body.pageInfo.nextCursor}`)).body.items, []); }
    finally { await db.regionMembership.create({ data: { userId: admin.id, regionId: region.id } }); }
  });
  it('counts only the shops whose goods the order comes to, in the list and on its page', async () => {
    const seen = async (actor, id) => { const listed = (await pages(actor, '/orders', 100)).find(o => o.id === id), page = (await get(actor, `/orders/${id}`)).body;
      assert.equal(page.goodsPiasters, listed.goodsPiasters);
      for (const part of page.vendorOrders) assert.equal(part.billed, listed.shops.find(shop => shop.branchId === part.branchId).billed);
      return [listed.goodsPiasters, listed.productsTotalPiasters, listed.shops.filter(shop => shop.billed).map(shop => shop.branchId)]; };
    const order = ownOrders[1], both = order.vendorOrders.map(v => v.branchId).sort(), [out, stays] = order.vendorOrders;
    const whole = await seen(buyer, order.id); assert.deepEqual([...whole.slice(0, 2), whole[2].sort()], [200, 200, both]);
    try {
      for (const status of ['CANCELLED', 'RETURNED']) {
        await db.vendorOrder.update({ where: { id: out.id }, data: { status } });
        for (const actor of [buyer, admin]) assert.deepEqual(await seen(actor, order.id), [100, 200, [stays.branchId]], status);
      }
      // Cancelled as a whole: it still says what it was for.
      await db.vendorOrder.updateMany({ where: { orderId: order.id }, data: { status: 'CANCELLED' } }); await db.order.update({ where: { id: order.id }, data: { status: 'CANCELLED' } });
      const gone = await seen(buyer, order.id); assert.deepEqual([gone[0], gone[2].sort()], [200, both]);
    } finally {
      await db.order.update({ where: { id: order.id }, data: { status: order.status } });
      for (const part of order.vendorOrders) await db.vendorOrder.update({ where: { id: part.id }, data: { status: part.status } });
    }
  });
  it('paginates branch-owned incoming orders and exposes only own items and safe master state', async () => {
    const rows = await pages(merchant, '/vendor-orders');
    const expected = allOrders.flatMap(order => order.vendorOrders.filter(v => v.branchId === branch.id).map(v => ({ ...v, createdAt: order.createdAt })));
    assert.deepEqual(rows.map(r => r.id), sorted(expected).map(r => r.id));
    const other = await pages(otherMerchant, '/vendor-orders'); assert.ok(other.every(r => r.branchId === siblingBranch.id));
    const raw = JSON.stringify(rows);
    for (const value of [siblingBranch.id, foreignBranch.id, buyer.phone, otherBuyer.phone, buyer.displayName, 'Other vendor private item', 'Private destination text', 'Private cancellation reason']) assert.ok(!raw.includes(value));
    for (const row of rows) {
      assert.equal(row.branchId, branch.id); assert.equal(row.branchLabel, branch.label); assert.equal(row.version, 3);
      assert.equal(row.itemTotalPiasters, 100); assert.equal(row.items[0].qty, 2); assert.equal(row.items[0].unitPricePiasters, 50); assert.equal(row.currency, 'EGP');
      for (const key of ['orderId', 'order', 'customerId', 'customer', 'productsTotalPiasters', 'destinationText', 'cancellations', 'paymentVerification']) assert.equal(row[key], undefined);
    }
    const cancelled = rows.find(r => ownOrders[4].vendorOrders.some(v => v.id === r.id));
    assert.equal(cancelled.masterStatus, 'CANCELLATION_REQUESTED'); assert.equal(cancelled.cancellationRequested, true);
    const filtered = await pages(merchant, '/vendor-orders?status=READY', 1);
    assert.deepEqual(filtered.map(r => r.id), sorted(expected.filter(v => v.status === 'READY')).map(v => v.id));
    const first = await get(merchant, '/vendor-orders?limit=1');
    await db.branchMembership.delete({ where: { userId_branchId: { userId: merchant.id, branchId: branch.id } } });
    try { assert.deepEqual((await get(merchant, `/vendor-orders?cursor=${first.body.pageInfo.nextCursor}`)).body.items, []); }
    finally { await db.branchMembership.create({ data: { userId: merchant.id, branchId: branch.id } }); }
  });
  it('requires both branch and parent regions for admin vendor discovery, including inconsistent legacy rows', async () => {
    const foreignParent = await createOrder(otherBuyer, foreignRegion.id, [branch.id], 10);
    const foreignChild = await createOrder(otherBuyer, region.id, [foreignBranch.id], 11);
    const local = await pages(admin, '/vendor-orders', 100);
    assert.ok(local.length && local.every(v => [branch.id, siblingBranch.id].includes(v.branchId)));
    assert.ok(!local.some(v => v.id === foreignParent.vendorOrders[0].id || v.id === foreignChild.vendorOrders[0].id));
    const remote = await pages(foreignAdmin, '/vendor-orders', 100);
    assert.ok(remote.every(v => v.branchId === foreignBranch.id));
    assert.ok(!remote.some(v => v.id === foreignChild.vendorOrders[0].id));
    const global = await pages(superAdmin, '/vendor-orders', 100);
    assert.ok(global.some(v => v.id === foreignParent.vendorOrders[0].id));
    assert.equal((await get(admin, `/vendor-orders/${foreignParent.vendorOrders[0].id}`)).status, 404);
    assert.equal((await get(foreignAdmin, `/vendor-orders/${foreignChild.vendorOrders[0].id}`)).status, 404);
    const detail = await get(superAdmin, `/vendor-orders/${foreignParent.vendorOrders[0].id}`);
    assert.equal(detail.status, 200); assert.equal(detail.body.order, undefined); assert.equal(detail.body.destinationText, undefined);
    assert.deepEqual((await get(emptyAdmin, '/vendor-orders')).body.items, []);
  });
  it('denies anonymous and unrelated roles on both discovery endpoints', async () => {
    for (const path of ['/orders', '/vendor-orders']) assert.equal((await get(null, path)).status, 401);
    assert.equal((await get(merchant, '/orders')).status, 403);
    assert.equal((await get(buyer, '/vendor-orders')).status, 403);
    for (const role of ['RIDER', 'SUPPORT', 'FINANCE']) {
      const actor = await person(role);
      for (const path of ['/orders', '/vendor-orders']) assert.equal((await get(actor, path)).status, 403);
    }
  });
  it('rejects invalid paging, enum, cursor and ownership-selection inputs', async () => {
    for (const query of ['limit=0', 'limit=-1', 'limit=101', 'limit=1.5', 'limit=01', 'limit=1&limit=2', 'status=unknown', 'status=READY', 'status=DELIVERED&status=DRAFT', 'customerId=anything', 'regionId=anything', 'cursor=bad!', 'cursor=']) assert.equal((await get(buyer, `/orders?${query}`)).status, 400, query);
    assert.equal((await get(merchant, '/vendor-orders?status=OUT_FOR_DELIVERY')).status, 400);
    const delivered = await get(merchant, '/vendor-orders?status=DELIVERED');
    assert.equal(delivered.status, 200);
    assert.deepEqual(delivered.body.items, []);
    assert.equal((await get(merchant, '/vendor-orders?branchId=anything')).status, 400);
    const cursor = (await get(buyer, '/orders?limit=1')).body.pageInfo.nextCursor;
    assert.equal((await get(merchant, `/vendor-orders?cursor=${cursor}`)).status, 400);
    for (const payload of [{ kind: 'orders', status: null, createdAt: 'not-a-date', id: 'a' }, { kind: 'orders', status: null, createdAt: '0000-01-01T00:00:00.000Z', id: 'a' }, { kind: 'orders', status: null, createdAt: new Date().toISOString(), id: 'bad/identity' }, { kind: 'orders', status: null, createdAt: new Date().toISOString(), id: 'a', customerId: buyer.id }]) {
      const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
      assert.equal((await get(buyer, `/orders?cursor=${encoded}`)).status, 400);
    }
  });
  it('continues older pages without duplicates when a newer order arrives; live checkout stays closed', async () => {
    const first = await get(buyer, '/orders?limit=2');
    const newer = await createOrder(buyer, region.id, [branch.id], 20);
    const continuation = await get(buyer, `/orders?limit=100&cursor=${first.body.pageInfo.nextCursor}`);
    const oldIds = [...first.body.items, ...continuation.body.items].map(o => o.id);
    assert.deepEqual(oldIds, sorted(ownOrders).map(o => o.id)); assert.ok(!oldIds.includes(newer.id));
    assert.equal((await get(buyer, '/orders?limit=1')).body.items[0].id, newer.id);
    const response = await fetch(base + '/api/orders', { method: 'POST', headers: { Authorization: `Bearer ${tokens.get(buyer.id)}`, 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(response.status, 503);
  });
  it('names what is in each order, the first lines and how many more, and what it comes to', async () => {
    const line = (productNameSnapshot, qty, unitPricePiasters, extra = {}) => ({ productNameSnapshot, qty, unitPricePiasters, totalPiasters: qty * unitPricePiasters, ...extra });
    const order = await db.order.create({ data: {
      customerId: otherBuyer.id, regionId: region.id, status: 'CONFIRMED', isSandbox: true, destinationText: 'Private destination text', destinationLat: 30, destinationLng: 31,
      idempotencyKey: randomUUID(), createdAt: new Date('2026-01-25T12:00:00.000Z'), productsTotalPiasters: 5_000, deliveryFeePiasters: 700,
      vendorOrders: { create: [
        { branchId: branch.id, status: 'ACCEPTED', itemTotalPiasters: 4_000, shopDiscountPiasters: 300, items: { create: [
          line('Pizza', 3, 500, { id: `${prefix}-line-1`, removedQty: 1, optionsSnapshot: [{ id: 'o1', name: 'Large', pricePiasters: 0 }] }), line('Taken out', 2, 100, { id: `${prefix}-line-2`, removedQty: 2 }),
          line('Rice', 1, 500, { id: `${prefix}-line-3` }), line('Salad', 1, 500, { id: `${prefix}-line-4` }), line('Water', 4, 500, { id: `${prefix}-line-5` })] } },
        // This shop refused its part: nothing of it comes, and nothing is paid for it.
        { branchId: siblingBranch.id, status: 'CANCELLED', itemTotalPiasters: 1_000, items: { create: [line('Refused', 1, 1_000)] } }] } } });
    const shown = async () => (await get(otherBuyer, '/orders')).body.items.find(row => row.id === order.id);
    let row = await shown();
    assert.deepEqual(row.items, [{ name: 'Pizza', options: ['Large'], qty: 2 }, { name: 'Rice', options: [], qty: 1 }, { name: 'Salad', options: [], qty: 1 }]);
    assert.deepEqual([row.moreItems, row.goodsPiasters, row.totalPiasters], [1, 4_000, 4_000 - 300 + 700]);
    // Cancelled as a whole, it keeps what it was for.
    await db.order.update({ where: { id: order.id }, data: { status: 'CANCELLED' } });
    row = await shown();
    assert.deepEqual([row.moreItems, row.goodsPiasters, row.totalPiasters], [2, 5_000, 5_000 - 300 + 700]);
  });
});
