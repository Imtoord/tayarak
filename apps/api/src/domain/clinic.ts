import { BRANCH_TIME_ZONE, cairoInstant } from './branch-hours';

/**
 * Days, hours and follow-ups of a clinic (docs/production/CLINICS.md). Pure: no database, no clock of its own.
 *
 * A clinic's day starts and ends at 4 in the morning in Cairo, so a doctor who works until 1 still has the same queue
 * after midnight. A day is written YYYY-MM-DD, the date on which it started.
 */
export const DAY_STARTS_AT = 240;
export const LATEST_CLOSE = 1440 + DAY_STARTS_AT;
export const MAX_PERIODS_PER_DAY = 3;
export const FOLLOW_UP_WINDOWS = [7, 10, 14, 30];
export const DELAYS = [15, 30, 60];

export type ClinicPeriod = { weekday: number; openMinute: number; closeMinute: number };
const civilDate = new Intl.DateTimeFormat('sv-SE', { timeZone: BRANCH_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });

/** The clinic day that this instant belongs to. */
export function clinicDay(now: Date): string {
  const today = civilDate.format(now);
  return now.getTime() < instantOf(today, DAY_STARTS_AT).getTime() ? addDays(today, -1) : today;
}
export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`); date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
export const daysBetween = (from: string, to: string): number => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
export const weekdayOf = (day: string): number => new Date(`${day}T00:00:00Z`).getUTCDay();
/** The instant of a minute of a clinic day; minutes past 1440 are in the next morning. */
export function instantOf(day: string, minute: number): Date {
  const [y, m, d] = day.split('-').map(Number);
  // The next morning is read on its own date, so a night when the clocks change still ends at the hour that is written.
  return new Date(minute < 1440 ? cairoInstant(y, m, d, minute) : cairoInstant(y, m, d + 1, minute - 1440));
}
/** The working periods of this day as instants, in order; empty on a weekday without hours. */
export type Period = { from: Date; to: Date };
export function periodsOf(day: string, hours: readonly ClinicPeriod[]): Period[] {
  return hours.filter(row => row.weekday === weekdayOf(day)).sort((a, b) => a.openMinute - b.openMinute).map(row => ({ from: instantOf(day, row.openMinute), to: instantOf(day, row.closeMinute) }));
}
/** When the clinic opens first and closes last on this day; null on a weekday without hours. */
export function openingOf(day: string, hours: readonly ClinicPeriod[]): { opensAt: Date; closesAt: Date } | null {
  const rows = periodsOf(day, hours);
  return rows.length ? { opensAt: rows[0].from, closesAt: rows[rows.length - 1].to } : null;
}

/** What kind of doctor it is. A fixed list, so patients can filter by it; the apps hold the names. */
export const SPECIALTIES = ['INTERNAL', 'PEDIATRICS', 'DENTAL', 'WOMEN', 'BONES', 'SKIN', 'EYES', 'EAR_NOSE', 'HEART', 'CHEST', 'KIDNEY', 'NERVES', 'MIND', 'SURGERY', 'PHYSIO', 'NUTRITION', 'GENERAL', 'OTHER'];

/**
 * How a clinic stands right now, one word for every screen that lists clinics:
 * SETUP the doctor has not set prices and hours yet; OFF Tayarak switched it off; CLOSED it closed today; DAY_OFF no hours
 * today; LATE the doctor said so; SOON it opens later today; OPEN; DONE its hours of today are over.
 */
export type ClinicState = 'SETUP' | 'OFF' | 'CLOSED' | 'DAY_OFF' | 'LATE' | 'SOON' | 'OPEN' | 'DONE';
export function clinicState(input: { ready: boolean; active: boolean; now: Date; periods: readonly Period[]; closed: boolean; delayUntil: Date | null }): ClinicState {
  const { now, periods } = input;
  if (!input.ready) return 'SETUP';
  if (!input.active) return 'OFF';
  if (input.closed) return 'CLOSED';
  if (!periods.length) return 'DAY_OFF';
  if (input.delayUntil && input.delayUntil > now) return 'LATE';
  if (now >= periods[periods.length - 1].to) return 'DONE';
  return periods.some(p => p.from <= now && now < p.to) ? 'OPEN' : 'SOON';
}

/** Checks a week as the database does and returns it sorted; null when it is not one. */
export function clinicWeek(value: unknown): ClinicPeriod[] | null {
  if (!Array.isArray(value) || value.length > 7 * MAX_PERIODS_PER_DAY) return null;
  const rows: ClinicPeriod[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== 'object' || Object.keys(raw).some(key => !['weekday', 'openMinute', 'closeMinute'].includes(key))) return null;
    const { weekday, openMinute, closeMinute } = raw as ClinicPeriod;
    if (![weekday, openMinute, closeMinute].every(Number.isSafeInteger) || weekday < 0 || weekday > 6 || openMinute < DAY_STARTS_AT || openMinute >= 1440 || closeMinute <= openMinute || closeMinute > LATEST_CLOSE) return null;
    rows.push({ weekday, openMinute, closeMinute });
  }
  rows.sort((a, b) => a.weekday - b.weekday || a.openMinute - b.openMinute);
  for (let i = 1; i < rows.length; i++) if (rows[i].weekday === rows[i - 1].weekday && rows[i].openMinute < rows[i - 1].closeMinute) return null;
  return [0, 1, 2, 3, 4, 5, 6].some(day => rows.filter(row => row.weekday === day).length > MAX_PERIODS_PER_DAY) ? null : rows;
}

type Turn = { turnNumber: number; urgent?: boolean };
/** Who goes in first: an urgent visit, then the lower number. */
export const goesBefore = (a: Turn, b: Turn): boolean => !!a.urgent === !!b.urgent ? a.turnNumber < b.turnNumber : !!a.urgent;
/**
 * Turns whose owners are still not here although two later ones went in already: they were called and did not answer, and
 * the desk did not write it down. Nobody waits for them. One later turn alone says nothing, and an urgent one never
 * does: it goes in first.
 */
export function passedTurns(rows: readonly (Turn & { status: string })[]): Set<number> {
  const wentIn = rows.filter(row => !row.urgent && (row.status === 'IN_PROGRESS' || row.status === 'COMPLETED')).map(row => row.turnNumber);
  return new Set(rows.filter(row => !row.urgent && (row.status === 'REQUESTED' || row.status === 'CONFIRMED') && wentIn.filter(turn => turn > row.turnNumber).length >= 2).map(row => row.turnNumber));
}
/** When to remind people of a booking of today: three hours before the clinic opens, not before 8 in the morning, and an hour before at the latest. */
export function remindAt(day: string, opensAt: Date): Date {
  return new Date(Math.min(Math.max(opensAt.getTime() - 3 * 3_600_000, instantOf(day, 480).getTime()), opensAt.getTime() - 3_600_000));
}

/** Whether a visit on `day` may be a follow-up, and until when; otherwise why not. */
export type FollowUp = { allowed: true; examId: string; until: string } | { allowed: false; reason: 'NO_EXAM' | 'EXPIRED' | 'USED'; until: string | null };
/** `exam`: the patient's last finished examination here. `used`: its follow-ups that took place or are still booked. */
export function followUpOn(day: string, exam: { id: string; day: string } | null, used: number, rules: { followUpWindowDays: number; maxFollowUps: number }): FollowUp {
  if (!exam) return { allowed: false, reason: 'NO_EXAM', until: null };
  const until = addDays(exam.day, rules.followUpWindowDays);
  if (day > until) return { allowed: false, reason: 'EXPIRED', until };
  return used >= rules.maxFollowUps ? { allowed: false, reason: 'USED', until } : { allowed: true, examId: exam.id, until };
}

/**
 * About when someone goes in with `ahead` people before them. An estimate only: nobody is promised an hour. It counts the
 * clinic's own working time, so a turn that does not fit before the afternoon break is in the evening.
 */
export function expectedTime(input: { now: Date; periods: readonly Period[]; delayUntil: Date | null; ahead: number; averageMinutes: number }): Date | null {
  const { periods } = input, start = Math.max(input.now.getTime(), input.delayUntil?.getTime() ?? 0);
  let left = input.ahead * input.averageMinutes * 60_000;
  for (const [i, period] of periods.entries()) {
    const from = Math.max(start, period.from.getTime()), room = period.to.getTime() - from, last = i === periods.length - 1;
    if (last || left < room) return new Date(from + left);
    left -= Math.max(0, room);
  }
  return null;
}
