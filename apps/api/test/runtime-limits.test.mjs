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
import { Mutations } from '../dist/management/mutations.js';
import { hashPassword, hashingLoad, hashQueue, hashSlots, verifyPassword } from '../dist/identity/password.js';

if (!process.env.TEST_DATABASE_URL || !new URL(process.env.TEST_DATABASE_URL).pathname.endsWith('_test')) throw new Error('Dedicated TEST_DATABASE_URL required');
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.NODE_ENV = 'test';

test('SEC-15: two password hashes at a time, 64 waiting, and an immediate "try again" beyond that', async () => {
  const stored = await hashPassword('a long enough synthetic password');
  const total = hashSlots + hashQueue + 4;
  const results = await Promise.allSettled(Array.from({ length: total }, () => verifyPassword('a long enough synthetic password', stored)));
  const refused = results.filter(r => r.status === 'rejected');
  assert.equal(refused.length, 4);
  assert.ok(refused.every(r => r.reason?.getStatus?.() === 429), 'busy, which is not "this service is not open" (503)');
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

test('a write that ran out of time is rolled back whole and says so (429, never the 503 of a service that is not open), and the same key then does it once', async () => {
  const db = new PrismaClient({ datasourceUrl: process.env.TEST_DATABASE_URL, log: [] });
  // A pool of one, for a request that finds no free connection.
  const one = new URL(process.env.TEST_DATABASE_URL); one.searchParams.set('connection_limit', '1'); const busy = new PrismaClient({ datasourceUrl: one.href, log: [] });
  const user = await db.user.create({ data: { phone: `+1997${Date.now()}`, displayName: 'Synthetic', role: 'CUSTOMER', passwordHash: 'NO_LOGIN_SYNTHETIC' } }), actor = { id: user.id, role: 'CUSTOMER' };
  const within = (client, limits) => new Mutations(new Proxy(client, { get: (target, name) => name === '$transaction' ? (work, options) => target.$transaction(work, { ...options, ...limits }) : target[name] }));
  const name = async () => (await db.user.findUniqueOrThrow({ where: { id: user.id } })).displayName;
  const key = `synthetic-${Date.now()}`; let runs = 0;
  const work = wait => async tx => { runs++; await tx.user.update({ where: { id: user.id }, data: { displayName: 'Changed' } }); await new Promise(done => setTimeout(done, wait)); return { saved: true }; };
  const busyAnswer = error => { assert.equal(error.getStatus?.(), 429, String(error)); assert.match(error.message, /nothing was saved; try again with the same idempotency key/); return true; };
  try {
    await assert.rejects(within(db, { timeout: 400 }).run(actor, key, 'synthetic', {}, work(900)), busyAnswer);
    assert.equal(runs, 1); assert.equal(await name(), 'Synthetic', 'the change of the unfinished work is gone');
    assert.equal(await db.mutationReceipt.count({ where: { actorId: user.id } }), 0);
    let release; const held = new Promise(done => { release = done; }), holder = busy.$transaction(async tx => { await tx.$queryRaw`SELECT 1 AS one`; await held; }, { timeout: 20_000 });
    await new Promise(done => setTimeout(done, 200));
    await assert.rejects(within(busy, { maxWait: 300 }).run(actor, key, 'synthetic', {}, work(0)), busyAnswer);
    release(); await holder; assert.equal(runs, 1, 'it never started');
    const mutations = new Mutations(db);
    assert.deepEqual(await mutations.run(actor, key, 'synthetic', {}, work(0)), { saved: true });
    assert.deepEqual(await mutations.run(actor, key, 'synthetic', {}, work(0)), { saved: true });
    assert.equal(runs, 2, 'done once'); assert.equal(await name(), 'Changed');
  } finally { await db.mutationReceipt.deleteMany({ where: { actorId: user.id } }); await db.user.delete({ where: { id: user.id } }); await busy.$disconnect(); await db.$disconnect(); }
});

test('two writes that wait for each other are both done: PostgreSQL ends one of them, and it runs again', async () => {
  const db = new PrismaClient({ datasourceUrl: process.env.TEST_DATABASE_URL, log: [] }), mutations = new Mutations(db), runs = [0, 0], stamp = Date.now();
  const users = []; for (const i of [0, 1]) users.push(await db.user.create({ data: { phone: `+1996${stamp}${i}`, displayName: '0', role: 'CUSTOMER', passwordHash: 'NO_LOGIN_SYNTHETIC' } }));
  const add = (tx, i) => tx.user.update({ where: { id: users[i].id }, data: { displayName: 'changed', version: { increment: 1 } } });
  let first = 0, both; const met = new Promise(done => { both = done; });
  // Each takes its own row and then the other's, and on the first try neither goes on before both hold one.
  const work = mine => async tx => { runs[mine]++; await add(tx, mine); if (runs[mine] === 1) { if (++first === 2) both(); await met; } await add(tx, 1 - mine); return { mine }; };
  try {
    const answers = await Promise.all([0, 1].map(i => mutations.run({ id: users[i].id, role: 'CUSTOMER' }, `synthetic-${stamp}-${i}`, 'synthetic', {}, work(i), { ownRows: true })));
    assert.deepEqual(answers, [{ mine: 0 }, { mine: 1 }]); assert.ok(runs[0] + runs[1] >= 3, 'one of them ran again');
    for (const { id, version } of users) assert.equal((await db.user.findUniqueOrThrow({ where: { id } })).version, version + 2, 'each change is there once');
  } finally { await db.mutationReceipt.deleteMany({ where: { actorId: { in: users.map(u => u.id) } } }); await db.user.deleteMany({ where: { id: { in: users.map(u => u.id) } } }); await db.$disconnect(); }
});

test('SEC-21: without a terminal and without the variable, provisioning refuses instead of reading a password from a pipe', async () => {
  const env = { ...process.env }; delete env.TAYARAK_BOOTSTRAP_PASSWORD;
  const run = promisify(execFile)(process.execPath, ['scripts/provision.mjs', '+201000000001', 'x', 'CUSTOMER'], { env, windowsHide: true });
  await assert.rejects(run, error => /Run in a terminal/.test(String(error.stderr)));
});
