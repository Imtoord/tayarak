import { ApiError, parseEgpPiasters } from './web-session.mjs';
import { fill } from '../l10n/text.mjs';

export const settlementStates = {
  DUE: { label: 'عمولة مستحقة', tone: 'warning' },
  PARTIALLY_PAID: { label: 'اتسدد جزء منها', tone: 'warning' },
  IN_REVIEW: { label: 'خطوة مستنية رد', tone: 'info' },
  DISPUTED: { label: 'المندوب معترض', tone: 'danger' },
  RIDER_CREDIT: { label: 'رصيد للمندوب', tone: 'info' },
  SETTLED: { label: 'متسوي', tone: 'success' },
};
export const vehicleLabels = { MOTORCYCLE: 'موتوسيكل', BICYCLE: 'عجلة', TUKTUK: 'توك توك', CAR: 'عربية' };
export const cycleLabels = { WEEKLY: 'أسبوعي', MONTHLY: 'شهري' };
export const reasonLabels = {
  CASH: 'كاش', INSTAPAY: 'إنستا باي', VODAFONE_CASH: 'فودافون كاش',
  CANCELLED_AFTER_DELIVERY: 'طلب اتلغى بعد التسليم', DELIVERY_PROBLEM: 'مشكلة في التوصيل', WRONG_FEE: 'رسوم محسوبة غلط', COMPENSATION: 'تعويض للمندوب', OTHER: 'سبب تاني',
};
export const adjustmentReasons = ['CANCELLED_AFTER_DELIVERY', 'DELIVERY_PROBLEM', 'WRONG_FEE', 'COMPENSATION', 'OTHER'];
export const eventLabels = {
  CLOSED: 'الكشف اتقفل', RIDER_DECLARED_PAYMENT: 'المندوب قال إنه سدد', PAYMENT_CONFIRMED: 'السداد اتأكد', PAYMENT_REJECTED: 'السداد اترفض',
  ADJUSTMENT_PROPOSED: 'اقتراح تعديل على العمولة', ADJUSTMENT_APPROVED: 'التعديل اتوافق عليه', ADJUSTMENT_REJECTED: 'التعديل اترفض',
  RIDER_DISPUTED: 'المندوب اعترض على الكشف', DISPUTE_ANSWERED: 'الرد على الاعتراض',
};
export const answerForms = {
  PAYMENT_CONFIRMED: { label: 'تأكيد السداد', confirm: 'راجعت وصول المبلغ ده بالكامل. التأكيد مش بيحرك فلوس.' },
  PAYMENT_REJECTED: { label: 'رفض السداد', danger: true, note: true, confirm: 'المبلغ موصلش، والمندوب هيشوف السبب.' },
  ADJUSTMENT_APPROVED: { label: 'الموافقة على التعديل', confirm: 'راجعت السبب والمبلغ. التعديل هيغيّر العمولة المستحقة.' },
  ADJUSTMENT_REJECTED: { label: 'رفض التعديل', danger: true, note: true, confirm: 'العمولة هتفضل زي ما هي.' },
  DISPUTE_ANSWERED: { label: 'الرد على الاعتراض', note: true, confirm: 'راجعت توصيلات الكشف والاعتراض.' },
};

const bad = () => { throw new ApiError(502, 'استجابة غير صالحة من الخدمة.'); };
const id = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : bad();
const whole = value => Number.isSafeInteger(value) ? value : bad();
const count = value => whole(value) >= 0 ? value : bad();
/** Nothing here moves money, so a response that claims otherwise is not shown. */
export const noTransfer = row => { if (!row || row.isSandbox !== true || row.realMoneyMoved !== false || row.payoutCreated !== false || row.providerRequestSent !== false) bad(); return row; };

/** Signed pounds. Region totals can pass the limit of one stored amount. */
export function pounds(piasters) {
  const value = Math.abs(whole(piasters));
  // Isolated so a minus sign stays on the number inside Arabic text.
  return fill('{amount} ج.م', { amount: `⁦${piasters < 0 ? '-' : ''}${Math.floor(value / 100)}.${String(value % 100).padStart(2, '0')}⁩` });
}
export const ordersText = n => n === 1 ? 'طلب واحد' : n === 2 ? 'طلبين' : fill(n % 100 >= 3 && n % 100 <= 10 ? '{count} طلبات' : '{count} طلب', { count: count(n) });
export const shopsText = n => n === 1 ? 'محل واحد' : n === 2 ? 'محلين' : fill(n % 100 >= 3 && n % 100 <= 10 ? '{count} محلات' : '{count} محل', { count: count(n) });
function earnings(row) {
  count(row.deliveries ?? 0); count(row.deliveryFeePiasters); count(row.commissionPiasters); count(row.goodsPiasters);
  if (row.commissionPiasters > row.deliveryFeePiasters || row.riderEarningsPiasters !== row.deliveryFeePiasters - row.commissionPiasters) bad();
  return row;
}
export function parseSettlement(row) {
  noTransfer(row); id(row.id); id(row.riderId); earnings(row); count(row.paidPiasters); count(row.waitingPiasters); whole(row.adjustmentsPiasters);
  if (row.balancePiasters !== row.commissionPiasters + row.adjustmentsPiasters - row.paidPiasters) bad();
  if (!Object.hasOwn(settlementStates, row.state) || !Object.hasOwn(cycleLabels, row.cycle) || !Object.hasOwn(vehicleLabels, row.vehicleType) || !['SCHEDULED', 'EARLY'].includes(row.closeKind) || !Array.isArray(row.actions)) bad();
  if (!Array.isArray(row.events) || row.version !== row.events.length || row.events[0]?.kind !== 'CLOSED') bad();
  row.events.forEach((event, index) => { if (event.version !== index + 1 || !Object.hasOwn(eventLabels, event.kind) || (event.reason !== null && !Object.hasOwn(reasonLabels, event.reason)) || !Array.isArray(event.actions) || (event.answersVersion !== null && !(event.answersVersion < event.version))) bad(); if (event.amountPiasters !== null) whole(event.amountPiasters); });
  return row;
}
export function parseSettlementPage(page) {
  noTransfer(page);
  if (!Array.isArray(page.items) || (page.nextBefore !== null && typeof page.nextBefore !== 'string')) bad();
  return { items: page.items.map(parseSettlement), nextBefore: page.nextBefore };
}
export function parseDetail(detail) {
  noTransfer(detail);
  if (!Array.isArray(detail.lines) || (detail.nextAfter !== null && typeof detail.nextAfter !== 'string')) bad();
  return { settlement: parseSettlement(detail.settlement), lines: detail.lines.map(line => { id(line.deliveryId); id(line.orderId); count(line.vendorCount); return earnings(line); }), nextAfter: detail.nextAfter };
}
export function parseDue(page) {
  noTransfer(page);
  if (!Array.isArray(page.items) || typeof page.canClose !== 'boolean' || typeof page.truncated !== 'boolean') bad();
  page.items.forEach(row => { id(row.riderId); earnings(row); if (typeof row.periodEnded !== 'boolean' || !Object.hasOwn(cycleLabels, row.cycle) || !Object.hasOwn(vehicleLabels, row.vehicleType)) bad(); });
  return page;
}
function branch(row) {
  id(row.branchId); count(row.orders); count(row.goodsPiasters); count(row.returnedPiasters); count(row.openReturns);
  if (row.reconciliationHold ? row.receivedPiasters !== null || row.duePiasters !== null : row.duePiasters !== row.goodsPiasters - count(row.receivedPiasters)) bad();
  return row;
}
export function parseGoods(result) {
  noTransfer(result);
  if (!Array.isArray(result.branches)) bad();
  result.branches.forEach(branch); return result;
}
export function parseReport(report) {
  parseGoods(report); earnings(report.totals); count(report.totals.cancelledOrders); count(report.statements?.commissionDuePiasters); count(report.statements.riderCreditPiasters);
  if (!Array.isArray(report.vehicles)) bad();
  report.vehicles.forEach(row => { earnings(row); if (!Object.hasOwn(vehicleLabels, row.vehicleType)) bad(); });
  for (const key of ['deliveries', 'deliveryFeePiasters', 'commissionPiasters', 'goodsPiasters']) if (report.vehicles.reduce((sum, row) => sum + row[key], 0) !== report.totals[key]) bad();
  return report;
}

/** The exact command a person reviewed. A changed delivery makes the API refuse it. */
export function closeCommand(row, note) {
  return { riderId: row.riderId, closeKind: row.periodEnded ? 'SCHEDULED' : 'EARLY', expectedDeliveries: row.deliveries, expectedCommissionPiasters: row.commissionPiasters, ...(note ? { note } : {}), confirm: true };
}
export function adjustmentCommand(row, { direction, amount, reason, note }) {
  if (direction !== 'LESS' && direction !== 'MORE') throw new ApiError(400, 'اختار اتجاه التعديل.');
  const value = parseEgpPiasters(amount);
  return { expectedVersion: row.version, action: 'ADJUSTMENT_PROPOSED', amountPiasters: direction === 'LESS' ? -value : value, reason, note, confirm: true };
}
export function answerCommand(row, event, action, note) {
  return { expectedVersion: row.version, action, answersVersion: event.version, ...(note ? { note } : {}), confirm: true };
}
/** Today in Cairo and the day `back` days earlier, as calendar dates. */
export function cairoRange(back, now = new Date()) {
  const to = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(now);
  return { from: new Date(Date.parse(to) - back * 86400000).toISOString().slice(0, 10), to };
}
/** The declared payment that waits for this reader's answer (confirm or refuse), if the statement has one. */
export const waitingPayment = row => row.events.find(event => event.open && event.kind === 'RIDER_DECLARED_PAYMENT' && event.actions.includes('PAYMENT_CONFIRMED')) ?? null;
/**
 * The tiles on top of «تسويات المندوبين» (design v5), summed from the rows the page already shows: commission of the
 * running accounts, and from the closed statements that still need a step what Riders said they paid, what is still on
 * them (a Rider's credit is never netted against another Rider's debt) and how many are disputed.
 */
export function settlementFigures(due, open) {
  const sum = (rows, pick) => rows.reduce((total, row) => total + pick(row), 0);
  return {
    runningCommissionPiasters: due ? sum(due, row => row.commissionPiasters) : null,
    waitingPiasters: open ? sum(open, row => row.waitingPiasters) : null,
    owedPiasters: open ? sum(open, row => Math.max(row.balancePiasters, 0)) : null,
    disputes: open ? open.filter(row => row.state === 'DISPUTED').length : null,
  };
}
