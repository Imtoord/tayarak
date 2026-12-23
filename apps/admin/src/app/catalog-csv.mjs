/**
 * Catalog CSV for one branch (Phase 3): the shop's file in, and the export out. Excel-friendly: a byte-order mark, every
 * cell quoted and formula-safe (csvCell). Prices are written in pounds and read back into whole piasters from the text,
 * never through floating point. The API checks every row again; this only turns the file into rows.
 */
import { fill, keepArabic } from '../l10n/text.mjs';
import { csv, pounds } from './sales-report.mjs';

export const catalogColumns = [
  ['id', 'رقم المنتج'], ['name', 'اسم المنتج'], ['section', 'القسم'], ['description', 'الوصف'],
  ['price', 'السعر بالجنيه'], ['stockQuantity', 'الكمية'], ['isAvailable', 'متاح'],
];

/** RFC 4180 CSV: quoted cells, doubled quotes, commas and line breaks inside quotes. A leading BOM is ignored. */
export function parseCsv(text) {
  const rows = []; let row = [], cell = '', quoted = false, i = 0;
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  for (; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
      else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && src[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (quoted) throw new Error('فيه علامة تنصيص مفتوحة ومااتقفلتش.');
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(v => v.trim() !== ''));
}

/** Arabic and Persian digits as Latin ones, the way an Arabic Excel or a phone writes them. */
const latin = text => text.replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x6f0));
/** "12", "12.5", "12.50", "١٢٫٥٠" → piasters; anything else → NaN (the API refuses it with the line number). */
export function piastersOf(value) {
  const text = latin(String(value ?? '').trim()).replace(keepArabic('٫'), '.').replace(/,/g, '');
  const m = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(text);
  return m ? Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0')) : NaN;
}

/** A spreadsheet's own escape for formula-looking text (a leading quote) is taken off again. */
const unescape = v => /^'[=+\-@]/.test(v) ? v.slice(1) : v;

/** Rows for the API from the file: the header names the columns, in Arabic or English, in any order. */
export function catalogRows(text) {
  const [head, ...body] = parseCsv(text);
  if (!head) throw new Error('الملف فاضي.');
  const index = new Map();
  head.forEach((h, i) => { const key = catalogColumns.find(([en, ar]) => h.trim() === en || h.trim() === ar)?.[0]; if (key) index.set(key, i); });
  if (!index.has('name') && !index.has('id')) throw new Error('لازم يكون فيه عمود «اسم المنتج» أو «رقم المنتج».');
  if (body.length > 500) throw new Error('أقصى 500 منتج في الملف. قسّمه على أكتر من ملف.');
  return body.map(cells => {
    const get = key => index.has(key) ? unescape((cells[index.get(key)] ?? '').trim()) : undefined, row = {};
    for (const key of ['id', 'name', 'section', 'description', 'stockQuantity', 'isAvailable']) { const v = get(key); if (v !== undefined && !(key === 'id' && v === '')) row[key] = v; }
    // Excel turns a typed true into TRUE; the service reads only the small letters.
    if (row.isAvailable) row.isAvailable = row.isAvailable.toLowerCase();
    if (row.stockQuantity) row.stockQuantity = latin(row.stockQuantity);
    const price = get('price');
    if (price !== undefined && price !== '') row.pricePiasters = piastersOf(price);
    return row;
  });
}

const reasons = {
  NOT_A_ROW: 'السطر مش مقروء.', UNKNOWN_COLUMN: 'العمود «{column}» مش معروف.', NOT_IN_BRANCH: 'رقم المنتج ده مش موجود في الفرع. سيبه فاضي لو المنتج جديد.',
  NAME: 'اكتب اسم المنتج، لحد {max} حرف.', TOO_LONG: '«{column}» أطول من {max} حرف.', NUMBER: '«{column}» مكتوب غلط. اكتب رقم مظبوط.', YES_OR_NO: 'اكتب في «{column}» نعم أو لا.',
  PRICE_MISSING: 'المنتج الجديد لازم له سعر.', SAME_NAME: 'نفس اسم المنتج في سطر {line}.', NAME_TAKEN: 'فيه منتج تاني في الفرع بنفس الاسم.', ALREADY_THERE: 'المنتج موجود في الفرع. اكتب «رقم المنتج» بتاعه علشان تعدّله.',
};
/** Why the service refused a row (catalog-import.ts), in the file's own words: its column names, and its lines with the header as the first. */
export function rowProblems(refused) {
  const name = field => catalogColumns.find(([key]) => key === (field === 'pricePiasters' ? 'price' : field))?.[1] ?? field;
  return (refused.reasons ?? [{}]).map(({ code, field, max, line }) => Object.hasOwn(reasons, code) ? fill(reasons[code], { column: name(field), max, line: line + 1 }) : 'راجع السطر ده.');
}

/** The export answer as a CSV in the same columns the import reads. */
export function catalogCsv(exported) {
  return csv([catalogColumns.map(([, ar]) => ar), ...exported.rows.map(r => [r.id, r.name, r.section ?? '', r.description ?? '', pounds(r.pricePiasters), r.stockQuantity, r.isAvailable ? 'نعم' : 'لا'])]);
}
