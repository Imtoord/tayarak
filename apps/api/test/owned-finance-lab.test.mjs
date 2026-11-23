import '../dist/env.js';
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { financeLabTarget, openOwnedFinanceSchema } from '../scripts/owned-finance-schema.mjs';

const options = { allow: true, developmentUrl: process.env.DATABASE_URL, testUrl: process.env.TEST_DATABASE_URL, environment: 'test' };
financeLabTarget(options);
const models = ['sandboxFundingIntent','sandboxFundingConsent','sandboxFundingTransfer','sandboxFinancialJournal','sandboxFinancialLine','sandboxFundingClaim','sandboxFundingClaimEvent','sandboxFundingAcknowledgement','sandboxFundingConfirmation','sandboxFundingInstruction','sandboxFundingInstructionEvent','sandboxFundingExecutionAttempt','sandboxFundingOutgoingObservation','sandboxFundingOutgoingConflict','sandboxFundingBeneficiaryAcknowledgement','sandboxFinanceMutationFence','sandboxFundingOutgoingReceipt','sandboxFinanceReviewEvent','sandboxCustodyEvent'];
async function counts() {
  const result = {};
  for (const [label, url] of [['dev', options.developmentUrl], ['test', options.testUrl]]) {
    const db = new PrismaClient({ datasourceUrl: url });
    // One consistent public snapshot on one connection avoids a cold pool burst
    // during lab shutdown; every table/count assertion remains mandatory.
    try { result[label] = await db.$transaction(models.map(m => db[m].count()), { isolationLevel: 'RepeatableRead' }); } finally { await db.$disconnect(); }
  }
  return result;
}
it('requires explicit local public dev/test ownership and refuses production or existing schema adoption', () => {
  for (const change of [{ allow: false }, { environment: 'production' }, { testUrl: options.developmentUrl },
    { developmentUrl: options.testUrl }, { testUrl: 'postgresql://localhost/tayarak_test?schema=public_elsewhere' },
    { testUrl: 'postgresql://example.org/tayarak_test' }, { developmentUrl: 'postgresql://example.org/tayarak_dev' },
    { testUrl: 'postgresql://localhost/tayarak_test?schema=public&schema=foreign' },
    { testUrl: 'file:///tayarak_test' }, { testUrl: 'not a URL' }]) {
    assert.throws(() => financeLabTarget({ ...options, ...change }), /required/);
  }
});
it('migrates a fresh nonce-owned schema and refuses changed ownership before dropping only its own schema', { timeout: 120000 }, async () => {
  const before = await counts(), lab = await openOwnedFinanceSchema(options);
  const db = new PrismaClient({ datasourceUrl: lab.databaseUrl });
  let nonce;
  try {
    assert.match(lab.schema, /^tayarak_finance_demo_[a-f0-9]{24}$/);
    assert.equal((await db.$queryRawUnsafe(`SELECT count(*)::int AS count FROM "${lab.schema}"._prisma_migrations WHERE finished_at IS NOT NULL`))[0].count, 31);
    nonce = (await db.$queryRawUnsafe("SELECT obj_description(oid, 'pg_namespace') AS nonce FROM pg_namespace WHERE nspname=$1", lab.schema))[0].nonce;
    await db.$executeRawUnsafe(`COMMENT ON SCHEMA "${lab.schema}" IS 'CHANGED_SYNTHETIC_OWNER'`);
    await assert.rejects(lab.close(), /ownership changed/);
    assert.equal((await db.$queryRawUnsafe(`SELECT count(*)::int AS count FROM "${lab.schema}"._prisma_migrations`))[0].count, 31);
    assert.deepEqual(await counts(), before);
  } finally {
    if (nonce) { assert.match(nonce, /^tayarak-owned-finance-lab:[a-f0-9]{64}$/); await db.$executeRawUnsafe(`COMMENT ON SCHEMA "${lab.schema}" IS '${nonce}'`); }
    await db.$disconnect(); await Promise.all([lab.close(), lab.close()]); await lab.close();
  }
  const admin = new PrismaClient({ datasourceUrl: options.testUrl });
  try { assert.equal((await admin.$queryRaw`SELECT count(*)::int AS count FROM information_schema.schemata WHERE schema_name=${lab.schema}`)[0].count, 0); } finally { await admin.$disconnect(); }
  assert.deepEqual(await counts(), before);
});

it('runs consent/unverified-claim HTTP journeys in the isolated lab, blocks proof/posting and cleans immutable fixtures without public changes', { timeout: 150000 }, async () => {
  const marker = new URL('../../../.local/owned-finance-lab.json', import.meta.url);
  await assert.rejects(readFile(marker), /ENOENT/); // Never adopt/stop another run.
  const before = await counts(), socket = createServer();
  await new Promise(r => socket.listen(0, '127.0.0.1', r)); const port = socket.address().port;
  await new Promise(r => socket.close(r));
  const child = spawn(process.execPath, ['scripts/owned-finance-lab.mjs'], {
    cwd: new URL('..', import.meta.url), env: { ...process.env, NODE_ENV: 'test', ALLOW_SYNTHETIC_FINANCE_LAB: 'true', FINANCE_LAB_PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  // Drain without printing credentials or raw service output on a failure.
  child.stdout.resume(); child.stderr.resume();
  let exited = false, meta, scoped;
  const exit = new Promise(r => child.once('exit', code => { exited = true; r(code); }));
  async function request(path, token, method = 'GET', body, key = randomUUID()) {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, { method,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json', 'Idempotency-Key': key },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(15000) });
    return { status: r.status, body: await r.json() };
  }
  try {
    const deadline = Date.now() + 90000;
    while (Date.now() < deadline && !exited) {
      try { const m = JSON.parse(await readFile(marker, 'utf8')); if (m.mode === 'SYNTHETIC_OWNED_FINANCE_SCHEMA_ONLY') { meta = m; break; } } catch { /* owned startup not ready */ }
      await new Promise(r => setTimeout(r, 150));
    }
    assert.ok(meta, 'Owned finance lab did not become ready');
    assert.equal(meta.apiOrigin, `http://127.0.0.1:${port}`); assert.equal(meta.providerSending, false);
    const status = await fetch(meta.apiOrigin + '/__owned-finance-lab/status'); assert.equal(status.status, 403);
    async function login(kind) { const r = await request('/api/auth/login', null, 'POST', meta.credentials[kind]); assert.equal(r.status, 200); return r.body.accessToken; }
    const customer = await login('customer'), finance = await login('finance'), merchant = await login('merchant');
    const order = await request(`/api/orders/${meta.orderId}`, customer); assert.equal(order.status, 200);
    const vendor = order.body.vendorOrders[0];
    const snapshot = await request(`/api/vendor-orders/${vendor.id}/funding-arrangement`, customer);
    assert.equal(snapshot.status, 200); assert.equal(snapshot.body.transfersEnabled, false);
    const body = { mode: 'CUSTOMER_DIRECT', rail: 'SANDBOX_MANUAL', expectedOrderVersion: snapshot.body.snapshot.orderVersion,
      expectedGoodsPiasters: snapshot.body.snapshot.goodsPiasters, termsVersion: snapshot.body.termsVersion, consent: true };
    const key = randomUUID(), consent = await request(`/api/vendor-orders/${vendor.id}/funding-arrangement`, customer, 'POST', body, key);
    assert.equal(consent.status, 201); assert.equal(consent.body.verifiedFunds, false);
    assert.deepEqual(await request(`/api/vendor-orders/${vendor.id}/funding-arrangement`, customer, 'POST', body, key), consent);
    const claim = await request(`/api/finance/arrangements/${consent.body.id}/claims`, customer, 'POST', {
      flow: 'CUSTOMER_TO_MERCHANT', amountPiasters: body.expectedGoodsPiasters, evidenceToken: `sandbox_${randomUUID()}` });
    assert.equal(claim.status, 201); assert.equal(claim.body.verifiedFunds, false);
    const ack = await request(`/api/finance/claims/${claim.body.id}/acknowledgement`, merchant, 'POST', { expectedVersion: 1, amountPiasters: body.expectedGoodsPiasters, acknowledge: true });
    assert.equal(ack.status, 201); assert.equal(ack.body.verifiedFunds, false);
    const denied = await request(`/api/finance/claims/${claim.body.id}/sandbox-confirmation`, finance, 'POST', { expectedVersion: 1, eventBody: '{}', signature: 'v1=' + '0'.repeat(64) });
    assert.equal(denied.status, 503);
    const url = new URL(options.testUrl); url.searchParams.set('schema', meta.schema);
    scoped = new PrismaClient({ datasourceUrl: url.href });
    assert.equal(await scoped.sandboxFundingIntent.count(), 1);
    assert.equal(await scoped.sandboxFundingConsent.count(), 1);
    assert.equal(await scoped.sandboxFundingTransfer.count(), 0);
    assert.equal(await scoped.sandboxFinancialJournal.count(), 0);
    await assert.rejects(scoped.sandboxFundingIntent.delete({ where: { id: consent.body.id } }), /append only/);
    assert.deepEqual(await counts(), before);
  } finally {
    if (scoped) await scoped.$disconnect();
    if (!exited) {
      const owned = meta ?? JSON.parse(await readFile(marker, 'utf8'));
      const stops = await Promise.all([1, 2].map(() => fetch(`http://127.0.0.1:${port}/__owned-finance-lab/stop`, { method: 'POST', headers: { 'x-demo-control': owned.runId }, signal: AbortSignal.timeout(3000) })));
      assert.ok(stops.every(stop => stop.status === 202));
    }
    const code = await exit; if (meta) assert.equal(code, 0);
  }
  await assert.rejects(readFile(marker), /ENOENT/);
  assert.deepEqual(await counts(), before);
  const admin = new PrismaClient({ datasourceUrl: options.testUrl });
  try { assert.equal((await admin.$queryRaw`SELECT count(*)::int AS count FROM information_schema.schemata WHERE schema_name=${meta.schema}`)[0].count, 0); } finally { await admin.$disconnect(); }
});
