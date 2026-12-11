/**
 * Where approved pictures live (docs/production/MEDIA.md). Kept free of Nest imports so the startup check
 * (config.ts) can use it.
 *
 * - `db` (default): pictures stay in PostgreSQL and the API serves them. Needs nothing outside.
 * - `r2`: approved public pictures are copied to a Cloudflare R2 bucket (any S3-compatible store works) and served
 *   from its public address; the database copy is dropped once the bucket holds it. Pictures waiting for review and
 *   private pictures never go to the bucket.
 */
type Env = Record<string, string | undefined>;
export const mediaModes = ['db', 'r2'] as const;
export type MediaMode = (typeof mediaModes)[number];

export interface R2Settings { endpoint: string; bucket: string; accessKeyId: string; secretAccessKey: string; publicUrl: string }

export function mediaMode(env: Env = process.env): MediaMode {
  const value = env.MEDIA_STORAGE?.trim().toLowerCase() || 'db';
  return (mediaModes as readonly string[]).includes(value) ? value as MediaMode : 'db';
}

const trimSlash = (value: string) => value.replace(/\/+$/, '');
export function r2Settings(env: Env = process.env): R2Settings {
  return {
    endpoint: trimSlash(env.R2_ENDPOINT?.trim() ?? ''), bucket: env.R2_BUCKET?.trim() ?? '',
    accessKeyId: env.R2_ACCESS_KEY_ID?.trim() ?? '', secretAccessKey: env.R2_SECRET_ACCESS_KEY?.trim() ?? '',
    publicUrl: trimSlash(env.R2_PUBLIC_URL?.trim() ?? ''),
  };
}

const local = (url: URL) => ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
function webAddress(value: string, test: boolean): URL | null {
  try {
    const url = new URL(value);
    if (url.username || url.password || url.search || url.hash) return null;
    return url.protocol === 'https:' || (test && url.protocol === 'http:' && local(url)) ? url : null;
  } catch { return null; }
}

/** Startup check (config.ts). Names the setting, never its value. */
export function mediaProblems(env: Env = process.env): string[] {
  const problems: string[] = [], raw = env.MEDIA_STORAGE?.trim().toLowerCase();
  if (raw && !(mediaModes as readonly string[]).includes(raw)) return [`MEDIA_STORAGE must be one of ${mediaModes.join(', ')}`];
  if (mediaMode(env) !== 'r2') return problems;
  const s = r2Settings(env), test = env.NODE_ENV === 'test';
  // Only the test harness may point at a local stand-in for the bucket.
  if (!webAddress(s.endpoint, test) || new URL(s.endpoint).pathname !== '/') problems.push('R2_ENDPOINT must be the https:// S3 address of the account, with no path');
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(s.bucket)) problems.push('R2_BUCKET must be a bucket name (3–63 lowercase letters, digits and -)');
  if (!/^[A-Za-z0-9]{16,128}$/.test(s.accessKeyId)) problems.push('R2_ACCESS_KEY_ID must be the access key ID of a token limited to the bucket');
  if (!/^[A-Za-z0-9/+=]{32,128}$/.test(s.secretAccessKey)) problems.push('R2_SECRET_ACCESS_KEY must be set to the secret of that token');
  if (!webAddress(s.publicUrl, test)) problems.push('R2_PUBLIC_URL must be the https:// public address of the bucket (r2.dev or a custom domain)');
  return problems;
}

/** The public address of an object, or null while pictures stay in the database. */
export function publicObjectUrl(key: string, env: Env = process.env): string | null {
  if (mediaMode(env) !== 'r2') return null;
  const base = r2Settings(env).publicUrl;
  return base ? `${base}/${key}` : null;
}
