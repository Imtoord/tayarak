import 'reflect-metadata';
import '../dist/env.js';
import assert from 'node:assert/strict';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { PrismaClient } from '@prisma/client';
import { AppModule } from '../dist/app.module.js';
import { RoadRouting } from '../dist/logistics/routing.js';
import { hashToken } from '../dist/identity/password.js';
import { openOwnedFinanceSchema } from '../scripts/owned-finance-schema.mjs';

const on = ['PHASE2_TEST_CHECKOUT', 'CUSTOMER_SANDBOX_JOURNEY_ENABLED', 'CUSTOMER_SANDBOX_CHECKOUT_ENABLED', 'FINANCE_SANDBOX_ENABLED', 'FINANCE_SANDBOX_WRITES_ENABLED', 'SANDBOX_CUSTODY_HISTORY_ENABLED', 'SANDBOX_CUSTODY_DECLARATIONS_ENABLED', 'SANDBOX_PICKUP_ACKNOWLEDGEMENTS_ENABLED', 'SANDBOX_DELIVERY_STATEMENTS_ENABLED', 'SANDBOX_DELIVERY_STATEMENTS_WRITES_ENABLED', 'SANDBOX_DELIVERY_COMPLETION_ENABLED', 'SANDBOX_DELIVERY_COMPLETION_WRITES_ENABLED', 'SANDBOX_RECOVERY_ENABLED', 'SANDBOX_RECOVERY_WRITES_ENABLED', 'FINANCE_SANDBOX_MOCK_PROVIDER_ENABLED', 'CHAT_SANDBOX_ENABLED', 'SUPPORT_DESK_ENABLED'];
const off = ['FINANCE_SANDBOX_OUTGOING_ENABLED', 'DISPATCH_WORKER_ENABLED', 'LOGISTICS_DISPATCH_ENABLED', 'ROUTE_GEOMETRY_ENABLED'];

/** Runs [work] while the shop of this branch is a pharmacy: only a pharmacy's products and pictures wait for staff. */
export async function asPharmacy(L, branchId, work) {
  const { vendorId, vendor } = await L.db.vendorBranch.findUniqueOrThrow({ where: { id: branchId }, select: { vendorId: true, vendor: { select: { category: true } } } });
  await L.db.vendor.update({ where: { id: vendorId }, data: { category: 'PHARMACY' } });
  try { return await work(); } finally { await L.db.vendor.update({ where: { id: vendorId }, data: { category: vendor.category } }); }
}

/** One nonce-owned schema, one API and real authenticated actors. Every state
 * below is reached through the public API; nothing is seeded behind it. */
export async function openRecoveryLab({ vendors = 4, policy: overrides = {}, http = false } = {}) {
  const names = [...on, ...off, 'DATABASE_URL', 'NODE_ENV', 'ROUTES_PROVIDER', 'FINANCE_SANDBOX_MOCK_HMAC_KEY'], saved = Object.fromEntries(names.map(k => [k, process.env[k]]));
  const lab = await openOwnedFinanceSchema({ allow: true, developmentUrl: saved.DATABASE_URL, testUrl: process.env.TEST_DATABASE_URL, environment: 'test' });
  const hmac = randomBytes(32).toString('hex');
  Object.assign(process.env, { DATABASE_URL: lab.databaseUrl, NODE_ENV: 'test', ROUTES_PROVIDER: 'disabled', FINANCE_SANDBOX_MOCK_HMAC_KEY: hmac }, Object.fromEntries(on.map(k => [k, 'true'])), Object.fromEntries(off.map(k => [k, 'false'])));
  const db = new PrismaClient(), tokens = new Map();
  let app, base;
  const signIn = async row => {
    const token = randomBytes(32).toString('base64url'); tokens.set(row.id, token);
    await db.authSession.create({ data: { userId: row.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 3600000) } });
  };
  const revoke = row => db.authSession.deleteMany({ where: { userId: row.id } });
  const user = async (role, name = role) => {
    const row = await db.user.create({ data: { phone: '+1997' + randomBytes(5).readUIntBE(0, 5).toString().padStart(12, '0'), displayName: `Synthetic ${name}`, role, passwordHash: 'NO_LOGIN_SYNTHETIC' } });
    await signIn(row);
    return row;
  };
  const api = async (actor, path, method = 'GET', body, key = randomUUID()) => {
    const r = await fetch(`${base}/api${path}`, { method, headers: { ...(actor ? { Authorization: `Bearer ${tokens.get(actor.id)}` } : {}), 'Content-Type': 'application/json', 'Idempotency-Key': key }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: r.status, body: await r.json() };
  };
  const ok = async (...args) => { const r = await api(...args); assert.ok([200, 201].includes(r.status), `${args[2] ?? 'GET'} ${args[1]} -> ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  const region = await db.region.create({ data: { slug: 'recovery-' + randomUUID(), name: 'Synthetic recovery region' } });
  const admin = await user('ADMIN'), support = await user('SUPPORT'), finance = await user('FINANCE');
  for (const row of [admin, support, finance]) await db.regionMembership.create({ data: { userId: row.id, regionId: region.id } });
  const products = [], branches = [], merchants = [];
  for (let i = 0; i < vendors; i++) {
    const vendor = await db.vendor.create({ data: { name: `Synthetic vendor ${i}`, category: i % 2 ? 'RESTAURANT' : 'GROCERY' } });
    const branch = await db.vendorBranch.create({ data: { vendorId: vendor.id, regionId: region.id, label: `Synthetic branch ${i}`, addressText: `Synthetic address ${i}`, latitude: 27.001 + i * .0005, longitude: 31.001 + i * .0005, readyInSeconds: 0 } });
    const merchant = await user('MERCHANT', `merchant ${i}`);
    await db.branchMembership.create({ data: { userId: merchant.id, branchId: branch.id } });
    branches.push(branch); merchants.push(merchant);
    products.push(await db.product.create({ data: { branchId: branch.id, name: `Synthetic product ${i}`, pricePiasters: 1000 + i, stockQuantity: 100, isApproved: true, weightGrams: 1000, volumeCm3: 1000, cargoClass: 'GENERAL' } }));
  }
  app = await NestFactory.create(AppModule, { logger: false });
  app.get(RoadRouting).provider = { matrix: async (points, vehicle) => { const seconds = points.map(a => points.map(b => a.lat === b.lat && a.lng === b.lng ? 0 : 60)); return { seconds, meters: seconds.map(r => r.map(n => n * 5)), provider: 'SYNTHETIC_RECOVERY_NOT_ROADS', profile: `test-${vehicle}`, isMock: true, obtainedAt: Date.now() }; } };
  // `http: true` runs the production HTTP setup (request IDs, headers, trust proxy, the audit request context).
  if (http) { const { configureHttp } = await import('../dist/http.js'), { JsonLogger } = await import('../dist/logger.js'); configureHttp(app, { clientOrigins: ['http://localhost:3000'], trustProxy: 'loopback', environment: 'test' }, new JsonLogger('error', () => {})); }
  await app.listen(0, '127.0.0.1'); base = await app.getUrl();
  for (const kind of ['BICYCLE', 'MOTORCYCLE', 'TUKTUK', 'CAR']) {
    await ok(admin, `/admin/regions/${region.id}/vehicles/${kind}/policy`, 'PUT', { expectedVersion: 0, maxOrders: 3, maxWeightGrams: 100000, maxVolumeCm3: 100000, cargoClasses: ['GENERAL'], incompatibleCargoPairs: [], maxCashPiasters: 10000000, maxDetourSeconds: 7200, maxDetourBps: 10000, maxReadyWaitSeconds: 300, maxDeliverySeconds: 14400, offerTtlSeconds: 300, groupSize: 2, quoteTtlSeconds: 300, locationMaxAgeSeconds: 300, routeMaxAgeSeconds: 300, reason: 'Synthetic recovery policy', ...overrides });
    await ok(admin, `/admin/regions/${region.id}/vehicles/${kind}/tariffs`, 'POST', { basePiasters: 1000, perStartedKmPiasters: 100, extraPickupPiasters: 100, minPiasters: 1000, commissionBps: 2000, reason: 'Synthetic only' });
  }
  const rider = async (vehicleType = 'MOTORCYCLE') => {
    const row = await user('RIDER');
    const profile = await ok(admin, '/admin/riders', 'PUT', { userId: row.id, regionId: region.id, vehicleType, status: 'ACTIVE', capacityWeightGrams: 100000, capacityVolumeCm3: 100000, cargoClasses: ['GENERAL'], maxOrdersOverride: null, cashLimitPiasters: 10000000, expectedVersion: 0, reason: 'Synthetic rider' });
    await ok(row, '/rider/availability', 'POST', { online: true, locationConsent: true });
    await ok(row, '/rider/location', 'POST', { latitude: 27, longitude: 31 });
    return Object.assign(row, { profileId: profile.id });
  };
  const rails = { RIDER_COD: 'CASH_ON_DELIVERY', CUSTOMER_DIRECT: 'SANDBOX_MANUAL', PLATFORM_RIDER: 'SANDBOX_PSP' };
  /** Checkout over the first n branches with directly funded merchants. */
  const order = async (n = 2, { vehicle = 'MOTORCYCLE', qty = 1, from = 0, mode = 'CUSTOMER_DIRECT' } = {}) => {
    const customer = await user('CUSTOMER');
    let cart = await ok(customer, '/cart', 'POST', { regionId: region.id });
    for (const p of products.slice(from, from + n)) cart = await ok(customer, `/cart/items/${p.id}`, 'PUT', { qty, expectedVersion: cart.version });
    const quote = await ok(customer, '/customer/sandbox-journey/quotes', 'POST', { cartVersion: cart.version, vehicleType: vehicle, destinationText: 'Synthetic destination', destinationLat: 27.008, destinationLng: 31.008, locationConsent: true });
    const review = await ok(customer, `/customer/sandbox-journey/checkout-review?quoteId=${quote.id}`);
    const created = await ok(customer, '/customer/sandbox-journey/checkout', 'POST', { cartVersion: cart.version, quoteId: quote.id, reviewVersion: review.reviewVersion, termsVersion: review.termsVersion, consent: true, branches: review.branches.map(b => ({ branchId: b.branchId, mode, rail: rails[mode], expectedGoodsPiasters: b.goodsPiasters })) });
    return { id: created.id, customer, created, mode };
  };
  const merchantOf = branchId => merchants[branches.findIndex(b => b.id === branchId)];
  const advance = async (o, target = 'READY') => {
    for (const child of await db.vendorOrder.findMany({ where: { orderId: o.id } })) {
      let { status, version } = child;
      for (const next of ['ACCEPTED', 'PREPARING', 'READY']) { if (status === target) break; if (['PENDING', 'ACCEPTED', 'PREPARING', 'READY'].indexOf(status) >= ['PENDING', 'ACCEPTED', 'PREPARING', 'READY'].indexOf(next)) continue; ({ status, version } = await ok(merchantOf(child.branchId), `/vendor-orders/${child.id}/status`, 'PATCH', { status: next, expectedVersion: version, reason: 'Synthetic preparation' })); }
    }
  };
  const assign = async (o, r) => {
    const job = await ok(admin, `/admin/dispatch/orders/${o.id}/match`, 'POST', { reason: 'Synthetic matching' });
    let offer = job.offers.find(v => v.riderId === r.profileId && v.state === 'OFFERED');
    if (!offer) offer = { id: (await ok(admin, `/admin/dispatch/jobs/${job.id}/manual-assign`, 'POST', { riderId: r.profileId, reason: 'Synthetic manual offer', expectedVersion: job.version })).offerId };
    return ok(r, `/dispatch/offers/${offer.id}/accept`, 'POST', {});
  };
  /** One simulated payment: the payer claims it, the payee confirms receiving it, and a third person confirms the signed event. */
  const pay = async (o, link, flow, r) => {
    const merchant = merchantOf(link.branchId), payer = flow === 'RIDER_TO_MERCHANT' ? r : o.customer, payee = { CUSTOMER_TO_RIDER: r, CUSTOMER_TO_PLATFORM: finance }[flow] ?? merchant;
    const claim = await ok(payer, `/finance/arrangements/${link.intentId}/claims`, 'POST', { flow, amountPiasters: link.goodsPiasters, evidenceToken: 'sandbox_' + randomUUID() });
    await ok(payee, `/finance/claims/${claim.id}/acknowledgement`, 'POST', { expectedVersion: claim.version, amountPiasters: link.goodsPiasters, acknowledge: true });
    const party = { CUSTOMER_TO_RIDER: ['RIDER', r?.profileId], CUSTOMER_TO_PLATFORM: ['PLATFORM', 'TAYARAK_SANDBOX_PLATFORM'] }[flow] ?? ['MERCHANT_BRANCH', link.branchId];
    const eventBody = JSON.stringify({ version: 1, provider: 'TAYARAK_SIGNED_MOCK_V1', eventId: 'sandbox_event_' + randomBytes(12).toString('hex'), intentId: link.intentId, claimId: claim.id, purpose: 'GOODS_PRINCIPAL', flow, amountPiasters: link.goodsPiasters, currency: 'EGP', payerKind: flow === 'RIDER_TO_MERCHANT' ? 'RIDER' : 'CUSTOMER', payerId: flow === 'RIDER_TO_MERCHANT' ? r.profileId : o.customer.id, payeeKind: party[0], payeeId: party[1], outcome: 'CONFIRMED', occurredAt: new Date().toISOString(), isSandbox: true });
    await ok(admin, `/finance/claims/${claim.id}/sandbox-confirmation`, 'POST', { expectedVersion: claim.version, eventBody, signature: 'v1=' + createHmac('sha256', Buffer.from(hmac, 'hex')).update(eventBody).digest('hex') });
  };
  const flows = { CUSTOMER_DIRECT: ['CUSTOMER_TO_MERCHANT'], RIDER_COD: ['RIDER_TO_MERCHANT'], PLATFORM_RIDER: ['CUSTOMER_TO_PLATFORM', 'RIDER_TO_MERCHANT'] };
  const fund = async (o, r) => { for (const link of o.created.fundingConsents) for (const flow of flows[o.mode]) await pay(o, link, flow, r); };
  /** Collects the next `count` planned pickups, whatever master they belong to. */
  const collect = async (r, count) => {
    for (let i = 0; i < count; i++) {
      const head = (await db.dispatchRoute.findUniqueOrThrow({ where: { riderId: r.profileId } })).plan.stops[0]; assert.equal(head.kind, 'PICKUP');
      const child = await db.vendorOrder.findUniqueOrThrow({ where: { id: head.vendorOrderId } }), merchant = merchantOf(child.branchId);
      const read = await ok(merchant, `/vendor-orders/${child.id}/sandbox-custody-declaration`);
      await ok(merchant, `/vendor-orders/${child.id}/sandbox-custody-declaration`, 'POST', { protocolVersion: 1, expectedVendorVersion: read.snapshot.vendorOrderVersion, expectedRouteVersion: read.snapshot.routeVersion, confirm: true });
      const ack = await ok(r, `/rider/vendor-orders/${child.id}/sandbox-pickup-acknowledgement`);
      await ok(r, `/rider/vendor-orders/${child.id}/sandbox-pickup-acknowledgement`, 'POST', { protocolVersion: 1, ...ack.snapshot, confirm: true });
    }
  };
  const deliver = async (o, r) => {
    const read = await ok(r, `/rider/orders/${o.id}/sandbox-delivery`);
    await ok(r, `/rider/orders/${o.id}/sandbox-delivery-declaration`, 'POST', { protocolVersion: 1, expectedDeliveryVersion: read.snapshot.deliveryVersion, expectedOrderVersion: read.snapshot.orderVersion, expectedRouteVersion: read.snapshot.routeVersion, expectedRiderOperationVersion: read.snapshot.riderOperationVersion, confirm: true });
    const complete = await ok(o.customer, `/customer/orders/${o.id}/sandbox-delivery-completion`);
    await ok(o.customer, `/customer/orders/${o.id}/sandbox-delivery-completion`, 'POST', { protocolVersion: 1, ...complete.snapshot, confirm: true });
  };
  const cancel = async o => ok(o.customer, `/orders/${o.id}/cancellation-requests`, 'POST', { reason: 'Synthetic customer reason' });
  const process_ = async (o, { actor = admin, key = randomUUID(), note = 'Synthetic review', version } = {}) => {
    const current = await db.order.findUniqueOrThrow({ where: { id: o.id }, include: { cancellations: { orderBy: { createdAt: 'desc' }, take: 1 } } });
    return api(actor, `/admin/recovery/cancellations/${current.cancellations[0].id}/process`, 'POST', { expectedOrderVersion: version ?? current.version, note, confirm: true }, key);
  };
  const act = (actor, audience, row, action, extra = {}, key) => api(actor, `/${audience}/${audience === 'admin' ? 'recovery/cases' : 'return-cases'}/${row.id}/events`, 'POST', { expectedVersion: row.version, action, confirm: true, ...extra }, key);
  const money = async () => JSON.stringify(await Promise.all([db.sandboxFundingTransfer.count(), db.sandboxFinancialJournal.count(), db.sandboxFinancialLine.count(), db.refundRecord.count(), db.merchantPayment.count(), db.riderLedgerEntry.count()]));
  const close = async () => { if (app) await app.close(); await db.$disconnect(); await lab.close(); for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } };
  return { lab, db, app, api, ok, tokenOf: row => tokens.get(row.id), user, signIn, revoke, region, admin, support, products, branches, merchants, merchantOf, rider, order, advance, assign, fund, pay, collect, deliver, cancel, process: process_, act, money, close };
}
