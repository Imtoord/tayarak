import 'reflect-metadata';
import '../dist/env.js';
import assert from 'node:assert/strict';
import { after, before, it } from 'node:test';
import { randomBytes, randomUUID } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { PrismaClient } from '@prisma/client';
import { AppModule } from '../dist/app.module.js';
import { hashToken } from '../dist/identity/password.js';

if (!process.env.TEST_DATABASE_URL || !new URL(process.env.TEST_DATABASE_URL).pathname.endsWith('_test')) throw new Error('Isolated test DB required');
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL; process.env.NODE_ENV = 'test';
const db = new PrismaClient(), prefix = `overview-${randomUUID()}`, tokens = new Map(); let app, base, region, other, admin, foreign, merchant, branch, customer;
async function user(role, extra = {}) {
  const row = await db.user.create({ data: { phone: '+1996' + String(BigInt('0x' + randomBytes(5).toString('hex'))).padStart(13, '0').slice(-10), displayName: prefix, role, passwordHash: 'synthetic-unused', ...extra } }), token = randomBytes(32).toString('base64url');
  tokens.set(row.id, token); await db.authSession.create({ data: { userId: row.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 3600000) } }); return row;
}
async function api(actor, path, method = 'GET', body) {
  const response = await fetch(`${base}/api${path}`, { method, headers: { ...(actor ? { Authorization: `Bearer ${tokens.get(actor.id)}` } : {}), 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() }, body: body && JSON.stringify(body) });
  return { status: response.status, body: await response.json() };
}
const order = (regionId, status, createdAt) => db.order.create({ data: { customerId: customer.id, regionId, status, isSandbox: true, destinationText: 'Synthetic', destinationLat: 30, destinationLng: 31, idempotencyKey: randomUUID(), createdAt } });
const counts = async (id = region.id) => { const result = await api(admin, `/admin/regions/${id}/overview`); assert.equal(result.status, 200, JSON.stringify(result)); return result.body; };

before(async () => {
  region = await db.region.create({ data: { name: prefix, slug: prefix } }); other = await db.region.create({ data: { name: prefix, slug: `${prefix}-other` } });
  admin = await user('ADMIN', { regions: { create: { regionId: region.id } } }); foreign = await user('ADMIN', { regions: { create: { regionId: other.id } } }); customer = await user('CUSTOMER');
  const vendor = await db.vendor.create({ data: { name: prefix, category: 'GROCERY', branches: { create: [{ regionId: region.id, label: `${prefix} here`, addressText: 'x', latitude: 30, longitude: 31 }, { regionId: other.id, label: `${prefix} there`, addressText: 'x', latitude: 30, longitude: 31, isActive: false }] } }, include: { branches: true } });
  branch = vendor.branches.find(row => row.regionId === region.id); merchant = await user('MERCHANT', { branches: { create: { branchId: branch.id } } });
  app = await NestFactory.create(AppModule, { logger: false }); await app.listen(0, '127.0.0.1'); base = await app.getUrl();
}, { timeout: 120000 });
after(async () => {
  if (app) await app.close();
  const regionId = { in: [region.id, other.id] }, actorId = { in: (await db.user.findMany({ where: { displayName: prefix }, select: { id: true } })).map(row => row.id) };
  await db.vendorOrder.deleteMany({ where: { order: { regionId } } }); await db.order.deleteMany({ where: { regionId } }); await db.product.deleteMany({ where: { branch: { regionId } } }); await db.pricingRule.deleteMany({ where: { regionId } });
  await db.auditLog.deleteMany({ where: { actorId } }); await db.mutationReceipt.deleteMany({ where: { actorId } }); await db.user.deleteMany({ where: { id: actorId } });
  await db.vendorBranch.deleteMany({ where: { regionId } }); await db.vendor.deleteMany({ where: { name: prefix } }); await db.region.deleteMany({ where: { id: regionId } }); await db.$disconnect();
});

it('keeps the overview and the change log to the staff of that region', async () => {
  for (const path of ['overview', 'activity']) {
    const url = `/admin/regions/${region.id}/${path}`;
    assert.equal((await api(null, url)).status, 401); for (const actor of [merchant, customer]) assert.equal((await api(actor, url)).status, 403);
    assert.equal((await api(foreign, url)).status, 404); assert.equal((await api(admin, url)).status, 200);
  }
});
it('counts only this region and only today in Cairo', async () => {
  const start = await counts(); assert.equal(start.branchesClosed, 0); assert.equal(start.activeOrders, 0);
  const today = new Date(), old = new Date(Date.now() - 3 * 86400000);
  const waiting = await order(region.id, 'PENDING_CONFIRMATION', today); await db.$transaction([db.vendorOrder.create({ data: { orderId: waiting.id, branchId: branch.id, itemTotalPiasters: 1 } }), db.order.update({ where: { id: waiting.id }, data: { productsTotalPiasters: 1 } })]);
  await order(region.id, 'DELIVERED', old); await order(region.id, 'DISPUTED', old); await order(region.id, 'DRAFT', today); await order(other.id, 'CONFIRMED', today);
  await db.product.create({ data: { branchId: branch.id, name: 'Waiting', pricePiasters: 1 } });
  const now = await counts();
  // A disputed order was delivered: it is a case for support, not an order on the road.
  assert.deepEqual([now.newToday, now.activeOrders, now.waitingMerchant, now.productsToReview, now.deliveredToday, now.ridersActive], [1, 1, 1, 1, 0, 0]);
});
it('does not count a real order as active again when its customer disputes the delivery', async () => {
  const before = (await counts()).activeOrders;
  const o = await db.order.create({ data: { customerId: customer.id, regionId: region.id, status: 'OUT_FOR_DELIVERY', isSandbox: false, destinationText: 'Synthetic', destinationLat: 30, destinationLng: 31, idempotencyKey: randomUUID() } });
  assert.equal((await counts()).activeOrders, before + 1);
  for (const status of ['DELIVERED', 'DISPUTED']) { await db.order.update({ where: { id: o.id }, data: { status } }); assert.equal((await counts()).activeOrders, before, status); }
});
it('counts real shop orders and parcels delivered today, not only sandbox ones (B4; order-anything is read from its own deliveredAt)', async () => {
  const before = (await counts()).deliveredToday, yesterday = new Date(Date.now() - 2 * 86400000);
  const live = async (action, at) => { const o = await db.order.create({ data: { customerId: customer.id, regionId: region.id, status: 'DELIVERED', isSandbox: false, destinationText: 'Synthetic', destinationLat: 30, destinationLng: 31, idempotencyKey: randomUUID() } });
    await db.auditLog.create({ data: { actorId: admin.id, action, entityKind: 'Order', entityId: o.id, detailJson: {}, createdAt: at } }); return o; };
  await live('LIVE_ORDER_DELIVERED', new Date()); await live('PARCEL_DELIVERED', new Date()); await live('LIVE_ORDER_DELIVERED', yesterday);
  assert.equal((await counts()).deliveredToday, before + 2);
});
it('lists management changes with who and why, in pages, without other regions or private events', async () => {
  const secret = 'Synthetic private words';
  for (let n = 0; n < 23; n++) assert.equal((await api(admin, `/branches/${branch.id}`, 'PATCH', { readyInSeconds: n, reason: `Change ${n}` })).status, 200);
  assert.equal((await api(admin, `/admin/regions/${region.id}/vehicles/CAR/tariffs`, 'POST', { basePiasters: 1, perStartedKmPiasters: 1, extraPickupPiasters: 1, minPiasters: 1, commissionBps: 1, reason: 'First price' })).status, 201);
  const elsewhere = await db.vendorBranch.findFirst({ where: { regionId: other.id } }); assert.equal((await api(foreign, `/branches/${elsewhere.id}`, 'PATCH', { readyInSeconds: 1, reason: secret })).status, 200);
  await db.auditLog.create({ data: { actorId: customer.id, action: 'ORDER_CANCELLATION_REQUESTED', entityKind: 'VendorBranch', entityId: branch.id, detailJson: { reason: secret } } });
  const first = (await api(admin, `/admin/regions/${region.id}/activity`)).body; assert.equal(first.items.length, 20); assert.ok(first.nextBefore);
  assert.deepEqual([first.items[0].action, first.items[0].subject, first.items[0].reason, first.items[0].actorRole], ['TARIFF_VERSION_CREATED', 'CAR', 'First price', 'ADMIN']);
  const second = (await api(admin, `/admin/regions/${region.id}/activity?before=${first.nextBefore}`)).body; assert.equal(second.items.length, 4); assert.equal(second.nextBefore, null);
  assert.equal(new Set([...first.items, ...second.items].map(row => row.id)).size, 24); const all = JSON.stringify([first, second]); assert.ok(!all.includes(secret)); assert.ok(!all.includes(admin.phone));
  for (const before of ['x', '1_2', `${Date.now()}_';--`]) assert.equal((await api(admin, `/admin/regions/${region.id}/activity?before=${encodeURIComponent(before)}`)).status, 400);
  assert.equal((await api(admin, `/admin/regions/${region.id}/activity?limit=999`)).status, 400);
});
