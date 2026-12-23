// «المنيو» (design v5): the shop's products in sections, and the one-tap switch that takes a product off or back on.
// Pure helpers: no DOM, no network.
import { keepArabic } from '../l10n/text.mjs';
import { parseOptionGroups } from './product-options.mjs';

/** The sections of a branch's menu in the order they first appear, with how many products each has. */
export function menuSections(rows) {
  const counts = new Map();
  for (const row of rows ?? []) { const name = (row.section ?? '').trim(); counts.set(name, (counts.get(name) ?? 0) + 1); }
  return [...counts].map(([name, count]) => ({ name, count }));
}
/** Whether a product is in the chosen section; null chooses every section. */
export const inSection = (row, section) => section === null || (row.section ?? '').trim() === section;
/** Products whose name holds what was typed, ignoring spaces around it and Latin letter case. */
export const matching = (rows, find) => { const text = String(find ?? '').trim().toLowerCase(); return (rows ?? []).filter(row => !text || row.name.toLowerCase().includes(text)); };
/**
 * PATCH products/:id for the availability switch only: the version read, and a fixed reason for the audit log. It
 * sends nothing else, so it never sends the product back to review.
 */
export function availabilityChange(product, available) {
  if (typeof available !== 'boolean' || !Number.isSafeInteger(product?.version)) throw new Error('invalid availability change');
  return { isAvailable: available, expectedVersion: product.version, reason: available ? keepArabic('رجّع المنتج متاح من المنيو') : keepArabic('قفل المنتج من المنيو') };
}
/** The word beside the switch. */
export function availabilityWord(product) {
  if (!product.isAvailable) return 'متوقف';
  return product.stockQuantity > 0 ? 'متاح' : 'الكمية خلصت';
}
/** How much an offer takes off, in whole percent of the price before it (shown beside the offer; never charged). */
export function offerPercent(was, now) {
  if (!Number.isSafeInteger(was) || !Number.isSafeInteger(now) || was <= 0 || now < 0 || now >= was) return 0;
  return Math.round(((was - now) * 100) / was);
}
/**
 * A product's offer as customers see it (the service's liveOffer): 'RUNNING', 'ENDED', or null when they never see one,
 * also for a product priced by its sizes. The staff list carries the stored fields, so an ended offer is still in them.
 */
export function offerState(row, now = new Date()) {
  if (!row.wasPricePiasters || row.wasPricePiasters <= row.pricePiasters || row.optionGroups?.some(group => group.kind === 'SIZE')) return null;
  return row.offerEndsAt && Date.parse(row.offerEndsAt) <= now.getTime() ? 'ENDED' : 'RUNNING';
}
/**
 * The quick form's idempotency keys after one of its fields changed. A new picture is a new request for the same product;
 * any other change is the next product, also when the last one was saved and only its picture did not arrive.
 */
export const keysAfterChange = (keys, field, newKey) => keys && field === 'picture' ? { ...keys, picture: newKey() } : null;
/**
 * The version to save sizes with. The product form beside them saves the same product, which moves its version on. While
 * the product still has the sizes the editor read, its new version is right; sizes changed by somebody else keep the old
 * version, so the service refuses instead of writing over them.
 */
export const optionsVersion = (read, product) => product.version > read.version && JSON.stringify(parseOptionGroups(product.optionGroups)) === JSON.stringify(read.groups) ? product.version : read.version;
