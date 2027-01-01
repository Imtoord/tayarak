// Customer ↔ pharmacy conversations in the portal (owner, 17 December 2026; docs/production/PHARMACY_CHAT.md).
// A conversation only: no medicine order, price or checkout goes through it. Pure helpers, tested without a browser.

/** The line both sides see under the conversation. */
export const pharmacyNote = 'المحادثة دي للأسئلة بس، ومش طلب دوا. متأكدش بيع أو حجز أو سعر من هنا. الرسايل والصور بتتمسح بعد {days} يوم.';
export const pharmacyQuick = ['أيوه متوفر عندنا', 'مش متوفر دلوقتي', 'ممكن تعدّي على الصيدلية ونشوف معاك'];
/** The same line where the pharmacy also sends invoices (docs/production/PHARMACY_INVOICES.md). */
export const invoiceNote = 'رد على الروشتة بفاتورة من «اعمل فاتورة»، والعميل يطلبها من السلة. الرسايل والصور بتتمسح بعد {days} يوم.';
/** Any other shop, before the customer orders (owner, 18 December 2026; docs/production/SHOP_CHAT.md). */
export const shopNote = 'المحادثة دي للأسئلة قبل الطلب. الطلب والدفع من التطبيق بس. الرسايل والصور بتتمسح بعد {days} يوم.';
/** Design v5 (owner, 19 December 2026): the shop's three quick answers; each one sends its words, nothing else. */
export const shopQuick = ['موجود', 'خلصان النهارده', 'هيبقى جاهز خلال 15 دقيقة'];
/** The note and the quick replies for a conversation with a shop of this category. */
export const chatTexts = (category, invoices = false) => category === 'PHARMACY' ? { note: invoices ? invoiceNote : pharmacyNote, quick: pharmacyQuick } : { note: shopNote, quick: shopQuick };
/** Whether every branch of this account is a pharmacy (the page then speaks of the pharmacy). */
export const onlyPharmacies = page => page.branches.length > 0 && page.branches.every(b => b.category === 'PHARMACY');

const text = (value, name) => { if (typeof value !== 'string') throw new TypeError(`${name} must be text`); return value; };
const int = (value, name) => { if (!Number.isInteger(value) || value < 0) throw new TypeError(`${name} must be a whole number`); return value; };

/** `GET /api/pharmacy-chats` for a pharmacy's staff: the conversations, the pharmacy branches and the unread total. */
export function parseConversations(page) {
  if (!page || !Array.isArray(page.items)) throw new TypeError('pharmacy chats');
  return {
    items: page.items.map(row => ({
      id: text(row.id, 'id'), branchId: text(row.branchId, 'branchId'), pharmacyName: text(row.pharmacyName, 'pharmacyName'), branchLabel: text(row.branchLabel, 'branchLabel'),
      customerName: typeof row.customerName === 'string' && row.customerName.trim() ? row.customerName : null, category: typeof row.category === 'string' ? row.category : 'PHARMACY', unread: int(row.unread, 'unread'), closed: row.closed === true,
      last: row.last && typeof row.last.body === 'string' ? { body: row.last.body, mine: row.last.mine === true, photo: row.last.kind === 'PHOTO', createdAtCairo: typeof row.last.createdAtCairo === 'string' ? row.last.createdAtCairo : '' } : null,
    })),
    branches: Array.isArray(page.branches) ? page.branches.map(b => ({ id: text(b.id, 'id'), label: text(b.label, 'label'), pharmacyName: text(b.pharmacyName, 'pharmacyName'), category: typeof b.category === 'string' ? b.category : 'PHARMACY', open: b.open === true, invoicesOpen: b.invoicesOpen === true })) : [],
    unreadTotal: Number.isInteger(page.unreadTotal) ? page.unreadTotal : 0,
    retentionDays: Number.isInteger(page.retentionDays) && page.retentionDays > 0 ? page.retentionDays : 30,
  };
}

/** The menu shows «محادثات العملاء» to staff of a pharmacy branch, and of any shop where shop chat is open. */
export const showsPharmacyMenu = page => !!page && Array.isArray(page.branches) && page.branches.length > 0;

/** How many conversations have something this account has not read: customers, not messages (the list holds the newest 40). */
export const peopleWaiting = page => Array.isArray(page?.items) ? page.items.filter(row => row?.unread > 0).length : 0;

/** One line of the list: who (null: «عميل»), the branch, and the newest message as a text key and its values (no key: the
 * customer's own words, shown as they are). */
export function conversationLine(row) {
  const last = row.last;
  const preview = !last ? { key: 'لسه مفيش رسايل.', params: {} } : last.photo ? { key: last.mine ? 'أنت: صورة' : 'صورة', params: {} } : last.mine ? { key: 'أنت: {text}', params: { text: last.body } } : { key: null, params: { text: last.body } };
  return { who: row.customerName, branch: row.branchLabel, preview };
}

/** Why the conversation's switch is closed, if every pharmacy branch of this account is closed. */
export function closedNotice(page) {
  if (!page.branches.length) return 'الصفحة دي للمحلات اللي المحادثة مفتوحة ليها.';
  if (page.branches.every(b => !b.open)) return onlyPharmacies(page) ? 'محادثات الصيدليات لسه مقفولة في منطقتك. الإدارة بتفتحها من «تشغيل الخدمات».' : 'محادثات المحلات لسه مقفولة في منطقتك. الإدارة بتفتحها من «تشغيل الخدمات».';
  return '';
}
