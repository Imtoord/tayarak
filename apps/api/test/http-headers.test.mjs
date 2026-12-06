import 'reflect-metadata';
import '../dist/env.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../dist/app.module.js';
import { configureHttp, securityHeaders } from '../dist/http.js';
import { JsonLogger } from '../dist/logger.js';
import { IdentityService } from '../dist/identity/identity.js';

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
  configureHttp(app, { clientOrigins: ['http://localhost:3000'], trustProxy: 'loopback', environment: 'test' }, new JsonLogger('error', () => {}));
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
    assert.equal(cors.headers.get('access-control-expose-headers'), 'Date,X-Request-Id');
  } finally { await app.close(); }
});

test('HSTS only where TLS is promised', () => {
  for (const environment of ['staging', 'production']) assert.equal(securityHeaders(environment)['Strict-Transport-Security'], 'max-age=31536000');
  for (const environment of ['development', 'test']) assert.equal(securityHeaders(environment)['Strict-Transport-Security'], undefined);
});

test('request IDs, one access line per request, and unexpected errors logged without their message', async () => {
  const lines = [];
  const app = await NestFactory.create(AppModule, { logger: false });
  configureHttp(app, { clientOrigins: ['http://localhost:3000'], trustProxy: 'loopback', environment: 'test' }, new JsonLogger('debug', line => lines.push(JSON.parse(line))));
  await app.listen(0, '127.0.0.1');
  const secret = 'postgresql://tayarak:pw-marker@db.internal/tayarak phone +201001234567 at 30.0444123,31.2357456';
  try {
    const base = await app.getUrl();
    const a = await fetch(`${base}/api/health`), b = await fetch(`${base}/api/health`);
    const idA = a.headers.get('x-request-id'), idB = b.headers.get('x-request-id');
    assert.match(idA, /^[0-9a-f-]{36}$/); assert.notEqual(idA, idB);
    assert.equal((await fetch(`${base}/api/health`, { headers: { 'X-Request-Id': 'proxy-given-1234' } })).headers.get('x-request-id'), 'proxy-given-1234');
    const replaced = (await fetch(`${base}/api/health`, { headers: { 'X-Request-Id': 'bad id<script>' } })).headers.get('x-request-id');
    assert.match(replaced, /^[0-9a-f-]{36}$/);

    // An unexpected failure inside a service: generic 500, and a log line with no message, phone, place or URL.
    app.get(IdentityService).login = async () => { throw Object.assign(new Error(secret), { code: 'P2024' }); };
    const failed = await fetch(`${base}/api/auth/login?phone=%2B201001234567`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone: '+201001234567', password: 'x'.repeat(20) }) });
    assert.equal(failed.status, 500);
    assert.deepEqual(await failed.json(), { statusCode: 500, message: 'Internal server error' });
    const failure = lines.find(l => l.event === 'request.failed');
    assert.deepEqual({ ...failure, time: undefined }, { time: undefined, level: 'error', context: 'Http', event: 'request.failed', requestId: failed.headers.get('x-request-id'), method: 'POST', route: '/api/auth/login', error: 'Error', prismaCode: 'P2024' });

    // Expected refusals keep their answers and are not error lines.
    assert.equal((await fetch(`${base}/api/auth/me`)).status, 401);

    const access = lines.filter(l => l.event === 'request');
    assert.ok(access.some(l => l.route === '/api/health' && l.level === 'debug' && l.status === 200 && Number.isInteger(l.durationMs)));
    assert.ok(access.some(l => l.route === '/api/auth/login' && l.status === 500 && l.level === 'log'));
    assert.ok(access.some(l => l.route === '/api/auth/me' && l.status === 401));
    assert.equal(lines.filter(l => l.level === 'error').length, 1);
    const text = JSON.stringify(lines);
    for (const leak of ['pw-marker', '201001234567', '30.0444123', '31.2357456', 'db.internal', 'phone=', 'xxxxxxxx']) assert.ok(!text.includes(leak), leak);
  } finally { await app.close(); }
});
