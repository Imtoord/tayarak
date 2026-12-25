import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { RoadRouting } from '../dist/logistics/routing.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// Money after delivery (docs/production/LEDGER.md, "Refunds, Rider fault and refused purchases"; owner decisions D4 and
// D19): the shop's refund of an accepted return, the delivery fee back to the customer when the Rider was at fault, and
// the platform paying a Rider back for goods a customer refused. Synthetic people, shops, roads and receipt photo only;
// no payment provider and no real cash.
const rules = { LIVE_COD_MAX_ORDER_PIASTERS: '1000000', LIVE_COD_MAX_OPEN_ORDERS: '5', LIVE_COD_SHOP_ACCEPT_MINUTES: '10', LIVE_COD_WEEK_START: '6' };
const names = ['LIVE_COD_REGIONS', 'LOGISTICS_DISPATCH_ENABLED', 'LIVE_RETURN_WINDOW_HOURS', 'LIVE_COD_COMMISSION_DUE_DAYS', 'ANYTHING_ORDERS_REGIONS', 'ANYTHING_MAX_GOODS_PIASTERS', 'ANYTHING_UNPINNED_ROUTE_METERS', ...Object.keys(rules)];
const receiptPhoto = readFileSync(new URL('../scripts/demo-pictures/box.jpg', import.meta.url));
let L, base, finance, finance2; const saved = {};

const position = async rider => Object.fromEntries(Object.entries((await L.db.$queryRaw`SELECT * FROM tayarak_cash_ledger_rider_position(${rider.profileId})`)[0]).map(([k, v]) => [k, Number(v)]));
const rows = (where) => L.db.cashLedgerEntry.findMany({ where, orderBy: { recordedAt: 'asc' } });
const audits = (action, entityId) => L.db.auditLog.count({ where: { action, entityId } });

describe('Money after delivery: return refunds, Rider fault, refused purchases', { concurrency: false }, () => {
  before(async () => {
    for (const n of names) saved[n] = process.env[n];
    L = await openRecoveryLab({ vendors: 2 });
    base = await L.app.getUrl();
    L.app.get(RoadRouting).provider = { matrix: async (points, vehicle) => { const seconds = points.map(a => points.map(b => a.lat === b.lat && a.lng === b.lng ? 0 : 120)); return { seconds, meters: seconds.map(r => r.map(n => n * 8)), provider: 'test-roads', profile: `osrm-${vehicle.toLowerCase()}`, isMock: false, obtainedAt: Date.now() }; } };
    Object.assign(process.env, { LOGISTICS_DISPATCH_ENABLED: 'true', LIVE_COD_REGIONS: L.region.id, LIVE_RETURN_WINDOW_HOURS: '48', ANYTHING_ORDERS_REGIONS: L.region.id, ANYTHING_MAX_GOODS_PIASTERS: '200000', ANYTHING_UNPINNED_ROUTE_METERS: '' }, rules);
    delete process.env.LIVE_COD_COMMISSION_DUE_DAYS;
    finance = await L.user('FINANCE'); finance2 = await L.user('FINANCE');
    for (const f of [finance, finance2]) await L.db.regionMembership.create({ data: { userId: f.id, regionId: L.region.id } });
  }, { timeout: 180_000 });
  after(async () => { await L?.close(); for (const n of names) if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; });

  /** A real two-shop order, delivered by `r`, with two units of each product. */
  async function delivered(r = null, { answered = true } = {}) {
    const customer = await L.user('CUSTOMER');
    let c = await L.ok(customer, '/cart', 'POST', { regionId: L.region.id });
    for (const p of L.products.slice(0, 2)) c = await L.ok(customer, `/cart/items/${p.id}`, 'PUT', { qty: 2, expectedVersion: c.version });
    const quote = await L.ok(customer, '/quotes', 'POST', { cartVersion: c.version, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic real destination', destinationLat: 27.009, destinationLng: 31.009, locationConsent: true });
    const o = await L.ok(customer, '/live/orders', 'POST', { cartVersion: c.version, quoteId: quote.id });
    for (const v of await L.db.vendorOrder.findMany({ where: { orderId: o.id }, orderBy: { id: 'asc' } })) {
      let version = v.version;
      for (const status of ['ACCEPTED', 'PREPARING', 'READY']) version = (await L.ok(L.merchantOf(v.branchId), `/vendor-orders/${v.id}/status`, 'PATCH', { status, expectedVersion: version, reason: 'Synthetic preparation' })).version;
    }
    r ??= await L.rider();
    await L.assign(o, r);
    for (const v of await L.db.vendorOrder.findMany({ where: { orderId: o.id }, orderBy: { id: 'asc' } })) {
      const paid = await L.ok(r, `/live/rider/vendor-orders/${v.id}/payment`, 'POST', { amountPiasters: v.itemTotalPiasters });
      if (answered) await L.ok(L.merchantOf(v.branchId), `/live/vendor-orders/${v.id}/answer`, 'POST', { entryId: paid.entryId, answer: 'CONFIRMED' });
      const now = await L.db.vendorOrder.findUniqueOrThrow({ where: { id: v.id } });
      await L.ok(L.merchantOf(v.branchId), `/live/vendor-orders/${v.id}/handover`, 'POST', { expectedVersion: now.version });
    }
    const parts = await L.db.vendorOrder.findMany({ where: { orderId: o.id }, orderBy: { id: 'asc' }, include: { items: true } });
    const order = await L.db.order.findUniqueOrThrow({ where: { id: o.id } });
    await L.ok(r, `/live/rider/orders/${o.id}/delivery`, 'POST', { goodsPiasters: parts.reduce((s, v) => s + v.itemTotalPiasters, 0), feePiasters: order.deliveryFeePiasters });
    return { id: o.id, customer, rider: r, parts, fee: order.deliveryFeePiasters, commission: order.commissionPiasters };
  }

  it('D4: the shop refunds the goods of an accepted return, the customer confirms, the fee and the Rider\'s cash stay', async () => {
    const o = await delivered(), [a, b] = o.parts, line = a.items[0], shop = L.merchantOf(a.branchId);
    const asked = await L.ok(o.customer, `/live/orders/${o.id}/returns`, 'POST', { vendorOrderId: a.id, items: [{ orderItemId: line.id, qty: 2 }], reason: 'DAMAGED' });
    assert.deepEqual([asked.refundPolicy, asked.refundState, asked.refund], ['SHOP_REFUNDS_GOODS_FEE_KEPT', 'AFTER_GOODS_BACK', null]);
    await L.ok(L.support, `/live/returns/${asked.id}/decision`, 'POST', { approve: true, note: 'Synthetic: damage seen in photos', expectedVersion: 1 });
    const goods = asked.goodsPiasters;
    assert.equal((await L.api(shop, `/live/returns/${asked.id}/refund`, 'POST', { amountPiasters: goods })).status, 409, 'not before the shop has the goods back');
    const back = await L.ok(shop, `/live/returns/${asked.id}/received`, 'POST', { expectedVersion: 2, restock: false });
    assert.equal(back.refundState, 'SHOP_TO_REFUND');
    assert.ok((await L.ok(shop, '/live/merchant/returns')).some(c => c.id === asked.id), 'the shop still sees what it owes');

    const before = await position(o.rider);
    assert.equal((await L.api(shop, `/live/returns/${asked.id}/refund`, 'POST', { amountPiasters: goods - 1 })).status, 409, 'never a different amount');
    assert.equal((await L.api(L.merchantOf(b.branchId), `/live/returns/${asked.id}/refund`, 'POST', { amountPiasters: goods })).status, 404, 'another shop');
    assert.equal((await L.api(o.customer, `/live/returns/${asked.id}/refund`, 'POST', { amountPiasters: goods })).status, 403, 'the customer does not record the shop\'s payment');
    const key = randomUUID();
    const refunded = await L.ok(shop, `/live/returns/${asked.id}/refund`, 'POST', { amountPiasters: goods, evidenceReference: 'shop-slip-7' }, key);
    assert.deepEqual(await L.ok(shop, `/live/returns/${asked.id}/refund`, 'POST', { amountPiasters: goods, evidenceReference: 'shop-slip-7' }, key), refunded, 'a double tap replays');
    assert.equal((await L.api(shop, `/live/returns/${asked.id}/refund`, 'POST', { amountPiasters: goods })).status, 409, 'recorded once');
    assert.equal(refunded.refundState, 'AWAITING_CUSTOMER');
    const [entry] = await rows({ liveReturnCaseId: asked.id });
    assert.deepEqual([entry.kind, entry.amountPiasters, entry.customerId, entry.vendorOrderId, entry.branchId, entry.riderId], ['SHOP_CUSTOMER_REFUND', goods, o.customer.id, a.id, a.branchId, o.rider.profileId]);
    assert.deepEqual(await position(o.rider), before, 'the shop\'s money to the customer is not the Rider\'s cash');
    assert.equal(await L.db.cashLedgerEntry.count({ where: { orderId: o.id, kind: { in: ['CUSTOMER_FEE_REFUND', 'RIDER_FAULT_CHARGE', 'REVERSAL'] } } }), 0, 'the fee is kept and commission untouched');
    assert.equal(await audits('LIVE_RETURN_REFUND_RECORDED', asked.id), 1);

    // Only the customer (or staff with written evidence) answers; never the shop that recorded it.
    assert.equal((await L.api(shop, `/live/ledger/${entry.id}/receiver-answer`, 'POST', { answer: 'CONFIRMED' })).status, 404);
    assert.equal((await L.api(await L.user('CUSTOMER'), `/live/ledger/${entry.id}/receiver-answer`, 'POST', { answer: 'CONFIRMED' })).status, 404, 'a stranger');
    assert.equal((await L.api(L.support, `/live/ledger/${entry.id}/receiver-answer`, 'POST', { answer: 'CONFIRMED' })).status, 400, 'staff need evidence');
    const mine = await L.ok(o.customer, '/live/customer/refunds');
    assert.deepEqual(mine.filter(x => x.id === entry.id).map(x => [x.kind, x.amountPiasters, x.answer]), [['SHOP_CUSTOMER_REFUND', goods, null]]);
    await L.ok(o.customer, `/live/ledger/${entry.id}/receiver-answer`, 'POST', { answer: 'CONFIRMED' });
    assert.equal((await L.api(o.customer, `/live/ledger/${entry.id}/receiver-answer`, 'POST', { answer: 'DISPUTED' })).status, 409, 'one answer');
    const options = await L.ok(o.customer, `/live/orders/${o.id}/returns`);
    assert.deepEqual([options.cases[0].refundState, options.cases[0].refund.answeredBy], ['CONFIRMED', 'CUSTOMER']);

    // The shop's statement shows it as its own line; the Rider's statement never lists it.
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
    const statement = await L.ok(shop, `/live/merchant/statement?from=${today}&to=${today}`);
    assert.ok(statement.branches.find(x => x.branchId === a.branchId).refundedToCustomersPiasters >= goods);
    assert.ok(!(await L.ok(o.rider, '/live/rider/statement')).rows.some(x => x.id === entry.id));
    const report = await L.ok(L.admin, `/live/regions/${L.region.id}/report?from=${today}&to=${today}`);
    assert.ok(report.totals.SHOP_CUSTOMER_REFUND >= goods && Object.values(report.totals).every(Number.isFinite), 'every kind totals, none NaN');
  });

  it('keeps the refund rules in the database whatever the API does', async () => {
    const o = await delivered(), [a] = o.parts, shop = L.merchantOf(a.branchId);
    const asked = await L.ok(o.customer, `/live/orders/${o.id}/returns`, 'POST', { vendorOrderId: a.id, items: [{ orderItemId: a.items[0].id, qty: 1 }], reason: 'WRONG_ITEM' });
    const data = { kind: 'SHOP_CUSTOMER_REFUND', amountPiasters: asked.goodsPiasters, riderId: o.rider.profileId, orderId: o.id, vendorOrderId: a.id, branchId: a.branchId, customerId: o.customer.id, liveReturnCaseId: asked.id, actorId: shop.id, actorRole: 'MERCHANT', occurredAt: new Date() };
    await assert.rejects(L.db.cashLedgerEntry.create({ data: { ...data, idempotencyKey: randomUUID() } }), /after it has the goods back/);
    await L.ok(L.support, `/live/returns/${asked.id}/decision`, 'POST', { approve: true, note: 'Synthetic', expectedVersion: 1 });
    await L.ok(shop, `/live/returns/${asked.id}/received`, 'POST', { expectedVersion: 2, restock: true });
    await assert.rejects(L.db.cashLedgerEntry.create({ data: { ...data, amountPiasters: data.amountPiasters + 1, idempotencyKey: randomUUID() } }), /value of the goods returned/);
    await assert.rejects(L.db.cashLedgerEntry.create({ data: { ...data, customerId: (await L.user('CUSTOMER')).id, idempotencyKey: randomUUID() } }), /customer/);
    await assert.rejects(L.db.cashLedgerEntry.create({ data: { ...data, liveReturnCaseId: null, idempotencyKey: randomUUID() } }), /parties_by_kind/);
    await assert.rejects(L.db.cashLedgerEntry.create({ data: { ...data, kind: 'MERCHANT_GOODS_REFUND', customerId: null, idempotencyKey: randomUUID() } }), /parties_by_kind/, 'old kinds name no return case');
    const row = await L.db.cashLedgerEntry.create({ data: { ...data, idempotencyKey: randomUUID() } });
    await assert.rejects(L.db.cashLedgerEntry.create({ data: { ...data, revision: 2, idempotencyKey: randomUUID() } }), /Only one live/);
    await assert.rejects(L.db.cashLedgerAcknowledgement.create({ data: { entryId: row.id, answer: 'CONFIRMED', actorId: L.merchantOf(o.parts[1].branchId).id, actorRole: 'MERCHANT', idempotencyKey: randomUUID() } }), /received the money/);
    await assert.rejects(L.db.cashLedgerAcknowledgement.create({ data: { entryId: row.id, answer: 'CONFIRMED', actorId: L.support.id, actorRole: 'SUPPORT', idempotencyKey: randomUUID() } }), /received the money/, 'staff without evidence');
    await assert.rejects(L.db.cashLedgerEntry.update({ where: { id: row.id }, data: { amountPiasters: 1 } }));
  });

  it('D4: a Rider at fault pays the fee back through the platform, once finance decides', async () => {
    const r = await L.rider(), o = await delivered(r);
    const before = await position(r);
    assert.equal((await L.api(L.merchantOf(o.parts[0].branchId), '/live/rider-faults', 'POST', { orderId: o.id, reason: 'x' })).status, 403, 'a shop is not staff');
    assert.equal((await L.api(L.support, '/live/rider-faults', 'POST', { orderId: o.id, anythingOrderId: o.id, reason: 'x' })).status, 400, 'one delivery');
    const key = randomUUID();
    const asked = await L.ok(L.support, '/live/rider-faults', 'POST', { orderId: o.id, reason: 'Synthetic: Rider damaged the box' }, key);
    assert.deepEqual(await L.ok(L.support, '/live/rider-faults', 'POST', { orderId: o.id, reason: 'Synthetic: Rider damaged the box' }, key), asked, 'replayed');
    assert.deepEqual([asked.state, asked.feePiasters, asked.riderId], ['REQUESTED', o.fee, r.profileId]);
    assert.equal((await L.api(finance, '/live/rider-faults', 'POST', { orderId: o.id, reason: 'again' })).status, 409, 'one open case');
    assert.equal((await L.api(finance, `/live/rider-faults/${asked.id}/fee-refund`, 'POST', { evidenceReference: 'x' })).status, 409, 'nothing goes back before a decision');
    assert.equal((await L.api(L.support, `/live/rider-faults/${asked.id}/decision`, 'POST', { approve: true, note: 'x' })).status, 403, 'support asks, finance decides');
    assert.ok((await L.ok(finance, `/live/regions/${L.region.id}/money-queue`)).faultsToDecide.some(f => f.id === asked.id));
    assert.deepEqual(await position(r), before, 'asking changes no money');
    const approved = await L.ok(finance, `/live/rider-faults/${asked.id}/decision`, 'POST', { approve: true, note: 'Synthetic: photos confirm' });
    assert.equal(approved.state, 'APPROVED'); assert.ok(approved.chargeEntryId);
    let p = await position(r);
    assert.deepEqual([p.fault_charges_piasters, p.charges_outstanding_piasters, p.net_cash_piasters, p.commission_outstanding_piasters], [o.fee, o.fee, before.net_cash_piasters, before.commission_outstanding_piasters], 'owed to the platform; no cash moved; commission untouched');
    assert.equal((await L.api(finance2, `/live/rider-faults/${asked.id}/decision`, 'POST', { approve: false, note: 'x' })).status, 409, 'decided once');

    // Finance pays the customer the fee back (with evidence); the customer confirms.
    assert.ok((await L.ok(finance, `/live/regions/${L.region.id}/money-queue`)).feeRefundsToPay.some(f => f.id === asked.id));
    const paid = await L.ok(finance2, `/live/rider-faults/${asked.id}/fee-refund`, 'POST', { evidenceReference: 'office-cash-11' });
    assert.equal(paid.feeRefund.amountPiasters, o.fee);
    assert.equal((await L.api(finance2, `/live/rider-faults/${asked.id}/fee-refund`, 'POST', { evidenceReference: 'office-cash-11b' })).status, 409, 'once');
    assert.deepEqual(await position(r), p, 'the platform\'s refund is not the Rider\'s cash');
    assert.equal((await L.api(finance2, `/live/ledger/${paid.feeRefund.entryId}/receiver-answer`, 'POST', { answer: 'CONFIRMED', note: 'I paid it' })).status, 403, 'not by who paid it');
    assert.deepEqual((await L.ok(o.customer, `/live/orders/${o.id}/returns`)).feeRefund, { entryId: paid.feeRefund.entryId, amountPiasters: o.fee, recordedAt: paid.feeRefund.recordedAt, answer: null }, 'the customer sees the fee coming back');
    await L.ok(L.support, `/live/ledger/${paid.feeRefund.entryId}/receiver-answer`, 'POST', { answer: 'CONFIRMED', note: 'Synthetic: customer confirmed by phone' });
    assert.equal((await L.ok(L.admin, `/live/regions/${L.region.id}/rider-faults`)).find(f => f.id === asked.id).feeRefund.answer, 'CONFIRMED');

    // The Rider pays the charge: never more than owed; recording it confirms it.
    assert.equal((await L.api(finance, `/live/riders/${r.profileId}/charge-payments`, 'POST', { amountPiasters: o.fee + 1, evidenceReference: 'x' })).status, 409);
    const charge = await L.ok(finance, `/live/riders/${r.profileId}/charge-payments`, 'POST', { amountPiasters: o.fee, evidenceReference: 'cash-box-3' });
    assert.equal(charge.answer, 'CONFIRMED'); assert.equal(await audits('RIDER_CHARGE_PAYMENT_CONFIRMED', charge.entryId), 1);
    assert.ok(!(await L.ok(finance, `/live/regions/${L.region.id}/money-queue`)).unconfirmedChargePayments.some(x => x.id === charge.entryId));
    assert.equal((await L.api(finance2, `/live/ledger/${charge.entryId}/answer`, 'POST', { answer: 'DISPUTED', note: 'x' })).status, 409, 'answered once');
    p = await position(r);
    assert.deepEqual([p.charges_outstanding_piasters, p.net_cash_piasters, p.commission_outstanding_piasters], [0, before.net_cash_piasters - o.fee, before.commission_outstanding_piasters], 'paid from the Rider\'s cash; never counted as commission');
    const statement = await L.ok(r, '/live/rider/statement');
    assert.deepEqual([statement.summary.faultChargesPiasters, statement.summary.chargesPaidPiasters], [o.fee, o.fee]);
    assert.ok(!statement.rows.some(x => x.kind === 'CUSTOMER_FEE_REFUND'));

    // The same finance member may ask and decide.
    const own = await delivered(r), mine = await L.ok(finance, '/live/rider-faults', 'POST', { orderId: own.id, reason: 'Synthetic: the Rider says so' });
    const decided = await L.ok(finance, `/live/rider-faults/${mine.id}/decision`, 'POST', { approve: true, note: 'Synthetic: alone in the office' });
    assert.deepEqual([decided.state, (await L.db.cashLedgerEntry.findUniqueOrThrow({ where: { id: decided.chargeEntryId } })).amountPiasters], ['APPROVED', own.fee]);

    // A refused fault changes nothing; a second fault on the same delivery is refused while the charge stands.
    assert.equal((await L.api(L.support, '/live/rider-faults', 'POST', { orderId: o.id, reason: 'again' })).status, 409);
    const other = await delivered(r), mark = await position(r);
    const second = await L.ok(finance, '/live/rider-faults', 'POST', { orderId: other.id, reason: 'Synthetic: customer says late' });
    const refused = await L.ok(finance, `/live/rider-faults/${second.id}/decision`, 'POST', { approve: false, note: 'Synthetic: on time per records' });
    assert.equal(refused.state, 'REFUSED');
    assert.deepEqual(await position(r), mark);
    assert.equal(await L.db.cashLedgerEntry.count({ where: { orderId: other.id, kind: { in: ['RIDER_FAULT_CHARGE', 'CUSTOMER_FEE_REFUND'] } } }), 0);
    assert.equal(await audits('RIDER_FAULT_REFUSED', second.id), 1);

    // The database refuses a charge with no open case, or a fee refund with no charge.
    const third = await delivered(r);
    const base = { riderId: r.profileId, orderId: third.id, amountPiasters: third.fee, actorId: L.admin.id, actorRole: 'ADMIN', occurredAt: new Date() };
    await assert.rejects(L.db.cashLedgerEntry.create({ data: { ...base, kind: 'RIDER_FAULT_CHARGE', idempotencyKey: randomUUID() } }), /open fault case/);
    await assert.rejects(L.db.cashLedgerEntry.create({ data: { ...base, kind: 'CUSTOMER_FEE_REFUND', customerId: third.customer.id, idempotencyKey: randomUUID() } }), /follows the fault charge/);
    const open = await L.ok(L.admin, '/live/rider-faults', 'POST', { orderId: third.id, reason: 'Synthetic' });
    await assert.rejects(L.db.cashLedgerEntry.create({ data: { ...base, amountPiasters: third.fee + 1, kind: 'RIDER_FAULT_CHARGE', idempotencyKey: randomUUID() } }), /open fault case/, 'only the fee of the case');
    await assert.rejects(L.db.riderFaultCase.update({ where: { id: open.id }, data: { decidedById: L.admin.id, decidedAt: new Date(), approved: true } }), /RiderFaultCase_valid/, 'an approval names its charge');
    await assert.rejects(L.db.riderFaultCase.delete({ where: { id: open.id } }), /kept/);
  });

  // ---- Corrections --------------------------------------------------------------------------------------------------------

  /** Finance undoes a row, asking first and deciding after. */
  const undo = async (entryId, reason = 'Synthetic: this did not happen') => {
    const asked = await L.ok(finance, `/live/ledger/${entryId}/reversal-requests`, 'POST', { reason });
    return L.ok(finance2, `/live/reversal-requests/${asked.requestId}/decision`, 'POST', { approve: true });
  };
  const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });

  it('undoes a shop refund the customer never got: the shop records it again and the customer is asked again', async () => {
    const o = await delivered(), [a] = o.parts, shop = L.merchantOf(a.branchId);
    const asked = await L.ok(o.customer, `/live/orders/${o.id}/returns`, 'POST', { vendorOrderId: a.id, items: [{ orderItemId: a.items[0].id, qty: 1 }], reason: 'DAMAGED' });
    await L.ok(L.support, `/live/returns/${asked.id}/decision`, 'POST', { approve: true, note: 'Synthetic', expectedVersion: 1 });
    assert.equal((await L.ok(shop, `/live/returns/${asked.id}/received`, 'POST', { expectedVersion: 2, restock: false })).refundEntryId, null);
    const refund = () => L.api(shop, `/live/returns/${asked.id}/refund`, 'POST', { amountPiasters: asked.goodsPiasters });
    const first = (await refund()).body.refund.entryId;
    await L.ok(o.customer, `/live/ledger/${first}/receiver-answer`, 'POST', { answer: 'DISPUTED' });
    assert.equal((await refund()).status, 409, 'recorded until it is undone');
    // Staff find the row to undo on the case and in the list the finance page reads.
    const staffCase = async () => (await L.ok(L.support, `/live/regions/${L.region.id}/returns`)).find(c => c.id === asked.id);
    assert.deepEqual([(await staffCase()).refundState, (await staffCase()).refundEntryId], ['DISPUTED', first]);
    const waiting = async () => (await L.ok(finance, `/live/regions/${L.region.id}/finance-queue`)).disputedRefunds.filter(r => r.liveReturnCaseId === asked.id).map(r => [r.refundEntryId, r.kind, r.amountPiasters, r.orderId]);
    assert.deepEqual(await waiting(), [[first, 'SHOP_CUSTOMER_REFUND', asked.goodsPiasters, o.id]]);

    const request = await L.ok(finance, `/live/ledger/${first}/reversal-requests`, 'POST', { reason: 'Synthetic: the shop admits it did not pay' });
    assert.deepEqual(await waiting(), [], 'asked already: it waits among the reversals');
    const queued = (await L.ok(finance2, `/live/regions/${L.region.id}/finance-queue`)).reversals.find(r => r.id === request.requestId);
    assert.deepEqual([queued.action, queued.entry.kind, queued.entry.liveReturnCaseId], ['REVERSE', 'SHOP_CUSTOMER_REFUND', asked.id]);
    const decided = await L.api(finance2, `/live/reversal-requests/${request.requestId}/decision`, 'POST', { approve: true });
    assert.equal(decided.status, 201, JSON.stringify(decided.body));
    const reversal = await L.db.cashLedgerEntry.findUniqueOrThrow({ where: { id: decided.body.reversalId } });
    assert.deepEqual([reversal.kind, reversal.reversalOfId, reversal.liveReturnCaseId], ['REVERSAL', first, asked.id]);
    assert.deepEqual([(await staffCase()).refundState, (await staffCase()).refundEntryId], ['SHOP_TO_REFUND', null]);
    assert.ok((await L.ok(shop, '/live/merchant/returns')).some(c => c.id === asked.id && c.refundState === 'SHOP_TO_REFUND'), 'the shop owes it again');

    const second = await refund();
    assert.equal(second.status, 201, JSON.stringify(second.body));
    assert.deepEqual([second.body.refundState, (await rows({ liveReturnCaseId: asked.id, kind: 'SHOP_CUSTOMER_REFUND' })).map(r => r.revision)], ['AWAITING_CUSTOMER', [1, 2]]);
    const entryId = second.body.refundEntryId;
    assert.ok(entryId && entryId !== first);
    assert.equal(await L.db.chatNotice.count({ where: { recipientId: o.customer.id, messageId: `event:live-return:${asked.id}:refund:${entryId}:customer` } }), 1, 'the customer hears about the new refund');
    await L.ok(o.customer, `/live/ledger/${entryId}/receiver-answer`, 'POST', { answer: 'CONFIRMED' });
    assert.equal((await staffCase()).refundState, 'CONFIRMED');
  });

  it('records one payment when the same receipt is sent twice, one after the other or at the same moment', async () => {
    const r = await L.rider(), o = await delivered(r);
    const send = (path, amountPiasters, evidenceReference) => L.api(finance, `/live/riders/${r.profileId}/${path}`, 'POST', { amountPiasters, evidenceReference });
    const count = kind => L.db.cashLedgerEntry.count({ where: { riderId: r.profileId, kind } });
    const first = await send('commission-payments', 100, 'receipt-501');
    assert.equal(first.status, 201);
    const again = await send('commission-payments', 100, 'receipt-501');
    assert.equal(again.status, 409, 'the same receipt and amount with a new key'); assert.match(again.body.message, /already recorded/);
    const together = await Promise.all([1, 2, 3].map(() => send('commission-payments', 50, 'receipt-502')));
    assert.deepEqual(together.map(x => x.status).sort(), [201, 409, 409]);
    assert.equal(await count('RIDER_COMMISSION_PAYMENT'), 2);
    assert.equal((await position(r)).commission_paid_piasters, 150);
    // Part payments stay free: another receipt, or another amount on the same one.
    assert.equal((await send('commission-payments', 100, 'receipt-503')).status, 201);
    assert.equal((await send('commission-payments', 101, 'receipt-501')).status, 201);
    const other = await L.rider();
    assert.equal((await L.api(finance, `/live/riders/${other.profileId}/commission-payments`, 'POST', { amountPiasters: 100, evidenceReference: 'receipt-501' })).status, 201, 'another Rider');
    // Once undone, the receipt can be recorded again.
    await undo(first.body.entryId);
    assert.equal((await send('commission-payments', 100, 'receipt-501')).status, 201);

    const fault = await L.ok(L.support, '/live/rider-faults', 'POST', { orderId: o.id, reason: 'Synthetic: late' });
    await L.ok(finance, `/live/rider-faults/${fault.id}/decision`, 'POST', { approve: true, note: 'Synthetic' });
    assert.deepEqual((await Promise.all([1, 2].map(() => send('charge-payments', 100, 'receipt-501')))).map(x => x.status).sort(), [201, 409], 'a charge payment is its own kind');
    assert.equal((await send('charge-payments', 100, 'receipt-504')).status, 201);
    assert.equal(await count('RIDER_CHARGE_PAYMENT'), 2);
  });

  it('records a reversed row again after delivery, exactly as it was', async () => {
    const o = await delivered(null, { answered: false }), [a] = o.parts, shop = L.merchantOf(a.branchId), day = today();
    const tile = async () => (await L.ok(shop, `/live/merchant/statement?from=${day}&to=${day}`)).branches.find(b => b.branchId === a.branchId);
    const again = (entryId, who = finance) => L.api(who, `/live/ledger/${entryId}/record-again`, 'POST', { reason: 'Synthetic: the Rider paid after all' });
    const decide = (requestId, approve, who = finance2) => L.api(who, `/live/reversal-requests/${requestId}/decision`, 'POST', { approve });
    const [paid] = await rows({ vendorOrderId: a.id, kind: 'MERCHANT_GOODS_PAYMENT' }), before = await position(o.rider), shown = await tile();

    // The shop says the Rider took the goods and did not pay; finance agrees.
    await L.ok(shop, `/live/vendor-orders/${a.id}/answer`, 'POST', { entryId: paid.id, answer: 'DISPUTED', note: 'Synthetic: not paid' });
    assert.equal((await tile()).disputed, shown.disputed + 1);
    assert.equal((await again(paid.id)).status, 409, 'the row still stands');
    await undo(paid.id);
    assert.equal((await tile()).disputed, shown.disputed, 'an undone row is no open dispute');
    assert.equal((await tile()).paidPiasters, shown.paidPiasters - paid.amountPiasters);
    assert.equal((await position(o.rider)).net_cash_piasters, before.net_cash_piasters + paid.amountPiasters);

    // Then the Rider pays. The order is over, so staff record the same row again.
    assert.equal((await again(paid.id, L.support)).status, 403, 'a money role');
    assert.equal((await again(paid.id, shop)).status, 403);
    const listed = async () => (await L.ok(finance, `/live/riders/${o.rider.profileId}/statement`)).rows.find(r => r.id === paid.id);
    assert.equal((await listed()).canRecordAgain, true);
    const asked = await again(paid.id); assert.equal(asked.status, 201, JSON.stringify(asked.body));
    assert.equal((await again(paid.id)).status, 409, 'one open request');
    const queued = (await L.ok(finance2, `/live/regions/${L.region.id}/finance-queue`)).reversals.find(r => r.id === asked.body.requestId);
    assert.deepEqual([queued.action, queued.entry.id, queued.entry.amountPiasters], ['RECORD_AGAIN', paid.id, paid.amountPiasters]);
    assert.equal(await L.db.cashLedgerEntry.count({ where: { vendorOrderId: a.id, kind: 'MERCHANT_GOODS_PAYMENT' } }), 1, 'asking writes no money');
    assert.equal((await decide(asked.body.requestId, true, L.support)).status, 403, 'support does not decide about money');
    const key = randomUUID(), path = `/live/reversal-requests/${asked.body.requestId}/decision`;
    const done = await L.ok(finance2, path, 'POST', { approve: true, note: 'Synthetic: shop confirmed by phone' }, key);
    assert.deepEqual(await L.ok(finance2, path, 'POST', { approve: true, note: 'Synthetic: shop confirmed by phone' }, key), done, 'replayed');
    const row = await L.db.cashLedgerEntry.findUniqueOrThrow({ where: { id: done.recordedEntryId } });
    const facts = r => [r.kind, r.amountPiasters, r.riderId, r.orderId, r.vendorOrderId, r.branchId, r.customerId, r.evidenceReference, r.occurredAt.toISOString()];
    assert.deepEqual([facts(row), row.revision, row.actorId, done.reversalId], [facts(paid), 2, finance2.id, null]);
    assert.deepEqual(await position(o.rider), before, 'the cash is right again');
    assert.deepEqual([(await tile()).paidPiasters, (await tile()).netPiasters], [shown.paidPiasters, shown.netPiasters]);
    assert.deepEqual([await audits('LIVE_RECORD_AGAIN_REQUESTED', paid.id), await audits('LIVE_RECORD_AGAIN_APPROVED', paid.id)], [1, 1]);
    assert.equal(await L.db.chatNotice.count({ where: { recipientId: shop.id, kind: 'LIVE_SHOP_PAID', messageId: { contains: row.id } } }), 1, 'the shop hears it and can answer the new row');
    await L.ok(shop, `/live/vendor-orders/${a.id}/answer`, 'POST', { entryId: row.id, answer: 'CONFIRMED' });
    assert.equal((await again(paid.id)).status, 409, 'something live replaced it');
    assert.equal((await listed()).canRecordAgain, false);

    // A commission undone by mistake comes back on its own day; a refusal writes nothing.
    const [commission] = await rows({ orderId: o.id, kind: 'RIDER_COMMISSION_ACCRUAL' });
    await undo(commission.id);
    assert.equal((await position(o.rider)).commission_outstanding_piasters, before.commission_outstanding_piasters - commission.amountPiasters);
    const refused = await again(commission.id);
    assert.equal((await decide(refused.body.requestId, false)).body.approved, false);
    assert.deepEqual([await L.db.cashLedgerEntry.count({ where: { orderId: o.id, kind: 'RIDER_COMMISSION_ACCRUAL' } }), await audits('LIVE_RECORD_AGAIN_REFUSED', commission.id)], [1, 1]);
    const second = await again(commission.id);
    // Two approvals at once write one row.
    const both = await Promise.all([decide(second.body.requestId, true), decide(second.body.requestId, true, L.admin)]);
    assert.deepEqual(both.map(x => x.status).sort(), [201, 409]);
    assert.deepEqual(await position(o.rider), before);
    // The same for both of the customer's payments, so the return window still starts at the delivery.
    for (const kind of ['CUSTOMER_GOODS_COLLECTION', 'CUSTOMER_FEE_COLLECTION']) {
      const [collected] = await rows({ orderId: o.id, kind });
      await undo(collected.id);
      assert.equal((await decide((await again(collected.id)).body.requestId, true)).status, 201, kind);
    }
    assert.deepEqual(await position(o.rider), before);
    assert.ok((await L.ok(o.customer, `/live/orders/${o.id}/returns`)).shops.every(s => s.hold === null));
    // The database rules hold: only the last row of a subject comes back, and never beside a live one.
    await undo(row.id);
    assert.equal((await again(paid.id)).status, 409, 'an older row than the last one');
    assert.equal((await decide((await again(row.id)).body.requestId, true)).status, 201);
    assert.deepEqual((await rows({ vendorOrderId: a.id, kind: 'MERCHANT_GOODS_PAYMENT' })).map(r => r.revision), [1, 2, 3]);
  });

  it('sends staff to the normal step when a reversed row still has one', async () => {
    const o = await delivered(), r = o.rider;
    const again = entryId => L.api(finance, `/live/ledger/${entryId}/record-again`, 'POST', { reason: 'Synthetic' });
    const payment = await L.ok(finance, `/live/riders/${r.profileId}/commission-payments`, 'POST', { amountPiasters: 10, evidenceReference: 'receipt-601' });
    const { reversalId } = await undo(payment.entryId);
    const answer = await again(payment.entryId);
    assert.equal(answer.status, 409); assert.match(answer.body.message, /new payment/);
    assert.equal((await again(reversalId)).status, 404, 'a reversal is not a row to record again');
    assert.equal((await L.ok(finance, `/live/riders/${r.profileId}/statement`)).rows.find(x => x.id === payment.entryId).canRecordAgain, false);
    assert.ok(!('canRecordAgain' in (await L.ok(r, '/live/rider/statement')).rows[0]), 'a staff matter');
  });

  // ---- D19 --------------------------------------------------------------------------------------------------------------

  async function bought() {
    const customer = await L.user('CUSTOMER'), r = await L.rider();
    const quote = await L.ok(customer, '/anything/quotes', 'POST', { regionId: L.region.id, items: [{ text: 'عيش بلدي', qty: 10 }], storeName: 'بقالة', storeLat: 27.002, storeLng: 31.002,
      destinationText: 'شارع ١٢', destinationLat: 27.009, destinationLng: 31.009, vehicleType: 'MOTORCYCLE', maxGoodsPiasters: 20000, locationConsent: true });
    const order = await L.ok(customer, `/anything/orders/${quote.id}/confirm`, 'POST', { expectedVersion: quote.version, restrictedConsent: true });
    await L.ok(r, `/anything/rider/orders/${order.id}/accept`, 'POST', { expectedVersion: order.version });
    const res = await fetch(`${base}/api/anything/rider/orders/${order.id}/receipt-image`, { method: 'POST', headers: { Authorization: `Bearer ${L.tokenOf(r)}`, 'Content-Type': 'image/jpeg', 'Idempotency-Key': randomUUID() }, body: receiptPhoto });
    const photo = await res.json();
    await L.ok(r, `/anything/rider/orders/${order.id}/purchase`, 'POST', { receiptPiasters: 15000, imageId: photo.imageId });
    return { customer, r, id: order.id };
  }

  it('D19: support confirms a refused purchase, the customer is paused, finance pays the Rider back', async () => {
    const { customer, r, id } = await bought();
    assert.equal((await position(r)).net_cash_piasters, -15000, 'the Rider\'s own cash went out');
    const asked = await L.ok(customer, `/anything/orders/${id}/cancel`, 'POST', { reason: 'Synthetic: I do not want it any more' });
    assert.equal(asked.needsSupport, true);
    assert.equal((await L.api(finance, `/anything/orders/${id}/refusal`, 'POST', { note: 'x' })).status, 403, 'support reviews refusals');
    assert.equal((await L.api(finance, `/anything/orders/${id}/reimbursement`, 'POST', { evidenceReference: 'x' })).status, 409, 'nothing before the refusal is confirmed');
    const staffView = (await L.ok(L.support, `/anything/regions/${L.region.id}/orders`)).find(x => x.id === id);
    assert.equal(staffView.canConfirmRefusal, true);
    const key = randomUUID();
    const refusal = await L.ok(L.support, `/anything/orders/${id}/refusal`, 'POST', { note: 'Synthetic: customer refused at the door; call reviewed', supportTicketId: asked.supportTicketId }, key);
    assert.deepEqual(await L.ok(L.support, `/anything/orders/${id}/refusal`, 'POST', { note: 'Synthetic: customer refused at the door; call reviewed', supportTicketId: asked.supportTicketId }, key), refusal, 'replayed');
    assert.deepEqual([refusal.status, refusal.receiptPiasters, refusal.customerPaused], ['CANCELLED', 15000, true]);
    assert.equal((await L.api(L.admin, `/anything/orders/${id}/refusal`, 'POST', { note: 'again' })).status, 409, 'once');
    assert.equal((await L.db.anythingOrder.findUniqueOrThrow({ where: { id } })).status, 'CANCELLED');
    assert.equal(await audits('CUSTOMER_ORDERING_PAUSED', customer.id), 1);
    // Support's note stays with staff; the customer and the Rider read only that the goods were refused.
    const reasons = async () => { const seen = []; for (const actor of [customer, r, L.support]) { const one = await L.ok(actor, `/anything/orders/${id}`); seen.push([one.cancelReason, JSON.stringify(one).includes('call reviewed')]); } return seen; };
    const words = 'Customer refused the bought goods', withNote = `${words}: Synthetic: customer refused at the door; call reviewed`;
    assert.deepEqual(await reasons(), [[words, false], [words, false], [withNote, true]]);
    assert.ok(!JSON.stringify(await L.ok(customer, '/anything/orders')).includes('call reviewed'));
    await L.db.anythingOrder.update({ where: { id }, data: { cancelReason: withNote } });
    assert.deepEqual(await reasons(), [[words, false], [words, false], [withNote, true]], 'a request ended before this rule reads the same');
    assert.equal((await position(r)).net_cash_piasters, -15000, 'confirming moves no money');

    // Paused: no new request (or real order); the customer can still see and answer.
    const quote = await L.ok(customer, '/anything/quotes', 'POST', { regionId: L.region.id, items: [{ text: 'لبن', qty: 1 }], storeName: 'بقالة', storeLat: 27.002, storeLng: 31.002, destinationText: 'شارع ١٢', destinationLat: 27.009, destinationLng: 31.009, vehicleType: 'MOTORCYCLE', maxGoodsPiasters: 5000, locationConsent: true });
    const refusedNew = await L.api(customer, `/anything/orders/${quote.id}/confirm`, 'POST', { expectedVersion: quote.version, restrictedConsent: true });
    assert.equal(refusedNew.status, 409); assert.match(refusedNew.body.message, /paused/);
    assert.ok((await L.ok(L.support, `/live/regions/${L.region.id}/paused-customers`)).some(x => x.id === customer.id));

    // Support does not pay; finance pays the receipt amount once, the Rider confirms.
    assert.ok((await L.ok(finance, `/live/regions/${L.region.id}/money-queue`)).refusalsToReimburse.some(x => x.anythingOrderId === id));
    assert.equal((await L.api(L.support, `/anything/orders/${id}/reimbursement`, 'POST', { evidenceReference: 'x' })).status, 403);
    const payKey = randomUUID();
    const paid = await L.ok(finance, `/anything/orders/${id}/reimbursement`, 'POST', { evidenceReference: 'office-cash-21' }, payKey);
    assert.deepEqual(await L.ok(finance, `/anything/orders/${id}/reimbursement`, 'POST', { evidenceReference: 'office-cash-21' }, payKey), paid, 'replayed');
    assert.equal((await L.api(finance2, `/anything/orders/${id}/reimbursement`, 'POST', { evidenceReference: 'again' })).status, 409, 'once');
    assert.equal(paid.amountPiasters, 15000);
    const p = await position(r);
    assert.deepEqual([p.net_cash_piasters, p.refusals_reimbursed_piasters, p.goods_paid_to_shops_piasters], [0, 15000, 15000], 'the Rider is whole again');
    assert.equal((await L.api(customer, `/live/ledger/${paid.entryId}/receiver-answer`, 'POST', { answer: 'CONFIRMED' })).status, 404, 'not the customer\'s money');
    await L.ok(r, `/live/ledger/${paid.entryId}/receiver-answer`, 'POST', { answer: 'CONFIRMED' });
    const statement = await L.ok(r, '/live/rider/statement');
    assert.equal(statement.summary.refusalsReimbursedPiasters, 15000);
    assert.ok(statement.rows.some(x => x.kind === 'ANYTHING_REFUSAL_REIMBURSEMENT' && x.acknowledgement?.answer === 'CONFIRMED'));
    const listed = (await L.ok(finance, `/anything/regions/${L.region.id}/refusals`)).find(x => x.anythingOrderId === id);
    assert.deepEqual([listed.reimbursement.answer, listed.customerPaused], ['CONFIRMED', true]);

    // Staff lift the pause with a reason; the customer orders again.
    assert.equal((await L.api(L.merchantOf(L.branches[0].id), `/live/customers/${customer.id}/unpause`, 'POST', { reason: 'x' })).status, 403);
    await L.ok(L.support, `/live/customers/${customer.id}/unpause`, 'POST', { reason: 'Synthetic: customer paid the Rider\'s loss and apologised' });
    assert.equal((await L.api(L.support, `/live/customers/${customer.id}/unpause`, 'POST', { reason: 'again' })).status, 409);
    assert.equal(await audits('CUSTOMER_ORDERING_UNPAUSED', customer.id), 1);
    assert.equal((await L.ok(customer, `/anything/orders/${quote.id}/confirm`, 'POST', { expectedVersion: quote.version, restrictedConsent: true })).status, 'OPEN');
  });

  it('D19: nothing is refused or paid back for goods not bought, or bought and paid for', async () => {
    const customer = await L.user('CUSTOMER');
    const quote = await L.ok(customer, '/anything/quotes', 'POST', { regionId: L.region.id, items: [{ text: 'عيش', qty: 1 }], storeName: 'بقالة', storeLat: 27.002, storeLng: 31.002, destinationText: 'شارع ١٢', destinationLat: 27.009, destinationLng: 31.009, vehicleType: 'MOTORCYCLE', maxGoodsPiasters: 5000, locationConsent: true });
    const open = await L.ok(customer, `/anything/orders/${quote.id}/confirm`, 'POST', { expectedVersion: quote.version, restrictedConsent: true });
    assert.equal((await L.api(L.support, `/anything/orders/${open.id}/refusal`, 'POST', { note: 'x' })).status, 409, 'not bought');
    assert.equal((await L.db.user.findUniqueOrThrow({ where: { id: customer.id } })).orderingPausedAt, null, 'a refused step pauses nobody');
    await L.ok(customer, `/anything/orders/${open.id}/cancel`, 'POST', { reason: 'Synthetic' });

    const { r, id } = await bought();
    await L.ok(r, `/anything/rider/orders/${id}/delivery`, 'POST', { goodsPiasters: 15000, feePiasters: (await L.db.anythingOrder.findUniqueOrThrow({ where: { id } })).feePiasters });
    assert.equal((await L.api(L.support, `/anything/orders/${id}/refusal`, 'POST', { note: 'x' })).status, 409, 'delivered and paid');
    const data = { kind: 'ANYTHING_REFUSAL_REIMBURSEMENT', amountPiasters: 15000, riderId: r.profileId, anythingOrderId: id, actorId: finance.id, actorRole: 'FINANCE', occurredAt: new Date() };
    await assert.rejects(L.db.cashLedgerEntry.create({ data: { ...data, idempotencyKey: randomUUID() } }), /confirmed refusal/);
    await assert.rejects(L.db.anythingRefusal.create({ data: { anythingOrderId: id, receiptPiasters: 14999, note: 'x', decidedById: L.support.id, decidedRole: 'SUPPORT' } }), /receipt amount/);
  });
});
