import 'reflect-metadata';
import '../dist/env.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { databaseUrl } from '../dist/database/url.js';
import { loadConfig } from '../dist/config.js';
import { PrismaService } from '../dist/database/prisma.service.js';

const base = 'postgresql://tayarak:pw@127.0.0.1:5432/tayarak?schema=public';
const params = env => Object.fromEntries(new URL(databaseUrl({ DATABASE_URL: base, ...env })).searchParams);

test('defaults: 10 s pool wait, 15 s statements, 60 s idle transactions, Prisma pool size, schema kept', () => {
  assert.deepEqual(params({}), { schema: 'public', pool_timeout: '10', options: '-c statement_timeout=15000 -c idle_in_transaction_session_timeout=60000' });
});

test('settings apply, and what DATABASE_URL already says wins', () => {
  assert.deepEqual(params({ DB_POOL_SIZE: '8', DB_POOL_TIMEOUT_SECONDS: '5', DB_STATEMENT_TIMEOUT_MS: '30000', DB_IDLE_TRANSACTION_TIMEOUT_MS: '20000' }),
    { schema: 'public', connection_limit: '8', pool_timeout: '5', options: '-c statement_timeout=30000 -c idle_in_transaction_session_timeout=20000' });
  const given = new URL(databaseUrl({ DATABASE_URL: `${base}&connection_limit=2&pool_timeout=3&options=-c%20statement_timeout%3D500`, DB_POOL_SIZE: '9' })).searchParams;
  assert.equal(given.get('connection_limit'), '2'); assert.equal(given.get('pool_timeout'), '3'); assert.equal(given.get('options'), '-c statement_timeout=500');
});

test('out-of-range values refuse startup, naming the setting only', () => {
  const env = { NODE_ENV: 'development', DATABASE_URL: base, IDENTITY_STAFF_MFA_REQUIRED: 'false' };
  for (const [name, value] of [['DB_POOL_SIZE', '0'], ['DB_POOL_SIZE', '101'], ['DB_POOL_SIZE', 'ten'], ['DB_POOL_TIMEOUT_SECONDS', '0'], ['DB_POOL_TIMEOUT_SECONDS', '61'],
    ['DB_STATEMENT_TIMEOUT_MS', '999'], ['DB_STATEMENT_TIMEOUT_MS', '1.5'], ['DB_IDLE_TRANSACTION_TIMEOUT_MS', '700000']]) {
    assert.throws(() => loadConfig({ ...env, [name]: value }), error => error.problems.some(p => p.startsWith(`${name} must be`)) && !error.message.includes('pw@'), `${name}=${value}`);
  }
  loadConfig({ ...env, DB_POOL_SIZE: '10', DB_STATEMENT_TIMEOUT_MS: '1000' });
});

test('the API connection really carries the limits, and PostgreSQL cancels a statement that runs too long', async () => {
  if (!process.env.TEST_DATABASE_URL || !new URL(process.env.TEST_DATABASE_URL).pathname.endsWith('_test')) throw new Error('Dedicated TEST_DATABASE_URL required');
  const saved = { DATABASE_URL: process.env.DATABASE_URL, DB_STATEMENT_TIMEOUT_MS: process.env.DB_STATEMENT_TIMEOUT_MS };
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  try {
    const normal = new PrismaService();
    try {
      const [row] = await normal.$queryRawUnsafe("SELECT current_setting('statement_timeout') AS statement, current_setting('idle_in_transaction_session_timeout') AS idle");
      assert.deepEqual(row, { statement: '15s', idle: '1min' });
    } finally { await normal.$disconnect(); }
    process.env.DB_STATEMENT_TIMEOUT_MS = '1000';
    const short = new PrismaService();
    try {
      const started = Date.now();
      await assert.rejects(short.$queryRawUnsafe('SELECT pg_sleep(3)'), error => error.code === 'P2010' && /57014|statement timeout|canceling statement/i.test(String(error.meta?.code) + String(error.meta?.message) + error.message));
      assert.ok(Date.now() - started < 2900, 'cancelled before the sleep ended');
    } finally { await short.$disconnect(); }
  } finally {
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});
