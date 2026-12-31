// Order chat in the portal: the shop's conversations and the staff inbox (docs/production/CHAT.md).
// Pure helpers, so the rules are tested without a browser.
import { fill } from '../l10n/text.mjs';
import { parseInvoice } from './pharmacy-invoice.mjs';

export const kinds = { CUSTOMER_RIDER: 'العميل والمندوب', CUSTOMER_SHOP: 'العميل والمحل', RIDER_SHOP: 'المندوب والمحل', ANYTHING: 'اطلب أي حاجة', SHOP: 'محادثة مع محل', PHARMACY: 'محادثة مع صيدلية' };
/** A shop with its branch, the shop's name once when the branch's name already has it. */
export const shopLine = (shop, branch) => !branch ? shop : branch.includes(shop) ? branch : `${shop} • ${branch}`;
export const roleNames = { CUSTOMER: 'العميل', RIDER: 'المندوب', MERCHANT: 'المحل', SUPPORT: 'دعم طيارك', ADMIN: 'دعم طيارك', SUPER_ADMIN: 'دعم طيارك' };
export const states = [
  { value: '', label: 'الكل' },
  { value: 'unanswered', label: 'آخر رسالة مش من الدعم' },
  { value: 'reported', label: 'عليها بلاغ' },
  { value: 'held', label: 'موقوفة من الدعم' },
  { value: 'open', label: 'مفتوحة' },
  { value: 'closed', label: 'مقفولة' },
];
export const orderStates = { DRAFT: 'مسودة', PENDING_CONFIRMATION: 'مستني تأكيد', CONFIRMED: 'اتأكد', PICKING_UP: 'المندوب بيستلم', OUT_FOR_DELIVERY: 'في الطريق', DELIVERED: 'اتسلم', CANCELLATION_REQUESTED: 'طلب إلغاء', CANCELLED: 'اتلغى', DISPUTED: 'نزاع', ACCEPTED: 'المندوب بيشتري', PURCHASED: 'اتشرى وفي الطريق' };

const text = (value, name) => { if (typeof value !== 'string') throw new TypeError(`${name} must be text`); return value; };
const int = (value, name) => { if (!Number.isInteger(value)) throw new TypeError(`${name} must be a whole number`); return value; };
// `anything` is the customer ↔ Rider conversation of an order-anything request (its id stands in for the order id).
const kindOf = channel => channel === 'rider' ? 'CUSTOMER_RIDER' : channel === 'anything' ? 'ANYTHING' : channel.startsWith('rs-') ? 'RIDER_SHOP' : 'CUSTOMER_SHOP';

/** The server writes "date، time" in Cairo time; the date heads a day, the time stays on the message. */
export function splitCairo(label) {
  const at = label.search(/[,،]/);
  return at < 0 ? ['', label.trim()] : [label.slice(0, at).trim(), label.slice(at + 1).trim()];
}

/** The reactions the service takes, in the order they are offered. */
export const reactionEmojis = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

const parseReactions = rows => rows.map(r => ({ emoji: text(r.emoji, 'emoji'), count: int(r.count, 'count'), mine: r.mine === true }));
const parseQuote = row => row && typeof row === 'object' ? { id: text(row.id, 'id'), body: text(row.body, 'body'), photo: row.kind === 'PHOTO', senderRole: text(row.senderRole, 'senderRole'), mine: row.mine === true, fromStaff: row.fromStaff === true } : null;

/** The answer of the reactions call: this message's reactions now, put on the page. */
export function withReactions(page, answer) {
  const id = text(answer?.messageId, 'messageId'), reactions = parseReactions(answer.reactions);
  return page && { ...page, items: page.items.map(row => row.id === id ? { ...row, reactions } : row) };
}

// Phone numbers in a message, the same rule as the apps (packages/tayarak_api/lib/message_text.dart): an Egyptian mobile,
// a landline with its code, or any number with a country code. A longer run of digits (a card, a national ID) is not one.
const phone = /(?<![\d+])(?:(?:(?:\+|00)?20[ -]?0?|0)1[0125](?:[ -]?\d){8}|0[2-9](?:[ -]?\d){8}|(?:\+|00)[1-9](?:[ -]?\d){7,13})(?!\d)/g;
const latinDigits = value => value.replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x6f0));
/** A message in parts: `{ text }` for words, `{ text, dial }` for a phone number. */
export function messageParts(body) {
  const parts = [];
  let at = 0;
  for (const match of latinDigits(body).matchAll(phone)) {
    const end = match.index + match[0].length;
    if (match.index > at) parts.push({ text: body.slice(at, match.index) });
    const digits = match[0].replace(/[ -]/g, '').replace(/^00/, '+').replace(/^20/, '+20').replace(/^\+200/, '+20');
    parts.push({ text: body.slice(match.index, end), dial: digits });
    at = end;
  }
  if (at < body.length) parts.push({ text: body.slice(at) });
  return parts;
}

function parseMessage(row) {
  return { id: text(row.id, 'id'), sequence: int(row.sequence, 'sequence'), body: text(row.body, 'body'), photo: row.kind === 'PHOTO', senderRole: text(row.senderRole, 'senderRole'), mine: row.mine === true, fromStaff: row.fromStaff === true, invoice: row.kind === 'INVOICE' && row.invoice ? parseInvoice(row.invoice) : null, createdAt: text(row.createdAt, 'createdAt'), createdAtCairo: typeof row.createdAtCairo === 'string' ? row.createdAtCairo : '',
    // An older service knows neither: without `reactions` the page offers no answer and no reaction.
    replyTo: parseQuote(row.replyTo), reactions: Array.isArray(row.reactions) ? parseReactions(row.reactions) : null };
}

/** One page of a conversation, for a party (the shop) or for staff. */
export function parseHistory(page) {
  if (!page || !Array.isArray(page.items)) throw new TypeError('history');
  return {
    items: page.items.map(parseMessage),
    closed: page.closed === true, blocked: page.blocked === true, blockedByMe: page.blocked === true && page.blockedByMe !== false, held: page.held === true, moderated: page.moderated === true,
    isSandbox: page.isSandbox === true, staffCanRead: page.staffCanRead === true, invoicesOpen: page.invoicesOpen === true,
    unreadCount: Number.isInteger(page.unreadCount) ? page.unreadCount : 0,
    peerReadSequence: Number.isInteger(page.peerReadSequence) ? page.peerReadSequence : 0,
    nextBefore: Number.isInteger(page.nextBefore) ? page.nextBefore : null,
    kind: typeof page.kind === 'string' ? page.kind : null,
    parties: Array.isArray(page.parties) ? page.parties.map(p => ({ role: text(p.role, 'role'), name: text(p.name, 'name') })) : [],
    hold: page.hold && typeof page.hold.reason === 'string' ? { reason: page.hold.reason, createdAt: text(page.hold.createdAt, 'createdAt') } : null,
    reports: Array.isArray(page.reports) ? page.reports.map(r => ({ id: text(r.id, 'id'), messageId: text(r.messageId, 'messageId'), status: text(r.status, 'status'), reason: text(r.reason, 'reason') })) : [],
    orderStatus: typeof page.orderStatus === 'string' ? page.orderStatus : null,
    regionName: typeof page.regionName === 'string' ? page.regionName : null,
  };
}

/** A refresh brings the newest page. The older messages a person opened stay above it, unless so much arrived that the two no longer meet. */
export function refreshHistory(old, next) {
  const from = next.items[0]?.sequence, kept = old?.items.filter(row => row.sequence < from) ?? [];
  return kept.length && old.items[old.items.length - 1].sequence >= from ? { ...next, items: [...kept, ...next.items], nextBefore: old.nextBefore } : next;
}

/** The staff inbox list. */
export function parseInbox(page) {
  if (!page || !Array.isArray(page.items)) throw new TypeError('inbox');
  return {
    items: page.items.map(row => ({
      orderId: text(row.orderId, 'orderId'), channel: text(row.channel, 'channel'), kind: kindOf(text(row.channel, 'channel')),
      orderStatus: text(row.orderStatus, 'orderStatus'), regionName: text(row.regionName, 'regionName'), isSandbox: row.isSandbox === true,
      closed: row.closed === true, held: row.held === true, blocked: row.blocked === true, openReports: int(row.openReports, 'openReports'), messages: int(row.messages, 'messages'),
      last: { senderRole: text(row.last?.senderRole, 'senderRole'), fromStaff: row.last?.fromStaff === true, body: text(row.last?.body, 'body'), createdAt: text(row.last?.createdAt, 'createdAt'), createdAtCairo: typeof row.last?.createdAtCairo === 'string' ? row.last.createdAtCairo : '' },
    })),
    nextBefore: Number.isInteger(page.nextBefore) ? page.nextBefore : null,
  };
}

/** Unread counts of the shop's conversations: { [vendorOrderId]: { customer, rider } }. */
export function unreadByShopOrder(page) {
  const out = {};
  for (const row of Array.isArray(page?.items) ? page.items : []) {
    if (typeof row.channel !== 'string' || !Number.isInteger(row.unread)) continue;
    const rider = row.channel.startsWith('rs-'), id = rider ? row.channel.slice(3) : row.channel;
    if (row.channel === 'rider' || row.channel === 'anything') continue;
    out[id] ??= { customer: 0, rider: 0 };
    out[id][rider ? 'rider' : 'customer'] += row.unread;
  }
  return out;
}

/** Who wrote a message, as the reader sees it. */
export function author(row, reader) {
  if (row.fromStaff) return reader === 'staff' ? (row.senderRole === 'SUPPORT' ? 'دعم طيارك (خدمة العملاء)' : 'دعم طيارك (الإدارة)') : 'دعم طيارك';
  if (row.mine) return 'أنت';
  return roleNames[row.senderRole] ?? 'مشارك';
}

/** Which side a message sits on: the reader's own on the end, support centred, the rest on the start. */
export function side(row, reader) {
  if (row.fromStaff) return 'staff';
  if (reader === 'staff') return row.senderRole === 'CUSTOMER' ? 'start' : 'end';
  return row.mine ? 'end' : 'start';
}

/** What a conversation's state means, for a badge. */
export function conversationState(row) {
  if (row.held) return { label: 'موقوفة من الدعم', tone: 'warning' };
  if (row.openReports > 0) return { label: row.openReports === 1 ? 'عليها بلاغ' : fill('عليها {count} بلاغات', { count: row.openReports }), tone: 'danger' };
  if (row.moderated) return { label: 'موقوفة لمراجعة بلاغ', tone: 'warning' };
  if (row.blocked) return { label: 'طرف وقّف الرسايل', tone: 'neutral' };
  if (row.closed) return { label: 'مقفولة', tone: 'neutral' };
  return { label: 'مفتوحة', tone: 'success' };
}

/** Why the shop cannot write now. */
export function closedReason(page) {
  if (page.held) return 'الدعم وقّف المحادثة دي مؤقتًا. هيرجعوا يفتحوها أو يكتبولك هنا.';
  if (page.moderated) return 'المحادثة متوقفة لحد ما الدعم يراجع بلاغ.';
  if (page.blocked) return 'الرسايل متوقفة في المحادثة دي.';
  return 'المحادثة مقفولة دلوقتي.';
}

export const orderCode = id => id.slice(-6).toUpperCase();
export const staffPath = (orderId, channel) => `staff/chats/${encodeURIComponent(orderId)}/${encodeURIComponent(channel)}`;
