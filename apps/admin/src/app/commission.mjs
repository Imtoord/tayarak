import { fill } from '../l10n/text.mjs';
import { scaled, vehicleKinds, vendorCategories } from './management.mjs';
import { ApiError } from './web-session.mjs';

/**
 * «العمولة» (docs/production/SHOP_COMMISSION.md): the percentages of deliveries, rides and shops, and what each shop owes.
 * The service decides every amount; these only read, check and name its answers.
 */
export const commissionKinds = { ACCRUAL: 'عمولة طلب', RETURN_CREDIT: 'خصم مرتجع', RETURN_CREDIT_UNDONE: 'رجوع خصم مرتجع', PAYMENT: 'المحل دفع', WAIVER: 'إعفاء', REVERSAL: 'إلغاء قيد' };
export const waitingKinds = { PAYMENT: 'دفعة من المحل', WAIVER: 'إعفاء من مبلغ', REVERSAL: 'إلغاء قيد متأكد' };

const bad = () => { throw new ApiError(502, 'استجابة غير صالحة من الخدمة.'); };
const id = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : bad();
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : bad();
const whole = value => Number.isSafeInteger(value) ? value : bad();
const percent = value => count(value) <= 10_000 ? value : bad();
const words = value => typeof value === 'string' ? value : bad();
const yes = value => typeof value === 'boolean' ? value : bad();
const known = (value, labels) => typeof value === 'string' && Object.hasOwn(labels, value) ? value : bad();
const time = value => value === null || (typeof value === 'string' && Number.isFinite(Date.parse(value))) ? value : bad();
const list = (rows, check) => Array.isArray(rows) ? (rows.forEach(row => { if (!row || typeof row !== 'object') bad(); check(row); }), rows) : bad();
const rate = row => { percent(row.commissionBps); count(row.version); time(row.since); };

export function parseCommission(page) {
  if (!page || typeof page !== 'object' || !page.month || !page.outstanding) bad();
  yes(page.canSet); yes(page.canPay);
  for (const rows of [page.delivery, page.rides]) list(rows, row => { known(row.vehicleType, vehicleKinds); rate(row); });
  list(page.shops, row => { id(row.branchId); words(row.name); words(row.label); known(row.category, vendorCategories); yes(row.isActive); rate(row); whole(row.monthPiasters); whole(row.outstandingPiasters); time(row.lastPaidAt); });
  for (const key of ['shopDeliveryPiasters', 'parcelsPiasters', 'anythingPiasters', 'ridesPiasters', 'shopsPiasters']) whole(page.month[key]);
  whole(page.outstanding.ridersPiasters); count(page.outstanding.shopsPiasters);
  list(page.waiting, row => { id(row.id); known(row.kind, waitingKinds); count(row.amountPiasters); id(row.branchId); words(row.shop); words(row.label); words(row.recordedBy); yes(row.mine); time(row.recordedAt); });
  return page;
}
export function parseShopAccount(account) {
  if (!account || typeof account !== 'object' || !account.position) bad();
  id(account.branchId); words(account.name); words(account.label); yes(account.canPay); rate(account); known(account.period, { WEEK: 1, MONTH: 1 }); time(account.periodStart); time(account.periodEnd);
  whole(account.openingPiasters); whole(account.closingPiasters); count(account.goodsPiasters); whole(account.position.outstandingPiasters);
  list(account.rows, row => { id(row.id); known(row.kind, commissionKinds); count(row.amountPiasters); whole(row.signedPiasters); time(row.recordedAt); yes(row.reversed); yes(row.reversalOpen); if (row.orderId !== null) id(row.orderId); });
  list(account.rates, rate);
  // The page never shows an account whose rows do not lead from its first balance to its last.
  if (account.openingPiasters + account.rows.reduce((sum, row) => sum + row.signedPiasters, 0) !== account.closingPiasters) bad();
  return account;
}
export const parseOwnCommission = rows => list(rows, row => { id(row.branchId); words(row.name); words(row.label); rate(row); whole(row.outstandingPiasters); });

/** 1250 → «12.5%». */
export const percentText = bps => `${bps / 100}%`;
/** Everything the platform earned this month, and its deliveries alone: shop orders, parcels and «اطلب أي حاجة» share the vehicle's percentage. */
export const monthTotals = month => { const delivery = month.shopDeliveryPiasters + month.parcelsPiasters + month.anythingPiasters; return { delivery, total: delivery + month.ridesPiasters + month.shopsPiasters }; };
/** A shop that paid and then gave a customer money back has something with the platform; its next commissions use it up. */
export const balanceWords = piasters => piasters > 0 ? 'عليه' : piasters < 0 ? 'ليه عند طيارك' : 'مفيش حاجة عليه';

/** The same words for the shop reading its own account. */
export const ownBalanceWords = piasters => piasters > 0 ? 'عليك لطيارك' : piasters < 0 ? 'ليك عند طيارك' : 'مفيش حاجة عليك';
/** What a refusal leaves on the shop. */
export const refusedWords = { PAYMENT: 'الدفعة اترفضت، والمبلغ رجع على المحل.', WAIVER: 'الإعفاء اترفض، والمبلغ لسه على المحل.', REVERSAL: 'الإلغاء اترفض، والقيد لسه محسوب.' };

/** Where a row stands. A commission of an order and its returns count as they are, so they say nothing. */
export function rowState(row) {
  if (!Object.hasOwn(waitingKinds, row.kind)) return null;
  if (row.reversed) return { label: 'اتلغى', tone: 'warning' };
  if (row.answer === 'DISPUTED') return { label: 'مترفض', tone: 'danger' };
  if (row.reversalOpen) return { label: 'مطلوب إلغاؤه', tone: 'warning' };
  if (row.answer === 'CONFIRMED') return { label: 'اتأكد', tone: 'success' };
  return { label: row.kind === 'PAYMENT' ? 'محسوب • مستني تأكيد' : 'مستني تأكيد', tone: 'warning' };
}
/** A payment or a waiver that counts and nobody asked to cancel yet. */
export const mayReverse = row => (row.kind === 'PAYMENT' || row.kind === 'WAIVER') && row.answer === 'CONFIRMED' && !row.reversed && !row.reversalOpen;

export const percentFrom = (form, expectedVersion, reason) => ({ commissionBps: scaled(form.commission, 100, 'نسبة العمولة', { max: 10_000 }), expectedVersion, reason });
const amountOwed = (value, outstandingPiasters) => {
  const amount = scaled(value, 100, 'المبلغ بالجنيه', { min: 1, max: 100_000_000 });
  if (amount > outstandingPiasters) throw new ApiError(400, 'المبلغ أكتر من اللي على المحل.');
  return amount;
};
export function paymentFrom(form, outstandingPiasters) {
  const evidenceReference = String(form.reference ?? '').trim(), note = String(form.note ?? '').trim();
  if (!evidenceReference) throw new ApiError(400, 'اكتب رقم الإيصال أو التحويل.');
  return { amountPiasters: amountOwed(form.amount, outstandingPiasters), evidenceReference, ...(note ? { note } : {}) };
}
export const waiverFrom = (form, outstandingPiasters, reason) => ({ amountPiasters: amountOwed(form.amount, outstandingPiasters), reason });

/** The shops the search box asks for, by shop, branch or kind. */
export function foundShops(shops, find) {
  const word = String(find ?? '').trim().toLowerCase();
  return word ? shops.filter(shop => `${shop.name} ${shop.label} ${vendorCategories[shop.category] ?? ''}`.toLowerCase().includes(word)) : shops;
}
/** The day inside the week before or after the shown one, or the month beside it. */
export function besidePeriod(account, step) {
  const at = new Date(account.periodStart), cairo = date => date.toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
  if (account.period === 'WEEK') return `?weekOf=${cairo(new Date(at.getTime() + (step * 7 + .5) * 86_400_000))}`;
  const [year, month] = cairo(new Date(at.getTime() + 43_200_000)).split('-').map(Number), next = new Date(Date.UTC(year, month - 1 + step, 15));
  return `?monthOf=${next.toISOString().slice(0, 7)}`;
}
/** The current percentage first, so its reason and who set it are on top. */
export const rateLine = row => fill('{percent} • نسخة {version}', { percent: percentText(row.commissionBps), version: row.version });
