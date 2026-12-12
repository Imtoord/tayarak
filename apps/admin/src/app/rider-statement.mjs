/**
 * The Rider's statement as a file (F11.6): the same numbers the statement screen shows, from the API's `summary`
 * (rows that still count: neither a reversal nor reversed) and the Rider's position over every row. CSV with the same
 * formula protection and byte-order mark as the sales report, and a printable HTML page with every value escaped.
 */
import { csv, pounds } from './sales-report.mjs';

const count = value => { if (!Number.isSafeInteger(value) || value < 0) throw new Error('Invalid statement'); return value; };
const signed = value => { if (!Number.isSafeInteger(value)) throw new Error('Invalid statement'); return value; };
const summaryKeys = ['trips', 'goodsCollectedPiasters', 'feesCollectedPiasters', 'cashCollectedPiasters', 'goodsPaidToShopsPiasters', 'goodsRefundedByShopsPiasters', 'commissionAccruedPiasters', 'commissionPaidPiasters'];
export const kindLabels = { MERCHANT_GOODS_PAYMENT: 'دفع للمحل', MERCHANT_GOODS_REFUND: 'المحل رجّع فلوس', CUSTOMER_GOODS_COLLECTION: 'تحصيل بضاعة من العميل', CUSTOMER_FEE_COLLECTION: 'تحصيل رسوم توصيل', RIDER_COMMISSION_ACCRUAL: 'عمولة مستحقة', RIDER_COMMISSION_PAYMENT: 'دفع عمولة', REVERSAL: 'إلغاء قيد', ANYTHING_GOODS_PURCHASE: 'شراء «اطلب أي حاجة»', ANYTHING_GOODS_COLLECTION: 'تحصيل فاتورة «اطلب أي حاجة»',
  RIDER_FAULT_CHARGE: 'غرامة خطأ المندوب (رسوم توصيل)', RIDER_CHARGE_PAYMENT: 'دفع غرامة', ANYTHING_REFUSAL_REIMBURSEMENT: 'المنصة رجّعت فلوس مشتريات مرفوضة' };
// D4 / D19 lines, newer than the first statements: an older answer without them counts as zero.
const newerKeys = ['refusalsReimbursedPiasters', 'faultChargesPiasters', 'chargesPaidPiasters'];

export function parseRiderStatement(value) {
  if (!value || typeof value !== 'object' || value.currency !== 'EGP' || !value.summary || !Array.isArray(value.rows)) throw new Error('Invalid statement');
  const summary = Object.fromEntries([...summaryKeys.map(k => [k, count(value.summary[k])]), ...newerKeys.map(k => [k, count(value.summary[k] ?? 0)])]);
  const position = value.position ?? {};
  return {
    riderId: String(value.riderId), period: value.period === 'MONTH' ? 'MONTH' : 'WEEK',
    periodStart: new Date(value.periodStart).toISOString(), periodEnd: new Date(value.periodEnd).toISOString(), summary,
    netCashPiasters: signed(position.net_cash_piasters ?? 0), commissionOutstandingPiasters: signed(position.commission_outstanding_piasters ?? 0), chargesOutstandingPiasters: signed(position.charges_outstanding_piasters ?? 0),
    rows: value.rows.map(r => ({ id: String(r.id), kind: String(r.kind), amountPiasters: count(r.amountPiasters), orderId: r.orderId ?? r.anythingOrderId ?? null, evidenceReference: r.evidenceReference ?? '', recordedAt: new Date(r.recordedAt).toISOString(), reversed: !!r.reversedBy, answer: r.acknowledgement?.answer ?? null })),
  };
}

const cairo = at => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(at)).replace(',', '');
/** The lines both files show, in order. */
export function statementLines(s) {
  return [
    ['عدد المشاوير', String(s.summary.trips)],
    ['كاش البضاعة من العملاء', pounds(s.summary.goodsCollectedPiasters)],
    ['رسوم التوصيل من العملاء', pounds(s.summary.feesCollectedPiasters)],
    ['إجمالي الكاش اللي اتحصّل', pounds(s.summary.cashCollectedPiasters)],
    ['دفعته للمحلات', pounds(s.summary.goodsPaidToShopsPiasters)],
    ['المحلات رجّعته', pounds(s.summary.goodsRefundedByShopsPiasters)],
    ['عمولة اتحسبت عليك', pounds(s.summary.commissionAccruedPiasters)],
    ['عمولة دفعتها', pounds(s.summary.commissionPaidPiasters)],
    ['صافي الكاش معاك (كل الفترات)', pounds(s.netCashPiasters)],
    ['عمولة لسه عليك (كل الفترات)', pounds(s.commissionOutstandingPiasters)],
    ['المنصة رجّعتلك مشتريات العميل رفضها', pounds(s.summary.refusalsReimbursedPiasters)],
    ['غرامات خطأ اتحسبت عليك', pounds(s.summary.faultChargesPiasters)],
    ['غرامات دفعتها', pounds(s.summary.chargesPaidPiasters)],
    ['غرامات لسه عليك (كل الفترات)', pounds(s.chargesOutstandingPiasters)],
  ];
}

export function riderStatementCsv(s) {
  return csv([
    ['كشف حساب مندوب', s.period === 'MONTH' ? 'شهر' : 'أسبوع', `من ${cairo(s.periodStart)}`, `لـ ${cairo(s.periodEnd)}`, 'توقيت القاهرة'],
    ['المبالغ بالجنيه. البضاعة والتوصيل والعمولة منفصلين. القيود الملغية مش محسوبة في الملخص.'],
    [],
    ...statementLines(s),
    [],
    ['الوقت', 'النوع', 'المبلغ (ج.م)', 'الطلب', 'المرجع', 'الرد', 'ملغي'],
    ...s.rows.map(r => [cairo(r.recordedAt), kindLabels[r.kind] ?? r.kind, pounds(r.amountPiasters), r.orderId ?? '', r.evidenceReference, r.answer === 'CONFIRMED' ? 'متأكد' : r.answer === 'DISPUTED' ? 'معترض عليه' : '', r.reversed ? 'نعم' : '']),
  ]);
}

const esc = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
/** A self-contained page to print or save as PDF from the browser. No script, no outside resource. */
export function riderStatementHtml(s) {
  const lines = statementLines(s).map(([k, v]) => `<tr><th scope="row">${esc(k)}</th><td dir="ltr">${esc(v)}</td></tr>`).join('');
  const rows = s.rows.map(r => `<tr${r.reversed ? ' class="reversed"' : ''}><td dir="ltr">${esc(cairo(r.recordedAt))}</td><td>${esc(kindLabels[r.kind] ?? r.kind)}</td><td dir="ltr">${esc(pounds(r.amountPiasters))}</td><td dir="ltr">${esc(r.orderId ?? '')}</td><td>${esc(r.evidenceReference)}</td></tr>`).join('');
  return `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>كشف حساب مندوب</title>
<style>body{font-family:system-ui,sans-serif;margin:24px;color:#111}table{border-collapse:collapse;width:100%;margin:12px 0}th,td{border:1px solid #bbb;padding:6px;text-align:start}.reversed{color:#888;text-decoration:line-through}</style></head><body>
<h1>طيارك • كشف حساب مندوب</h1><p>${s.period === 'MONTH' ? 'شهر' : 'أسبوع'}: من <bdi dir="ltr">${esc(cairo(s.periodStart))}</bdi> لـ <bdi dir="ltr">${esc(cairo(s.periodEnd))}</bdi> (توقيت القاهرة). المبالغ بالجنيه.</p>
<table>${lines}</table><h2>الحركات</h2><table><thead><tr><th>الوقت</th><th>النوع</th><th>المبلغ</th><th>الطلب</th><th>المرجع</th></tr></thead><tbody>${rows}</tbody></table>
<p>مش فاتورة ضريبية. البضاعة والتوصيل والعمولة منفصلين.</p></body></html>`;
}

/**
 * 1.0.0 QA B12: the file name carries the Cairo calendar day the statement week starts on. periodStart is a UTC
 * instant (Cairo midnight is 22:00 or 21:00 UTC the day before), so slicing the ISO text named it a day early.
 * @param {{ periodStart: string }} s @param {'csv' | 'html'} extension
 */
export function riderStatementFileName(s, extension) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(s.periodStart)).map(p => [p.type, p.value]));
  return `tayarak-rider-statement-${parts.year}-${parts.month}-${parts.day}.${extension}`;
}
