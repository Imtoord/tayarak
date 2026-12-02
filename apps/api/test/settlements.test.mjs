import assert from 'node:assert/strict';
import { after, before, it } from 'node:test';
import { randomUUID } from 'node:crypto';
import { openRecoveryLab } from './recovery-fixture.mjs';
import { settlementProjection } from '../dist/settlements/settlements.js';

let L, finance, reviewer, outsider;
before(async () => {
  process.env.SANDBOX_SETTLEMENTS_ENABLED = process.env.SANDBOX_SETTLEMENTS_WRITES_ENABLED = 'true';
  L = await openRecoveryLab({ vendors: 30 });
  [finance, reviewer, outsider] = [await L.user('FINANCE', 'finance one'), await L.user('FINANCE', 'finance two'), await L.user('FINANCE', 'other region')];
  for (const row of [finance, reviewer]) await L.db.regionMembership.create({ data: { userId: row.id, regionId: L.region.id } });
}, { timeout: 120000 });
after(async () => { if (L) await L.close(); delete process.env.SANDBOX_SETTLEMENTS_ENABLED; delete process.env.SANDBOX_SETTLEMENTS_WRITES_ENABLED; }, { timeout: 30000 });

async function delivered(r, n, options) {
  const o = await L.order(n, options);
  await L.advance(o); await L.assign(o, r); await L.fund(o); await L.collect(r, n); await L.deliver(o, r);
  return { ...o, row: await L.db.order.findUniqueOrThrow({ where: { id: o.id } }) };
}
const base = '/finance/settlements', dueOf = async r => (await L.ok(finance, `${base}/due?regionId=${L.region.id}`)).items.find(item => item.riderId === r.profileId);
const close = async (r, extra = {}, actor = finance, key = randomUUID()) => { const d = await dueOf(r); return L.api(actor, base, 'POST', { riderId: r.profileId, closeKind: 'EARLY', expectedDeliveries: d?.deliveries ?? 1, expectedCommissionPiasters: d?.commissionPiasters ?? 0, note: 'Synthetic early close', confirm: true, ...extra }, key); };
const act = (actor, side, row, action, extra = {}, key) => L.api(actor, `/${side}/settlements/${row.id}/events`, 'POST', { expectedVersion: row.version, action, confirm: true, ...extra }, key);
const yes = async promise => { const r = await promise; assert.ok([200, 201].includes(r.status), JSON.stringify(r)); return r.body; };
// Test clock only: deliveries are stamped by the database and cannot be backdated through any API.
const backdate = (orderId, interval) => L.db.$transaction(async tx => {
  await tx.$executeRawUnsafe('ALTER TABLE "SandboxDeliveryCompletion" DISABLE TRIGGER USER');
  await tx.$executeRawUnsafe(`UPDATE "SandboxDeliveryCompletion" SET "occurredAt"="occurredAt"-interval '${interval}' WHERE "orderId"=$1`, orderId);
  await tx.$executeRawUnsafe('ALTER TABLE "SandboxDeliveryCompletion" ENABLE TRIGGER USER');
});

it('uses Saturday weeks and calendar months in Cairo time across both summer-time changes', async () => {
  const period = async (cycle, at) => { const [row] = await L.db.$queryRaw`SELECT * FROM sandbox_settlement_period(${cycle},${new Date(at)})`; return [row.period_start.toISOString(), row.period_end.toISOString()]; };
  assert.deepEqual(await period('WEEKLY', '2026-12-02T12:00:00Z'), ['2026-11-27T22:00:00.000Z', '2026-12-04T22:00:00.000Z']);
  assert.deepEqual(await period('WEEKLY', '2026-12-04T21:59:59.999Z'), ['2026-11-27T22:00:00.000Z', '2026-12-04T22:00:00.000Z']);
  assert.equal((await period('WEEKLY', '2026-12-04T22:00:00Z'))[0], '2026-12-04T22:00:00.000Z');
  assert.deepEqual(await period('MONTHLY', '2026-12-02T12:00:00Z'), ['2026-11-30T22:00:00.000Z', '2026-12-31T22:00:00.000Z']);
  // Cairo is UTC+3 in summer, so these periods are an hour shorter or longer.
  assert.deepEqual(await period('MONTHLY', '2026-04-10T12:00:00Z'), ['2026-03-31T22:00:00.000Z', '2026-04-30T21:00:00.000Z']);
  assert.deepEqual(await period('MONTHLY', '2026-10-10T12:00:00Z'), ['2026-09-30T21:00:00.000Z', '2026-10-31T22:00:00.000Z']);
});

it('derives every state from the event history alone', () => {
  const e = (version, kind, amountPiasters = null, answersVersion = null) => ({ version, kind, amountPiasters, answersVersion });
  const state = (...events) => { const p = settlementProjection(100, events); return [p.state, p.balancePiasters, p.waitingPiasters]; };
  assert.deepEqual(state(e(1, 'CLOSED')), ['DUE', 100, 0]);
  assert.deepEqual(state(e(1, 'CLOSED'), e(2, 'RIDER_DECLARED_PAYMENT', 40)), ['IN_REVIEW', 100, 40]);
  assert.deepEqual(state(e(1, 'CLOSED'), e(2, 'RIDER_DECLARED_PAYMENT', 40), e(3, 'PAYMENT_CONFIRMED', 40, 2)), ['PARTIALLY_PAID', 60, 0]);
  assert.deepEqual(state(e(1, 'CLOSED'), e(2, 'RIDER_DECLARED_PAYMENT', 100), e(3, 'PAYMENT_CONFIRMED', 100, 2)), ['SETTLED', 0, 0]);
  assert.deepEqual(state(e(1, 'CLOSED'), e(2, 'ADJUSTMENT_PROPOSED', -120), e(3, 'ADJUSTMENT_APPROVED', -120, 2)), ['RIDER_CREDIT', -20, 0]);
  assert.deepEqual(state(e(1, 'CLOSED'), e(2, 'RIDER_DISPUTED')), ['DISPUTED', 100, 0]);
});

it('counts each delivery once across all vehicles and keeps goods apart from commission', async () => {
  for (const vehicle of ['BICYCLE', 'MOTORCYCLE', 'TUKTUK', 'CAR']) {
    const r = await L.rider(vehicle), money = await L.money(), o = await delivered(r, 1, { vehicle });
    const due = await dueOf(r);
    assert.equal(o.row.commissionPiasters, Math.floor(o.row.deliveryFeePiasters * 2000 / 10000));
    assert.deepEqual([due.deliveries, due.deliveryFeePiasters, due.commissionPiasters, due.goodsPiasters, due.periodEnded], [1, o.row.deliveryFeePiasters, o.row.commissionPiasters, 1000, false]);
    const after = await L.money(), s = await yes(close(r));
    assert.notEqual(after, money, 'goods funding is real fixture activity');
    assert.equal(await L.money(), after, 'a statement writes no goods transfer, journal, refund or legacy ledger row');
    assert.deepEqual([s.state, s.balancePiasters, s.riderEarningsPiasters, s.realMoneyMoved, s.payoutCreated], ['DUE', o.row.commissionPiasters, o.row.deliveryFeePiasters - o.row.commissionPiasters, false, false]);
    assert.equal(await dueOf(r), undefined);
    assert.equal((await close(r)).status, 409, 'nothing is left to close');
    const detail = await L.ok(r, `/rider/settlements/${s.id}`);
    assert.deepEqual([detail.lines.length, detail.lines[0].orderId, detail.lines[0].commissionBps, detail.lines[0].vehicleType], [1, o.id, 2000, vehicle]);
    assert.ok(!('riderName' in detail.settlement));
  }
});

it('closes 1, 4 and 30 vendor orders together, repeats safely and keeps later deliveries for the next statement', async () => {
  const r = await L.rider('CAR'), rows = [];
  for (const n of [1, 4, 30]) rows.push(await delivered(r, n, { vehicle: 'CAR' }));
  const due = await dueOf(r), sum = key => rows.reduce((t, o) => t + o.row[key], 0);
  assert.deepEqual([due.deliveries, due.deliveryFeePiasters, due.commissionPiasters, due.goodsPiasters], [3, sum('deliveryFeePiasters'), sum('commissionPiasters'), sum('productsTotalPiasters')]);
  assert.equal((await close(r, { expectedCommissionPiasters: due.commissionPiasters + 1 })).status, 409);
  assert.equal((await close(r, { closeKind: 'SCHEDULED' })).status, 409, 'the week is still running');
  assert.equal((await close(r, { note: undefined })).status, 400);
  assert.equal((await close(r, { confirm: false })).status, 400);
  const key = randomUUID(), body = { riderId: r.profileId, closeKind: 'EARLY', expectedDeliveries: 3, expectedCommissionPiasters: due.commissionPiasters, note: 'Synthetic early close', confirm: true };
  const same = await Promise.all([1, 2, 3].map(() => L.api(finance, base, 'POST', body, key))), other = await L.api(reviewer, base, 'POST', body);
  assert.deepEqual(same.map(x => x.status), [201, 201, 201]); assert.equal(new Set(same.map(x => x.body.id)).size, 1); assert.equal(other.status, 409);
  assert.deepEqual((await L.ok(finance, `${base}/${same[0].body.id}`)).lines.map(l => l.vendorCount), [1, 4, 30]);
  const late = await delivered(r, 1, { vehicle: 'CAR' }), next = await dueOf(r);
  assert.deepEqual([next.deliveries, next.periodStart], [1, same[0].body.periodEnd]);
  const second = await yes(close(r));
  assert.equal(second.periodStart, same[0].body.periodEnd); assert.equal(second.commissionPiasters, late.row.commissionPiasters);
  assert.equal(await L.db.sandboxSettlementLine.count({ where: { orderId: { in: [...rows, late].map(o => o.id) } } }), 4);
});

it('closes an ended week on its exact Cairo boundary and refuses to cut it short', async () => {
  const r = await L.rider(), old = await delivered(r, 1);
  await backdate(old.id, '15 days');
  const recent = await delivered(r, 1), due = await dueOf(r);
  assert.deepEqual([due.deliveries, due.periodEnded, Date.parse(due.periodEnd) - Date.parse(due.periodStart)], [1, true, 7 * 86400000]);
  assert.equal((await close(r)).status, 409, 'an ended week closes on schedule, not early');
  const s = await yes(close(r, { closeKind: 'SCHEDULED', note: undefined }));
  assert.deepEqual([s.periodStart, s.periodEnd, s.commissionPiasters, s.deliveries], [due.periodStart, due.periodEnd, old.row.commissionPiasters, 1]);
  const next = await dueOf(r);
  assert.deepEqual([next.deliveries, next.commissionPiasters, next.periodEnded], [1, recent.row.commissionPiasters, false]);
});

it('keeps the historical commission when the tariff changes later', async () => {
  const r = await L.rider('BICYCLE'), o = await delivered(r, 1, { vehicle: 'BICYCLE' });
  await L.ok(L.admin, `/admin/regions/${L.region.id}/vehicles/BICYCLE/tariffs`, 'POST', { basePiasters: 9000, perStartedKmPiasters: 100, extraPickupPiasters: 100, minPiasters: 9000, commissionBps: 5000, reason: 'Synthetic later tariff' });
  const s = await yes(close(r)), [line] = (await L.ok(finance, `${base}/${s.id}`)).lines;
  assert.deepEqual([line.commissionBps, line.commissionPiasters], [2000, o.row.commissionPiasters]);
});

it('records part payments with independent confirmation and never past the amount due', async () => {
  const r = await L.rider(); await delivered(r, 4);
  let s = await yes(close(r)); const due = s.balancePiasters, part = 100;
  const pay = { amountPiasters: part, reason: 'CASH' };
  for (const bad of [{ ...pay, amountPiasters: due + 1 }]) assert.equal((await act(r, 'rider', s, 'RIDER_DECLARED_PAYMENT', bad)).status, 409);
  for (const bad of [{ ...pay, amountPiasters: 0 }, { ...pay, amountPiasters: 1.5 }, { ...pay, reason: 'BITCOIN' }, { reason: 'CASH' }, { ...pay, answersVersion: 1 }]) assert.equal((await act(r, 'rider', s, 'RIDER_DECLARED_PAYMENT', bad)).status, 400);
  const key = randomUUID(), first = await Promise.all([1, 2].map(() => act(r, 'rider', s, 'RIDER_DECLARED_PAYMENT', pay, key)));
  assert.deepEqual(first.map(x => x.status), [201, 201]); s = first[0].body;
  assert.deepEqual([s.version, s.state, s.balancePiasters, s.waitingPiasters], [2, 'IN_REVIEW', due, part], 'a declaration is not a payment');
  assert.equal((await act(r, 'rider', s, 'RIDER_DECLARED_PAYMENT', { ...pay, amountPiasters: due - part + 1 })).status, 409);
  assert.equal((await act(r, 'rider', s, 'PAYMENT_CONFIRMED', { answersVersion: 2 })).status, 400, 'a Rider cannot confirm');
  assert.equal((await act(finance, 'finance', s, 'PAYMENT_CONFIRMED', { answersVersion: 2, amountPiasters: 1 })).status, 400, 'nobody retypes the amount');
  assert.equal((await act(finance, 'finance', s, 'PAYMENT_CONFIRMED', { answersVersion: 1 })).status, 409);
  s = await yes(act(finance, 'finance', s, 'PAYMENT_CONFIRMED', { answersVersion: 2 }));
  assert.deepEqual([s.state, s.balancePiasters, s.paidPiasters], ['PARTIALLY_PAID', due - part, part]);
  assert.equal((await act(finance, 'finance', s, 'PAYMENT_REJECTED', { answersVersion: 2, note: 'Too late' })).status, 409, 'one answer only');
  s = await yes(act(r, 'rider', s, 'RIDER_DECLARED_PAYMENT', { amountPiasters: due - part, reason: 'INSTAPAY' }));
  s = await yes(act(finance, 'finance', s, 'PAYMENT_REJECTED', { answersVersion: s.version, note: 'Not received' }));
  assert.deepEqual([s.state, s.waitingPiasters], ['PARTIALLY_PAID', 0]);
  s = await yes(act(r, 'rider', s, 'RIDER_DECLARED_PAYMENT', { amountPiasters: due - part, reason: 'VODAFONE_CASH' }));
  const version = s.version, race = await Promise.all([act(finance, 'finance', s, 'PAYMENT_CONFIRMED', { answersVersion: version }), act(reviewer, 'finance', s, 'PAYMENT_CONFIRMED', { answersVersion: version })]);
  assert.deepEqual(race.map(x => x.status).sort(), [201, 409]);
  s = (await L.ok(r, `/rider/settlements/${s.id}`)).settlement;
  assert.deepEqual([s.state, s.balancePiasters, s.actions], ['SETTLED', 0, ['RIDER_DISPUTED']]);
});

it('changes commission only through an adjustment approved by a second person', async () => {
  const r = await L.rider(); await delivered(r, 2);
  let s = await yes(close(r)); const due = s.balancePiasters, fees = s.deliveryFeePiasters;
  for (const bad of [{ amountPiasters: 10, reason: 'WRONG_FEE' }, { amountPiasters: 0, reason: 'WRONG_FEE', note: 'x' }, { amountPiasters: 10, reason: 'CASH', note: 'x' }]) assert.equal((await act(finance, 'finance', s, 'ADJUSTMENT_PROPOSED', bad)).status, 400);
  assert.equal((await act(finance, 'finance', s, 'ADJUSTMENT_PROPOSED', { amountPiasters: -fees - 1, reason: 'COMPENSATION', note: 'Too large' })).status, 409);
  s = await yes(act(finance, 'finance', s, 'ADJUSTMENT_PROPOSED', { amountPiasters: -(due + 25), reason: 'COMPENSATION', note: 'Long wait at the branch' }));
  const version = s.version;
  assert.deepEqual([s.state, s.balancePiasters, s.events.at(-1).actions], ['IN_REVIEW', due, ['ADJUSTMENT_REJECTED']]);
  assert.equal((await act(finance, 'finance', s, 'ADJUSTMENT_APPROVED', { answersVersion: version })).status, 409, 'the proposer cannot approve');
  assert.equal((await act(reviewer, 'finance', s, 'ADJUSTMENT_PROPOSED', { amountPiasters: 1, reason: 'OTHER', note: 'Second' })).status, 409);
  s = await yes(act(reviewer, 'finance', s, 'ADJUSTMENT_APPROVED', { answersVersion: version }));
  assert.deepEqual([s.state, s.balancePiasters, s.commissionPiasters, s.adjustmentsPiasters], ['RIDER_CREDIT', -25, due, -(due + 25)]);
  assert.equal((await act(r, 'rider', s, 'RIDER_DECLARED_PAYMENT', { amountPiasters: 1, reason: 'CASH' })).status, 409, 'nothing is due');
  assert.equal(s.payoutCreated, false);
});

it('answers one dispute at a time and keeps the whole audited history', async () => {
  const r = await L.rider(); await delivered(r, 1);
  let s = await yes(close(r));
  assert.equal((await act(r, 'rider', s, 'RIDER_DISPUTED')).status, 400);
  s = await yes(act(r, 'rider', s, 'RIDER_DISPUTED', { note: 'One trip looks wrong' }));
  assert.equal((await act(r, 'rider', s, 'RIDER_DISPUTED', { note: 'Again' })).status, 409);
  s = await yes(act(finance, 'finance', s, 'DISPUTE_ANSWERED', { answersVersion: s.version, note: 'Reviewed with the trip record' }));
  assert.equal(s.state, 'DUE');
  const audit = await L.db.auditLog.findMany({ where: { entityKind: 'SandboxSettlement', entityId: s.id }, orderBy: { createdAt: 'asc' } });
  assert.deepEqual(audit.map(a => a.action), ['SANDBOX_SETTLEMENT_CLOSED', 'SANDBOX_SETTLEMENT_RIDER_DISPUTED', 'SANDBOX_SETTLEMENT_DISPUTE_ANSWERED']);
  for (const t of ['SandboxSettlement', 'SandboxSettlementLine', 'SandboxSettlementEvent']) for (const sql of [`TRUNCATE "${t}" CASCADE`, `DELETE FROM "${t}"`]) await assert.rejects(L.db.$executeRawUnsafe(sql));
  await assert.rejects(L.db.$executeRawUnsafe(`UPDATE "SandboxSettlement" SET "commissionPiasters"=0`));
});

it('hides statements from other Riders, roles and regions, and from a revoked session', async () => {
  const r = await L.rider(), stranger = await L.rider(); await delivered(r, 1);
  const s = await yes(close(r)), region = `regionId=${L.region.id}`;
  assert.equal((await L.api(stranger, `/rider/settlements/${s.id}`)).status, 404);
  assert.equal((await act(stranger, 'rider', s, 'RIDER_DISPUTED', { note: 'Not mine' })).status, 404);
  for (const path of [`${base}?${region}`, `${base}/due?${region}`, `${base}/${s.id}`, `${base}/report?${region}&from=2026-12-01&to=2026-12-31`]) {
    assert.equal((await L.api(outsider, path)).status, 404, path); assert.equal((await L.api(L.support, path)).status, 403, path); assert.equal((await L.api(r, path)).status, 403, path);
  }
  assert.equal((await close(stranger, {}, outsider)).status, 404);
  assert.equal((await L.api(finance, `${base}?${region}&surprise=1`)).status, 400);
  await L.db.regionMembership.delete({ where: { userId_regionId: { userId: reviewer.id, regionId: L.region.id } } });
  assert.equal((await L.api(reviewer, `${base}/${s.id}`)).status, 404);
  await L.db.regionMembership.create({ data: { userId: reviewer.id, regionId: L.region.id } });
  await L.revoke(stranger); assert.equal((await L.api(stranger, '/rider/settlements')).status, 401);
});

it('reconciles the period report with orders, statements, branches and the merchant view', async () => {
  const [{ day }] = await L.db.$queryRaw`SELECT to_char(now() AT TIME ZONE 'Africa/Cairo','YYYY-MM-DD') AS day`, window = `from=${day}&to=${day}`;
  const report = await L.ok(finance, `${base}/report?regionId=${L.region.id}&${window}`);
  const [facts] = await L.db.$queryRaw`SELECT count(*)::int AS n,sum(o."deliveryFeePiasters")::int AS fee,sum(o."commissionPiasters")::int AS commission,sum(o."productsTotalPiasters")::int AS goods FROM "SandboxDeliveryCompletion" c JOIN "Order" o ON o.id=c."orderId" WHERE (c."occurredAt" AT TIME ZONE 'Africa/Cairo')::date=${day}::date`;
  assert.deepEqual([report.totals.deliveries, report.totals.deliveryFeePiasters, report.totals.commissionPiasters, report.totals.goodsPiasters], [facts.n, facts.fee, facts.commission, facts.goods]);
  assert.equal(report.totals.riderEarningsPiasters, facts.fee - facts.commission);
  assert.equal(report.branches.reduce((t, b) => t + b.goodsPiasters, 0), facts.goods);
  assert.ok(report.branches.every(b => b.duePiasters === 0 && b.receivedPiasters === b.goodsPiasters), 'every fixture branch was funded directly');
  assert.equal(report.vehicles.length, 4);
  const [balance] = await L.db.$queryRaw`SELECT sum(GREATEST(sandbox_settlement_balance(id),0))::int AS due FROM "SandboxSettlement"`;
  assert.equal(report.statements.commissionDuePiasters, balance.due);
  const mine = await L.ok(L.merchants[0], `/merchant/goods-statement?${window}`);
  assert.deepEqual(mine.branches, report.branches.filter(b => b.branchId === L.branches[0].id));
  assert.ok(!JSON.stringify(mine).includes('commission'), 'a merchant never sees commission');
  for (const bad of ['from=2026-12-02&to=2026-12-01', 'from=2026-02-30&to=2026-03-01', 'from=2026-01-01&to=2026-12-31', 'from=x&to=y']) assert.equal((await L.api(finance, `${base}/report?regionId=${L.region.id}&${bad}`)).status, 400, bad);
});

it('pages statements and lists only unfinished ones in the open view', async () => {
  const all = await L.ok(finance, `${base}?regionId=${L.region.id}`), open = await L.ok(finance, `${base}?regionId=${L.region.id}&view=OPEN`);
  assert.equal(all.items.length, await L.db.sandboxSettlement.count());
  assert.deepEqual(open.items.map(s => s.id), all.items.filter(s => s.state !== 'SETTLED').map(s => s.id));
  const rest = await L.ok(finance, `${base}?regionId=${L.region.id}&before=${all.items[0].id}`); assert.deepEqual(rest.items.map(s => s.id), all.items.slice(1).map(s => s.id));
});

it('rejects forged statements at the database even when the service is bypassed', async () => {
  const r = await L.rider(), o = await delivered(r, 1), d = await dueOf(r), now = new Date();
  const forge = (data, line = {}, opened = true) => L.db.$transaction(async tx => {
    const id = randomUUID(), [{ at }] = await tx.$queryRaw`SELECT transaction_timestamp()::timestamptz(3) AS at`;
    await tx.sandboxSettlement.create({ data: { id, riderId: r.profileId, riderUserId: r.id, regionId: L.region.id, cycle: 'WEEKLY', closeKind: 'EARLY', periodStart: new Date(d.periodStart), periodEnd: at, deliveries: 1, deliveryFeePiasters: d.deliveryFeePiasters, commissionPiasters: d.commissionPiasters, goodsPiasters: d.goodsPiasters, note: 'x', closedById: finance.id, closedByRole: 'FINANCE', ...data } });
    const [row] = await tx.$queryRaw`SELECT * FROM sandbox_settlement_unsettled(${r.profileId})`;
    if (line) await tx.sandboxSettlementLine.create({ data: { ...row, settlementId: id, ...line } });
    if (opened) await tx.sandboxSettlementEvent.create({ data: { id: randomUUID(), settlementId: id, version: 1, kind: 'CLOSED', actorId: finance.id, actorRole: 'FINANCE' } });
  });
  for (const bad of [{ commissionPiasters: 0 }, { deliveries: 2 }, { goodsPiasters: 1 }, { periodEnd: new Date(now.valueOf() + 60000) }, { periodStart: new Date(now.valueOf() - 60000) }, { closedById: outsider.id }, { closedById: r.id, closedByRole: 'RIDER' }, { cycle: 'MONTHLY' }]) await assert.rejects(forge(bad), undefined, JSON.stringify(bad));
  for (const bad of [{ commissionPiasters: 1 }, { vendorCount: 2 }]) await assert.rejects(forge({}, bad));
  await assert.rejects(forge({}, null), undefined, 'lines are required'); await assert.rejects(forge({}, {}, false), undefined, 'the opening event is required');
  assert.equal(await L.db.sandboxSettlementLine.count({ where: { orderId: o.id } }), 0);
  await forge({}); assert.equal(await dueOf(r), undefined);
});

it('stays closed by default and turns read-only without losing history', async () => {
  const r = await L.rider(); await delivered(r, 1); const s = await yes(close(r));
  process.env.SANDBOX_SETTLEMENTS_WRITES_ENABLED = 'false';
  try { assert.equal((await act(r, 'rider', s, 'RIDER_DISPUTED', { note: 'x' })).status, 503); const read = await L.ok(r, `/rider/settlements/${s.id}`); assert.deepEqual(read.settlement.actions, []); assert.equal((await L.ok(r, '/settlement-capabilities')).writesEnabled, false); } finally { process.env.SANDBOX_SETTLEMENTS_WRITES_ENABLED = 'true'; }
  delete process.env.SANDBOX_SETTLEMENTS_ENABLED;
  try { assert.equal((await L.api(r, '/rider/settlements')).status, 503); assert.equal((await L.ok(r, '/settlement-capabilities')).enabled, false); } finally { process.env.SANDBOX_SETTLEMENTS_ENABLED = 'true'; }
});
