/**
 * Owner decision D13 (docs/production/REFERRALS.md): the value, the qualifying order, the expiry and the reversal of
 * referral rewards. Until it is settled, codes and attribution work (they move no money) but no credit is granted.
 *
 * REFERRAL_REWARDS_APPROVED has no default. Unset, empty or `false`: a qualifying delivery records a WOULD_QUALIFY event
 * and grants nothing. `true`: the credits of the active campaign are granted. Any other value stops the API at startup.
 * Staging and production refuse `true` until D13 is recorded, because the credits are promotions whose cash booking is
 * still owner decision D12.
 *
 * Two anti-abuse settings, also without defaults, are needed before a customer may attach a code:
 * - REFERRAL_ATTACH_DAYS: how many days after sign-up a new customer may still attach a code (1 to 90);
 * - REFERRAL_BURST_PER_DAY: a referrer who gains more referees than this in 24 hours is flagged (1 to 1000).
 */
type Env = Record<string, string | undefined>;
const production = (environment: string | undefined) => environment === 'staging' || environment === 'production';

export const referralRewardsApproved = (env: Env = process.env): boolean => env.REFERRAL_REWARDS_APPROVED?.trim() === 'true';

function bounded(raw: string | undefined, min: number, max: number): number | null {
  const text = raw?.trim();
  if (!text || !/^\d{1,4}$/.test(text)) return null;
  const n = Number(text);
  return n >= min && n <= max ? n : null;
}
/** Null while either setting is unset: attaching a code is then refused. */
export function referralLimits(env: Env = process.env): { attachDays: number; burstPerDay: number } | null {
  const attachDays = bounded(env.REFERRAL_ATTACH_DAYS, 1, 90), burstPerDay = bounded(env.REFERRAL_BURST_PER_DAY, 1, 1000);
  return attachDays === null || burstPerDay === null ? null : { attachDays, burstPerDay };
}

/** Startup check (config.ts): names the setting, never echoes its value. */
export function referralProblems(env: Env = process.env): string[] {
  const problems: string[] = [];
  const raw = env.REFERRAL_REWARDS_APPROVED?.trim();
  if (raw !== undefined && raw !== '' && raw !== 'false') {
    if (raw !== 'true') problems.push('REFERRAL_REWARDS_APPROVED must be true or false (owner decision D13)');
    else if (production(env.NODE_ENV)) problems.push('REFERRAL_REWARDS_APPROVED=true needs owner decision D13 and the D12 discount ledger rules, which are not built yet (docs/production/REFERRALS.md)');
  }
  if (env.REFERRAL_ATTACH_DAYS?.trim() && bounded(env.REFERRAL_ATTACH_DAYS, 1, 90) === null) problems.push('REFERRAL_ATTACH_DAYS must be a whole number of days from 1 to 90');
  if (env.REFERRAL_BURST_PER_DAY?.trim() && bounded(env.REFERRAL_BURST_PER_DAY, 1, 1000) === null) problems.push('REFERRAL_BURST_PER_DAY must be a whole number from 1 to 1000');
  return problems;
}
