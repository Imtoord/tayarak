import { fill } from '../l10n/text.mjs';
/**
 * The merchant sales report (V4 phase 5): reading the API answer, and the CSV download.
 *
 * Spreadsheet programs run a cell that starts with = + - @ (or a tab or carriage return) as a formula. A product name
 * such as `=HYPERLINK(...)` typed by anyone who can name a product must stay text, so such a cell is prefixed with a
 * single quote (OWASP "CSV injection"). Every cell is quoted, and the file starts with a byte-order mark so Excel reads
 * the Arabic as UTF-8. Amounts are written in pounds with two decimals, from whole piasters, never from floats.
 */

const risky = /^[=+\-@\t\r]/;

/** One CSV cell, safe to open in a spreadsheet. */
export function csvCell(value) {
  let text = value === null || value === undefined ? '' : String(value);
  if (risky.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

/** Whole piasters as pounds with two decimals, exactly. */
export function pounds(piasters) {
  if (!Number.isSafeInteger(piasters)) throw new RangeError('piasters must be a whole number');
  const sign = piasters < 0 ? '-' : '', abs = Math.abs(piasters);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

export function csv(rows) {
  return '﻿' + rows.map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

const count = value => { if (!Number.isSafeInteger(value) || value < 0) throw new Error('Invalid report'); return value; };

const piasters = value => { if (!Number.isSafeInteger(value) || value < 0) throw new Error('Invalid report'); return value; };
const states = ['requested', 'approved', 'received', 'refused'];

/** Checks the API answer (the shop's or a region's); anything unexpected is refused instead of shown. */
export function parseSalesReport(value) {
  if (!value || typeof value !== 'object' || value.currency !== 'EGP' || !['LIVE', 'SANDBOX'].includes(value.mode)) throw new Error('Invalid report');
  const row = r => ({ orders: count(r.orders), units: count(r.units), goodsPiasters: count(r.goodsPiasters) });
  const returns = value.returns ?? {}, refunds = value.refunds ?? { rows: 0, refundedPiasters: 0 };
  return {
    from: String(value.from), to: String(value.to), mode: value.mode,
    regionId: typeof value.regionId === 'string' ? value.regionId : null,
    totals: row(value.totals),
    branches: value.branches.map(b => ({ branchId: String(b.branchId), branch: String(b.branch), ...row(b) })),
    days: value.days.map(d => ({ day: String(d.day), ...row(d) })),
    categories: (value.categories ?? []).map(c => ({ category: String(c.category ?? ''), ...row(c) })),
    products: value.products.map(p => ({ productId: p.productId === null ? null : String(p.productId), name: String(p.name), branchId: String(p.branchId), ...row(p) })),
    productsTruncated: value.productsTruncated === true,
    returns: Object.fromEntries(states.map(k => [k, { cases: count(returns[k]?.cases ?? 0), goodsPiasters: piasters(returns[k]?.goodsPiasters ?? 0) }])),
    refunds: { rows: count(refunds.rows), refundedPiasters: piasters(refunds.refundedPiasters) },
    // Only in the staff report, for the whole region: the Rider's fees and the platform's commission, never goods.
    delivery: value.delivery ? { orders: count(value.delivery.orders), deliveryFeesPiasters: piasters(value.delivery.deliveryFeesPiasters), commissionPiasters: piasters(value.delivery.commissionPiasters) } : null,
  };
}

export const noSection = 'من غير قسم';
const returnLabels = { requested: 'مرتجعات مستنية قرار', approved: 'مرتجعات اتوافق عليها', received: 'مرتجعات رجعت للمحل', refused: 'مرتجعات اترفضت' };

/** The download: one file with the period, the totals, then by category, branch, product and day; returns apart. */
export function salesCsv(report, translate = fill) {
  const tr = text => translate(text);
  const branchName = new Map(report.branches.map(b => [b.branchId, b.branch]));
  return csv([
    [tr('تقرير المبيعات'), report.mode === 'SANDBOX' ? tr('طلبات تجريبية') : tr('طلبات حقيقية'), translate('الفترة من {from} لـ {to}', { from: report.from, to: report.to })],
    [tr('البضاعة بس، بسعر وقت الطلب، للطلبات اللي اتسلمت، حسب يوم الطلب بتوقيت القاهرة. من غير التوصيل والعمولة والخصومات والمرتجعات.')],
    [],
    [tr('القسم'), tr('عدد الطلبات'), tr('الكمية'), tr('القيمة (ج.م)')],
    ...report.categories.map(c => [c.category || tr(noSection), c.orders, c.units, pounds(c.goodsPiasters)]),
    [],
    [tr('الفرع'), tr('عدد الطلبات'), tr('الكمية'), tr('القيمة (ج.م)')],
    ...report.branches.map(b => [b.branch, b.orders, b.units, pounds(b.goodsPiasters)]),
    [],
    [tr('المنتج'), tr('الفرع'), tr('عدد الطلبات'), tr('الكمية'), tr('القيمة (ج.م)')],
    ...report.products.map(p => [p.name, branchName.get(p.branchId) ?? '', p.orders, p.units, pounds(p.goodsPiasters)]),
    ...(report.productsTruncated ? [[tr('ظاهر أعلى 500 منتج بس')]] : []),
    [],
    [tr('اليوم'), tr('عدد الطلبات'), tr('الكمية'), tr('القيمة (ج.م)')],
    ...report.days.map(d => [d.day, d.orders, d.units, pounds(d.goodsPiasters)]),
    [],
    [tr('الإجمالي'), report.totals.orders, report.totals.units, pounds(report.totals.goodsPiasters)],
    [],
    [tr('المرتجعات والفلوس اللي رجعت (منفصلة، مش مخصومة من المبيعات)'), tr('العدد'), tr('القيمة (ج.م)')],
    ...states.map(k => [tr(returnLabels[k]), report.returns[k].cases, pounds(report.returns[k].goodsPiasters)]),
    [tr('فلوس رجّعها المحل للمندوب'), report.refunds.rows, pounds(report.refunds.refundedPiasters)],
    ...(report.delivery ? [[],
      [tr('رسوم التوصيل والعمولة (للمنطقة كلها، مش فلوس المحلات)'), tr('عدد الطلبات'), tr('القيمة (ج.م)')],
      [tr('رسوم التوصيل (للمندوب)'), report.delivery.orders, pounds(report.delivery.deliveryFeesPiasters)],
      [tr('عمولة طيارك من الرسوم'), report.delivery.orders, pounds(report.delivery.commissionPiasters)]] : []),
  ]);
}

/** A Cairo calendar day moved by `days`. */
function cairoDay(now, days = 0) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(now);
  return new Date(Date.parse(today) + days * 86400000).toISOString().slice(0, 10);
}

/** The period buttons: today, the last 7 days, this calendar month, last month (Cairo). Custom uses the date fields. */
export function presetRange(kind, now = new Date()) {
  const today = cairoDay(now), [y, m] = today.split('-').map(Number);
  const first = (year, month) => `${year}-${String(month).padStart(2, '0')}-01`;
  if (kind === 'day') return { from: today, to: today };
  if (kind === 'week') return { from: cairoDay(now, -6), to: today };
  if (kind === 'month') return { from: first(y, m), to: today };
  if (kind === 'lastMonth') {
    const start = m === 1 ? first(y - 1, 12) : first(y, m - 1);
    return { from: start, to: new Date(Date.parse(first(y, m)) - 86400000).toISOString().slice(0, 10) };
  }
  throw new RangeError('Unknown period');
}
