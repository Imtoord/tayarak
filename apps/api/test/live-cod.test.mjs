import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { RoadRouting } from '../dist/logistics/routing.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// Roadmap F3: real cash-on-delivery orders, end to end through the public API, with every money row in the
// append-only cash ledger and no sandbox row written.
const rules = { LIVE_COD_MAX_ORDER_PIASTERS: '1000000', LIVE_COD_MAX_OPEN_ORDERS: '5', LIVE_COD_SHOP_ACCEPT_MINUTES: '10', LIVE_COD_WEEK_START: '6' };
const names = ['LIVE_COD_REGIONS', 'LOGISTICS_DISPATCH_ENABLED', ...Object.keys(rules)];
let L, saved = {};
const roads = mock => { L.app.get(RoadRouting).provider = { matrix: async (points, vehicle) => { const seconds = points.map(a => points.map(b => a.lat === b.lat && a.lng === b.lng ? 0 : 120)); return { seconds, meters: seconds.map(r => r.map(n => n * 8)), provider: mock ? 'SYNTHETIC_NOT_ROADS' : 'test-roads', profile: `osrm-${vehicle.toLowerCase()}`, isMock: mock, obtainedAt: Date.now() }; } }; };

describe('Real cash-on-delivery orders', { concurrency: false }, () => {
  before(async () => {
    for (const n of names) saved[n] = process.env[n];
    L = await openRecoveryLab({ vendors: 3 });
    // Real roads are not available in tests: a provider that is not marked mock stands in for them, as OSRM would.
    roads(false);
    Object.assign(process.env, { LOGISTICS_DISPATCH_ENABLED: 'true', LIVE_COD_REGIONS: '' });
  }, { timeout: 180_000 });
  after(async () => { await L?.close(); for (const n of names) if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; });

  const open = () => Object.assign(process.env, { LIVE_COD_REGIONS: L.region.id }, rules);
  async function cart(n = 2, qty = 1, from = 0) {
    const customer = await L.user('CUSTOMER');
    let c = await L.ok(customer, '/cart', 'POST', { regionId: L.region.id });
    for (const p of L.products.slice(from, from + n)) c = await L.ok(customer, `/cart/items/${p.id}`, 'PUT', { qty, expectedVersion: c.version });
    const quote = await L.ok(customer, '/quotes', 'POST', { cartVersion: c.version, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic real destination', destinationLat: 27.009, destinationLng: 31.009, locationConsent: true });
    return { customer, cart: c, quote };
  }
  async function place(n = 2, from = 0) {
    const { customer, cart: c, quote } = await cart(n, 1, from);
    const order = await L.ok(customer, '/live/orders', 'POST', { cartVersion: c.version, quoteId: quote.id });
    return { ...order, customer, quote };
  }
  const prepare = async (o, until = 'READY') => {
    for (const v of await L.db.vendorOrder.findMany({ where: { orderId: o.id }, orderBy: { id: 'asc' } })) {
      let version = v.version;
      for (const status of ['ACCEPTED', 'PREPARING', 'READY']) { version = (await L.ok(L.merchantOf(v.branchId), `/vendor-orders/${v.id}/status`, 'PATCH', { status, expectedVersion: version, reason: 'Synthetic real preparation' })).version; if (status === until) break; }
    }
  };
  const parts = o => L.db.vendorOrder.findMany({ where: { orderId: o.id }, orderBy: { id: 'asc' } });
  const position = async rider => Object.fromEntries(Object.entries((await L.db.$queryRaw`SELECT * FROM tayarak_cash_ledger_rider_position(${rider.profileId})`)[0]).map(([k, v]) => [k, Number(v)]));
  const payAndHand = async (o, r, v) => {
    const paid = await L.ok(r, `/live/rider/vendor-orders/${v.id}/payment`, 'POST', { amountPiasters: v.itemTotalPiasters, evidenceReference: 'receipt-1' });
    await L.ok(L.merchantOf(v.branchId), `/live/vendor-orders/${v.id}/answer`, 'POST', { entryId: paid.entryId, answer: 'CONFIRMED' });
    const now = await L.db.vendorOrder.findUniqueOrThrow({ where: { id: v.id } });
    await L.ok(L.merchantOf(v.branchId), `/live/vendor-orders/${v.id}/handover`, 'POST', { expectedVersion: now.version });
    return paid;
  };

  it('is closed by default, and with a region but no money rules', async () => {
    const { customer, cart: c, quote } = await cart(1);
    assert.equal((await L.api(customer, '/live/orders', 'POST', { cartVersion: c.version, quoteId: quote.id })).status, 503);
    assert.equal((await L.ok(customer, `/live/regions/${L.region.id}/status`)).liveCashOnDelivery, false);
    process.env.LIVE_COD_REGIONS = L.region.id;
    for (const k of Object.keys(rules)) delete process.env[k];
    assert.equal((await L.api(customer, '/live/orders', 'POST', { cartVersion: c.version, quoteId: quote.id })).status, 503, 'a region without its rules stays closed');
    process.env.LIVE_COD_REGIONS = '';
    assert.equal((await L.db.order.count({ where: { customerId: customer.id } })), 0);
  });

  it('runs a real two-shop order from cart to commission, with every amount in the ledger and nothing in the sandbox tables', async () => {
    open();
    const o = await place(2), r = await L.rider();
    assert.equal(o.isSandbox, false);
    assert.equal((await L.db.order.findUniqueOrThrow({ where: { id: o.id } })).isSandbox, false);
    await prepare(o);
    await L.assign(o, r);
    const [a, b] = await parts(o);
    assert.equal((await L.api(r, `/live/rider/vendor-orders/${a.id}/payment`, 'POST', { amountPiasters: a.itemTotalPiasters - 1 })).status, 409, 'only the exact goods total');
    const key = randomUUID();
    const first = await L.ok(r, `/live/rider/vendor-orders/${a.id}/payment`, 'POST', { amountPiasters: a.itemTotalPiasters }, key);
    assert.deepEqual(await L.ok(r, `/live/rider/vendor-orders/${a.id}/payment`, 'POST', { amountPiasters: a.itemTotalPiasters }, key), first, 'a double tap replays');
    assert.equal(await L.db.cashLedgerEntry.count({ where: { vendorOrderId: a.id } }), 1);
    const shop = L.merchantOf(a.branchId);
    assert.equal((await L.api(L.merchantOf(b.branchId), `/live/vendor-orders/${a.id}/answer`, 'POST', { entryId: first.entryId, answer: 'CONFIRMED' })).status, 404, 'another shop cannot answer');
    const view = await L.ok(shop, `/live/vendor-orders/${a.id}`);
    assert.equal(view.status, 'PICKED_UP', 'paying and taking the goods is one tap; the shop confirms nothing');
    assert.equal(view.payment.amountPiasters, a.itemTotalPiasters);
    await L.ok(shop, `/live/vendor-orders/${a.id}/answer`, 'POST', { entryId: first.entryId, answer: 'CONFIRMED' });
    await L.ok(shop, `/live/vendor-orders/${a.id}/handover`, 'POST', { expectedVersion: (await L.db.vendorOrder.findUniqueOrThrow({ where: { id: a.id } })).version });
    assert.equal((await L.db.order.findUniqueOrThrow({ where: { id: o.id } })).status, 'PICKING_UP');
    assert.equal((await L.api(r, `/live/rider/orders/${o.id}/delivery`, 'POST', { goodsPiasters: a.itemTotalPiasters, feePiasters: o.deliveryFeePiasters })).status, 409, 'every shop first');
    await payAndHand(o, r, b);
    assert.equal((await L.db.order.findUniqueOrThrow({ where: { id: o.id } })).status, 'OUT_FOR_DELIVERY');
    const goods = a.itemTotalPiasters + b.itemTotalPiasters, order = await L.db.order.findUniqueOrThrow({ where: { id: o.id } });
    assert.equal((await L.api(r, `/live/rider/orders/${o.id}/delivery`, 'POST', { goodsPiasters: goods + 1, feePiasters: order.deliveryFeePiasters })).status, 409);
    const done = await L.ok(r, `/live/rider/orders/${o.id}/delivery`, 'POST', { goodsPiasters: goods, feePiasters: order.deliveryFeePiasters });
    assert.equal(done.status, 'DELIVERED');
    const rows = await L.db.cashLedgerEntry.findMany({ where: { orderId: o.id } });
    const sum = kind => rows.filter(x => x.kind === kind).reduce((s, x) => s + x.amountPiasters, 0);
    assert.equal(sum('MERCHANT_GOODS_PAYMENT'), goods, 'goods paid to the shops');
    assert.equal(sum('CUSTOMER_GOODS_COLLECTION'), goods, '= goods collected from the customer');
    assert.equal(sum('CUSTOMER_FEE_COLLECTION'), order.deliveryFeePiasters);
    assert.equal(sum('RIDER_COMMISSION_ACCRUAL'), order.commissionPiasters);
    assert.ok(order.commissionPiasters > 0 && order.commissionPiasters < order.deliveryFeePiasters);
    let p = await position(r);
    assert.equal(p.net_cash_piasters, order.deliveryFeePiasters, 'fee = Rider share + commission still owed');
    assert.equal(p.commission_outstanding_piasters, order.commissionPiasters);
    assert.equal(await L.db.dispatchAssignment.count({ where: { orderId: o.id, active: true } }), 0);
    assert.equal(await L.db.sandboxCustodyEvent.count({ where: { orderId: o.id } }), 0);
    assert.equal(await L.db.sandboxFundingIntent.count({ where: { vendorOrder: { orderId: o.id } } }), 0);
    const listed = async () => (await L.ok(o.customer, '/live/customer/orders')).find(x => x.id === o.id);
    let seen = await listed();
    // One order by its id is the same row as in the list, and only for its own customer.
    assert.deepEqual(await L.ok(o.customer, `/live/customer/orders?orderId=${o.id}`), [seen]);
    assert.deepEqual(await L.ok(await L.user('CUSTOMER'), `/live/customer/orders?orderId=${o.id}`), []);
    assert.equal((await L.api(o.customer, '/live/customer/orders?orderId=')).status, 400);
    assert.equal(seen.receivedConfirmedAt, null); assert.equal(seen.receiptAnswer, null);
    assert.equal(seen.canCancel, false, 'B9: after delivery returns are the path, not cancellation');
    assert.equal((await L.api(o.customer, `/orders/${o.id}/cancellation-requests`, 'POST', { reason: 'Synthetic late cancel' })).status, 409);
    const discovered = (await L.ok(o.customer, '/orders')).items.find(x => x.id === o.id);
    assert.equal(discovered.canRequestCancellation, false);
    assert.equal((await L.ok(o.customer, `/orders/${o.id}`)).canRequestCancellation, false); assert.equal(seen.canRequestCancellation, false);
    await L.ok(o.customer, `/live/orders/${o.id}/receipt`, 'POST', { answer: 'CONFIRMED' });
    assert.equal((await L.api(o.customer, `/live/orders/${o.id}/receipt`, 'POST', { answer: 'CONFIRMED' })).status, 409);
    seen = await listed();
    assert.equal(seen.receiptAnswer, 'CONFIRMED'); assert.ok(Date.parse(seen.receivedConfirmedAt) > 0, 'B8: the confirmation comes back with the order');

    // Commission: one staff member is enough (owner, 25 December 2026): recording a payment confirms it, and the same person corrects it.
    const finance = await L.user('FINANCE'); await L.db.regionMembership.create({ data: { userId: finance.id, regionId: L.region.id } });
    const payment = await L.ok(finance, `/live/riders/${r.profileId}/commission-payments`, 'POST', { amountPiasters: order.commissionPiasters, evidenceReference: 'cash-box-7' });
    assert.equal(payment.answer, 'CONFIRMED');
    assert.deepEqual((await L.db.cashLedgerAcknowledgement.findMany({ where: { entryId: payment.entryId }, select: { answer: true, actorId: true } })), [{ answer: 'CONFIRMED', actorId: finance.id }]);
    assert.equal((await L.ok(finance, `/live/regions/${L.region.id}/finance-queue`)).unconfirmedCommissionPayments.length, 0, 'nothing waits for anyone');
    assert.equal((await L.api(L.admin, `/live/ledger/${payment.entryId}/answer`, 'POST', { answer: 'DISPUTED', note: 'x' })).status, 409, 'answered once');
    for (const action of ['LIVE_COMMISSION_PAYMENT_RECORDED', 'LIVE_COMMISSION_PAYMENT_CONFIRMED']) assert.equal(await L.db.auditLog.count({ where: { action, actorId: finance.id } }), 1, action);
    p = await position(r);
    assert.equal(p.commission_outstanding_piasters, 0);
    const week = await L.ok(r, '/live/rider/statement');
    assert.ok(week.rows.length >= 6 && week.position.commission_outstanding_piasters === 0);
    // FIN-02: the same statement by Cairo calendar month, for the Rider and for finance.
    const cairo = (d, o) => new Date(d).toLocaleString('en-CA', { timeZone: 'Africa/Cairo', hourCycle: 'h23', ...o });
    const thisMonth = cairo(Date.now(), { year: 'numeric', month: '2-digit' }).slice(0, 7);
    const month = await L.ok(r, '/live/rider/statement'.concat('?monthOf=', thisMonth)), staffMonth = await L.ok(finance, `/live/riders/${r.profileId}/statement?monthOf=${thisMonth}`);
    assert.equal(month.period, 'MONTH'); assert.equal(week.period, 'WEEK');
    assert.match(cairo(month.periodStart), new RegExp(`^${thisMonth}-01, 00:00:00`)); assert.match(cairo(month.periodEnd), /-01, 00:00:00$/);
    assert.deepEqual(staffMonth.rows.map(row => row.id), month.rows.map(row => row.id));
    const inMonth = week.rows.filter(row => cairo(row.recordedAt).startsWith(thisMonth)).map(row => row.id);
    assert.ok(inMonth.every(id => month.rows.some(row => row.id === id)), 'every row of this week in this month is on the month statement');
    const kindSum = (rows, kind) => rows.filter(row => row.kind === kind).reduce((s, row) => s + row.amountPiasters, 0);
    assert.deepEqual(month.totals, { feesCollectedPiasters: kindSum(month.rows, 'CUSTOMER_FEE_COLLECTION'), commissionAccruedPiasters: kindSum(month.rows, 'RIDER_COMMISSION_ACCRUAL'), commissionPaidPiasters: kindSum(month.rows, 'RIDER_COMMISSION_PAYMENT'), reversalsPiasters: kindSum(month.rows, 'REVERSAL') });
    assert.deepEqual(week.week, week.totals, 'the weekly answer keeps its old field');
    // Midnight to midnight in Cairo, also over the two days the clock changes (24 April and 30 October 2026).
    const edges = async query => { const { periodStart, periodEnd } = await L.ok(r, `/live/rider/statement?${query}`); return [periodStart, periodEnd].map(at => new Date(at).toISOString()); };
    assert.deepEqual(await edges('weekOf=2026-04-20'), ['2026-04-17T22:00:00.000Z', '2026-04-24T21:00:00.000Z']);
    assert.deepEqual(await edges('weekOf=2026-10-28'), ['2026-10-23T21:00:00.000Z', '2026-10-30T22:00:00.000Z']);
    assert.deepEqual(await edges('monthOf=2026-04'), ['2026-03-31T22:00:00.000Z', '2026-04-30T21:00:00.000Z']);
    const old = await L.ok(r, '/live/rider/statement?monthOf=2000-01');
    assert.deepEqual([old.rows.length, old.position], [0, month.position], 'the position always counts every row');
    for (const bad of ['monthOf=2026-13', 'monthOf=2026-1', 'monthOf=x', 'monthOf=0000-01', 'weekOf=2026-02-30', 'weekOf=0000-01-01', 'weekOf=x', `monthOf=${thisMonth}&weekOf=2026-12-07`]) assert.equal((await L.api(r, `/live/rider/statement?${bad}`)).status, 400, bad);
    const request = await L.ok(finance, `/live/ledger/${payment.entryId}/reversal-requests`, 'POST', { reason: 'Recorded on the wrong Rider' });
    assert.equal((await L.api(await L.user('SUPPORT'), `/live/reversal-requests/${request.requestId}/decision`, 'POST', { approve: true })).status, 403, 'support does not decide about money');
    await L.ok(finance, `/live/reversal-requests/${request.requestId}/decision`, 'POST', { approve: true });
    assert.equal((await position(r)).commission_outstanding_piasters, order.commissionPiasters, 'the reversed payment no longer counts');
    assert.equal((await L.api(L.admin, `/live/reversal-requests/${request.requestId}/decision`, 'POST', { approve: true })).status, 409);
    await assert.rejects(L.db.cashLedgerReversalRequest.update({ where: { id: request.requestId }, data: { reason: 'edited' } }), /never edited/);

    // A payment recorded before one person was enough still waits, and whoever recorded it may confirm it now.
    const waits = await L.db.cashLedgerEntry.create({ data: { kind: 'RIDER_COMMISSION_PAYMENT', amountPiasters: 10, riderId: r.profileId, actorId: finance.id, actorRole: 'FINANCE', evidenceReference: 'cash-box-old', occurredAt: new Date(), idempotencyKey: randomUUID() } });
    assert.deepEqual((await L.ok(finance, `/live/regions/${L.region.id}/finance-queue`)).unconfirmedCommissionPayments.map(x => x.id), [waits.id]);
    await L.ok(finance, `/live/ledger/${waits.id}/answer`, 'POST', { answer: 'CONFIRMED' });

    // Undone in one step with `approve: true`: the request, the decision and the reversal together, by one person; a retry replays it.
    const undoKey = randomUUID(), path = `/live/ledger/${waits.id}/reversal-requests`, body = { reason: 'Synthetic: wrong amount', approve: true };
    for (const approve of [false, 'yes', null]) assert.equal((await L.api(finance, path, 'POST', { ...body, approve })).status, 400);
    const undone = await L.ok(finance, path, 'POST', body, undoKey);
    assert.deepEqual(await L.ok(finance, path, 'POST', body, undoKey), undone, 'replayed');
    const stored = await L.db.cashLedgerReversalRequest.findUniqueOrThrow({ where: { id: undone.requestId } });
    assert.deepEqual([undone.approved, stored.requestedById, stored.decidedById, stored.reversalId], [true, finance.id, finance.id, undone.reversalId]);
    assert.equal(await L.db.cashLedgerEntry.count({ where: { reversalOfId: waits.id } }), 1);
    assert.equal((await position(r)).commission_outstanding_piasters, order.commissionPiasters);
    assert.equal((await L.ok(finance, `/live/regions/${L.region.id}/finance-queue`)).reversals.length, 0);
  });

  it('cancels: an unpaid shop part is restocked at once; a paid one only after the shop refunds the Rider and has its goods back', async () => {
    open();
    const o = await place(2), r = await L.rider();
    await prepare(o); await L.assign(o, r);
    const [a, b] = await parts(o);
    const stock = async v => (await L.db.product.findFirstOrThrow({ where: { branchId: v.branchId } })).stockQuantity;
    const before = [await stock(a), await stock(b)];
    const paid = await L.ok(r, `/live/rider/vendor-orders/${a.id}/payment`, 'POST', { amountPiasters: a.itemTotalPiasters });
    await L.ok(L.merchantOf(a.branchId), `/live/vendor-orders/${a.id}/answer`, 'POST', { entryId: paid.entryId, answer: 'CONFIRMED' });
    // The goods left the shop with the payment, so staff decide (FIN-01).
    const cancelled = await L.ok(L.admin, `/live/orders/${o.id}/cancel`, 'POST', { reason: 'The customer changed their mind' });
    assert.deepEqual(cancelled.awaitingReturn, [a.id]);
    assert.equal((await L.db.vendorOrder.findUniqueOrThrow({ where: { id: b.id } })).status, 'CANCELLED');
    assert.equal(await stock(b), before[1] + 1);
    assert.equal(await stock(a), before[0], 'the paid part is not restocked yet');
    const shop = L.merchantOf(a.branchId), version = () => L.db.vendorOrder.findUniqueOrThrow({ where: { id: a.id } }).then(v => v.version);
    assert.equal((await L.api(shop, `/live/vendor-orders/${a.id}/returned`, 'POST', { expectedVersion: await version() })).status, 409, 'refund first');
    const refund = await L.ok(r, `/live/rider/vendor-orders/${a.id}/refund`, 'POST', {});
    assert.equal(refund.amountPiasters, a.itemTotalPiasters);
    await L.ok(shop, `/live/vendor-orders/${a.id}/answer`, 'POST', { entryId: refund.entryId, answer: 'CONFIRMED' });
    const back = await L.ok(shop, `/live/vendor-orders/${a.id}/returned`, 'POST', { expectedVersion: await version() });
    assert.equal(back.orderClosed, true);
    assert.equal(await stock(a), before[0] + 1);
    assert.equal((await L.db.order.findUniqueOrThrow({ where: { id: o.id } })).status, 'CANCELLED');
    const shown = (await L.ok(o.customer, '/live/customer/orders')).find(x => x.id === o.id);
    assert.equal(shown.toPayPiasters, 0, 'B6: a cancelled order owes nothing, not the delivery fee'); assert.equal(shown.canCancel, false);
    assert.equal((await L.ok(o.customer, `/orders/${o.id}/substitutions`)).toPayPiasters, 0);
    const p = await position(r);
    assert.equal(p.goods_paid_to_shops_piasters - p.goods_refunded_by_shops_piasters, 0, 'the Rider got the money back');
  });

  it('takes two taps from the shop and one from the Rider; a payment the shop denies reaches support, and undoing it puts the goods back', async () => {
    open();
    const o = await place(1), r = await L.rider(), [v] = await parts(o), shop = L.merchantOf(v.branchId);
    const step = (status, expectedVersion) => L.api(shop, `/vendor-orders/${v.id}/status`, 'PATCH', { status, expectedVersion, reason: 'Synthetic' });
    assert.equal((await step('READY', v.version)).status, 409, 'an order is taken before it is ready');
    const taken = await step('PREPARING', v.version); assert.equal(taken.status, 200);
    assert.equal((await L.db.order.findUniqueOrThrow({ where: { id: o.id } })).status, 'CONFIRMED');
    assert.equal((await step('READY', taken.body.version)).status, 200);
    await L.assign(o, r);
    const paid = await L.ok(r, `/live/rider/vendor-orders/${v.id}/payment`, 'POST', { amountPiasters: v.itemTotalPiasters });
    assert.equal(paid.status, 'PICKED_UP'); assert.equal(paid.orderStatus, 'OUT_FOR_DELIVERY');
    assert.equal((await L.ok(shop, `/live/vendor-orders/${v.id}/handover`, 'POST', { expectedVersion: 0 })).status, 'PICKED_UP', 'an older page changes nothing');
    const said = await L.ok(shop, `/live/vendor-orders/${v.id}/answer`, 'POST', { entryId: paid.entryId, answer: 'DISPUTED', note: 'Synthetic: nobody came' });
    const ticket = await L.db.supportTicket.findUniqueOrThrow({ where: { id: said.ticketId }, include: { messages: true } });
    assert.deepEqual([ticket.orderId, ticket.openedById, ticket.topic, ticket.status, ticket.messages[0].body], [o.id, shop.id, 'PAYMENT', 'OPEN', 'Synthetic: nobody came']);
    const finance = await L.user('FINANCE'); await L.db.regionMembership.create({ data: { userId: finance.id, regionId: L.region.id } });
    const request = await L.ok(finance, `/live/ledger/${paid.entryId}/reversal-requests`, 'POST', { reason: 'The Rider never paid' });
    await L.ok(L.admin, `/live/reversal-requests/${request.requestId}/decision`, 'POST', { approve: true });
    const back = await L.db.vendorOrder.findUniqueOrThrow({ where: { id: v.id }, include: { order: true } });
    assert.deepEqual([back.status, back.order.status], ['READY', 'PICKING_UP']);
    await L.ok(r, `/live/rider/vendor-orders/${v.id}/payment`, 'POST', { amountPiasters: v.itemTotalPiasters });
    const fee = back.order.deliveryFeePiasters;
    assert.equal((await L.ok(r, `/live/rider/orders/${o.id}/delivery`, 'POST', { goodsPiasters: v.itemTotalPiasters, feePiasters: fee })).status, 'DELIVERED');
    const p = await position(r);
    assert.equal(p.goods_paid_to_shops_piasters, v.itemTotalPiasters, 'the undone payment does not count');
  });

  it('FIN-01: after a pickup a customer cancellation becomes a support request; it cancels, refunds and moves nothing', async () => {
    open();
    const o = await place(2, 1), r = await L.rider();
    await prepare(o); await L.assign(o, r);
    const [a] = await parts(o); await payAndHand(o, r, a);
    const rows = () => L.db.cashLedgerEntry.count({ where: { orderId: o.id } }), before = { rows: await rows(), order: await L.db.order.findUniqueOrThrow({ where: { id: o.id } }) };
    const asked = await L.ok(o.customer, `/live/orders/${o.id}/cancel`, 'POST', { reason: 'Synthetic: I will not be home' });
    assert.equal(asked.needsSupport, true); assert.equal(asked.status, before.order.status, 'the order goes on');
    assert.deepEqual(asked.awaitingReturn, []);
    const ticket = await L.db.supportTicket.findUniqueOrThrow({ where: { id: asked.supportTicketId }, include: { messages: true } });
    assert.deepEqual([ticket.orderId, ticket.openedById, ticket.topic, ticket.status], [o.id, o.customer.id, 'DELIVERY', 'OPEN']);
    assert.match(ticket.messages[0].body, /Synthetic: I will not be home/);
    const after = await L.db.order.findUniqueOrThrow({ where: { id: o.id } });
    assert.deepEqual([after.status, await rows()], [before.order.status, before.rows], 'no status change and no money row');
    assert.equal(await L.db.cancellationRequest.count({ where: { orderId: o.id } }), 0);
    const again = await L.ok(o.customer, `/live/orders/${o.id}/cancel`, 'POST', { reason: 'Synthetic: asking again' });
    assert.equal(again.supportTicketId, asked.supportTicketId, 'one open request per order');
    assert.equal(await L.db.supportTicket.count({ where: { orderId: o.id } }), 1);
    const stranger = await L.user('CUSTOMER'); assert.equal((await L.api(stranger, `/live/orders/${o.id}/cancel`, 'POST', { reason: 'x' })).status, 404);
    const staff = await L.ok(L.admin, `/live/orders/${o.id}/cancel`, 'POST', { reason: 'Synthetic: staff decided after the request' });
    assert.equal(staff.needsSupport, undefined); assert.deepEqual(staff.awaitingReturn, [a.id]);
  });

  it('lets a shop refuse its part, and stops sandbox orders and other Riders at the door', async () => {
    open();
    const o = await place(1, 2), [v] = await parts(o);
    const before = (await L.db.product.findFirstOrThrow({ where: { branchId: v.branchId } })).stockQuantity;
    await L.ok(L.merchantOf(v.branchId), `/vendor-orders/${v.id}/status`, 'PATCH', { status: 'CANCELLED', expectedVersion: v.version, reason: 'Out of stock' });
    assert.equal((await L.db.order.findUniqueOrThrow({ where: { id: o.id } })).status, 'CANCELLED');
    assert.equal((await L.db.product.findFirstOrThrow({ where: { branchId: v.branchId } })).stockQuantity, before + 1);
    roads(true); const sandbox = await L.order(1); roads(false);
    const other = await L.rider();
    const [s] = await parts(sandbox);
    assert.equal((await L.api(other, `/live/rider/vendor-orders/${s.id}/payment`, 'POST', { amountPiasters: s.itemTotalPiasters })).status, 404);
    const real = await place(1), [w] = await parts(real);
    assert.equal((await L.api(other, `/live/rider/vendor-orders/${w.id}/payment`, 'POST', { amountPiasters: w.itemTotalPiasters })).status, 404, 'not this Rider\'s order');
    await assert.rejects(L.db.cashLedgerEntry.create({ data: { kind: 'CUSTOMER_FEE_COLLECTION', amountPiasters: 100, riderId: other.profileId, orderId: sandbox.id, customerId: sandbox.customer.id, actorId: other.id, actorRole: 'RIDER', occurredAt: new Date(), idempotencyKey: randomUUID() } }), /real orders only/);
    const late = await L.ok(L.admin, `/live/regions/${L.region.id}/overdue`);
    assert.ok(Array.isArray(late));
  });

  it('refuses an order above the cash limit or beyond the open-order count', async () => {
    open();
    process.env.LIVE_COD_MAX_ORDER_PIASTERS = '100';
    const { customer, cart: c, quote } = await cart(1);
    assert.equal((await L.api(customer, '/live/orders', 'POST', { cartVersion: c.version, quoteId: quote.id })).status, 409);
    open(); process.env.LIVE_COD_MAX_OPEN_ORDERS = '1';
    await L.ok(customer, '/live/orders', 'POST', { cartVersion: c.version, quoteId: quote.id });
    const again = await L.ok(customer, '/cart', 'POST', { regionId: L.region.id });
    const next = await L.ok(customer, `/cart/items/${L.products[0].id}`, 'PUT', { qty: 1, expectedVersion: again.version });
    const q2 = await L.ok(customer, '/quotes', 'POST', { cartVersion: next.version, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic real destination', destinationLat: 27.009, destinationLng: 31.009, locationConsent: true });
    assert.equal((await L.api(customer, '/live/orders', 'POST', { cartVersion: next.version, quoteId: q2.id })).status, 409);
  });
  it('answers a repeat of a placed order with that order, also when it took the last open place or the region closed since', async () => {
    open(); process.env.LIVE_COD_MAX_OPEN_ORDERS = '1';
    const { customer, cart: c, quote } = await cart(1), key = randomUUID(), body = { cartVersion: c.version, quoteId: quote.id };
    const send = (as = key, extra = {}) => L.api(customer, '/live/orders', 'POST', { ...body, ...extra }, as);
    const first = await send();
    assert.equal(first.status, 201, JSON.stringify(first.body));
    assert.deepEqual(await send(), first, 'the order itself filled the last open place');
    process.env.LIVE_COD_REGIONS = '';
    assert.deepEqual(await send(), first, 'the region closed for new orders meanwhile');
    assert.equal((await send(randomUUID())).status, 503, 'a new order is still refused there');
    open(); process.env.LIVE_COD_MAX_OPEN_ORDERS = '1';
    assert.equal((await send(key, { cartVersion: c.version + 1 })).status, 409, 'the key of one order never answers for another');
    assert.equal((await send(randomUUID())).body.message, 'Finish your open orders first', 'and the limit still holds for a new order');
    assert.equal(await L.db.order.count({ where: { customerId: customer.id } }), 1);
    // Sent twice at the same moment: both get the one order.
    const two = await cart(1), same = randomUUID(), again = () => L.api(two.customer, '/live/orders', 'POST', { cartVersion: two.cart.version, quoteId: two.quote.id }, same);
    const [a, b] = await Promise.all([again(), again()]);
    assert.deepEqual([a.status, b.status, b.body.id], [201, 201, a.body.id], JSON.stringify([a.body, b.body]));
    assert.equal(await L.db.order.count({ where: { customerId: two.customer.id } }), 1);
    open();
  });

  it('leaves room for prices while a cart is edited, then asks to wait instead of saying the service is off', async () => {
    const { customer, cart: c } = await cart(1);
    const price = n => L.api(customer, '/quotes', 'POST', { cartVersion: c.version, vehicleType: 'MOTORCYCLE', destinationText: `Synthetic place ${n}`, destinationLat: 27.009, destinationLng: 31.009, locationConsent: true });
    for (let n = 0; n < 12; n++) assert.equal((await price(n)).status, 201, `price ${n + 2} of the minute`);
    // The count is moved on instead of asking until it is full.
    const keyHash = createHash('sha256').update(`quote:create\u0000${customer.id}`).digest('hex');
    await L.db.attemptCounter.update({ where: { scope_keyHash: { scope: 'quote:create', keyHash } }, data: { count: 30 } });
    const refused = await price(99);
    assert.deepEqual([refused.status, refused.body.message], [429, 'Quote rate limit; retry later']);
  });

  it('takes no real order for goods that cost nothing: the Rider could never pay the shop for them', async () => {
    open();
    const { id, pricePiasters } = L.products[2];
    await L.db.product.update({ where: { id }, data: { pricePiasters: 0, version: { increment: 1 } } });
    try {
      const { customer, cart: c, quote } = await cart(1, 1, 2);
      assert.equal(c.items[0].available, false, 'the cart names the line to remove, before the order is refused');
      const refused = await L.api(customer, '/live/orders', 'POST', { cartVersion: c.version, quoteId: quote.id });
      assert.equal(refused.status, 409); assert.match(refused.body.message, /no price/);
      assert.equal(await L.db.order.count({ where: { customerId: customer.id } }), 0);
    } finally { await L.db.product.update({ where: { id }, data: { pricePiasters, version: { increment: 1 } } }); }
  });

  it('a customer who cancels from «طلباتي» is not locked out of ordering again', async () => {
    open(); process.env.LIVE_COD_MAX_OPEN_ORDERS = '1';
    const o = await place(1), [v] = await parts(o);
    const stock = async () => (await L.db.product.findFirstOrThrow({ where: { branchId: v.branchId } })).stockQuantity, before = await stock();
    const reorder = async () => {
      const again = await L.ok(o.customer, '/cart', 'POST', { regionId: L.region.id });
      const next = await L.ok(o.customer, `/cart/items/${L.products[0].id}`, 'PUT', { qty: 1, expectedVersion: again.version });
      const q = await L.ok(o.customer, '/quotes', 'POST', { cartVersion: next.version, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic real destination', destinationLat: 27.009, destinationLng: 31.009, locationConsent: true });
      return L.api(o.customer, '/live/orders', 'POST', { cartVersion: next.version, quoteId: q.id });
    };
    const refused = await reorder();
    assert.equal(refused.status, 409); assert.equal(refused.body.message, 'Finish your open orders first', 'the apps show their own text for exactly these words');
    const key = randomUUID(), body = { reason: 'Synthetic: changed my mind' };
    const cancelled = await L.ok(o.customer, `/orders/${o.id}/cancellation-requests`, 'POST', body, key);
    assert.equal(cancelled.status, 'CANCELLED', 'nothing was paid, so nobody has to review it');
    assert.equal((await L.ok(o.customer, `/orders/${o.id}/cancellation-requests`, 'POST', body, key)).status, 'CANCELLED', 'a replay is answered');
    assert.equal((await L.api(o.customer, `/orders/${o.id}/cancellation-requests`, 'POST', body)).status, 409, 'a finished order is not cancelled twice');
    assert.equal(await stock(), before + 1, 'restocked once');
    assert.equal(await L.db.cancellationRequest.count({ where: { orderId: o.id } }), 0, 'no request in the sandbox review queue');
    assert.equal((await reorder()).status, 201);
  });

  it('a paid part cancelled by staff waits for the refund, and the customer’s own request from «طلباتي» goes to support', async () => {
    open();
    const o = await place(1), r = await L.rider(); await prepare(o); await L.assign(o, r);
    const [v] = await parts(o);
    await L.ok(r, `/live/rider/vendor-orders/${v.id}/payment`, 'POST', { amountPiasters: v.itemTotalPiasters });
    assert.equal((await L.ok(o.customer, `/orders/${o.id}/cancellation-requests`, 'POST', { reason: 'Synthetic' })).needsSupport, true);
    assert.deepEqual((await L.ok(L.admin, `/live/orders/${o.id}/cancel`, 'POST', { reason: 'Synthetic' })).awaitingReturn, [v.id]);
    assert.equal((await L.db.order.findUniqueOrThrow({ where: { id: o.id } })).status, 'CANCELLATION_REQUESTED');
    const p = await place(1, 1), q = await L.rider(); await prepare(p); await L.assign(p, q);
    const [w] = await parts(p); await payAndHand(p, q, w);
    assert.equal((await L.ok(p.customer, `/orders/${p.id}/cancellation-requests`, 'POST', { reason: 'Synthetic' })).needsSupport, true);
  });

  it('an order left waiting by the old cancellation is closed by its shop, even when the shop never accepted it', async () => {
    open();
    const o = await place(1), [v] = await parts(o);
    const stock = async () => (await L.db.product.findFirstOrThrow({ where: { branchId: v.branchId } })).stockQuantity, before = await stock();
    // What the old route left behind on a real order.
    await L.db.cancellationRequest.create({ data: { orderId: o.id, requestedById: o.customer.id, reason: 'Synthetic', statusBefore: 'PENDING_CONFIRMATION', snapshot: {}, activeOrderId: o.id, idempotencyKey: randomUUID() } });
    await L.db.order.update({ where: { id: o.id }, data: { status: 'CANCELLATION_REQUESTED' } });
    const back = await L.ok(L.merchantOf(v.branchId), `/live/vendor-orders/${v.id}/returned`, 'POST', { expectedVersion: v.version });
    assert.equal(back.orderClosed, true);
    assert.equal((await L.db.order.findUniqueOrThrow({ where: { id: o.id } })).status, 'CANCELLED');
    const request = await L.db.cancellationRequest.findFirstOrThrow({ where: { orderId: o.id } });
    assert.equal(request.status, 'RESOLVED'); assert.equal(request.activeOrderId, null);
    assert.equal(await stock(), before + 1);
    const fresh = await place(1), [f] = await parts(fresh);
    assert.equal((await L.api(L.merchantOf(f.branchId), `/live/vendor-orders/${f.id}/returned`, 'POST', { expectedVersion: f.version })).status, 409, 'an order nobody cancelled is not returned');
  });

  it('sends real-order notices without the chat sandbox: each party hears only its own, in live wording', async () => {
    open();
    const saved = process.env.CHAT_SANDBOX_ENABLED;
    process.env.CHAT_SANDBOX_ENABLED = 'false';
    try {
      const o = await place(1), r = await L.rider();
      await prepare(o); await L.assign(o, r);
      const [a] = await parts(o);
      const shop = L.merchantOf(a.branchId);
      await payAndHand(o, r, a);
      const goods = (await parts(o)).reduce((s, v) => s + v.itemTotalPiasters, 0), fee = (await L.db.order.findUniqueOrThrow({ where: { id: o.id } })).deliveryFeePiasters;
      await L.ok(r, `/live/rider/orders/${o.id}/delivery`, 'POST', { goodsPiasters: goods, feePiasters: fee });
      const kinds = async who => (await L.ok(who, '/notifications')).items.filter(n => n.orderId === o.id);
      const mine = await kinds(o.customer), theirs = await kinds(shop), rider = await kinds(r);
      assert.ok(mine.some(n => n.kind === 'LIVE_PICKED_UP') && mine.some(n => n.kind === 'LIVE_DELIVERED'), JSON.stringify(mine));
      assert.ok(!mine.some(n => n.kind === 'LIVE_SHOP_PAID'), 'the shop payment notice is for the shop only');
      assert.ok(theirs.some(n => n.kind === 'LIVE_SHOP_PAID' && n.resourceType === 'VENDOR_ORDER'), JSON.stringify(theirs));
      assert.ok(!theirs.some(n => n.kind === 'LIVE_DELIVERED'));
      assert.ok(rider.some(n => n.kind === 'DISPATCH_OFFERED' && n.resourceType === 'RIDER_WORK'), JSON.stringify(rider));
      for (const n of [...mine, ...theirs, ...rider]) { assert.equal(n.isSandbox, false); assert.doesNotMatch(n.title, /تجريبي/); }
      const stranger = await L.user('CUSTOMER');
      assert.equal((await kinds(stranger)).length, 0);
      assert.equal((await L.api(stranger, `/notifications/${mine[0].id}/read`, 'POST')).status, 404, 'nobody reads a notice of someone else');
      await L.ok(o.customer, `/notifications/${mine[0].id}/read`, 'POST');
      assert.equal((await kinds(o.customer)).find(n => n.id === mine[0].id).read, true);
    } finally { if (saved === undefined) delete process.env.CHAT_SANDBOX_ENABLED; else process.env.CHAT_SANDBOX_ENABLED = saved; }
  });
  it('opens chat on a real order only with LIVE_CHAT_ENABLED, and only to the parties of the order', async () => {
    open();
    const saved = { chat: process.env.CHAT_SANDBOX_ENABLED, live: process.env.LIVE_CHAT_ENABLED };
    process.env.CHAT_SANDBOX_ENABLED = 'false'; delete process.env.LIVE_CHAT_ENABLED;
    try {
      const o = await place(2), r = await L.rider();
      await prepare(o); await L.assign(o, r);
      const [a, b] = await parts(o);
      const key = () => randomUUID().replaceAll('-', '');
      assert.equal((await L.api(o.customer, `/orders/${o.id}/chat/rider`, 'POST', { text: 'وصلت؟' }, key())).status, 503, 'off by default');
      process.env.LIVE_CHAT_ENABLED = 'true';
      await L.ok(o.customer, `/orders/${o.id}/chat/rider`, 'POST', { text: 'أنا عند البوابة' }, key());
      const seen = await L.ok(r, `/orders/${o.id}/chat/rider`);
      assert.equal(seen.items.at(-1).body, 'أنا عند البوابة'); assert.equal(seen.isSandbox, false); assert.equal(seen.retentionHours, null);
      assert.ok((await L.ok(r, '/notifications')).items.some(n => n.kind === 'CHAT_MESSAGE' && n.orderId === o.id));
      await L.ok(L.merchantOf(a.branchId), `/vendor-orders/${a.id}/chat`, 'POST', { text: 'المنتج متاح' }, key());
      assert.equal((await L.api(L.merchantOf(b.branchId), `/vendor-orders/${a.id}/chat`)).status, 404, 'another shop of the same order');
      assert.equal((await L.api(L.merchantOf(a.branchId), `/orders/${o.id}/chat/rider`)).status, 404, 'a shop in the Rider conversation');
      assert.equal((await L.api(await L.user('CUSTOMER'), `/orders/${o.id}/chat/rider`)).status, 404, 'a stranger');
      assert.equal(await L.db.auditLog.count({ where: { entityId: o.id, action: 'SANDBOX_CHAT_SENT' } }), 0);
      delete process.env.LIVE_CHAT_ENABLED;
      assert.ok(!(await L.ok(r, '/notifications')).items.some(n => n.kind === 'CHAT_MESSAGE' && n.orderId === o.id), 'switched off: its notices are hidden, the list still works');
    } finally {
      if (saved.chat === undefined) delete process.env.CHAT_SANDBOX_ENABLED; else process.env.CHAT_SANDBOX_ENABLED = saved.chat;
      if (saved.live === undefined) delete process.env.LIVE_CHAT_ENABLED; else process.env.LIVE_CHAT_ENABLED = saved.live;
    }
  });
  const withChat = async work => {
    const saved = { CHAT_SANDBOX_ENABLED: process.env.CHAT_SANDBOX_ENABLED, LIVE_CHAT_ENABLED: process.env.LIVE_CHAT_ENABLED };
    Object.assign(process.env, { CHAT_SANDBOX_ENABLED: 'false', LIVE_CHAT_ENABLED: 'true' });
    try { await work(); } finally { for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  };
  const underway = async (n = 1) => { const o = await place(n), r = await L.rider(); await prepare(o); await L.assign(o, r); return { o, r, vs: await parts(o) }; };
  const say = (actor, o, channel, text) => L.ok(actor, `/orders/${o.id}/chat/${channel}`, 'POST', { text });

  it('keeps the Rider\'s conversations of a delivered order readable and reportable for a day, for that Rider only', async () => {
    open();
    await withChat(async () => {
      const { o, r, vs: [v, quiet] } = await underway(2), shop = L.merchantOf(v.branchId), other = await L.rider(), chat = `/orders/${o.id}/chat/rider`, shopChat = `/vendor-orders/${v.id}/chat/rider`;
      const words = await say(r, o, 'rider', 'رسالة قبل التسليم');
      await say(r, o, `rs-${v.id}`, 'أنا قدام المحل');
      const listed = async actor => (await L.ok(actor, '/chats')).items.filter(i => i.orderId === o.id).map(i => i.channel);
      assert.deepEqual([(await listed(r)).sort(), (await listed(L.merchantOf(quiet.branchId))).sort()], [['rider', `rs-${v.id}`, `rs-${quiet.id}`].sort(), [quiet.id, `rs-${quiet.id}`].sort()], 'every conversation while the order is open');
      await payAndHand(o, r, v); await payAndHand(o, r, quiet);
      const order = await L.db.order.findUniqueOrThrow({ where: { id: o.id } });
      await L.ok(r, `/live/rider/orders/${o.id}/delivery`, 'POST', { goodsPiasters: v.itemTotalPiasters + quiet.itemTotalPiasters, feePiasters: order.deliveryFeePiasters });
      assert.equal((await L.db.dispatchAssignment.findUniqueOrThrow({ where: { orderId: o.id } })).active, false, 'the delivery ended the assignment');
      for (const [actor, path] of [[o.customer, chat], [r, chat], [shop, shopChat], [r, shopChat]]) {
        const page = await L.ok(actor, path);
        assert.deepEqual([page.closed, page.items.length], [true, 1], `${actor.role} ${path}`);
        assert.equal((await L.api(actor, path, 'POST', { text: 'متأخر' })).status, 409, 'read only');
      }
      assert.ok((await listed(o.customer)).includes('rider')); assert.deepEqual((await listed(r)).sort(), ['rider', `rs-${v.id}`].sort()); assert.ok((await listed(shop)).includes(`rs-${v.id}`));
      assert.deepEqual(await listed(L.merchantOf(quiet.branchId)), [quiet.id], 'nobody wrote between the Rider and this shop: nothing to read back');
      assert.equal((await L.ok(o.customer, `${chat}/reports`, 'POST', { messageId: words.id, reason: 'Synthetic: rude words' })).status, 'OPEN');
      assert.ok((await L.ok(o.customer, '/notifications')).items.some(n => n.kind === 'CHAT_MESSAGE' && n.orderId === o.id), 'its notice still opens it');
      assert.equal((await L.api(other, chat)).status, 404);
      const mine = async () => (await L.ok(o.customer, '/live/customer/orders')).find(x => x.id === o.id);
      await L.ok(o.customer, `/live/orders/${o.id}/receipt`, 'POST', { answer: 'DISPUTED', note: 'Synthetic: something is missing' });
      assert.deepEqual([(await mine()).status, (await mine()).chatAvailable], ['DISPUTED', false], 'a disputed order has nobody to write to');
      assert.equal((await L.ok(o.customer, chat)).closed, true);
      await L.db.$executeRaw`UPDATE "Order" SET "updatedAt" = now() - interval '25 hours' WHERE id = ${o.id}`;
      for (const [actor, path] of [[o.customer, chat], [r, chat], [shop, shopChat]]) assert.equal((await L.api(actor, path)).status, 404, 'gone a day later');
      assert.deepEqual([await listed(o.customer), await listed(r)], [[], []]);
    });
  });
  it('reading a conversation reads its notices, and only who stopped the messages can allow them again', async () => {
    open();
    await withChat(async () => {
      const { o, r, vs: [v] } = await underway(), shop = L.merchantOf(v.branchId), chat = `/orders/${o.id}/chat/rider`;
      const [, second, third] = [await say(r, o, 'rider', 'واحد'), await say(r, o, 'rider', 'اتنين'), await say(r, o, 'rider', 'تلاتة')];
      const fromShop = await say(shop, o, v.id, 'المنتج متاح');
      await L.ok(o.customer, `${chat}/read`, 'POST', { sequence: second.sequence });
      const waiting = await L.db.chatNotice.findMany({ where: { orderId: o.id, recipientId: o.customer.id, kind: 'CHAT_MESSAGE', readAt: null }, select: { messageId: true } });
      assert.deepEqual(waiting.map(n => n.messageId).sort(), [third.id, fromShop.id].sort(), 'not the later message, nor another conversation');
      const shown = (await L.ok(o.customer, '/notifications')).items.filter(n => n.kind === 'CHAT_MESSAGE' && n.channel === 'rider');
      assert.deepEqual(shown.map(n => n.read), [false, true, true]);

      const state = async (actor, path = chat) => { const page = await L.ok(actor, path); return [page.closed, page.blocked, page.blockedByMe]; };
      await L.ok(r, `${chat}/block`, 'POST', { blocked: true });
      assert.deepEqual([await state(r), await state(o.customer)], [[true, true, true], [true, true, false]]);
      await L.ok(o.customer, `${chat}/block`, 'POST', { blocked: false });
      assert.deepEqual(await state(o.customer), [true, true, false], 'the other side cannot lift it');
      await L.ok(r, `${chat}/block`, 'POST', { blocked: false });
      assert.deepEqual([await state(r), await state(o.customer)], [[false, false, false], [false, false, false]]);

      // A shop's worker stops the messages and then leaves the shop: the people still there can write again.
      const worker = await L.user('MERCHANT', 'second worker'), shopChat = `/orders/${o.id}/chat/${v.id}`;
      await L.db.branchMembership.create({ data: { userId: worker.id, branchId: v.branchId } });
      await L.ok(worker, `${shopChat}/block`, 'POST', { blocked: true });
      assert.deepEqual(await state(shop, shopChat), [true, true, false]);
      await L.db.branchMembership.deleteMany({ where: { userId: worker.id } });
      assert.deepEqual(await state(o.customer, shopChat), [false, false, false]);
      await say(o.customer, o, v.id, 'تمام شكرًا');
    });
  });
  it('skips notices of what a person may no longer open, and still reaches every other notice once', async () => {
    open();
    const { o } = await underway(), customer = o.customer;
    const expected = (await L.db.chatNotice.findMany({ where: { recipientId: customer.id, channel: 'order' }, select: { id: true } })).map(n => n.id).sort();
    assert.ok(expected.length >= 1); assert.notEqual(process.env.LIVE_CHAT_ENABLED, 'true');
    // Chat is off here, so notices of messages are hidden. First 45 of them in front of the order's notices, then 110.
    const hide = n => L.db.chatNotice.createMany({ data: Array.from({ length: n }, () => ({ orderId: o.id, channel: 'rider', recipientId: customer.id, messageId: `m-${randomUUID()}` })) });
    await hide(45);
    const first = await L.ok(customer, '/notifications');
    assert.deepEqual([first.items.map(n => n.id).sort(), first.nextBefore], [expected, null], 'the list goes on behind the hidden ones');
    await hide(65);
    const seen = [];
    let pages = 0;
    for (let next = ''; next !== null; pages++) { assert.ok(pages < 5); const page = await L.ok(customer, `/notifications${next && `?before=${next}`}`); seen.push(...page.items.map(n => n.id)); next = page.nextBefore; }
    assert.ok(pages > 1); assert.deepEqual(seen.sort(), expected);
    assert.equal((await L.api(customer, '/notifications?before=nobody')).status, 404);
  });
  it('lets a region administrator pause new real orders from the portal, while open orders carry on', async () => {
    open();
    const o = await place(1), r = await L.rider();
    await prepare(o); await L.assign(o, r);
    const pause = (actor, paused) => L.api(actor, `/live/regions/${L.region.id}/pause`, 'POST', { paused, reason: 'Synthetic incident drill' });
    assert.equal((await pause(o.customer, true)).status, 403);
    assert.equal((await pause(L.support, true)).status, 403);
    assert.equal((await pause(L.admin, true)).status, 201);
    assert.equal((await L.ok(o.customer, `/live/regions/${L.region.id}/status`)).paused, true);
    const { customer, cart: c, quote } = await cart(1);
    assert.equal((await L.api(customer, '/live/orders', 'POST', { cartVersion: c.version, quoteId: quote.id })).status, 503, 'no new real order');
    const [a] = await parts(o);
    await L.ok(r, `/live/rider/vendor-orders/${a.id}/payment`, 'POST', { amountPiasters: a.itemTotalPiasters }), 'the open order carries on';
    await pause(L.admin, false);
    await L.ok(customer, '/live/orders', 'POST', { cartVersion: c.version, quoteId: quote.id });
    assert.deepEqual((await L.db.auditLog.findMany({ where: { entityId: L.region.id, action: { in: ['LIVE_REGION_PAUSED', 'LIVE_REGION_RESUMED'] } }, orderBy: { createdAt: 'asc' } })).map(a => a.action), ['LIVE_REGION_PAUSED', 'LIVE_REGION_RESUMED']);
  });
});
