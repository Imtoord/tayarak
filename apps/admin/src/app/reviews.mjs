import { formatDate, formatNumber } from '../l10n/l10n.mjs';
import { fill } from '../l10n/text.mjs';
import { ApiError } from './web-session.mjs';

export const reportReasons = { ABUSIVE: 'ألفاظ مسيئة', SPAM: 'إعلان أو سبام', FAKE: 'مش من عميل حقيقي', PRIVACY: 'فيه بيانات شخصية', OTHER: 'سبب تاني' };
export const reviewKinds = { SHOP: 'محل', RIDER: 'مندوب' };
/** Where a rating came from: a shop order, ride or parcel, or an "order anything" request (Rider only). */
export const reviewSources = { ORDER: 'طلب', ANYTHING: 'اطلب أي حاجة' };
export const reviewStates = { PUBLISHED: { label: 'ظاهر', tone: 'success' }, HIDDEN: { label: 'مخفي', tone: 'warning' } };
export const appealStates = { OPEN: 'الاعتراض مستني قرار', DECIDED: 'اتقرر في الاعتراض' };
const bad = () => { throw new ApiError(502, 'استجابة غير صالحة من الخدمة.'); };
const id = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : bad();
const stars = value => Number.isSafeInteger(value) && value >= 1 && value <= 5 ? value : bad();
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : bad();
const month = value => typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) ? value : bad();
const words = value => value === null || typeof value === 'string' ? value : bad();
const average = value => value === null || (typeof value === 'number' && value >= 1 && value <= 5) ? value : bad();
const appeal = value => {
  if (value === null || value === undefined) return null;
  if (!Object.hasOwn(appealStates, value.status)) bad();
  if (value.outcome !== null && value.outcome !== undefined && !['HIDE', 'KEEP'].includes(value.outcome)) bad();
  return value;
};

/** What a shop sees of its own ratings. No writer is ever part of this. */
export function parseShopReviews(row) {
  if (!row || !Array.isArray(row.items)) bad();
  average(row.average); count(row.count);
  for (const item of row.items) { id(item.id); stars(item.rating); words(item.comment); month(item.month); if (typeof item.synthetic !== 'boolean') bad(); item.appeal = appeal(item.appeal); }
  return row;
}
/** The moderation queue of one region. */
export function parseQueue(page) {
  if (!page || !Array.isArray(page.items)) bad();
  for (const item of page.items) {
    id(item.id); stars(item.rating); words(item.comment); count(item.version);
    item.source ??= 'ORDER';
    if (!Object.hasOwn(reviewSources, item.source) || (item.source === 'ANYTHING' && item.kind !== 'RIDER')) bad();
    if (!Object.hasOwn(reviewKinds, item.kind) || !Object.hasOwn(reviewStates, item.status) || typeof item.synthetic !== 'boolean' || !Array.isArray(item.reports) || !Number.isFinite(Date.parse(item.createdAt))) bad();
    for (const report of item.reports) { if (!Object.hasOwn(reportReasons, report.reasonCode)) bad(); words(report.note ?? null); }
    item.appeal = appeal(item.appeal);
  }
  return page.items;
}
/** The queue's two lists: what waits for a decision, and what already got one. */
export const queueStates = [{ value: 'WAITING', label: 'محتاجة قرارك' }, { value: 'HANDLED', label: 'اتاخد فيها قرار' }];
/** Where the next page of the queue starts, or null on the last one. */
export const queueNext = page => page.nextAfter === null || page.nextAfter === undefined ? null : id(page.nextAfter);
/** Stars as text for people and for screen readers: "4 من 5". */
export const starsLabel = value => fill('{value} من 5', { value });
export const starsText = value => '★'.repeat(value) + '☆'.repeat(5 - value);
export function ratingText(row, locale = 'ar') {
  if (!row.count) return 'لسه مفيش تقييمات';
  return fill('{average} من 5 • {count} تقييم', { average: formatNumber(locale, row.average, { maximumFractionDigits: 1 }), count: formatNumber(locale, row.count) });
}
/** "2026-11" as a month people read. */
export const monthText = (value, locale = 'ar') => formatDate(locale, `${month(value)}-01T00:00:00Z`, { timeZone: 'UTC', year: 'numeric', month: 'long' });
/** The reason is required for every moderation step, and is never only spaces. */
export function reasonOf(value) {
  const reason = String(value ?? '').replace(/[‪-‮⁦-⁩]/g, '').trim();
  if (!reason) throw new ApiError(400, 'اكتب السبب الأول.');
  if (reason.length > 300) throw new ApiError(400, 'السبب طويل. اختصره في 300 حرف.');
  return reason;
}
/** The appeal note of a shop: required, short. */
export const noteOf = value => { try { return reasonOf(value); } catch { throw new ApiError(400, 'اكتب سبب الاعتراض في 300 حرف أو أقل.'); } };
/** What the team may do with a review now. */
export function moderationChoices(item) {
  return { hide: item.status === 'PUBLISHED', restore: item.status === 'HIDDEN', decide: item.appeal?.status === 'OPEN' };
}
