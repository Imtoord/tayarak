import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { openRecoveryLab } from './recovery-fixture.mjs';

describe('Support desk', () => {
  let L, order, other, part, shop, outsider;
  const open = (actor, body, key) => L.api(actor, '/support/tickets', 'POST', { topic: 'LATE', message: 'الطلب اتأخر', ...body }, key);
  const say = (actor, id, body, key) => L.api(actor, `/support/tickets/${id}/messages`, 'POST', body, key);
  const read = (actor, id) => L.api(actor, `/support/tickets/${id}`);
  const version = async (actor, id) => (await read(actor, id)).body.version;
  before(async () => {
    L = await openRecoveryLab({ vendors: 2 });
    order = await L.order(2); other = await L.order(1); part = order.created.vendorOrders[0]; shop = L.merchantOf(part.branchId);
    const region = await L.db.region.create({ data: { slug: `far-${randomUUID()}`, name: 'Synthetic far region' } });
    outsider = await L.user('SUPPORT', 'far support'); await L.db.regionMembership.create({ data: { userId: outsider.id, regionId: region.id } });
  });
  after(async () => { await L?.close(); });

  it('carries a request from a customer to support and back, without staff names or internal notes', async () => {
    const key = randomUUID(), opened = await open(order.customer, { orderId: order.id }, key);
    assert.equal(opened.status, 201); assert.equal(opened.body.status, 'OPEN'); assert.equal(opened.body.orderCode, order.id.slice(-6).toUpperCase()); assert.equal(opened.body.unread, false);
    assert.equal((await open(order.customer, { orderId: order.id }, key)).body.id, opened.body.id); assert.equal(await L.db.supportTicket.count({ where: { openedById: order.customer.id } }), 1);
    const id = opened.body.id, desk = await L.ok(L.support, `/support/desk?regionId=${L.region.id}`);
    assert.ok(desk.items.some(row => row.id === id)); assert.ok(desk.openCount >= 1);
    // SLA (Phase 6): the desk sees the wait since the last word from the person, and a late mark past SUPPORT_REPLY_MINUTES.
    const fresh = desk.items.find(row => row.id === id); assert.equal(fresh.waitingMinutes, 0); assert.equal(fresh.late, false);
    await L.db.supportMessage.updateMany({ where: { ticketId: id }, data: { createdAt: new Date(Date.now() - 2 * 3600_000) } });
    const aged = (await L.ok(L.support, `/support/desk?regionId=${L.region.id}`)).items.find(row => row.id === id);
    assert.ok(aged.waitingMinutes >= 119); assert.equal(aged.late, true);
    assert.equal((await say(L.support, id, { message: 'راجعت المحل، هيخلص بعد ربع ساعة', internal: true })).status, 201);
    assert.equal((await read(L.support, id)).body.status, 'OPEN', 'a note does not answer the customer');
    assert.equal((await say(L.support, id, { message: 'طلبك بيتجهز دلوقتي' })).status, 201);
    const list = await L.ok(order.customer, '/support/tickets'); assert.equal(list.items[0].unread, true); assert.equal(list.items[0].status, 'WAITING'); assert.equal(list.items[0].preview, 'طلبك بيتجهز دلوقتي');
    const seen = (await read(order.customer, id)).body;
    assert.deepEqual(seen.messages.map(row => [row.body, row.fromStaff, row.mine]), [['الطلب اتأخر', false, true], ['طلبك بيتجهز دلوقتي', true, false]]);
    assert.doesNotMatch(JSON.stringify(seen), /Synthetic SUPPORT|internal|author|راجعت المحل/);
    assert.equal((await L.ok(order.customer, '/support/tickets')).items[0].unread, false);
    const staff = (await read(L.support, id)).body; assert.equal(staff.messages.length, 3); assert.equal(staff.messages[1].internal, true); assert.equal(staff.mine, true);
    assert.equal((await say(order.customer, id, { message: 'تمام، شكرًا' })).status, 201); assert.equal((await read(L.support, id)).body.status, 'OPEN');
    assert.equal((await L.api(order.customer, `/support/tickets/${id}`, 'PATCH', { expectedVersion: await version(order.customer, id), status: 'RESOLVED' })).status, 200);
    assert.equal((await say(order.customer, id, { message: 'لسه ماوصلش' })).status, 201); assert.equal((await read(L.support, id)).body.status, 'OPEN', 'a new reply opens it again');
  });

  it('keeps every request between the person who asked and staff of that region', async () => {
    const id = (await open(shop, { orderId: part.id, topic: 'DELIVERY', message: 'المندوب ماجاش' })).body.id;
    const finance = await L.user('FINANCE', 'desk finance'), rider = await L.rider(); await L.db.regionMembership.create({ data: { userId: finance.id, regionId: L.region.id } });
    for (const actor of [order.customer, other.customer, rider, outsider, finance]) { assert.equal((await read(actor, id)).status, 404, actor.role); assert.equal((await say(actor, id, { message: 'x' })).status, 404); assert.equal((await L.api(actor, `/support/tickets/${id}`, 'PATCH', { expectedVersion: 0, status: 'RESOLVED' })).status, 404); }
    assert.equal((await read(null, id)).status, 401);
    assert.equal((await read(shop, id)).body.orderId, null, 'a shop learns the short number only');
    assert.equal((await open(other.customer, { orderId: order.id })).status, 404); assert.equal((await open(shop, { orderId: order.id })).status, 404); assert.equal((await open(rider, { orderId: order.id })).status, 404);
    for (const actor of [L.support, L.admin, finance]) assert.equal((await open(actor, { orderId: order.id })).status, 403);
    for (const actor of [order.customer, shop, rider, finance]) { assert.equal((await L.api(actor, `/support/desk?regionId=${L.region.id}`)).status, 403); assert.equal((await L.api(actor, `/support/orders?regionId=${L.region.id}&search=ABC123`)).status, 403); assert.equal((await L.api(actor, `/support/orders/${order.id}`)).status, 403); }
    assert.equal((await L.api(outsider, `/support/desk?regionId=${L.region.id}`)).status, 404); assert.equal((await L.api(outsider, `/support/orders/${order.id}`)).status, 404);
    assert.equal((await open(rider, { topic: 'ACCOUNT' })).status, 201, 'a Rider has one region, so there is nothing to choose');
    assert.equal((await open(order.customer, { topic: 'ACCOUNT' })).status, 400, 'a customer with two regions chooses one');
  });

  it('refuses broken input, stale changes, floods and more than five open requests', async () => {
    const customer = other.customer;
    for (const body of [{ topic: 'HACK' }, { message: ' ' }, { message: 'x'.repeat(2001) }, { orderId: other.id, regionId: L.region.id }, { assign: 'ME' }]) assert.equal((await open(customer, { orderId: other.id, ...body })).status, 400);
    const results = await Promise.all(Array.from({ length: 7 }, () => open(customer, { orderId: other.id })));
    assert.ok(results.filter(row => row.status === 201).length <= 5); assert.ok(results.every(row => [201, 409].includes(row.status))); assert.ok(await L.db.supportTicket.count({ where: { openedById: customer.id } }) <= 5);
    const id = results.find(row => row.status === 201).body.id;
    assert.equal((await say(customer, id, { message: 'سر', internal: true })).status, 400);
    assert.equal((await L.api(customer, `/support/tickets/${id}`, 'PATCH', { expectedVersion: 0, assign: 'ME' })).status, 400);
    const first = { expectedVersion: 0, assign: 'ME' }, taken = await Promise.all([L.support, L.admin].map(actor => L.api(actor, `/support/tickets/${id}`, 'PATCH', first)));
    assert.deepEqual(taken.map(row => row.status).sort(), [200, 409]);
    const sent = []; for (let i = 0; i < 21; i++) sent.push((await say(customer, id, { message: `رسالة ${i}` })).status);
    assert.equal(sent.at(-1), 429);
    await assert.rejects(L.db.supportMessage.create({ data: { ticketId: id, authorId: customer.id, fromStaff: false, internal: true, body: 'x' } }));
  });

  it('finds an order by its short number or the exact phone, hides phones and places, and records each look', async () => {
    const find = search => L.api(L.support, `/support/orders?regionId=${L.region.id}&search=${encodeURIComponent(search)}`);
    const code = order.id.slice(-6), phone = '+2010' + String(Date.now()).slice(-8); await L.db.user.update({ where: { id: order.customer.id }, data: { phone } });
    for (const search of [code, `#${code.toUpperCase()}`, phone, phone.slice(2), `+20 ${phone.slice(2)}`]) { const rows = (await find(search)).body.items; assert.deepEqual(rows.map(row => row.id), [order.id], search); }
    for (const search of [phone.slice(0, -1), 'ZZZZZZ']) assert.deepEqual((await find(search)).body.items, []);
    for (const search of ['ab', '%%%%%%', "' OR 1=1"]) assert.equal((await find(search)).status, 400);
    const view = (await L.api(L.support, `/support/orders/${order.id}`)).body, raw = JSON.stringify(view);
    assert.equal(view.shops.length, 2); assert.ok(view.shops[0].items[0].includes('×')); assert.ok(view.tickets.length >= 1);
    assert.ok(!raw.includes(phone)); assert.doesNotMatch(raw, /27\.0|31\.0|destination|latitude|passwordHash/);
    assert.equal(await L.db.auditLog.count({ where: { actorId: L.support.id, action: 'SUPPORT_ORDER_VIEWED', entityId: order.id } }), 1);
    assert.ok(await L.db.auditLog.count({ where: { actorId: L.support.id, action: 'SUPPORT_ORDER_SEARCHED' } }) >= 5);
  });

  it('pages both lists without repeats and stays closed when it is not enabled', async () => {
    const asker = await L.user('CUSTOMER', 'many requests'), now = Date.now();
    for (let i = 0; i < 45; i++) await L.db.supportTicket.create({ data: { regionId: L.region.id, openedById: asker.id, topic: 'OTHER', status: 'RESOLVED', lastMessageAt: new Date(now - Math.floor(i / 3) * 1000), messages: { create: { authorId: asker.id, fromStaff: false, body: `${i}` } } } });
    for (const [actor, path] of [[asker, '/support/tickets?'], [L.support, `/support/desk?regionId=${L.region.id}&view=RESOLVED&`]]) { const seen = []; for (let before = '', page = 0; page < 5; page++) { const result = await L.ok(actor, `${path}${before}`); seen.push(...result.items.map(row => row.id)); if (!result.nextBefore) break; before = `before=${result.nextBefore}`; } assert.equal(seen.length, 45); assert.equal(new Set(seen).size, 45); }
    // A request that moves while staff read the list must not hide the ones behind it.
    const first = await L.ok(L.support, `/support/desk?regionId=${L.region.id}&view=RESOLVED`); await L.db.supportTicket.update({ where: { id: first.items.at(-1).id }, data: { lastMessageAt: new Date(now - 3600_000) } });
    assert.equal((await L.ok(L.support, `/support/desk?regionId=${L.region.id}&view=RESOLVED&before=${first.nextBefore}`)).items.length, 20); assert.equal((await L.api(asker, '/support/tickets?before=abc')).status, 400);
    process.env.SUPPORT_DESK_ENABLED = 'false';
    try { for (const path of ['/support/tickets', `/support/desk?regionId=${L.region.id}`, `/support/orders/${order.id}`]) assert.equal((await L.api(path === '/support/tickets' ? asker : L.support, path)).status, 503); assert.equal((await open(asker, {})).status, 503); } finally { process.env.SUPPORT_DESK_ENABLED = 'true'; }
  });
});
