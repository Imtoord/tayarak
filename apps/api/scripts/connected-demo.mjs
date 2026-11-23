import 'reflect-metadata';
import '../dist/env.js';
import { NestFactory } from '@nestjs/core';
import { PrismaClient } from '@prisma/client';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AppModule } from '../dist/app.module.js';
import { RoadRouting } from '../dist/logistics/routing.js';
import { DirectionsRouting } from '../dist/logistics/directions.js';
import { hashPassword, hashToken } from '../dist/identity/password.js';
import { clientOrigins } from '../dist/client-origins.js';

// Explicit operator invocation only. Never seed/relax normal application startup.
const target = new URL(process.env.TEST_DATABASE_URL ?? 'file:///');
if (process.env.ALLOW_SYNTHETIC_DEMO !== 'true' || !['localhost', '127.0.0.1'].includes(target.hostname) || !target.pathname.endsWith('_test') || target.pathname === new URL(process.env.DATABASE_URL ?? 'file:///').pathname) throw new Error('Explicit synthetic demo and a separate LOCAL _test database are required');
process.env.DATABASE_URL = target.href;
process.env.NODE_ENV = 'test';
process.env.PHASE2_TEST_CHECKOUT = 'true';
process.env.CHAT_SANDBOX_ENABLED = 'true';
// This public-schema fixture has reversible cleanup; immutable finance requires
// the separate owned-schema lab, so never enable finance here via inherited env.
process.env.FINANCE_SANDBOX_ENABLED = 'false';
process.env.FINANCE_SANDBOX_WRITES_ENABLED = 'false';
process.env.CUSTOMER_SANDBOX_CHECKOUT_ENABLED = 'false';
process.env.ROUTE_GEOMETRY_ENABLED = 'true';
process.env.ROUTES_PROVIDER = 'disabled';
// Explicit owned demo +injected synthetic roads only; preview is not checkout.
process.env.CUSTOMER_SANDBOX_JOURNEY_ENABLED = 'true';
process.env.GRAPHHOPPER_API_KEY = '';
process.env.DISPATCH_WORKER_ENABLED = 'false';
process.env.LOGISTICS_DISPATCH_ENABLED = 'false';
const port = Number(process.env.DEMO_API_PORT ?? 3001);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid demo port');
const db = new PrismaClient(), runId = randomUUID(), users = [], vendors = [], tokens = new Map();
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const credentialFile = resolve(root, '.local/connected-demo.json');
let app, region, riderProfile, timer, stopping = false;
const credentials = {};

async function cleanup() {
  if (stopping) return; stopping = true; if (timer) clearInterval(timer);
  if (app) await app.close();
  if (region) await db.$transaction(async tx => {
    const ownRegion = region.id; // concrete, non-null fixture ID only
    await tx.dispatchEvent.deleteMany({ where: { job: { regionId: ownRegion } } });
    await tx.dispatchOffer.deleteMany({ where: { job: { regionId: ownRegion } } });
    await tx.dispatchJob.deleteMany({ where: { regionId: ownRegion } });
    await tx.dispatchAssignment.deleteMany({ where: { order: { regionId: ownRegion } } });
    await tx.dispatchRoute.deleteMany({ where: { riderId: { in: riderProfile ? [riderProfile] : [] } } });
    await tx.cancellationRequest.deleteMany({ where: { order: { regionId: ownRegion } } });
    await tx.orderItem.deleteMany({ where: { vendorOrder: { order: { regionId: ownRegion } } } });
    await tx.vendorOrder.deleteMany({ where: { order: { regionId: ownRegion } } });
    await tx.order.deleteMany({ where: { regionId: ownRegion } });
    await tx.deliveryQuote.deleteMany({ where: { regionId: ownRegion } });
    await tx.cart.deleteMany({ where: { customerId: { in: users } } });
    await tx.product.deleteMany({ where: { branch: { regionId: ownRegion } } });
    await tx.branchMembership.deleteMany({ where: { userId: { in: users } } });
    await tx.regionMembership.deleteMany({ where: { userId: { in: users } } });
    await tx.vendorBranch.deleteMany({ where: { regionId: ownRegion } });
    await tx.vendor.deleteMany({ where: { id: { in: vendors } } });
    await tx.rider.deleteMany({ where: { userId: { in: users } } });
    await tx.pricingRule.deleteMany({ where: { regionId: ownRegion } });
    await tx.vehiclePolicy.deleteMany({ where: { regionId: ownRegion } });
    await tx.authSession.deleteMany({ where: { userId: { in: users } } });
    await tx.auditLog.deleteMany({ where: { actorId: { in: users } } });
    await tx.mutationReceipt.deleteMany({ where: { actorId: { in: users } } });
    await tx.user.deleteMany({ where: { id: { in: users } } });
    await tx.region.delete({ where: { id: ownRegion } });
  }, { timeout: 30000 });
  await db.$disconnect();
  try { if (JSON.parse(await readFile(credentialFile, 'utf8')).runId === runId) await unlink(credentialFile); } catch { /* no unrelated file cleanup */ }
}
async function actor(label, role) {
  const password = randomBytes(24).toString('hex');
  // Deliberately non-routable, overlength NANP-shaped synthetic test identity.
  const phone = '+1999' + String(BigInt('0x' + randomBytes(5).toString('hex'))).padStart(10, '0').slice(-10);
  const user = await db.user.create({ data: { phone, passwordHash: await hashPassword(password), displayName: `${label} • تجريبي`, role } });
  users.push(user.id); credentials[role.toLowerCase()] = { phone, password };
  const token = randomBytes(32).toString('base64url'); tokens.set(user.id, token);
  await db.authSession.create({ data: { userId: user.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 3600000) } });
  return user;
}
async function api(actor, path, method = 'GET', body) {
  const response = await fetch(`http://127.0.0.1:${port}/api${path}`, { method, headers: { Authorization: `Bearer ${tokens.get(actor.id)}`, 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  if (!response.ok) throw new Error(`Synthetic demo operation rejected (${response.status})`);
  return response.status === 204 ? null : response.json();
}

try {
  let previousRun = false;
  try { await readFile(credentialFile); previousRun = true; } catch { /* no previous marker */ }
  if (previousRun) throw new Error('Previous synthetic run requires stop/recovery before a new run');
  app = await NestFactory.create(AppModule, { logger: false });
  app.get(RoadRouting).provider = { matrix: async (points, vehicle) => {
    const seconds = points.map(a => points.map(b => a.lat === b.lat && a.lng === b.lng ? 0 : 60));
    return { seconds, meters: seconds.map(row => row.map(n => n * 5)), provider: 'SYNTHETIC_DEMO_NOT_ROADS', profile: `demo-${vehicle}`, isMock: true, obtainedAt: Date.now() };
  } };
  app.get(DirectionsRouting).provider = { directions: async (points, vehicle) => ({ coordinates: points.map(p => [p.lng, p.lat]), snappedWaypoints: points.map(p => [p.lng, p.lat]), meters: Math.max(1, points.length - 1) * 300, seconds: Math.max(1, points.length - 1) * 60, provider: 'SYNTHETIC_DEMO_NOT_ROADS', profile: `demo-${vehicle}`, isMock: true, obtainedAt: Date.now() }) };
  app.enableCors({ origin: clientOrigins('http://127.0.0.1:3000,http://localhost:3000,http://127.0.0.1:3100,http://localhost:3100,http://127.0.0.1:3101,http://localhost:3101'), credentials: false, allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key'] });
  app.getHttpAdapter().getInstance().get('/__synthetic-demo/status', (request, response) => {
    if (request.headers['x-demo-control'] !== runId) { response.status(403).end(); return; }
    response.setHeader('Cache-Control', 'no-store');
    response.json({ runId, mode: 'SYNTHETIC_TEST_DATABASE_ONLY' });
  });
  app.getHttpAdapter().getInstance().post('/__synthetic-demo/stop', (request, response) => {
    if (request.headers['x-demo-control'] !== runId) { response.status(403).end(); return; }
    response.status(202).end();
    setTimeout(() => { void cleanup().then(() => process.exit(0)).catch(() => { console.error('Synthetic cleanup needs operator review; no database reset attempted.'); process.exit(1); }); }, 50);
  });
  await app.listen(port, '127.0.0.1');
  region = await db.region.create({ data: { name: 'منطقة تجريبية • ليست نطاق خدمة', slug: `synthetic-${runId}` } });
  const admin = await actor('إدارة', 'ADMIN'), customer = await actor('عميل', 'CUSTOMER'), rider = await actor('مندوب', 'RIDER'), merchant = await actor('محل', 'MERCHANT');
  await db.regionMembership.create({ data: { userId: admin.id, regionId: region.id } });
  const products = [], branches = [];
  for (const [index, label] of ['مخبز تجريبي', 'سوبر ماركت تجريبي', 'مطعم تجريبي'].entries()) {
    const vendor = await db.vendor.create({ data: { name: label, category: index === 2 ? 'RESTAURANT' : index === 0 ? 'BAKERY' : 'GROCERY' } }); vendors.push(vendor.id);
    const branch = await db.vendorBranch.create({ data: { vendorId: vendor.id, regionId: region.id, label, addressText: 'عنوان مصطنع للتجربة فقط', latitude: 27.002 + index * .002, longitude: 31.002 + index * .002, readyInSeconds: 0 } }); branches.push(branch);
    products.push(await db.product.create({ data: { branchId: branch.id, name: `${['عيش تجريبي', 'منتج تجريبي', 'وجبة تجريبية'][index]} • مش للبيع`, pricePiasters: 101 + index * 100, stockQuantity: 1000, isApproved: true, weightGrams: 100, volumeCm3: 100, cargoClass: 'GENERAL' } }));
  }
  await db.branchMembership.create({ data: { userId: merchant.id, branchId: branches[0].id } });
  const policy = { expectedVersion: 0, maxOrders: 3, maxWeightGrams: 10000, maxVolumeCm3: 10000, cargoClasses: ['GENERAL'], incompatibleCargoPairs: [], maxCashPiasters: 100000, maxDetourSeconds: 3600, maxDetourBps: 10000, maxReadyWaitSeconds: 300, maxDeliverySeconds: 7200, offerTtlSeconds: 300, groupSize: 2, quoteTtlSeconds: 300, locationMaxAgeSeconds: 300, routeMaxAgeSeconds: 300, reason: 'Synthetic demo policy, not approved live settings' };
  await api(admin, `/admin/regions/${region.id}/vehicles/MOTORCYCLE/policy`, 'PUT', policy);
  await api(admin, `/admin/regions/${region.id}/vehicles/MOTORCYCLE/tariffs`, 'POST', { basePiasters: 1000, perStartedKmPiasters: 100, extraPickupPiasters: 100, minPiasters: 1000, commissionBps: 2000, reason: 'Synthetic example prices only' });
  riderProfile = (await api(admin, '/admin/riders', 'PUT', { userId: rider.id, regionId: region.id, vehicleType: 'MOTORCYCLE', status: 'ACTIVE', capacityWeightGrams: 10000, capacityVolumeCm3: 10000, cargoClasses: ['GENERAL'], maxOrdersOverride: null, cashLimitPiasters: 100000, expectedVersion: 0, reason: 'Synthetic rider only' })).id;
  await api(rider, '/rider/availability', 'POST', { online: true, locationConsent: true });
  await api(rider, '/rider/location', 'POST', { latitude: 27, longitude: 31 });
  async function order(buyer, selected, destination) {
    let cart = await api(buyer, '/cart', 'POST', { regionId: region.id });
    for (const product of selected) cart = await api(buyer, `/cart/items/${product.id}`, 'PUT', { qty: 1, expectedVersion: cart.version });
    const quote = await api(buyer, '/quotes', 'POST', { cartVersion: cart.version, vehicleType: 'MOTORCYCLE', destinationText: 'تسليم مصطنع للتجربة فقط', destinationLat: destination, destinationLng: 31.008, locationConsent: true });
    return api(buyer, '/orders', 'POST', { cartVersion: cart.version, quoteId: quote.id, destinationText: 'تسليم مصطنع للتجربة فقط', destinationLat: destination, destinationLng: 31.008 });
  }
  const first = await order(customer, products.slice(0, 2), 27.008);
  const job = await api(admin, `/admin/dispatch/orders/${first.id}/match`, 'POST', { reason: 'Synthetic demo assignment' });
  await api(rider, `/dispatch/offers/${job.offers.find(o => o.state === 'OFFERED').id}/accept`, 'POST', {});
  const firstCustomerLogin = credentials.customer;
  const otherCustomer = await actor('عميل آخر', 'CUSTOMER');
  // Keep the first customer's visible login; sibling customer is never disclosed.
  credentials.customer = firstCustomerLogin;
  const second = await order(otherCustomer, products.slice(2), 27.01);
  await api(admin, `/admin/dispatch/orders/${second.id}/match`, 'POST', { reason: 'Synthetic additional-order offer' });
  await mkdir(resolve(root, '.local'), { recursive: true });
  await writeFile(credentialFile, JSON.stringify({ runId, regionId: region.id, userIds: users, vendorIds: vendors, riderId: riderProfile, apiOrigin: `http://127.0.0.1:${port}`, mode: 'SYNTHETIC_TEST_DATABASE_ONLY', credentials }, null, 2), { mode: 0o600 });
  console.log(`SYNTHETIC DEMO ready on loopback port ${port}; random fixture logins are in .local/connected-demo.json. No real GPS, roads, customers or money. Ctrl+C cleans only this run's records.`);
  let updating = false;
  timer = setInterval(async () => { if (updating || stopping) return; updating = true; try { const current = await db.rider.findUnique({ where: { id: riderProfile }, select: { online: true, locationConsentAt: true } }); if (current?.online && current.locationConsentAt) await api(rider, '/rider/location', 'POST', { latitude: 27, longitude: 31 }); } catch { /* fixture stays stale; never invent live data */ } finally { updating = false; } }, 15000);
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void cleanup().then(() => process.exit(0)).catch(() => { console.error('Synthetic cleanup needs operator review; no broad database reset attempted.'); process.exit(1); }); });
} catch {
  console.error('Synthetic demo setup failed; no external provider was called.');
  await cleanup(); process.exitCode = 1;
}
