import { fill } from '../l10n/text.mjs';
import { ApiError } from './web-session.mjs';

/** Weekly hours and closures of a branch (roadmap F11). Times are Africa/Cairo wall-clock, whatever the browser's zone. */
export const weekdayNames = ['الأحد', 'الاتنين', 'التلات', 'الأربع', 'الخميس', 'الجمعة', 'السبت'];
/** The week in Egypt starts on Saturday; the server counts Sunday as 0. */
export const weekdayOrder = [6, 0, 1, 2, 3, 4, 5];
export const maxPerDay = 3;

const fail = message => { throw new ApiError(400, message); };
const bad = () => { throw new ApiError(502, 'استجابة غير صالحة من الخدمة.'); };
const digits = value => String(value ?? '').replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x6f0)).trim();

/**
 * A time as people type it, to minutes after midnight: "10", "930", "1030" or "10:30", also with a point, a comma
 * (\u060c and \u066b are the Arabic ones), a hyphen or a space, and with Arabic or Persian digits. "24" is midnight at the end of the day.
 */
export function minutesOf(value, name = 'الوقت') {
  const match = /^(\d{1,2})(?:[:.,\u060c\u066b -]?(\d{2}))?$/.exec(digits(value));
  if (!match) fail(fill('{name} مش مكتوب صح. اكتبه بالأرقام، زي 10 أو 2230.', { name }));
  const h = Number(match[1]), m = Number(match[2] ?? 0), total = h * 60 + m;
  if (m > 59 || total > 1440) fail(fill('{name} لازم يكون جوه اليوم.', { name }));
  return total;
}
export const timeOf = minutes => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
/** What a time field shows once the person leaves it: the time in full when it can be read, otherwise what was typed. */
export function fullTime(value) { try { return timeOf(minutesOf(value)); } catch { return value; } }

/** The editor's rows, { [weekday]: [{ open, close }] }, to the list the server takes. Every refusal says why, in Arabic. */
export function scheduleBody(form, expectedVersion) {
  const intervals = [];
  for (const weekday of weekdayOrder) {
    const rows = (form[weekday] ?? []).filter(row => String(row.open ?? '').trim() || String(row.close ?? '').trim());
    if (rows.length > maxPerDay) fail(fill('{day}: أقصى حاجة {maxPerDay} فترات في اليوم.', { day: weekdayNames[weekday], maxPerDay }));
    const day = rows.map(row => {
      const openMinute = minutesOf(row.open, fill('{day}: وقت الفتح', { day: weekdayNames[weekday] })), closeMinute = minutesOf(row.close, fill('{day}: وقت القفل', { day: weekdayNames[weekday] }));
      if (openMinute >= 1440) fail(fill('{day}: وقت الفتح لازم يكون قبل نهاية اليوم.', { day: weekdayNames[weekday] }));
      if (closeMinute <= openMinute) fail(fill('{day}: وقت القفل لازم يكون بعد وقت الفتح. للشغل بعد نص الليل ضيف فترة في اليوم اللي بعده.', { day: weekdayNames[weekday] }));
      return { weekday, openMinute, closeMinute };
    }).sort((a, b) => a.openMinute - b.openMinute);
    for (let i = 1; i < day.length; i++) if (day[i].openMinute < day[i - 1].closeMinute) fail(fill('{day}: الفترات متداخلة.', { day: weekdayNames[weekday] }));
    intervals.push(...day);
  }
  return { expectedVersion, intervals };
}
/** The server's list back to editor rows. */
export function scheduleForm(intervals) {
  const form = Object.fromEntries(weekdayNames.map((_, day) => [day, []]));
  for (const row of intervals) form[row.weekday].push({ open: timeOf(row.openMinute), close: timeOf(row.closeMinute) });
  return form;
}

const cairo = new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Cairo', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
const wall = ms => { const p = {}; for (const part of cairo.formatToParts(new Date(ms))) if (part.type !== 'literal') p[part.type] = Number(part.value); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second); };
const offsetAt = ms => wall(ms) - Math.floor(ms / 1000) * 1000;
/** "2026-04-24T09:30" read as Cairo time, to the exact instant (ISO, UTC). Daylight saving comes from the zone database. */
export function cairoIso(value, name = 'الوقت') {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(String(value ?? '').trim());
  if (!match) fail(fill('{name} مش مكتوب صح.', { name }));
  const [y, mo, d, h, mi] = match.slice(1).map(Number), local = Date.UTC(y, mo - 1, d, h, mi);
  if (new Date(local).getUTCMonth() !== mo - 1 || h > 23 || mi > 59) fail(fill('{name} مش مكتوب صح.', { name }));
  const offsets = [offsetAt(local - 86_400_000), offsetAt(local + 86_400_000)], valid = offsets.map(o => local - o).filter(t => wall(t) === local);
  return new Date(valid.length ? Math.min(...valid) : local - Math.min(...offsets)).toISOString();
}
/** An instant as Cairo time for the people who read it: "2026-04-24 09:30". */
export function cairoText(iso) { const d = new Date(wall(new Date(iso).getTime())); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`; }

/** An instant as a datetime field holds it, on Cairo's clock: 2026-12-23T14:05. */
export const cairoField = at => new Date(at).toLocaleString('sv-SE', { timeZone: 'Africa/Cairo' }).slice(0, 16).replace(' ', 'T');
export function closureBody(form, now = new Date()) {
  const startsAt = cairoIso(form.startsAt, 'بداية القفل'), endsAt = cairoIso(form.endsAt, 'نهاية القفل'), reason = String(form.reason ?? '').trim();
  if (new Date(endsAt) <= new Date(startsAt)) fail('نهاية القفل لازم تكون بعد البداية.');
  if (new Date(endsAt) <= now) fail('نهاية القفل لازم تكون في المستقبل.');
  if (!reason) fail('اكتب سبب القفل.');
  if (reason.length > 200) fail('السبب أقصاه 200 حرف.');
  return { startsAt, endsAt, reason };
}

export function parseHours(view) {
  if (!view || typeof view !== 'object' || !Number.isSafeInteger(view.version) || !Array.isArray(view.intervals) || !Array.isArray(view.closures) || typeof view.openNow !== 'boolean') bad();
  for (const row of view.intervals) if (![row.weekday, row.openMinute, row.closeMinute].every(Number.isSafeInteger)) bad();
  for (const row of view.closures) if (typeof row.id !== 'string' || typeof row.startsAt !== 'string' || typeof row.endsAt !== 'string' || typeof row.reason !== 'string') bad();
  return view;
}
/** One line for the state of a branch: "فاتح دلوقتي" or "مقفول دلوقتي – بيفتح …". */
export function openLine(view) {
  if (view.openNow) return 'فاتح دلوقتي';
  const pause = view.closedBecause === 'CLOSURE';
  if (!view.nextOpensAt) return pause ? 'مقفول دلوقتي (قفل مؤقت)' : 'مقفول دلوقتي';
  return fill(pause ? 'مقفول دلوقتي (قفل مؤقت) – بيفتح {at}' : 'مقفول دلوقتي – بيفتح {at}', { at: cairoText(view.nextOpensAt) });
}
