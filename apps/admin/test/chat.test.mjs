import assert from 'node:assert/strict';
import { test } from 'node:test';
import { author, closedReason, conversationState, messageParts, orderCode, orderStates, parseHistory, parseInbox, shopLine, side, splitCairo, staffPath, unreadByShopOrder, withReactions } from '../src/app/chat.mjs';
import { ApiError } from '../src/app/web-session.mjs';
import { later, open as openScreen, service } from './screen.mjs';

const at = '2026-12-10T10:00:00.000Z';
const msg = (change = {}) => ({ id: 'm1', sequence: 1, body: 'أهلاً', senderRole: 'CUSTOMER', mine: false, fromStaff: false, createdAt: at, createdAtCairo: '10/12/2026، 12:00 م', ...change });

test('reads a conversation page strictly and fills safe defaults', () => {
  const page = parseHistory({ items: [msg()], closed: false, held: true, peerReadSequence: 1, nextBefore: null, staffCanRead: true, parties: [{ role: 'RIDER', name: 'كريم' }] });
  assert.equal(page.items[0].body, 'أهلاً'); assert.equal(page.held, true); assert.equal(page.peerReadSequence, 1); assert.equal(page.staffCanRead, true);
  assert.deepEqual(page.parties, [{ role: 'RIDER', name: 'كريم' }]); assert.deepEqual(page.reports, []); assert.equal(page.hold, null);
  // An older service sends no receipts or staff flags.
  const old = parseHistory({ items: [], closed: true });
  assert.equal(old.peerReadSequence, 0); assert.equal(old.staffCanRead, false); assert.equal(old.unreadCount, 0);
  // Only the side that stopped the messages can open them again. An older service does not say which side it was.
  const stopped = change => parseHistory({ items: [], closed: true, ...change }).blockedByMe;
  assert.deepEqual([stopped({}), stopped({ blocked: true }), stopped({ blocked: true, blockedByMe: true }), stopped({ blocked: true, blockedByMe: false })], [false, true, true, false]);
  assert.throws(() => parseHistory({}), TypeError);
  assert.throws(() => parseHistory({ items: [msg({ body: 5 })] }), TypeError);
  assert.throws(() => parseHistory({ items: [msg({ sequence: '1' })] }), TypeError);
});

test('reads the answered message and the reactions; an older service sends neither', () => {
  const quote = { id: 'm0', senderRole: 'MERCHANT', body: 'صورة', kind: 'PHOTO', mine: true, fromStaff: false };
  const page = parseHistory({ items: [msg({ replyTo: quote, reactions: [{ emoji: '👍', count: 2, mine: true }] }), msg({ id: 'm2', sequence: 2 })], closed: false });
  assert.deepEqual(page.items[0].replyTo, { id: 'm0', senderRole: 'MERCHANT', body: 'صورة', photo: true, mine: true, fromStaff: false });
  assert.deepEqual(page.items.map(m => m.reactions), [[{ emoji: '👍', count: 2, mine: true }], null]); assert.equal(page.items[1].replyTo, null);
  const next = withReactions(page, { messageId: 'm2', reactions: [{ emoji: '🙏', count: 1, mine: true }] });
  assert.deepEqual(next.items.map(m => m.reactions?.[0].emoji), ['👍', '🙏']);
  assert.equal(withReactions(null, { messageId: 'm2', reactions: [] }), null); assert.throws(() => withReactions(page, {}), TypeError);
});

test('finds the phone numbers in a message, as the apps do', () => {
  const dials = body => messageParts(body).filter(p => p.dial).map(p => p.dial);
  assert.deepEqual(messageParts('رن على 010 1234 5678 لما توصل'), [{ text: 'رن على ' }, { text: '010 1234 5678', dial: '01012345678' }, { text: ' لما توصل' }]);
  for (const [body, expected] of [['٠١٠١٢٣٤٥٦٧٨', ['01012345678']], ['01012345678 01298765432', ['01012345678', '01298765432']], ['+20 010 1234 5678', ['+201012345678']], ['00201012345678', ['+201012345678']], ['201012345678', ['+201012345678']], ['0882345678', ['0882345678']], ['+966501234567.', ['+966501234567']],
    ['250 جنيه', []], ['10/12/2026', []], ['4111111111111111', []], ['29801011234567', []], ['010123456789', []]]) assert.deepEqual(dials(body), expected, body);
  assert.deepEqual(messageParts('تمام'), [{ text: 'تمام' }]);
});

test('reads the staff inbox and names each conversation kind from its channel', () => {
  const row = (channel, change = {}) => ({ orderId: 'cxyzabc123456', channel, orderStatus: 'CONFIRMED', regionName: 'ديروط', isSandbox: false, closed: false, held: false, blocked: false, openReports: 0, messages: 3, last: { senderRole: 'RIDER', fromStaff: false, body: 'وصلت', createdAt: at, createdAtCairo: '10/12/2026، 12:00 م' }, ...change });
  const page = parseInbox({ items: [row('rider'), row('vo1'), row('rs-vo1'), row('anything', { orderStatus: 'PURCHASED' })], nextBefore: 42 });
  assert.deepEqual(page.items.map(r => r.kind), ['CUSTOMER_RIDER', 'CUSTOMER_SHOP', 'RIDER_SHOP', 'ANYTHING'], 'an order-anything request has its own kind');
  assert.equal(orderStates[page.items[3].orderStatus], 'اتشرى وفي الطريق');
  assert.equal(staffPath('cxyzabc123456', 'anything'), 'staff/chats/cxyzabc123456/anything');
  assert.equal(page.nextBefore, 42);
  assert.throws(() => parseInbox({ items: [row('rider', { openReports: 'x' })] }), TypeError);
  assert.throws(() => parseInbox({ items: [row('rider', { last: null })] }), TypeError);
});

test('counts the shop unread messages by shop order and by who wrote', () => {
  const counts = unreadByShopOrder({ items: [{ channel: 'vo1', unread: 2 }, { channel: 'rs-vo1', unread: 1 }, { channel: 'rs-vo2', unread: 4 }, { channel: 'rider', unread: 9 }, { channel: 'anything', unread: 5 }, { channel: 'vo3', unread: 'x' }] });
  assert.deepEqual(counts, { vo1: { customer: 2, rider: 1 }, vo2: { customer: 0, rider: 4 } });
  assert.deepEqual(unreadByShopOrder(null), {});
});

test('names authors and places messages for the shop and for staff', () => {
  assert.equal(author(msg({ mine: true }), 'shop'), 'أنت');
  assert.equal(author(msg({ senderRole: 'RIDER' }), 'shop'), 'المندوب');
  assert.equal(author(msg({ fromStaff: true, senderRole: 'SUPPORT' }), 'shop'), 'دعم طيارك');
  assert.equal(author(msg({ fromStaff: true, senderRole: 'ADMIN' }), 'staff'), 'دعم طيارك (الإدارة)');
  assert.equal(author(msg({ senderRole: 'X' }), 'shop'), 'مشارك');
  assert.equal(side(msg({ mine: true }), 'shop'), 'end');
  assert.equal(side(msg(), 'shop'), 'start');
  assert.equal(side(msg({ fromStaff: true }), 'shop'), 'staff');
  // Staff read both sides: the customer on one side, the Rider or shop on the other.
  assert.equal(side(msg({ senderRole: 'CUSTOMER' }), 'staff'), 'start');
  assert.equal(side(msg({ senderRole: 'MERCHANT' }), 'staff'), 'end');
});

test('explains a conversation state, most urgent first', () => {
  const base = { held: false, openReports: 0, blocked: false, closed: false };
  assert.equal(conversationState(base).label, 'مفتوحة');
  assert.equal(conversationState({ ...base, closed: true }).label, 'مقفولة');
  assert.equal(conversationState({ ...base, openReports: 2, closed: true }).label, 'عليها 2 بلاغات');
  assert.equal(conversationState({ ...base, held: true, openReports: 1 }).tone, 'warning');
  assert.match(closedReason({ held: true, moderated: false, blocked: true }), /الدعم وقّف/);
  assert.match(closedReason({ held: false, moderated: false, blocked: true }), /متوقفة/);
});

test('splits the Cairo label and builds safe paths', () => {
  assert.deepEqual(splitCairo('10/12/2026، 12:00 م'), ['10/12/2026', '12:00 م']);
  assert.deepEqual(splitCairo('10/12/2026, 9:05 AM'), ['10/12/2026', '9:05 AM']);
  assert.deepEqual(splitCairo('12:00'), ['', '12:00']);
  assert.equal(orderCode('cxyzabc123456'), '123456');
  assert.equal(staffPath('o/1', 'rs-v?1'), 'staff/chats/o%2F1/rs-v%3F1');
});

test('a refresh keeps the older messages a person opened, without repeats, and the way to older ones', async () => {
  const { refreshHistory } = await import('../src/app/chat.mjs');
  const page = (from, to, change = {}) => parseHistory({ items: Array.from({ length: to - from + 1 }, (_, i) => msg({ id: `m${from + i}`, sequence: from + i })), nextBefore: from > 1 ? from : null, ...change });
  const numbers = shown => shown.items.map(row => row.sequence), opened = { ...page(51, 70), items: [...page(1, 50).items, ...page(51, 70).items], nextBefore: null };
  const next = refreshHistory(opened, page(52, 71, { closed: true }));
  assert.deepEqual(numbers(next), Array.from({ length: 71 }, (_, i) => i + 1)); assert.equal(next.nextBefore, null, 'the way to older messages stays where the person is'); assert.equal(next.closed, true, 'the state is the new one');
  // Nothing opened, nothing before: the newest page as it came.
  assert.deepEqual(numbers(refreshHistory(null, page(5, 9))), [5, 6, 7, 8, 9]);
  // More arrived than one page: a hole in the middle would be worse than starting from the newest page.
  assert.deepEqual(numbers(refreshHistory(page(1, 20), page(31, 50))), Array.from({ length: 20 }, (_, i) => i + 31)); assert.equal(refreshHistory(page(1, 20), page(31, 50)).nextBefore, 31);
  assert.deepEqual(numbers(refreshHistory(page(1, 20), parseHistory({ items: [] }))), []);
});

// ---- the three conversations and the staff inbox, as screens ---------------------------------------------------------

const inboxRow = (orderId, change = {}) => ({ orderId, channel: 'rider', orderStatus: 'CONFIRMED', regionName: 'ديروط', isSandbox: false, closed: false, held: false, blocked: false, openReports: 0, messages: 3, last: { senderRole: 'RIDER', fromStaff: false, body: `last of ${orderId}`, createdAt: at, createdAtCairo: '10/12/2026، 12:00 م' }, ...change });
const pharmacyList = { items: [{ id: 'c1', branchId: 'b1', pharmacyName: 'Synthetic', branchLabel: 'Synthetic branch', customerName: 'Synthetic customer', unread: 0, closed: false, category: 'PHARMACY', last: { body: 'hello', mine: false, kind: 'TEXT' } }], branches: [{ id: 'b1', label: 'Synthetic branch', pharmacyName: 'Synthetic', open: true }], unreadTotal: 0, retentionDays: 30 };
const chats = [
  { name: "the shop's order chat", file: 'app/merchant/chat.tsx', props: { id: 'v1' }, chat: 'vendor-orders/v1/chat', send: 'vendor-orders/v1/chat', open: 'المحادثات', box: 'رسالتك' },
  { name: "the shop's customer chats", file: 'app/merchant/pharmacy-chats/page.tsx', list: { path: 'pharmacy-chats', answer: pharmacyList }, chat: 'pharmacy-chats/c1/chat', send: 'pharmacy-chats/c1/chat', open: 'Synthetic customer', box: 'رسالتك' },
  { name: 'the staff conversation', file: 'app/support/chats/page.tsx', list: { path: 'staff/chats?', answer: { items: [inboxRow('order1')], nextBefore: null } }, chat: 'staff/chats/order1/rider', send: 'staff/chats/order1/rider/messages', open: 'last of order1', box: 'رسالة من دعم طيارك' },
];
/** Opens one conversation; `history(before)` answers each reading of it. */
async function conversation(t, { file, props, list, chat, open: button }, history) {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const session = service((path, { method }) => method === 'POST' ? {} : list && (path === list.path || path.startsWith(list.path) && list.path.endsWith('?')) ? list.answer : path.startsWith(chat) ? history(Number(path.split('before=')[1]) || null) : {}, file.includes('support') ? 'SUPPORT' : 'MERCHANT');
  const screen = await openScreen(file, { session, props });
  await screen.press(button);
  return { session, screen, tick: async () => { t.mock.timers.tick(5000); await screen.settle(); } };
}

for (const chat of chats) {
  test(`${chat.name}: what is sent during the quiet refresh goes out once, when the refresh ends`, async t => {
    let answer = () => ({ items: [msg()] });
    const { session, screen, tick } = await conversation(t, chat, () => answer()), waiting = later();
    await screen.type(chat.box, 'on its way');
    answer = () => waiting.promise; await tick();
    await screen.press('إرسال'); assert.equal(session.sent(chat.send).length, 0, 'one request at a time');
    assert.equal(screen.button('إرسال').props.disabled, true, 'and the button says it is working');
    answer = () => ({ items: [msg(), msg({ id: 'm2', sequence: 2, body: 'on its way' })] }); waiting.done({ items: [msg()] }); await screen.settle();
    assert.deepEqual(session.sent(chat.send).map(c => c.body), [{ text: 'on its way' }]); assert.equal(screen.field(chat.box).props.value, '');
    // The refresh goes on afterwards.
    const read = session.calls.length; await tick(); assert.equal(session.calls.length > read, true);
    screen.close();
  });
  test(`${chat.name}: older messages stay after the next refresh`, async t => {
    const { screen, tick } = await conversation(t, chat, before => before ? { items: [msg({ id: 'm1', sequence: 1, body: 'how it began' })], nextBefore: null } : { items: [msg({ id: 'm2', sequence: 2, body: 'the newest' })], nextBefore: 2 });
    await screen.press('رسايل أقدم'); assert.match(screen.words(), /how it began/);
    await tick(); assert.match(screen.words(), /how it began.*the newest/); assert.equal(screen.button('رسايل أقدم'), undefined);
    screen.close();
  });
}

test('the staff inbox keeps the older conversations a person opened', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const session = service(path => path.includes('before=7') ? { items: [inboxRow('order2')], nextBefore: 3 } : { items: [inboxRow('order1')], nextBefore: 7 }, 'SUPPORT');
  const screen = await openScreen('app/support/chats/page.tsx', { session });
  await screen.press('محادثات أقدم'); assert.match(screen.words(), /last of order1.*last of order2/);
  t.mock.timers.tick(20000); await screen.settle();
  assert.match(screen.words(), /last of order1.*last of order2/);
  await screen.press('محادثات أقدم'); assert.match(session.calls.at(-1).path, /before=3/, 'and the next page is the one after them');
  screen.close();
});

test('a filter that could not be read does not offer the older conversations of the one before', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const session = service(path => { if (path.includes('kind=RIDER_SHOP')) throw new ApiError(0, 'no connection'); return { items: [inboxRow('order1')], nextBefore: 7 }; }, 'SUPPORT');
  const screen = await openScreen('app/support/chats/page.tsx', { session });
  assert.ok(screen.button('محادثات أقدم'));
  await screen.press('المندوب والمحل'); assert.match(screen.words(), /no connection/); assert.equal(screen.button('محادثات أقدم'), undefined);
  screen.close();
});

test('a filter chosen during the quiet refresh is asked at once, and the old answer is not shown under it', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let slow = null;
  const session = service(path => path.includes('kind=RIDER_SHOP') ? { items: [inboxRow('order2', { channel: 'rs-v1' })], nextBefore: null } : slow?.promise ?? { items: [inboxRow('order1')], nextBefore: null }, 'SUPPORT');
  const screen = await openScreen('app/support/chats/page.tsx', { session });
  slow = later(); t.mock.timers.tick(20000); await screen.settle();
  await screen.press('المندوب والمحل');
  assert.match(session.calls.at(-1).path, /kind=RIDER_SHOP/); assert.match(screen.words(), /last of order2/); assert.doesNotMatch(screen.words(), /last of order1/);
  slow.done({ items: [inboxRow('order1')], nextBefore: null }); await screen.settle();
  assert.match(screen.words(), /last of order2/); assert.doesNotMatch(screen.words(), /last of order1/);
  screen.close();
});

const reported = (id, change = {}) => ({ id, status: 'OPEN', version: 0, createdAt: at, kind: 'PHARMACY', orderId: null, shop: 'صيدلية النور', branch: 'المحطة', ...change });
test('reports of every conversation: those that wait first, where each was written, and the older ones after them', async () => {
  const session = service(path => path.includes('before=') ? { items: [reported('old', { kind: 'CUSTOMER_RIDER', orderId: 'cxyzabc123456', shop: null, branch: null })], nextBefore: null }
    : path.includes('state=OPEN') ? { items: [reported('new')], nextBefore: 'new' } : { items: [reported('done', { status: 'PAUSED', kind: 'SHOP', shop: 'سوبر ماركت الهدى', branch: 'سوبر ماركت الهدى - الميدان' })], nextBefore: null }, 'SUPPORT');
  const screen = await openScreen('app/support/reports/page.tsx', { session });
  assert.match(session.calls[0].path, /^chat-reports\?regionId=r1&state=OPEN$/);
  assert.match(screen.words(), /محادثة مع صيدلية صيدلية النور • المحطة .*بانتظار المراجعة/);
  await screen.press('بلاغات أقدم'); assert.match(session.calls.at(-1).path, /state=OPEN&before=new/);
  assert.match(screen.words(), /محادثة مع صيدلية.*العميل والمندوب طلب 123456/); assert.equal(screen.button('بلاغات أقدم'), undefined);
  await screen.press('الكل'); assert.doesNotMatch(session.calls.at(-1).path, /state=/);
  assert.match(screen.words(), /محادثة مع محل سوبر ماركت الهدى - الميدان .*الإرسال موقوف للمراجعة/); assert.doesNotMatch(screen.words(), /صيدلية النور/);
  screen.close();
});
test('a reported message is read and decided with a reason, and a reported picture is shown from its own address', async () => {
  let open = true;
  const message = { body: 'صورة', kind: 'PHOTO', senderRole: 'MERCHANT' };
  const session = service((path, { method }) => {
    if (method === 'POST') { open = false; return { id: 'new', status: 'PAUSED' }; }
    if (path.endsWith('/photo')) throw new ApiError(404, 'gone');
    return path.startsWith('chat-reports/') ? { id: 'new', status: 'OPEN', version: 3, reason: 'كلام مش مناسب', message } : { items: open ? [reported('new')] : [], nextBefore: null };
  }, 'SUPPORT');
  const screen = await openScreen('app/support/reports/page.tsx', { session });
  await screen.press('مراجعة الرسالة');
  assert.match(screen.words(), /سبب البلاغ: كلام مش مناسب المحل :/); assert.equal(session.calls.at(-1).path, 'chat-reports/new/photo');
  assert.equal(screen.button('إيقاف الإرسال للمراجعة').props.disabled, true, 'a decision needs its reason');
  await screen.type('سبب القرار', '  راجعتها  '); await screen.press('إيقاف الإرسال للمراجعة');
  assert.deepEqual(session.sent('chat-reports/new').map(c => c.body), [{ status: 'PAUSED', expectedVersion: 3, reason: 'راجعتها' }]);
  assert.match(screen.words(), /مفيش بلاغات مستنية قرارك/);
  screen.close();
});
test('a shop’s line says its name once', () => {
  assert.deepEqual([shopLine('صيدلية النور', 'المحطة'), shopLine('صيدلية النور', 'صيدلية النور - المحطة'), shopLine('صيدلية النور', null)], ['صيدلية النور • المحطة', 'صيدلية النور - المحطة', 'صيدلية النور']);
});
