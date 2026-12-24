import { ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { createPublicKey, KeyObject, verify } from 'node:crypto';
import { googleClientId, googleReady } from './google-config';

/**
 * Checks a Google ID token by itself (docs/production/GOOGLE_SIGN_IN.md), as Google's guide asks: signed by one of
 * Google's keys (RS256), made for our client ID, issued by Google, not expired. Nothing of the token is stored or
 * logged; only `sub`, Google's fixed ID of the person, stays with the account.
 */
export type GoogleIdentity = { sub: string; email: string | null; name: string | null; issuedAt: number;
  /** Google itself runs this mailbox, so the token proves it as well as a code would: Gmail, or a Workspace domain. */
  ownsEmail: boolean };

const keysUrl = () => process.env.NODE_ENV === 'test' && process.env.GOOGLE_TEST_KEYS_URL || 'https://www.googleapis.com/oauth2/v3/certs';
const issuers = ['accounts.google.com', 'https://accounts.google.com'], skewSeconds = 60;
/** A forged key ID must not make the service ask Google again and again. */
const retryMs = 60_000;
let cached: { url: string; keys: Map<string, KeyObject>; until: number; fetchedAt: number } | undefined, loading: Promise<void> | undefined;
export const forgetGoogleKeys = () => { cached = undefined; };

async function load(url: string): Promise<void> {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error(`Google keys answered ${response.status}`);
  const body = await response.json() as { keys?: { kid?: string; kty?: string; alg?: string; use?: string; n?: string; e?: string }[] }, keys = new Map<string, KeyObject>();
  for (const key of body.keys ?? []) if (key.kid && key.kty === 'RSA' && (key.alg ?? 'RS256') === 'RS256' && (key.use ?? 'sig') === 'sig') keys.set(key.kid, createPublicKey({ key: { kty: 'RSA', n: key.n, e: key.e }, format: 'jwk' }));
  if (!keys.size) throw new Error('Google sent no keys');
  const seconds = Number(/max-age=(\d+)/.exec(response.headers.get('cache-control') ?? '')?.[1] ?? 300), now = Date.now();
  cached = { url, keys, fetchedAt: now, until: now + Math.min(Math.max(seconds, 60), 86_400) * 1000 };
}
async function keyFor(kid: string): Promise<KeyObject | undefined> {
  const url = keysUrl(), now = Date.now(), mine = cached?.url === url ? cached : undefined, known = mine?.keys.get(kid);
  if (mine && mine.until > now && (known || mine.fetchedAt > now - retryMs)) return known;
  try { await (loading ??= load(url).finally(() => { loading = undefined; })); }
  // Google unreachable: a key we already hold is still Google's.
  catch { if (known) return known; throw new ServiceUnavailableException('Google sign-in is not reachable now; try again'); }
  return cached?.keys.get(kid);
}

const refused = () => new UnauthorizedException('Google sign-in was not accepted; try again');
const part = (value: string): Record<string, unknown> => {
  try { const parsed: unknown = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')); if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>; } catch { /* refused below */ }
  throw refused();
};

export async function googleIdentity(raw: unknown): Promise<GoogleIdentity> {
  if (!googleReady()) throw new ServiceUnavailableException('Google sign-in is not enabled');
  if (typeof raw !== 'string' || raw.length > 4096 || !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(raw)) throw refused();
  const [head, body, signature] = raw.split('.') as [string, string, string], header = part(head);
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw refused();
  const key = await keyFor(header.kid);
  if (!key || !verify('RSA-SHA256', Buffer.from(`${head}.${body}`), key, Buffer.from(signature, 'base64url'))) throw refused();
  const claims = part(body), now = Date.now() / 1000;
  if (!issuers.includes(claims.iss as string) || claims.aud !== googleClientId() || typeof claims.exp !== 'number' || claims.exp <= now || typeof claims.iat !== 'number' || claims.iat > now + skewSeconds) throw refused();
  if (typeof claims.sub !== 'string' || !/^[\w-]{1,255}$/.test(claims.sub)) throw refused();
  const verified = claims.email_verified === true || claims.email_verified === 'true';
  const email = verified && typeof claims.email === 'string' && claims.email.length <= 254 ? claims.email.trim().toLowerCase() : null;
  const name = typeof claims.name === 'string' ? claims.name.replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, '').trim().slice(0, 80) || null : null;
  return { sub: claims.sub, email, name, issuedAt: claims.iat * 1000, ownsEmail: !!email && (/@(gmail|googlemail)\.com$/.test(email) || (typeof claims.hd === 'string' && claims.hd !== '')) };
}
