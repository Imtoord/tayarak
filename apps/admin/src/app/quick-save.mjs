// Saving new products from the quick forms (quick-product.tsx, quick-many.tsx): one product, then its picture, each with
// its own idempotency key, so pressing «احفظ» again after a lost answer never makes a second product.
import { ApiError } from './web-session.mjs';
import { keepArabic } from '../l10n/text.mjs';

export const newKeys = newKey => ({ product: newKey(), picture: newKey() });
/** The service answered no, so nothing was kept and the next try is a new request. Anything else may have been kept. */
export const refused = error => error instanceof ApiError && [400, 403, 404, 409, 413, 415].includes(error.status);
/** Sends the product once (its id is then in `keys`) and its picture. */
export async function saveQuick(session, branch, keys, body, picture) {
  if (!keys.id) keys.id = (await session.request(`branches/${encodeURIComponent(branch)}/products`, { method: 'POST', body, key: keys.product })).id;
  if (picture) await session.request(`products/${encodeURIComponent(keys.id)}/image`, { method: 'POST', picture, key: keys.picture });
}
/**
 * Saves the rows one after the other; `show(id, change)` tells the screen how each one went. A refusal belongs to its
 * row, so the rest go on; no connection, a session that ended or a busy service would fail every row, so it stops there.
 */
export async function saveMany(rows, send, show, newKey) {
  for (const row of rows) {
    if (row.state === 'SAVED') continue;
    show(row.id, { state: 'SAVING', problem: '' });
    try { await send(row); show(row.id, { state: 'SAVED', problem: '' }); } catch (error) {
      const kept = !!row.keys.id, no = refused(error);
      show(row.id, { state: kept ? 'NO_PICTURE' : 'FAILED', problem: error instanceof ApiError ? error.message : 'المنتج مااتحفظش. جرّب تاني.', ...(no && !kept ? { keys: newKeys(newKey) } : {}) });
      if (!no) return error;
    }
  }
  return null;
}
/** Names to start from while a shop has no sections of its own. A section is the shop's own word, so it stays Arabic. */
export const starterSections = category => ({
  RESTAURANT: [keepArabic('وجبات'), keepArabic('ساندوتشات'), keepArabic('مقبلات'), keepArabic('مشروبات'), keepArabic('حلويات')],
  GROCERY: [keepArabic('بقالة'), keepArabic('ألبان'), keepArabic('مشروبات'), keepArabic('تسالي'), keepArabic('منظفات')],
  BAKERY: [keepArabic('عيش'), keepArabic('مخبوزات'), keepArabic('حلويات'), keepArabic('تورت')],
})[category] ?? [];
