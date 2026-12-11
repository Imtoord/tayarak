import { createHash, createHmac } from 'node:crypto';
import type { R2Settings } from './media-config';

/**
 * The three calls the API needs from an S3-compatible bucket (Cloudflare R2): put, head and delete one object.
 * Requests are signed with AWS Signature Version 4 (region `auto`, service `s3`) using only node:crypto, so no SDK
 * is added. test/media.test.mjs checks the signer against the example in the AWS S3 documentation.
 */
const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const hmac = (key: string | Buffer, data: string) => createHmac('sha256', key).update(data).digest();
/** RFC 3986 encoding as S3 expects it in a path: every byte but unreserved characters, `/` kept between segments. */
export const encodeKey = (key: string) => key.split('/').map(part => encodeURIComponent(part).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)).join('/');

export interface SignInput {
  method: string; url: URL; headers: Record<string, string>; payloadHash: string;
  accessKeyId: string; secretAccessKey: string; region: string; service: string; at: Date;
}
/** Adds x-amz-date, x-amz-content-sha256 and Authorization to `headers` (all lower case) and returns them. */
export function sign(input: SignInput): Record<string, string> {
  const amzDate = input.at.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, ''), day = amzDate.slice(0, 8);
  const headers: Record<string, string> = { ...Object.fromEntries(Object.entries(input.headers).map(([k, v]) => [k.toLowerCase(), v.trim()])), host: input.url.host, 'x-amz-content-sha256': input.payloadHash, 'x-amz-date': amzDate };
  const names = Object.keys(headers).sort(), signed = names.join(';');
  const query = [...input.url.searchParams].map(([k, v]) => [encodeURIComponent(k), encodeURIComponent(v)]).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, v]) => `${k}=${v}`).join('&');
  const canonical = [input.method, input.url.pathname, query, ...names.map(n => `${n}:${headers[n]}`), '', signed, input.payloadHash].join('\n');
  const scope = `${day}/${input.region}/${input.service}/aws4_request`;
  const toSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256(canonical)].join('\n');
  const key = hmac(hmac(hmac(hmac(`AWS4${input.secretAccessKey}`, day), input.region), input.service), 'aws4_request');
  headers.authorization = `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope},SignedHeaders=${signed},Signature=${createHmac('sha256', key).update(toSign).digest('hex')}`;
  return headers;
}

export interface ObjectStore {
  put(key: string, body: Buffer, contentType: string, cacheControl: string): Promise<void>;
  /** The stored size, or null when there is no such object. */
  head(key: string): Promise<number | null>;
  /** Succeeds also when the object is already gone. */
  delete(key: string): Promise<void>;
}

export class StoreError extends Error {
  constructor(readonly operation: string, readonly status: number) { super(`Object storage ${operation} failed with HTTP ${status}`); this.name = 'StoreError'; }
}

/** An S3 bucket over HTTPS, path style (`<endpoint>/<bucket>/<key>`), which R2 supports on its account endpoint. */
export class S3Store implements ObjectStore {
  constructor(private readonly settings: R2Settings, private readonly timeoutMs = 20_000) {}
  private async call(method: 'PUT' | 'HEAD' | 'DELETE', key: string, body?: Buffer, extra: Record<string, string> = {}) {
    const url = new URL(`${this.settings.endpoint}/${this.settings.bucket}/${encodeKey(key)}`);
    const headers = sign({ method, url, headers: extra, payloadHash: body ? sha256(body) : sha256(''), accessKeyId: this.settings.accessKeyId, secretAccessKey: this.settings.secretAccessKey, region: 'auto', service: 's3', at: new Date() });
    delete headers.host; // fetch sets it from the URL
    return fetch(url, { method, headers, body: body ? new Uint8Array(body) : undefined, redirect: 'error', signal: AbortSignal.timeout(this.timeoutMs) });
  }
  async put(key: string, body: Buffer, contentType: string, cacheControl: string) {
    const r = await this.call('PUT', key, body, { 'content-type': contentType, 'cache-control': cacheControl });
    await r.arrayBuffer().catch(() => undefined);
    if (!r.ok) throw new StoreError('put', r.status);
  }
  async head(key: string) {
    const r = await this.call('HEAD', key);
    if (r.status === 404) return null;
    if (!r.ok) throw new StoreError('head', r.status);
    const size = Number(r.headers.get('content-length'));
    return Number.isSafeInteger(size) ? size : null;
  }
  async delete(key: string) {
    const r = await this.call('DELETE', key);
    await r.arrayBuffer().catch(() => undefined);
    if (!r.ok && r.status !== 404) throw new StoreError('delete', r.status);
  }
}

/** A bucket in memory for tests and the offline demo. */
export class MemoryStore implements ObjectStore {
  readonly objects = new Map<string, { body: Buffer; contentType: string; cacheControl: string }>();
  failing = false;
  async put(key: string, body: Buffer, contentType: string, cacheControl: string) { if (this.failing) throw new StoreError('put', 503); this.objects.set(key, { body: Buffer.from(body), contentType, cacheControl }); }
  async head(key: string) { if (this.failing) throw new StoreError('head', 503); return this.objects.get(key)?.body.length ?? null; }
  async delete(key: string) { if (this.failing) throw new StoreError('delete', 503); this.objects.delete(key); }
}
