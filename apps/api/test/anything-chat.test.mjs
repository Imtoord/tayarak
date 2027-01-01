import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { promisify } from 'node:util';
import { RoadRouting } from '../dist/logistics/routing.js';
import { fakePushOutbox, sendPendingPushes } from '../dist/notifications/push.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// Customer ↔ Rider chat on "اطلب أي حاجة" requests (docs/production/CHAT.md), through the public API with synthetic
// people, a synthetic road provider and a demo receipt photo. No real money, GPS, shop or push provider is involved.
const rules = { LIVE_COD_MAX_ORDER_PIASTERS: '1000000', LIVE_COD_MAX_OPEN_ORDERS: '20', LIVE_COD_SHOP_ACCEPT_MINUTES: '10', LIVE_COD_WEEK_START: '6' };
const names = ['LIVE_COD_REGIONS', 'ANYTHING_ORDERS_REGIONS', 'ANYTHING_MAX_GOODS_PIASTERS', 'ANYTHING_UNPINNED_ROUTE_METERS', 'LIVE_CHAT_ENABLED', 'CHAT_STAFF_INBOX_ENABLED', 'PUSH_PROVIDER', ...Object.keys(rules)];
const receiptPhoto = readFileSync(new URL('../scripts/demo-pictures/box.jpg', import.meta.url));
let L, saved = {}, base;

const open = () => Object.assign(process.env, { LIVE_COD_REGIONS: L.region.id, ANYTHING_ORDERS_REGIONS: L.region.id, ANYTHING_MAX_GOODS_PIASTERS: '200000', ANYTHING_UNPINNED_ROUTE_METERS: '' }, rules);
const request = () => ({ regionId: L.region.id, items: [{ text: 'عيش بلدي', qty: 10 }], storeName: 'بقالة الحاج', storeLat: 27.002, storeLng: 31.002,
  destinationText: 'شارع ١٢، عمارة ٣', destinationLat: 27.009, destinationLng: 31.009, vehicleType: 'MOTORCYCLE', maxGoodsPiasters: 20000, locationConsent: true });
async function placed(customer) {
  customer ??= await L.user('CUSTOMER');
  const quote = await L.ok(customer, '/anything/quotes', 'POST', request());
  const order = await L.ok(customer, `/anything/orders/${quote.id}/confirm`, 'POST', { expectedVersion: quote.version, restrictedConsent: true });
  return { customer, order };
}
async function accepted() {
  const { customer, order } = await placed();
  const rider = await L.rider();
  const held = await L.ok(rider, `/anything/rider/orders/${order.id}/accept`, 'POST', { expectedVersion: order.version });
  return { customer, rider, order: held };
}
async function deliver(rider, id) {
  const r = await fetch(`${base}/api/anything/rider/orders/${id}/receipt-image`, { method: 'POST', headers: { Authorization: `Bearer ${L.tokenOf(rider)}`, 'Content-Type': 'image/jpeg', 'Idempotency-Key': randomUUID() }, body: receiptPhoto });
  const photo = await r.json();
  await L.ok(rider, `/anything/rider/orders/${id}/purchase`, 'POST', { receiptPiasters: 5000, imageId: photo.imageId });
  const row = await L.db.anythingOrder.findUniqueOrThrow({ where: { id } });
  await L.ok(rider, `/anything/rider/orders/${id}/delivery`, 'POST', { goodsPiasters: 5000, feePiasters: row.feePiasters });
}
const chat = id => `/anything/orders/${id}/chat`;
const say = (actor, id, text, key = randomUUID()) => L.api(actor, chat(id), 'POST', { text }, key);
const age = (id, hours) => L.db.$executeRaw`UPDATE "AnythingOrder" SET "updatedAt" = now() - make_interval(hours => ${hours}::int) WHERE id = ${id}`;

describe('Order-anything chat', { concurrency: false }, () => {
  before(async () => {
    for (const n of names) saved[n] = process.env[n];
    L = await openRecoveryLab({ vendors: 1 });
    base = await L.app.getUrl();
    L.app.get(RoadRouting).provider = { matrix: async (points, vehicle) => { const seconds = points.map(a => points.map(b => a.lat === b.lat && a.lng === b.lng ? 0 : 120)); return { seconds, meters: seconds.map(r => r.map(n => n * 8)), provider: 'test-roads', profile: `osrm-${vehicle.toLowerCase()}`, isMock: false, obtainedAt: Date.now() }; } };
    delete process.env.LIVE_CHAT_ENABLED; delete process.env.CHAT_STAFF_INBOX_ENABLED;
  }, { timeout: 180_000 });
  after(async () => { await L?.close(); for (const n of names) if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; });

  it('is off without LIVE_CHAT_ENABLED and where order anything is closed', async () => {
    open();
    const { customer, rider, order } = await accepted();
    assert.equal((await L.api(customer, chat(order.id))).status, 503);
    assert.equal((await say(rider, order.id, 'أنا في الطريق')).status, 503);
    assert.equal((await L.ok(customer, `/anything/orders/${order.id}`)).canChat, false);
    assert.ok(!(await L.ok(customer, '/chats')).items.some(i => i.orderId === order.id), 'not in "My chats" either');
    process.env.LIVE_CHAT_ENABLED = 'true';
    assert.equal((await L.ok(customer, `/anything/orders/${order.id}`)).canChat, true);
    process.env.ANYTHING_ORDERS_REGIONS = '';
    assert.equal((await L.api(customer, chat(order.id))).status, 503, 'the region is not open for order anything');
    assert.ok(!(await L.ok(customer, '/chats')).items.some(i => i.orderId === order.id));
    open();
    assert.equal(await L.db.anythingChatMessage.count(), 0);
    delete process.env.LIVE_CHAT_ENABLED;
  });

  it('opens when a Rider accepts, only for the customer and that Rider', async () => {
    open(); process.env.LIVE_CHAT_ENABLED = 'true';
    const { customer, order } = await placed();
    assert.equal((await L.api(customer, chat(order.id))).status, 404, 'closed before a Rider accepts');
    assert.equal((await L.ok(customer, `/anything/orders/${order.id}`)).canChat, false);
    const rider = await L.rider(), other = await L.rider(), stranger = await L.user('CUSTOMER');
    assert.equal((await L.ok(other, `/anything/orders/${order.id}`)).canChat, false, 'a Rider who may take it has no chat yet');
    await L.ok(rider, `/anything/rider/orders/${order.id}/accept`, 'POST', { expectedVersion: order.version });
    assert.equal((await L.ok(rider, `/anything/orders/${order.id}`)).canChat, true);
    for (const actor of [other, stranger, L.admin, L.support]) {
      assert.equal((await L.api(actor, chat(order.id))).status, 404, `${actor.role} cannot read`);
      assert.equal((await say(actor, order.id, 'hello')).status, 404, `${actor.role} cannot write`);
    }

    // Writing, idempotency and limits like order chat.
    const key = randomUUID();
    const first = await say(customer, order.id, 'هات العيش سخن لو سمحت', key);
    assert.equal(first.status, 201);
    assert.deepEqual((await say(customer, order.id, 'هات العيش سخن لو سمحت', key)).body.id, first.body.id, 'a retry with the same key is the same message');
    assert.equal((await say(customer, order.id, 'غيرت رأيي', key)).status, 409, 'a key is one message');
    assert.equal((await say(customer, order.id, 'x'.repeat(1001))).status, 400);
    assert.equal((await say(customer, order.id, 'a‮b')).status, 400, 'no direction tricks');
    assert.equal((await L.api(customer, chat(order.id), 'POST', { text: 'no key' }, '')).status, 400);
    const reply = await say(rider, order.id, 'حاضر، أنا في المخبز');
    assert.equal(reply.status, 201);

    // Unread counts, read markers and the parties' lists.
    let page = await L.ok(rider, chat(order.id));
    assert.deepEqual([page.kind, page.closed, page.unreadCount, page.items.length, page.items[0].mine, page.items[1].mine], ['ANYTHING', false, 1, 2, false, true]);
    let mine = await L.ok(rider, '/chats');
    const item = mine.items.find(i => i.orderId === order.id);
    assert.deepEqual([item.channel, item.kind, item.unread, item.closed], ['anything', 'ANYTHING', 1, false], 'replying is not reading: only an acknowledgement clears it');
    mine = await L.ok(customer, '/chats');
    assert.equal(mine.items.find(i => i.orderId === order.id).unread, 1);
    assert.ok(mine.unreadTotal >= 1);
    assert.equal((await L.ok(customer, `/chats?orderId=${order.id}`)).items.length, 1);
    await L.ok(customer, `${chat(order.id)}/read`, 'POST', { sequence: reply.body.sequence });
    assert.equal((await L.ok(customer, '/chats')).items.find(i => i.orderId === order.id).unread, 0);
    page = await L.ok(rider, chat(order.id));
    assert.equal(page.peerReadSequence, reply.body.sequence, 'the Rider sees the customer read it');
    assert.ok(!(await L.ok(other, '/chats')).items.some(i => i.orderId === order.id));

    // Notices for the other side, pushed without the text.
    const notices = await L.db.anythingOrderNotice.findMany({ where: { anythingOrderId: order.id, kind: 'ANYTHING_CHAT_MESSAGE' } });
    assert.deepEqual(notices.map(n => n.recipientId).sort(), [customer.id, rider.id].sort());
    process.env.PUSH_PROVIDER = 'fake';
    await L.db.deviceToken.create({ data: { userId: rider.id, token: 'anything-chat-phone-' + randomUUID(), platform: 'ANDROID' } });
    fakePushOutbox.length = 0;
    await sendPendingPushes(L.db);
    const pushed = fakePushOutbox.filter(m => m.data.anythingOrderId === order.id && m.data.kind === 'ANYTHING_CHAT_MESSAGE');
    assert.equal(pushed.length, 1); assert.ok(!JSON.stringify(pushed).includes('سخن'), 'never the message text');
    delete process.env.PUSH_PROVIDER;

    // An answer to one message, and one reaction per person: changed, taken back, never a notice.
    const quoted = await L.api(customer, chat(order.id), 'POST', { text: 'لما توصل رن على 01012345678', replyTo: reply.body.id });
    assert.equal(quoted.status, 201, JSON.stringify(quoted.body));
    const react = (actor, messageId, emoji) => L.api(actor, `${chat(order.id)}/reactions`, 'POST', { messageId, emoji });
    const noticesBefore = await L.db.anythingOrderNotice.count({ where: { anythingOrderId: order.id } });
    assert.deepEqual((await react(rider, quoted.body.id, '❤️')).body.reactions, [{ emoji: '❤️', count: 1, mine: true }]);
    assert.deepEqual((await react(customer, quoted.body.id, '👍')).body.reactions, [{ emoji: '👍', count: 1, mine: true }, { emoji: '❤️', count: 1, mine: false }], 'on one\'s own message too');
    assert.deepEqual((await react(rider, quoted.body.id, '👍')).body.reactions, [{ emoji: '👍', count: 2, mine: true }], 'a second choice replaces the first');
    assert.deepEqual((await react(rider, quoted.body.id, null)).body.reactions, [{ emoji: '👍', count: 1, mine: false }]);
    const seenByRider = (await L.ok(rider, chat(order.id))).items.at(-1);
    assert.deepEqual([seenByRider.replyTo.id, seenByRider.replyTo.body, seenByRider.replyTo.mine, seenByRider.reactions], [reply.body.id, 'حاضر، أنا في المخبز', true, [{ emoji: '👍', count: 1, mine: false }]]);
    assert.equal(await L.db.anythingOrderNotice.count({ where: { anythingOrderId: order.id } }), noticesBefore);
    assert.equal((await react(rider, quoted.body.id, '🔥')).status, 400);
    assert.equal((await react(rider, randomUUID(), '👍')).status, 400);
    assert.equal((await react(other, quoted.body.id, '👍')).status, 404);

    // Block and report like order chat.
    await L.ok(rider, `${chat(order.id)}/block`, 'POST', { blocked: true });
    assert.equal((await L.ok(customer, chat(order.id))).closed, true);
    assert.equal((await say(customer, order.id, 'رد عليا')).status, 409);
    assert.equal((await react(customer, quoted.body.id, '👍')).status, 409);
    await L.ok(rider, `${chat(order.id)}/block`, 'POST', { blocked: false });
    assert.equal((await say(customer, order.id, 'تمام')).status, 201);
    const report = await L.ok(customer, `${chat(order.id)}/reports`, 'POST', { messageId: reply.body.id, reason: 'Synthetic report' });
    assert.equal(report.status, 'OPEN');
    assert.equal((await L.ok(customer, `${chat(order.id)}/reports`, 'POST', { messageId: reply.body.id, reason: 'again' })).id, report.id, 'one report per message');
    assert.equal((await L.api(customer, `${chat(order.id)}/reports`, 'POST', { messageId: first.body.id, reason: 'mine' })).status, 404, 'not your own message');
    assert.ok(await L.db.auditLog.count({ where: { entityKind: 'AnythingOrder', entityId: order.id, action: 'CHAT_SENT' } }) >= 3);

    // Its region's staff read the reported message, and only that one, in the list of all reports, and decide there.
    const listed = (await L.ok(L.support, `/chat-reports?regionId=${L.region.id}&state=OPEN`)).items.find(r => r.id === report.id);
    assert.deepEqual([listed.kind, listed.orderId, listed.shop], ['ANYTHING', order.id, null]);
    const outsider = await L.user('ADMIN');
    for (const actor of [outsider, customer, rider]) assert.equal((await L.api(actor, `/chat-reports/${report.id}`)).status, 404, actor.role);
    const review = await L.ok(L.support, `/chat-reports/${report.id}`);
    assert.deepEqual([review.message.senderRole, review.message.kind, review.reason], ['RIDER', 'TEXT', 'Synthetic report']);
    assert.equal((await L.api(L.support, `/chat-reports/${report.id}/photo`)).status, 404, 'words, not a picture');
    await L.ok(L.support, `/chat-reports/${report.id}`, 'POST', { status: 'PAUSED', expectedVersion: 0, reason: 'Synthetic moderation' });
    assert.equal((await say(customer, order.id, 'موقوف')).status, 409); assert.equal((await L.ok(rider, chat(order.id))).moderated, true);
    assert.equal((await L.api(L.support, `/chat-reports/${report.id}`, 'POST', { status: 'DISMISSED', expectedVersion: 0, reason: 'stale' })).status, 409);
    await L.ok(L.support, `/chat-reports/${report.id}`, 'POST', { status: 'DISMISSED', expectedVersion: 1, reason: 'Synthetic second look' });
    assert.equal((await L.ok(rider, chat(order.id))).moderated, false);
    assert.equal(await L.db.auditLog.count({ where: { entityKind: 'AnythingChatReport', entityId: report.id, action: { in: ['CHAT_REPORT_REVIEWED', 'CHAT_REPORT_PAUSED', 'CHAT_REPORT_DISMISSED'] } } }), 3);

    // A Rider who gives the request back loses the conversation at once; the next Rider sees it.
    await L.ok(rider, `/anything/rider/orders/${order.id}/release`, 'POST', { reason: 'Synthetic: bike broke down' });
    assert.equal((await L.api(rider, chat(order.id))).status, 404);
    assert.equal((await L.api(customer, chat(order.id))).status, 404, 'no Rider, no conversation');
    const fresh = await L.db.anythingOrder.findUniqueOrThrow({ where: { id: order.id } });
    await L.ok(other, `/anything/rider/orders/${order.id}/accept`, 'POST', { expectedVersion: fresh.version });
    assert.equal((await L.ok(other, chat(order.id))).items.length, 4);
    assert.equal((await say(other, order.id, 'أنا المندوب الجديد')).status, 201);
    delete process.env.LIVE_CHAT_ENABLED;
  });

  it('a block counts while its author takes part: the next Rider and the customer can write', async () => {
    open(); process.env.LIVE_CHAT_ENABLED = 'true';
    const { customer, rider, order } = await accepted(), next = await L.rider();
    const state = async actor => { const page = await L.ok(actor, chat(order.id)); return [page.closed, page.blocked, page.blockedByMe]; };
    await L.ok(rider, `${chat(order.id)}/block`, 'POST', { blocked: true });
    assert.deepEqual([await state(rider), await state(customer)], [[true, true, true], [true, true, false]]);
    const back = await L.ok(rider, `/anything/rider/orders/${order.id}/release`, 'POST', { reason: 'Synthetic: bike broke down' });
    await L.ok(next, `/anything/rider/orders/${order.id}/accept`, 'POST', { expectedVersion: back.version });
    assert.deepEqual(await state(next), [false, false, false]);
    assert.equal((await say(next, order.id, 'أنا المندوب الجديد')).status, 201); assert.equal((await say(customer, order.id, 'أهلًا')).status, 201);
    await L.ok(customer, `${chat(order.id)}/block`, 'POST', { blocked: true });
    assert.deepEqual([await state(customer), await state(next)], [[true, true, true], [true, true, false]], 'a block of somebody who is here still closes it');
    assert.equal((await say(next, order.id, 'رد عليا')).status, 409);
    delete process.env.LIVE_CHAT_ENABLED;
  });

  it('lists request notices to an app that asks for them, only for the customer and the Rider holding the request', async () => {
    open(); process.env.LIVE_CHAT_ENABLED = 'true';
    const { customer, rider, order } = await accepted(), stranger = await L.user('CUSTOMER');
    await L.ok(rider, `/anything/rider/orders/${order.id}/budget-request`, 'POST', { amountPiasters: 30000, note: 'Synthetic' });
    const message = (await say(rider, order.id, 'المحل غلّى السعر')).body;
    const list = async (actor, query = '?anything=1') => (await L.ok(actor, `/notifications${query}`)).items.filter(n => n.resourceType === 'ANYTHING');
    assert.deepEqual(await list(customer, ''), [], 'an app that does not know these notices never gets them');
    const rows = await list(customer);
    assert.deepEqual(rows.map(n => n.kind), ['ANYTHING_CHAT_MESSAGE', 'ANYTHING_BUDGET_REQUEST', 'ANYTHING_ACCEPTED']);
    assert.deepEqual(rows[1], { id: rows[1].id, kind: 'ANYTHING_BUDGET_REQUEST', resourceType: 'ANYTHING', isSandbox: false, title: 'المندوب محتاج يزوّد حد المشتريات • ردّ عليه', anythingOrderId: order.id, read: false, createdAt: rows[1].createdAt });
    assert.ok(!JSON.stringify(rows).includes('غلّى'), 'never the message text');
    assert.deepEqual((await list(customer, `?anything=1&before=${rows[1].id}`)).map(n => n.kind), ['ANYTHING_ACCEPTED'], 'a request notice is a page mark too');
    // Marked read one by one, or by reading the conversation.
    assert.equal((await L.api(stranger, `/notifications/${rows[1].id}/read`, 'POST', {})).status, 404);
    await L.ok(customer, `/notifications/${rows[1].id}/read`, 'POST', {});
    await L.ok(customer, `${chat(order.id)}/read`, 'POST', { sequence: message.sequence });
    assert.deepEqual((await list(customer)).map(n => n.read), [true, true, false]);
    // A message read on the open screen does not ring afterwards.
    process.env.PUSH_PROVIDER = 'fake';
    await L.db.deviceToken.create({ data: { userId: customer.id, token: 'anything-notice-phone-' + randomUUID(), platform: 'ANDROID' } });
    fakePushOutbox.length = 0; await sendPendingPushes(L.db);
    assert.deepEqual(fakePushOutbox.filter(m => m.data.anythingOrderId === order.id).map(m => m.data.kind), ['ANYTHING_ACCEPTED']);
    delete process.env.PUSH_PROVIDER;
    // The Rider's own notice goes with the request: gone once it is given back.
    await L.ok(customer, `/anything/orders/${order.id}/budget`, 'POST', { approve: true });
    assert.deepEqual((await list(rider)).map(n => n.kind), ['ANYTHING_BUDGET_ANSWERED']);
    const [answer] = await list(rider);
    await L.ok(rider, `/anything/rider/orders/${order.id}/release`, 'POST', { reason: 'Synthetic: bike broke down' });
    assert.deepEqual(await list(rider), []); assert.equal((await L.api(rider, `/notifications/${answer.id}/read`, 'POST', {})).status, 404);
    // With chat off the message notices are hidden and the rest stay.
    delete process.env.LIVE_CHAT_ENABLED;
    assert.deepEqual((await list(customer)).map(n => n.kind), ['ANYTHING_RELEASED', 'ANYTHING_BUDGET_REQUEST', 'ANYTHING_ACCEPTED']);
  });

  it('closes for writing when the request ends and is gone a day later; cancelled requests too', async () => {
    open(); process.env.LIVE_CHAT_ENABLED = 'true';
    const { customer, rider, order } = await accepted();
    await say(customer, order.id, 'شكرًا');
    await deliver(rider, order.id);
    const page = await L.ok(customer, chat(order.id));
    assert.deepEqual([page.closed, page.items.length], [true, 1], 'readable, not writable');
    assert.equal((await say(rider, order.id, 'العفو')).status, 409);
    assert.equal((await L.ok(customer, '/chats')).items.find(i => i.orderId === order.id).closed, true);
    await age(order.id, 25);
    assert.equal((await L.api(customer, chat(order.id))).status, 404);
    assert.equal((await L.ok(customer, `/anything/orders/${order.id}`)).canChat, false);
    assert.ok(!(await L.ok(rider, '/chats')).items.some(i => i.orderId === order.id));

    const second = await accepted();
    await say(second.rider, second.order.id, 'المحل قافل، أدوّر على غيره؟');
    await L.ok(second.customer, `/anything/orders/${second.order.id}/cancel`, 'POST', { reason: 'Synthetic: not needed' });
    assert.equal((await L.ok(second.rider, chat(second.order.id))).closed, true, 'the Rider can still read why');
    assert.equal((await say(second.customer, second.order.id, 'آسف')).status, 409);
    delete process.env.LIVE_CHAT_ENABLED;
  });

  it('shows in the staff inbox of the region, with hold and support messages', async () => {
    open(); process.env.LIVE_CHAT_ENABLED = 'true';
    const { customer, rider, order } = await accepted();
    await say(customer, order.id, 'محتاج كيس كبير');
    assert.equal((await L.api(L.support, `/staff/chats?regionId=${L.region.id}&kind=ANYTHING`)).status, 503, 'the inbox is off by default');
    process.env.CHAT_STAFF_INBOX_ENABLED = 'true';
    const list = await L.ok(L.support, `/staff/chats?regionId=${L.region.id}&kind=ANYTHING`);
    const row = list.items.find(i => i.orderId === order.id);
    assert.deepEqual([row.channel, row.kind, row.orderStatus, row.messages, row.closed], ['anything', 'ANYTHING', 'ACCEPTED', 1, false]);
    assert.ok(!(await L.ok(L.support, `/staff/chats?regionId=${L.region.id}`)).items.some(i => i.orderId === order.id), 'the other kinds stay order conversations');
    assert.ok((await L.ok(L.support, `/staff/chats?regionId=${L.region.id}&kind=ANYTHING&q=${order.id.slice(-6)}`)).items.some(i => i.orderId === order.id));
    const outsider = await L.user('ADMIN');
    assert.equal((await L.api(outsider, `/staff/chats/${order.id}/anything`)).status, 404, 'another region');
    assert.equal((await L.api(await L.user('FINANCE'), `/staff/chats/${order.id}/anything`)).status, 404);
    const history = await L.ok(L.support, `/staff/chats/${order.id}/anything`);
    assert.deepEqual(history.parties.map(p => p.role), ['CUSTOMER', 'RIDER']);
    assert.equal(history.items[0].body, 'محتاج كيس كبير');
    assert.equal(await L.db.auditLog.count({ where: { actorId: L.support.id, action: 'CHAT_STAFF_VIEWED', entityKind: 'AnythingOrder', entityId: order.id } }), 1);
    assert.equal((await L.ok(customer, chat(order.id))).staffCanRead, true);

    await L.ok(L.support, `/staff/chats/${order.id}/anything/hold`, 'POST', { held: true, reason: 'Synthetic review' });
    assert.equal((await L.ok(rider, chat(order.id))).held, true);
    assert.equal((await say(rider, order.id, 'تمام')).status, 409, 'held for both sides');
    const sent = await L.ok(L.support, `/staff/chats/${order.id}/anything/messages`, 'POST', { text: 'معاكم دعم طيارك' });
    assert.ok(sent.sequence);
    const seen = await L.ok(customer, chat(order.id));
    assert.equal(seen.items.at(-1).fromStaff, true);
    assert.equal(await L.db.anythingOrderNotice.count({ where: { anythingOrderId: order.id, kind: 'ANYTHING_CHAT_MESSAGE', messageId: `chat:${sent.id}` } }), 2, 'both sides are told');
    await L.ok(L.support, `/staff/chats/${order.id}/anything/hold`, 'POST', { held: false, reason: 'Synthetic done' });
    assert.equal((await say(rider, order.id, 'تمام')).status, 201);
    assert.equal((await L.ok(L.support, `/staff/chats?regionId=${L.region.id}&kind=ANYTHING&state=unanswered`)).items.some(i => i.orderId === order.id), true);
    delete process.env.LIVE_CHAT_ENABLED;
    assert.equal((await L.api(L.support, `/staff/chats/${order.id}/anything`)).status, 404, 'staff follow the same gate');
    delete process.env.CHAT_STAFF_INBOX_ENABLED;
  });

  it('RETENTION_CHAT_DAYS deletes the chat of requests finished that long ago, and nothing else', async () => {
    open(); process.env.LIVE_CHAT_ENABLED = 'true';
    const old = await accepted(), recent = await accepted();
    for (const x of [old, recent]) { await say(x.customer, x.order.id, 'رسالة تجريبية'); await say(x.rider, x.order.id, 'تمام'); }
    const last = await L.db.anythingChatMessage.findFirstOrThrow({ where: { anythingOrderId: old.order.id }, orderBy: { sequence: 'desc' } });
    await L.ok(old.customer, `${chat(old.order.id)}/read`, 'POST', { sequence: last.sequence });
    await L.ok(old.rider, `${chat(old.order.id)}/block`, 'POST', { blocked: false });
    await deliver(old.rider, old.order.id);
    await deliver(recent.rider, recent.order.id);
    await age(old.order.id, 24 * 3);
    const { stdout } = await promisify(execFile)(process.execPath, ['scripts/retention.mjs'], { env: { ...process.env, DATABASE_URL: L.lab.databaseUrl, RETENTION_CHAT_DAYS: '2', RETENTION_RIDER_LOCATION_HOURS: '', RETENTION_SUPPORT_DAYS: '', RETENTION_RECEIPTS_DAYS: '', RETENTION_CHALLENGES_DAYS: '', RETENTION_JOIN_REQUESTS_DAYS: '' }, windowsHide: true });
    assert.match(stdout, /RETENTION_CHAT_DAYS=2 days: \d+ rows/);
    const count = id => Promise.all([L.db.anythingChatMessage.count({ where: { anythingOrderId: id } }), L.db.anythingChatRead.count({ where: { anythingOrderId: id } }), L.db.anythingChatBlock.count({ where: { anythingOrderId: id } }), L.db.anythingOrderNotice.count({ where: { anythingOrderId: id, kind: 'ANYTHING_CHAT_MESSAGE' } })]);
    assert.deepEqual(await count(old.order.id), [0, 0, 0, 0]);
    assert.deepEqual((await count(recent.order.id)).slice(0, 1), [2], 'a request finished today keeps its chat');
    assert.equal(await L.db.anythingOrder.count({ where: { id: old.order.id } }), 1, 'the request itself is a record');
    assert.ok(await L.db.anythingOrderNotice.count({ where: { anythingOrderId: old.order.id, kind: 'ANYTHING_DELIVERED' } }) >= 1, 'only message notices go');
    assert.ok(await L.db.cashLedgerEntry.count({ where: { anythingOrderId: old.order.id } }) >= 3, 'the ledger stays');
    delete process.env.LIVE_CHAT_ENABLED;
  });
});
