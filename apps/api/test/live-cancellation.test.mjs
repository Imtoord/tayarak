import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { DispatchService } from '../dist/logistics/dispatch.js';
import { RoadRouting } from '../dist/logistics/routing.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// The whole cancellation life of a real cash order, through the public API: every stage, several shops, several people
// at once, and what is left for the next order. Synthetic people, shops and amounts in a schema of its own.
const rules = { LIVE_COD_MAX_ORDER_PIASTERS: '1000000', LIVE_COD_MAX_OPEN_ORDERS: '2', LIVE_COD_SHOP_ACCEPT_MINUTES: '10', LIVE_COD_WEEK_START: '6' };
const names = ['LIVE_COD_REGIONS', 'LOGISTICS_DISPATCH_ENABLED', ...Object.keys(rules)];
const reason = 'Synthetic cancellation';
let L; const saved = {};

describe('Cancelling a real order', { concurrency: false }, () => {
  before(async () => {
    for (const n of names) saved[n] = process.env[n];
    L = await openRecoveryLab({ vendors: 3 });
    // Not marked mock: stands in for real roads, which tests do not have.
    L.app.get(RoadRouting).provider = { matrix: async (points, vehicle) => { const seconds = points.map(a => points.map(b => a.lat === b.lat && a.lng === b.lng ? 0 : 120)); return { seconds, meters: seconds.map(r => r.map(n => n * 8)), provider: 'test-roads', profile: `osrm-${vehicle.toLowerCase()}`, isMock: false, obtainedAt: Date.now() }; } };
    Object.assign(process.env, { LOGISTICS_DISPATCH_ENABLED: 'true', LIVE_COD_REGIONS: L.region.id }, rules);
  }, { timeout: 180_000 });
  after(async () => { await L?.close(); for (const n of names) if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; });

  // ---- Steps ---------------------------------------------------------------------------------------------------------
  /** A real order over shops [from, from + n). The answer is returned as it came, so a refusal can be checked. */
  async function tryPlace(customer, n = 1, from = 0) {
    let cart = await L.ok(customer, '/cart', 'POST', { regionId: L.region.id });
    for (const p of L.products.slice(from, from + n)) cart = await L.ok(customer, `/cart/items/${p.id}`, 'PUT', { qty: 2, expectedVersion: cart.version });
    const quote = await L.ok(customer, '/quotes', 'POST', { cartVersion: cart.version, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic real destination', destinationLat: 27.009, destinationLng: 31.009, locationConsent: true });
    return L.api(customer, '/live/orders', 'POST', { cartVersion: cart.version, quoteId: quote.id });
  }
  async function place(n = 1, from = 0, customer) {
    customer ??= await L.user('CUSTOMER');
    const placed = await tryPlace(customer, n, from);
    assert.equal(placed.status, 201, JSON.stringify(placed.body));
    return { id: placed.body.id, customer };
  }
  const order = o => L.db.order.findUniqueOrThrow({ where: { id: o.id } });
  const shopIndex = v => L.branches.findIndex(x => x.id === v.branchId);
  const parts = async o => (await L.db.vendorOrder.findMany({ where: { orderId: o.id } })).sort((a, b) => shopIndex(a) - shopIndex(b));
  const part = v => L.db.vendorOrder.findUniqueOrThrow({ where: { id: v.id } });
  /** Stock of the three shops' products, in shop order. */
  const stock = async () => Promise.all(L.products.map(async p => (await L.db.product.findUniqueOrThrow({ where: { id: p.id } })).stockQuantity));
  const status = async (v, to) => L.api(L.merchantOf(v.branchId), `/vendor-orders/${v.id}/status`, 'PATCH', { status: to, expectedVersion: (await part(v)).version, reason: 'Synthetic step' });
  const step = async (v, ...to) => { for (const next of to) { const r = await status(v, next); assert.equal(r.status, 200, `${next}: ${JSON.stringify(r.body)}`); } };
  const ready = v => step(v, 'ACCEPTED', 'PREPARING', 'READY');
  const pay = (r, v) => L.api(r, `/live/rider/vendor-orders/${v.id}/payment`, 'POST', { amountPiasters: v.itemTotalPiasters });
  const answer = (v, entryId, value = 'CONFIRMED') => L.ok(L.merchantOf(v.branchId), `/live/vendor-orders/${v.id}/answer`, 'POST', { entryId, answer: value });
  const handover = async v => L.api(L.merchantOf(v.branchId), `/live/vendor-orders/${v.id}/handover`, 'POST', { expectedVersion: (await part(v)).version });
  const pickUp = async (r, v) => { const paid = await pay(r, v); assert.equal(paid.status, 201); await answer(v, paid.body.entryId); assert.equal((await handover(v)).status, 201); };
  const returned = async v => L.api(L.merchantOf(v.branchId), `/live/vendor-orders/${v.id}/returned`, 'POST', { expectedVersion: (await part(v)).version });
  const refund = async (r, v) => { const row = await L.ok(r, `/live/rider/vendor-orders/${v.id}/refund`, 'POST', {}); await answer(v, row.entryId); return row; };
  const deliver = async (r, o, goodsPiasters) => L.api(r, `/live/rider/orders/${o.id}/delivery`, 'POST', { goodsPiasters, feePiasters: (await order(o)).deliveryFeePiasters });
  /** «طلباتي» and the live orders screen use different routes; both must mean the same thing. */
  const cancel = (actor, o, { old = false, key } = {}) => L.api(actor, old ? `/orders/${o.id}/cancellation-requests` : `/live/orders/${o.id}/cancel`, 'POST', { reason }, key);
  const offerTo = async (o, r) => {
    const job = await L.ok(L.admin, `/admin/dispatch/orders/${o.id}/match`, 'POST', { reason: 'Synthetic matching' });
    const offer = job.offers.find(x => x.riderId === r.profileId && x.state === 'OFFERED');
    const id = offer?.id ?? (await L.ok(L.admin, `/admin/dispatch/jobs/${job.id}/manual-assign`, 'POST', { riderId: r.profileId, reason: 'Synthetic', expectedVersion: job.version })).offerId;
    return { id, jobId: job.id };
  };
  const ledger = async o => {
    const sums = {};
    for (const row of await L.db.cashLedgerEntry.findMany({ where: { orderId: o.id } })) sums[row.kind] = (sums[row.kind] ?? 0) + row.amountPiasters;
    return sums;
  };
  const audits = (o, action) => L.db.auditLog.count({ where: { entityId: o.id, action } });
  const notices = (o, actor, kind) => L.db.chatNotice.count({ where: { orderId: o.id, recipientId: actor.id, kind } });
  const route = r => L.db.dispatchRoute.findUnique({ where: { riderId: r.profileId }, include: { assignments: { where: { active: true } } } });
  /** A real order as the old «طلباتي» route left it on staging: a waiting request, a frozen job and a frozen route. */
  const leaveStuck = async o => {
    const request = await L.db.cancellationRequest.create({ data: { orderId: o.id, requestedById: o.customer.id, reason, statusBefore: (await order(o)).status, snapshot: {}, activeOrderId: o.id, idempotencyKey: randomUUID() } });
    await L.db.order.update({ where: { id: o.id }, data: { status: 'CANCELLATION_REQUESTED', version: { increment: 1 } } });
    await L.db.dispatchJob.updateMany({ where: { orderId: o.id }, data: { state: 'FROZEN', version: { increment: 1 } } });
    await L.db.dispatchOffer.updateMany({ where: { job: { orderId: o.id }, state: 'OFFERED' }, data: { state: 'REVOKED' } });
    const assignment = await L.db.dispatchAssignment.findUnique({ where: { orderId: o.id } });
    if (assignment?.active) await L.db.dispatchRoute.update({ where: { id: assignment.routeId }, data: { isFrozen: true, version: { increment: 1 } } });
    return request;
  };
  async function assertClosed(o, stockBefore) {
    assert.equal((await order(o)).status, 'CANCELLED');
    if (stockBefore) assert.deepEqual(await stock(), stockBefore, 'every unit is back once');
    assert.equal(await L.db.dispatchAssignment.count({ where: { orderId: o.id, active: true } }), 0, 'no Rider holds it');
    assert.equal(await L.db.dispatchOffer.count({ where: { job: { orderId: o.id }, state: 'OFFERED' } }), 0, 'no offer is open');
    const job = await L.db.dispatchJob.findUnique({ where: { orderId: o.id } });
    if (job) assert.equal(job.state, 'COMPLETED');
    const sums = await ledger(o);
    for (const kind of ['RIDER_COMMISSION_ACCRUAL', 'CUSTOMER_GOODS_COLLECTION', 'CUSTOMER_FEE_COLLECTION']) assert.equal(sums[kind], undefined, `no ${kind} on a cancelled order`);
    assert.equal(sums.MERCHANT_GOODS_PAYMENT ?? 0, sums.MERCHANT_GOODS_REFUND ?? 0, 'the Rider has back what was paid');
  }
  const withLimit = async (limit, work) => { process.env.LIVE_COD_MAX_OPEN_ORDERS = limit; try { await work(); } finally { process.env.LIVE_COD_MAX_OPEN_ORDERS = rules.LIVE_COD_MAX_OPEN_ORDERS; } };

  // ---- Stages (1 to 6) -----------------------------------------------------------------------------------------------
  for (const old of [true, false]) it(`closes at once before the shop accepts and while it prepares, and frees the customer's place (${old ? '«طلباتي»' : 'live'} route)`, async () => {
    const customer = await L.user('CUSTOMER'), units = await stock();
    const a = await place(1, 0, customer), b = await place(2, 0, customer);
    assert.equal((await tryPlace(customer)).status, 409, 'two open orders are the limit');
    const [p, q] = await parts(b); await step(p, 'ACCEPTED', 'PREPARING'); await step(q, 'ACCEPTED');
    for (const o of [a, b]) {
      const r = await cancel(customer, o, { old });
      assert.equal(r.status, 201); assert.deepEqual([r.body.status, r.body.awaitingReturn], ['CANCELLED', []]);
      await assertClosed(o);
    }
    assert.deepEqual(await stock(), units);
    const again = await tryPlace(customer); assert.equal(again.status, 201);
    await cancel(customer, { id: again.body.id });
  });

  it('stops every shop action on a cancelled order, and each screen reads the same', async () => {
    const o = await place(), [v] = await parts(o); await step(v, 'ACCEPTED');
    await cancel(o.customer, o);
    const shop = L.merchantOf(v.branchId);
    for (const to of ['ACCEPTED', 'PREPARING', 'READY', 'CANCELLED']) assert.equal((await status(v, to)).status, 409, to);
    assert.equal((await handover(v)).status, 409); assert.equal((await returned(v)).status, 409, 'it was restocked already');
    const row = (await L.ok(shop, '/vendor-orders')).items.find(x => x.id === v.id);
    assert.deepEqual([row.status, row.masterStatus], ['CANCELLED', 'CANCELLED']);
    assert.equal((await L.ok(L.admin, `/orders/${o.id}`)).status, 'CANCELLED');
    const mine = (await L.ok(o.customer, '/live/customer/orders')).find(x => x.id === o.id);
    assert.deepEqual([mine.status, mine.canCancel, mine.toPayPiasters], ['CANCELLED', false, 0]);
    const listed = (await L.ok(o.customer, '/orders')).items.find(x => x.id === o.id), kept = await order(o);
    assert.equal(listed.canRequestCancellation, false);
    assert.equal(listed.totalPiasters, kept.productsTotalPiasters + kept.deliveryFeePiasters, 'what the cancelled order was for');
    assert.ok(listed.items.length > 0, 'and what was in it');
    assert.equal(await notices(o, shop, 'ORDER_CANCELLATION'), 1, 'the shop is told once');
  });

  it('after a Rider took it but paid nothing: closes, frees the Rider for the next order and tells them', async () => {
    const units = await stock(), o = await place(2), r = await L.rider();
    for (const v of await parts(o)) await ready(v);
    await L.assign(o, r);
    assert.equal((await cancel(o.customer, o)).body.status, 'CANCELLED');
    await assertClosed(o, units);
    const left = await route(r); assert.equal(left.assignments.length, 0); assert.equal(left.isFrozen, false);
    assert.equal(left.plan.stops.filter(s => s.orderId === o.id).length, 0);
    assert.equal((await L.ok(r, '/live/rider/orders')).length, 0);
    assert.equal(await notices(o, r, 'ORDER_CANCELLATION'), 1, 'the Rider on the way to the shop is told');
    assert.equal((await L.ok(r, '/notifications')).items.filter(n => n.kind === 'ORDER_CANCELLATION').length, 1, 'and can read it');
    const [v] = await parts(o); assert.equal((await pay(r, v)).status, 404, 'nothing more to pay');
    const next = await place(), [w] = await parts(next); await ready(w); await L.assign(next, r);
    assert.equal((await route(r)).assignments[0].orderId, next.id);
    await cancel(next.customer, next);
  });

  it('after the Rider paid the shop: waits for the refund and the goods, keeps the place until then, then closes', () => withLimit('1', async () => {
    const units = await stock(), o = await place(2), r = await L.rider(), [a, b] = await parts(o);
    await ready(a); await ready(b); await L.assign(o, r);
    await answer(a, (await pay(r, a)).body.entryId);
    // Paid means picked up, so the customer asks support and staff decide.
    assert.equal((await cancel(o.customer, o, { old: true })).body.needsSupport, true);
    const asked = (await cancel(L.admin, o)).body;
    assert.deepEqual([asked.status, asked.awaitingReturn], ['CANCELLATION_REQUESTED', [a.id]]);
    assert.equal((await part(b)).status, 'CANCELLED');
    assert.equal((await tryPlace(o.customer)).status, 409, 'money is still out, so the order is still open');
    const shop = L.merchantOf(a.branchId);
    assert.equal((await L.ok(shop, '/vendor-orders')).items.find(x => x.id === a.id).cancellationRequested, true, 'the shop list knows it is being cancelled');
    assert.equal((await L.ok(shop, `/vendor-orders/${a.id}`)).cancellationRequested, true, 'and the shop order too');
    assert.equal((await handover(a)).status, 409); assert.equal((await returned(a)).status, 409, 'the refund comes first');
    assert.equal((await status(a, 'CANCELLED')).status, 409);
    // Asked again: the same answer, nothing written twice.
    const version = (await order(o)).version, again = (await cancel(o.customer, o)).body;
    assert.deepEqual([again.status, again.awaitingReturn], ['CANCELLATION_REQUESTED', [a.id]]);
    assert.equal((await order(o)).version, version); assert.equal(await audits(o, 'LIVE_ORDER_CANCELLATION'), 1);
    await refund(r, a);
    assert.equal((await L.api(r, `/live/rider/vendor-orders/${a.id}/refund`, 'POST', {})).status, 409, 'one refund');
    assert.equal((await returned(a)).body.orderClosed, true);
    assert.equal((await returned(a)).status, 409, 'restocked once');
    await assertClosed(o, units);
    assert.deepEqual(await ledger(o), { MERCHANT_GOODS_PAYMENT: a.itemTotalPiasters, MERCHANT_GOODS_REFUND: a.itemTotalPiasters });
    assert.equal((await tryPlace(o.customer)).status, 201);
  }));

  it('after a pickup: the customer asks support, support cancels, and the goods and the money go back', async () => {
    const units = await stock(), o = await place(2), r = await L.rider(), [a, b] = await parts(o);
    await ready(a); await ready(b); await L.assign(o, r); await pickUp(r, a);
    const asked = (await cancel(o.customer, o, { old: true })).body;
    assert.deepEqual([asked.needsSupport, asked.status], [true, 'PICKING_UP']);
    assert.equal((await cancel(o.customer, o)).body.supportTicketId, asked.supportTicketId, 'one request, whichever screen asks');
    assert.equal((await L.ok(L.support, `/support/orders/${o.id}`)).canCancelLive, true, 'the support desk may offer it');
    const done = (await cancel(L.support, o)).body;
    assert.deepEqual([done.status, done.awaitingReturn], ['CANCELLATION_REQUESTED', [a.id]]);
    assert.equal((await cancel(o.customer, o)).body.needsSupport, undefined, 'already being cancelled: no second request');
    assert.equal(await L.db.supportTicket.count({ where: { orderId: o.id } }), 1);
    assert.equal((await deliver(r, o, a.itemTotalPiasters)).status, 409);
    await refund(r, a); assert.equal((await returned(a)).body.orderClosed, true);
    await assertClosed(o, units);
    assert.equal((await L.ok(L.support, `/support/orders/${o.id}`)).canCancelLive, false);
  });

  it('support always sees a cancellation asked for after a pickup, also in a request that was already open or answered', async () => {
    const o = await place(), r = await L.rider(), [v] = await parts(o);
    await ready(v); await L.assign(o, r);
    const ticket = await L.ok(o.customer, '/support/tickets', 'POST', { topic: 'DELIVERY', message: 'Synthetic: where is the Rider?', orderId: o.id });
    const thread = () => L.ok(L.support, `/support/tickets/${ticket.id}`);
    await pickUp(r, v);
    assert.equal((await cancel(o.customer, o, { old: true })).body.supportTicketId, ticket.id);
    assert.match((await thread()).messages.at(-1).body, /Cancellation requested after pickup/);
    const count = (await thread()).messages.length;
    await cancel(o.customer, o); assert.equal((await thread()).messages.length, count, 'the same words add nothing while they wait');
    await L.ok(L.support, `/support/tickets/${ticket.id}/messages`, 'POST', { message: 'Synthetic answer' });
    assert.equal((await thread()).status, 'WAITING');
    await cancel(o.customer, o);
    assert.deepEqual([(await thread()).status, (await thread()).messages.length], ['OPEN', count + 2], 'it waits for staff again');
    assert.equal(await L.db.supportTicket.count({ where: { orderId: o.id } }), 1);
    await cancel(L.support, o); await refund(r, v); await returned(v); await assertClosed(o);
  });

  // ---- Several shops (7, 8) ------------------------------------------------------------------------------------------
  it('one shop refuses: the rest is confirmed, dispatched without it, paid and delivered for the right amount', async () => {
    const units = await stock(), o = await place(3), r = await L.rider(), [a, b, c] = await parts(o);
    await step(b, 'ACCEPTED'); await step(a, 'CANCELLED');
    assert.equal((await order(o)).status, 'PENDING_CONFIRMATION', 'a shop still has to answer');
    await step(c, 'ACCEPTED');
    assert.equal((await order(o)).status, 'CONFIRMED', 'every shop that is left accepted');
    for (const v of [b, c]) await step(v, 'PREPARING', 'READY');
    const offer = await offerTo(o, r), goods = b.itemTotalPiasters + c.itemTotalPiasters;
    const seen = (await L.ok(r, '/rider/self')).offers.find(x => x.id === offer.id);
    assert.deepEqual([seen.shopCount, seen.cashNeededPiasters], [2, goods], 'the offer counts only the shops that are left');
    // «خُد من العميل»: the shops that are left, after their discounts, plus the fee — what the customer pays the Rider.
    const placed = await L.db.order.findUniqueOrThrow({ where: { id: o.id }, select: { deliveryFeePiasters: true, vendorOrders: { where: { id: { in: [b.id, c.id] } }, select: { shopDiscountPiasters: true } } } });
    assert.equal(seen.customerCashPiasters, goods - placed.vendorOrders.reduce((sum, v) => sum + v.shopDiscountPiasters, 0) + placed.deliveryFeePiasters);
    await L.ok(r, `/dispatch/offers/${offer.id}/accept`, 'POST', {});
    assert.deepEqual((await route(r)).plan.stops.map(s => s.vendorOrderId ?? 'door').sort(), [b.id, c.id, 'door'].sort());
    for (const v of [b, c]) await pickUp(r, v);
    const row = await order(o); assert.equal(row.status, 'OUT_FOR_DELIVERY');
    assert.equal((await deliver(r, o, goods + a.itemTotalPiasters)).status, 409);
    assert.equal((await deliver(r, o, goods)).status, 201);
    assert.deepEqual(await ledger(o), { MERCHANT_GOODS_PAYMENT: goods, CUSTOMER_GOODS_COLLECTION: goods, CUSTOMER_FEE_COLLECTION: row.deliveryFeePiasters, RIDER_COMMISSION_ACCRUAL: row.commissionPiasters });
    assert.deepEqual(await stock(), [units[0], units[1] - 2, units[2] - 2], 'only the refused goods are back');
    assert.equal((await route(r)).assignments.length, 0);
  });

  it('a shop that refuses late: its pickup leaves the Rider\'s route and the order moves on', async () => {
    const o = await place(3), r = await L.rider(), [a, b, c] = await parts(o);
    await ready(a); await ready(b); await step(c, 'ACCEPTED', 'PREPARING'); await L.assign(o, r); await pickUp(r, a); await pickUp(r, b);
    assert.equal((await order(o)).status, 'PICKING_UP');
    await step(c, 'CANCELLED');
    assert.equal((await order(o)).status, 'OUT_FOR_DELIVERY', 'nothing is left to pick up');
    assert.deepEqual((await route(r)).plan.stops.map(s => s.kind), ['DROPOFF']);
    assert.equal((await deliver(r, o, a.itemTotalPiasters + b.itemTotalPiasters)).status, 201);
    const p = await place(2), [x, y] = await parts(p);
    await step(x, 'ACCEPTED'); await step(y, 'CANCELLED');
    assert.equal((await order(p)).status, 'CONFIRMED', 'the last answer was a refusal, and the rest had accepted');
    await step(x, 'CANCELLED'); await assertClosed(p);
  });

  it('every shop refuses: the order closes and everybody hears it once, the assigned Rider too', async () => {
    const units = await stock(), o = await place(2), r = await L.rider(), [a, b] = await parts(o);
    await step(a, 'ACCEPTED'); await L.assign(o, r);
    await step(a, 'CANCELLED'); await step(b, 'CANCELLED');
    await assertClosed(o, units);
    for (const actor of [r, o.customer]) assert.equal(await notices(o, actor, 'ORDER_CANCELLATION'), 1);
  });

  // ---- After delivery (9) --------------------------------------------------------------------------------------------
  it('a delivered order is never cancelled, by anyone; a dispute keeps its money and does not block new orders', () => withLimit('1', async () => {
    const o = await place(), r = await L.rider(), [v] = await parts(o);
    await ready(v); await L.assign(o, r); await pickUp(r, v);
    assert.equal((await deliver(r, o, v.itemTotalPiasters)).status, 201);
    const money = await ledger(o);
    for (const actor of [o.customer, L.admin]) assert.equal((await cancel(actor, o)).status, 409);
    await L.ok(o.customer, `/live/orders/${o.id}/receipt`, 'POST', { answer: 'DISPUTED', note: 'Synthetic: one item is wrong' });
    for (const actor of [o.customer, L.admin]) assert.equal((await cancel(actor, o)).status, 409, 'a disputed delivery is support\'s, not a cancellation');
    assert.equal((await cancel(o.customer, o, { old: true })).status, 409);
    assert.deepEqual([(await order(o)).status, (await part(v)).status], ['DISPUTED', 'DELIVERED']);
    assert.deepEqual(await ledger(o), money);
    const next = await tryPlace(o.customer); assert.equal(next.status, 201, 'delivered and paid: it is not an open order');
    await cancel(o.customer, { id: next.body.id });
    // Closing the account waits for the answer to the dispute, not for ever.
    const erase = async () => { const { hashPassword } = await import('../dist/identity/password.js'); await L.db.user.update({ where: { id: o.customer.id }, data: { passwordHash: await hashPassword('Synthetic pass 1') } }); return (await fetch(`${await L.app.getUrl()}/api/auth/account/deletion`, { method: 'POST', headers: { Authorization: `Bearer ${L.tokenOf(o.customer)}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'Synthetic pass 1', confirm: 'DELETE' }) })).status; };
    assert.equal(await erase(), 409);
    await L.db.supportTicket.updateMany({ where: { orderId: o.id }, data: { status: 'RESOLVED' } });
    assert.equal(await erase(), 204);
  }));

  // ---- Twice and at once (13, 14) ------------------------------------------------------------------------------------
  it('many cancel taps at once cancel once', async () => {
    const units = await stock(), o = await place(2), key = randomUUID();
    const results = await Promise.all([...Array(3).fill().map(() => cancel(o.customer, o, { key })), ...Array(3).fill().map((_, i) => cancel(o.customer, o, { old: i % 2 === 0 })), cancel(L.admin, o)]);
    assert.ok(results.every(r => [201, 409].includes(r.status)), JSON.stringify(results.map(r => r.status)));
    assert.ok(results.some(r => r.status === 201));
    await assertClosed(o, units);
    assert.equal(await audits(o, 'LIVE_ORDER_CANCELLATION'), 1);
    assert.equal(await notices(o, o.customer, 'ORDER_CANCELLATION'), 1);
  });

  it('a cancellation against the shop\'s acceptance: one state for both, stock back once', async () => {
    const units = await stock();
    for (let i = 0; i < 6; i++) {
      const o = await place(), [v] = await parts(o);
      const [stop, accept] = await Promise.all([cancel(o.customer, o, { old: i % 2 === 0 }), status(v, 'ACCEPTED')]);
      assert.equal(stop.status, 201); assert.ok([200, 409].includes(accept.status));
      await assertClosed(o, units); assert.equal((await part(v)).status, 'CANCELLED');
    }
  });

  it('a cancellation against the Rider\'s payment: recorded money is never lost, unrecorded money is never owed', async () => {
    const units = await stock(), r = await L.rider();
    for (let i = 0; i < 8; i++) {
      const o = await place(2), [a, b] = await parts(o);
      await ready(a); await ready(b); await L.assign(o, r);
      // With the other shop paid first the order is already PICKING_UP, so this payment does not touch the order row.
      if (i % 2) assert.equal((await pay(r, b)).status, 201);
      const [asked, paid] = await Promise.all([cancel(o.customer, o), pay(r, a)]);
      // A payment recorded first took the goods out of the shop: the customer's request goes to support, and staff cancel.
      assert.equal(asked.status, 201); assert.equal(!!asked.body.needsSupport, i % 2 === 1 || paid.status === 201);
      const stop = asked.body.needsSupport ? await cancel(L.admin, o) : asked;
      assert.equal(stop.status, 201); assert.ok([201, 404, 409].includes(paid.status), JSON.stringify(paid.body));
      const recorded = await L.db.cashLedgerEntry.count({ where: { vendorOrderId: a.id, kind: 'MERCHANT_GOODS_PAYMENT' } });
      assert.equal(recorded, paid.status === 201 ? 1 : 0);
      assert.equal(stop.body.awaitingReturn.includes(a.id), recorded === 1, 'a paid part always waits for its refund');
      for (const v of [a, b]) if (stop.body.awaitingReturn.includes(v.id)) {
        for (const entry of await L.db.cashLedgerEntry.findMany({ where: { vendorOrderId: v.id, acknowledgement: null } })) await answer(v, entry.id);
        await refund(r, v); assert.equal((await returned(v)).status, 201);
      }
      await assertClosed(o, units);
    }
  });

  it('a cancellation against the handover: either cancelled before it, or a support request after it', async () => {
    const units = await stock(), r = await L.rider();
    for (let i = 0; i < 6; i++) {
      const o = await place(), [v] = await parts(o);
      await ready(v); await L.assign(o, r); await answer(v, (await pay(r, v)).body.entryId);
      const [stop, hand] = await Promise.all([cancel(o.customer, o), handover(v)]);
      assert.equal(stop.status, 201); assert.ok([201, 409].includes(hand.status));
      assert.equal((await order(o)).status, hand.status === 201 ? 'OUT_FOR_DELIVERY' : 'CANCELLATION_REQUESTED');
      assert.equal(!!stop.body.needsSupport, hand.status === 201);
      if (hand.status === 201) assert.equal((await cancel(L.admin, o)).status, 201);
      await refund(r, v); assert.equal((await returned(v)).status, 201);
      await assertClosed(o, units);
    }
  });

  it('a cancellation against a Rider accepting the offer: never an assigned cancelled order', async () => {
    const r = await L.rider();
    for (let i = 0; i < 5; i++) {
      const o = await place(), [v] = await parts(o); await ready(v);
      const offer = await offerTo(o, r);
      const [stop, take] = await Promise.all([cancel(o.customer, o), L.api(r, `/dispatch/offers/${offer.id}/accept`, 'POST', {})]);
      assert.equal(stop.status, 201); assert.ok([200, 201, 409].includes(take.status), JSON.stringify(take));
      await assertClosed(o); assert.equal((await route(r))?.assignments.length ?? 0, 0);
      await L.app.get(DispatchService).advance(offer.jobId);
      await assertClosed(o);
    }
  });

  // ---- Orders left by the old route (18) -----------------------------------------------------------------------------
  it('an old stuck order is closed by its shop or by support from its recorded facts only, and frees the customer and the Rider', async () => {
    const units = await stock(), customer = await L.user('CUSTOMER'), r = await L.rider();
    // As on staging: one never accepted, one ready; here the second also has a Rider whose route the request froze.
    const a = await place(1, 0, customer), b = await place(1, 1, customer), [v] = await parts(a), [w] = await parts(b);
    await ready(w); await L.assign(b, r);
    const requests = [await leaveStuck(a), await leaveStuck(b)];
    assert.equal((await tryPlace(customer)).status, 409);
    assert.equal((await status(v, 'ACCEPTED')).status, 409); assert.equal((await pay(r, w)).status, 409, 'nobody pays for a cancelled order');
    assert.equal((await returned(v)).body.orderClosed, true, 'the shop closes the one it never accepted');
    assert.equal((await cancel(L.support, b)).body.status, 'CANCELLED', 'support closes the other');
    for (const o of [a, b]) { await assertClosed(o); assert.deepEqual(await ledger(o), {}, 'no payment, refund or return of money is invented'); }
    for (const q of requests) { const row = await L.db.cancellationRequest.findUniqueOrThrow({ where: { id: q.id } }); assert.deepEqual([row.status, row.activeOrderId], ['RESOLVED', null]); }
    assert.equal((await route(r)).isFrozen, false, 'the Rider can work again');
    const next = await place(1, 0, customer), [x] = await parts(next); await ready(x); await L.assign(next, r);
    await cancel(customer, next);
    assert.deepEqual(await stock(), units);
  });

  it('a stuck order with money out still waits for it, and one whose parts all ended just closes', async () => {
    const o = await place(2), r = await L.rider(), [a, b] = await parts(o);
    await ready(a); await ready(b); await L.assign(o, r); await answer(a, (await pay(r, a)).body.entryId);
    await leaveStuck(o);
    assert.deepEqual((await cancel(L.admin, o)).body.awaitingReturn, [a.id], 'the unpaid part is restocked, the paid one waits');
    assert.equal((await part(b)).status, 'CANCELLED'); assert.equal((await returned(a)).status, 409);
    await refund(r, a); assert.equal((await returned(a)).body.orderClosed, true); await assertClosed(o);
    assert.equal((await route(r)).isFrozen, false);
    const p = await place(), [v] = await parts(p); await leaveStuck(p);
    await L.db.vendorOrder.update({ where: { id: v.id }, data: { status: 'CANCELLED' } });
    const units = await stock(); assert.equal((await cancel(L.admin, p)).body.status, 'CANCELLED');
    await assertClosed(p, units);
  });

  it('a frozen route is freed only when no other order on it is being cancelled', async () => {
    const r = await L.rider(), a = await place(), b = await place(1, 1);
    for (const o of [a, b]) { await ready((await parts(o))[0]); await L.assign(o, r); }
    await leaveStuck(a); await leaveStuck(b);
    await cancel(L.admin, a); assert.equal((await route(r)).isFrozen, true);
    await cancel(L.admin, b); assert.equal((await route(r)).isFrozen, false);
    // Mixed: an old request beside a new cancellation that waits for its shop. Whichever ends last frees the Rider.
    const c = await place(), d = await place(1, 1), [x] = await parts(c), [y] = await parts(d);
    for (const [o, v] of [[c, x], [d, y]]) { await ready(v); await L.assign(o, r); }
    await answer(y, (await pay(r, y)).body.entryId);
    await leaveStuck(c); await cancel(L.admin, d);
    await cancel(L.admin, c); assert.equal((await route(r)).isFrozen, true);
    await refund(r, y); assert.equal((await returned(y)).body.orderClosed, true);
    assert.equal((await route(r)).isFrozen, false);
  });

  it('only the customer, or staff of the region, may cancel', async () => {
    const o = await place(), stranger = await L.user('CUSTOMER'), outside = await L.user('SUPPORT'), r = await L.rider();
    for (const [actor, code] of [[stranger, 404], [outside, 404], [r, 403], [L.merchants[0], 403]]) assert.equal((await cancel(actor, o)).status, code);
    assert.equal((await cancel(stranger, o, { old: true })).status, 404);
    assert.equal((await order(o)).status, 'PENDING_CONFIRMATION');
    await cancel(o.customer, o);
  });
});
