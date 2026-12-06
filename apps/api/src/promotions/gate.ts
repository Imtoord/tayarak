/**
 * Owner decision D12 (docs/production/PROMOTIONS.md): who funds a discount and how it is booked against the goods
 * principal, the delivery fee and the commission. Until it is settled, promotions run only on sandbox and test orders.
 *
 * PROMOTIONS_ACCOUNTING_APPROVED has no default. Unset, empty or `false`: a real (live COD) order with a code is
 * refused with 409. `true`: real orders may redeem codes. Any other value stops the API at startup. Because the cash
 * ledger has no discount rows yet, staging and production also refuse `true` until those rules are built.
 */
type Env = Record<string, string | undefined>;
const production = (environment: string | undefined) => environment === 'staging' || environment === 'production';

export const promotionsApproved = (env: Env = process.env): boolean => env.PROMOTIONS_ACCOUNTING_APPROVED?.trim() === 'true';

/** Startup check (config.ts): names the setting, never echoes its value. */
export function promotionsProblems(env: Env = process.env): string[] {
  const raw = env.PROMOTIONS_ACCOUNTING_APPROVED?.trim();
  if (raw === undefined || raw === '' || raw === 'false') return [];
  if (raw !== 'true') return ['PROMOTIONS_ACCOUNTING_APPROVED must be true or false (owner decision D12)'];
  if (production(env.NODE_ENV)) return ['PROMOTIONS_ACCOUNTING_APPROVED=true needs the D12 cash-ledger rules for discounts, which are not built yet (docs/production/PROMOTIONS.md)'];
  return [];
}
