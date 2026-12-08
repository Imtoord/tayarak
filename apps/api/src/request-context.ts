import { AsyncLocalStorage } from 'node:async_hooks';
import { IncomingMessage } from 'node:http';
import { isIP } from 'node:net';

/**
 * Who made the current request, for the audit log (SEC-08, P2-10). Set by the request middleware (http.ts); empty in
 * workers, scripts and tests that do not go through HTTP.
 *
 * The audit log is kept without end, so it stores only a network prefix, not the full address: IPv4 /24, IPv6 /48.
 * That is enough to see that actions came from one place or from many, without keeping a person's exact address.
 * The user agent is cut to 200 characters.
 */
export const requestContext = new AsyncLocalStorage<{ req: IncomingMessage & { ip?: string } }>();

export function ipPrefix(address: string | undefined): string | null {
  if (!address) return null;
  const ip = address.startsWith('::ffff:') && isIP(address.slice(7)) === 4 ? address.slice(7) : address;
  if (isIP(ip) === 4) return ip.split('.').slice(0, 3).join('.') + '.0/24';
  if (isIP(ip) === 6) {
    const [head, tail = ''] = ip.split('::'), left = head ? head.split(':') : [], right = tail ? tail.split(':') : [];
    const full = [...left, ...Array(8 - left.length - right.length).fill('0'), ...right];
    return full.slice(0, 3).map(part => part.toLowerCase().replace(/^0+(?=.)/, '')).join(':') + '::/48';
  }
  return null;
}

/** Spread into every AuditLog row: `{ ...requestOrigin(), actorId, action, … }`. */
export function requestOrigin(): { ipPrefix?: string; userAgent?: string } {
  const req = requestContext.getStore()?.req;
  if (!req) return {};
  const prefix = ipPrefix(req.ip ?? req.socket?.remoteAddress), agent = req.headers['user-agent'];
  return { ...(prefix ? { ipPrefix: prefix } : {}), ...(typeof agent === 'string' && agent ? { userAgent: agent.slice(0, 200) } : {}) };
}
