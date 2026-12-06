import 'reflect-metadata';
import '../dist/env.js';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { test } from 'node:test';
import { NestFactory } from '@nestjs/core';
import { PrismaClient } from '@prisma/client';
import { AppModule } from '../dist/app.module.js';
import { DispatchService } from '../dist/logistics/dispatch.js';
import { hashPassword, hashingLoad, hashQueue, hashSlots, verifyPassword } from '../dist/identity/password.js';

if (!process.env.TEST_DATABASE_URL || !new URL(process.env.TEST_DATABASE_URL).pathname.endsWith('_test')) throw new Error('Dedicated TEST_DATABASE_URL required');
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.NODE_ENV = 'test';

test('SEC-15: two password hashes at a time, 64 waiting, and an immediate 503 beyond that', async () => {
  const stored = await hashPassword('a long enough synthetic password');
  const total = hashSlots + hashQueue + 4;
  const results = await Promise.allSettled(Array.from({ length: total }, () => verifyPassword('a long enough synthetic password', stored)));
  const refused = results.filter(r => r.status === 'rejected');
  assert.equal(refused.length, 4);
  assert.ok(refused.every(r => r.reason?.getStatus?.() === 503));
  assert.ok(results.filter(r => r.status === 'fulfilled').every(r => r.value === true), 'every admitted check still answers correctly');
  assert.deepEqual(hashingLoad(), { running: 0, waiting: 0 }, 'every slot is given back');
  assert.equal(await verifyPassword('the wrong synthetic password!!', stored), false);
});

test('SEC-19: only the instance holding the advisory lock runs a dispatch worker round', async () => {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: false });
  const other = new PrismaClient({ datasourceUrl: process.env.TEST_DATABASE_URL, log: [] });
  try {
    const dispatch = app.get(DispatchService);
    let rounds = 0;
    dispatch.tickSystem = async () => { rounds++; }; // the round itself is tested elsewhere; here only who runs it
    // Another instance is in the middle of a round: it holds the lock in its own transaction.
    let release; const held = new Promise(resolve => { release = resolve; }); let locked;
    const lockTaken = new Promise(resolve => { locked = resolve; });
    const holder = other.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('tayarak:dispatch-worker', 0))`;
      locked(); await held;
    }, { timeout: 30_000 });
    await lockTaken;
    assert.equal(await dispatch.leaderTick(), false);
    assert.equal(rounds, 0, 'this instance skipped the round');
    release(); await holder;
    assert.equal(await dispatch.leaderTick(), true);
    assert.equal(rounds, 1);
  } finally { await other.$disconnect(); await app.close(); }
});

test('SEC-21: without a terminal and without the variable, provisioning refuses instead of reading a password from a pipe', async () => {
  const env = { ...process.env }; delete env.TAYARAK_BOOTSTRAP_PASSWORD;
  const run = promisify(execFile)(process.execPath, ['scripts/provision.mjs', '+201000000001', 'x', 'CUSTOMER'], { env, windowsHide: true });
  await assert.rejects(run, error => /Run in a terminal/.test(String(error.stderr)));
});
