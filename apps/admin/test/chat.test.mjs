import assert from 'node:assert/strict';
import { test } from 'node:test';
import { author, closedReason, conversationState, orderCode, orderStates, parseHistory, parseInbox, side, splitCairo, staffPath, unreadByShopOrder } from '../src/app/chat.mjs';

const at = '2026-12-10T10:00:00.000Z';
const msg = (change = {}) => ({ id: 'm1', sequence: 1, body: 'أهلاً', senderRole: 'CUSTOMER', mine: false, fromStaff: false, createdAt: at, createdAtCairo: '10/12/2026، 12:00 م', ...change });

test('reads a conversation page strictly and fills safe defaults', () => {
  const page = parseHistory({ items: [msg()], closed: false, held: true, peerReadSequence: 1, nextBefore: null, staffCanRead: true, parties: [{ role: 'RIDER', name: 'كريم' }] });
  assert.equal(page.items[0].body, 'أهلاً'); assert.equal(page.held, true); assert.equal(page.peerReadSequence, 1); assert.equal(page.staffCanRead, true);
  assert.deepEqual(page.parties, [{ role: 'RIDER', name: 'كريم' }]); assert.deepEqual(page.reports, []); assert.equal(page.hold, null);
  // An older service sends no receipts or staff flags.
  const old = parseHistory({ items: [], closed: true });
  assert.equal(old.peerReadSequence, 0); assert.equal(old.staffCanRead, false); assert.equal(old.unreadCount, 0);
  assert.throws(() => parseHistory({}), TypeError);
  assert.throws(() => parseHistory({ items: [msg({ body: 5 })] }), TypeError);
  assert.throws(() => parseHistory({ items: [msg({ sequence: '1' })] }), TypeError);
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
