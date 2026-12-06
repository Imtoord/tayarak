import 'reflect-metadata';
import '../dist/env.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../dist/app.module.js';
import { configureHttp } from '../dist/http.js';
import { parseTrustProxy } from '../dist/config.js';
import { JsonLogger } from '../dist/logger.js';

if (!process.env.TEST_DATABASE_URL || !new URL(process.env.TEST_DATABASE_URL).pathname.endsWith('_test')) throw new Error('Dedicated TEST_DATABASE_URL required');
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.NODE_ENV = 'test';

// The per-address sign-in limit (10 a minute) counts req.ip, which is what TRUST_PROXY controls.
// Each request has an empty body, so it is counted and then refused as invalid: no account or row is touched.
async function withApp(trustProxy, run) {
  const app = await NestFactory.create(AppModule, { logger: false });
  configureHttp(app, { clientOrigins: ['http://localhost:3000'], trustProxy: parseTrustProxy(trustProxy), environment: 'test' }, new JsonLogger('error', () => {}));
  await app.listen(0, '127.0.0.1');
  try { await run(await app.getUrl()); } finally { await app.close(); }
}
async function attempts(base, forwardedFor) {
  const statuses = [];
  for (let i = 0; i < 11; i++) {
    const response = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(forwardedFor ? { 'X-Forwarded-For': forwardedFor(i) } : {}) }, body: '{}' });
    statuses.push(response.status);
  }
  return statuses;
}
const limited = statuses => statuses.includes(429);

test('loopback (the default): a proxy on this machine may name the caller, so callers are counted apart', async () => {
  await withApp(undefined, async base => {
    assert.equal(limited(await attempts(base, i => `198.51.100.${i + 1}`)), false);
    const same = await attempts(base, () => '203.0.113.7');
    assert.equal(same.at(-1), 429, 'the eleventh attempt from one address is refused');
  });
});

test('a caller that is not a trusted proxy cannot pick its own address to escape the limit', async () => {
  await withApp('192.0.2.10', async base => {
    const statuses = await attempts(base, i => `198.51.100.${i + 1}`);
    assert.equal(statuses.at(-1), 429);
  });
});

test('only the entry the trusted proxy added is believed, not ones the caller sent before it', async () => {
  await withApp('loopback', async base => {
    // The caller forges a different first entry each time; the proxy (here: this machine) appended the real one last.
    const statuses = await attempts(base, i => `198.51.100.${i + 1}, 203.0.113.9`);
    assert.equal(statuses.at(-1), 429);
  });
});

test('a hop count trusts exactly that many proxies', async () => {
  await withApp('1', async base => {
    assert.equal(limited(await attempts(base, i => `198.51.100.${i + 1}`)), false);
    assert.equal((await attempts(base, i => `198.51.100.${i + 1}, 203.0.113.9`)).at(-1), 429);
  });
});
