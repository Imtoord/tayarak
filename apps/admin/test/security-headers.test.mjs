import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { contentSecurityPolicy, staticSecurityHeaders } from '../src/security-headers.mjs';
import nextConfig from '../next.config.mjs';

const directives = policy => Object.fromEntries(policy.split('; ').map(part => { const [name, ...values] = part.split(' '); return [name, values]; }));

test('page policy: scripts only with the nonce, nothing from other origins, no framing', () => {
  const nonce = btoa(crypto.randomUUID());
  const policy = directives(contentSecurityPolicy(nonce));
  assert.deepEqual(policy['script-src'], ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'"]);
  assert.deepEqual(policy['default-src'], ["'self'"]);
  assert.deepEqual(policy['connect-src'], ["'self'"]);
  assert.deepEqual(policy['img-src'], ["'self'", 'blob:', 'data:']);
  assert.deepEqual(policy['worker-src'], ["'self'", 'blob:']);
  for (const name of ['object-src', 'base-uri']) assert.deepEqual(policy[name], ["'none'"]);
  assert.deepEqual(policy['frame-ancestors'], ["'none'"]);
  const all = Object.values(policy).flat();
  assert.ok(!all.includes("'unsafe-eval'") && !all.includes('*') && !all.some(v => /^https?:/.test(v)));
  assert.ok(!policy['script-src'].includes("'unsafe-inline'"));
});

test('development adds only what Next needs to reload code', () => {
  const policy = directives(contentSecurityPolicy(btoa(crypto.randomUUID()), true));
  assert.ok(policy['script-src'].includes("'unsafe-eval'"));
  assert.deepEqual(policy['connect-src'], ["'self'", 'ws:', 'wss:']);
});

test('a nonce must look random and cannot inject directives', () => {
  for (const nonce of ['', 'short', "abc'; script-src *", 'a b c d e f g h i j k l']) assert.throws(() => contentSecurityPolicy(nonce));
});

test('every portal response gets the fixed headers, and the framework is not named', async () => {
  assert.equal(nextConfig.poweredByHeader, false);
  const rules = await nextConfig.headers();
  assert.deepEqual(rules, [{ source: '/:path*', headers: staticSecurityHeaders }]);
  const byName = Object.fromEntries(staticSecurityHeaders.map(h => [h.key, h.value]));
  assert.equal(byName['X-Content-Type-Options'], 'nosniff');
  assert.equal(byName['X-Frame-Options'], 'DENY');
  assert.equal(byName['Referrer-Policy'], 'no-referrer');
  for (const feature of ['camera', 'microphone', 'geolocation', 'payment']) assert.match(byName['Permissions-Policy'], new RegExp(`${feature}=\(\)`));
});

test('middleware gives pages a fresh policy and keeps dropping forwarded addresses on /api', () => {
  const source = readFileSync(new URL('../src/middleware.ts', import.meta.url), 'utf8');
  assert.match(source, /contentSecurityPolicy\(nonce/);
  assert.match(source, /'x-forwarded-for', 'x-real-ip', 'forwarded'/);
  assert.match(readFileSync(new URL('../src/app/layout.tsx', import.meta.url), 'utf8'), /export const dynamic = 'force-dynamic'/);
});
