import { ApiError } from './web-session.mjs';

const bad = () => { throw new ApiError(502, 'استجابة غير صالحة من الخدمة.'); };
const id = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : bad();
const when = value => value === null || (typeof value === 'string' && !Number.isNaN(Date.parse(value))) ? value : bad();

/** The banners staff see for a region (GET admin/regions/:id/banners). */
export const parseBanners = rows => Array.isArray(rows) ? rows.map(row => {
  id(row.id); when(row.startsAt); when(row.endsAt);
  if (typeof row.title !== 'string' || typeof row.live !== 'boolean' || !Number.isInteger(row.sortOrder) || typeof row.thumbUrl !== 'string') bad();
  if (row.shopName !== null && typeof row.shopName !== 'string') bad();
  return row;
}) : bad();

/** A local date and time from the form (datetime-local) as an ISO moment, or nothing when the field is empty. */
export function moment(value) {
  if (value === undefined || value === null || String(value).trim() === '') return undefined;
  const at = new Date(String(value));
  if (Number.isNaN(at.getTime())) throw new ApiError(400, 'التاريخ مش مفهوم.');
  return at.toISOString();
}

/**
 * The query string of a new banner. The picture goes in the body, so its details travel here, each encoded on its
 * own: the portal's request paths allow only letters, digits and %-escapes.
 */
export function bannerQuery({ title, branchId, sortOrder, startsAt, endsAt }) {
  const name = String(title ?? '').trim();
  if (name.length < 2 || name.length > 60) throw new ApiError(400, 'اكتب عنوان من 2 لـ 60 حرف.');
  const order = sortOrder === undefined || sortOrder === '' ? 0 : Number(sortOrder);
  if (!Number.isInteger(order) || order < 0 || order > 99) throw new ApiError(400, 'الترتيب رقم من 0 لـ 99.');
  const from = moment(startsAt), to = moment(endsAt);
  if (from && to && from >= to) throw new ApiError(400, 'نهاية البانر لازم تكون بعد بدايته.');
  const parts = { title: name, sortOrder: String(order), ...(branchId ? { branchId: String(branchId) } : {}), ...(from ? { startsAt: from } : {}), ...(to ? { endsAt: to } : {}) };
  return Object.entries(parts).map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&');
}
