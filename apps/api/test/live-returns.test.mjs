import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { RoadRouting } from '../dist/logistics/routing.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// Returns after delivery on real orders: some lines of one shop part, approved by staff, received by the shop, restocked
// once and only when the shop says so. Receiving the goods writes no money row; the shop's refund to the customer is a
// separate step (owner decision D4, test/money-gaps.test.mjs).
const rules = { LIVE_COD_MAX_ORDER_PIASTERS: '1000000', LIVE_COD_MAX_OPEN_ORDERS: '5', LIVE_COD_SHOP_ACCEPT_MINUTES: '10', LIVE_COD_WEEK_START: '6' };
const names = ['LIVE_COD_REGIONS', 'LOGISTICS_DISPATCH_ENABLED', 'LIVE_RETURN_WINDOW_HOURS', 'LIVE_COD_COMMISSION_DUE_DAYS', ...Object.keys(rules)];
let L; const saved = {};

describe('Real orders after delivery: returns, reports, overdue commission', { concurrency: false }, () => {
  before(async () => {
    for (const n of names) saved[n] = process.env[n];
    L = await openRecoveryLab({ vendors: 2 });
    L.app.get(RoadRouting).provider = { matrix: async (points, vehicle) => { const seconds = points.map(a => points.map(b => a.lat === b.lat && a.lng === b.lng ? 0 : 120)); return { seconds, meters: seconds.map(r => r.map(n => n * 8)), provider: 'test-roads', profile: `osrm-${vehicle.toLowerCase()}`, isMock: false, obtainedAt: Date.now() }; } };
    Object.assign(process.env, { LOGISTICS_DISPATCH_ENABLED: 'true', LIVE_COD_REGIONS: L.region.id }, rules);
    delete process.env.LIVE_RETURN_WINDOW_HOURS;
  }, { timeout: 180_000 });
  after(async () => { await L?.close(); for (const n of names) if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; });

  /** A real two-shop order, delivered, with two units of each product. */
  async function placed() {
    const customer = await L.user('CUSTOMER');
    let c = await L.ok(customer, '/cart', 'POST', { regionId: L.region.id });
    for (const p of L.products.slice(0, 2)) c = await L.ok(customer, `/cart/items/${p.id}`, 'PUT', { qty: 2, expectedVersion: c.version });
    const quote = await L.ok(customer, '/quotes', 'POST', { cartVersion: c.version, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic real destination', destinationLat: 27.009, destinationLng: 31.009, locationConsent: true });
    const o = await L.ok(customer, '/live/orders', 'POST', { cartVersion: c.version, quoteId: quote.id });
    for (const v of await L.db.vendorOrder.findMany({ where: { orderId: o.id }, orderBy: { id: 'asc' } })) {
      let version = v.version;
      for (const status of ['ACCEPTED', 'PREPARING', 'READY']) version = (await L.ok(L.merchantOf(v.branchId), `/vendor-orders/${v.id}/status`, 'PATCH', { status, expectedVersion: version, reason: 'Synthetic preparation' })).version;
    }
    return { ...o, customer };
  }
  async function delivered(r = null) {
    const o = await placed(), customer = o.customer;
    r ??= await L.rider();
    await L.assign(o, r);
    for (const v of await L.db.vendorOrder.findMany({ where: { orderId: o.id }, orderBy: { id: 'asc' } })) {
      const paid = await L.ok(r, `/live/rider/vendor-orders/${v.id}/payment`, 'POST', { amountPiasters: v.itemTotalPiasters });
      await L.ok(L.merchantOf(v.branchId), `/live/vendor-orders/${v.id}/answer`, 'POST', { entryId: paid.entryId, answer: 'CONFIRMED' });
      const now = await L.db.vendorOrder.findUniqueOrThrow({ where: { id: v.id } });
      await L.ok(L.merchantOf(v.branchId), `/live/vendor-orders/${v.id}/handover`, 'POST', { expectedVersion: now.version });
    }
    const parts = await L.db.vendorOrder.findMany({ where: { orderId: o.id }, orderBy: { id: 'asc' }, include: { items: true } });
    const order = await L.db.order.findUniqueOrThrow({ where: { id: o.id } });
    await L.ok(r, `/live/rider/orders/${o.id}/delivery`, 'POST', { goodsPiasters: parts.reduce((s, v) => s + v.itemTotalPiasters, 0), feePiasters: order.deliveryFeePiasters });
    return { id: o.id, customer, rider: r, parts };
  }

  it('stays closed until the owner sets the window; a pharmacy-free shop part can then be asked back in part', async () => {
    const o = await delivered(), [a] = o.parts, line = a.items[0];
    const closed = await L.ok(o.customer, `/live/orders/${o.id}/returns`);
    assert.equal(closed.windowHours, null); assert.ok(closed.shops.every(s => s.hold === 'RETURNS_CLOSED'));
    assert.equal((await L.ok(o.customer, '/live/customer/orders')).find(x => x.id === o.id).returnsOpen, false);
    assert.equal((await L.api(o.customer, `/live/orders/${o.id}/returns`, 'POST', { vendorOrderId: a.id, items: [{ orderItemId: line.id, qty: 1 }], reason: 'DAMAGED' })).status, 503);

    process.env.LIVE_RETURN_WINDOW_HOURS = '48';
    assert.equal((await L.ok(o.customer, '/live/customer/orders')).find(x => x.id === o.id).returnsOpen, true);
    const options = await L.ok(o.customer, `/live/orders/${o.id}/returns`);
    assert.equal(options.shops[0].hold, null); assert.equal(options.shops[0].items[0].returnableQty, 2);
    assert.equal((await L.api(o.customer, `/live/orders/${o.id}/returns`, 'POST', { vendorOrderId: a.id, items: [{ orderItemId: line.id, qty: 3 }], reason: 'DAMAGED' })).status, 400, 'more than was bought');
    assert.equal((await L.api(await L.user('CUSTOMER'), `/live/orders/${o.id}/returns`, 'POST', { vendorOrderId: a.id, items: [{ orderItemId: line.id, qty: 1 }], reason: 'DAMAGED' })).status, 404, 'a stranger');
    const asked = await L.ok(o.customer, `/live/orders/${o.id}/returns`, 'POST', { vendorOrderId: a.id, items: [{ orderItemId: line.id, qty: 1 }], reason: 'WRONG_ITEM' });
    assert.equal(asked.state, 'REQUESTED'); assert.equal(asked.goodsPiasters, line.unitPricePiasters); assert.deepEqual([asked.refundPolicy, asked.refundState], ['SHOP_REFUNDS_GOODS_FEE_KEPT', 'AFTER_GOODS_BACK'], 'D4: the shop refunds the goods (test/money-gaps.test.mjs)');
    assert.equal((await L.api(o.customer, `/live/orders/${o.id}/returns`, 'POST', { vendorOrderId: a.id, items: [{ orderItemId: line.id, qty: 1 }], reason: 'WRONG_ITEM' })).status, 409, 'one open return per shop part');

    // Staff of the region decide, with a note; the shop cannot decide, another region cannot see it.
    const shop = L.merchantOf(a.branchId), support = L.support;
    assert.equal((await L.api(shop, `/live/returns/${asked.id}/decision`, 'POST', { approve: true, note: 'x', expectedVersion: 1 })).status, 403);
    assert.equal((await L.api(shop, `/live/returns/${asked.id}/received`, 'POST', { expectedVersion: 1, restock: true })).status, 409, 'not before approval');
    assert.ok((await L.ok(support, `/live/regions/${L.region.id}/returns`)).some(c => c.id === asked.id));
    const approved = await L.ok(support, `/live/returns/${asked.id}/decision`, 'POST', { approve: true, note: 'Synthetic: wrong item confirmed by phone', expectedVersion: 1 });
    assert.equal(approved.state, 'APPROVED');
    assert.equal((await L.api(support, `/live/returns/${asked.id}/decision`, 'POST', { approve: false, note: 'again', expectedVersion: 1 })).status, 409);

    // The shop has the goods back: restocked once, even when the confirmation is sent twice.
    assert.ok((await L.ok(shop, '/live/merchant/returns')).some(c => c.id === asked.id));
    assert.equal((await L.api(L.merchantOf(o.parts[1].branchId), `/live/returns/${asked.id}/received`, 'POST', { expectedVersion: 2, restock: true })).status, 404, 'another shop');
    const stock = async () => (await L.db.product.findUniqueOrThrow({ where: { id: line.productId } })).stockQuantity;
    const before = await stock();
    const key = 'return-received-1';
    const done = await L.ok(shop, `/live/returns/${asked.id}/received`, 'POST', { expectedVersion: 2, restock: true }, key);
    assert.deepEqual(await L.ok(shop, `/live/returns/${asked.id}/received`, 'POST', { expectedVersion: 2, restock: true }, key), done, 'a double tap replays');
    assert.equal(await stock(), before + 1);
    assert.equal(done.state, 'RECEIVED'); assert.deepEqual(done.events.map(e => e.state), ['REQUESTED', 'APPROVED', 'RECEIVED']);

    // The other unit of the line can still be asked back; nothing booked any money.
    assert.equal((await L.ok(o.customer, `/live/orders/${o.id}/returns`)).shops[0].items[0].returnableQty, 1);
    assert.equal(await L.db.cashLedgerEntry.count({ where: { orderId: o.id, kind: { in: ['MERCHANT_GOODS_REFUND', 'REVERSAL'] } } }), 0);
  });

  it('keeps the rules in the database: no skipped step, no changed goods, no deleted history', async () => {
    process.env.LIVE_RETURN_WINDOW_HOURS = '48';
    const o = await delivered(), [, b] = o.parts;
    const asked = await L.ok(o.customer, `/live/orders/${o.id}/returns`, 'POST', { vendorOrderId: b.id, items: [{ orderItemId: b.items[0].id, qty: 2 }], reason: 'DAMAGED' });
    await assert.rejects(L.db.liveReturnCase.update({ where: { id: asked.id }, data: { state: 'RECEIVED', version: 2 } }), /Invalid return case step/);
    await assert.rejects(L.db.liveReturnCase.update({ where: { id: asked.id }, data: { goodsPiasters: 1 } }), /keeps its order/);
    await assert.rejects(L.db.liveReturnEvent.deleteMany({ where: { caseId: asked.id } }));
    // Refused: the units can be asked again.
    const support = L.support;
    await L.ok(support, `/live/returns/${asked.id}/decision`, 'POST', { approve: false, note: 'Synthetic: photos show no damage', expectedVersion: 1 });
    assert.equal((await L.ok(o.customer, `/live/orders/${o.id}/returns`)).shops[1].items[0].returnableQty, 2);
  });

  it('closes the window after the set hours, counted from the delivery', async () => {
    process.env.LIVE_RETURN_WINDOW_HOURS = '1';
    const o = await delivered(), [a] = o.parts;
    // Move the delivery two hours back, as the reviews test does (the ledger refuses an edit otherwise).
    await L.db.$transaction([L.db.$executeRawUnsafe('ALTER TABLE "CashLedgerEntry" DISABLE TRIGGER USER'), L.db.$executeRaw`UPDATE "CashLedgerEntry" SET "occurredAt" = now() - interval '2 hours' WHERE "orderId" = ${o.id}`, L.db.$executeRawUnsafe('ALTER TABLE "CashLedgerEntry" ENABLE TRIGGER USER')]);
    assert.equal((await L.ok(o.customer, `/live/orders/${o.id}/returns`)).shops[0].hold, 'WINDOW_CLOSED');
    assert.equal((await L.api(o.customer, `/live/orders/${o.id}/returns`, 'POST', { vendorOrderId: a.id, items: [{ orderItemId: a.items[0].id, qty: 1 }], reason: 'DAMAGED' })).status, 409);
  });
  it('reports the real ledger: the shop statement, the region totals and the accountant rows, each in its own scope', async () => {
    const o = await delivered(), [a, b] = o.parts;
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' }), q = `?from=${today}&to=${today}`;
    const shop = await L.ok(L.merchantOf(a.branchId), `/live/merchant/statement${q}`);
    assert.ok(shop.rows.every(r => r.branchId === a.branchId), 'only its own branch');
    assert.ok(shop.rows.some(r => r.vendorOrderId === a.id && r.kind === 'MERCHANT_GOODS_PAYMENT' && r.answer === 'CONFIRMED'));
    assert.ok(shop.branches.find(x => x.branchId === a.branchId).paidPiasters >= a.itemTotalPiasters);
    assert.equal((await L.api(L.merchantOf(a.branchId), `/live/regions/${L.region.id}/report${q}`)).status, 403, 'a shop is not finance');
    const finance = await L.user('FINANCE');
    assert.equal((await L.api(finance, `/live/regions/${L.region.id}/report${q}`)).status, 404, 'finance of another region');
    const report = await L.ok(L.admin, `/live/regions/${L.region.id}/report${q}`);
    assert.ok(report.totals.CUSTOMER_GOODS_COLLECTION >= a.itemTotalPiasters + b.itemTotalPiasters);
    assert.ok(report.days.every(d => d.day === today));
    assert.equal((await L.api(L.admin, `/live/regions/${L.region.id}/report?from=2026-01-01&to=2026-12-31`)).status, 400, 'at most 92 days');
    for (const days of ['from=2026-02-30&to=2026-03-01', 'from=2026-02-01&to=2026-02-30', 'from=0000-01-01&to=0000-01-02']) {
      for (const path of [`/live/regions/${L.region.id}/report`, `/live/regions/${L.region.id}/ledger`]) assert.equal((await L.api(L.admin, `${path}?${days}`)).status, 400, `${path} ${days}`);
      assert.equal((await L.api(L.merchantOf(a.branchId), `/live/merchant/statement?${days}`)).status, 400, `shop statement ${days}`);
    }
    const ledger = await L.ok(L.admin, `/live/regions/${L.region.id}/ledger${q}`);
    assert.ok(ledger.rows.some(r => r.orderId === o.id && r.kind === 'CUSTOMER_FEE_COLLECTION'));
    assert.equal(ledger.truncated, false);
    assert.ok(await L.db.auditLog.count({ where: { actorId: L.admin.id, action: 'LIVE_LEDGER_EXPORTED' } }) >= 1, 'every export is audited');
  });
  it('stops new offers to a Rider whose commission is overdue, only when the owner set the due days', async () => {
    const r = await L.rider(), first = await delivered(r);
    const owed = (await L.db.order.findUniqueOrThrow({ where: { id: first.id } })).commissionPiasters;
    assert.ok(owed > 0, 'the synthetic tariff charges commission');
    await L.db.$transaction([L.db.$executeRawUnsafe('ALTER TABLE "CashLedgerEntry" DISABLE TRIGGER USER'), L.db.$executeRaw`UPDATE "CashLedgerEntry" SET "occurredAt" = now() - interval '3 days' WHERE "orderId" = ${first.id}`, L.db.$executeRawUnsafe('ALTER TABLE "CashLedgerEntry" ENABLE TRIGGER USER')]);
    const statement = async () => (await L.ok(r, '/live/rider/statement')).commissionDue;
    delete process.env.LIVE_COD_COMMISSION_DUE_DAYS;
    assert.equal((await statement()).overdue, false, 'unset: nothing is ever overdue');
    process.env.LIVE_COD_COMMISSION_DUE_DAYS = '1';
    assert.equal((await statement()).overdue, true);
    const next = await placed();
    const job = await L.ok(L.admin, `/admin/dispatch/orders/${next.id}/match`, 'POST', { reason: 'Synthetic matching' });
    assert.ok(!job.offers.some(v => v.riderId === r.profileId && v.state === 'OFFERED'), 'no automatic offer');
    const manual = await L.api(L.admin, `/admin/dispatch/jobs/${job.id}/manual-assign`, 'POST', { riderId: r.profileId, reason: 'Synthetic manual offer', expectedVersion: job.version });
    assert.equal(manual.status, 409); assert.match(manual.body.message, /Commission overdue/);
    // Finance records the payment: the Rider gets offers again, before the second confirmation.
    await L.ok(L.admin, `/live/riders/${r.profileId}/commission-payments`, 'POST', { amountPiasters: owed, evidenceReference: 'synthetic-receipt' });
    assert.equal((await statement()).overdue, false);
    await L.assign(next, r);
    delete process.env.LIVE_COD_COMMISSION_DUE_DAYS;
  });
});
