import { msg } from '../l10n/text.mjs';
import { poundsToPiasters } from './money-gaps.mjs';
import { ApiError } from './web-session.mjs';

// A pharmacy's numbered invoice in the portal (docs/production/PHARMACY_INVOICES.md). Pure helpers, tested without a browser.

const bad = () => { throw new ApiError(502, 'استجابة غير صالحة من الخدمة.'); };
const text = value => typeof value === 'string' ? value : bad(), maybe = value => typeof value === 'string' ? value : null;
const whole = (value, min = 0) => Number.isSafeInteger(value) && value >= min ? value : bad();

export const invoiceStates = {
  WAITING: { label: msg('مستنية العميل'), tone: 'warning' }, PREPARING: { label: msg('اتطلبت'), tone: 'info' }, ON_THE_WAY: { label: msg('مع المندوب'), tone: 'info' },
  DELIVERED: { label: msg('اتسلمت'), tone: 'success' }, CANCELLED: { label: msg('ملغية'), tone: 'neutral' },
};

export function parseInvoice(row) {
  if (!row || typeof row !== 'object' || !(row.state in invoiceStates) || !Array.isArray(row.lines)) bad();
  const lines = row.lines.map(l => ({ name: text(l?.name), qty: whole(l.qty, 1), unitPricePiasters: whole(l.unitPricePiasters), totalPiasters: whole(l.totalPiasters), substitute: l.substitute === true, unavailable: l.unavailable === true }));
  const totalPiasters = whole(row.totalPiasters, 1);
  // What is shown must add up, or it is not shown.
  if (row.detailsDeleted !== true && lines.reduce((sum, l) => sum + l.totalPiasters, 0) !== totalPiasters) bad();
  return { id: text(row.id), number: text(row.number), conversationId: text(row.conversationId), state: row.state, wasOrdered: row.wasOrdered === true, version: whole(row.version), totalPiasters, note: maybe(row.note), detailsDeleted: row.detailsDeleted === true,
    createdAt: text(row.createdAt), customerName: maybe(row.customerName), replacedByNumber: maybe(row.replacedByNumber), lines };
}
export function parseInvoices(page) {
  if (!page || !Array.isArray(page.items)) bad();
  return { items: page.items.map(parseInvoice), nextBefore: maybe(page.nextBefore), waiting: whole(page.waiting) };
}

/** The lines of the form: words as they are typed. */
export const emptyLine = () => ({ name: '', qty: '1', price: '', substitute: false, unavailable: false });
export const draftOf = invoice => invoice.lines.map(l => ({ name: l.name, qty: String(l.qty), price: l.unavailable ? '' : String(l.unitPricePiasters / 100), substitute: l.substitute, unavailable: l.unavailable }));
const latin = value => value.replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660));
const qtyOf = value => { const n = /^\d{1,3}$/.test(latin(value.trim())) ? Number(latin(value.trim())) : 0; return n >= 1 && n <= 100 ? n : null; };
const blank = line => !line.name.trim() && !line.price.trim();
/** What one line comes to now, or null while it is not complete. */
export function lineTotal(line) {
  if (line.unavailable) return 0;
  const qty = qtyOf(line.qty), price = poundsToPiasters(line.price);
  return qty && price ? qty * price : null;
}
export const draftTotal = lines => lines.reduce((sum, line) => sum + (lineTotal(line) ?? 0), 0);

/** The body to send, or the first thing the pharmacist still has to fix. An empty last line is simply left out. */
export function invoiceBody(lines, note, confirmed) {
  const used = lines.filter(line => !blank(line));
  if (!used.length) return { problem: msg('اكتب دوا واحد على الأقل.') };
  for (const line of used) {
    if (!line.name.trim()) return { problem: msg('في دوا من غير اسم.') };
    if (line.unavailable) continue;
    if (!qtyOf(line.qty)) return { problem: msg('الكمية لازم تكون من 1 لـ 100.') };
    if (!poundsToPiasters(line.price)) return { problem: msg('اكتب سعر كل دوا، أو علّم إنه مش متوفر.') };
  }
  if (used.every(line => line.unavailable)) return { problem: msg('كل الأدوية مش متوفرة. رد على العميل في المحادثة بدل الفاتورة.') };
  if (!confirmed) return { problem: msg('راجع الروشتة وعلّم على الإقرار الأول.') };
  return { body: { confirmed: true, ...(note.trim() ? { note: note.trim() } : {}), lines: used.map(line => line.unavailable ? { name: line.name.trim(), unavailable: true } : { name: line.name.trim(), qty: qtyOf(line.qty), unitPricePiasters: poundsToPiasters(line.price), ...(line.substitute ? { substitute: true } : {}) }) } };
}

/** The menu shows «فواتير الروشتات» to a pharmacy where invoices are open. */
export const showsInvoices = page => Array.isArray(page?.branches) && page.branches.some(b => b?.invoicesOpen === true);
