import { ApiError } from './web-session.mjs';
import { fill } from '../l10n/text.mjs';

/** Who handed goods money to whom. Delivery fees and commission are never here. */
export const flows = { RIDER_TO_MERCHANT: ['المندوب دفع للمحل', 'المحل'], CUSTOMER_TO_MERCHANT: ['العميل دفع للمحل', 'المحل'], CUSTOMER_TO_RIDER: ['العميل رد للمندوب', 'المندوب'], CUSTOMER_TO_PLATFORM: ['العميل دفع لطيارك', 'طيارك'] };
const bad = () => { throw new ApiError(502, 'استجابة غير صالحة من الخدمة.'); };
export function parsePayments(page) {
  if (!page || !Array.isArray(page.items) || typeof page.simulatedProvider !== 'boolean' || page.isSandbox !== true) bad();
  for (const row of page.items) if (![row.id, row.orderId].every(value => /^[A-Za-z0-9_-]{1,64}$/.test(value)) || !Object.hasOwn(flows, row.flow) || !Number.isSafeInteger(row.amountPiasters) || row.amountPiasters < 1 || !Number.isSafeInteger(row.version) || !Number.isFinite(Date.parse(row.createdAt)) || [row.canConfirm, row.canAcknowledge, row.acknowledgedByPayee].some(value => typeof value !== 'boolean') || [row.shop, row.paidBy].some(value => typeof value !== 'string')) bad();
  return { items: page.items, nextBefore: page.nextBefore ?? null, simulatedProvider: page.simulatedProvider };
}
/** The next step, and who has to do it. */
export function paymentStep(row) {
  if (!row.acknowledgedByPayee) return row.canAcknowledge ? { label: 'مستني تأكيدك إن طيارك استلمت', tone: 'danger' } : { label: fill('مستني {payee} يأكد الاستلام', { payee: flows[row.flow][1] }), tone: 'neutral' };
  return row.canConfirm ? { label: 'جاهز للتأكيد', tone: 'warning' } : { label: 'محتاج مراجع تاني', tone: 'neutral' };
}
export const orderCode = id => id.slice(-6).toUpperCase();
