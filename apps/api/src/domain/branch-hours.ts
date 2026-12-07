/**
 * Opening hours of a shop branch (roadmap F11). Pure: no database, no clock of its own.
 *
 * Weekly rows are local Africa/Cairo wall-clock minutes (weekday 0 = Sunday ... 6 = Saturday, like JavaScript), so a
 * shop that opens at 10:00 opens at 10:00 in winter and in summer. Egypt observes daylight saving time; the real
 * offset of each date comes from Intl, never from a fixed +02:00/+03:00. Closures are absolute instants.
 * An overnight shift is two rows (22:00-24:00 on one day, 00:00-02:00 on the next); touching rows read as one.
 */
export const BRANCH_TIME_ZONE = 'Africa/Cairo';
export const MAX_INTERVALS_PER_DAY = 3;
export const DAY_MINUTES = 1440;

export type HoursInterval = { weekday: number; openMinute: number; closeMinute: number };
export type HoursClosure = { startsAt: Date; endsAt: Date };
export type OpenState = {
  open: boolean;
  /** Why it is shut right now: switched off by the shop or staff, a dated closure, or outside the weekly hours. */
  reason: 'MANUAL' | 'CLOSURE' | 'HOURS' | null;
  /** The next moment that it opens; null when open now, when shut by the switch (nobody knows), or when it never does. */
  nextOpensAt: Date | null;
  /** The end of the current open stretch; null when shut, or when it stays open as far as we can see. */
  nextClosesAt: Date | null;
};

const HORIZON_DAYS = 15, DAY_MS = 86_400_000;
const formatter = new Intl.DateTimeFormat('en-US', { timeZone: BRANCH_TIME_ZONE, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });

/** The Cairo wall clock at an instant, as if it were UTC (so differences give the offset). */
function wall(ms: number): number {
  const p: Record<string, number> = {};
  for (const part of formatter.formatToParts(new Date(ms))) if (part.type !== 'literal') p[part.type] = Number(part.value);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}
const offsetAt = (ms: number) => wall(ms) - Math.floor(ms / 1000) * 1000;

/** The instant at which the Cairo wall clock reads `minute` minutes after midnight of the civil date. A time that the
 * clock skips (spring forward) lands on the first instant after the gap; an ambiguous one (fall back) on the first. */
export function cairoInstant(year: number, month: number, day: number, minute: number): number {
  const local = Date.UTC(year, month - 1, day, 0, minute);
  // A day on either side has the offset before and after any change that happens near this time.
  const offsets = [offsetAt(local - DAY_MS), offsetAt(local + DAY_MS)];
  const valid = offsets.map(o => local - o).filter(t => wall(t) === local);
  return valid.length ? Math.min(...valid) : local - Math.min(...offsets);
}

/** Civil date and weekday in Cairo of an instant. */
function civil(ms: number) {
  const d = new Date(wall(ms));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(), weekday: d.getUTCDay() };
}

type Span = [number, number];
const merge = (spans: Span[]): Span[] => {
  const sorted = spans.filter(s => s[1] > s[0]).sort((a, b) => a[0] - b[0] || a[1] - b[1]), out: Span[] = [];
  for (const s of sorted) { const last = out[out.length - 1]; if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1]); else out.push([s[0], s[1]]); }
  return out;
};
const subtract = (spans: Span[], cuts: Span[]): Span[] => {
  let rest = spans;
  for (const [from, to] of cuts) rest = rest.flatMap(([a, b]): Span[] => (to <= a || from >= b ? [[a, b]] : [[a, Math.min(b, from)], [Math.max(a, to), b]].filter(s => s[1] > s[0]) as Span[]));
  return rest;
};

/**
 * Whether the branch can take an order at `now`, and when that next changes.
 * `isActive` is the shop's manual switch. Without any weekly rows the hours do not restrict (today's behaviour);
 * dated closures still apply.
 */
export function branchOpenState(input: { isActive: boolean; intervals: readonly HoursInterval[]; closures: readonly HoursClosure[]; now: Date }): OpenState {
  const now = input.now.getTime();
  if (!input.isActive) return { open: false, reason: 'MANUAL', nextOpensAt: null, nextClosesAt: null };
  const cuts = merge(input.closures.map(c => [c.startsAt.getTime(), c.endsAt.getTime()] as Span));
  let windows: Span[];
  if (!input.intervals.length) windows = [[-Infinity, Infinity]];
  else {
    const first = civil(now - DAY_MS), spans: Span[] = [];
    for (let i = 0; i < HORIZON_DAYS + 1; i++) {
      // Walk the civil calendar (UTC arithmetic on the date only), so a 23- or 25-hour day never skips or repeats a date.
      const date = new Date(Date.UTC(first.year, first.month - 1, first.day + i)), weekday = date.getUTCDay();
      for (const row of input.intervals) if (row.weekday === weekday) {
        const y = date.getUTCFullYear(), m = date.getUTCMonth() + 1, d = date.getUTCDate();
        spans.push([cairoInstant(y, m, d, row.openMinute), row.closeMinute >= DAY_MINUTES ? cairoInstant(y, m, d + 1, 0) : cairoInstant(y, m, d, row.closeMinute)]);
      }
    }
    windows = merge(spans);
  }
  const pieces = merge(subtract(windows, cuts));
  const current = pieces.find(([a, b]) => a <= now && now < b);
  if (current) return { open: true, reason: null, nextOpensAt: null, nextClosesAt: Number.isFinite(current[1]) && current[1] < now + (HORIZON_DAYS - 1) * DAY_MS ? new Date(current[1]) : null };
  const next = pieces.find(([a]) => a > now);
  const inClosure = cuts.some(([a, b]) => a <= now && now < b);
  return { open: false, reason: inClosure ? 'CLOSURE' : 'HOURS', nextOpensAt: next ? new Date(next[0]) : null, nextClosesAt: null };
}

export type ScheduleProblem = 'SHAPE' | 'RANGE' | 'ORDER' | 'TOO_MANY' | 'OVERLAP';
export class ScheduleError extends Error { constructor(readonly problem: ScheduleProblem, message: string) { super(message); } }

/** Checks a weekly schedule exactly as the database does and returns it sorted. Throws ScheduleError. */
export function normalizeSchedule(value: unknown): HoursInterval[] {
  if (!Array.isArray(value) || value.length > 7 * MAX_INTERVALS_PER_DAY) throw new ScheduleError('SHAPE', 'Invalid intervals');
  const rows = value.map((raw): HoursInterval => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).some(k => !['weekday', 'openMinute', 'closeMinute'].includes(k))) throw new ScheduleError('SHAPE', 'Invalid interval');
    const { weekday, openMinute, closeMinute } = raw as Record<string, unknown>;
    if (![weekday, openMinute, closeMinute].every(n => typeof n === 'number' && Number.isSafeInteger(n))) throw new ScheduleError('SHAPE', 'Invalid interval');
    const w = weekday as number, o = openMinute as number, c = closeMinute as number;
    if (w < 0 || w > 6 || o < 0 || o >= DAY_MINUTES || c < 1 || c > DAY_MINUTES) throw new ScheduleError('RANGE', 'Minutes must be inside the day');
    if (c <= o) throw new ScheduleError('ORDER', 'Closing must be after opening');
    return { weekday: w, openMinute: o, closeMinute: c };
  }).sort((a, b) => a.weekday - b.weekday || a.openMinute - b.openMinute);
  for (let i = 0; i < rows.length; i++) {
    let same = 1;
    while (i + same < rows.length && rows[i + same].weekday === rows[i].weekday) same++;
    if (same > MAX_INTERVALS_PER_DAY) throw new ScheduleError('TOO_MANY', 'Too many intervals in one day');
    for (let k = i + 1; k < i + same; k++) if (rows[k].openMinute < rows[k - 1].closeMinute) throw new ScheduleError('OVERLAP', 'Intervals overlap');
    i += same - 1;
  }
  return rows;
}
