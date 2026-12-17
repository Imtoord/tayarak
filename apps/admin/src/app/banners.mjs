import { ApiError } from './web-session.mjs';

const bad = () => { throw new ApiError(502, 'استجابة غير صالحة من الخدمة.'); };
const id = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : bad();
const when = value => value === null || (typeof value === 'string' && !Number.isNaN(Date.parse(value))) ? value : bad();

/** The banners staff see for a region (GET admin/regions/:id/banners). */
export const parseBanners = rows => Array.isArray(rows) ? rows.map(row => {
  id(row.id); when(row.startsAt); when(row.endsAt);
  if (typeof row.title !== 'string' || typeof row.live !== 'boolean' || !Number.isInteger(row.sortOrder) || typeof row.thumbUrl !== 'string') bad();
  if (row.shopName !== null && typeof row.shopName !== 'string') bad();
  for (const words of [row.caption, row.badge]) if (words !== undefined && words !== null && typeof words !== 'string') bad();
  return { ...row, caption: row.caption ?? null, badge: row.badge ?? null };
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
/** The words on the picture: a headline up to 40 characters and a small label up to 24; empty means none. */
function words(value, max, label) {
  const said = String(value ?? '').trim();
  if (said && (said.length < 2 || said.length > max)) throw new ApiError(400, label);
  return said;
}

/** A banner's details from the form, checked as the service checks them. */
function details({ title, caption, badge, branchId, sortOrder, startsAt, endsAt }) {
  const name = String(title ?? '').trim();
  if (name.length < 2 || name.length > 60) throw new ApiError(400, 'اكتب عنوان من 2 لـ 60 حرف.');
  const order = sortOrder === undefined || sortOrder === '' ? 0 : Number(sortOrder);
  if (!Number.isInteger(order) || order < 0 || order > 99) throw new ApiError(400, 'الترتيب رقم من 0 لـ 99.');
  const from = moment(startsAt), to = moment(endsAt);
  if (from && to && from >= to) throw new ApiError(400, 'نهاية البانر لازم تكون بعد بدايته.');
  return { title: name, caption: words(caption, 40, 'الكلام الكبير من 2 لـ 40 حرف.'), badge: words(badge, 24, 'الكلمة الحمرا من 2 لـ 24 حرف.'), sortOrder: order, branchId: branchId ? String(branchId) : '', startsAt: from, endsAt: to };
}

/** The body of an edit (PATCH banners/:id): every field, so a cleared one is cleared. */
export function bannerEdit(values) {
  const d = details(values);
  return { title: d.title, caption: d.caption || null, badge: d.badge || null, branchId: d.branchId || null, sortOrder: d.sortOrder, startsAt: d.startsAt ?? null, endsAt: d.endsAt ?? null };
}

/** For the edit form: an ISO moment as the local value a datetime-local field shows. */
export function localValue(iso) {
  if (!iso) return '';
  const at = new Date(iso), two = n => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}T${two(at.getHours())}:${two(at.getMinutes())}`;
}

export function bannerQuery(values) {
  const d = details(values);
  const parts = { title: d.title, sortOrder: String(d.sortOrder), ...(d.caption ? { caption: d.caption } : {}), ...(d.badge ? { badge: d.badge } : {}), ...(d.branchId ? { branchId: d.branchId } : {}), ...(d.startsAt ? { startsAt: d.startsAt } : {}), ...(d.endsAt ? { endsAt: d.endsAt } : {}) };
  return Object.entries(parts).map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&');
}
