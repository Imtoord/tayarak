import { fill } from '../l10n/text.mjs';
/**
 * "اطلب أي حاجة" for staff (docs/production/ANYTHING_ORDERS.md): read the region's requests from
 * GET anything/regions/:id/orders and one request from GET anything/orders/:id, checked; and the words the page shows.
 */
const bad = () => { throw new Error('استجابة غير صالحة من الخدمة.'); };
const money = v => (Number.isSafeInteger(v) && v >= 0 ? v : bad());
const maybeMoney = v => (v === null || v === undefined ? null : money(v));
const words = v => (typeof v === 'string' ? v : null);

/** @type {Record<string, { label: string, tone: import('./recovery.mjs').Tone }>} */
export const anythingStates = {
  OPEN: { label: 'بيدوّر على مندوب', tone: 'warning' },
  ACCEPTED: { label: 'المندوب بيشتري', tone: 'info' },
  PURCHASED: { label: 'اتشرى وفي الطريق', tone: 'info' },
  DELIVERED: { label: 'اتسلم', tone: 'success' },
  DISPUTED: { label: 'نزاع', tone: 'danger' },
  CANCELLED: { label: 'اتلغى', tone: 'neutral' },
  QUOTED: { label: 'سعر بس، متأكدش', tone: 'neutral' },
};
export const cancelledByLabels = { CUSTOMER: 'العميل لغاه', STAFF: 'الإدارة لغته', RESTRICTED: 'المندوب بلّغ إنه فيه حاجة ممنوعة' };
export const eventLabels = {
  QUOTED: 'العميل طلب سعر', CONFIRMED: 'العميل أكّد الطلب', ACCEPTED: 'مندوب قبل', DECLINED: 'مندوب قال مش هيقدر ياخده', ASSIGNED: 'الإدارة عيّنت مندوب', RELEASED: 'المندوب ساب الطلب',
  BUDGET_REQUESTED: 'المندوب طلب يزوّد حد المشتريات', BUDGET_APPROVED: 'العميل وافق على الزيادة', BUDGET_REFUSED: 'العميل رفض الزيادة',
  RECEIPT_PHOTO: 'المندوب صوّر الفاتورة', PURCHASED: 'المندوب سجّل الشراء', DELIVERED: 'المندوب سلّم وحصّل', CANCELLED: 'اتلغى',
  CANCELLATION_AFTER_PURCHASE_REQUESTED: 'العميل طلب إلغاء بعد الشراء (اتحوّل للدعم)', REFUSAL_CONFIRMED: 'الدعم أكد إن العميل رفض المشتريات', REPORTED_RESTRICTED: 'المندوب بلّغ عن حاجة ممنوعة',
  RECEIPT_CONFIRMED: 'العميل أكّد الاستلام', RECEIPT_DISPUTED: 'العميل اعترض على الاستلام',
};
export const anythingFilters = [
  { value: '', label: 'الكل' }, { value: 'OPEN', label: 'مستني مندوب' }, { value: 'ACCEPTED', label: 'بيتشرى' },
  { value: 'PURCHASED', label: 'في الطريق' }, { value: 'DISPUTED', label: 'نزاع' }, { value: 'DELIVERED', label: 'اتسلم' }, { value: 'CANCELLED', label: 'اتلغى' },
];

/** One request, checked. Money stays in whole piasters. */
export function parseAnything(row) {
  if (!row || typeof row.id !== 'string' || typeof row.status !== 'string' || !Number.isSafeInteger(row.version) || !Array.isArray(row.items) || !row.items.length) bad();
  return {
    id: row.id, code: typeof row.code === 'string' ? row.code : row.id.slice(-6).toUpperCase(), status: row.status, version: row.version,
    items: row.items.map(line => { if (!line || typeof line.text !== 'string') bad(); return { text: line.text, qty: Number.isSafeInteger(line.qty) && line.qty > 0 ? line.qty : 1, unavailable: line.unavailable === true }; }),
    storeName: words(row.storeName), storePinned: typeof row.storeLat === 'number' && typeof row.storeLng === 'number', notes: words(row.notes),
    destination: words(row.destinationText) ?? '', vehicleType: String(row.vehicleType ?? ''), routeMeters: money(row.routeMeters),
    feePiasters: money(row.feePiasters), commissionPiasters: maybeMoney(row.commissionPiasters), maxGoodsPiasters: money(row.maxGoodsPiasters),
    requestedGoodsPiasters: maybeMoney(row.requestedGoodsPiasters), receiptPiasters: maybeMoney(row.receiptPiasters), hasReceiptImage: row.hasReceiptImage === true,
    receiptImageDeletedAt: words(row.receiptImageDeletedAt),
    customerName: words(row.customerName), rider: row.rider && typeof row.rider === 'object' ? { id: words(row.rider.id), name: words(row.rider.name) ?? 'مندوب' } : null,
    createdAt: words(row.createdAt), cancelReason: words(row.cancelReason), cancelledBy: words(row.cancelledBy), receiptAnswer: words(row.receiptAnswer),
    // D19: support confirmed the customer refused the bought goods; finance then pays the Rider back.
    refusedAt: words(row.refusedAt), canConfirmRefusal: row.canConfirmRefusal === true,
    events: Array.isArray(row.events) ? row.events.map(e => ({ kind: String(e?.kind ?? ''), actorRole: String(e?.actorRole ?? ''), createdAt: String(e?.createdAt ?? '') })) : [],
  };
}
export function parseAnythingList(raw) {
  if (!Array.isArray(raw)) bad();
  return raw.map(parseAnything);
}

/** "عيش بلدي × 10، و2 حاجات تانية" for a card. */
export function itemsLine(row) {
  const [first, ...rest] = row.items;
  const head = `${first.text} × ${first.qty}`;
  if (!rest.length) return head;
  return rest.length === 1 ? fill('{head}، وحاجة تانية', { head }) : fill('{head}، و{count} حاجات تانية', { head, count: rest.length });
}
/** What the customer pays: the receipt plus the fee once bought, else the most they can pay. */
export function toPay(row) {
  return row.receiptPiasters === null ? { exact: false, piasters: row.maxGoodsPiasters + row.feePiasters } : { exact: true, piasters: row.receiptPiasters + row.feePiasters };
}
/** Staff may give an OPEN request to a Rider (admins only), and stop any request that is not finished. */
export const canAssign = (row, role) => row.status === 'OPEN' && ['ADMIN', 'SUPER_ADMIN'].includes(role);
export const canCancel = row => ['QUOTED', 'OPEN', 'ACCEPTED', 'PURCHASED'].includes(row.status);
/** Stopping after the purchase leaves the Rider's cash out: the page says so before it is confirmed. */
export const cancelWarning = row => (row.status === 'PURCHASED' ? 'المندوب اشترى الحاجات بفلوسه. لو العميل رفض الحاجات استخدم «العميل رفض المشتريات» بدل الإلغاء: المنصة بترجّع للمندوب فلوسه وحساب العميل بيتوقف (قرار المالك D19).' : '');
/** Riders who could take it: active, online, same vehicle. */
export const eligibleRiders = (riders, row) => riders.filter(r => r.status === 'ACTIVE' && r.online && r.vehicleType === row.vehicleType);

/**
 * The tiles on top of the page (design v5), counted from the requests the list holds when it shows every state:
 * waiting for a Rider, being bought, on the way, and disputed.
 */
export function anythingFigures(rows) {
  const count = status => rows.filter(row => row.status === status).length;
  return { waiting: count('OPEN'), buying: count('ACCEPTED'), onTheWay: count('PURCHASED'), disputed: count('DISPUTED') };
}
