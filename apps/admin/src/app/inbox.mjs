import { ApiError } from './web-session.mjs';

/** What waits for an admin's decision, in the order the bell lists it (api management/inbox.ts). */
export const inboxLabels = {
  joinRequests: 'مندوبين ومحلات عايزين ينضموا',
  riderPhotos: 'صور مندوبين مستنية موافقتك',
  shopImages: 'صور محلات مستنية موافقتك',
  productsToReview: 'منتجات وصور منتجات مستنية المراجعة',
  needsDispatch: 'طلبات محتاجة توزيع يدوي',
  cancellations: 'إلغاءات مفتوحة',
  liveReturns: 'مرتجعات مستنية موافقتك',
  supportOpen: 'طلبات مساعدة مستنية رد',
  chatReports: 'بلاغات محادثات جديدة',
  reviewAppeals: 'اعتراضات على تقييمات',
  clinicComplaints: 'شكاوى من عيادات',
};
const bad = () => { throw new ApiError(502, 'استجابة غير صالحة من الخدمة.'); };
/** Only known kinds, whole counts and the portal's own pages. */
export function parseInbox(body) {
  if (!body || !Array.isArray(body.items)) bad();
  const items = body.items.map(row => {
    if (!row || !Object.hasOwn(inboxLabels, row.key) || !Number.isInteger(row.count) || row.count < 1 || typeof row.href !== 'string' || !/^\/[a-z/-]*$/.test(row.href)) bad();
    return { key: row.key, count: row.count, href: row.href, latest: typeof row.latest === 'string' ? row.latest : null };
  });
  return { items, total: items.reduce((sum, row) => sum + row.count, 0) };
}
/**
 * The kinds where something new arrived since the last look: more of it, or a newer one. The first look only
 * remembers, so opening the portal does not ring for what was already waiting.
 */
export function arrivedSince(before, after) {
  if (!before) return [];
  return after.items.filter(row => { const old = before.items.find(item => item.key === row.key); return !old || row.count > old.count || (row.latest && old.latest && Date.parse(row.latest) > Date.parse(old.latest)); }).map(row => row.key);
}
/** A count as it is drawn on the bell and beside the menu's links: past 99 there is no room for the number. */
export const shownCount = count => count > 99 ? '99+' : String(count);
/** What waits, added up by the screen that handles it: { '/support': 3, … }. */
export const countsByHref = inbox => inbox.items.reduce((all, row) => ({ ...all, [row.href]: (all[row.href] ?? 0) + row.count }), {});
