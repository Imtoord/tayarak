/** LIVE_RETURN_WINDOW_HOURS (owner decision, no default). No imports, so config.ts can read it without a cycle. */
/** The window in hours, or null while unset or invalid. Read at the moment of use. */
export function liveReturnWindowHours(env: Record<string, string | undefined> = process.env): number | null {
  const raw = env.LIVE_RETURN_WINDOW_HOURS?.trim();
  if (!raw || !/^\d{1,3}$/.test(raw)) return null;
  const hours = Number(raw);
  return hours >= 1 && hours <= 720 ? hours : null;
}
/** Startup check (config.ts): a value that is set must be valid. */
export function liveReturnProblems(env: Record<string, string | undefined> = process.env): string[] {
  const raw = env.LIVE_RETURN_WINDOW_HOURS;
  if (raw === undefined || raw.trim() === '') return [];
  return liveReturnWindowHours(env) === null ? ['LIVE_RETURN_WINDOW_HOURS must be a whole number of hours from 1 to 720, or unset to keep returns closed'] : [];
}

