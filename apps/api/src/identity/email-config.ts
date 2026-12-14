/** EMAIL_PROVIDER and the SMTP settings (identity/email.ts). Kept free of Nest imports so config.ts can read it. */
type Env = Record<string, string | undefined>;
export const emailProblems = (env: Env = process.env): string[] => {
  const provider = env.EMAIL_PROVIDER?.trim() ?? '';
  if (provider === '' || provider === 'disabled') return [];
  if (provider === 'fake') return env.NODE_ENV === 'test' ? [] : ['EMAIL_PROVIDER=fake is for tests only'];
  if (provider !== 'smtp') return ['EMAIL_PROVIDER must be disabled or smtp'];
  const problems: string[] = [], limit = env.EMAIL_DAILY_LIMIT?.trim();
  if (!/^[a-z0-9.-]{3,253}$/i.test(env.SMTP_HOST?.trim() ?? '')) problems.push('EMAIL_PROVIDER=smtp needs SMTP_HOST');
  if (!['465', '587'].includes(env.SMTP_PORT?.trim() || '465')) problems.push('SMTP_PORT must be 465 or 587');
  for (const name of ['SMTP_USER', 'SMTP_PASSWORD']) if (!env[name]?.trim()) problems.push(`EMAIL_PROVIDER=smtp needs ${name}`);
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(env.EMAIL_FROM?.trim() ?? '')) problems.push('EMAIL_PROVIDER=smtp needs EMAIL_FROM, one plain address');
  if (limit && !/^[1-9]\d{0,5}$/.test(limit)) problems.push('EMAIL_DAILY_LIMIT must be a whole number from 1 to 999999');
  return problems;
};
/** The most messages in 24 hours across the service. Gmail allows about 500, so the default stays below it. */
export const emailDailyLimit = (env: Env = process.env) => Number(env.EMAIL_DAILY_LIMIT?.trim() || 300);
