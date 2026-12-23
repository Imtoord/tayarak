import { createCipheriv, createECDH, createPrivateKey, ECDH, hkdfSync, KeyObject, randomBytes, sign } from 'node:crypto';

/**
 * Push to a browser (the shops' portal), by the open Web Push standard: RFC 8030 (the request), RFC 8291 (the body,
 * encrypted for that one browser) and RFC 8292 (VAPID, our signature). No account and no SDK: the browser names its own
 * push service, and our key pair proves that the sender is the one the person allowed.
 *
 * - WEB_PUSH_PRIVATE_KEY: the P-256 private key, 32 bytes in base64url (a secret; docs/production/PUSH.md makes one).
 *   Unset: off. Changing it later drops every browser until the person opens the portal again.
 * - WEB_PUSH_SUBJECT: an https address or mailto: that the push services may use to reach the operator.
 *
 * Kept free of Nest imports so config.ts can read it.
 */
export type WebSubscription = { endpoint: string; keys: { p256dh: string; auth: string } };
type Env = Record<string, string | undefined>;

/** The browsers' own push services. The endpoint comes from the client, so nothing else is ever called. */
const services = [/^fcm\.googleapis\.com$/, /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/, /^([a-z0-9-]+\.)*push\.apple\.com$/, /^([a-z0-9-]+\.)*notify\.windows\.com$/];
const bytes = (value: unknown, length: number): Buffer | null => {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+={0,2}$/.test(value)) return null;
  const raw = Buffer.from(value, 'base64url');
  return raw.length === length ? raw : null;
};

function publicKeyOf(secret: Buffer) { const pair = createECDH('prime256v1'); pair.setPrivateKey(secret); return pair.getPublicKey(); }

export function webPushProblems(env: Env = process.env): string[] {
  const key = env.WEB_PUSH_PRIVATE_KEY?.trim() ?? '', subject = env.WEB_PUSH_SUBJECT?.trim() ?? '';
  if (!key) return [];
  const problems: string[] = [];
  try { const raw = bytes(key, 32); if (!raw) throw new Error(); publicKeyOf(raw); } catch { problems.push('WEB_PUSH_PRIVATE_KEY must be a P-256 private key: 32 bytes in base64url'); }
  if (!/^(https:\/\/|mailto:)\S+$/.test(subject)) problems.push('WEB_PUSH_PRIVATE_KEY needs WEB_PUSH_SUBJECT, an https:// or mailto: address');
  if (env.WEB_PUSH_TEST_ORIGIN && env.NODE_ENV !== 'test') problems.push('WEB_PUSH_TEST_ORIGIN is for NODE_ENV=test only');
  return problems;
}

/** Reads a subscription as the browser gives it and writes it one way, so the same browser is always the same row. */
export function webSubscription(value: string, env: Env = process.env): WebSubscription | null {
  let raw: unknown;
  try { raw = JSON.parse(value); } catch { return null; }
  const { endpoint, keys } = (raw ?? {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  if (typeof endpoint !== 'string' || endpoint.length > 2000) return null;
  let url: URL;
  try { url = new URL(endpoint); } catch { return null; }
  const test = env.NODE_ENV === 'test' && !!env.WEB_PUSH_TEST_ORIGIN && url.origin === env.WEB_PUSH_TEST_ORIGIN;
  if (!test && (url.protocol !== 'https:' || url.port || url.username || url.password || !services.some(name => name.test(url.hostname)))) return null;
  const p256dh = bytes(keys?.p256dh, 65), auth = bytes(keys?.auth, 16);
  if (!p256dh || p256dh[0] !== 4 || !auth) return null;
  try { ECDH.convertKey(p256dh, 'prime256v1'); } catch { return null; } // not a point of the curve
  return { endpoint: url.href, keys: { p256dh: p256dh.toString('base64url'), auth: auth.toString('base64url') } };
}

/** RFC 8291: one aes128gcm record that only this browser can open. [secret] and [salt] are given only by the test vector. */
export function encryptForBrowser(text: string, keys: WebSubscription['keys'], secret?: Buffer, salt = randomBytes(16)): Buffer {
  const browser = Buffer.from(keys.p256dh, 'base64url'), auth = Buffer.from(keys.auth, 'base64url'), pair = createECDH('prime256v1');
  if (secret) pair.setPrivateKey(secret); else pair.generateKeys();
  const mine = pair.getPublicKey();
  const shared = Buffer.from(hkdfSync('sha256', pair.computeSecret(browser), auth, Buffer.concat([Buffer.from('WebPush: info\0'), browser, mine]), 32));
  const key = Buffer.from(hkdfSync('sha256', shared, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', shared, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const cipher = createCipheriv('aes-128-gcm', key, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(text), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const size = Buffer.alloc(4); size.writeUInt32BE(4096);
  return Buffer.concat([salt, size, Buffer.from([mine.length]), mine, body]);
}

/** What a send that was not even tried says. */
export const leftAlone = 'The push service does not answer; left alone for half a minute';
/**
 * A push service that is down lets every request run out of time (10 s). The phone or browser it happened to is then left
 * alone for half a minute, and with three of them silent so is their whole service. A round of pushes costs seconds, not
 * minutes, and the people on the other services do not wait for it. The notices stay and are tried again later.
 */
export class Patience {
  private readonly silent = new Map<string, { service: string; until: number }>();
  async send<T>(service: string, device: string, work: () => Promise<T>): Promise<T> {
    const started = Date.now();
    for (const [key, entry] of this.silent) if (entry.until <= started) this.silent.delete(key);
    if (this.silent.has(device) || [...this.silent.values()].filter(entry => entry.service === service).length >= 3) throw new Error(leftAlone);
    try { return await work(); }
    catch (error) { if (Date.now() - started > 5000) this.silent.set(device, { service, until: Date.now() + 30_000 }); throw error; }
  }
}

export class WebPushSender {
  readonly publicKey: string;
  private readonly signer: KeyObject;
  private readonly patience = new Patience();
  constructor(key: string, private readonly subject: string) {
    const secret = Buffer.from(key, 'base64url'), open = publicKeyOf(secret);
    this.publicKey = open.toString('base64url');
    this.signer = createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', d: secret.toString('base64url'), x: open.subarray(1, 33).toString('base64url'), y: open.subarray(33).toString('base64url') } });
  }
  private authorization(audience: string) {
    const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: audience, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: this.subject })}`;
    return `vapid t=${unsigned}.${sign('sha256', Buffer.from(unsigned), { key: this.signer, dsaEncoding: 'ieee-p1363' }).toString('base64url')}, k=${this.publicKey}`;
  }
  /** [token] is a stored subscription. A browser that is gone, or a row that no longer reads, is UNREGISTERED. */
  async send(token: string, message: Record<string, string>): Promise<'SENT' | 'UNREGISTERED'> {
    const to = webSubscription(token);
    if (!to) return 'UNREGISTERED';
    // Ten minutes: a computer that wakes up later gets the state from the page, not yesterday's alerts.
    const { origin } = new URL(to.endpoint), res = await this.patience.send(origin, to.endpoint, () => fetch(to.endpoint, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10_000), body: new Uint8Array(encryptForBrowser(JSON.stringify(message), to.keys)),
      headers: { authorization: this.authorization(origin), 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: '600', urgency: 'high' } }));
    await res.body?.cancel().catch(() => undefined);
    // 403: the person allowed another key (ours changed); the portal subscribes again when it is next opened.
    if ([403, 404, 410].includes(res.status)) return 'UNREGISTERED';
    if (!res.ok) throw new Error(`Web push failed with ${res.status}`);
    return 'SENT';
  }
}

let cached: { key: string; sender: WebPushSender | null } | undefined;
export function webPushSender(env: Env = process.env): WebPushSender | null {
  const key = [env.WEB_PUSH_PRIVATE_KEY, env.WEB_PUSH_SUBJECT, env.WEB_PUSH_TEST_ORIGIN, env.NODE_ENV].join('|');
  if (cached?.key !== key) cached = { key, sender: env.WEB_PUSH_PRIVATE_KEY?.trim() && !webPushProblems(env).length ? new WebPushSender(env.WEB_PUSH_PRIVATE_KEY.trim(), env.WEB_PUSH_SUBJECT!.trim()) : null };
  return cached.sender;
}
