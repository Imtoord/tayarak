import 'reflect-metadata';
import '../dist/env.js';
import assert from 'node:assert/strict';
import { describe, it, before, after } from 'node:test';
import { randomUUID, randomBytes } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { PrismaClient } from '@prisma/client';
import { AppModule } from '../dist/app.module.js';
import { OrdersService } from '../dist/commerce/orders.js';
import { PrismaService } from '../dist/database/prisma.service.js';
import { hashPassword, hashToken } from '../dist/identity/password.js';

if (!process.env.TEST_DATABASE_URL || !new URL(process.env.TEST_DATABASE_URL).pathname.endsWith('_test')) throw new Error('A dedicated TEST_DATABASE_URL ending in _test is required');
if (process.env.DATABASE_URL && new URL(process.env.DATABASE_URL).pathname === new URL(process.env.TEST_DATABASE_URL).pathname) throw new Error('Separate development and test databases required');
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.NODE_ENV = 'test';
process.env.PHASE2_TEST_CHECKOUT = 'true';
const db = new PrismaClient();
const prefix = `phase2-${randomUUID()}`;
const tokens = new Map();
let app, base, region, otherRegion, branches, products, admin, merchant, stranger, hash;
async function user(role = 'CUSTOMER', extra = {}) {
  const number = '+1997' + String(BigInt('0x' + randomBytes(5).toString('hex'))).padStart(13, '0').slice(-10);
  const created = await db.user.create({ data: { phone: number, displayName: prefix, role, passwordHash: hash, ...extra } });
  const token = randomBytes(32).toString('base64url');
  await db.authSession.create({ data: { userId: created.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 3600_000) } });
  tokens.set(created.id, token);
  return created;
}
async function call(actor, path, method = 'GET', body, key = randomUUID()) {
  const response = await fetch(base + '/api' + path, { method,
    headers: { ...(actor ? { Authorization: `Bearer ${tokens.get(actor.id)}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), 'Idempotency-Key': key },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const raw = await response.text();
  return { status: response.status, body: raw ? JSON.parse(raw) : undefined };
}
async function product(overrides = {}, branchId = branches[0].id) {
  return db.product.create({ data: { branchId, name: 'Synthetic catalog item', pricePiasters: 1250, stockQuantity: 100, isApproved: true, ...overrides } });
}
async function fill(actor, selections, regionId = region.id) {
  let response = await call(actor, '/cart', 'POST', { regionId });
  assert.equal(response.status, 201, JSON.stringify(response.body));
  let cart = response.body;
  for (const [item, qty] of selections) {
    response = await call(actor, `/cart/items/${item.id}`, 'PUT', { qty, expectedVersion: cart.version });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    cart = response.body;
  }
  return cart;
}
const destination = cart => ({ cartVersion: cart.version, destinationText: 'Synthetic destination', destinationLat: 30, destinationLng: 31 });
async function checkout(actor, cart, key) { return call(actor, '/orders', 'POST', destination(cart), key); }
async function oneOrder(actor, count = 1) {
  const cart = await fill(actor, products.slice(0, count).map(p => [p, 1]));
  const response = await checkout(actor, cart);
  assert.equal(response.status, 201, JSON.stringify(response.body));
  return response.body;
}

describe('Phase 2 catalog, multi-vendor cart and transactional master orders', { concurrency: false }, () => {
  before(async () => {
    hash = await hashPassword(randomBytes(24).toString('base64url'));
    region = await db.region.create({ data: { name: prefix, slug: `${prefix}-a` } });
    otherRegion = await db.region.create({ data: { name: prefix, slug: `${prefix}-b` } });
    admin = await user('ADMIN', { regions: { create: { regionId: region.id } } });
    branches = []; products = [];
    for (let i = 0; i < 30; i++) {
      const vendor = await db.vendor.create({ data: { name: `${prefix}-${i}`, category: 'GROCERY', branches: { create: { regionId: region.id, label: 'Synthetic branch', addressText: 'Synthetic address', latitude: 30, longitude: 31 } } }, include: { branches: true } });
      branches.push(vendor.branches[0]);
      products.push(await product({ stockQuantity: 10000 }, vendor.branches[0].id));
    }
    merchant = await user('MERCHANT', { branches: { create: branches.slice(0, 2).map(b => ({ branchId: b.id })) } });
    stranger = await user('MERCHANT', { branches: { create: { branchId: branches[2].id } } });
    app = await NestFactory.create(AppModule, { logger: false });
    await app.listen(0, '127.0.0.1'); base = await app.getUrl();
  }, { timeout: 120000 });
  after(async () => {
    if (app) await app.close();
    const people = await db.user.findMany({ where: { displayName: prefix }, select: { id: true } });
    const ids = people.map(p => p.id);
    const regions = await db.region.findMany({ where: { slug: { startsWith: prefix } }, select: { id: true } });
    const regionIds = regions.map(r => r.id);
    await db.$transaction(async tx => {
      await tx.cancellationRequest.deleteMany({ where: { order: { regionId: { in: regionIds } } } });
      await tx.orderItem.deleteMany({ where: { vendorOrder: { order: { regionId: { in: regionIds } } } } });
      await tx.vendorOrder.deleteMany({ where: { order: { regionId: { in: regionIds } } } });
      await tx.order.deleteMany({ where: { regionId: { in: regionIds } } });
      await tx.cart.deleteMany({ where: { customerId: { in: ids } } });
      await tx.product.deleteMany({ where: { branch: { regionId: { in: regionIds } } } });
      await tx.branchMembership.deleteMany({ where: { userId: { in: ids } } });
      await tx.regionMembership.deleteMany({ where: { userId: { in: ids } } });
      await tx.vendorBranch.deleteMany({ where: { regionId: { in: regionIds } } });
      await tx.vendor.deleteMany({ where: { name: { startsWith: prefix } } });
      await tx.mutationReceipt.deleteMany({ where: { actorId: { in: ids } } });
      await tx.auditLog.deleteMany({ where: { actorId: { in: ids } } });
      await tx.user.deleteMany({ where: { id: { in: ids } } });
      await tx.region.deleteMany({ where: { id: { in: regionIds } } });
    }, { timeout: 15000 });
    await db.$disconnect();
  }, { timeout: 30000 });

  it('restricts catalog management by role and branch; customers see only approved available stock', async () => {
    assert.equal((await call(null, `/branches/${branches[0].id}/products`)).status, 401);
    const buyer = await user();
    const discovery = await call(buyer, `/catalog/branches?regionId=${region.id}`);
    assert.equal(discovery.status, 200); assert.equal(discovery.body.length, 30);
    assert.ok(discovery.body.every(b => b.latitude === undefined && b.members === undefined && b.vendor.isActive === undefined));
    assert.equal((await call(buyer, '/catalog/branches')).status, 400);
    const body = { name: 'Synthetic merchant item', pricePiasters: 500, stockQuantity: 4, reason: 'Integration fixture' };
    assert.equal((await call(buyer, `/branches/${branches[0].id}/products`, 'POST', body)).status, 403);
    assert.equal((await call(stranger, `/branches/${branches[0].id}/products`, 'POST', body)).status, 404);
    assert.equal((await call(merchant, `/branches/${branches[0].id}/products`, 'POST', { ...body, isApproved: true })).status, 403);
    const key = randomUUID();
    const created = await call(merchant, `/branches/${branches[0].id}/products`, 'POST', body, key);
    assert.equal(created.status, 201); assert.equal(created.body.isApproved, true, 'what a shop adds shows at once');
    assert.deepEqual([created.body.weightGrams, created.body.volumeCm3, created.body.cargoClass], [1000, 1500, 'GENERAL'], 'without a size its orders would find no vehicle');
    assert.deepEqual(await call(merchant, `/branches/${branches[0].id}/products`, 'POST', body, key), created);
    let list = await call(buyer, `/branches/${branches[0].id}/products`);
    assert.ok(list.body.some(p => p.id === created.body.id));
    assert.equal((await call(admin, `/products/${created.body.id}`, 'PATCH', { isApproved: false, expectedVersion: 0, reason: 'Synthetic: staff hide it' })).status, 200);
    list = await call(buyer, `/branches/${branches[0].id}/products`);
    assert.ok(!list.body.some(p => p.id === created.body.id));
    assert.ok(list.body.every(p => p.stockQuantity === undefined));
    assert.equal((await call(merchant, `/products/${created.body.id}`, 'PATCH', { name: 'Edited synthetic content', expectedVersion: 1, reason: 'Synthetic edit' })).body.isApproved, false, 'an edit by the shop never brings back what staff hid');
    assert.equal((await call(admin, `/products/${created.body.id}`, 'PATCH', { stockQuantity: 2, expectedVersion: 0, reason: 'Stale edit' })).status, 409);
    assert.equal((await call(admin, `/products/${created.body.id}`, 'PATCH', { stockQuantity: -1, expectedVersion: 2, reason: 'Bad edit' })).status, 400);
    assert.equal((await call(admin, `/products/${created.body.id}`, 'PATCH', { pricePiasters: 1.5, expectedVersion: 2, reason: 'Bad edit' })).status, 400);
    for (const role of ['RIDER', 'SUPPORT', 'FINANCE']) assert.equal((await call(await user(role), `/branches/${branches[0].id}/products`, 'POST', body)).status, 403);
    const foreign = await user('ADMIN', { regions: { create: { regionId: otherRegion.id } } });
    assert.equal((await call(foreign, `/branches/${branches[0].id}/products`, 'POST', body)).status, 404);
  });
  for (const count of [1, 4, 30]) it(`creates one atomic sandbox master order with ${count} vendor branches and immutable integer item snapshots`, async () => {
    const buyer = await user();
    const cart = await fill(buyer, products.slice(0, count).map(p => [p, 2]));
    assert.equal(cart.items.length, count);
    assert.equal(cart.finalCheckoutAvailable, false);
    const created = await checkout(buyer, cart);
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const order = created.body;
    assert.equal(order.vendorOrders.length, count);
    assert.equal(order.productsTotalPiasters, count * 2500);
    assert.equal(order.deliveryQuote, null); assert.equal(order.isSandbox, true);
    assert.equal(new Set(order.vendorOrders.map(v => v.branchId)).size, count);
    assert.ok(order.vendorOrders.every(v => v.items.length === 1 && v.items[0].unitPricePiasters === 1250 && v.items[0].totalPiasters === 2500));
    assert.equal(await db.order.count({ where: { customerId: buyer.id } }), 1);
    assert.equal((await call(buyer, '/cart')).body.items.length, 0);
    assert.equal((await call(buyer, `/orders/${order.id}`)).status, 200);
    assert.equal((await call(await user(), `/orders/${order.id}`)).status, 404);
    assert.equal((await db.order.findUniqueOrThrow({ where: { id: order.id } })).paymentVerification, 'PENDING');
  });
  it('groups several products from one branch into a single vendor order', async () => {
    const buyer = await user(); const second = await product({ pricePiasters: 200 });
    const cart = await fill(buyer, [[products[0], 2], [second, 3], [products[1], 1]]);
    const response = await checkout(buyer, cart);
    assert.equal(response.status, 201); assert.equal(response.body.vendorOrders.length, 2);
    assert.equal(response.body.productsTotalPiasters, 4350);
    assert.equal(response.body.vendorOrders.find(v => v.branchId === branches[0].id).items.length, 2);
  });
  it('deduplicates simultaneous/repeated checkout with one key and rejects changed input', async () => {
    const buyer = await user(); const item = await product(); const cart = await fill(buyer, [[item, 3]]); const key = randomUUID();
    const responses = await Promise.all([checkout(buyer, cart, key), checkout(buyer, cart, key)]);
    assert.equal(responses[0].status, 201); assert.deepEqual(responses[0], responses[1]);
    assert.deepEqual(await checkout(buyer, cart, key), responses[0]);
    assert.equal((await db.product.findUniqueOrThrow({ where: { id: item.id } })).stockQuantity, 97);
    assert.equal(await db.auditLog.count({ where: { actorId: buyer.id, action: 'SANDBOX_ORDER_CREATED' } }), 1);
    assert.equal((await call(buyer, '/orders', 'POST', { ...destination(cart), destinationText: 'Changed destination' }, key)).status, 409);
    const other = await user(); const otherCart = await fill(other, [[item, 1]]);
    const differentActor = await checkout(other, otherCart, key);
    assert.equal(differentActor.status, 201); assert.notEqual(differentActor.body.id, responses[0].body.id);
  });
  it('consumes one cart only once even when concurrent callers use different keys', async () => {
    const buyer = await user(); const item = await product(); const cart = await fill(buyer, [[item, 1]]);
    const results = await Promise.all([checkout(buyer, cart), checkout(buyer, cart)]);
    assert.deepEqual(results.map(r => r.status).sort(), [201, 409]);
    assert.equal(await db.order.count({ where: { customerId: buyer.id } }), 1);
    assert.equal((await db.product.findUniqueOrThrow({ where: { id: item.id } })).stockQuantity, 99);
  });
  it('rechecks current active customer before raw sandbox checkout after an in-flight authority change', async () => {
    for (const revoked of [{ role: 'SUPPORT' }, { isActive: false }]) {
      const buyer = await user(), item = await product(), cart = await fill(buyer, [[item, 1]]), key = randomUUID();
      const mutations = app.get(OrdersService).mutations, original = mutations.run.bind(mutations);
      let enter, release; const entered = new Promise(r => { enter = r; }), wait = new Promise(r => { release = r; });
      mutations.run = async (...args) => { if (args[2] === 'order:create:sandbox') { enter(); await wait; } return original(...args); };
      try {
        const pending = checkout(buyer, cart, key); await entered;
        await db.user.update({ where: { id: buyer.id }, data: revoked }); release();
        const denied = await pending; assert.equal(denied.status, 403);
        assert.equal(denied.body.vendorOrders, undefined);
        assert.equal(await db.order.count({ where: { customerId: buyer.id } }), 0);
        assert.equal(await db.mutationReceipt.count({ where: { actorId: buyer.id, key } }), 0);
        assert.equal((await db.product.findUniqueOrThrow({ where: { id: item.id } })).stockQuantity, 100);
        assert.equal((await db.cart.findUniqueOrThrow({ where: { customerId: buyer.id }, include: { items: true } })).items.length, 1);
      } finally { release(); mutations.run = original; await db.user.update({ where: { id: buyer.id }, data: { role: 'CUSTOMER', isActive: true } }); }
      assert.equal((await checkout(buyer, cart, key)).status, 201);
    }
  });
  it('rechecks customer authority before publishing a committed historical raw-checkout replay', async () => {
    const buyer = await user(), item = await product(), cart = await fill(buyer, [[item, 1]]), key = randomUUID();
    const first = await checkout(buyer, cart, key); assert.equal(first.status, 201);
    const mutations = app.get(OrdersService).mutations, original = mutations.run.bind(mutations);
    let enter, release; const entered = new Promise(r => { enter = r; }), wait = new Promise(r => { release = r; });
    mutations.run = async (...args) => { const result = await original(...args); if (args[2] === 'order:create:sandbox') { enter(); await wait; } return result; };
    try {
      const pending = checkout(buyer, cart, key); await entered;
      await db.user.update({ where: { id: buyer.id }, data: { role: 'SUPPORT' } }); release();
      const denied = await pending; assert.equal(denied.status, 403); assert.equal(denied.body.vendorOrders, undefined);
      assert.equal(await db.order.count({ where: { customerId: buyer.id } }), 1);
      assert.equal((await db.product.findUniqueOrThrow({ where: { id: item.id } })).stockQuantity, 99);
    } finally { release(); mutations.run = original; await db.user.update({ where: { id: buyer.id }, data: { role: 'CUSTOMER' } }); }
    assert.deepEqual(await checkout(buyer, cart, key), first);
  });
  it('withholds a newly committed checkout after revocation without erasing history or duplicating stock on authorized retry', async () => {
    const buyer = await user(), item = await product(), cart = await fill(buyer, [[item, 1]]), key = randomUUID();
    const mutations = app.get(OrdersService).mutations, original = mutations.run.bind(mutations);
    let enter, release; const entered = new Promise(r => { enter = r; }), wait = new Promise(r => { release = r; });
    mutations.run = async (...args) => { const result = await original(...args); if (args[2] === 'order:create:sandbox') { enter(); await wait; } return result; };
    try {
      const pending = checkout(buyer, cart, key); await entered;
      await db.user.update({ where: { id: buyer.id }, data: { isActive: false } }); release();
      const denied = await pending; assert.equal(denied.status, 403); assert.equal(denied.body.vendorOrders, undefined);
      assert.equal(await db.order.count({ where: { customerId: buyer.id } }), 1);
      assert.equal(await db.mutationReceipt.count({ where: { actorId: buyer.id, key } }), 1);
      assert.equal((await db.product.findUniqueOrThrow({ where: { id: item.id } })).stockQuantity, 99);
    } finally { release(); mutations.run = original; await db.user.update({ where: { id: buyer.id }, data: { isActive: true } }); }
    const receipt = await db.mutationReceipt.findUniqueOrThrow({ where: { actorId_key: { actorId: buyer.id, key } } });
    assert.deepEqual((await checkout(buyer, cart, key)).body, receipt.result);
    assert.equal(await db.order.count({ where: { customerId: buyer.id } }), 1);
    assert.equal((await db.product.findUniqueOrThrow({ where: { id: item.id } })).stockQuantity, 99);
    const response = await fetch(base + '/api/orders', { method: 'POST', headers: { Authorization: `Bearer ${tokens.get(buyer.id)}`, 'Content-Type': 'application/json', 'Idempotency-Key': key }, body: JSON.stringify(destination(cart)) });
    assert.equal(response.status, 201); assert.equal(response.headers.get('cache-control'), 'no-store');
  });
  it('prevents overselling the final item across two customer checkouts', async () => {
    const a = await user(); const b = await user(); const item = await product({ stockQuantity: 1 });
    const ca = await fill(a, [[item, 1]]); const cb = await fill(b, [[item, 1]]);
    const results = await Promise.all([checkout(a, ca), checkout(b, cb)]);
    assert.deepEqual(results.map(r => r.status).sort(), [201, 409]);
    assert.equal((await db.product.findUniqueOrThrow({ where: { id: item.id } })).stockQuantity, 0);
    assert.equal(await db.order.count({ where: { customerId: { in: [a.id, b.id] } } }), 1);
    const losing = results[0].status === 409 ? a : b;
    assert.equal((await call(losing, '/cart')).body.items.length, 1);
  });
  it('rolls back all stock, snapshots and cart consumption if any branch product becomes unavailable', async () => {
    const buyer = await user(); const a = await product(); const b = await product({}, branches[1].id);
    const cart = await fill(buyer, [[a, 1], [b, 1]]);
    await db.product.update({ where: { id: b.id }, data: { isAvailable: false } });
    const key = randomUUID(); assert.equal((await checkout(buyer, cart, key)).status, 409);
    assert.equal((await db.product.findUniqueOrThrow({ where: { id: a.id } })).stockQuantity, 100);
    assert.equal(await db.order.count({ where: { customerId: buyer.id } }), 0);
    assert.equal(await db.mutationReceipt.count({ where: { actorId: buyer.id, key } }), 0);
    assert.equal((await call(buyer, '/cart')).body.items.length, 2);
    await db.product.update({ where: { id: b.id }, data: { isAvailable: true } });
    assert.equal((await checkout(buyer, cart, key)).status, 201);
  });
  it('detects catalog stock edits racing checkout without losing either inventory version', async () => {
    const buyer = await user(); const item = await product({ stockQuantity: 1 }); const cart = await fill(buyer, [[item, 1]]);
    const [created, edited] = await Promise.all([checkout(buyer, cart), call(admin, `/products/${item.id}`, 'PATCH', { stockQuantity: 0, expectedVersion: 0, reason: 'Concurrent inventory correction' })]);
    assert.ok((created.status === 201 && edited.status === 409) || (created.status === 409 && edited.status === 200), JSON.stringify([created, edited]));
    assert.equal((await db.product.findUniqueOrThrow({ where: { id: item.id } })).stockQuantity, 0);
    assert.equal(await db.order.count({ where: { customerId: buyer.id } }), created.status === 201 ? 1 : 0);
  });
  it('requires price-change acknowledgement, then protects saved snapshots from catalog and SQL edits', async () => {
    const buyer = await user(); const item = await product(); let cart = await fill(buyer, [[item, 2]]);
    assert.equal((await call(admin, `/products/${item.id}`, 'PATCH', { pricePiasters: 1300, expectedVersion: 0, reason: 'Synthetic price edit' })).status, 200);
    assert.equal((await checkout(buyer, cart)).status, 409);
    assert.equal((await call(buyer, '/cart')).body.items[0].priceChanged, true);
    cart = (await call(buyer, `/cart/items/${item.id}`, 'PUT', { qty: 2, expectedVersion: cart.version })).body;
    const created = await checkout(buyer, cart); assert.equal(created.status, 201);
    const saved = created.body.vendorOrders[0].items[0]; assert.equal(saved.unitPricePiasters, 1300);
    const current = await db.product.findUniqueOrThrow({ where: { id: item.id } });
    assert.equal((await call(admin, `/products/${item.id}`, 'PATCH', { pricePiasters: 2000, expectedVersion: current.version, reason: 'Later edit' })).status, 200);
    assert.equal((await db.orderItem.findUniqueOrThrow({ where: { id: saved.id } })).unitPricePiasters, 1300);
    await assert.rejects(db.orderItem.update({ where: { id: saved.id }, data: { unitPricePiasters: 999, totalPiasters: 1998 } }));
    assert.equal((await db.orderItem.findUniqueOrThrow({ where: { id: saved.id } })).unitPricePiasters, 1300);
    assert.equal((await call(admin, `/products/${item.id}`, 'PATCH', { stockQuantity: 1000, expectedVersion: 0, reason: 'Stale stock write' })).status, 409);
  });
  it('rejects invalid quantities, client prices/roles/owners and unsupported integer amounts', async () => {
    const buyer = await user(); let cart = await fill(buyer, []);
    for (const qty of [-1, 0.5, '1', 2147483648]) assert.equal((await call(buyer, `/cart/items/${products[0].id}`, 'PUT', { qty, expectedVersion: cart.version })).status, 400);
    assert.equal((await call(buyer, '/cart', 'POST', { regionId: region.id, customerId: admin.id })).status, 400);
    assert.equal((await call(merchant, '/cart')).status, 403);
    const expensive = await product({ pricePiasters: 2147483647 });
    assert.equal((await call(buyer, `/cart/items/${expensive.id}`, 'PUT', { qty: 2, expectedVersion: cart.version })).status, 409);
    assert.equal((await call(buyer, '/orders', 'POST', { ...destination(cart), deliveryFeePiasters: 0 })).status, 400);
    assert.equal((await call(buyer, '/orders', 'POST', { ...destination(cart), quoteId: 'fake-quote' })).status, 400);
  });
  it('enforces cart versions, region boundaries and customer isolation', async () => {
    const a = await user(); const b = await user(); const cart = await fill(a, []);
    const results = await Promise.all([call(a, `/cart/items/${products[0].id}`, 'PUT', { qty: 1, expectedVersion: cart.version }), call(a, `/cart/items/${products[1].id}`, 'PUT', { qty: 1, expectedVersion: cart.version })]);
    assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
    assert.equal((await call(b, '/cart')).body.items.length, 0);
    assert.equal((await call(a, '/cart', 'POST', { regionId: otherRegion.id })).status, 409);
    const foreign = await db.vendorBranch.create({ data: { vendorId: branches[0].vendorId, regionId: otherRegion.id, label: 'Foreign', addressText: 'Synthetic', latitude: 30, longitude: 31 } });
    const foreignItem = await product({}, foreign.id); const current = (await call(a, '/cart')).body;
    assert.equal((await call(a, `/cart/items/${foreignItem.id}`, 'PUT', { qty: 1, expectedVersion: current.version })).status, 409);
    assert.equal((await call(a, `/cart/items/${current.items[0].productId}`, 'PUT', { qty: 0, expectedVersion: current.version })).body.items.length, 0);
    assert.equal((await call(a, '/cart', 'POST', { regionId: otherRegion.id })).status, 201);
  });
  it('blocks inactive vendors/branches/regions, unapproved products and pharmacy flows', async () => {
    const buyer = await user(); const item = await product({ isApproved: false }); const cart = await fill(buyer, []);
    assert.equal((await call(buyer, `/cart/items/${item.id}`, 'PUT', { qty: 1, expectedVersion: cart.version })).status, 409);
    const pharmacy = await db.vendor.create({ data: { name: `${prefix}-pharmacy`, category: 'PHARMACY', branches: { create: { regionId: region.id, label: 'Synthetic pharmacy', addressText: 'Synthetic', latitude: 30, longitude: 31 } } }, include: { branches: true } });
    const rx = await product({}, pharmacy.branches[0].id);
    assert.equal((await call(buyer, `/branches/${rx.branchId}/products`)).status, 404);
    assert.equal((await call(buyer, `/cart/items/${rx.id}`, 'PUT', { qty: 1, expectedVersion: cart.version })).status, 409);
    for (const [model, id] of [[db.vendor, branches[0].vendorId], [db.vendorBranch, branches[0].id], [db.region, region.id]]) {
      await model.update({ where: { id }, data: { isActive: false } });
      try { assert.equal((await call(buyer, `/cart/items/${products[0].id}`, 'PUT', { qty: 1, expectedVersion: cart.version })).status, 409); }
      finally { await model.update({ where: { id }, data: { isActive: true } }); }
    }
  });
  it('enforces sequential branch-owned vendor transitions and aggregates confirmation', async () => {
    const buyer = await user(); const order = await oneOrder(buyer, 2); const [a, b] = order.vendorOrders;
    const transition = (actor, child, status, version = 0, key) => call(actor, `/vendor-orders/${child.id}/status`, 'PATCH', { status, expectedVersion: version, reason: 'Synthetic preparation' }, key);
    assert.equal((await transition(buyer, a, 'ACCEPTED')).status, 403);
    assert.equal((await transition(stranger, a, 'ACCEPTED')).status, 404);
    assert.equal((await transition(merchant, a, 'READY')).status, 409);
    assert.equal((await transition(merchant, a, 'PICKED_UP')).status, 409);
    const key = randomUUID(); const accepted = await transition(merchant, a, 'ACCEPTED', 0, key);
    assert.equal(accepted.status, 200); assert.deepEqual(await transition(merchant, a, 'ACCEPTED', 0, key), accepted);
    assert.equal((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status, 'PENDING_CONFIRMATION');
    assert.equal((await transition(merchant, b, 'ACCEPTED')).status, 200);
    assert.equal((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status, 'CONFIRMED');
    assert.equal((await transition(merchant, a, 'PREPARING', 0)).status, 409);
    assert.equal((await transition(merchant, a, 'PREPARING', 1)).status, 200);
    assert.equal((await transition(merchant, a, 'READY', 2)).status, 200);
    assert.equal((await transition(merchant, a, 'ACCEPTED', 3)).status, 409);
    assert.equal((await call(buyer, `/orders/${order.id}`, 'PATCH', { status: 'DELIVERED' })).status, 404);
  });
  it('serializes competing vendor transitions so one expected version commits once', async () => {
    const order = await oneOrder(await user()); const child = order.vendorOrders[0]; const body = { status: 'ACCEPTED', expectedVersion: 0, reason: 'Race test' };
    const results = await Promise.all([call(merchant, `/vendor-orders/${child.id}/status`, 'PATCH', body), call(merchant, `/vendor-orders/${child.id}/status`, 'PATCH', body)]);
    assert.deepEqual(results.map(r => r.status).sort(), [200, 409]);
    assert.equal(await db.auditLog.count({ where: { entityId: child.id, action: 'VENDOR_ORDER_TRANSITIONED' } }), 1);
  });
  async function historicalPartialPreparation(preparing=false) {
    const buyer=await user(),order=await oneOrder(buyer,2),a=order.vendorOrders.find(v=>v.branchId===branches[0].id),b=order.vendorOrders.find(v=>v.branchId===branches[1].id);
    for(const child of [a,b])assert.equal((await call(merchant,`/vendor-orders/${child.id}/status`,'PATCH',{status:'ACCEPTED',expectedVersion:0,reason:'Synthetic partial-preparation fixture'})).status,200);
    for(const [status,version]of [['PREPARING',1],['READY',2]])assert.equal((await call(merchant,`/vendor-orders/${a.id}/status`,'PATCH',{status,expectedVersion:version,reason:'Synthetic picked history fixture'})).status,200);
    if(preparing)assert.equal((await call(merchant,`/vendor-orders/${b.id}/status`,'PATCH',{status:'PREPARING',expectedVersion:1,reason:'Synthetic preparing sibling'})).status,200);
    // Historical synthetic state only, as in the existing late-cancellation
    // cases. This fixture does not enable an actual pickup/ACK endpoint.
    await db.vendorOrder.update({where:{id:a.id},data:{status:'PICKED_UP',version:{increment:1}}});await db.order.update({where:{id:order.id},data:{status:'PICKING_UP',version:{increment:1}}});
    return {buyer,order,a,b};
  }
  it('partial-pickup preparation continues remaining vendor stages without regressing the master or picked sibling',async()=>{
    const f=await historicalPartialPreparation(),key=randomUUID(),path=`/vendor-orders/${f.b.id}/status`,body={status:'PREPARING',expectedVersion:1,reason:'Continue remaining synthetic preparation'};
    const stock=await db.product.findMany({where:{id:{in:products.slice(0,2).map(p=>p.id)}},select:{id:true,stockQuantity:true},orderBy:{id:'asc'}}),before=await db.order.findUniqueOrThrow({where:{id:f.order.id}});
    const raw=await fetch(base+'/api'+path,{method:'PATCH',headers:{Authorization:'Bearer '+tokens.get(merchant.id),'Content-Type':'application/json','Idempotency-Key':key},body:JSON.stringify(body)});assert.equal(raw.headers.get('cache-control'),'no-store');const first={status:raw.status,body:await raw.json()};assert.equal(first.status,200,JSON.stringify(first.body));assert.equal((await call(merchant,path,'PATCH',{status:'READY',expectedVersion:2,reason:'Remaining synthetic branch ready'})).status,200);assert.deepEqual(await call(merchant,path,'PATCH',body,key),first);
    const parent=await db.order.findUniqueOrThrow({where:{id:f.order.id}});assert.equal(parent.status,'PICKING_UP');assert.equal(parent.productsTotalPiasters,before.productsTotalPiasters);assert.equal(parent.version,before.version+2);assert.equal((await db.vendorOrder.findUniqueOrThrow({where:{id:f.a.id}})).status,'PICKED_UP');assert.equal((await db.vendorOrder.findUniqueOrThrow({where:{id:f.b.id}})).status,'READY');assert.equal(await db.vendorOrder.count({where:{orderId:f.order.id}}),2);
    assert.deepEqual(await db.product.findMany({where:{id:{in:products.slice(0,2).map(p=>p.id)}},select:{id:true,stockQuantity:true},orderBy:{id:'asc'}}),stock);assert.equal(await db.sandboxCustodyEvent.count({where:{orderId:f.order.id}}),0);assert.equal(await db.sandboxFundingIntent.count({where:{vendorOrder:{orderId:f.order.id}}}),0);
  });
  it('partial-pickup preparation keeps cancellation and closed/disputed/delivery masters held',async()=>{
    for(const status of ['CANCELLATION_REQUESTED','CANCELLED','DISPUTED','DELIVERED','OUT_FOR_DELIVERY']){
      const f=await historicalPartialPreparation();await db.order.update({where:{id:f.order.id},data:{status}});const key=randomUUID();assert.equal((await call(merchant,`/vendor-orders/${f.b.id}/status`,'PATCH',{status:'PREPARING',expectedVersion:1,reason:'Held synthetic parent'},key)).status,409);assert.equal((await db.vendorOrder.findUniqueOrThrow({where:{id:f.b.id}})).status,'ACCEPTED');assert.equal(await db.mutationReceipt.count({where:{actorId:merchant.id,key}}),0);
    }
  });
  it('partial-pickup preparation serializes remaining readiness with whole-master cancellation',async()=>{
    const f=await historicalPartialPreparation(true),path=`/vendor-orders/${f.b.id}/status`,body={status:'READY',expectedVersion:2,reason:'Race remaining readiness'};
    const [ready,cancel]=await Promise.all([call(merchant,path,'PATCH',body),call(f.buyer,`/orders/${f.order.id}/cancellation-requests`,'POST',{reason:'Synthetic partial pickup cancellation'})]);assert.ok([200,409].includes(ready.status));assert.equal(cancel.status,201);assert.equal((await db.order.findUniqueOrThrow({where:{id:f.order.id}})).status,'CANCELLATION_REQUESTED');assert.equal((await db.vendorOrder.findUniqueOrThrow({where:{id:f.a.id}})).status,'PICKED_UP');assert.equal(await db.vendorOrder.count({where:{orderId:f.order.id}}),2);assert.equal((await call(merchant,path,'PATCH',body)).status,409);assert.equal(await db.refundRecord.count({where:{returnCase:{vendorOrder:{orderId:f.order.id}}}}),0);
  });
  it('partial-pickup preparation preserves branch scope, transition limits and live-order closure',async()=>{
    const f=await historicalPartialPreparation(),path=`/vendor-orders/${f.b.id}/status`,body={status:'PREPARING',expectedVersion:1,reason:'Synthetic partial scope'};
    assert.equal((await call(stranger,path,'PATCH',body)).status,404);assert.equal((await call(f.buyer,path,'PATCH',body)).status,403);for(const status of ['PICKED_UP','DELIVERED'])assert.equal((await call(merchant,path,'PATCH',{...body,status})).status,409);await db.order.update({where:{id:f.order.id},data:{isSandbox:false}});assert.equal((await call(merchant,path,'PATCH',body)).status,503);
  });
  it('partial-pickup preparation rechecks current role, activation and branch grant before mutation',async()=>{
    for(const kind of ['role','active','grant']){
      const order=await oneOrder(await user()),child=order.vendorOrders[0],service=app.get(OrdersService).mutations,original=service.run,key=randomUUID();let entered,release;const arrived=new Promise(r=>entered=r),wait=new Promise(r=>release=r);
      service.run=async function(...args){entered();await wait;return original.apply(this,args);};
      try{const pending=call(merchant,`/vendor-orders/${child.id}/status`,'PATCH',{status:'ACCEPTED',expectedVersion:0,reason:'Revoke current preparation authority'},key);await arrived;if(kind==='role')await db.user.update({where:{id:merchant.id},data:{role:'SUPPORT'}});else if(kind==='active')await db.user.update({where:{id:merchant.id},data:{isActive:false}});else await db.branchMembership.delete({where:{userId_branchId:{userId:merchant.id,branchId:child.branchId}}});release();assert.equal((await pending).status,404);}
      finally{release();service.run=original;await db.user.update({where:{id:merchant.id},data:{role:'MERCHANT',isActive:true}});await db.branchMembership.upsert({where:{userId_branchId:{userId:merchant.id,branchId:child.branchId}},create:{userId:merchant.id,branchId:child.branchId},update:{}});}
      assert.equal((await db.vendorOrder.findUniqueOrThrow({where:{id:child.id}})).status,'PENDING');assert.equal(await db.mutationReceipt.count({where:{actorId:merchant.id,key}}),0);
    }
  });
  it('partial-pickup preparation withholds a committed result after authority closure and replays the exact historical receipt',async()=>{
    for(const kind of ['role','active','grant']){
      const order=await oneOrder(await user()),child=order.vendorOrders[0],service=app.get(OrdersService).mutations,original=service.run,key=randomUUID(),path=`/vendor-orders/${child.id}/status`,body={status:'ACCEPTED',expectedVersion:0,reason:'Synthetic uncertain preparation receipt'};
      service.run=async function(...args){const result=await original.apply(this,args);if(kind==='role')await db.user.update({where:{id:merchant.id},data:{role:'SUPPORT'}});else if(kind==='active')await db.user.update({where:{id:merchant.id},data:{isActive:false}});else await db.branchMembership.delete({where:{userId_branchId:{userId:merchant.id,branchId:child.branchId}}});return result;};
      try{const response=await call(merchant,path,'PATCH',body,key);assert.equal(response.status,404);assert.equal(response.body.id,undefined);}
      finally{service.run=original;await db.user.update({where:{id:merchant.id},data:{role:'MERCHANT',isActive:true}});await db.branchMembership.upsert({where:{userId_branchId:{userId:merchant.id,branchId:child.branchId}},create:{userId:merchant.id,branchId:child.branchId},update:{}});}
      assert.equal(await db.mutationReceipt.count({where:{actorId:merchant.id,key}}),1);assert.equal((await call(merchant,path,'PATCH',body,key)).status,200);assert.equal((await db.vendorOrder.findUniqueOrThrow({where:{id:child.id}})).version,1);assert.equal(await db.auditLog.count({where:{entityId:child.id,action:'VENDOR_ORDER_TRANSITIONED'}}),1);
    }
  });
  it('partial-pickup preparation locks current actor facts against a genuinely stale serializable snapshot',async()=>{
    const order=await oneOrder(await user()),child=order.vendorOrders[0],service=app.get(PrismaService),original=service.$queryRaw,key=randomUUID();let entered,release,armed=true,serializations=0;const arrived=new Promise(r=>entered=r),wait=new Promise(r=>release=r);
    service.$queryRaw=async function(...args){let result;try{result=await original.apply(this,args);}catch(error){if(error.code==='P2034'||error.code==='P2010'&&['40001','40P01'].includes(String(error.meta?.code)))serializations++;throw error;}const sql=Array.isArray(args[0])?args[0].join(' '):String(args[0]?.sql??'');if(armed&&sql.includes('FROM "Order"')&&sql.includes('FOR UPDATE')){armed=false;entered();await wait;}return result;};
    try{const pending=call(merchant,`/vendor-orders/${child.id}/status`,'PATCH',{status:'ACCEPTED',expectedVersion:0,reason:'Revoke after transaction snapshot'},key);await arrived;await db.user.update({where:{id:merchant.id},data:{role:'SUPPORT'}});release();assert.equal((await pending).status,404);assert.ok(serializations>=1,'A stale actor lock must serialize before the authoritative retry');}
    finally{release();service.$queryRaw=original;await db.user.update({where:{id:merchant.id},data:{role:'MERCHANT'}});}
    assert.equal((await db.vendorOrder.findUniqueOrThrow({where:{id:child.id}})).status,'PENDING');assert.equal(await db.mutationReceipt.count({where:{actorId:merchant.id,key}}),0);
  });
  it('partial-pickup preparation preserves scoped admin and explicit global authority while fencing regional grant revocation',async()=>{
    const f=await historicalPartialPreparation(),path=`/vendor-orders/${f.b.id}/status`,foreign=await user('ADMIN',{regions:{create:{regionId:otherRegion.id}}}),global=await user('SUPER_ADMIN');
    assert.equal((await call(foreign,path,'PATCH',{status:'PREPARING',expectedVersion:1,reason:'Foreign synthetic region'})).status,404);assert.equal((await call(admin,path,'PATCH',{status:'PREPARING',expectedVersion:1,reason:'Scoped synthetic region'})).status,200);assert.equal((await call(global,path,'PATCH',{status:'READY',expectedVersion:2,reason:'Explicit global synthetic role'})).status,200);
    const order=await oneOrder(await user()),child=order.vendorOrders[0],service=app.get(OrdersService).mutations,original=service.run;let entered,release;const arrived=new Promise(r=>entered=r),wait=new Promise(r=>release=r);
    service.run=async function(...args){entered();await wait;return original.apply(this,args);};
    try{const pending=call(admin,`/vendor-orders/${child.id}/status`,'PATCH',{status:'ACCEPTED',expectedVersion:0,reason:'Revoke regional preparation grant'});await arrived;await db.regionMembership.delete({where:{userId_regionId:{userId:admin.id,regionId:region.id}}});release();assert.equal((await pending).status,404);}
    finally{release();service.run=original;await db.regionMembership.upsert({where:{userId_regionId:{userId:admin.id,regionId:region.id}},create:{userId:admin.id,regionId:region.id},update:{}});}
    assert.equal((await db.vendorOrder.findUniqueOrThrow({where:{id:child.id}})).status,'PENDING');
  });
  it('partial-pickup preparation holds mismatched historical branch and master regions for every actor scope',async()=>{
    const order=await oneOrder(await user()),child=order.vendorOrders[0],foreign=await user('ADMIN',{regions:{create:{regionId:otherRegion.id}}}),global=await user('SUPER_ADMIN');
    try{await db.vendorBranch.update({where:{id:child.branchId},data:{regionId:otherRegion.id}});for(const actor of [merchant,foreign,global]){const key=randomUUID();assert.equal((await call(actor,`/vendor-orders/${child.id}/status`,'PATCH',{status:'ACCEPTED',expectedVersion:0,reason:'Hold inconsistent synthetic region'},key)).status,404);assert.equal(await db.mutationReceipt.count({where:{actorId:actor.id,key}}),0);}}
    finally{await db.vendorBranch.update({where:{id:child.branchId},data:{regionId:region.id}});}
    assert.equal((await db.vendorOrder.findUniqueOrThrow({where:{id:child.id}})).status,'PENDING');
  });
  it('partial-pickup preparation fences vendor parent and branch rebinding after the initial authorized read',async()=>{
    for(const kind of ['parent','branch']){
      const order=await oneOrder(await user()),child=order.vendorOrders[0],buyer=await user(),cart=await fill(buyer,[[products[2],1]]),other=await checkout(buyer,cart);assert.equal(other.status,201);
      const service=app.get(OrdersService).mutations,original=service.run,key=randomUUID();let entered,release;const arrived=new Promise(r=>entered=r),wait=new Promise(r=>release=r);
      service.run=async function(...args){entered();await wait;return original.apply(this,args);};
      try{const pending=call(merchant,`/vendor-orders/${child.id}/status`,'PATCH',{status:'ACCEPTED',expectedVersion:0,reason:'Rebind synthetic vendor snapshot'},key);await arrived;if(kind==='parent'){/* PostgreSQL itself now refuses moving a shop order to another order: both goods totals would stop matching, and quoted totals are immutable. The shop's request then completes on the original order. */await assert.rejects(db.vendorOrder.update({where:{id:child.id},data:{orderId:other.body.id}}),/Order goods total must equal the sum of its shop orders/);release();assert.equal((await pending).status,200);assert.equal((await db.vendorOrder.findUniqueOrThrow({where:{id:child.id}})).orderId,order.id);}else{await db.vendorOrder.update({where:{id:child.id},data:{branchId:branches[1].id}});release();assert.equal((await pending).status,404);}}
      finally{release();service.run=original;}
      assert.equal((await db.vendorOrder.findUniqueOrThrow({where:{id:child.id}})).status,kind==='parent'?'ACCEPTED':'PENDING');assert.equal(await db.mutationReceipt.count({where:{actorId:merchant.id,key}}),kind==='parent'?1:0); // with the parent move refused by PostgreSQL, the acceptance went through once
    }
  });
  it('does not confirm an order with a disputed sibling or prepare an unquoted live order', async () => {
    const order = await oneOrder(await user(), 2);
    const [first, second] = order.vendorOrders;
    await db.vendorOrder.update({ where: { id: second.id }, data: { status: 'DISPUTED' } });
    assert.equal((await call(merchant, `/vendor-orders/${first.id}/status`, 'PATCH', { status: 'ACCEPTED', expectedVersion: 0, reason: 'Mixed readiness test' })).status, 200);
    assert.equal((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status, 'PENDING_CONFIRMATION');
    await db.order.update({ where: { id: order.id }, data: { isSandbox: false } });
    assert.equal((await call(merchant, `/vendor-orders/${first.id}/status`, 'PATCH', { status: 'PREPARING', expectedVersion: 1, reason: 'Unquoted live order' })).status, 503);
  });
  it('requests whole-order cancellation idempotently and freezes all preparation without refunds', async () => {
    const buyer = await user(); const order = await oneOrder(buyer, 4); const key = randomUUID(); const body = { reason: 'Synthetic whole-order cancellation' };
    assert.equal((await call(await user(), `/orders/${order.id}/cancellation-requests`, 'POST', body)).status, 404);
    assert.equal((await call(merchant, `/orders/${order.id}/cancellation-requests`, 'POST', body)).status, 403);
    const first = await call(buyer, `/orders/${order.id}/cancellation-requests`, 'POST', body, key);
    assert.equal(first.status, 201); assert.equal(first.body.snapshot.vendorOrders.length, 4);
    assert.deepEqual(await call(buyer, `/orders/${order.id}/cancellation-requests`, 'POST', body, key), first);
    assert.deepEqual(await call(buyer, `/orders/${order.id}/cancellation-requests`, 'POST', body), first);
    assert.equal(await db.cancellationRequest.count({ where: { orderId: order.id } }), 1);
    const a = order.vendorOrders.find(v => v.branchId === branches[0].id);
    assert.equal((await call(merchant, `/vendor-orders/${a.id}/status`, 'PATCH', { status: 'ACCEPTED', expectedVersion: 0, reason: 'Too late' })).status, 409);
    assert.equal(await db.vendorOrder.count({ where: { orderId: order.id } }), 4);
    assert.equal(await db.refundRecord.count({ where: { returnCase: { vendorOrder: { orderId: order.id } } } }), 0);
    assert.equal((await call(buyer, `/orders/${order.id}`)).body.cancellations.length, 1);
  });
  it('accepts cancellation after partial pickup and delivery while preserving historical states', async () => {
    for (const status of ['PICKING_UP', 'DELIVERED', 'CANCELLED', 'DISPUTED']) {
      const buyer = await user(); const order = await oneOrder(buyer, 4);
      await db.order.update({ where: { id: order.id }, data: { status } });
      await db.vendorOrder.updateMany({ where: { id: { in: order.vendorOrders.slice(0, 2).map(v => v.id) } }, data: { status: 'PICKED_UP' } });
      const response = await call(buyer, `/orders/${order.id}/cancellation-requests`, 'POST', { reason: 'Post-pickup test' });
      assert.equal(response.status, 201); assert.equal(response.body.statusBefore, status);
      assert.equal(response.body.snapshot.vendorOrders.filter(v => v.status === 'PICKED_UP').length, 2);
      const persisted = await db.order.findUniqueOrThrow({ where: { id: order.id } });
      assert.equal(persisted.status, status === 'PICKING_UP' ? 'CANCELLATION_REQUESTED' : status);
      assert.equal(await db.vendorOrder.count({ where: { orderId: order.id, status: 'PICKED_UP' } }), 2);
    }
  });
  it('serializes cancellation racing preparation and duplicate cancellation requests', async () => {
    const buyer = await user(); const order = await oneOrder(buyer); const child = order.vendorOrders[0];
    const responses = await Promise.all([
      call(merchant, `/vendor-orders/${child.id}/status`, 'PATCH', { status: 'ACCEPTED', expectedVersion: 0, reason: 'Racing cancellation' }),
      call(buyer, `/orders/${order.id}/cancellation-requests`, 'POST', { reason: 'Race test' }),
      call(buyer, `/orders/${order.id}/cancellation-requests`, 'POST', { reason: 'Race test' }),
    ]);
    assert.ok([200, 409].includes(responses[0].status)); assert.equal(responses[1].status, 201); assert.equal(responses[2].status, 201);
    assert.equal(responses[1].body.id, responses[2].body.id);
    assert.equal((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status, 'CANCELLATION_REQUESTED');
    assert.equal(await db.cancellationRequest.count({ where: { orderId: order.id } }), 1);
    const savedChild = await db.vendorOrder.findUniqueOrThrow({ where: { id: child.id } });
    assert.equal((await call(merchant, `/vendor-orders/${child.id}/status`, 'PATCH', { status: 'PREPARING', expectedVersion: savedChild.version, reason: 'After cancellation' })).status, 409);
  });
  it('atomically emits scoped order notices, deduplicates retries and supports late cancellation without chat access', async () => {
    const prior=process.env.CHAT_SANDBOX_ENABLED;process.env.CHAT_SANDBOX_ENABLED='true';
    try {
      const buyer=await user(), order=await oneOrder(buyer,2), child=order.vendorOrders[0];
      let own=await call(buyer,'/notifications');assert.equal(own.status,200);assert.equal(own.body.items.length,1);assert.equal(own.body.items[0].resourceType,'ORDER');assert.equal(own.body.items[0].kind,'ORDER_CREATED');
      let merchantPage=await call(merchant,'/notifications');assert.equal(merchantPage.body.items.filter(n=>n.orderId===order.id).length,2);assert.ok(merchantPage.body.items.filter(n=>n.orderId===order.id).every(n=>n.resourceType==='VENDOR_ORDER' && !('destinationText' in n)));
      assert.ok(!(await call(stranger,'/notifications')).body.items.some(n=>n.orderId===order.id));
      let version=0;
      for(const status of ['ACCEPTED','PREPARING','READY']){assert.equal((await call(merchant,`/vendor-orders/${child.id}/status`,'PATCH',{status,expectedVersion:version++,reason:'Synthetic notice preparation'})).status,200);}
      own=await call(buyer,'/notifications');assert.equal(own.body.items.filter(n=>n.kind==='VENDOR_READY').length,1);
      const key=randomUUID(),body={reason:'Synthetic notice cancellation'};
      assert.equal((await call(buyer,`/orders/${order.id}/cancellation-requests`,'POST',body,key)).status,201);
      assert.equal((await call(buyer,`/orders/${order.id}/cancellation-requests`,'POST',body,key)).status,201);
      assert.equal((await call(buyer,`/orders/${order.id}/cancellation-requests`,'POST',body)).status,201);
      own=await call(buyer,'/notifications');assert.equal(own.body.items.filter(n=>n.kind==='ORDER_CANCELLATION').length,1);assert.equal(own.body.items.length,5);
      merchantPage=await call(merchant,'/notifications');assert.equal(merchantPage.body.items.filter(n=>n.orderId===order.id&&n.kind==='ORDER_CANCELLATION').length,2);
      const selected=(await call(merchant,`/vendor-orders/${child.id}`)).body;assert.equal(selected.cancellationRequested,true);assert.equal(selected.order,undefined);assert.equal(selected.destinationText,undefined);
      await db.branchMembership.delete({where:{userId_branchId:{userId:merchant.id,branchId:child.branchId}}});
      assert.ok(!(await call(merchant,'/notifications')).body.items.some(n=>n.orderId===order.id&&n.channel===child.id));
      for(const branch of branches) await db.branchMembership.upsert({where:{userId_branchId:{userId:merchant.id,branchId:branch.id}},create:{userId:merchant.id,branchId:branch.id},update:{}});
      const manyBuyer=await user(), many=await oneOrder(manyBuyer,30);
      assert.equal(await db.chatNotice.count({where:{orderId:many.id,recipientId:merchant.id,kind:'ORDER_CREATED'}}),30);
      const lateBuyer=await user(),late=await oneOrder(lateBuyer);
      await db.order.update({where:{id:late.id},data:{createdAt:new Date(Date.now()-25*3600000)}});
      assert.equal((await call(lateBuyer,`/orders/${late.id}/cancellation-requests`,'POST',{reason:'Late synthetic cancellation'})).status,201);
      assert.ok((await call(lateBuyer,'/notifications')).body.items.some(n=>n.kind==='ORDER_CANCELLATION'&&n.resourceType==='ORDER'));
    } finally {
      if(prior===undefined)delete process.env.CHAT_SANDBOX_ENABLED;else process.env.CHAT_SANDBOX_ENABLED=prior;
      await db.branchMembership.deleteMany({where:{userId:merchant.id,branchId:{in:branches.slice(2).map(b=>b.id)}}});
      for(const branch of branches.slice(0,2)) await db.branchMembership.upsert({where:{userId_branchId:{userId:merchant.id,branchId:branch.id}},create:{userId:merchant.id,branchId:branch.id},update:{}});
    }
  });
  it('keeps checkout closed outside explicitly enabled test mode and rejects fake quote/pricing fields', async () => {
    const buyer = await user(); const cart = await fill(buyer, [[products[0], 1]]);
    const originalNodeEnv = process.env.NODE_ENV; const originalFlag = process.env.PHASE2_TEST_CHECKOUT; const originalUrl = process.env.DATABASE_URL;
    try {
      process.env.NODE_ENV = 'production'; assert.equal((await checkout(buyer, cart)).status, 503);
      process.env.NODE_ENV = 'development'; assert.equal((await checkout(buyer, cart)).status, 503);
      process.env.NODE_ENV = 'test'; delete process.env.PHASE2_TEST_CHECKOUT; assert.equal((await checkout(buyer, cart)).status, 503);
      process.env.PHASE2_TEST_CHECKOUT = 'true';
      // Replace any dedicated test DB name rather than assuming its exact prefix.
      const nonTest = new URL(originalUrl); nonTest.pathname = '/non_test_development'; process.env.DATABASE_URL = nonTest.toString();
      assert.equal((await checkout(buyer, cart)).status, 503);
    } finally { process.env.NODE_ENV = originalNodeEnv; process.env.PHASE2_TEST_CHECKOUT = originalFlag; process.env.DATABASE_URL = originalUrl; }
    assert.equal(await db.order.count({ where: { customerId: buyer.id } }), 0);
    assert.equal((await call(buyer, '/cart')).body.items.length, 1);
  });
});
