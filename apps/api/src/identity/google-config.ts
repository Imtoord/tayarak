/** GOOGLE_CLIENT_ID (identity/google.ts). Kept free of Nest imports so config.ts can read it. */
type Env = Record<string, string | undefined>;
export const googleClientId = (env: Env = process.env): string => env.GOOGLE_CLIENT_ID?.trim() ?? '';
export const googleProblems = (env: Env = process.env): string[] => {
  const problems: string[] = [], id = googleClientId(env);
  if (id && !/^\d{6,20}-[a-z0-9]{8,64}\.apps\.googleusercontent\.com$/.test(id)) problems.push('GOOGLE_CLIENT_ID must be the web client ID from Google Cloud (…apps.googleusercontent.com)');
  if (env.GOOGLE_TEST_KEYS_URL && env.NODE_ENV !== 'test') problems.push('GOOGLE_TEST_KEYS_URL is for NODE_ENV=test only');
  return problems;
};
export const googleReady = (env: Env = process.env): boolean => !!googleClientId(env) && !googleProblems(env).length;
