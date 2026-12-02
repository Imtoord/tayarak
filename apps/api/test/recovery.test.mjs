import assert from 'node:assert/strict';
import { after, before, it } from 'node:test';
import { randomUUID } from 'node:crypto';
import { openRecoveryLab } from './recovery-fixture.mjs';
import { returnActions } from '../dist/recovery/recovery.js';
import { releaseMasterFromRoute } from '../dist/recovery/release-route.js';

let L;
before(async () => { L = await openRecoveryLab({ vendors: 30 }); }, { timeout: 120000 });
after(async () => { if (L) await L.close(); }, { timeout: 30000 });
const status = id => L.db.order.findUniqueOrThrow({ where: { id }, include: { vendorOrders: { orderBy: { id: 'asc' } }, cancellations: true, dispatchAssignment: { include: { route: true } } } });
async function onTheRoad(n, picked, options) { const r = await L.rider(options?.vehicle), o = await L.order(n, options); await L.advance(o); await L.assign(o, r); await L.fund(o); await L.collect(r, picked); return { r, o }; }

it('keeps the TypeScript action hints identical to the native state machine for every origin, reason, state and actor', async () => {
  const states = ['WITH_RIDER', 'AWAITING_MERCHANT', 'AWAITING_GOODS', 'REFUSED', 'DISPUTED', 'CLOSED_RETURNED', 'CLOSED_ACCEPTED', 'CLOSED_NOT_RETURNED', 'CLOSED_WITHDRAWN'];
  const kinds = ['RIDER_HANDED_BACK', 'RIDER_REPORTED_PROBLEM', 'MERCHANT_APPROVED', 'MERCHANT_RECEIVED', 'MERCHANT_REFUSED', 'CUSTOMER_DISPUTED', 'CUSTOMER_WITHDREW', 'ADMIN_ESCALATED', 'ADMIN_RETRY_RETURN', 'ADMIN_RESOLVED_RETURNED', 'ADMIN_RESOLVED_ACCEPTED', 'ADMIN_RESOLVED_NOT_RETURNED'];
  for (const origin of ['CANCELLATION', 'AFTER_DELIVERY']) for (const reason of origin === 'CANCELLATION' ? ['ORDER_CANCELLED'] : ['DAMAGED_ITEM', 'MISSING_ITEM']) for (const state of states) for (const kind of kinds) {
    // A cancelled branch can never be in the customer-only states and vice versa.
    if (origin === 'CANCELLATION' && ['AWAITING_GOODS', 'REFUSED', 'CLOSED_ACCEPTED', 'CLOSED_WITHDRAWN'].includes(state) || origin === 'AFTER_DELIVERY' && state === 'WITH_RIDER') continue;
    const [{ next }] = await L.db.$queryRaw`SELECT sandbox_return_next_state(${origin},${reason},${state},${kind}) AS next`;
    assert.equal(returnActions(origin, state, kind.split('_')[0]).includes(kind), next !== null, `${origin} ${reason} ${state} ${kind} -> ${next}`);
  }
});
it('projects a route without the cancelled master while keeping sibling stops and rejecting incomplete roads', () => {
  const stop = (key, orderId, kind = 'DROPOFF') => ({ key, orderId, kind, lat: 27, lng: 31, weightGrams: 1, volumeCm3: 1, readyAt: 0, deadline: 9e12 });
  const plan = { stops: [stop('a', 'x', 'PICKUP'), stop('b', 'y', 'PICKUP'), stop('x', 'x'), stop('y', 'y')], meters: 9, seconds: 9, arrivals: { a: 1000, b: 5000, x: 6000, y: 7000 }, road: { provider: 'P', profile: 'F', isMock: true, obtainedAt: 1 } };
  const matrix = { provider: 'P', profile: 'F', isMock: true, obtainedAt: 2, meters: [[0, 30], [30, 0]], seconds: [[0, 10], [10, 0]] };
  const result = releaseMasterFromRoute(plan, 'x', 2000, matrix);
  assert.deepEqual(result.stops, [plan.stops[1], plan.stops[3]]); assert.deepEqual(result.arrivals, { b: 5000, y: 15000 }); assert.equal(result.meters, 30); assert.equal(result.seconds, 13);
  assert.deepEqual(releaseMasterFromRoute({ ...plan, stops: [plan.stops[0], plan.stops[2]] }, 'x', 2000, null).stops, []);
  assert.throws(() => releaseMasterFromRoute(plan, 'z', 2000, matrix), RangeError); assert.throws(() => releaseMasterFromRoute(plan, 'x', 2000, null), RangeError); assert.throws(() => releaseMasterFromRoute(plan, 'x', 2000, { ...matrix, isMock: false }), RangeError);
});
it('is off by default, owned-only, role scoped and never advertises money', async () => {
  const customer = await L.user('CUSTOMER');
  for (const name of ['SANDBOX_RECOVERY_ENABLED', 'FINANCE_SANDBOX_ENABLED']) { const old = process.env[name]; try { process.env[name] = 'false'; assert.equal((await L.ok(customer, '/recovery-capabilities')).enabled, false); assert.equal((await L.api(customer, '/customer/return-cases')).status, 503); assert.equal((await L.api(L.admin, '/admin/recovery/cancellations')).status, 503); } finally { process.env[name] = old; } }
  const caps = await L.ok(customer, '/recovery-capabilities'); assert.equal(caps.enabled, true); assert.equal(caps.financialMovement, false); assert.equal(caps.refundPromised, false);
  assert.equal((await L.ok(L.support, '/recovery-capabilities')).writesEnabled, false);
  assert.equal((await L.api(null, '/recovery-capabilities')).status, 401);
  for (const [actor, path] of [[customer, '/admin/recovery/cases'], [customer, '/rider/return-cases'], [customer, '/merchant/return-cases'], [L.admin, '/customer/return-cases'], [L.merchants[0], '/admin/recovery/cancellations']]) assert.equal((await L.api(actor, path)).status, 403, path);
  assert.equal((await L.api(customer, '/customer/return-cases?view=OTHER')).status, 400); assert.equal((await L.api(customer, '/customer/return-cases?before=unknown')).status, 404);
});
it('closes a cancellation before dispatch, restocks only never-prepared goods and cannot be requested again', async () => {
  const stock = async () => (await L.db.product.findMany({ where: { id: { in: L.products.slice(0, 2).map(p => p.id) } }, orderBy: { name: 'asc' } })).map(p => p.stockQuantity);
  const start = await stock(), o = await L.order(2, { qty: 3 }), money = await L.money(); assert.deepEqual(await stock(), start.map(n => n - 3));
  const [first] = (await status(o.id)).vendorOrders, merchant = L.merchantOf(first.branchId); let v = first.version;
  for (const next of ['ACCEPTED', 'PREPARING']) v = (await L.ok(merchant, `/vendor-orders/${first.id}/status`, 'PATCH', { status: next, expectedVersion: v, reason: 'Synthetic' })).version;
  await L.cancel(o);
  const queue = await L.ok(L.support, '/admin/recovery/cancellations'), row = queue.items.find(x => x.orderId === o.id); assert.equal(row.canProcess, false); assert.equal(row.customerReason, 'Synthetic customer reason'); assert.equal((await L.ok(L.admin, '/admin/recovery/cancellations')).items.find(x => x.orderId === o.id).canProcess, true);
  assert.equal((await L.process(o, { actor: L.support })).status, 403); assert.equal((await L.process(o, { actor: o.customer })).status, 403); assert.equal((await L.process(o, { actor: await L.user('ADMIN') })).status, 404); assert.equal((await L.process(o, { version: 0 })).status, 409);
  const key = randomUUID(), before = await status(o.id), done = await L.process(o, { key }); assert.equal(done.status, 201, JSON.stringify(done.body)); assert.equal(done.body.status, 'RESOLVED'); assert.equal(done.body.orderStatus, 'CANCELLED'); assert.equal(done.body.returnCases, 0);
  assert.deepEqual((await L.process(o, { key, version: before.version })).body, done.body);
  const end = await status(o.id); assert.ok(end.vendorOrders.every(x => x.status === 'CANCELLED')); assert.equal(end.cancellations[0].activeOrderId, null);
  const index = L.branches.findIndex(b => b.id === first.branchId); assert.deepEqual(await stock(), start.map((n, i) => i === index ? n - 3 : n));
  assert.equal((await L.api(o.customer, `/orders/${o.id}/cancellation-requests`, 'POST', { reason: 'Again' })).status, 409); assert.equal(await L.money(), money);
});
it('releases one cancelled master from a shared route, preserves the sibling exactly and completes the sibling delivery', { timeout: 60000 }, async () => {
  const r = await L.rider(), a = await L.order(2), b = await L.order(1, { from: 2 }); for (const o of [a, b]) { await L.advance(o); await L.assign(o, r); await L.fund(o); }
  await L.cancel(a); const frozen = (await status(b.id)).dispatchAssignment.route; assert.equal(frozen.isFrozen, true);
  assert.equal((await L.ok(L.admin, '/admin/recovery/cancellations')).items.find(x => x.orderId === a.id).otherMastersWaiting, 1);
  const done = await L.process(a); assert.equal(done.status, 201, JSON.stringify(done.body)); assert.equal(done.body.routeResumed, true); assert.equal(done.body.orderStatus, 'CANCELLED');
  const route = (await status(b.id)).dispatchAssignment.route; assert.equal(route.isFrozen, false); assert.equal(route.version, frozen.version + 1); assert.deepEqual(route.plan.stops, frozen.plan.stops.filter(s => s.orderId === b.id));
  assert.equal((await status(a.id)).dispatchAssignment.active, false);
  await L.collect(r, 1); await L.deliver(b, r); assert.equal((await status(b.id)).status, 'DELIVERED');
});
it('returns collected goods through independent Rider and merchant statements, blocks new work meanwhile and closes the master last', { timeout: 60000 }, async () => {
  const { r, o } = await onTheRoad(3, 2), money = await L.money(); await L.cancel(o);
  const done = await L.process(o); assert.equal(done.status, 201, JSON.stringify(done.body)); assert.equal(done.body.status, 'PROCESSING'); assert.equal(done.body.returnCases, 2); assert.equal(done.body.routeResumed, true);
  assert.deepEqual((await status(o.id)).vendorOrders.map(v => v.status).sort(), ['CANCELLED', 'RETURN_REQUESTED', 'RETURN_REQUESTED']);
  const mine = (await L.ok(r, '/rider/return-cases')).items; assert.equal(mine.length, 2); assert.equal(mine[0].goodsPiasters, undefined); assert.ok(mine[0].branchAddress); assert.equal(mine[0].events[0].note, undefined);
  assert.deepEqual((await L.ok(await L.rider(), '/rider/return-cases')).items, []);
  const next = await L.order(1, { from: 3 }); await L.advance(next);
  await assert.rejects(L.assign(next, r), /409/);
  const [x, y] = mine, mx = L.merchantOf((await L.db.sandboxReturnCase.findUniqueOrThrow({ where: { id: x.id } })).branchId), my = L.merchantOf((await L.db.sandboxReturnCase.findUniqueOrThrow({ where: { id: y.id } })).branchId);
  assert.equal((await L.act(mx, 'merchant', x, 'MERCHANT_RECEIVED')).status, 409); // the Rider has not handed anything back yet
  assert.equal((await L.act(my, 'merchant', x, 'MERCHANT_RECEIVED')).status, 404); // another branch
  assert.equal((await L.act(r, 'rider', x, 'MERCHANT_RECEIVED')).status, 400);
  assert.equal((await L.api(r, `/rider/return-cases/${x.id}/events`, 'POST', { expectedVersion: 1, action: 'RIDER_HANDED_BACK' })).status, 400);
  const key = randomUUID(), handed = await L.act(r, 'rider', x, 'RIDER_HANDED_BACK', {}, key); assert.equal(handed.status, 201, JSON.stringify(handed.body)); assert.equal(handed.body.state, 'AWAITING_MERCHANT'); assert.deepEqual((await L.act(r, 'rider', x, 'RIDER_HANDED_BACK', {}, key)).body, handed.body); assert.equal((await L.act(r, 'rider', x, 'RIDER_HANDED_BACK')).status, 409);
  const received = await L.act(mx, 'merchant', handed.body, 'MERCHANT_RECEIVED'); assert.equal(received.body.state, 'CLOSED_RETURNED'); assert.equal(received.body.refundRecorded, false); assert.equal((await status(o.id)).status, 'CANCELLATION_REQUESTED');
  // The second branch refuses, the dispute is retried once and then accounted for.
  const notices = (await L.ok(r, '/notifications')).items.filter(n => n.kind === 'RETURN_UPDATED' && n.orderId === o.id); assert.ok(notices.length && notices.every(n => n.resourceType === 'RIDER_RETURN'));
  assert.ok((await L.ok(o.customer, '/notifications')).items.some(n => n.kind === 'RETURN_UPDATED'));
  let row = (await L.act(r, 'rider', y, 'RIDER_HANDED_BACK')).body; assert.equal((await L.act(my, 'merchant', row, 'MERCHANT_REFUSED')).status, 400);
  row = (await L.act(my, 'merchant', row, 'MERCHANT_REFUSED', { reason: 'GOODS_DAMAGED', note: 'Private merchant note' })).body; assert.equal(row.state, 'DISPUTED');
  assert.ok(!JSON.stringify((await L.ok(r, '/rider/return-cases')).items).includes('Private merchant note')); assert.ok(JSON.stringify((await L.ok(L.support, '/admin/recovery/cases')).items).includes('Private merchant note'));
  assert.equal((await L.act(L.support, 'admin', row, 'ADMIN_RESOLVED_NOT_RETURNED', { note: 'No' })).status, 403); assert.equal((await L.act(L.admin, 'admin', row, 'ADMIN_RETRY_RETURN')).status, 400);
  row = (await L.act(L.admin, 'admin', row, 'ADMIN_RETRY_RETURN', { note: 'Try the branch again' })).body; assert.equal(row.state, 'WITH_RIDER');
  row = (await L.act(r, 'rider', row, 'RIDER_REPORTED_PROBLEM', { reason: 'GOODS_LOST' })).body; assert.equal(row.state, 'DISPUTED');
  row = (await L.act(L.admin, 'admin', row, 'ADMIN_RESOLVED_NOT_RETURNED', { note: 'Loss recorded without deciding who pays' })).body; assert.equal(row.state, 'CLOSED_NOT_RETURNED');
  const end = await status(o.id); assert.equal(end.status, 'CANCELLED'); assert.equal(end.cancellations[0].status, 'RESOLVED'); assert.deepEqual(end.vendorOrders.map(v => v.status).sort(), ['CANCELLED', 'CANCELLED', 'RETURNED']);
  assert.equal(await L.money(), money); await L.assign(next, r); // the same Rider is available again
  assert.equal(await L.db.auditLog.count({ where: { entityKind: 'SandboxReturnCase', entityId: y.id } }), 6); // the opening plus five later steps
});
it('keeps a shared route frozen while returned goods would overload it and resumes it on handover', { timeout: 60000 }, async () => {
  const r = await L.rider(), a = await L.order(1), b = await L.order(1, { from: 1, qty: 2 }); for (const o of [a, b]) { await L.advance(o); await L.assign(o, r); await L.fund(o); }
  while ((await status(a.id)).status !== 'OUT_FOR_DELIVERY') await L.collect(r, 1);
  // Capacity shrinks to exactly the sibling's own load; the returned kilo no longer fits beside it.
  await L.db.rider.update({ where: { id: r.profileId }, data: { capacityWeightGrams: 2000, operationVersion: { increment: 1 } } });
  await L.cancel(a); const done = await L.process(a); assert.equal(done.status, 201, JSON.stringify(done.body)); assert.equal(done.body.routeResumed, false);
  const cancellation = (await status(a.id)).cancellations[0]; assert.equal((await L.ok(L.admin, `/admin/recovery/cancellations/${cancellation.id}/recheck-route`, 'POST', {})).resumed, false); assert.equal((await L.ok(L.admin, '/admin/recovery/cancellations')).items.find(x => x.orderId === a.id).routeStillFrozen, true);
  const [row] = (await L.ok(r, '/rider/return-cases')).items; assert.equal((await L.act(r, 'rider', row, 'RIDER_HANDED_BACK')).status, 201); assert.equal((await status(b.id)).dispatchAssignment.route.isFrozen, false);
});
it('lets an original customer return selected delivered items inside the region policy only', { timeout: 60000 }, async () => {
  const { r, o } = await onTheRoad(2, 2, { qty: 2 }); const options = () => L.ok(o.customer, `/customer/orders/${o.id}/return-options`); assert.equal((await options()).hold, 'NOT_DELIVERED'); await L.deliver(o, r); assert.equal((await options()).hold, 'NO_POLICY');
  const path = `/admin/regions/${L.region.id}/return-policy`, policy = { expectedVersion: 0, windowHours: 48, changedMindCategories: ['GROCERY'], reason: 'Synthetic policy' };
  assert.equal((await L.api(L.support, path, 'PUT', policy)).status, 403); assert.equal((await L.api(L.admin, path, 'PUT', { ...policy, changedMindCategories: ['PHARMACY'] })).status, 400); assert.equal((await L.ok(L.admin, path, 'PUT', policy)).policy.version, 1); assert.equal((await L.api(L.admin, path, 'PUT', policy)).status, 409);
  const open = await options(); assert.equal(open.hold, null); const grocery = open.branches.find(b => b.reasons.includes('CHANGED_MIND')), food = open.branches.find(b => !b.reasons.includes('CHANGED_MIND')); assert.ok(grocery && food);
  const body = (b, change = {}) => ({ vendorOrderId: b.vendorOrderId, policyVersion: 1, reason: 'DAMAGED_ITEM', items: [{ orderItemId: b.items[0].orderItemId, qty: 1 }], confirm: true, ...change }), send = (b, change, actor = o.customer, key) => L.api(actor, `/customer/orders/${o.id}/return-cases`, 'POST', body(b, change), key);
  assert.equal((await send(food, { reason: 'CHANGED_MIND' })).status, 409); for (const bad of [{ items: [] }, { items: [{ orderItemId: food.items[0].orderItemId, qty: 3 }] }, { items: [{ orderItemId: grocery.items[0].orderItemId, qty: 1 }] }, { reason: 'OTHER' }, { confirm: false }, { goodsPiasters: 1 }]) assert.equal((await send(food, bad)).status, 400, JSON.stringify(bad));
  assert.equal((await send(food, {}, await L.user('CUSTOMER'))).status, 404); assert.equal((await send(food, { policyVersion: 9 })).status, 409);
  const money = await L.money(), results = await Promise.all([send(food, { note: 'Private customer note' }), send(food)]); assert.deepEqual(results.map(x => x.status).sort(), [201, 409]);
  let row = results.find(x => x.status === 201).body; assert.equal(row.goodsPiasters, food.items[0].unitPricePiasters); const merchant = L.merchantOf((await L.db.sandboxReturnCase.findUniqueOrThrow({ where: { id: row.id } })).branchId);
  const seen = (await L.ok(merchant, '/merchant/return-cases')).items.find(x => x.id === row.id); assert.equal(seen.branchAddress, undefined); assert.ok(!JSON.stringify(seen).includes('Private customer note') && !JSON.stringify(seen).includes(o.customer.phone) && !JSON.stringify(seen).includes(o.customer.id));
  row = (await L.act(merchant, 'merchant', row, 'MERCHANT_REFUSED', { reason: 'CLAIM_NOT_SUPPORTED' })).body; assert.equal(row.state, 'REFUSED'); row = (await L.act(o.customer, 'customer', row, 'CUSTOMER_DISPUTED')).body; assert.equal(row.state, 'DISPUTED');
  row = (await L.act(L.admin, 'admin', row, 'ADMIN_RESOLVED_ACCEPTED', { note: 'Claim accepted; money follow-up is separate' })).body; assert.equal(row.state, 'CLOSED_ACCEPTED');
  const missing = await send(grocery, { reason: 'MISSING_ITEM' }); assert.equal(missing.status, 201); const other = L.merchantOf((await L.db.sandboxReturnCase.findUniqueOrThrow({ where: { id: missing.body.id } })).branchId); assert.equal((await L.act(other, 'merchant', missing.body, 'MERCHANT_APPROVED')).body.state, 'CLOSED_ACCEPTED');
  const end = await status(o.id); assert.equal(end.status, 'DELIVERED'); assert.ok(end.vendorOrders.every(v => v.status === 'DELIVERED')); assert.equal(await L.money(), money);
});
it('turns a whole-order cancellation after delivery into branch returns without rewriting the delivery', { timeout: 60000 }, async () => {
  const { r, o } = await onTheRoad(2, 2); await L.deliver(o, r); await L.cancel(o); const done = await L.process(o); assert.equal(done.status, 201, JSON.stringify(done.body)); assert.equal(done.body.orderStatus, 'DELIVERED'); assert.equal(done.body.status, 'PROCESSING'); assert.equal(done.body.returnCases, 2);
  const rows = (await L.ok(o.customer, `/customer/return-cases?orderId=${o.id}`)).items; assert.equal(rows.length, 2);
  for (const row of rows) assert.equal((await L.act(o.customer, 'customer', row, 'CUSTOMER_WITHDREW')).body.state, 'CLOSED_WITHDRAWN');
  const end = await status(o.id); assert.equal(end.status, 'DELIVERED'); assert.equal(end.cancellations[0].status, 'RESOLVED'); assert.equal((await L.ok(o.customer, `/customer/return-cases?orderId=${o.id}`)).items.length, 0); assert.equal((await L.ok(o.customer, `/customer/return-cases?orderId=${o.id}&view=CLOSED`)).items.length, 2);
});
it('processes 1, 4 and 30-branch masters across every vehicle through the same bounded workflow', { timeout: 240000 }, async () => {
  for (const [n, vehicle] of [[1, 'BICYCLE'], [4, 'TUKTUK'], [30, 'CAR']]) { const { r, o } = await onTheRoad(n, n, { vehicle }); await L.cancel(o); assert.equal((await L.process(o)).body.returnCases, n); let closed = 0; for (;;) { const page = (await L.ok(r, '/rider/return-cases')).items; if (!page.length) break; assert.ok(page.length <= 20); for (const row of page) { const handed = (await L.act(r, 'rider', row, 'RIDER_HANDED_BACK')).body, merchant = L.merchantOf((await L.db.sandboxReturnCase.findUniqueOrThrow({ where: { id: row.id } })).branchId); assert.equal((await L.act(merchant, 'merchant', handed, 'MERCHANT_RECEIVED')).status, 201); closed++; } } assert.equal(closed, n); assert.equal((await status(o.id)).status, 'CANCELLED'); }
});
it('rejects raw database attempts to skip, rewrite, forge or erase the recovery history', { timeout: 60000 }, async () => {
  const { o } = await onTheRoad(1, 1); await L.cancel(o); const raw = sql => L.db.$executeRawUnsafe(sql), [child] = (await status(o.id)).vendorOrders;
  await assert.rejects(raw(`UPDATE "Order" SET status='CANCELLED',version=version+1 WHERE id='${o.id}'`)); for (const s of ['RETURN_REQUESTED', 'RETURNED', 'CANCELLED', 'READY']) await assert.rejects(raw(`UPDATE "VendorOrder" SET status='${s}',version=version+1 WHERE id='${child.id}'`)); await assert.rejects(raw(`UPDATE "DispatchAssignment" SET active=false WHERE "orderId"='${o.id}'`));
  assert.equal((await L.process(o)).status, 201); const row = await L.db.sandboxReturnCase.findUniqueOrThrow({ where: { vendorOrderId: child.id } });
  for (const t of ['SandboxReturnPolicy', 'SandboxCancellationRelease', 'SandboxReturnCase', 'SandboxReturnEvent']) { await assert.rejects(raw(`TRUNCATE "${t}" CASCADE`)); if (t !== 'SandboxReturnPolicy') await assert.rejects(raw(`DELETE FROM "${t}"`)); }
  await assert.rejects(raw(`UPDATE "SandboxReturnEvent" SET state='CLOSED_RETURNED' WHERE "caseId"='${row.id}'`)); await assert.rejects(raw(`UPDATE "Order" SET status='CANCELLED',version=version+1 WHERE id='${o.id}'`)); await assert.rejects(raw(`UPDATE "DispatchAssignment" SET active=true WHERE "orderId"='${o.id}'`));
  const merchant = L.merchantOf(child.branchId), insert = (kind, state, actor, role, version = 2) => L.db.sandboxReturnEvent.create({ data: { id: randomUUID(), caseId: row.id, version, kind, state, actorId: actor.id, actorRole: role, note: 'Forged' } });
  await assert.rejects(insert('RIDER_HANDED_BACK', 'AWAITING_MERCHANT', merchant, 'MERCHANT')); await assert.rejects(insert('RIDER_HANDED_BACK', 'CLOSED_RETURNED', { id: row.riderUserId }, 'RIDER')); await assert.rejects(insert('RIDER_HANDED_BACK', 'AWAITING_MERCHANT', { id: row.riderUserId }, 'RIDER', 3)); await assert.rejects(insert('ADMIN_ESCALATED', 'DISPUTED', L.support, 'SUPPORT'));
  assert.equal(await L.db.sandboxReturnEvent.count({ where: { caseId: row.id } }), 1);
});
it('replays the exact receipt after a new sign-in, while revoked sessions, users and memberships lose access', { timeout: 60000 }, async () => {
  const { r, o } = await onTheRoad(1, 1); await L.cancel(o); await L.process(o); const [row] = (await L.ok(r, '/rider/return-cases')).items, merchant = L.merchants[0];
  await L.db.user.update({ where: { id: r.id }, data: { isActive: false } }); assert.equal((await L.act(r, 'rider', row, 'RIDER_HANDED_BACK')).status, 401); await L.db.user.update({ where: { id: r.id }, data: { isActive: true } });
  // An offline or suspended original contractor may still give goods back.
  await L.db.rider.update({ where: { id: r.profileId }, data: { status: 'SUSPENDED', online: false, operationVersion: { increment: 1 } } }); const key = randomUUID(), handed = (await L.act(r, 'rider', row, 'RIDER_HANDED_BACK', {}, key)).body; assert.equal(handed.state, 'AWAITING_MERCHANT');
  await L.revoke(r); assert.equal((await L.act(r, 'rider', row, 'RIDER_HANDED_BACK', {}, key)).status, 401); await L.signIn(r); assert.deepEqual((await L.act(r, 'rider', row, 'RIDER_HANDED_BACK', {}, key)).body, handed);
  const membership = { userId: merchant.id, branchId: L.branches[0].id }; await L.db.branchMembership.delete({ where: { userId_branchId: membership } }); try { assert.equal((await L.act(merchant, 'merchant', handed, 'MERCHANT_RECEIVED')).status, 404); assert.ok(!(await L.ok(merchant, '/merchant/return-cases?view=ALL')).items.some(x => x.id === row.id)); } finally { await L.db.branchMembership.create({ data: membership }); }
  const same = await Promise.all([L.act(merchant, 'merchant', handed, 'MERCHANT_RECEIVED'), L.act(merchant, 'merchant', handed, 'MERCHANT_REFUSED', { reason: 'NOT_RETURNABLE' })]); assert.deepEqual(same.map(x => x.status).sort(), [201, 409]); assert.equal(await L.db.sandboxReturnEvent.count({ where: { caseId: row.id } }), 3);
});
it('rolls the whole release back when its audit cannot be written and then succeeds with the same command', { timeout: 60000 }, async () => {
  const { o } = await onTheRoad(2, 1), key = randomUUID(); await L.cancel(o); const snapshot = JSON.stringify(await status(o.id));
  await L.db.$executeRawUnsafe(`CREATE FUNCTION "${L.lab.schema}".reject_return_fixture() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Synthetic rollback' USING ERRCODE='P0001'; END $$`); await L.db.$executeRawUnsafe(`CREATE TRIGGER z_reject AFTER INSERT ON "${L.lab.schema}"."SandboxReturnEvent" FOR EACH ROW EXECUTE FUNCTION "${L.lab.schema}".reject_return_fixture()`);
  try { assert.equal((await L.process(o, { key })).status, 409); assert.equal(JSON.stringify(await status(o.id)), snapshot); assert.equal(await L.db.sandboxCancellationRelease.count({ where: { orderId: o.id } }), 0); } finally { await L.db.$executeRawUnsafe(`DROP TRIGGER z_reject ON "${L.lab.schema}"."SandboxReturnEvent"`); await L.db.$executeRawUnsafe(`DROP FUNCTION "${L.lab.schema}".reject_return_fixture()`); }
  assert.equal((await L.process(o, { key })).status, 201);
});
