import '../dist/env.js';
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { readFile, readdir } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { financeLabTarget, openOwnedFinanceSchema } from '../scripts/owned-finance-schema.mjs';
import { committedMigrations } from '../scripts/check-migrations.mjs';
const committed = committedMigrations().length;

const options = { allow: true, developmentUrl: process.env.DATABASE_URL, testUrl: process.env.TEST_DATABASE_URL, environment: 'test' };
financeLabTarget(options);
const models = ['sandboxFundingIntent','sandboxFundingConsent','sandboxFundingTransfer','sandboxFinancialJournal','sandboxFinancialLine','sandboxFundingClaim','sandboxFundingClaimEvent','sandboxFundingAcknowledgement','sandboxFundingConfirmation','sandboxFundingInstruction','sandboxFundingInstructionEvent','sandboxFundingExecutionAttempt','sandboxFundingOutgoingObservation','sandboxFundingOutgoingConflict','sandboxFundingBeneficiaryAcknowledgement','sandboxFinanceMutationFence','sandboxFundingOutgoingReceipt','sandboxFinanceReviewEvent','sandboxCustodyEvent','sandboxDeliveryDeclaration','sandboxDeliveryAcknowledgement','sandboxDeliveryCompletion'];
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
    assert.equal((await db.$queryRawUnsafe(`SELECT count(*)::int AS count FROM "${lab.schema}"._prisma_migrations WHERE finished_at IS NOT NULL`))[0].count, committed);
    // Exact deployed bytes must survive both Windows and Linux checkouts.
    // A successful deploy alone can conceal CRLF/LF checksum drift.
    const directory = new URL('../prisma/migrations/', import.meta.url);
    const expected = await Promise.all((await readdir(directory, { withFileTypes: true }))
      .filter(entry => entry.isDirectory()).map(async entry => ({
        migration_name: entry.name,
        checksum: createHash('sha256').update(await readFile(new URL(`${entry.name}/migration.sql`, directory))).digest('hex'),
      })));
    expected.sort((a, b) => a.migration_name.localeCompare(b.migration_name));
    assert.equal(expected.length, committed);
    const stored = await db.$queryRawUnsafe(`SELECT migration_name, checksum FROM "${lab.schema}"._prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name`);
    assert.deepEqual(stored, expected);
    for (const url of [options.developmentUrl, options.testUrl]) {
      const publicDb = new PrismaClient({ datasourceUrl: url });
      try {
        assert.deepEqual(await publicDb.$queryRaw`SELECT migration_name, checksum FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name`, expected);
      } finally { await publicDb.$disconnect(); }
    }
    nonce = (await db.$queryRawUnsafe("SELECT obj_description(oid, 'pg_namespace') AS nonce FROM pg_namespace WHERE nspname=$1", lab.schema))[0].nonce;
    await db.$executeRawUnsafe(`COMMENT ON SCHEMA "${lab.schema}" IS 'CHANGED_SYNTHETIC_OWNER'`);
    await assert.rejects(lab.close(), /ownership changed/);
    assert.equal((await db.$queryRawUnsafe(`SELECT count(*)::int AS count FROM "${lab.schema}"._prisma_migrations`))[0].count, committed);
    assert.deepEqual(await counts(), before);
  } finally {
    if (nonce) { assert.match(nonce, /^tayarak-owned-finance-lab:[a-f0-9]{64}$/); await db.$executeRawUnsafe(`COMMENT ON SCHEMA "${lab.schema}" IS '${nonce}'`); }
    await db.$disconnect(); await Promise.all([lab.close(), lab.close()]); await lab.close();
  }
  const admin = new PrismaClient({ datasourceUrl: options.testUrl });
  try { assert.equal((await admin.$queryRaw`SELECT count(*)::int AS count FROM information_schema.schemata WHERE schema_name=${lab.schema}`)[0].count, 0); } finally { await admin.$disconnect(); }
  assert.deepEqual(await counts(), before);
});

it('refuses unknown/repeated pickup options, missing explicit lab permission and production before creating a marker',()=>{
 const marker=new URL('../../../.local/owned-finance-lab.json',import.meta.url);
 for(const value of [
  {args:['--unknown'],allow:'true',environment:'test'},
  {args:['--pickup-scenario','--pickup-scenario'],allow:'true',environment:'test'},
  {args:['--pickup-scenario'],allow:'false',environment:'test'},
  {args:['--pickup-scenario'],allow:'true',environment:'production'},
 ]){
  const child=spawnSync(process.execPath,['scripts/owned-finance-lab.mjs',...value.args],{cwd:new URL('..',import.meta.url),env:{...process.env,ALLOW_SYNTHETIC_FINANCE_LAB:value.allow,NODE_ENV:value.environment},stdio:'pipe',windowsHide:true,timeout:15000});
  assert.equal(child.status,1);assert.equal(child.error,undefined);
 }
 return assert.rejects(readFile(marker),/ENOENT/);
});

for(const pickupScenario of [false,true])
it(pickupScenario?'runs explicit canonical funded pickup setup, records two independent HTTP handovers and cleans only its owned schema':'runs consent/unverified-claim HTTP journeys in the isolated lab, blocks proof/posting and cleans immutable fixtures without public changes', { timeout: 150000 }, async () => {
  const marker = new URL('../../../.local/owned-finance-lab.json', import.meta.url);
  await assert.rejects(readFile(marker), /ENOENT/); // Never adopt/stop another run.
  const before = await counts(), socket = createServer();
  await new Promise(r => socket.listen(0, '127.0.0.1', r)); const port = socket.address().port;
  await new Promise(r => socket.close(r));
  const child = spawn(process.execPath, ['scripts/owned-finance-lab.mjs',...(pickupScenario?['--pickup-scenario']:[])], {
    cwd: new URL('..', import.meta.url), env: { ...process.env, NODE_ENV: 'test', ALLOW_SYNTHETIC_FINANCE_LAB: 'true', FINANCE_LAB_PORT: String(port),SANDBOX_CUSTODY_HISTORY_ENABLED:'true',SANDBOX_CUSTODY_DECLARATIONS_ENABLED:'true',SANDBOX_PICKUP_ACKNOWLEDGEMENTS_ENABLED:'true' },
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
    assert.equal(meta.pickupScenario,pickupScenario);
    const cap=await request('/api/custody-capabilities',merchant);assert.equal(cap.status,200);assert.equal(cap.body.historyEnabled,pickupScenario);assert.equal(cap.body.merchantDeclarationEnabled,pickupScenario);assert.equal(cap.body.riderAcknowledgementEnabled,false);assert.equal(cap.body.realCustodyEnabled,false);assert.equal(cap.body.financialMovement,false);assert.equal(cap.body.providerRequestSent,false);
    const url = new URL(options.testUrl); url.searchParams.set('schema', meta.schema);
    scoped = new PrismaClient({ datasourceUrl: url.href });
    if(pickupScenario){
      const rider=await login('rider');assert.equal(order.body.vendorOrders.length,2);
      assert.equal(await scoped.sandboxFundingIntent.count(),2);assert.equal(await scoped.sandboxFundingConsent.count(),2);assert.equal(await scoped.sandboxFundingTransfer.count(),2);assert.equal(await scoped.sandboxFundingConfirmation.count(),2);
      assert.equal(await scoped.sandboxCustodyEvent.count(),0);assert.equal(await scoped.sandboxFundingExecutionAttempt.count(),0);
      const policies=await scoped.vehiclePolicy.findMany();assert.equal(policies.length,4);assert.ok(policies.every(p=>p.locationMaxAgeSeconds===300&&p.routeMaxAgeSeconds===300));
      const moneyBefore=await Promise.all([scoped.sandboxFundingTransfer.count(),scoped.sandboxFinancialJournal.count(),scoped.sandboxFinancialLine.count()]);
      const claimant=await scoped.sandboxFundingClaim.findFirstOrThrow();assert.equal((await request(`/api/finance/claims/${claimant.id}/sandbox-confirmation`,finance,'POST',{expectedVersion:1,eventBody:'{}',signature:'v1'+'0'.repeat(64)})).status,503);
      const rcap=await request('/api/custody-capabilities',rider);assert.equal(rcap.status,200);assert.equal(rcap.body.historyEnabled,true);assert.equal(rcap.body.riderAcknowledgementEnabled,true);assert.equal(rcap.body.merchantDeclarationEnabled,false);
      const assignment=await scoped.dispatchAssignment.findUniqueOrThrow({where:{orderId:meta.orderId}});assert.equal(assignment.active,true);
      for(let index=0;index<2;index++){
        const route=await scoped.dispatchRoute.findUniqueOrThrow({where:{id:assignment.routeId}}),head=route.plan.stops[0];assert.equal(head.kind,'PICKUP');
        const vendor=head.vendorOrderId,read=`/api/vendor-orders/${vendor}/sandbox-custody-declaration`;
        const statement=await request(read,merchant);assert.equal(statement.status,200);assert.equal(statement.body.canDeclareHint,true);assert.equal(statement.body.declaration,null);assert.equal(statement.body.financialMovement,false);
        assert.equal((await request(read,rider)).status,403);
        const command={protocolVersion:1,expectedVendorVersion:statement.body.snapshot.vendorOrderVersion,expectedRouteVersion:statement.body.snapshot.routeVersion,confirm:true},key=randomUUID();
        const declared=await request(read,merchant,'POST',command,key);assert.equal(declared.status,201);assert.equal(declared.body.physicalPickupRecorded,false);assert.equal(declared.body.financialMovement,false);assert.equal(declared.body.providerRequestSent,false);
        assert.deepEqual(await request(read,merchant,'POST',command,key),declared);
        const ackPath=`/api/rider/vendor-orders/${vendor}/sandbox-pickup-acknowledgement`,prepared=await request(ackPath,rider);assert.equal(prepared.status,200);assert.equal(prepared.body.canAcknowledgeHint,true);
        const acknowledged=await request(ackPath,rider,'POST',{protocolVersion:1,...prepared.body.snapshot,confirm:true});assert.equal(acknowledged.status,201);assert.equal(acknowledged.body.syntheticPickupRecorded,true);assert.equal(acknowledged.body.financialMovement,false);assert.equal(acknowledged.body.providerRequestSent,false);
        assert.equal((await request(read,merchant)).status,409);
        for(const [reader,path] of [[merchant,`/api/vendor-orders/${vendor}/sandbox-custody`],[rider,`/api/rider/vendor-orders/${vendor}/sandbox-custody`]]){
          const history=await request(path,reader);assert.equal(history.status,200);assert.equal(history.body.custody.phase,'ACKNOWLEDGED');assert.equal(history.body.custody.events.length,2);assert.equal(history.body.financialMovement,false);assert.equal(history.body.refundGranted,false);
        }
      }
      assert.equal(await scoped.sandboxCustodyEvent.count(),4);assert.equal((await scoped.order.findUniqueOrThrow({where:{id:meta.orderId}})).status,'OUT_FOR_DELIVERY');
      assert.deepEqual(await Promise.all([scoped.sandboxFundingTransfer.count(),scoped.sandboxFinancialJournal.count(),scoped.sandboxFinancialLine.count()]),moneyBefore);
      assert.deepEqual(await counts(),before);
    }else{
    assert.equal(meta.credentials.rider,undefined);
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
    assert.equal(await scoped.sandboxFundingIntent.count(), 1);
    assert.equal(await scoped.sandboxFundingConsent.count(), 1);
    assert.equal(await scoped.sandboxFundingTransfer.count(), 0);
    assert.equal(await scoped.sandboxFinancialJournal.count(), 0);
    await assert.rejects(scoped.sandboxFundingIntent.delete({ where: { id: consent.body.id } }), /append only/);
    assert.deepEqual(await counts(), before);
    }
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
