// F11.6 and F13.14: shop sales by category, product and branch for the shop and for region staff; the Rider's
// statement summary behind the downloads; the backup status page. Synthetic real-mode orders only, through the API.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { RoadRouting } from '../dist/logistics/routing.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

const rules = { LIVE_COD_MAX_ORDER_PIASTERS: '1000000', LIVE_COD_MAX_OPEN_ORDERS: '5', LIVE_COD_SHOP_ACCEPT_MINUTES: '10', LIVE_COD_WEEK_START: '6', LIVE_RETURN_WINDOW_HOURS: '48' };
const names = ['LIVE_COD_REGIONS', 'LOGISTICS_DISPATCH_ENABLED', ...Object.keys(rules)];
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
let L, saved = {}, delivered, fee, commission, rider, refundRider, finance;

describe('Shop reports, Rider statement and backup status', { concurrency: false }, () => {
  before(async () => {
    for (const n of names) saved[n] = process.env[n];
    L = await openRecoveryLab({ vendors: 3 });
    // Real roads are not available in tests: a provider not marked mock stands in for them (as in live-cod.test.mjs).
    L.app.get(RoadRouting).provider = { matrix: async (points, vehicle) => { const seconds = points.map(a => points.map(b => a.lat === b.lat && a.lng === b.lng ? 0 : 120)); return { seconds, meters: seconds.map(r => r.map(n => n * 8)), provider: 'test-roads', profile: `osrm-${vehicle.toLowerCase()}`, isMock: false, obtainedAt: Date.now() }; } };
    Object.assign(process.env, { LOGISTICS_DISPATCH_ENABLED: 'true', LIVE_COD_REGIONS: L.region.id }, rules);
    await L.db.product.update({ where: { id: L.products[0].id }, data: { section: 'مشروبات' } });
    finance = await L.user('FINANCE'); await L.db.regionMembership.create({ data: { userId: finance.id, regionId: L.region.id } });

    const place = async (n, from = 0) => {
      const customer = await L.user('CUSTOMER');
      let c = await L.ok(customer, '/cart', 'POST', { regionId: L.region.id });
      for (const p of L.products.slice(from, from + n)) c = await L.ok(customer, `/cart/items/${p.id}`, 'PUT', { qty: 1, expectedVersion: c.version });
      const quote = await L.ok(customer, '/quotes', 'POST', { cartVersion: c.version, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic report destination', destinationLat: 27.009, destinationLng: 31.009, locationConsent: true });
      return { ...await L.ok(customer, '/live/orders', 'POST', { cartVersion: c.version, quoteId: quote.id }), customer };
    };
    const parts = o => L.db.vendorOrder.findMany({ where: { orderId: o.id }, orderBy: { id: 'asc' } });
    const prepare = async o => { for (const v of await parts(o)) { let version = v.version; for (const status of ['ACCEPTED', 'PREPARING', 'READY']) version = (await L.ok(L.merchantOf(v.branchId), `/vendor-orders/${v.id}/status`, 'PATCH', { status, expectedVersion: version, reason: 'Synthetic' })).version; } };
    const pay = async (r, v) => {
      const paid = await L.ok(r, `/live/rider/vendor-orders/${v.id}/payment`, 'POST', { amountPiasters: v.itemTotalPiasters, evidenceReference: 'receipt-r' });
      await L.ok(L.merchantOf(v.branchId), `/live/vendor-orders/${v.id}/answer`, 'POST', { entryId: paid.entryId, answer: 'CONFIRMED' });
    };

    // One real order over shops 0 (1000 piasters, section «مشروبات») and 1 (1001, no section), delivered.
    delivered = await place(2); rider = await L.rider();
    await prepare(delivered); await L.assign(delivered, rider);
    for (const v of await parts(delivered)) {
      await pay(rider, v);
      await L.ok(L.merchantOf(v.branchId), `/live/vendor-orders/${v.id}/handover`, 'POST', { expectedVersion: (await L.db.vendorOrder.findUniqueOrThrow({ where: { id: v.id } })).version });
    }
    const order = await L.db.order.findUniqueOrThrow({ where: { id: delivered.id } });
    fee = order.deliveryFeePiasters; commission = order.commissionPiasters;
    await L.ok(rider, `/live/rider/orders/${delivered.id}/delivery`, 'POST', { goodsPiasters: 2001, feePiasters: fee });

    // A return on shop 0's part: shown apart, never subtracted from the sales.
    const [a] = await parts(delivered), line = await L.db.orderItem.findFirstOrThrow({ where: { vendorOrderId: a.id } });
    await L.ok(delivered.customer, `/live/orders/${delivered.id}/returns`, 'POST', { vendorOrderId: a.id, items: [{ orderItemId: line.id, qty: 1 }], reason: 'DAMAGED' });

    // Shop 2: paid, then cancelled and refunded to another Rider: a refund row, and no sale.
    const cancelled = await place(1, 2); refundRider = await L.rider();
    await prepare(cancelled); await L.assign(cancelled, refundRider);
    const [c] = await parts(cancelled); await pay(refundRider, c);
    await L.ok(L.admin, `/live/orders/${cancelled.id}/cancel`, 'POST', { reason: 'Synthetic change of mind' });
    const refund = await L.ok(refundRider, `/live/rider/vendor-orders/${c.id}/refund`, 'POST', {});
    await L.ok(L.merchantOf(c.branchId), `/live/vendor-orders/${c.id}/answer`, 'POST', { entryId: refund.entryId, answer: 'CONFIRMED' });
  }, { timeout: 240_000 });
  after(async () => { await L?.close(); for (const n of names) if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; });

  it('gives the shop its own branches only, by category, product and branch, with returns and refunds apart', async () => {
    const day = today(), shop = L.merchants[0];
    const r = await L.ok(shop, `/merchant/sales-report?from=${day}&to=${day}`);
    assert.deepEqual(r.branches.map(b => b.branchId), [L.branches[0].id]);
    assert.deepEqual(r.totals, { orders: 1, units: 1, goodsPiasters: 1000 }, 'the return does not change the sales');
    assert.deepEqual(r.categories, [{ category: 'مشروبات', orders: 1, units: 1, goodsPiasters: 1000 }]);
    assert.deepEqual(r.products.map(p => [p.name, p.goodsPiasters]), [['Synthetic product 0', 1000]]);
    assert.deepEqual(r.returns.requested, { cases: 1, goodsPiasters: 1000 });
    assert.deepEqual(r.refunds, { rows: 0, refundedPiasters: 0 }, 'shop 2 refund is not shop 0');
    assert.equal(r.delivery, undefined);
    const json = JSON.stringify(r);
    for (const leak of ['commission', 'deliveryFee', 'Synthetic product 1', L.branches[1].id, delivered.id, 'Synthetic report destination']) assert.ok(!json.includes(leak), `leaks ${leak}`);
    const third = await L.ok(L.merchants[2], `/merchant/sales-report?from=${day}&to=${day}`);
    assert.deepEqual([third.totals.orders, third.refunds], [0, { rows: 1, refundedPiasters: 1002 }], 'a cancelled order is no sale; its refund is listed apart');
    assert.equal((await L.ok(shop, `/merchant/sales-report?from=${day}&to=${day}&mode=SANDBOX`)).totals.orders, 0, 'real and test never mixed');
  });

  it('gives region staff every branch, the delivery fees and the commission as separate totals', async () => {
    const day = today();
    for (const actor of [L.admin, finance]) {
      const r = await L.ok(actor, `/admin/regions/${L.region.id}/sales-report?from=${day}&to=${day}`);
      assert.equal(r.regionId, L.region.id);
      assert.deepEqual(r.totals, { orders: 2, units: 2, goodsPiasters: 2001 });
      assert.deepEqual(r.branches.map(b => [b.branchId, b.goodsPiasters]), L.branches.map((b, i) => [b.id, [1000, 1001, 0][i]]).sort((x, y) => x[0] < y[0] ? -1 : 1));
      assert.deepEqual(r.categories, [{ category: '', orders: 1, units: 1, goodsPiasters: 1001 }, { category: 'مشروبات', orders: 1, units: 1, goodsPiasters: 1000 }]);
      assert.deepEqual(r.delivery, { orders: 1, deliveryFeesPiasters: fee, commissionPiasters: commission }, 'fees and commission never added to goods');
      assert.deepEqual(r.refunds, { rows: 1, refundedPiasters: 1002 });
      assert.equal(r.returns.requested.cases, 1);
    }
    const one = await L.ok(L.admin, `/admin/regions/${L.region.id}/sales-report?from=${day}&to=${day}&branchId=${L.branches[1].id}`);
    assert.deepEqual([one.totals.goodsPiasters, one.delivery], [1001, null], 'a whole order fee is not split between shops');
    const sandbox = await L.ok(L.admin, `/admin/regions/${L.region.id}/sales-report?from=${day}&to=${day}&mode=SANDBOX`);
    assert.deepEqual([sandbox.totals.orders, sandbox.delivery.orders], [0, 0]);
  });

  it('keeps the fee and the commission of a delivered order whose customer reports a problem', async () => {
    const day = today(), read = () => L.ok(finance, `/admin/regions/${L.region.id}/sales-report?from=${day}&to=${day}`), before = await read();
    assert.equal(before.delivery.orders, 1);
    await L.ok(delivered.customer, `/live/orders/${delivered.id}/receipt`, 'POST', { answer: 'DISPUTED', note: 'Synthetic: one box is open' });
    assert.equal((await L.db.order.findUniqueOrThrow({ where: { id: delivered.id } })).status, 'DISPUTED');
    const after = await read();
    assert.deepEqual([after.delivery, after.totals], [before.delivery, before.totals], 'a dispute moves no money');
  });

  it('refuses staff of other regions, other roles, foreign branches and bad periods', async () => {
    const day = today(), q = `from=${day}&to=${day}`, path = `/admin/regions/${L.region.id}/sales-report?${q}`;
    for (const actor of [L.support, L.merchants[0], rider, await L.user('CUSTOMER')]) assert.equal((await L.api(actor, path)).status, 403);
    const outsider = await L.user('ADMIN');
    assert.equal((await L.api(outsider, path)).status, 404, 'an admin of another region');
    const other = await L.db.region.create({ data: { slug: `other-${Date.now()}`, name: 'Synthetic other region' } });
    await L.db.regionMembership.create({ data: { userId: outsider.id, regionId: other.id } });
    const theirs = await L.ok(outsider, `/admin/regions/${other.id}/sales-report?${q}`);
    assert.deepEqual([theirs.totals.orders, theirs.branches], [0, []]);
    assert.equal((await L.api(outsider, `/admin/regions/${other.id}/sales-report?${q}&branchId=${L.branches[0].id}`)).status, 404, 'a branch of another region');
    const sup = await L.user('SUPER_ADMIN');
    assert.equal((await L.ok(sup, path)).totals.goodsPiasters, 2001, 'super admin sees any region');
    for (const bad of ['from=2026-02-30&to=2026-03-01', 'from=2026-01-01&to=2026-12-31', `${q}&mode=REAL`]) assert.equal((await L.api(L.admin, `/admin/regions/${L.region.id}/sales-report?${bad}`)).status, 400, bad);
  });

  it('sums the Rider statement the screens and the downloads show, for the Rider and staff only', async () => {
    const mine = await L.ok(rider, '/live/rider/statement');
    assert.deepEqual(mine.summary, { trips: 1, goodsCollectedPiasters: 2001, feesCollectedPiasters: fee, cashCollectedPiasters: 2001 + fee, goodsPaidToShopsPiasters: 2001, goodsRefundedByShopsPiasters: 0, commissionAccruedPiasters: commission, commissionPaidPiasters: 0,
      refusalsReimbursedPiasters: 0, faultChargesPiasters: 0, chargesPaidPiasters: 0 });
    const staff = await L.ok(finance, `/live/riders/${rider.profileId}/statement`);
    assert.deepEqual(staff.summary, mine.summary);
    const other = await L.ok(refundRider, '/live/rider/statement');
    assert.deepEqual([other.summary.trips, other.summary.goodsPaidToShopsPiasters, other.summary.goodsRefundedByShopsPiasters], [0, 1002, 1002]);
    assert.equal((await L.api(refundRider, `/live/riders/${rider.profileId}/statement`)).status, 403, 'a Rider never reads another Rider');
    assert.equal((await L.api(L.merchants[0], `/live/riders/${rider.profileId}/statement`)).status, 403);
  });

  it('shows the recorded backups and drills to administrators only, and is late without a recent one', async () => {
    const empty = await L.ok(L.admin, '/admin/backups');
    assert.deepEqual([empty.lastSuccess, empty.late, empty.backups, empty.drills, empty.lastOffsiteCopyAt], [null, null, [], [], null]);
    const hours = h => new Date(Date.now() - h * 3_600_000);
    await L.db.backupRun.create({ data: { kind: 'BASE_BACKUP', ok: true, at: hours(30), name: '20261210T010000Z', bytes: 123456789n, seconds: 42 } });
    assert.equal((await L.ok(L.admin, '/admin/backups')).late, true, 'older than 26 hours');
    await L.db.backupRun.create({ data: { kind: 'BASE_BACKUP', ok: false, at: hours(2), name: '20261211T230000Z', seconds: 3 } });
    await L.db.backupRun.create({ data: { kind: 'BASE_BACKUP', ok: true, at: hours(1), name: '20261212T000000Z', bytes: 2000n, seconds: 5 } });
    await L.db.backupRun.create({ data: { kind: 'RESTORE_DRILL', ok: true, at: hours(0.5), name: '20261212T000000Z', seconds: 61, detail: { migrations: 150, counts: { User: 12, Order: 3 }, expectationMet: true, path: '/backups/base/x', password: 'never' } } });
    const s = await L.ok(L.admin, '/admin/backups');
    assert.equal(s.late, false);
    assert.deepEqual([s.lastSuccess.name, s.lastSuccess.bytes, s.lastFailure.name, s.backups.length, s.backups[0].offsite], ['20261212T000000Z', 2000, '20261211T230000Z', 3, false]);
    assert.deepEqual([s.drills[0].ok, s.drills[0].migrations, s.drills[0].counts, s.drills[0].expectationMet], [true, 150, { User: 12, Order: 3 }, true]);
    assert.doesNotMatch(JSON.stringify(s), /\/backups|never|password/, 'nothing but the known fields');
    const health = await L.ok(L.admin, '/admin/health');
    assert.equal(health.backups.late, false); assert.ok(health.backups.lastSuccessAt && health.backups.lastDrillAt);
    for (const actor of [L.support, finance, L.merchants[0], rider]) assert.equal((await L.api(actor, '/admin/backups')).status, 403);
    // The table itself refuses a path for a name, a negative size, a list as detail, and the same event twice.
    await assert.rejects(L.db.backupRun.create({ data: { kind: 'BASE_BACKUP', ok: true, at: new Date(), name: '/backups/base/20261212T000000Z' } }));
    await assert.rejects(L.db.backupRun.create({ data: { kind: 'BASE_BACKUP', ok: true, at: new Date(), bytes: -1n } }));
    await assert.rejects(L.db.backupRun.create({ data: { kind: 'RESTORE_DRILL', ok: true, at: new Date(), detail: [1] } }));
    await assert.rejects(L.db.backupRun.create({ data: { kind: 'OTHER', ok: true, at: new Date() } }));
    await assert.rejects(L.db.backupRun.create({ data: { kind: 'BASE_BACKUP', ok: true, at: new Date(s.lastSuccess.at) } }), 'one row per event');
  });
});
