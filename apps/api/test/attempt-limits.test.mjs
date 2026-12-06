import 'reflect-metadata';
import '../dist/env.js';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { after, test } from 'node:test';
import { NestFactory } from '@nestjs/core';
import { PrismaClient } from '@prisma/client';
import { AppModule } from '../dist/app.module.js';
import { configureHttp } from '../dist/http.js';
import { parseTrustProxy } from '../dist/config.js';
import { JsonLogger } from '../dist/logger.js';

if (!process.env.TEST_DATABASE_URL || !new URL(process.env.TEST_DATABASE_URL).pathname.endsWith('_test')) throw new Error('Dedicated TEST_DATABASE_URL required');
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.NODE_ENV = 'test';

// Roadmap F5c: the request limits live in PostgreSQL, so two API instances share them (SEC-06, P1-03).
const db = new PrismaClient({ datasourceUrl: process.env.TEST_DATABASE_URL, log: [] });
const apps = [];
after(async () => { await db.attemptCounter.deleteMany({}); await db.$disconnect(); for (const app of apps) await app.close(); });

async function instance() {
  const app = await NestFactory.create(AppModule, { logger: false });
  configureHttp(app, { clientOrigins: ['http://localhost:3000'], trustProxy: parseTrustProxy('loopback'), environment: 'test' }, new JsonLogger('error', () => {}));
  await app.listen(0, '127.0.0.1');
  apps.push(app);
  return app.getUrl();
}
// An empty body is counted and then refused as invalid (400), so no account or row is touched.
const attempt = async (base, address) => (await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': address }, body: '{}' })).status;
const hashOf = (scope, key) => createHash('sha256').update(`${scope}\u0000${key}`).digest('hex');

test('two API instances share one limit: ten sign-in attempts from one address in a minute, then refused on both', async () => {
  const [first, second] = [await instance(), await instance()];
  const address = '192.0.2.77';
  await db.attemptCounter.deleteMany({ where: { scope: 'login:address', keyHash: hashOf('login:address', address) } });
  const statuses = [];
  for (let i = 0; i < 10; i++) statuses.push(await attempt(i % 2 ? second : first, address));
  assert.deepEqual(statuses, Array(10).fill(400), 'five attempts on each instance stay within the limit of ten');
  assert.equal(await attempt(first, address), 429);
  assert.equal(await attempt(second, address), 429, 'a second instance does not reset the count');
  assert.equal(await attempt(second, '192.0.2.78'), 400, 'another address has its own count');

  // A restart does not reset it either: a fresh instance reads the same row.
  assert.equal(await attempt(await instance(), address), 429);

  // The row holds a hash, never the address itself, and expires a minute after the first attempt.
  const rows = await db.attemptCounter.findMany({ where: { scope: 'login:address' } });
  assert.ok(rows.every(row => /^[0-9a-f]{64}$/.test(row.keyHash)) && !JSON.stringify(rows).includes('192.0.2.'));
  const row = rows.find(r => r.keyHash === hashOf('login:address', address));
  assert.equal(row.count, 13);
  const left = row.until.getTime() - Date.now();
  assert.ok(left > 0 && left <= 60_000, `window ends within a minute (${left} ms)`);

  // When the window has passed, the count starts again from one.
  await db.$executeRaw`UPDATE "AttemptCounter" SET "until" = clock_timestamp() - interval '1 second' WHERE "keyHash" = ${row.keyHash}`;
  assert.equal(await attempt(first, address), 400);
  assert.equal((await db.attemptCounter.findUnique({ where: { scope_keyHash: { scope: 'login:address', keyHash: row.keyHash } } })).count, 1);
});

test('the database refuses a counter that is not a hash, or not positive', async () => {
  const bad = [
    db.$executeRaw`INSERT INTO "AttemptCounter" ("scope", "keyHash", "count", "until") VALUES ('login:address', '192.0.2.1', 1, now())`,
    db.$executeRaw`INSERT INTO "AttemptCounter" ("scope", "keyHash", "count", "until") VALUES ('login:address', ${hashOf('x', 'y')}, 0, now())`,
    db.$executeRaw`INSERT INTO "AttemptCounter" ("scope", "keyHash", "count", "until") VALUES ('', ${hashOf('x', 'z')}, 1, now())`,
  ];
  for (const statement of bad) await assert.rejects(statement, /AttemptCounter_values_valid/);
});
