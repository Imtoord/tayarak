import 'reflect-metadata';
import '../dist/env.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../dist/app.module.js';
import { configureHttp, securityHeaders } from '../dist/http.js';

if (!process.env.TEST_DATABASE_URL || !new URL(process.env.TEST_DATABASE_URL).pathname.endsWith('_test')) throw new Error('Dedicated TEST_DATABASE_URL required');
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.NODE_ENV = 'test';

const expected = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'referrer-policy': 'no-referrer',
  'cross-origin-opener-policy': 'same-origin',
};

test('every API answer carries the security headers and no X-Powered-By, including errors and preflights', async () => {
  const app = await NestFactory.create(AppModule, { logger: false });
  configureHttp(app, { clientOrigins: ['http://localhost:3000'], trustProxy: 'loopback', environment: 'test' });
  await app.listen(0, '127.0.0.1');
  try {
    const base = await app.getUrl();
    const answers = [
      await fetch(`${base}/api/health`),
      await fetch(`${base}/api/no-such-route`),
      await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }),
      await fetch(`${base}/api/auth/me`),
      await fetch(`${base}/api/health`, { method: 'OPTIONS', headers: { Origin: 'http://localhost:3000', 'Access-Control-Request-Method': 'GET' } }),
    ];
    assert.deepEqual(answers.map(a => a.status), [200, 404, 400, 401, 204]);
    for (const answer of answers) {
      for (const [name, value] of Object.entries(expected)) assert.equal(answer.headers.get(name), value, `${answer.url} ${name}`);
      assert.equal(answer.headers.get('x-powered-by'), null);
      assert.equal(answer.headers.get('strict-transport-security'), null, 'no HSTS outside staging and production');
    }
    // CORS still works for the configured origin, and the phone apps can still read Date.
    assert.equal(answers[4].headers.get('access-control-allow-origin'), 'http://localhost:3000');
    const cors = await fetch(`${base}/api/health`, { headers: { Origin: 'http://localhost:3000' } });
    assert.equal(cors.headers.get('access-control-expose-headers'), 'Date');
  } finally { await app.close(); }
});

test('HSTS only where TLS is promised', () => {
  for (const environment of ['staging', 'production']) assert.equal(securityHeaders(environment)['Strict-Transport-Security'], 'max-age=31536000');
  for (const environment of ['development', 'test']) assert.equal(securityHeaders(environment)['Strict-Transport-Security'], undefined);
});
