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
  async function delivered(r = null) {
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
      await L.ok(L.merchantOf(v.branchId), `/live/vendor-orders/${v.id}/answer`, 'POST', { entryId: paid.entryId, answer: 'CONFIRMED' });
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

  it('D4: a Rider at fault pays the fee back through the platform, with two people deciding', async () => {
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

    // The Rider pays the charge: never more than owed; a second staff member confirms.
    assert.equal((await L.api(finance, `/live/riders/${r.profileId}/charge-payments`, 'POST', { amountPiasters: o.fee + 1, evidenceReference: 'x' })).status, 409);
    const charge = await L.ok(finance, `/live/riders/${r.profileId}/charge-payments`, 'POST', { amountPiasters: o.fee, evidenceReference: 'cash-box-3' });
    assert.ok((await L.ok(finance2, `/live/regions/${L.region.id}/money-queue`)).unconfirmedChargePayments.some(x => x.id === charge.entryId));
    assert.equal((await L.api(finance, `/live/ledger/${charge.entryId}/answer`, 'POST', { answer: 'CONFIRMED' })).status, 403);
    await L.ok(finance2, `/live/ledger/${charge.entryId}/answer`, 'POST', { answer: 'CONFIRMED' });
    p = await position(r);
    assert.deepEqual([p.charges_outstanding_piasters, p.net_cash_piasters, p.commission_outstanding_piasters], [0, before.net_cash_piasters - o.fee, before.commission_outstanding_piasters], 'paid from the Rider\'s cash; never counted as commission');
    const statement = await L.ok(r, '/live/rider/statement');
    assert.deepEqual([statement.summary.faultChargesPiasters, statement.summary.chargesPaidPiasters], [o.fee, o.fee]);
    assert.ok(!statement.rows.some(x => x.kind === 'CUSTOMER_FEE_REFUND'));

    // A refused fault changes nothing; a second fault on the same delivery is refused while the charge stands.
    assert.equal((await L.api(L.support, '/live/rider-faults', 'POST', { orderId: o.id, reason: 'again' })).status, 409);
    const other = await delivered(r), mark = await position(r);
    const second = await L.ok(finance, '/live/rider-faults', 'POST', { orderId: other.id, reason: 'Synthetic: customer says late' });
    assert.equal((await L.api(finance, `/live/rider-faults/${second.id}/decision`, 'POST', { approve: true, note: 'x' })).status, 403, 'never the asker');
    const refused = await L.ok(L.admin, `/live/rider-faults/${second.id}/decision`, 'POST', { approve: false, note: 'Synthetic: on time per records' });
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
    await assert.rejects(L.db.cashLedgerEntry.create({ data: { ...base, kind: 'RIDER_FAULT_CHARGE', idempotencyKey: randomUUID() } }), /open fault case/, 'the asker cannot charge');
    await assert.rejects(L.db.riderFaultCase.update({ where: { id: open.id }, data: { decidedById: L.admin.id, decidedAt: new Date(), approved: false } }), /RiderFaultCase_valid/);
    await assert.rejects(L.db.riderFaultCase.delete({ where: { id: open.id } }), /kept/);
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

  it('D19: support confirms a refused purchase, the customer is paused, a second staff member pays the Rider back', async () => {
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

    // The support member who confirmed it cannot pay it; finance pays the receipt amount once, the Rider confirms.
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
    await assert.rejects(L.db.cashLedgerEntry.create({ data: { ...data, idempotencyKey: randomUUID() } }), /refusal confirmed/);
    await assert.rejects(L.db.anythingRefusal.create({ data: { anythingOrderId: id, receiptPiasters: 14999, note: 'x', decidedById: L.support.id, decidedRole: 'SUPPORT' } }), /receipt amount/);
  });
});
