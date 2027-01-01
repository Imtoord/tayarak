import { orderStates } from './management.mjs';
import { formatDate } from '../l10n/l10n.mjs';
import { fill } from '../l10n/text.mjs';
import { ApiError } from './web-session.mjs';

export const topics = { LATE: 'الطلب متأخر', ITEMS: 'مشكلة في المنتجات', PAYMENT: 'الفلوس والدفع', DELIVERY: 'التوصيل أو المندوب', SHOP: 'مشكلة مع محل', ACCOUNT: 'الحساب', OTHER: 'حاجة تانية' };
export const askers = { CUSTOMER: 'عميل', RIDER: 'مندوب', MERCHANT: 'محل' };
/** Who asked; a clinic's people have a MERCHANT account too. */
export const askerOf = row => row.openerClinic ? 'عيادة' : askers[row.openerRole] ?? 'حساب';
export const shopStates = { PENDING: 'لسه ماردش', ACCEPTED: 'قبل الطلب', PREPARING: 'بيجهّز', READY: 'جاهز', PICKED_UP: 'مع المندوب', DELIVERED: 'اتسلم', RETURN_REQUESTED: 'راجع للمحل', RETURNED: 'رجع', CANCELLED: 'اتلغى', DISPUTED: 'نزاع' };
const states = ['OPEN', 'WAITING', 'RESOLVED'];
const bad = () => { throw new ApiError(502, 'استجابة غير صالحة من الخدمة.'); };
const id = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : bad();
const day = value => Number.isFinite(Date.parse(value)) ? value : bad();
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : bad();
const words = value => typeof value === 'string' ? value : bad();

function ticket(row) {
  if (!row) bad();
  id(row.id); words(row.code); words(row.preview); count(row.version); day(row.lastMessageAt); day(row.createdAt);
  if (!Object.hasOwn(topics, row.topic) || !states.includes(row.status)) bad();
  return row;
}
export function parseTickets(page) {
  if (!page || !Array.isArray(page.items)) bad();
  return { items: page.items.map(ticket), nextBefore: page.nextBefore ?? null, openCount: page.openCount ?? 0 };
}
export function parseThread(row) {
  ticket(row);
  if (!Array.isArray(row.messages)) bad();
  for (const message of row.messages) { id(message.id); words(message.body); day(message.createdAt); if (typeof message.fromStaff !== 'boolean' || typeof message.mine !== 'boolean') bad(); }
  return row;
}
const known = (value, options) => value === undefined || options.includes(value) || bad();
export function parseFound(page) {
  if (!Array.isArray(page?.items)) bad();
  for (const row of page.items) { id(row.id); words(row.code); words(row.customerName); count(row.shopCount); day(row.createdAt); if (!Object.hasOwn(orderStates, row.status)) bad(); }
  return page.items;
}
export function parseOrderFacts(row) {
  if (!row || !Array.isArray(row.shops) || !Array.isArray(row.tickets) || !Object.hasOwn(orderStates, row.status) || (row.canCancelLive !== undefined && typeof row.canCancelLive !== 'boolean')) bad();
  id(row.id); words(row.customerName); count(row.productsTotalPiasters); count(row.deliveryFeePiasters); day(row.createdAt);
  known(row.kind, ['STORE', 'PARCEL', 'RIDE']); known(row.fulfilment, ['DELIVERY', 'PICKUP']);
  for (const shop of row.shops) { id(shop.id); words(shop.name); count(shop.itemTotalPiasters); if (!Array.isArray(shop.items) || (shop.removed !== undefined && !Array.isArray(shop.removed))) bad(); }
  // A shop that refused its part is not in the goods; an older service only sends the whole order's total.
  return { ...row, goodsPiasters: count(row.goodsPiasters ?? row.productsTotalPiasters) };
}
/** The same state reads differently for the team and for the person who asked. */
export function ticketState(row, desk) {
  if (row.status === 'RESOLVED') return { label: 'اتقفل', tone: 'neutral' };
  if (desk) return row.status === 'OPEN' ? { label: 'مستني ردنا', tone: 'danger' } : { label: 'مستنيين رده', tone: 'info' };
  return row.status === 'OPEN' ? { label: 'مستني رد طيارك', tone: 'info' } : { label: row.unread ? 'رد جديد' : 'طيارك رد عليك', tone: row.unread ? 'danger' : 'warning' };
}
/** A parcel and a ride have no shop; the pages /parcels and /rides hold their steps. */
function parcelAnswer(row) {
  if (row.status === 'DELIVERED') return 'الطرد اتسلم.';
  if (row.status === 'CANCELLED') return 'الطرد اتلغى أو رجع للمرسل.';
  if (!row.riderName) return row.status === 'OUT_FOR_DELIVERY' ? 'الطرد مع المندوب في الطريق.' : 'الطرد لسه مستني مندوب يقبله.';
  return row.status === 'OUT_FOR_DELIVERY' ? fill('الطرد مع المندوب {rider} في الطريق.', { rider: row.riderName }) : fill('المندوب {rider} رايح ياخد الطرد من المرسل.', { rider: row.riderName });
}
function rideAnswer(row) {
  if (row.status === 'DELIVERED') return 'المشوار خلص.';
  if (row.status === 'CANCELLED') return 'المشوار اتلغى.';
  if (!row.riderName) return row.status === 'OUT_FOR_DELIVERY' ? 'العميل مع المندوب في الطريق.' : 'المشوار لسه بيدوّر على مندوب.';
  return row.status === 'OUT_FOR_DELIVERY' ? fill('العميل مع المندوب {rider} في الطريق.', { rider: row.riderName }) : fill('المندوب {rider} قبل المشوار، ولسه مابدأش.', { rider: row.riderName });
}
/** One line an agent can read out to the caller. */
export function orderAnswer(row) {
  // A real order has no request to review: it waits only for a shop the Rider had paid.
  if (row.canCancelLive && row.status === 'CANCELLATION_REQUESTED') return 'الطلب بيتلغى. مستنيين المحل يرجّع فلوس المندوب ويأكد إن البضاعة رجعت.';
  if (row.status === 'DISPUTED' && !row.cancellation) return 'الطلب اتسلم، والعميل قال إن فيه مشكلة.';
  if (row.cancellation && row.status !== 'CANCELLED') return 'في طلب إلغاء بيتراجع. مفيش قرار لحد دلوقتي.';
  if (row.kind === 'PARCEL') return parcelAnswer(row);
  if (row.kind === 'RIDE') return rideAnswer(row);
  const waiting = row.shops.filter(shop => ['PENDING', 'ACCEPTED', 'PREPARING'].includes(shop.status)).map(shop => shop.name).join('، ');
  // «استلام من المحل» is never dispatched and ends at the shop (docs/production/SHOP_PICKUP.md).
  if (row.fulfilment === 'PICKUP' && !['CANCELLED', 'CANCELLATION_REQUESTED'].includes(row.status)) {
    if (row.status === 'DELIVERED') return 'العميل استلم الطلب من المحل.';
    if (row.shops.some(shop => shop.status === 'PENDING')) return fill('استلام من المحل. مستنيين المحل يقبل: {shops}.', { shops: waiting });
    return waiting ? fill('استلام من المحل. لسه بيجهّز: {shops}.', { shops: waiting }) : fill('الطلب جاهز في المحل، والعميل يقدر يروح يستلمه: {shops}.', { shops: row.shops.map(shop => shop.name).join('، ') });
  }
  if (row.status === 'DELIVERED') return 'الطلب اتسلم.';
  if (row.status === 'CANCELLED') return 'الطلب اتلغى.';
  if (row.status === 'OUT_FOR_DELIVERY') return row.riderName ? fill('الطلب في الطريق للعميل مع {rider}.', { rider: row.riderName }) : 'الطلب في الطريق للعميل.';
  if (row.riderName) return waiting ? fill('المندوب {rider} قبل الطلب. لسه بيجهّز: {shops}.', { rider: row.riderName, shops: waiting }) : fill('المندوب {rider} بيجمع الطلب من المحلات.', { rider: row.riderName });
  return waiting ? fill('لسه مفيش مندوب. مستنيين المحلات: {shops}.', { shops: waiting }) : 'المحلات جاهزة، ولسه مفيش مندوب قبل الطلب.';
}
export const plain = value => value.replace(/[‪-‮⁦-⁩]/g, '').trim();
export const moment = (value, locale = 'ar') => formatDate(locale, value, 'dateTime');
