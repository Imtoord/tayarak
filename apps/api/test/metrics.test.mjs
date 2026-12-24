import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { openRecoveryLab } from './recovery-fixture.mjs';

// Roadmap F13: admin metrics for a region and the audit explorer. Real orders (isSandbox = false) are seeded directly,
// the way overview.test.mjs does; July is Cairo summer time (UTC+3), so 21:00Z is the Cairo midnight.
let L, other, foreign, superAdmin, customers, rider, orders = {};
const at = text => new Date(text);
const get = (actor, path) => L.api(actor, path);
const metrics = async (from, to, actor = L.admin, region = L.region.id) => { const r = await get(actor, `/admin/regions/${region}/metrics?from=${from}&to=${to}`); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };

before(async () => {
  L = await openRecoveryLab({ vendors: 2 });
  other = await L.db.region.create({ data: { slug: 'other-' + randomUUID(), name: 'Synthetic other region' } });
  foreign = await L.user('ADMIN', 'foreign admin'); await L.db.regionMembership.create({ data: { userId: foreign.id, regionId: other.id } });
  superAdmin = await L.user('SUPER_ADMIN');
  customers = [await L.user('CUSTOMER', 'customer one'), await L.user('CUSTOMER', 'customer two')];
  rider = await L.rider();
  const [b0, b1] = L.branches;
  const place = { destinationText: 'Synthetic', destinationLat: 30, destinationLng: 31 };
  const make = async (name, { customer = customers[0], region = L.region.id, status, createdAt, sandbox = false, shops = [], fee = 0, commission = 0 }) => {
    const goods = shops.reduce((sum, [, amount]) => sum + amount, 0);
    const order = await L.db.$transaction(async tx => {
      const row = await tx.order.create({ data: { customerId: customer.id, regionId: region, status, isSandbox: sandbox, createdAt: at(createdAt), idempotencyKey: randomUUID(), productsTotalPiasters: goods, deliveryFeePiasters: fee, commissionPiasters: commission, ...place } });
      for (const [branch, amount] of shops) await tx.vendorOrder.create({ data: { orderId: row.id, branchId: branch.id, itemTotalPiasters: amount } });
      return row;
    });
    return orders[name] = order;
  };
  const delivered = (order, when, goods, fee, commission) => L.db.auditLog.create({ data: { actorId: rider.id, action: 'LIVE_ORDER_DELIVERED', entityKind: 'Order', entityId: order.id, createdAt: at(when), detailJson: { goodsPiasters: goods, feePiasters: fee, commissionPiasters: commission, entries: [] } } });
  const accrual = (order, when, amount) => L.db.cashLedgerEntry.create({ data: { kind: 'RIDER_COMMISSION_ACCRUAL', amountPiasters: amount, riderId: rider.profileId, orderId: order.id, actorId: rider.id, actorRole: 'RIDER', occurredAt: at(when), idempotencyKey: randomUUID() } });
  // Current period 2026-07-10 .. 2026-07-12.
  await make('A', { status: 'PENDING_CONFIRMATION', createdAt: '2026-07-10T20:59:59Z', shops: [[b0, 10000]] });          // Cairo 07-10 23:59:59
  await make('B', { customer: customers[1], status: 'DELIVERED', createdAt: '2026-07-10T21:00:00Z', shops: [[b0, 5000], [b1, 3000]], fee: 1500, commission: 300 }); // Cairo 07-11 00:00:00
  await make('C', { status: 'CANCELLED', createdAt: '2026-07-11T10:00:00Z', shops: [[b1, 2000]] });
  await make('D', { status: 'DRAFT', createdAt: '2026-07-11T10:00:00Z', shops: [[b1, 999]] });
  await make('E', { status: 'DELIVERED', createdAt: '2026-07-11T10:00:00Z', sandbox: true, shops: [[b1, 777]], fee: 55, commission: 11 });
  await make('F', { status: 'DELIVERED', createdAt: '2026-07-11T10:00:00Z', region: other.id, shops: [], fee: 66 });
  await delivered(orders.B, '2026-07-11T21:00:00Z', 8000, 1500, 300); await accrual(orders.B, '2026-07-11T21:00:00Z', 300);   // Cairo 07-12 00:00:00
  await delivered(orders.E, '2026-07-11T12:00:00Z', 777, 55, 11); await delivered(orders.F, '2026-07-11T12:00:00Z', 1, 66, 0);
  await L.db.auditLog.create({ data: { actorId: customers[0].id, action: 'LIVE_ORDER_CANCELLATION', entityKind: 'Order', entityId: orders.C.id, createdAt: at('2026-07-11T12:00:00Z'), detailJson: { reason: 'customer private words' } } });
  // Previous period 2026-07-07 .. 2026-07-09.
  await make('G', { status: 'DELIVERED', createdAt: '2026-07-08T09:00:00Z', shops: [[b0, 4000]], fee: 1000, commission: 200 });
  await delivered(orders.G, '2026-07-08T12:00:00Z', 4000, 1000, 200); await accrual(orders.G, '2026-07-08T12:00:00Z', 200);
  // Commission payments: one confirmed (counts), one waiting, one disputed, one confirmed then reversed.
  const payment = async (amount, when, answer, reversed) => {
    const row = await L.db.cashLedgerEntry.create({ data: { kind: 'RIDER_COMMISSION_PAYMENT', amountPiasters: amount, riderId: rider.profileId, actorId: L.admin.id, actorRole: 'ADMIN', evidenceReference: 'receipt', occurredAt: at(when), idempotencyKey: randomUUID() } });
    if (answer) await L.db.cashLedgerAcknowledgement.create({ data: { entryId: row.id, answer, actorId: L.support.id, actorRole: 'SUPPORT', idempotencyKey: randomUUID() } });
    if (reversed) await L.db.cashLedgerEntry.create({ data: { kind: 'REVERSAL', amountPiasters: amount, riderId: rider.profileId, reversalOfId: row.id, actorId: L.admin.id, actorRole: 'ADMIN', occurredAt: at(when), idempotencyKey: randomUUID() } });
  };
  await payment(500, '2026-07-12T10:00:00Z', 'CONFIRMED'); await payment(700, '2026-07-12T10:00:00Z', null); await payment(900, '2026-07-12T10:00:00Z', 'DISPUTED'); await payment(1100, '2026-07-12T10:00:00Z', 'CONFIRMED', true);
  await payment(250, '2026-07-09T10:00:00Z', 'CONFIRMED');
}, { timeout: 240000 });
after(async () => { await L?.close(); });

describe('region metrics', () => {
  it('keeps metrics to the admins of that region', async () => {
    const url = `/admin/regions/${L.region.id}/metrics?from=2026-07-10&to=2026-07-12`;
    assert.equal((await get(null, url)).status, 401);
    for (const actor of [L.support, customers[0], rider, L.merchants[0]]) assert.equal((await get(actor, url)).status, 403);
    assert.equal((await get(foreign, url)).status, 404); assert.equal((await get(L.admin, url)).status, 200); assert.equal((await get(superAdmin, url)).status, 200);
    assert.equal((await get(L.admin, `/admin/regions/${other.id}/metrics?from=2026-07-10&to=2026-07-12`)).status, 404);
  });
  it('validates the range', async () => {
    const bad = ['', '?from=2026-07-10', '?to=2026-07-10', '?from=2026-07-12&to=2026-07-10', '?from=2026-02-30&to=2026-03-01', '?from=2026-7-1&to=2026-07-10', '?from=2026-01-01&to=2026-04-03', '?from=2026-07-01&to=2026-07-02&x=1'];
    for (const q of bad) assert.equal((await get(L.admin, `/admin/regions/${L.region.id}/metrics${q}`)).status, 400, q);
    const ninetyTwo = await get(L.admin, `/admin/regions/${L.region.id}/metrics?from=2026-01-01&to=2026-04-02`); assert.equal(ninetyTwo.status, 200); assert.equal(ninetyTwo.body.period.days, 92); assert.equal(ninetyTwo.body.series.current.length, 92);
    assert.equal((await metrics('2026-07-10', '2026-07-10')).period.days, 1);
  });
  it('counts exact sums per metric and per Cairo day, for real orders only, with the previous period', async () => {
    const body = await metrics('2026-07-10', '2026-07-12'), m = body.metrics;
    assert.deepEqual([body.period, body.previousPeriod], [{ from: '2026-07-10', to: '2026-07-12', days: 3 }, { from: '2026-07-07', to: '2026-07-09', days: 3 }]);
    const pair = key => [m[key].current, m[key].previous];
    assert.deepEqual(pair('ordersPlaced'), [3, 1]); assert.deepEqual(pair('ordersDelivered'), [1, 1]); assert.deepEqual(pair('ordersCancelled'), [1, 0]);
    assert.deepEqual(pair('averageOrderValue'), [6667, 4000]); assert.deepEqual(pair('grossMerchandiseValue'), [8000, 4000]); assert.deepEqual(pair('deliveryFees'), [1500, 1000]);
    assert.deepEqual(pair('platformCommissionAccrued'), [300, 200]); assert.deepEqual(pair('commissionCollected'), [500, 250]);
    assert.deepEqual(pair('activeCustomers'), [2, 1]); assert.deepEqual(pair('activeMerchants'), [2, 1]);
    // Customer 0 ordered in both periods, customer 1 only now; nobody ordered in the period before the previous one.
    assert.deepEqual(pair('returningCustomers'), [1, 0]);
    assert.equal(m.cancellationReasons.current, null); assert.equal(m.cancellationReasons.unavailable, 'FREE_TEXT_ONLY');
    for (const [key, value] of Object.entries(m)) assert.equal(value.definition, key);
    const day = date => body.series.current.find(row => row.date === date);
    assert.deepEqual(body.series.current.map(row => row.date), ['2026-07-10', '2026-07-11', '2026-07-12']);
    assert.deepEqual([day('2026-07-10').ordersPlaced, day('2026-07-11').ordersPlaced, day('2026-07-12').ordersPlaced], [1, 2, 0]);
    assert.deepEqual([day('2026-07-11').ordersCancelled, day('2026-07-11').ordersDelivered, day('2026-07-12').ordersDelivered], [1, 0, 1]);
    assert.deepEqual(Object.values({ ...day('2026-07-12'), date: 0 }).slice(1), [0, 1, 0, 8000, 1500, 300, 500]);
    assert.equal(day('2026-07-10').grossMerchandiseValuePiasters, 0);
    assert.deepEqual(body.series.previous.map(row => [row.date, row.ordersPlaced, row.ordersDelivered, row.commissionAccruedPiasters, row.commissionCollectedPiasters]), [['2026-07-07', 0, 0, 0, 0], ['2026-07-08', 1, 1, 200, 0], ['2026-07-09', 0, 0, 0, 250]]);
    assert.ok(!JSON.stringify(body).includes('customer private words'));
  });
  it('counts the commission of order-anything, which has no Order row, in its own region only', async () => {
    const before = (await metrics('2026-08-10', '2026-08-10')).metrics.platformCommissionAccrued.current; assert.equal(before, 0);
    const request = async (regionId, amount) => {
      const x = await L.db.anythingOrder.create({ data: { customerId: customers[0].id, regionId, status: 'ACCEPTED', items: [{ text: 'Synthetic', qty: 1 }], destinationText: 'Synthetic', destinationLat: 27, destinationLng: 31, vehicleType: 'MOTORCYCLE', routeMeters: 100, routeProvider: 'test', feePiasters: 2000, commissionBps: 2000, commissionPiasters: amount, tariffId: 'synthetic', tariffVersion: 1, policyVersion: 1, maxGoodsPiasters: 1000,
        riderId: rider.profileId, quoteExpiresAt: at('2026-08-10T10:00:00Z'), confirmedAt: at('2026-08-10T09:00:00Z'), acceptedAt: at('2026-08-10T09:05:00Z') } });
      await L.db.cashLedgerEntry.create({ data: { kind: 'RIDER_COMMISSION_ACCRUAL', amountPiasters: amount, riderId: rider.profileId, anythingOrderId: x.id, actorId: rider.id, actorRole: 'RIDER', occurredAt: at('2026-08-10T10:00:00Z'), idempotencyKey: randomUUID() } });
    };
    await request(L.region.id, 400); await request(other.id, 55);
    const { metrics: m } = await metrics('2026-08-10', '2026-08-10');
    assert.equal(m.platformCommissionAccrued.current, 400);
    // The other figures stay about Order rows (METRICS.md).
    assert.deepEqual([m.ordersPlaced.current, m.deliveryFees.current], [0, 0]);
    assert.equal((await metrics('2026-08-10', '2026-08-10', foreign, other.id)).metrics.platformCommissionAccrued.current, 55);
  });
  it('has no orders and null averages in an empty period, and never counts another region', async () => {
    const body = await metrics('2026-01-01', '2026-01-03');
    assert.equal(body.metrics.ordersPlaced.current, 0); assert.equal(body.metrics.averageOrderValue.current, null); assert.equal(body.metrics.averageOrderValue.unavailable, 'NO_ORDERS_IN_PERIOD');
    const elsewhere = await metrics('2026-07-10', '2026-07-12', foreign, other.id); assert.deepEqual([elsewhere.metrics.ordersDelivered.current, elsewhere.metrics.deliveryFees.current, elsewhere.metrics.ordersPlaced.current], [1, 66, 1]);
  });
});

describe('audit explorer', () => {
  const rows = [];
  before(async () => {
    const branch = L.branches[0], elsewhere = await L.db.vendor.create({ data: { name: 'Synthetic elsewhere', category: 'GROCERY', branches: { create: { regionId: other.id, label: 'Synthetic elsewhere', addressText: 'x', latitude: 30, longitude: 31 } } }, include: { branches: true } });
    for (let n = 0; n < 55; n++) rows.push({ actorId: L.admin.id, action: 'BRANCH_UPDATED', entityKind: 'VendorBranch', entityId: branch.id, createdAt: new Date(Date.UTC(2026, 6, 1, 0, n)), detailJson: { reason: `Change ${n}`, phone: '+201000000000', note: 'private note' } });
    rows.push({ actorId: foreign.id, action: 'BRANCH_UPDATED', entityKind: 'VendorBranch', entityId: elsewhere.branches[0].id, createdAt: new Date(Date.UTC(2026, 6, 2)), detailJson: { reason: 'Foreign change' } });
    rows.push({ actorId: customers[0].id, action: 'LIVE_ORDER_CANCELLATION', entityKind: 'Order', entityId: orders.C.id, createdAt: new Date(Date.UTC(2026, 6, 3)), detailJson: { reason: 'customer private words', awaitingReturn: [] } });
    rows.push({ actorId: customers[0].id, action: 'AUTH_LOGOUT', entityKind: 'VendorBranch', entityId: branch.id, createdAt: new Date(Date.UTC(2026, 6, 4)), detailJson: { reason: 'not allowlisted' } });
    await L.db.auditLog.createMany({ data: rows });
  });
  const page = async (actor, query = '') => { const r = await get(actor, `/admin/audit${query}`); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
  it('is for ADMIN and SUPER_ADMIN only, and regions stay scoped', async () => {
    assert.equal((await get(null, '/admin/audit')).status, 401);
    for (const actor of [L.support, customers[0], rider, L.merchants[0]]) assert.equal((await get(actor, '/admin/audit')).status, 403);
    assert.equal((await get(L.admin, `/admin/audit?regionId=${other.id}`)).status, 404);
    const mine = await page(L.admin, `?regionId=${L.region.id}&action=BRANCH_UPDATED`); assert.ok(mine.items.every(row => row.actorId === L.admin.id));
    const theirs = await page(foreign); assert.ok(theirs.items.some(row => row.reason === 'Foreign change')); assert.ok(!theirs.items.some(row => row.reason === 'Change 1'));
    const all = await page(L.admin); assert.ok(!all.items.some(row => row.reason === 'Foreign change')); assert.ok(all.items.some(row => row.action === 'LIVE_ORDER_CANCELLATION'));
    const everything = await page(superAdmin, '?action=BRANCH_UPDATED&entity=VendorBranch'); assert.ok(everything.items.some(row => row.reason === 'Foreign change'));
  });
  it('pages by key, 50 at a time, newest first, without repeats', async () => {
    const first = await page(L.admin, '?action=BRANCH_UPDATED'); assert.equal(first.items.length, 50); assert.ok(first.nextBefore);
    const second = await page(L.admin, `?action=BRANCH_UPDATED&before=${first.nextBefore}`); assert.equal(second.items.length, 5); assert.equal(second.nextBefore, null);
    const ids = [...first.items, ...second.items].map(row => row.id); assert.equal(new Set(ids).size, 55);
    const times = [...first.items, ...second.items].map(row => new Date(row.createdAt).valueOf()); assert.deepEqual(times, [...times].sort((a, b) => b - a));
    for (const before of ['x', '1_2', `${Date.now()}_';--`]) assert.equal((await get(L.admin, `/admin/audit?before=${encodeURIComponent(before)}`)).status, 400);
  });
  it('filters by action, actor and entity from allowlists', async () => {
    const byActor = await page(superAdmin, `?actorId=${customers[0].id}`); assert.ok(byActor.items.length >= 1 && byActor.items.every(row => row.actorId === customers[0].id)); assert.ok(!byActor.items.some(row => row.action === 'AUTH_LOGOUT'));
    const byEntity = await page(superAdmin, '?entity=Order&action=LIVE_ORDER_CANCELLATION'); assert.ok(byEntity.items.length >= 1 && byEntity.items.every(row => row.entityKind === 'Order'));
    for (const q of ['?action=AUTH_LOGOUT', '?action=x%27%3B--', '?entity=Nope', '?actorId=a%20b', '?limit=999', '?regionId=']) assert.equal((await get(superAdmin, `/admin/audit${q}`)).status, 400, q);
  });
  it('returns only the reason of staff events and no personal data', async () => {
    const text = JSON.stringify([await page(superAdmin, '?action=BRANCH_UPDATED'), await page(superAdmin, '?action=LIVE_ORDER_CANCELLATION')]);
    for (const secret of ['private note', 'customer private words', '+201000000000', L.admin.phone, customers[0].phone, 'phone']) assert.ok(!text.includes(secret), secret);
    const first = (await page(L.admin, '?action=BRANCH_UPDATED')).items[0]; assert.deepEqual(Object.keys(first).sort(), ['action', 'actorId', 'actorName', 'actorRole', 'createdAt', 'entityId', 'entityKind', 'id', 'reason']);
    assert.match(first.reason, /^Change \d+$/ ); assert.equal((await page(superAdmin, '?action=LIVE_ORDER_CANCELLATION')).items[0].reason, null);
  });
  it('records every read as AUDIT_LOG_VIEWED', async () => {
    const count = actorId => L.db.auditLog.count({ where: { action: 'AUDIT_LOG_VIEWED', actorId } });
    const [a, s] = [await count(L.admin.id), await count(superAdmin.id)];
    await page(L.admin, `?regionId=${L.region.id}&entity=VendorBranch`); await page(superAdmin, '?action=BRANCH_UPDATED');
    assert.deepEqual([await count(L.admin.id), await count(superAdmin.id)], [a + 1, s + 1]);
    const row = await L.db.auditLog.findFirstOrThrow({ where: { action: 'AUDIT_LOG_VIEWED', actorId: L.admin.id }, orderBy: { createdAt: 'desc' } });
    assert.deepEqual([row.entityKind, row.entityId, row.detailJson.entity, row.detailJson.regionId], ['Region', L.region.id, 'VendorBranch', L.region.id]);
    await get(L.admin, '/admin/audit?action=nope'); assert.equal(await count(L.admin.id), a + 1);
    assert.ok((await page(superAdmin, '?action=AUDIT_LOG_VIEWED')).items.length >= 2);
  });
});
