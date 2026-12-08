import { readFileSync } from 'node:fs';

/** PUSH_PROVIDER and the FCM settings (notifications/push.ts). Kept free of Nest imports so config.ts can read it. */
export function pushProblems(env: Record<string, string | undefined> = process.env): string[] {
  const provider = env.PUSH_PROVIDER?.trim() ?? '';
  if (provider === '' || provider === 'disabled') return [];
  if (provider === 'fake') return env.NODE_ENV === 'test' ? [] : ['PUSH_PROVIDER=fake is for tests only'];
  if (provider !== 'fcm') return ['PUSH_PROVIDER must be disabled or fcm'];
  const problems: string[] = [];
  if (!/^[a-z][a-z0-9-]{4,61}$/.test(env.FCM_PROJECT_ID?.trim() ?? '')) problems.push('PUSH_PROVIDER=fcm needs FCM_PROJECT_ID');
  try { const c = JSON.parse(readFileSync(env.FCM_CREDENTIALS_FILE ?? '', 'utf8')); if (!c.client_email || !c.private_key) throw new Error(); }
  catch { problems.push('PUSH_PROVIDER=fcm needs FCM_CREDENTIALS_FILE, a readable service-account key file'); }
  if (env.FCM_TEST_ORIGIN && env.NODE_ENV !== 'test') problems.push('FCM_TEST_ORIGIN is for NODE_ENV=test only');
  return problems;
}

