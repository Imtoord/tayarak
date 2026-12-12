import { fill } from '../l10n/text.mjs';
import { weekdayNames } from './branch-hours.mjs';

/** Scheduled orders (directive F10.7). Times show on the Africa/Cairo clock, whatever the browser's zone. */
const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Cairo', hourCycle: 'h23', weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
const days = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const bad = () => { throw new Error('استجابة غير صالحة من الخدمة.'); };

/** "الخميس 10/12 الساعة 14:00" for an instant. */
function slotParts(iso) {
  const ms = Date.parse(String(iso ?? ''));
  if (!Number.isFinite(ms)) return null;
  const p = Object.fromEntries(parts.formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return { weekday: weekdayNames[days[p.weekday]], day: p.day, month: p.month, hour: p.hour, minute: p.minute };
}
export function slotText(iso) {
  const slot = slotParts(iso);
  return slot ? fill('{weekday} {day}/{month} الساعة {hour}:{minute}', slot) : '';
}
// The sentences that hold a slot spell it out whole, so the screen's t() finds one template, not the slot alone.
/** The badge on a shop's order card: "مجدول لـ …". */
export const scheduledBadge = iso => { const slot = slotParts(iso); return slot ? fill('مجدول لـ {weekday} {day}/{month} الساعة {hour}:{minute}', slot) : fill('مجدول لـ {slot}', { slot: '' }); };

/** Whether the shop's answer clock is still waiting for the dispatch start. */
export const clockWaiting = (order, now = Date.now()) => !!order.dispatchAt && Date.parse(order.dispatchAt) > now;

export const dispatchLabels = { SINGLE: 'بيدوّر على مندوب', GROUP: 'بيدوّر على مندوب', ADMIN: 'محتاج تدخل', ASSIGNED: 'مع مندوب', COMPLETED: 'خلص', FROZEN: 'واقف' };
export const issueLabels = { STOCK_UNAVAILABLE: 'منتج خلص قبل الميعاد • كلّم العميل' };

/** The staff list from GET admin/scheduled-orders, checked. */
export function parseUpcoming(raw) {
  if (!Array.isArray(raw)) bad();
  return raw.map(row => {
    if (!row || typeof row.id !== 'string' || typeof row.orderCode !== 'string' || typeof row.scheduledFor !== 'string' || !Array.isArray(row.vendorOrders)) bad();
    return { id: row.id, orderCode: row.orderCode, status: String(row.status), isSandbox: row.isSandbox === true, scheduledFor: row.scheduledFor, dispatchAt: typeof row.dispatchAt === 'string' ? row.dispatchAt : null,
      scheduleIssue: typeof row.scheduleIssue === 'string' ? row.scheduleIssue : null, dispatchStarted: row.dispatchStarted === true, dispatchState: typeof row.dispatchState === 'string' ? row.dispatchState : null,
      shops: row.vendorOrders.map(v => ({ id: String(v.id), status: String(v.status), name: v.branch?.vendor?.name === v.branch?.label ? String(v.branch?.label ?? '') : `${v.branch?.vendor?.name ?? ''} • ${v.branch?.label ?? ''}` })) };
  });
}

/** One line on where the order stands, for the operations list. */
export function upcomingLine(row, now = Date.now()) {
  if (row.scheduleIssue) return issueLabels[row.scheduleIssue] ?? 'محتاج مراجعة';
  if (row.dispatchStarted) return fill('التوزيع بدأ • {state}', { state: dispatchLabels[row.dispatchState] ?? 'محتاج مراجعة' });
  if (row.dispatchAt && Date.parse(row.dispatchAt) <= now) return 'التوزيع هيبدأ مع التحديث الجاي';
  if (!row.dispatchAt) return '';
  const slot = slotParts(row.dispatchAt);
  return slot ? fill('التوزيع يبدأ {weekday} {day}/{month} الساعة {hour}:{minute}', slot) : fill('التوزيع يبدأ {slot}', { slot: '' });
}
