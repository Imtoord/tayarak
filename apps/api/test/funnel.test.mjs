import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { cairoToday, conversionBps } from '../dist/management/funnel.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// Roadmap F13.13: the order funnel. Three steps come from the customer app as daily counts (no person, device or
// session stored); orders placed and delivered come from the order tables. Synthetic data only.
const rules = { LIVE_COD_MAX_ORDER_PIASTERS: '1000000', LIVE_COD_MAX_OPEN_ORDERS: '20', LIVE_COD_SHOP_ACCEPT_MINUTES: '10', LIVE_COD_WEEK_START: '6' };
const names = ['LIVE_COD_REGIONS', ...Object.keys(rules)];
let L, saved = {}, superAdmin, other, foreign;
// 204 has no body, so this call reads only the status.
const event = async (actor, body) => {
  const r = await fetch(`${await L.app.getUrl()}/api/funnel/events`, { method: 'POST', headers: { ...(actor ? { Authorization: `Bearer ${L.tokenOf(actor)}` } : {}), 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  await r.arrayBuffer(); return { status: r.status };
};
const counts = async () => Object.fromEntries((await L.db.funnelDailyCount.findMany({ where: { regionId: L.region.id } })).map(r => [r.step, r.count]));
const at = text => new Date(text);

describe('Order funnel', { concurrency: false }, () => {
  before(async () => {
    for (const n of names) saved[n] = process.env[n];
    L = await openRecoveryLab({ vendors: 2 });
    superAdmin = await L.user('SUPER_ADMIN');
    other = await L.db.region.create({ data: { slug: 'funnel-other-' + randomUUID(), name: 'Synthetic other region' } });
    foreign = await L.user('ADMIN', 'foreign admin'); await L.db.regionMembership.create({ data: { userId: foreign.id, regionId: other.id } });
    process.env.LIVE_COD_REGIONS = '';
  }, { timeout: 180_000 });
  after(async () => { await L?.close(); for (const n of names) if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; });
  const open = () => Object.assign(process.env, { LIVE_COD_REGIONS: L.region.id }, rules);

  it('accepts only a signed-in customer and the three known steps', async () => {
    open();
    const customer = await L.user('CUSTOMER'), branch = L.branches[0].id;
    assert.equal((await event(null, { step: 'SHOP_VIEWED', branchId: branch })).status, 401);
    for (const actor of [L.admin, L.merchants[0], await L.rider()]) assert.equal((await event(actor, { step: 'SHOP_VIEWED', branchId: branch })).status, 403);
    for (const body of [{}, { step: 'ORDER_PLACED' }, { step: 'SHOP_VIEWED' }, { step: 'SHOP_VIEWED', branchId: branch, deviceId: 'x' }, { step: 'CHECKOUT_OPENED', branchId: branch }, { step: 'CART_ADDED', branchId: 5 }])
      assert.equal((await event(customer, body)).status, 400, JSON.stringify(body));
    assert.equal((await event(customer, { step: 'SHOP_VIEWED', branchId: 'nosuchbranch00000000000' })).status, 404);
    // Only a branch a customer can open: a closed branch, or a branch of a closed shop, is refused like an unknown one.
    await L.db.vendorBranch.update({ where: { id: branch }, data: { isActive: false } });
    try { assert.equal((await event(customer, { step: 'SHOP_VIEWED', branchId: branch })).status, 404); }
    finally { await L.db.vendorBranch.update({ where: { id: branch }, data: { isActive: true } }); }
    const vendorId = L.branches[0].vendorId ?? (await L.db.vendorBranch.findUniqueOrThrow({ where: { id: branch } })).vendorId;
    await L.db.vendor.update({ where: { id: vendorId }, data: { isActive: false } });
    try { assert.equal((await event(customer, { step: 'CART_ADDED', branchId: branch })).status, 404); }
    finally { await L.db.vendor.update({ where: { id: vendorId }, data: { isActive: true } }); }
    assert.deepEqual(await counts(), {});
  });

  it('counts nothing where real shop orders are not open, or are switched off', async () => {
    process.env.LIVE_COD_REGIONS = '';
    const customer = await L.user('CUSTOMER');
    const r = await event(customer, { step: 'SHOP_VIEWED', branchId: L.branches[0].id }); assert.equal(r.status, 204);
    open();
    await L.ok(superAdmin, `/admin/regions/${L.region.id}/services/SHOP_ORDERS`, 'PUT', { enabled: false, reason: 'Synthetic: off', expectedVersion: 0 });
    assert.equal((await event(customer, { step: 'SHOP_VIEWED', branchId: L.branches[0].id })).status, 204);
    assert.deepEqual(await counts(), {});
    await L.ok(superAdmin, `/admin/regions/${L.region.id}/services/SHOP_ORDERS`, 'PUT', { enabled: true, reason: 'Synthetic: on', expectedVersion: 1 });
  });

  it('counts each customer once per step, region and day, and stores no one', async () => {
    open();
    const [a, b] = [await L.user('CUSTOMER'), await L.user('CUSTOMER')];
    // Yesterday's dedupe rows and salt are deleted by the next event.
    const yesterday = new Date(Date.parse(cairoToday() + 'T00:00:00Z') - 86_400_000);
    await L.db.funnelDaySalt.create({ data: { day: yesterday, salt: 'old' } }); await L.db.funnelSeen.create({ data: { hash: 'old-hash', day: yesterday } });
    for (const actor of [a, a, b]) assert.equal((await event(actor, { step: 'SHOP_VIEWED', branchId: L.branches[0].id })).status, 204);
    await event(a, { step: 'SHOP_VIEWED', branchId: L.branches[1].id }); // another shop of the same region: same step, counted once
    await event(a, { step: 'CART_ADDED', branchId: L.branches[1].id });
    assert.equal((await event(a, { step: 'CHECKOUT_OPENED' })).status, 204, 'no cart: nothing to count, still 204');
    await L.ok(a, '/cart', 'POST', { regionId: L.region.id });
    await event(a, { step: 'CHECKOUT_OPENED' }); await event(a, { step: 'CHECKOUT_OPENED' });
    assert.deepEqual(await counts(), { SHOP_VIEWED: 2, CART_ADDED: 1, CHECKOUT_OPENED: 1 });
    const today = await L.db.funnelDailyCount.findFirstOrThrow({ where: { regionId: L.region.id, step: 'SHOP_VIEWED' } });
    assert.equal(today.day.toISOString().slice(0, 10), cairoToday());
    assert.equal(await L.db.funnelSeen.count({ where: { day: yesterday } }), 0); assert.equal(await L.db.funnelDaySalt.count({ where: { day: yesterday } }), 0);
    // The dedupe rows are salted hashes: no user id in them, and not the plain hash of one either.
    const seen = await L.db.funnelSeen.findMany();
    assert.equal(seen.length, 4);
    for (const row of seen) { assert.ok(!row.hash.includes(a.id) && !row.hash.includes(b.id)); assert.notEqual(row.hash, createHash('sha256').update(a.id).digest('hex')); }
    assert.deepEqual(Object.keys(seen[0]).sort(), ['day', 'hash']);
    // The other region's admins and counts are untouched.
    assert.equal(await L.db.funnelDailyCount.count({ where: { regionId: other.id } }), 0);
  });

  it('limits how fast one customer may send events', async () => {
    open();
    const customer = await L.user('CUSTOMER');
    const answers = [];
    for (let i = 0; i < 61; i++) answers.push((await event(customer, { step: 'SHOP_VIEWED', branchId: L.branches[0].id })).status);
    assert.deepEqual([answers.slice(0, 60).every(s => s === 204), answers[60]], [true, 429]);
  });

  it('reports the funnel per region and Cairo day with conversions and the previous period', async () => {
    const [b0] = L.branches, region = L.region.id, [c1, c2, c3] = [await L.user('CUSTOMER'), await L.user('CUSTOMER'), await L.user('CUSTOMER')];
    const day = text => new Date(text + 'T00:00:00Z');
    const seed = [['2026-07-10', 'SHOP_VIEWED', 10], ['2026-07-10', 'CART_ADDED', 4], ['2026-07-11', 'SHOP_VIEWED', 6], ['2026-07-11', 'CART_ADDED', 3], ['2026-07-11', 'CHECKOUT_OPENED', 4], ['2026-07-12', 'CHECKOUT_OPENED', 1],
      ['2026-07-08', 'SHOP_VIEWED', 5], ['2026-07-08', 'CART_ADDED', 2], ['2026-07-08', 'CHECKOUT_OPENED', 2]];
    for (const [d, step, count] of seed) await L.db.funnelDailyCount.create({ data: { regionId: region, day: day(d), step, count } });
    await L.db.funnelDailyCount.create({ data: { regionId: other.id, day: day('2026-07-10'), step: 'SHOP_VIEWED', count: 99 } });
    const place = { destinationText: 'Synthetic', destinationLat: 30, destinationLng: 31 };
    const make = async (customer, createdAt, { status = 'PENDING_CONFIRMATION', sandbox = false, inRegion = region, delivered } = {}) => {
      const o = await L.db.$transaction(async tx => {
        const row = await tx.order.create({ data: { customerId: customer.id, regionId: inRegion, status, isSandbox: sandbox, createdAt: at(createdAt), idempotencyKey: randomUUID(), productsTotalPiasters: 1000, ...place } });
        await tx.vendorOrder.create({ data: { orderId: row.id, branchId: b0.id, itemTotalPiasters: 1000 } });
        return row;
      });
      if (delivered) await L.db.auditLog.create({ data: { actorId: L.admin.id, action: 'LIVE_ORDER_DELIVERED', entityKind: 'Order', entityId: o.id, createdAt: at(delivered), detailJson: { goodsPiasters: 1000, feePiasters: 0 } } });
      return o;
    };
    // July is Cairo summer time (UTC+3): 21:00Z is Cairo midnight.
    await make(c1, '2026-07-10T09:00:00Z', { status: 'DELIVERED', delivered: '2026-07-10T12:00:00Z' });
    await make(c1, '2026-07-10T10:00:00Z');                                // same customer, same day: one customer-day
    await make(c2, '2026-07-10T20:59:59Z', { status: 'DELIVERED', delivered: '2026-07-10T21:00:00Z' }); // placed Cairo 07-10, delivered Cairo 07-11
    await make(c3, '2026-07-11T08:00:00Z', { status: 'DRAFT' });           // not placed
    await make(c3, '2026-07-11T08:00:00Z', { sandbox: true });             // sandbox: never counted
    await make(c3, '2026-07-11T08:00:00Z', { inRegion: other.id });        // another region
    await make(c3, '2026-07-08T08:00:00Z', { status: 'DELIVERED', delivered: '2026-07-08T09:00:00Z' }); // previous period
    const url = `/admin/regions/${region}/funnel?from=2026-07-10&to=2026-07-12`;
    assert.equal((await L.api(null, url)).status, 401);
    for (const actor of [L.support, c1, L.merchants[0]]) assert.equal((await L.api(actor, url)).status, 403);
    assert.equal((await L.api(foreign, url)).status, 404);
    for (const q of ['', '?from=2026-07-12&to=2026-07-10', '?from=2026-01-01&to=2026-04-03', '?from=2026-07-10&to=2026-07-12&x=1']) assert.equal((await L.api(L.admin, `/admin/regions/${region}/funnel${q}`)).status, 400, q);
    const body = await L.ok(L.admin, url);
    assert.equal((await L.api(superAdmin, url)).status, 200);
    assert.equal(body.unit, 'customerDays'); assert.deepEqual(body.previousPeriod, { from: '2026-07-07', to: '2026-07-09', days: 3 });
    assert.deepEqual(body.steps, [
      { step: 'shopViewed', count: 16, conversionBps: null, aboveEarlier: false },
      { step: 'cartAdded', count: 7, conversionBps: 4375, aboveEarlier: false },
      { step: 'checkoutOpened', count: 5, conversionBps: 7143, aboveEarlier: false },
      { step: 'orderPlaced', count: 2, conversionBps: 4000, aboveEarlier: false },
      { step: 'orderDelivered', count: 2, conversionBps: 10000, aboveEarlier: false },
    ]);
    assert.deepEqual(body.previousSteps.map(s => s.count), [5, 2, 2, 1, 1]);
    assert.deepEqual(body.overallBps, { current: 1250, previous: 2000 });
    assert.deepEqual(body.series.map(d => [d.date, d.shopViewed, d.cartAdded, d.checkoutOpened, d.orderPlaced, d.orderDelivered]), [['2026-07-10', 10, 4, 0, 2, 1], ['2026-07-11', 6, 3, 4, 0, 1], ['2026-07-12', 0, 0, 1, 0, 0]]);
    assert.deepEqual([conversionBps(0, 3), conversionBps(3, 1), conversionBps(3, 6)], [null, 3333, 10000], 'B11: never above 100%');
  });
});
