// The shop's «طلبات النهارده» board (design v5). Pure helpers: no DOM, no network.
import { fill } from '../l10n/text.mjs';

/** Which column an order sits in: new, being prepared, or ready and with the Rider. */
export const boardColumns = [
  { key: 'NEW', statuses: ['PENDING'] },
  { key: 'WORK', statuses: ['ACCEPTED', 'PREPARING'] },
  { key: 'READY', statuses: ['READY', 'PICKED_UP'] },
];
export const columnOf = status => boardColumns.find(column => column.statuses.includes(status))?.key ?? null;

const minutes = (text, count) => fill(count === 1 ? text.one : count === 2 ? text.two : count <= 10 ? text.few : text.many, { count });
const ago = { one: 'من دقيقة', two: 'من دقيقتين', few: 'من {count} دقايق', many: 'من {count} دقيقة' };
const agoHours = { one: 'من ساعة', two: 'من ساعتين', few: 'من {count} ساعات', many: 'من {count} ساعة' };
const left = { one: 'باقي دقيقة', two: 'باقي دقيقتين', few: 'باقي {count} دقايق', many: 'باقي {count} دقيقة' };
const late = { one: 'اتأخر دقيقة', two: 'اتأخر دقيقتين', few: 'اتأخر {count} دقايق', many: 'اتأخر {count} دقيقة' };

/** How long ago an order came in, the way a shop says it: "من 3 دقايق". Empty for a missing time. */
export function ageText(iso, now = Date.now()) {
  const at = Date.parse(String(iso ?? ''));
  if (!Number.isFinite(at)) return '';
  const passed = Math.max(0, Math.floor((now - at) / 60_000));
  if (passed < 1) return 'دلوقتي';
  if (passed < 60) return minutes(ago, passed);
  const hours = Math.floor(passed / 60);
  return hours < 24 ? minutes(agoHours, hours) : fill('من {count} يوم', { count: Math.floor(hours / 24) });
}
/** Against the time the shop promised: "باقي 8 دقايق", "جاهز دلوقتي" or "اتأخر 2 دقيقة". Empty without a promise. */
export function readyText(iso, now = Date.now()) {
  const at = Date.parse(String(iso ?? ''));
  if (!Number.isFinite(at)) return '';
  const diff = Math.round((at - now) / 60_000);
  if (diff === 0) return 'المفروض يبقى جاهز دلوقتي';
  return diff > 0 ? minutes(left, diff) : minutes(late, -diff);
}
/** Whether the promised time has passed. */
export const isLate = (iso, now = Date.now()) => Number.isFinite(Date.parse(String(iso ?? ''))) && Date.parse(iso) < now - 30_000;
/** The count on a column's head and on the menu: how many orders wait in it. */
export const columnCount = (orders, key) => orders.filter(order => columnOf(order.status) === key).length;
/**
 * The shop's reply clock on a new real order (answerBy from the service, the owner's limit): "رد خلال 2:40" while time
 * is left, then that the time has passed. Null without a deadline, so nothing is shown.
 */
export function answerText(iso, now = Date.now()) {
  const at = Date.parse(String(iso ?? ''));
  if (!Number.isFinite(at)) return null;
  const left = Math.ceil((at - now) / 1000);
  if (left <= 0) return { text: 'وقت الرد عدّى، رد دلوقتي', late: true };
  const minutes = Math.floor(left / 60), seconds = String(left % 60).padStart(2, '0');
  return { text: fill('رد خلال {time} دقيقة', { time: `${minutes}:${seconds}` }), late: left <= 60 };
}
/** "4.7 (230)" for a rating; empty while nobody rated. */
export function ratingText(rating) {
  if (!rating || typeof rating.average !== 'number' || !Number.isFinite(rating.average) || !(rating.count > 0)) return '';
  return `${rating.average.toFixed(1)} (${rating.count})`;
}
