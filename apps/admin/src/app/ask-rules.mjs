// 1.0.0 re-test: the in-page questions that replaced the browser's confirm() and prompt() in money and return flows,
// kept apart so they can be tested without React. Limits are the API's (apps/api/src/cod).

/** A note or reason the API keeps (live-cod.ts, money-gaps.ts). */
export const noteLimit = 500;
/** A receipt number or reference (evidenceReference). */
export const evidenceLimit = 120;

/**
 * The problem with what was typed, or null when it may be sent.
 * @param {string} value @param {{ required?: boolean, maxLength?: number, empty?: string }} [rule]
 */
export function askProblem(value, rule = {}) {
  const { required = true, maxLength = noteLimit, empty = 'اكتب السبب علشان يتسجل.' } = rule, text = value.trim();
  if (required && !text) return empty;
  if (text.length > maxLength) return 'النص طويل. اختصره شوية.';
  return null;
}

/** The empty-field message of a receipt number or reference. */
export const evidenceMissing = 'اكتب رقم الإيصال أو المرجع علشان يتسجل.';
