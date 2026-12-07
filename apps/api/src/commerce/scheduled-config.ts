/**
 * Scheduled orders (directive F10.7). The business parameters are owner decision D15
 * (docs/production/SCHEDULED_ORDERS.md), so none of them has a default. All five are set together or none is:
 *
 * - SCHEDULED_SLOT_MINUTES: the length of one delivery slot, in minutes. It divides the day exactly (slots start at
 *   Africa/Cairo midnight), so it is one of the divisors of 1440 from 5 up;
 * - SCHEDULED_MAX_DAYS_AHEAD: how many days ahead a customer may book (1 to 14);
 * - SCHEDULED_SLOT_CAPACITY: orders per region per slot;
 * - SCHEDULED_HOLD_STOCK: true holds the goods from checkout; false checks them at checkout and takes them only when
 *   dispatch starts;
 * - SCHEDULED_DISPATCH_LEAD_MINUTES: how long before the slot the shops' answer clock and dispatch start.
 *
 * While none is set, scheduled ordering is off: the slot list says so and a scheduled checkout answers 409. A partial
 * or invalid set stops the API at startup (config.ts), naming only the settings.
 */
type Env = Record<string, string | undefined>;

export interface ScheduledRules { slotMinutes: number; maxDaysAhead: number; slotCapacity: number; holdStock: boolean; dispatchLeadMinutes: number }

export const scheduledSettings = ['SCHEDULED_SLOT_MINUTES', 'SCHEDULED_MAX_DAYS_AHEAD', 'SCHEDULED_SLOT_CAPACITY', 'SCHEDULED_HOLD_STOCK', 'SCHEDULED_DISPATCH_LEAD_MINUTES'] as const;

function whole(env: Env, name: string, min: number, max: number): number | null {
  const raw = env[name]?.trim();
  if (!raw || !/^\d{1,6}$/.test(raw)) return null;
  const value = Number(raw);
  return value >= min && value <= max ? value : null;
}

/** The owner's rules, or null while scheduling is off; `problems` names the settings that are missing or invalid. */
export function scheduledRules(env: Env = process.env): { rules: ScheduledRules | null; problems: string[] } {
  const given = scheduledSettings.filter(name => (env[name]?.trim() ?? '') !== '');
  if (!given.length) return { rules: null, problems: [] };
  const slot = whole(env, 'SCHEDULED_SLOT_MINUTES', 5, 1440);
  const hold = env.SCHEDULED_HOLD_STOCK?.trim().toLowerCase();
  const values = {
    slotMinutes: slot !== null && 1440 % slot === 0 ? slot : null,
    maxDaysAhead: whole(env, 'SCHEDULED_MAX_DAYS_AHEAD', 1, 14),
    slotCapacity: whole(env, 'SCHEDULED_SLOT_CAPACITY', 1, 100_000),
    holdStock: hold === 'true' ? true : hold === 'false' ? false : null,
    dispatchLeadMinutes: whole(env, 'SCHEDULED_DISPATCH_LEAD_MINUTES', 0, 1440),
  };
  const names: Record<keyof ScheduledRules, string> = { slotMinutes: 'SCHEDULED_SLOT_MINUTES', maxDaysAhead: 'SCHEDULED_MAX_DAYS_AHEAD', slotCapacity: 'SCHEDULED_SLOT_CAPACITY', holdStock: 'SCHEDULED_HOLD_STOCK', dispatchLeadMinutes: 'SCHEDULED_DISPATCH_LEAD_MINUTES' };
  const bad = (Object.keys(values) as (keyof ScheduledRules)[]).filter(key => values[key] === null).map(key => names[key]);
  return bad.length ? { rules: null, problems: bad } : { rules: values as ScheduledRules, problems: [] };
}

/** Startup check (config.ts). */
export function scheduledProblems(env: Env = process.env): string[] {
  const { problems } = scheduledRules(env);
  return problems.length ? [`Scheduled orders need all of ${scheduledSettings.join(', ')} set to valid values, or none; fix: ${problems.join(', ')}`] : [];
}
