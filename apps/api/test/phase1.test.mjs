import 'reflect-metadata';
import '../dist/env.js';
import assert from 'node:assert/strict';
import { describe, it, before, after } from 'node:test';
import { randomUUID, randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { NestFactory } from '@nestjs/core';
import { PrismaClient } from '@prisma/client';
import { AppModule } from '../dist/app.module.js';
import { PrismaService } from '../dist/database/prisma.service.js';
import { IdentityService } from '../dist/identity/identity.js';
import { hashPassword, hashToken, verifyPassword } from '../dist/identity/password.js';

if (!process.env.TEST_DATABASE_URL) throw new Error('TEST_DATABASE_URL required; integration tests never silently skip');
const testUrl = new URL(process.env.TEST_DATABASE_URL);
if (!testUrl.pathname.endsWith('_test')) throw new Error('Test database name must end with _test');
if (process.env.DATABASE_URL && new URL(process.env.DATABASE_URL).pathname === testUrl.pathname) throw new Error('Use a separate test database');
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
// Staff two-step sign-in is required outside NODE_ENV=test (config.ts); this suite signs staff in with a password only.
process.env.NODE_ENV = 'test';
const db = new PrismaClient();
const prefix = `test-${randomUUID()}`;
const secret = randomBytes(24).toString('base64url');
const users = {};
const tokens = {};
let app, base, regionA, regionB, branches, order;
async function request(path, { actor, token, method = 'GET', body, key } = {}) {
  const response = await fetch(base + '/api' + path, {
    method, headers: { ...(actor || token ? { Authorization: `Bearer ${token ?? tokens[actor]}` } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(key ? { 'Idempotency-Key': key } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const raw = await response.text();
  return { status: response.status, body: raw ? JSON.parse(raw) : undefined };
}
async function seedUser(label, role, passwordHash, extra = {}) {
  const user = await db.user.create({ data: { phone: '+1999' + String(BigInt('0x' + randomBytes(5).toString('hex'))).padStart(13, '0').slice(-10), displayName: `${prefix}-${label}`, role, passwordHash, ...extra } });
  users[label] = user;
  const token = randomBytes(32).toString('base64url');
  await db.authSession.create({ data: { userId: user.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 3600_000) } });
  tokens[label] = token;
  return user;
}
const orderData = (count, key = randomUUID()) => ({
  customerId: users.customer.id, regionId: regionA.id, idempotencyKey: key,
  destinationText: 'Synthetic test destination', destinationLat: 30, destinationLng: 31,
  vendorOrders: { create: branches.slice(0, count).map(branch => ({ branchId: branch.id, itemTotalPiasters: 1250, items: { create: { productNameSnapshot: 'Synthetic test item', qty: 1, unitPricePiasters: 1250, totalPiasters: 1250 } } })) },
  productsTotalPiasters: count * 1250,
});

describe('Phase 1 PostgreSQL persistence and authenticated HTTP API', { concurrency: false }, () => {
  before(async () => {
    await db.$connect();
    regionA = await db.region.create({ data: { name: `${prefix}-A`, slug: `${prefix}-a` } });
    regionB = await db.region.create({ data: { name: `${prefix}-B`, slug: `${prefix}-b` } });
    const passwordHash = await hashPassword(secret);
    await seedUser('super', 'SUPER_ADMIN', passwordHash);
    await seedUser('admin', 'ADMIN', passwordHash, { regions: { create: { regionId: regionA.id } } });
    await seedUser('foreignAdmin', 'ADMIN', passwordHash, { regions: { create: { regionId: regionB.id } } });
    for (const [label, role] of [['customer', 'CUSTOMER'], ['otherCustomer', 'CUSTOMER'], ['merchant', 'MERCHANT'], ['otherMerchant', 'MERCHANT'], ['rider', 'RIDER'], ['support', 'SUPPORT'], ['finance', 'FINANCE']]) await seedUser(label, role, passwordHash);
    branches = [];
    for (let i = 0; i < 30; i++) {
      const vendor = await db.vendor.create({ data: { name: `${prefix}-${i}`, category: 'GROCERY', branches: { create: { regionId: regionA.id, label: 'Synthetic branch', addressText: 'Synthetic test address', latitude: 30, longitude: 31 } } }, include: { branches: true } });
      branches.push(vendor.branches[0]);
    }
    await db.vendorBranch.create({ data: { vendorId: branches[0].vendorId, regionId: regionB.id, label: 'Foreign region branch', addressText: 'Synthetic foreign address', latitude: 30, longitude: 31 } });
    await db.branchMembership.create({ data: { userId: users.merchant.id, branchId: branches[0].id } });
    await db.branchMembership.create({ data: { userId: users.otherMerchant.id, branchId: branches[1].id } });
    app = await NestFactory.create(AppModule, { logger: false });
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
  }, { timeout: 120_000 });
  after(async () => {
    if (app) await app.close();
    // Delete only this run's synthetic fixtures, never reset an arbitrary database.
    const regions = await db.region.findMany({ where: { slug: { startsWith: prefix } }, select: { id: true } });
    const regionIds = regions.map(r => r.id);
    const ids = Object.values(users).map(u => u.id);
    await db.$transaction(async tx => {
      await tx.orderItem.deleteMany({ where: { vendorOrder: { order: { regionId: { in: regionIds } } } } });
      await tx.vendorOrder.deleteMany({ where: { order: { regionId: { in: regionIds } } } });
      await tx.order.deleteMany({ where: { regionId: { in: regionIds } } });
      await tx.branchMembership.deleteMany({ where: { userId: { in: ids } } });
      await tx.regionMembership.deleteMany({ where: { userId: { in: ids } } });
      await tx.vendorBranch.deleteMany({ where: { regionId: { in: regionIds } } });
      await tx.vendor.deleteMany({ where: { name: { startsWith: prefix } } });
      await tx.mutationReceipt.deleteMany({ where: { actorId: { in: ids } } });
      await tx.auditLog.deleteMany({ where: { actorId: { in: ids } } });
      await tx.user.deleteMany({ where: { id: { in: ids } } });
      await tx.region.deleteMany({ where: { id: { in: regionIds } } });
    });
    await db.$disconnect();
  }, { timeout: 30_000 });

  it('separates public liveness and migrated DB readiness; every protected route rejects anonymous access', async () => {
    assert.equal((await request('/health')).status, 200);
    assert.equal((await request('/ready')).status, 200);
    for (const route of ['/auth/me', '/regions', '/vendors', '/branches/missing', '/orders/missing', '/vendor-orders/missing']) assert.equal((await request(route)).status, 401);
    assert.equal((await request('/vendors', { method: 'POST', body: {} })).status, 401);
  });
  it('returns readiness 503 without leaking DB errors and keeps liveness available', async () => {
    const prisma = app.get(PrismaService);
    const original = prisma.$queryRaw;
    prisma.$queryRaw = async () => { throw new Error('sensitive connection details'); };
    try {
      const response = await request('/ready');
      assert.equal(response.status, 503);
      assert.ok(!JSON.stringify(response.body).includes('sensitive'));
      assert.equal((await request('/health')).status, 200);
    } finally { prisma.$queryRaw = original; }
  });
  it('uses salted password hashes and persists only bearer token hashes; logout revokes access', async () => {
    assert.notEqual(await hashPassword(secret), users.customer.passwordHash);
    assert.equal(await verifyPassword(secret, users.customer.passwordHash), true);
    assert.equal(await verifyPassword('incorrect password value', users.customer.passwordHash), false);
    const response = await request('/auth/login', { method: 'POST', body: { phone: users.customer.phone, password: secret } });
    assert.equal(response.status, 200);
    const token = response.body.accessToken;
    const stored = await db.authSession.findUnique({ where: { tokenHash: hashToken(token) } });
    assert.ok(stored);
    assert.ok(!JSON.stringify(stored).includes(token));
    const me = await request('/auth/me', { token });
    assert.equal(me.body.id, users.customer.id);
    assert.equal(me.body.passwordHash, undefined);
    assert.equal((await request('/auth/logout', { method: 'POST', token })).status, 204);
    assert.equal((await request('/auth/me', { token })).status, 401);
    assert.equal((await request('/auth/me', { token: 'forged' })).status, 401);
  });
  it('provisions a real operator account without logging secrets or granting public registration', async () => {
    const number = '+1998' + String(BigInt('0x' + randomBytes(5).toString('hex'))).padStart(13, '0').slice(-10);
    const result = await promisify(execFile)(process.execPath, ['scripts/provision.mjs', number, `${prefix}-operator`, 'CUSTOMER'], {
      env: { ...process.env, TAYARAK_BOOTSTRAP_PASSWORD: secret }, windowsHide: true,
    });
    const provisioned = await db.user.findFirstOrThrow({ where: { phone: number } });
    users.operator = provisioned;
    assert.ok(!result.stdout.includes(secret));
    assert.ok(!result.stderr.includes(secret));
    assert.equal(provisioned.role, 'CUSTOMER');
    assert.equal(await verifyPassword(secret, provisioned.passwordHash), true);
    assert.equal(await db.auditLog.count({ where: { actorId: provisioned.id, action: 'OPERATOR_USER_PROVISIONED' } }), 1);
    assert.equal((await request('/auth/login', { method: 'POST', body: { phone: number, password: secret } })).status, 200);
    assert.equal((await request('/auth/register', { method: 'POST', body: { phone: number, role: 'SUPER_ADMIN' } })).status, 404);
  });
  it('rejects wrong/unknown credentials uniformly, role injection and inactive users', async () => {
    const wrong = await request('/auth/login', { method: 'POST', body: { phone: users.customer.phone, password: 'wrong long password' } });
    const unknown = await request('/auth/login', { method: 'POST', body: { phone: '+199999999999999', password: secret } });
    assert.equal(wrong.status, 401);
    assert.deepEqual(wrong.body, unknown.body);
    assert.equal((await request('/auth/login', { method: 'POST', body: { phone: users.customer.phone, password: secret, role: 'SUPER_ADMIN' } })).status, 400);
    await db.user.update({ where: { id: users.otherCustomer.id }, data: { isActive: false } });
    assert.equal((await request('/auth/me', { actor: 'otherCustomer' })).status, 401);
    assert.equal((await request('/auth/login', { method: 'POST', body: { phone: users.otherCustomer.phone, password: secret } })).status, 401);
    await db.user.update({ where: { id: users.otherCustomer.id }, data: { isActive: true } });
    await db.authSession.update({ where: { tokenHash: hashToken(tokens.rider) }, data: { expiresAt: new Date(0) } });
    assert.equal((await request('/auth/me', { actor: 'rider' })).status, 401);
    await db.authSession.update({ where: { tokenHash: hashToken(tokens.rider) }, data: { expiresAt: new Date(Date.now() + 3600_000) } });
  });
  for (const count of [1, 4, 30]) it(`persists one master order with ${count} distinct vendor suborders and item snapshots`, async () => {
    const created = await db.order.create({ data: orderData(count), include: { vendorOrders: { include: { items: true } } } });
    assert.equal(created.vendorOrders.length, count);
    assert.equal(new Set(created.vendorOrders.map(v => v.branchId)).size, count);
    for (const child of created.vendorOrders) { assert.equal(child.orderId, created.id); assert.equal(child.items[0].totalPiasters, 1250); }
    assert.equal(created.paymentMethod, 'CASH_ON_DELIVERY');
    assert.equal(created.paymentVerification, 'PENDING');
    if (count === 4) order = created;
  });
  it('rejects duplicate master keys and duplicate branches atomically; foreign keys prevent orphans', async () => {
    const countBefore = await db.order.count({ where: { regionId: regionA.id } });
    const duplicate = orderData(1, order.idempotencyKey);
    await assert.rejects(db.order.create({ data: duplicate }), e => e.code === 'P2002');
    const data = orderData(1);
    data.vendorOrders.create.push(data.vendorOrders.create[0]);
    await assert.rejects(db.order.create({ data }), e => e.code === 'P2002');
    await assert.rejects(db.vendorOrder.create({ data: { orderId: 'nonexistent', branchId: branches[0].id, itemTotalPiasters: 1 } }), e => e.code === 'P2003');
    assert.equal(await db.order.count({ where: { regionId: regionA.id } }), countBefore);
  });
  it('enforces customer ownership and region admin scope on master orders', async () => {
    const details = (await request(`/orders/${order.id}`, { actor: 'customer' })).body;
    assert.equal(details.vendorOrders.length, 4);
    // A line carries its id, so a replacement («بديل …») can name the line it replaced.
    assert.ok(details.vendorOrders.flatMap(v => v.items).every(item => typeof item.id === 'string'));
    assert.equal((await request(`/orders/${order.id}`, { actor: 'otherCustomer' })).status, 404);
    assert.equal((await request(`/orders/${order.id}`, { actor: 'admin' })).status, 200);
    assert.equal((await request(`/orders/${order.id}`, { actor: 'foreignAdmin' })).status, 404);
    assert.equal((await request(`/orders/${order.id}`, { actor: 'super' })).status, 200);
    for (const actor of ['merchant', 'otherMerchant', 'rider', 'support', 'finance']) assert.equal((await request(`/orders/${order.id}`, { actor })).status, 403);
    assert.equal((await request('/orders', { method: 'POST', actor: 'customer', body: {} })).status, 503);
  });
  it('reveals only the merchant assigned branch/suborder and excludes master/customer/other-vendor data', async () => {
    assert.equal((await request(`/branches/${branches[0].id}`, { actor: 'merchant' })).status, 200);
    assert.equal((await request(`/branches/${branches[1].id}`, { actor: 'merchant' })).status, 404);
    const own = order.vendorOrders.find(v => v.branchId === branches[0].id);
    const other = order.vendorOrders.find(v => v.branchId === branches[1].id);
    const result = await request(`/vendor-orders/${own.id}`, { actor: 'merchant' });
    assert.equal(result.status, 200);
    assert.equal(result.body.order, undefined);
    assert.equal(result.body.orderId, undefined);
    assert.equal(result.body.customerId, undefined);
    assert.equal((await request(`/vendor-orders/${other.id}`, { actor: 'merchant' })).status, 404);
    assert.equal((await request(`/vendor-orders/${own.id}`, { actor: 'customer' })).status, 403);
    const vendors = await request('/vendors', { actor: 'merchant' });
    assert.equal(vendors.body.length, 1);
    assert.deepEqual(vendors.body[0].branches.map(b => b.id), [branches[0].id]);
    const adminVendors = await request('/vendors', { actor: 'admin' });
    assert.ok(adminVendors.body.every(v => v.branches.every(b => b.regionId === regionA.id)));
  });
  it('creates regions only as super admin with a transactional audit and idempotency', async () => {
    const body = { name: `${prefix}-new`, slug: `${prefix}-new`, reason: 'Synthetic integration test' };
    assert.equal((await request('/regions', { method: 'POST', actor: 'admin', body, key: randomUUID() })).status, 403);
    const key = randomUUID();
    const first = await request('/regions', { method: 'POST', actor: 'super', body, key });
    assert.equal(first.status, 201);
    assert.deepEqual(await request('/regions', { method: 'POST', actor: 'super', body, key }), first);
    assert.equal(await db.auditLog.count({ where: { entityId: first.body.id, action: 'REGION_CREATED' } }), 1);
    const failedKey = randomUUID();
    assert.equal((await request('/regions', { method: 'POST', actor: 'super', body, key: failedKey })).status, 409);
    assert.equal(await db.mutationReceipt.count({ where: { actorId: users.super.id, key: failedKey } }), 0);
    assert.equal(await db.auditLog.count({ where: { entityId: first.body.id, action: 'REGION_CREATED' } }), 1);
  });
  it('validates vendor writes, enforces role/region grants and handles concurrent retries exactly once', async () => {
    const body = { name: `${prefix}-http-vendor`, category: 'GROCERY', branch: { regionId: regionA.id, label: 'Synthetic branch', addressText: 'Synthetic address', latitude: 30, longitude: 31 }, reason: 'Synthetic integration test' };
    const key = randomUUID();
    assert.equal((await request('/vendors', { method: 'POST', actor: 'customer', body, key })).status, 403);
    assert.equal((await request('/vendors', { method: 'POST', actor: 'merchant', body, key })).status, 403);
    assert.equal((await request('/vendors', { method: 'POST', actor: 'foreignAdmin', body, key })).status, 404);
    assert.equal((await request('/vendors', { method: 'POST', actor: 'admin', body })).status, 400);
    assert.equal((await request('/vendors', { method: 'POST', actor: 'admin', body: { ...body, role: 'SUPER_ADMIN' }, key })).status, 400);
    assert.equal((await request('/vendors', { method: 'POST', actor: 'admin', body: { ...body, branch: { ...body.branch, latitude: 91 } }, key })).status, 400);
    const results = await Promise.all([1, 2].map(() => request('/vendors', { method: 'POST', actor: 'admin', body, key })));
    assert.equal(results[0].status, 201);
    assert.deepEqual(results[0], results[1]);
    const vendor = results[0].body;
    assert.equal(await db.vendor.count({ where: { name: body.name } }), 1);
    assert.equal(await db.auditLog.count({ where: { entityId: vendor.id, action: 'VENDOR_CREATED' } }), 1);
    assert.equal((await request('/vendors', { method: 'POST', actor: 'admin', body: { ...body, name: `${prefix}-changed` }, key })).status, 409);
    const patch = { isActive: false, reason: 'Synthetic suspension test' };
    assert.equal((await request(`/branches/${vendor.branches[0].id}`, { method: 'PATCH', actor: 'foreignAdmin', body: patch, key: randomUUID() })).status, 404);
    const updated = await request(`/branches/${vendor.branches[0].id}`, { method: 'PATCH', actor: 'admin', body: patch, key: randomUUID() });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.isActive, false);
    const branchBody = { branch: body.branch, reason: body.reason };
    assert.equal((await request(`/vendors/${vendor.id}/branches`, { method: 'POST', actor: 'admin', body: branchBody, key: randomUUID() })).status, 201);
    assert.equal((await request(`/vendors/${vendor.id}/branches`, { method: 'POST', actor: 'admin', body: { ...branchBody, branch: { ...body.branch, regionId: regionB.id } }, key: randomUUID() })).status, 404);
    // Even an old successful idempotency receipt must not bypass a revoked grant.
    await db.regionMembership.delete({ where: { userId_regionId: { userId: users.admin.id, regionId: regionA.id } } });
    assert.equal((await request('/vendors', { method: 'POST', actor: 'admin', body, key })).status, 404);
    await db.regionMembership.create({ data: { userId: users.admin.id, regionId: regionA.id } });
  });
  it('applies role changes and branch grant revocation to existing sessions immediately', async () => {
    await db.branchMembership.delete({ where: { userId_branchId: { userId: users.merchant.id, branchId: branches[0].id } } });
    assert.equal((await request(`/branches/${branches[0].id}`, { actor: 'merchant' })).status, 404);
    await db.user.update({ where: { id: users.admin.id }, data: { role: 'CUSTOMER' } });
    assert.equal((await request('/vendors', { actor: 'admin' })).status, 403);
    await db.user.update({ where: { id: users.admin.id }, data: { role: 'ADMIN' } });
  });
  it('bounds login attempts (including malformed inputs)', async () => {
    const identity = app.get(IdentityService);
    for (let i = 0; i < 10; i++) await assert.rejects(identity.login({}, 'synthetic-rate-test'), e => e.getStatus() === 400);
    await assert.rejects(identity.login({}, 'synthetic-rate-test'), e => e.getStatus() === 429);
  });
});
