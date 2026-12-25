import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { RoadRouting } from '../dist/logistics/routing.js';
import { commissionOf } from '../dist/cod/shop-commission.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// «العمولة» (docs/production/SHOP_COMMISSION.md; owner, 25 December 2026): each shop's own percentage of its goods, 0 % until
// staff set one, and the percentages of deliveries and rides on the same page. Synthetic people, shops and roads only.
const rules = { LIVE_COD_MAX_ORDER_PIASTERS: '1000000', LIVE_COD_MAX_OPEN_ORDERS: '20', LIVE_COD_SHOP_ACCEPT_MINUTES: '10', LIVE_COD_WEEK_START: '6' };
const names = ['LIVE_COD_REGIONS', 'LOGISTICS_DISPATCH_ENABLED', 'LIVE_RETURN_WINDOW_HOURS', ...Object.keys(rules)];
let L, finance, finance2, superAdmin; const saved = {};

describe('Shop commission', { concurrency: false }, () => {
  before(async () => {
    for (const n of names) saved[n] = process.env[n];
    L = await openRecoveryLab({ vendors: 2 });
    L.app.get(RoadRouting).provider = { matrix: async (points, vehicle) => { const seconds = points.map(a => points.map(b => a.lat === b.lat && a.lng === b.lng ? 0 : 120)); return { seconds, meters: seconds.map(r => r.map(n => n * 8)), provider: 'test-roads', profile: `osrm-${vehicle.toLowerCase()}`, isMock: false, obtainedAt: Date.now() }; } };
    Object.assign(process.env, { LOGISTICS_DISPATCH_ENABLED: 'true', LIVE_COD_REGIONS: L.region.id, LIVE_RETURN_WINDOW_HOURS: '48' }, rules);
    superAdmin = await L.user('SUPER_ADMIN'); finance = await L.user('FINANCE'); finance2 = await L.user('FINANCE');
    for (const f of [finance, finance2]) await L.db.regionMembership.create({ data: { userId: f.id, regionId: L.region.id } });
    await L.ok(superAdmin, `/admin/regions/${L.region.id}/services/SHOP_PICKUP`, 'PUT', { enabled: true, reason: 'Synthetic pickup rollout', expectedVersion: 0 });
  }, { timeout: 180_000 });
  after(async () => { await L?.close(); for (const n of names) if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; });

  const page = (who = superAdmin) => L.ok(who, `/commission/regions/${L.region.id}`);
  const shop = async (branchId, who) => (await page(who)).shops.find(s => s.branchId === branchId);
  const branchOf = i => L.products[i].branchId;
  const setRate = async (branchId, commissionBps, who = superAdmin) => { const now = await shop(branchId); return now.commissionBps === commissionBps ? now : L.ok(who, `/commission/shops/${branchId}`, 'PUT', { commissionBps, expectedVersion: now.version, reason: 'Synthetic percentage' }); };
  const statement = (who, branchId, query = '') => L.ok(who, `/commission/shops/${branchId}/statement${query}`);
  const owed = async branchId => (await statement(superAdmin, branchId)).position.outstandingPiasters;
  const entries = where => L.db.shopCommissionEntry.findMany({ where, orderBy: [{ recordedAt: 'asc' }, { id: 'asc' }] });

  async function cart(count) {
    const customer = await L.user('CUSTOMER');
    let c = await L.ok(customer, '/cart', 'POST', { regionId: L.region.id });
    for (const p of L.products.slice(0, count)) c = await L.ok(customer, `/cart/items/${p.id}`, 'PUT', { qty: 2, expectedVersion: c.version });
    return { customer, c };
  }
  async function placed(count = 2) {
    const { customer, c } = await cart(count);
    const quote = await L.ok(customer, '/quotes', 'POST', { cartVersion: c.version, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic real destination', destinationLat: 27.009, destinationLng: 31.009, locationConsent: true });
    const o = await L.ok(customer, '/live/orders', 'POST', { cartVersion: c.version, quoteId: quote.id });
    return { id: o.id, customer, answer: o };
  }
  const parts = o => L.db.vendorOrder.findMany({ where: { orderId: o.id }, orderBy: { id: 'asc' }, include: { items: true } });
  const ready = async o => { for (const v of await parts(o)) { let version = v.version; for (const status of ['ACCEPTED', 'PREPARING', 'READY']) version = (await L.ok(L.merchantOf(v.branchId), `/vendor-orders/${v.id}/status`, 'PATCH', { status, expectedVersion: version, reason: 'Synthetic preparation' })).version; } };
  async function deliver(o, key) {
    await ready(o);
    const rider = await L.rider(); await L.assign(o, rider);
    const all = await parts(o), order = await L.db.order.findUniqueOrThrow({ where: { id: o.id } });
    for (const v of all) await L.ok(rider, `/live/rider/vendor-orders/${v.id}/payment`, 'POST', { amountPiasters: v.itemTotalPiasters });
    const body = { goodsPiasters: all.reduce((s, v) => s + v.itemTotalPiasters, 0), feePiasters: order.deliveryFeePiasters };
    const done = await L.ok(rider, `/live/rider/orders/${o.id}/delivery`, 'POST', body, key);
    return { ...o, rider, parts: all, order, body, done };
  }

  it('rounds the commission down to a whole piaster', () => {
    assert.deepEqual([commissionOf(999, 1000), commissionOf(9, 1000), commissionOf(10_000, 0), commissionOf(2_000_000_000, 10_000)], [99, 0, 0, 2_000_000_000]);
  });

  it('starts every shop at 0 %: a delivered order owes nothing and writes no row', async () => {
    const before = await page();
    assert.ok(before.shops.length >= 2); assert.ok(before.shops.every(s => s.commissionBps === 0 && s.version === 0 && s.since === null && s.outstandingPiasters === 0));
    assert.deepEqual([before.canSet, before.canPay], [true, true]);
    const o = await deliver(await placed());
    assert.equal(await L.db.shopCommissionEntry.count({ where: { vendorOrder: { orderId: o.id } } }), 0);
    assert.ok(o.parts.every(v => v.commissionBpsSnapshot === 0));
  });

  it('sets a different percentage for each shop, with a version, a reason and an audit row; only region admins may', async () => {
    const [a, b] = [branchOf(0), branchOf(1)], path = `/commission/shops/${a}`, body = { commissionBps: 1000, expectedVersion: 0, reason: 'Synthetic agreement' };
    for (const who of [L.support, finance, L.merchantOf(a), await L.user('CUSTOMER')]) assert.equal((await L.api(who, path, 'PUT', body)).status, 403);
    const elsewhere = await L.db.region.create({ data: { name: 'Synthetic elsewhere', slug: `else-${randomUUID().slice(0, 8)}` } }), stranger = await L.user('ADMIN');
    await L.db.regionMembership.create({ data: { userId: stranger.id, regionId: elsewhere.id } });
    assert.equal((await L.api(stranger, path, 'PUT', body)).status, 404, 'an administrator of another region');
    for (const bad of [{ ...body, commissionBps: 10_001 }, { ...body, commissionBps: -1 }, { ...body, commissionBps: 12.5 }, { ...body, reason: '' }, { ...body, more: 1 }]) assert.equal((await L.api(L.admin, path, 'PUT', bad)).status, 400, JSON.stringify(bad));
    const key = randomUUID(), set = await L.ok(L.admin, path, 'PUT', body, key);
    assert.deepEqual([set.commissionBps, set.version], [1000, 1]);
    assert.deepEqual(await L.ok(L.admin, path, 'PUT', body, key), set, 'the same press twice is one change');
    assert.equal((await L.api(L.admin, path, 'PUT', { ...body, commissionBps: 1100 })).status, 409, 'an old page');
    assert.equal((await L.api(L.admin, path, 'PUT', { ...body, expectedVersion: 1 })).status, 409, 'the same percentage again');
    await setRate(b, 1500);
    assert.deepEqual([(await shop(a)).commissionBps, (await shop(b)).commissionBps], [1000, 1500]);
    const audit = await L.db.auditLog.findFirstOrThrow({ where: { action: 'SHOP_COMMISSION_SET', entityId: a } });
    assert.deepEqual([audit.detailJson.commissionBps, audit.detailJson.before, audit.detailJson.reason], [1000, 0, 'Synthetic agreement']);
  });

  it('keeps the percentage of the moment the customer ordered, and says nothing about it to the customer or the Rider', async () => {
    const [a] = [branchOf(0)];
    await setRate(a, 1000);
    const o = await placed(); await setRate(a, 2000);
    const later = await placed(1);
    const snap = async x => (await parts(x)).find(v => v.branchId === a).commissionBpsSnapshot;
    assert.deepEqual([await snap(o), await snap(later)], [1000, 2000]);
    const d = await deliver(o), part = d.parts.find(v => v.branchId === a);
    const [row] = await entries({ vendorOrderId: part.id });
    assert.deepEqual([row.kind, row.goodsPiasters, row.commissionBps, row.amountPiasters], ['ACCRUAL', part.itemTotalPiasters, 1000, Math.floor(part.itemTotalPiasters / 10)]);
    for (const said of [o.answer, d.done, await L.ok(o.customer, '/live/customer/orders'), await L.ok(o.customer, `/orders/${o.id}`), await L.ok(d.rider, '/rider/statement').catch(() => null)]) assert.doesNotMatch(JSON.stringify(said ?? ''), /commissionBpsSnapshot|shopCommission/i);
  });

  it('a delivery adds each shop its own commission once; the shop is still paid in full and the Rider account does not move', async () => {
    const [a, b] = [branchOf(0), branchOf(1)]; await setRate(a, 1000); await setRate(b, 1500);
    const before = { a: await owed(a), b: await owed(b) }, key = randomUUID(), o = await deliver(await placed(), key);
    const [pa, pb] = [a, b].map(id => o.parts.find(v => v.branchId === id));
    assert.deepEqual([await owed(a) - before.a, await owed(b) - before.b], [commissionOf(pa.itemTotalPiasters, 1000), commissionOf(pb.itemTotalPiasters, 1500)]);
    assert.deepEqual(await L.ok(o.rider, `/live/rider/orders/${o.id}/delivery`, 'POST', o.body, key), o.done, 'a repeated press');
    assert.equal(await L.db.shopCommissionEntry.count({ where: { vendorOrder: { orderId: o.id } } }), 2);
    const cash = await L.db.cashLedgerEntry.findMany({ where: { orderId: o.id } }), of = kind => cash.filter(r => r.kind === kind).reduce((s, r) => s + r.amountPiasters, 0);
    assert.equal(of('MERCHANT_GOODS_PAYMENT'), pa.itemTotalPiasters + pb.itemTotalPiasters, 'the shops get the full price of their goods');
    assert.equal(of('RIDER_COMMISSION_ACCRUAL'), o.order.commissionPiasters, 'the Rider owes the commission on the delivery fee only');
  });

  it('counts the commission on an order the customer collects at the shop', async () => {
    const a = branchOf(0); await setRate(a, 1000);
    const { customer, c } = await cart(1), o = await L.ok(customer, '/live/orders', 'POST', { cartVersion: c.version, fulfilment: 'PICKUP' });
    let [v] = await parts(o); const before = await owed(a);
    assert.equal(v.commissionBpsSnapshot, 1000);
    await L.ok(L.merchantOf(a), `/vendor-orders/${v.id}/status`, 'PATCH', { status: 'PREPARING', readyInMinutes: 15, expectedVersion: v.version, reason: 'Synthetic pickup' });
    [v] = await parts(o); await L.ok(L.merchantOf(a), `/vendor-orders/${v.id}/status`, 'PATCH', { status: 'READY', expectedVersion: v.version, reason: 'Synthetic pickup' });
    [v] = await parts(o); assert.equal(await owed(a), before, 'nothing before the customer has the goods');
    await L.ok(L.merchantOf(a), `/live/vendor-orders/${v.id}/pickup-collected`, 'POST', { expectedVersion: v.version });
    assert.equal(await owed(a) - before, commissionOf(v.itemTotalPiasters, 1000));
    assert.equal(await L.db.cashLedgerEntry.count({ where: { orderId: o.id } }), 0, 'still no cash row');
  });

  it('owes nothing for an order that was cancelled', async () => {
    const a = branchOf(0); await setRate(a, 1000);
    const o = await placed(1), before = await owed(a);
    const said = await L.ok(o.customer, `/live/orders/${o.id}/cancel`, 'POST', { reason: 'Synthetic change of mind' });
    assert.doesNotMatch(JSON.stringify(said), /commissionBpsSnapshot/);
    assert.deepEqual([await owed(a), await L.db.shopCommissionEntry.count({ where: { vendorOrder: { orderId: o.id } } })], [before, 0]);
  });

  it('takes the commission of returned goods off when the shop refunds the customer, and puts it back when that refund is undone', async () => {
    const a = branchOf(0); await setRate(a, 1000);
    const o = await deliver(await placed(1)), [v] = o.parts, merchant = L.merchantOf(a), full = commissionOf(v.itemTotalPiasters, 1000), before = await owed(a);
    const asked = await L.ok(o.customer, `/live/orders/${o.id}/returns`, 'POST', { vendorOrderId: v.id, items: [{ orderItemId: v.items[0].id, qty: 1 }], reason: 'DAMAGED' });
    await L.ok(L.support, `/live/returns/${asked.id}/decision`, 'POST', { approve: true, note: 'Synthetic', expectedVersion: 1 });
    await L.ok(merchant, `/live/returns/${asked.id}/received`, 'POST', { expectedVersion: 2, restock: false });
    assert.equal(await owed(a), before, 'the goods back alone change nothing');
    const credit = full - commissionOf(v.itemTotalPiasters - asked.goodsPiasters, 1000); assert.ok(credit > 0);
    const refund = async () => (await L.ok(merchant, `/live/returns/${asked.id}/refund`, 'POST', { amountPiasters: asked.goodsPiasters }));
    await refund(); assert.equal(await owed(a), before - credit);
    const paid = await L.db.cashLedgerEntry.findFirstOrThrow({ where: { liveReturnCaseId: asked.id, kind: 'SHOP_CUSTOMER_REFUND' } });
    const undo = await L.ok(finance, `/live/ledger/${paid.id}/reversal-requests`, 'POST', { reason: 'Synthetic: the refund never happened' });
    await L.ok(finance2, `/live/reversal-requests/${undo.requestId}/decision`, 'POST', { approve: true });
    assert.equal(await owed(a), before, 'the refund did not happen, so the commission is owed again');
    await refund(); assert.equal(await owed(a), before - credit);
    assert.deepEqual((await entries({ vendorOrderId: v.id })).map(r => r.kind), ['ACCRUAL', 'RETURN_CREDIT', 'RETURN_CREDIT_UNDONE', 'RETURN_CREDIT']);
  });

  /** A row as it was recorded while a second person still had to confirm it. */
  const waits = async (branchId, kind, amountPiasters, more = {}) => (await L.db.shopCommissionEntry.create({ data: { branchId, kind, amountPiasters, actorId: finance.id, actorRole: 'FINANCE', occurredAt: new Date(), idempotencyKey: randomUUID(), ...more } })).id;

  it('records what a shop pays: never more than it owes, never the same receipt twice, and one person is enough', async () => {
    const a = branchOf(0); await setRate(a, 1000); await deliver(await placed(1));
    const start = await owed(a), path = `/commission/shops/${a}/payments`, body = { amountPiasters: 100, evidenceReference: `synthetic-${randomUUID().slice(0, 8)}` };
    for (const who of [L.support, L.merchantOf(a), await L.user('CUSTOMER')]) assert.equal((await L.api(who, path, 'POST', body)).status, 403);
    assert.equal((await L.api(finance, path, 'POST', { ...body, amountPiasters: start + 1 })).status, 409, 'more than it owes');
    for (const bad of [{ ...body, amountPiasters: 0 }, { amountPiasters: 100 }]) assert.equal((await L.api(finance, path, 'POST', bad)).status, 400);
    const key = randomUUID(), paid = await L.ok(finance, path, 'POST', body, key);
    assert.deepEqual(await L.ok(finance, path, 'POST', body, key), paid, 'a retry replays it');
    assert.deepEqual([paid.answer, await owed(a)], ['CONFIRMED', start - 100]);
    assert.equal((await L.api(finance2, path, 'POST', body)).status, 409, 'the same receipt and amount');
    assert.deepEqual(await L.db.shopCommissionAnswer.findMany({ where: { entryId: paid.entryId }, select: { answer: true, actorId: true } }), [{ answer: 'CONFIRMED', actorId: finance.id }]);
    assert.ok(!(await page(finance)).waiting.some(w => w.id === paid.entryId), 'nothing waits for anyone'); assert.ok((await shop(a)).lastPaidAt);
    assert.equal((await L.api(finance2, `/commission/entries/${paid.entryId}/answer`, 'POST', { answer: 'DISPUTED', note: 'x' })).status, 409, 'answered once; a wrong one is reversed');
  });

  it('two payments at the same moment cannot take off more than the shop owes', async () => {
    const b = branchOf(1); await setRate(b, 1500); await deliver(await placed(2));
    const all = await owed(b), sent = await Promise.all([1, 2, 3].map(n => L.api(finance, `/commission/shops/${b}/payments`, 'POST', { amountPiasters: all, evidenceReference: `synthetic-race-${n}-${randomUUID().slice(0, 6)}` })));
    assert.deepEqual(sent.map(r => r.status).sort(), [201, 409, 409]); assert.equal(await owed(b), 0);
    await L.ok(finance, `/commission/entries/${sent.find(r => r.status === 201).body.entryId}/reversal`, 'POST', { reason: 'Synthetic race' });
    assert.equal(await owed(b), all);
  });

  it('a waiver and a reversal count at once, by one person, and a cancelled row is cancelled once', async () => {
    const a = branchOf(0); await setRate(a, 1000); await deliver(await placed(1));
    const start = await owed(a); assert.equal((await L.api(finance, `/commission/shops/${a}/waivers`, 'POST', { amountPiasters: start + 1, reason: 'x' })).status, 409);
    const waive = await L.ok(finance, `/commission/shops/${a}/waivers`, 'POST', { amountPiasters: 50, reason: 'Synthetic goodwill' }); assert.equal(await owed(a), start - 50);
    const undo = `/commission/entries/${waive.entryId}/reversal`, both = await Promise.all([L.api(finance, undo, 'POST', { reason: 'Synthetic: wrong shop' }), L.api(finance2, undo, 'POST', { reason: 'Synthetic: wrong shop' })]);
    assert.deepEqual(both.map(r => r.status).sort(), [201, 409], 'cancelled once'); assert.equal(await owed(a), start);
    const row = (await statement(finance, a)).rows.find(r => r.id === waive.entryId); assert.deepEqual([row.answer, row.reversed, row.reversalOpen, row.note], ['CONFIRMED', true, false, 'Synthetic goodwill']);
    assert.equal((await statement(finance, a)).position.waivedPiasters, 0, 'a cancelled waiver is not among the waived');
    const [accrual] = await entries({ branchId: a, kind: 'ACCRUAL' });
    assert.equal((await L.api(finance, `/commission/entries/${accrual.id}/reversal`, 'POST', { reason: 'x' })).status, 409, 'an order\'s commission is waived, not reversed');
    assert.equal((await L.api(finance2, `/commission/entries/${accrual.id}/answer`, 'POST', { answer: 'CONFIRMED' })).status, 404);
  });

  it('a row that still waits from before is answered by anyone who handles money, also by whoever recorded it', async () => {
    const a = branchOf(0); await setRate(a, 1000); await deliver(await placed(1));
    const start = await owed(a), answer = (id, body, who = finance) => L.api(who, `/commission/entries/${id}/answer`, 'POST', body);
    const paid = await waits(a, 'PAYMENT', 100, { evidenceReference: 'synthetic-old-1' }); assert.equal(await owed(a), start - 100, 'a payment counts while it waits');
    const seen = (await page(finance)).waiting.find(w => w.id === paid); assert.deepEqual([seen.kind, seen.mine, seen.amountPiasters], ['PAYMENT', true, 100]);
    assert.equal((await L.api(finance, `/commission/entries/${paid}/reversal`, 'POST', { reason: 'x' })).status, 409, 'it is answered, not reversed');
    assert.equal((await answer(paid, { answer: 'CONFIRMED' }, L.support)).status, 403); assert.equal((await answer(paid, { answer: 'DISPUTED' })).status, 400, 'a refusal says why');
    assert.equal((await answer(paid, { answer: 'DISPUTED', note: 'Synthetic: no money came' })).status, 201); assert.equal(await owed(a), start, 'a payment that never came does not count');
    assert.equal((await answer(paid, { answer: 'CONFIRMED' }, finance2)).status, 409, 'answered once');
    const waive = await waits(a, 'WAIVER', 40, { note: 'Synthetic old waiver' }); assert.equal(await owed(a), start, 'a waiver waits');
    assert.equal((await answer(waive, { answer: 'CONFIRMED' })).status, 201); assert.equal(await owed(a), start - 40);
    const undo = await waits(a, 'REVERSAL', 40, { note: 'Synthetic old reversal', reversalOfId: waive }); assert.equal(await owed(a), start - 40, 'and so does a reversal');
    assert.equal((await L.api(finance, `/commission/entries/${waive}/reversal`, 'POST', { reason: 'again' })).status, 409);
    assert.equal((await answer(undo, { answer: 'DISPUTED', note: 'Synthetic: it was right' }, finance2)).status, 201); assert.equal(await owed(a), start - 40);
    assert.ok(!(await page(finance)).waiting.some(w => [paid, waive, undo].includes(w.id)));
  });

  it('a cancelled payment is not the shop\'s last payment, nor among what it paid', async () => {
    const b = branchOf(1); await setRate(b, 1500); await deliver(await placed(2));
    const [start, before] = [(await statement(finance, b)).position, (await shop(b)).lastPaidAt];
    const paid = await L.ok(finance, `/commission/shops/${b}/payments`, 'POST', { amountPiasters: 10, evidenceReference: `synthetic-undone-${randomUUID().slice(0, 6)}` });
    assert.ok((await shop(b)).lastPaidAt); assert.equal((await statement(finance, b)).position.paidPiasters, start.paidPiasters + 10);
    await L.ok(finance, `/commission/entries/${paid.entryId}/reversal`, 'POST', { reason: 'Synthetic: another shop paid it' });
    assert.deepEqual([(await statement(finance, b)).position, (await shop(b)).lastPaidAt], [start, before]);
  });

  it('every step is in the audit log of the region, and the change of a percentage says why', async () => {
    const seen = async action => (await L.ok(L.admin, `/admin/audit?regionId=${L.region.id}&action=${action}`)).items;
    assert.ok((await seen('SHOP_COMMISSION_SET')).some(row => row.reason === 'Synthetic agreement'));
    for (const action of ['PAYMENT_RECORDED', 'PAYMENT_CONFIRMED', 'PAYMENT_REFUSED', 'WAIVER_REQUESTED', 'WAIVER_CONFIRMED', 'REVERSAL_REQUESTED', 'REVERSAL_CONFIRMED', 'REVERSAL_REFUSED']) assert.ok((await seen(`SHOP_COMMISSION_${action}`)).length, action);
    assert.ok((await L.ok(L.admin, `/admin/regions/${L.region.id}/activity`)).items.some(row => row.action === 'SHOP_COMMISSION_SET'));
  });

  it('shows a shop its own account and nobody else\'s, without staff notes or names', async () => {
    const [a, b] = [branchOf(0), branchOf(1)], merchant = L.merchantOf(a);
    const mine = await L.ok(merchant, '/commission/own'); assert.deepEqual(mine.map(r => r.branchId), [a]);
    assert.equal(mine[0].outstandingPiasters, await owed(a));
    const s = await statement(merchant, a); assert.equal(s.openingPiasters + s.rows.reduce((sum, r) => sum + r.signedPiasters, 0), s.closingPiasters); assert.equal(s.closingPiasters, s.position.outstandingPiasters); assert.equal(s.canPay, false);
    assert.doesNotMatch(JSON.stringify(s), /"note"|"reason"|setBy|answerNote|actorId|Synthetic goodwill/);
    assert.equal((await L.api(merchant, `/commission/shops/${b}/statement`)).status, 404); assert.equal((await L.api(merchant, `/commission/regions/${L.region.id}`)).status, 403);
    for (const who of [await L.user('CUSTOMER'), await L.rider()]) { assert.equal((await L.api(who, '/commission/own')).status, 403); assert.equal((await L.api(who, `/commission/shops/${a}/statement`)).status, 403); }
    const month = await statement(finance, a, `?monthOf=${new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' }).slice(0, 7)}`); assert.deepEqual([month.period, month.closingPiasters], ['MONTH', month.position.outstandingPiasters]);
    const early = await statement(finance, a, '?weekOf=2025-01-04'); assert.deepEqual([early.openingPiasters, early.rows.length, early.closingPiasters], [0, 0, 0]);
    assert.equal((await L.api(finance, `/commission/shops/${a}/statement?weekOf=2025-01-04&monthOf=2025-01`)).status, 400);
    const later = await statement(finance, a, '?weekOf=2099-01-10'); assert.deepEqual([later.rows.length, later.openingPiasters, later.closingPiasters], [0, later.position.outstandingPiasters, later.position.outstandingPiasters]);
    for (const row of month.rows) assert.equal(row.signedPiasters === 0, row.answer === 'DISPUTED' || (row.kind !== 'ACCRUAL' && row.kind !== 'PAYMENT' && !row.kind.startsWith('RETURN') && row.answer === null), `${row.kind} ${row.answer}`);
  });

  it('changes the percentage of deliveries and rides without touching their prices', async () => {
    const before = (await page()).delivery.find(r => r.vehicleType === 'MOTORCYCLE'), path = `/commission/regions/${L.region.id}/delivery/MOTORCYCLE`, body = { commissionBps: before.commissionBps + 100, expectedVersion: before.version, reason: 'Synthetic change' };
    const old = await L.db.pricingRule.findFirstOrThrow({ where: { regionId: L.region.id, vehicleType: 'MOTORCYCLE' }, orderBy: { version: 'desc' } });
    for (const who of [finance, L.support, L.merchantOf(branchOf(0))]) assert.equal((await L.api(who, path, 'PUT', body)).status, 403);
    const set = await L.ok(L.admin, path, 'PUT', body); assert.deepEqual([set.commissionBps, set.version], [before.commissionBps + 100, before.version + 1]);
    const now = await L.db.pricingRule.findFirstOrThrow({ where: { regionId: L.region.id, vehicleType: 'MOTORCYCLE' }, orderBy: { version: 'desc' } });
    for (const field of ['basePiasters', 'perStartedKmPiasters', 'extraPickupPiasters', 'minPiasters']) assert.equal(now[field], old[field], field);
    assert.equal((await L.api(L.admin, path, 'PUT', body)).status, 409, 'an old page');
    assert.equal((await L.api(L.admin, `/commission/regions/${L.region.id}/rides/CAR`, 'PUT', { commissionBps: 1000, expectedVersion: 1, reason: 'x' })).status, 409, 'no ride price yet');
    await L.ok(L.admin, `/admin/regions/${L.region.id}/vehicles/CAR/ride-tariffs`, 'POST', { basePiasters: 3000, perStartedKmPiasters: 800, minPiasters: 5000, commissionBps: 1500, reason: 'Synthetic fare' });
    await L.ok(L.admin, `/commission/regions/${L.region.id}/rides/CAR`, 'PUT', { commissionBps: 1200, expectedVersion: 1, reason: 'Synthetic change' });
    assert.ok((await L.ok(L.admin, `/admin/audit?regionId=${L.region.id}&action=RIDE_TARIFF_VERSION_CREATED&entity=RideTariff`)).items.length >= 2);
    const ride = await L.db.rideTariff.findFirstOrThrow({ where: { regionId: L.region.id, vehicleType: 'CAR' }, orderBy: { version: 'desc' } }); assert.deepEqual([ride.version, ride.commissionBps, ride.basePiasters, ride.perStartedKmPiasters, ride.minPiasters], [2, 1200, 3000, 800, 5000]);
    assert.equal((await L.api(L.admin, `/commission/regions/${L.region.id}/parcels/CAR`, 'PUT', body)).status, 404);
  });

  it('adds up the month by service and what is still owed', async () => {
    const p = await page(), riders = await L.db.cashLedgerEntry.aggregate({ where: { rider: { regionId: L.region.id }, kind: 'RIDER_COMMISSION_ACCRUAL', reversedBy: null }, _sum: { amountPiasters: true } });
    assert.equal(p.month.shopDeliveryPiasters, riders._sum.amountPiasters); assert.deepEqual([p.month.parcelsPiasters, p.month.anythingPiasters, p.month.ridesPiasters], [0, 0, 0]);
    assert.equal(p.month.shopsPiasters, p.shops.reduce((s, x) => s + x.monthPiasters, 0)); assert.ok(p.month.shopsPiasters > 0);
    assert.equal(p.outstanding.shopsPiasters, p.shops.reduce((s, x) => s + Math.max(0, x.outstandingPiasters), 0)); assert.equal(p.outstanding.ridersPiasters, riders._sum.amountPiasters);
    assert.equal((await page(L.support)).canPay, false); assert.equal((await page(finance)).canSet, false);
  });

  it('PostgreSQL refuses a wrong, changed or removed row whatever the service does', async () => {
    const a = branchOf(0); await setRate(a, 1000);
    const waiting = await placed(1), [undelivered] = await parts(waiting), [accrual] = await entries({ branchId: a, kind: 'ACCRUAL' }), part = accrual.vendorOrderId;
    const row = extra => ({ branchId: a, kind: 'ACCRUAL', amountPiasters: 1, actorId: superAdmin.id, actorRole: 'SUPER_ADMIN', occurredAt: new Date(), idempotencyKey: randomUUID(), ...extra }), refused = (work, match) => assert.rejects(work, match);
    const goods = undelivered.itemTotalPiasters;
    await refused(L.db.shopCommissionEntry.create({ data: row({ vendorOrderId: undelivered.id, goodsPiasters: goods, commissionBps: 1000, amountPiasters: Math.floor(goods / 10) }) }), /own percentage/);
    await refused(L.db.shopCommissionEntry.create({ data: row({ vendorOrderId: part, goodsPiasters: accrual.goodsPiasters, commissionBps: accrual.commissionBps, amountPiasters: accrual.amountPiasters }) }), /Unique|unique/);
    await refused(L.db.shopCommissionEntry.create({ data: row({ kind: 'RETURN_CREDIT', vendorOrderId: part, amountPiasters: accrual.amountPiasters + 1 }) }), /Return credits/);
    await refused(L.db.shopCommissionEntry.create({ data: row({ kind: 'RETURN_CREDIT', branchId: branchOf(1), vendorOrderId: part }) }), /that shop/);
    await refused(L.db.shopCommissionEntry.create({ data: row({ kind: 'REVERSAL', reversalOfId: accrual.id, amountPiasters: accrual.amountPiasters, note: 'x' }) }), /payment or waiver/);
    await refused(L.db.shopCommissionEntry.create({ data: row({ kind: 'PAYMENT' }) }), /ShopCommissionEntry_valid/);
    await refused(L.db.shopCommissionAnswer.create({ data: { entryId: accrual.id, answer: 'CONFIRMED', actorId: finance.id, actorRole: 'FINANCE', idempotencyKey: randomUUID() } }), /Only a payment/);
    await refused(L.db.shopCommissionEntry.update({ where: { id: accrual.id }, data: { amountPiasters: 1 } }), /only added/);
    await refused(L.db.shopCommissionEntry.delete({ where: { id: accrual.id } }), /only added/);
    await refused(L.db.shopCommissionRate.updateMany({ where: { branchId: a }, data: { commissionBps: 0 } }), /only added/);
    await refused(L.db.vendorOrder.update({ where: { id: undelivered.id }, data: { commissionBpsSnapshot: 0 } }), /fixed/);
  });
});
