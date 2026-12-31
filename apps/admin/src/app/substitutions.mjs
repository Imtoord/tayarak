import { fill } from '../l10n/text.mjs';
import { ApiError, egp } from './web-session.mjs';
import { optionsText } from './product-options.mjs';

/** Missing items and substitutions in the shop portal (F10.9). Pure helpers, tested in test/substitutions.test.mjs. */
export const proposalStatusLabels = { PENDING: 'مستني رد العميل', APPLIED: 'اتطبق', REJECTED: 'العميل رفض البديل', EXPIRED: 'الوقت خلص من غير رد', CANCELLED: 'اتقفل مع الطلب' };
export const proposalStatusTones = { PENDING: 'warning', APPLIED: 'success', REJECTED: 'neutral', EXPIRED: 'neutral', CANCELLED: 'neutral' };
export const preferenceLabels = { ACCEPT_ALTERNATIVES: 'العميل موافق على بديل مش أغلى', CONTACT_ME: 'العميل عايز يتسأل الأول', REMOVE_MISSING: 'العميل عايز الناقص يتشال' };

const whole = (value, min = 0) => Number.isSafeInteger(value) && value >= min && value <= 2147483647;
const bad = () => { throw new ApiError(502, 'بيانات الطلب غير صالحة من الخدمة'); };

/**
 * Every line as the shop, the Rider and the customer see it: what is still on it, what was removed, and which line a
 * replacement stands for. The line total is what the line still holds, so the lines always add up to the shop total.
 */
export function orderLines(items) {
  if (!Array.isArray(items)) bad();
  const names = new Map(items.map(item => [item.id, item.productNameSnapshot]));
  return items.map(item => {
    if (typeof item?.id !== 'string' || typeof item.productNameSnapshot !== 'string' || !whole(item.qty, 1) || !whole(item.unitPricePiasters)) bad();
    const removedQty = item.removedQty ?? 0;
    if (!whole(removedQty) || removedQty > item.qty) bad();
    const remaining = item.qty - removedQty;
    // The chosen size and add-ons (docs/production/VARIANTS.md): the kept units keep them; a replacement has none.
    return { id: item.id, productId: typeof item.productId === 'string' ? item.productId : null, name: item.productNameSnapshot, options: optionsText(item.optionsSnapshot), qty: item.qty, removedQty, remaining, unitPricePiasters: item.unitPricePiasters, lineTotalPiasters: remaining * item.unitPricePiasters,
      // A pharmacy's invoice is one line; its medicines are read from the invoice (docs/production/PHARMACY_INVOICES.md).
      invoice: typeof item.pharmacyInvoice?.id === 'string' && typeof item.pharmacyInvoice.number === 'string' ? { id: item.pharmacyInvoice.id, number: item.pharmacyInvoice.number } : null,
      gone: remaining === 0, replaces: item.replacesItemId ? names.get(item.replacesItemId) ?? '' : null };
  });
}
export const linesTotal = lines => lines.reduce((sum, line) => sum + line.lineTotalPiasters, 0);

/** One sentence for a proposal, in the portal's Arabic. */
export function proposalSummary(p) {
  const removed = p.oldQty - p.keptQty;
  const change = p.kind === 'REMOVE'
    ? (p.keptQty ? fill('«{old}»: {removed} مش موجود، هيفضل {kept}', { old: p.oldNameSnapshot, removed, kept: p.keptQty }) : fill('«{old}»: {removed} مش موجود', { old: p.oldNameSnapshot, removed }))
    : fill('«{old}» × {removed} ← «{new}» × {qty}', { old: p.oldNameSnapshot, removed, new: p.newNameSnapshot, qty: p.replacementQty });
  if (p.differencePiasters === 0) return fill('{change} • من غير فرق في السعر', { change });
  return p.differencePiasters > 0 ? fill('{change} • يزود {amount}', { change, amount: egp(p.differencePiasters) }) : fill('{change} • يقلل {amount}', { change, amount: egp(-p.differencePiasters) });
}

/** Whether the customer's choice lets this change happen at once. An increase always waits. */
export function appliesAtOnce(preference, kind, differencePiasters) {
  return kind === 'REMOVE' ? preference !== 'CONTACT_ME' : preference === 'ACCEPT_ALTERNATIVES' && differencePiasters <= 0;
}

/** The request body for a proposal, checked before it is sent. */
export function proposalBody({ line, kind, keptQty, product, replacementQty, version, reason }) {
  if (!line || line.remaining < 1) throw new ApiError(400, 'مفيش حاجة فاضلة في السطر ده.');
  if (!whole(version)) throw new ApiError(400, 'حدّث الصفحة وجرّب تاني.');
  const kept = Number(keptQty);
  if (!Number.isSafeInteger(kept) || kept < 0 || kept >= line.remaining) throw new ApiError(400, fill('العدد اللي هيفضل لازم يكون من 0 لحد {max}.', { max: line.remaining - 1 }));
  const body = { orderItemId: line.id, kind, keptQty: kept, expectedVersion: version };
  if (reason && String(reason).trim()) body.reason = String(reason).trim().slice(0, 500);
  if (kind === 'REMOVE') return body;
  if (kind !== 'REPLACE') throw new ApiError(400, 'اختار: مش موجود ولا بديل.');
  if (!product?.id) throw new ApiError(400, 'اختار المنتج البديل.');
  const qty = Number(replacementQty);
  if (!Number.isSafeInteger(qty) || qty < 1 || qty > 999) throw new ApiError(400, 'عدد البديل لازم يكون من 1 لحد 999.');
  if (whole(product.stockQuantity) && qty > product.stockQuantity) throw new ApiError(400, fill('المتاح من البديل {count} بس.', { count: product.stockQuantity }));
  return { ...body, replacementProductId: product.id, replacementQty: qty };
}

/** The line total a proposal would leave, to show the shop before it sends. */
export function proposedDifference(line, keptQty, product, replacementQty) {
  const kept = Number(keptQty) || 0, qty = product ? Number(replacementQty) || 0 : 0;
  return kept * line.unitPricePiasters + qty * (product?.pricePiasters ?? 0) - line.lineTotalPiasters;
}
