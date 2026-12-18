// Customer ↔ pharmacy conversations in the portal (owner, 17 December 2026; docs/production/PHARMACY_CHAT.md).
// A conversation only: no medicine order, price or checkout goes through it. Pure helpers, tested without a browser.

/** The line both sides see under the conversation. */
export const pharmacyNote = 'المحادثة دي للأسئلة بس، ومش طلب دوا. متأكدش بيع أو حجز أو سعر من هنا. الرسايل والصور بتتمسح بعد {days} يوم.';
export const pharmacyQuick = ['أيوه متوفر عندنا', 'مش متوفر دلوقتي', 'ممكن تعدّي على الصيدلية ونشوف معاك'];

const text = (value, name) => { if (typeof value !== 'string') throw new TypeError(`${name} must be text`); return value; };
const int = (value, name) => { if (!Number.isInteger(value) || value < 0) throw new TypeError(`${name} must be a whole number`); return value; };

/** `GET /api/pharmacy-chats` for a pharmacy's staff: the conversations, the pharmacy branches and the unread total. */
export function parseConversations(page) {
  if (!page || !Array.isArray(page.items)) throw new TypeError('pharmacy chats');
  return {
    items: page.items.map(row => ({
      id: text(row.id, 'id'), branchId: text(row.branchId, 'branchId'), pharmacyName: text(row.pharmacyName, 'pharmacyName'), branchLabel: text(row.branchLabel, 'branchLabel'),
      customerName: typeof row.customerName === 'string' && row.customerName.trim() ? row.customerName : null, unread: int(row.unread, 'unread'), closed: row.closed === true,
      last: row.last && typeof row.last.body === 'string' ? { body: row.last.body, mine: row.last.mine === true, photo: row.last.kind === 'PHOTO', createdAtCairo: typeof row.last.createdAtCairo === 'string' ? row.last.createdAtCairo : '' } : null,
    })),
    branches: Array.isArray(page.branches) ? page.branches.map(b => ({ id: text(b.id, 'id'), label: text(b.label, 'label'), pharmacyName: text(b.pharmacyName, 'pharmacyName'), open: b.open === true })) : [],
    unreadTotal: Number.isInteger(page.unreadTotal) ? page.unreadTotal : 0,
    retentionDays: Number.isInteger(page.retentionDays) && page.retentionDays > 0 ? page.retentionDays : 30,
  };
}

/** The menu shows «محادثات العملاء» only to staff of a pharmacy branch. */
export const showsPharmacyMenu = page => !!page && Array.isArray(page.branches) && page.branches.length > 0;

/** One line of the list: who (null: «عميل»), the branch, and the newest message as a text key and its values (no key: the
 * customer's own words, shown as they are). */
export function conversationLine(row) {
  const last = row.last;
  const preview = !last ? { key: 'لسه مفيش رسايل.', params: {} } : last.photo ? { key: last.mine ? 'أنت: صورة' : 'صورة', params: {} } : last.mine ? { key: 'أنت: {text}', params: { text: last.body } } : { key: null, params: { text: last.body } };
  return { who: row.customerName, branch: row.branchLabel, preview };
}

/** Why the conversation's switch is closed, if every pharmacy branch of this account is closed. */
export function closedNotice(page) {
  if (!page.branches.length) return 'الصفحة دي لفروع الصيدليات بس.';
  if (page.branches.every(b => !b.open)) return 'محادثات الصيدليات لسه مقفولة في منطقتك. الإدارة بتفتحها من «تشغيل الخدمات».';
  return '';
}
