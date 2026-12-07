/**
 * Ratings and reviews (roadmap F10.5). How long after delivery a customer may still rate is an owner decision, so
 * there is no default: while REVIEW_WINDOW_DAYS is unset every review write answers 409 "Reviews are not open".
 *
 * - REVIEW_WINDOW_DAYS: a whole number of days, 1 to 365, counted from the delivery. It limits first ratings and edits.
 */
type Env = Record<string, string | undefined>;

/** The window in days, or null while it is unset or invalid. Read at the moment of use, never cached. */
export function reviewWindowDays(env: Env = process.env): number | null {
  const raw = env.REVIEW_WINDOW_DAYS?.trim();
  if (!raw || !/^\d{1,3}$/.test(raw)) return null;
  const days = Number(raw);
  return days >= 1 && days <= 365 ? days : null;
}

/** Startup check (config.ts): a value that is set must be valid. Unset is fine: reviews stay closed. */
export function reviewWindowProblems(env: Env = process.env): string[] {
  const raw = env.REVIEW_WINDOW_DAYS;
  if (raw === undefined || raw.trim() === '') return [];
  return reviewWindowDays(env) === null ? ['REVIEW_WINDOW_DAYS must be a whole number of days from 1 to 365, or unset to keep reviews closed'] : [];
}
