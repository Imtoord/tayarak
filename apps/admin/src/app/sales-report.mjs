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

/** Checks the API answer; anything unexpected is refused instead of shown. */
export function parseSalesReport(value) {
  if (!value || typeof value !== 'object' || value.currency !== 'EGP' || !['LIVE', 'SANDBOX'].includes(value.mode)) throw new Error('Invalid report');
  const row = r => ({ orders: count(r.orders), units: count(r.units), goodsPiasters: count(r.goodsPiasters) });
  return {
    from: String(value.from), to: String(value.to), mode: value.mode,
    totals: row(value.totals),
    branches: value.branches.map(b => ({ branchId: String(b.branchId), branch: String(b.branch), ...row(b) })),
    days: value.days.map(d => ({ day: String(d.day), ...row(d) })),
    products: value.products.map(p => ({ productId: p.productId === null ? null : String(p.productId), name: String(p.name), branchId: String(p.branchId), ...row(p) })),
    productsTruncated: value.productsTruncated === true,
  };
}

/** The download: one file with the period, the products and the days. */
export function salesCsv(report) {
  const branchName = new Map(report.branches.map(b => [b.branchId, b.branch]));
  return csv([
    ['تقرير المبيعات', report.mode === 'SANDBOX' ? 'طلبات تجريبية' : 'طلبات حقيقية', `من ${report.from}`, `لـ ${report.to}`],
    ['البضاعة بس، بسعر وقت الطلب، للطلبات اللي اتسلمت. من غير التوصيل والعمولة والخصومات والمرتجعات.'],
    [],
    ['المنتج', 'الفرع', 'عدد الطلبات', 'الكمية', 'القيمة (ج.م)'],
    ...report.products.map(p => [p.name, branchName.get(p.branchId) ?? '', p.orders, p.units, pounds(p.goodsPiasters)]),
    [],
    ['اليوم', 'عدد الطلبات', 'الكمية', 'القيمة (ج.م)'],
    ...report.days.map(d => [d.day, d.orders, d.units, pounds(d.goodsPiasters)]),
    [],
    ['الإجمالي', report.totals.orders, report.totals.units, pounds(report.totals.goodsPiasters)],
  ]);
}
