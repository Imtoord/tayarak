// Regression tests for docs/AUDIT_2026-12.md. Each title starts with the finding it covers.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { openRecoveryLab } from './recovery-fixture.mjs';

let L, hashPassword, riderReservedCash, Mutations;
const status = id => L.db.order.findUniqueOrThrow({ where: { id }, include: { vendorOrders: { orderBy: { id: 'asc' } }, cancellations: true } });
const riderRow = r => L.db.rider.findUniqueOrThrow({ where: { id: r.profileId } });
const settings = (r, extra) => ({ userId: r.id, regionId: L.region.id, vehicleType: 'MOTORCYCLE', status: 'ACTIVE', capacityWeightGrams: 100000, capacityVolumeCm3: 100000, cargoClasses: ['GENERAL'], maxOrdersOverride: null, cashLimitPiasters: 10000000, reason: 'Synthetic rider change', ...extra });
async function ready(vendors = 2, options = {}) {
  const r = await L.rider(), o = await L.order(vendors, options);
  await L.advance(o); await L.assign(o, r); await L.fund(o, r);
  return { r, o };
}
/** Moves one order's whole schedule into the past, as if the day had simply gone on. */
async function makeLate(o, r) {
  const route = await L.db.dispatchRoute.findUniqueOrThrow({ where: { riderId: r.profileId } }), past = Date.now() - 600000;
  const plan = { ...route.plan, stops: route.plan.stops.map(stop => stop.orderId === o.id ? { ...stop, readyAt: past - 3600000, deadline: past } : stop) };
  await L.db.$transaction(async tx => {
    await tx.$executeRaw`ALTER TABLE "Order" DISABLE TRIGGER USER`;
    await tx.$executeRaw`UPDATE "Order" SET "deliveryBy"=${new Date(past)} WHERE id=${o.id}`;
    await tx.$executeRaw`ALTER TABLE "Order" ENABLE TRIGGER USER`;
    await tx.dispatchRoute.update({ where: { id: route.id }, data: { plan } });
  });
}

describe('Audit repairs', { concurrency: false }, () => {
  before(async () => {
    for (const name of ['SANDBOX_SETTLEMENTS_ENABLED', 'SANDBOX_SETTLEMENTS_WRITES_ENABLED']) process.env[name] = 'true';
    L = await openRecoveryLab({ vendors: 4 });
    ({ hashPassword } = await import('../dist/identity/password.js')); ({ riderReservedCash } = await import('../dist/finance/rider-cash.js')); ({ Mutations } = await import('../dist/management/mutations.js'));
  }, { timeout: 180_000 });
  after(() => L?.close());

  it('A1: a late order is still collected, delivered and counted, and never blocks the next one', async () => {
    const { r, o } = await ready(2), next = await L.order(1, { from: 2 });
    await L.advance(next); await L.assign(next, r); await L.fund(next, r); await makeLate(o, r);
    for (let guard = 0; guard < 6; guard++) {
      const head = (await L.db.dispatchRoute.findUniqueOrThrow({ where: { riderId: r.profileId } })).plan.stops[0];
      if (!head) break;
      if (head.kind === 'PICKUP') await L.collect(r, 1); else await L.deliver(head.orderId === o.id ? o : next, r);
    }
    for (const id of [o.id, next.id]) assert.equal((await status(id)).status, 'DELIVERED');
    assert.equal(await L.db.sandboxDeliveryCompletion.count({ where: { riderId: r.profileId } }), 2);
  });

  it('A2: the customer repays the Rider after the delivery, and only that', async () => {
    const { r, o } = await ready(1, { mode: 'RIDER_COD' }), [link] = o.created.fundingConsents;
    const reserved = () => riderReservedCash(L.db, r.profileId, []);
    await L.collect(r, 1); await L.deliver(o, r);
    assert.equal(await reserved(), link.goodsPiasters);
    const listed = (await L.ok(r, '/finance/rider/arrangements')).items; assert.deepEqual(listed.map(row => row.id), [link.intentId]);
    assert.equal((await L.api(r, `/finance/arrangements/${link.intentId}/claims`, 'POST', { flow: 'RIDER_TO_MERCHANT', amountPiasters: 1, evidenceToken: 'sandbox_' + randomUUID() })).status, 409);
    const stranger = await L.rider(); assert.equal((await L.api(stranger, `/finance/arrangements/${link.intentId}/claims`)).status, 404); assert.equal((await L.ok(stranger, '/finance/rider/arrangements')).items.length, 0);
    await L.pay(o, link, 'CUSTOMER_TO_RIDER', r);
    assert.equal(await reserved(), 0);
    // The same advance cannot be repaid twice.
    await assert.rejects(L.pay(o, link, 'CUSTOMER_TO_RIDER', r));
    assert.equal(await reserved(), 0);
  });

  it('A2: money collected by the platform can still be sent to the Rider after the delivery', async () => {
    const { r, o } = await ready(1, { mode: 'PLATFORM_RIDER' }), [link] = o.created.fundingConsents;
    await L.collect(r, 1); await L.deliver(o, r);
    const [budget] = await L.db.$queryRaw`SELECT flow,funds::int AS funds,payable::int AS payable,party_id FROM sandbox_instruction_budget(${link.intentId})`;
    assert.deepEqual(budget, { flow: 'PLATFORM_TO_RIDER', funds: link.goodsPiasters, payable: link.goodsPiasters, party_id: r.profileId });
  });

  it('A3: a branch can be created with its preparation time, and bad values are refused', async () => {
    const branch = { regionId: L.region.id, label: 'Synthetic new branch', addressText: 'Synthetic address', latitude: 27, longitude: 31, readyInSeconds: 900 };
    const vendor = await L.ok(L.admin, '/vendors', 'POST', { name: 'Synthetic new shop', category: 'GROCERY', branch, reason: 'Synthetic' });
    assert.equal(vendor.branches[0].readyInSeconds, 900);
    assert.equal((await L.api(L.admin, `/vendors/${vendor.id}/branches`, 'POST', { branch: { ...branch, readyInSeconds: 86401 }, reason: 'Synthetic' })).status, 400);
    assert.equal((await L.ok(L.admin, `/branches/${vendor.branches[0].id}`, 'PATCH', { readyInSeconds: 600, reason: 'Synthetic' })).readyInSeconds, 600);
  });

  it('A4: a Rider account without a profile is listed for its region until staff complete it', async () => {
    const person = await L.user('RIDER'), listed = async (who = L.admin) => (await L.api(who, `/admin/riders/without-profile?regionId=${L.region.id}`)).body; await L.db.regionMembership.create({ data: { userId: person.id, regionId: L.region.id } });
    assert.ok((await listed()).some(row => row.id === person.id)); const outsider = await L.user('ADMIN'); assert.equal((await listed(outsider)).statusCode, 404); assert.equal((await listed(L.support)).statusCode, 403);
    await L.ok(L.admin, '/admin/riders', 'PUT', settings(person, { expectedVersion: 0 })); assert.ok(!(await listed()).some(row => row.id === person.id));
  });

  it('A7 and A22: positions leave no history and never stop staff from suspending a Rider', async () => {
    const r = await L.rider(), seen = await riderRow(r), receipts = () => L.db.mutationReceipt.count({ where: { actorId: r.id } }), before = await receipts();
    for (let i = 0; i < 5; i++) await L.ok(r, '/rider/location', 'POST', { latitude: 27 + i / 1000, longitude: 31 });
    const moved = await riderRow(r); assert.equal(moved.operationVersion, seen.operationVersion); assert.equal(Number(moved.latitude), 27.004); assert.equal(await receipts(), before);
    // Their own app changes the version in the meantime.
    await L.ok(r, '/rider/availability', 'POST', { online: true, locationConsent: true });
    assert.equal((await L.api(L.admin, '/admin/riders', 'PUT', settings(r, { cashLimitPiasters: 5, expectedVersion: seen.operationVersion }))).status, 409);
    await L.ok(L.admin, '/admin/riders', 'PUT', settings(r, { status: 'SUSPENDED', cashLimitPiasters: 5, expectedVersion: seen.operationVersion }));
    const stopped = await riderRow(r); assert.deepEqual([stopped.status, stopped.online, stopped.cashLimitPiasters], ['SUSPENDED', false, 10000000]);
    await L.ok(L.admin, '/admin/riders', 'PUT', settings(r, { expectedVersion: stopped.operationVersion }));
    await L.ok(r, '/rider/availability', 'POST', { online: false, locationConsent: false });
    assert.equal((await L.api(r, '/rider/location', 'POST', { latitude: 27, longitude: 31 })).status, 409);
  });

  it('A8: returned goods stay on the vehicle through a problem report until they are handed over or lost', async () => {
    const held = async r => (await L.db.$queryRaw`SELECT cases,weight::int AS weight FROM sandbox_rider_held_returns(${r.profileId})`)[0];
    const { r, o } = await ready(2); await L.collect(r, 2); await L.cancel(o); assert.equal((await L.process(o)).status, 201);
    const cases = async () => (await L.ok(L.admin, '/admin/recovery/cases?view=ALL')).items.filter(row => row.orderId === o.id);
    let [first, second] = await cases(); assert.deepEqual(await held(r), { cases: 2, weight: 2000 });
    assert.equal((await L.act(r, 'rider', first, 'RIDER_REPORTED_PROBLEM', { reason: 'BRANCH_CLOSED' })).status, 201);
    assert.deepEqual(await held(r), { cases: 2, weight: 2000 });
    assert.equal((await L.act(r, 'rider', second, 'RIDER_REPORTED_PROBLEM', { reason: 'GOODS_LOST' })).status, 201);
    assert.deepEqual(await held(r), { cases: 1, weight: 1000 });
    const waiting = await L.order(1); await L.advance(waiting);
    await assert.rejects(L.assign(waiting, r));
    first = (await cases()).find(row => row.id === first.id);
    assert.equal((await L.act(L.admin, 'admin', first, 'ADMIN_RETRY_RETURN', { note: 'Branch opened again' })).status, 201);
    first = (await cases()).find(row => row.id === first.id);
    assert.equal((await L.act(r, 'rider', first, 'RIDER_HANDED_BACK')).status, 201);
    assert.deepEqual(await held(r), { cases: 0, weight: 0 });
  });

  it('A9: staff must say who holds goods that only the branch recorded as handed over', async () => {
    const declare = async (o, r) => {
      const head = (await L.db.dispatchRoute.findUniqueOrThrow({ where: { riderId: r.profileId } })).plan.stops[0], child = await L.db.vendorOrder.findUniqueOrThrow({ where: { id: head.vendorOrderId } }), merchant = L.merchantOf(child.branchId);
      const read = await L.ok(merchant, `/vendor-orders/${child.id}/sandbox-custody-declaration`);
      await L.ok(merchant, `/vendor-orders/${child.id}/sandbox-custody-declaration`, 'POST', { protocolVersion: 1, expectedVendorVersion: read.snapshot.vendorOrderVersion, expectedRouteVersion: read.snapshot.routeVersion, confirm: true });
      return child.id;
    };
    for (const withRider of [true, false]) {
      const { r, o } = await ready(2), id = await declare(o, r); await L.cancel(o);
      const shown = (await L.ok(L.admin, '/admin/recovery/cancellations')).items.find(row => row.orderId === o.id);
      assert.deepEqual(shown.branches.filter(b => b.handoverUnclear).map(b => b.vendorOrderId), [id]);
      const run = goodsWithRider => L.api(L.admin, `/admin/recovery/cancellations/${shown.id}/process`, 'POST', { expectedOrderVersion: shown.orderVersion, note: 'Asked both sides', confirm: true, ...(goodsWithRider ? { goodsWithRider } : {}) });
      assert.equal((await run()).status, 409); assert.equal((await run({ foreign: true })).status, 409); assert.equal((await run({ [id]: 'yes' })).status, 400);
      const done = await run({ [id]: withRider }); assert.equal(done.status, 201, JSON.stringify(done.body)); assert.equal(done.body.returnCases, withRider ? 1 : 0); assert.equal(done.body.status, withRider ? 'PROCESSING' : 'RESOLVED');
      if (!withRider) continue;
      const [open] = (await L.ok(r, '/rider/return-cases')).items; assert.equal(open.vendorOrderId, id);
      assert.equal((await L.act(r, 'rider', open, 'RIDER_HANDED_BACK')).status, 201);
      const merchant = L.merchantOf((await L.db.vendorOrder.findUniqueOrThrow({ where: { id } })).branchId), [back] = (await L.ok(merchant, '/merchant/return-cases')).items.filter(row => row.vendorOrderId === id);
      assert.equal((await L.act(merchant, 'merchant', back, 'MERCHANT_RECEIVED')).status, 201);
      assert.equal((await status(o.id)).status, 'CANCELLED');
    }
  });

  it('A10: paid goods of a cancelled order wait for review and are not shown as settled', async () => {
    const { o } = await ready(1), [link] = o.created.fundingConsents, read = async () => (await L.ok(L.admin, `/finance/arrangements/${link.intentId}`)).intent;
    assert.equal((await read()).goodsSettled, true);
    await L.cancel(o); const held = await read();
    assert.deepEqual([held.goodsSettled, held.reconciliationHold, held.reconciliationHoldReason, held.merchantReceivedPiasters], [false, true, 'CANCELLED_GOODS_REVIEW', link.goodsPiasters]);
  });

  it('A12: recorded evidence cannot be rewritten or emptied', async () => {
    const [entry] = await L.db.auditLog.findMany({ take: 1 }), [event] = await L.db.dispatchEvent.findMany({ take: 1 });
    await assert.rejects(L.db.auditLog.update({ where: { id: entry.id }, data: { action: 'CHANGED' } })); await assert.rejects(L.db.dispatchEvent.update({ where: { id: event.id }, data: { action: 'CHANGED' } }));
    for (const table of ['AuditLog', 'DispatchEvent', 'MutationReceipt', 'OrderItem']) await assert.rejects(L.db.$executeRawUnsafe(`TRUNCATE "${table}" CASCADE`));
  });

  it('A21 and A26: double sign-in works, and guessing is limited per phone as well as per address', async () => {
    const password = randomBytes(24).toString('hex'), phone = '+1996' + String(randomBytes(4).readUInt32BE()).padStart(10, '0'), person = await L.user('CUSTOMER'); await L.db.user.update({ where: { id: person.id }, data: { phone, passwordHash: await hashPassword(password) } });
    // Every attempt comes from another address, so only the limit per phone can stop it.
    L.app.set('trust proxy', 'loopback'); let address = 1; const base = await L.app.getUrl();
    const login = secret => fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `203.0.113.${address++}` }, body: JSON.stringify({ phone, password: secret }) });
    assert.deepEqual((await Promise.all(Array.from({ length: 4 }, () => login(password)))).map(r => r.status), [200, 200, 200, 200]);
    const more = []; for (let i = 0; i < 8; i++) more.push((await login('wrong password value')).status);
    assert.deepEqual(more.slice(0, 6), Array(6).fill(401)); assert.deepEqual(more.slice(6), [429, 429]);
  });

  it('A24 and A29: payment declarations stay reviewable and uncounted commission keeps the Rider in the region', async () => {
    const { r, o } = await ready(1); await L.collect(r, 1); await L.deliver(o, r);
    const other = await L.db.region.create({ data: { slug: 'other-' + randomUUID(), name: 'Synthetic other region' } }); await L.db.regionMembership.create({ data: { userId: L.admin.id, regionId: other.id } });
    const move = async () => L.api(L.admin, '/admin/riders', 'PUT', settings(r, { regionId: other.id, expectedVersion: (await riderRow(r)).operationVersion }));
    assert.equal((await move()).status, 409);
    const due = (await L.ok(L.admin, `/finance/settlements/due?regionId=${L.region.id}`)).items.find(row => row.riderId === r.profileId);
    const closed = await L.ok(L.admin, '/finance/settlements', 'POST', { riderId: r.profileId, closeKind: 'EARLY', expectedDeliveries: due.deliveries, expectedCommissionPiasters: due.commissionPiasters, note: 'Private staff remark', confirm: true });
    let mine = (await L.ok(r, '/rider/settlements')).items.find(row => row.id === closed.id); assert.equal(mine.events[0].note, null, 'A28'); assert.equal(closed.events[0].note, 'Private staff remark');
    const declare = () => L.api(r, `/rider/settlements/${mine.id}/events`, 'POST', { expectedVersion: mine.version, action: 'RIDER_DECLARED_PAYMENT', amountPiasters: 1, reason: 'CASH', confirm: true });
    for (let i = 0; i < 3; i++) { const sent = await declare(); assert.equal(sent.status, 201, JSON.stringify(sent.body)); mine = sent.body; }
    assert.equal((await declare()).status, 409);
    assert.equal((await move()).status, 200);
  });

  it('A23, A25 and A26: answers are never cached and impossible input is refused clearly', async () => {
    const base = await L.app.getUrl(); for (const path of ['/api/health', '/api/regions', '/api/cart']) assert.equal((await fetch(base + path)).headers.get('cache-control'), 'no-store');
    assert.equal((await L.api(L.admin, '/orders/%00')).status, 400);
    const { o } = await ready(1); assert.equal((await L.api(o.customer, `/orders/${o.id}/cancellation-requests`, 'POST', { reason: 'a\0b' })).status, 400);
    assert.equal((await L.api(L.merchants[0], '/merchant/goods-statement?from=0000-01-01&to=0000-01-02')).status, 400);
    const product = await L.db.product.findUniqueOrThrow({ where: { id: L.products[0].id } });
    assert.equal((await L.api(L.merchants[0], `/products/${product.id}`, 'PATCH', { stockQuantity: 2147483647, expectedVersion: product.version, reason: 'Synthetic' })).status, 400);
  });

  it('A27: a write that was waiting does not finish for an account that was disabled or changed', async () => {
    const person = await L.user('ADMIN'), mutations = L.app.get(Mutations, { strict: false }), run = () => mutations.run(person, randomUUID(), 'synthetic', {}, async () => ({ done: true }));
    assert.deepEqual(await run(), { done: true });
    await L.db.user.update({ where: { id: person.id }, data: { role: 'SUPPORT' } }); await assert.rejects(run());
    await L.db.user.update({ where: { id: person.id }, data: { role: 'ADMIN', isActive: false } }); await assert.rejects(run());
  });

  it('A30: a cancelled order does not wait for dispatch, and a finished one keeps its finished job', async () => {
    const count = async () => (await L.ok(L.admin, `/admin/regions/${L.region.id}/overview`)).needsDispatch, start = await count();
    const { o } = await ready(1); await L.cancel(o); assert.equal(await count(), start);
    const done = await ready(1); await L.collect(done.r, 1); await L.deliver(done.o, done.r); await L.cancel(done.o);
    assert.equal((await L.db.dispatchJob.findUniqueOrThrow({ where: { orderId: done.o.id } })).state, 'COMPLETED');
  });

  it('A31: a customer return cannot be stored without its policy version', async () => {
    const { r, o } = await ready(1); await L.collect(r, 1); await L.deliver(o, r); const full = await status(o.id), child = full.vendorOrders[0], item = await L.db.orderItem.findFirstOrThrow({ where: { vendorOrderId: child.id } });
    await assert.rejects(L.db.sandboxReturnCase.create({ data: { id: randomUUID(), origin: 'AFTER_DELIVERY', orderId: o.id, vendorOrderId: child.id, branchId: child.branchId, regionId: L.region.id, customerId: o.customer.id, reason: 'DAMAGED_ITEM', items: [{ orderItemId: item.id, qty: 1 }], goodsPiasters: item.unitPricePiasters, openedById: o.customer.id } }));
  });
});
