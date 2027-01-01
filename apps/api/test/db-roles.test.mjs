import 'reflect-metadata';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { readFileSync, readdirSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';
import { databasePrivilegeProblems } from '../dist/database/privileges.js';

// The code may delete only where grants.sql allows it: a delete the list forgot fails at run time with "permission
// denied" (StaffAlert's 30-day cleanup did, December 2026). Needs no database.
test('every table the code deletes from may be deleted by tayarak_app', () => {
  const src = fileURLToPath(new URL('../src/', import.meta.url));
  const files = readdirSync(src, { recursive: true }).filter(f => String(f).endsWith('.ts'));
  const used = new Set();
  for (const f of files) {
    for (const m of readFileSync(src + f, 'utf8').matchAll(/\b(?:db|tx|prisma)\.([a-z][A-Za-z]+)\.delete(?:Many)?\(/g)) used.add(m[1][0].toUpperCase() + m[1].slice(1));
  }
  const grants = readFileSync(fileURLToPath(new URL('../../../deploy/db/grants.sql', import.meta.url)), 'utf8');
  const allowed = new Set([...grants.match(/deletable text\[\] := ARRAY\[([^\]]*)\]/)[1].matchAll(/'([A-Za-z]+)'/g)].map(m => m[1]));
  assert.deepEqual([...allowed].sort(), [...DELETABLE].sort(), 'grants.sql and this test list the same tables');
  assert.deepEqual([...used].filter(t => !allowed.has(t)).sort(), []);
});

/**
 * deploy/db/roles.sql and grants.sql on a fresh, disposable database: migrate as tayarak_owner, then prove what
 * tayarak_app can and cannot do to every table. Needs ROLES_ADMIN_DATABASE_URL, a login that may create roles and
 * databases (CI's service superuser; locally the cluster administrator). The administrator switches role with
 * `-c role=…`, which drops its own superuser rights, so every check runs with exactly that role's privileges.
 */
const adminUrl = process.env.ROLES_ADMIN_DATABASE_URL;
const root = fileURLToPath(new URL('../../..', import.meta.url));
const api = fileURLToPath(new URL('..', import.meta.url));
const psql = process.env.PSQL ?? 'psql';

const DELETABLE = ['AnythingChatHold', 'AttemptCounter', 'AuthSession', 'BranchHours', 'BranchMembership', 'CartItem', 'ChatHold', 'ClientErrorReport', 'ClinicHours', 'ClinicNotice', 'ClinicPatient', 'CustomerAddress', 'CustomerPerson', 'DeliveryQuote', 'DeviceToken', 'EmailChallenge', 'Favorite', 'FunnelDaySalt', 'FunnelSeen', 'IdentityChallenge', 'MfaRecoveryCode', 'ProductOption', 'ProductOptionGroup', 'RegionMembership', 'RideQuote', 'StaffAlert', 'UserMfa'];
const APPEND_ONLY = ['AnythingOrderEvent', 'AnythingReceiptImage', 'AnythingRefusal', 'AuditLog', 'CashLedgerAcknowledgement', 'CashLedgerEntry', 'ClinicAppointmentEvent', 'DispatchEvent', 'LiveReturnEvent', 'MutationReceipt', 'OrderPhoto', 'ParcelPhoto', 'PharmacyInvoiceLine', 'PromotionEvent', 'ReferralAlert', 'ReferralEvent', 'RegionBoundaryVersion', 'ReviewModerationEvent', 'ReviewReport', 'RideEvent', 'ShopCommissionAnswer', 'ShopCommissionEntry', 'ShopCommissionRate', 'SubstitutionEvent'];
const RETIRED = ['DeliveryStop', 'DeliveryTrip', 'MerchantPayment', 'RefundRecord', 'ReturnCase', 'RiderLedgerEntry', 'RiderSettlement'];
// Written only by the backup service's login (INSERT only); the app reads them.
const READ_ONLY = ['BackupRun'];

const asRole = (url, role) => { const u = new URL(url); u.searchParams.set('options', `-c role=${role}`); return u.href; };
function runPsql(url, file, role) {
  const u = new URL(url);
  const result = spawnSync(psql, ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-h', u.hostname, '-p', u.port || '5432', '-U', decodeURIComponent(u.username), '-d', u.pathname.slice(1), '-f', file],
    { env: { ...process.env, PGPASSWORD: decodeURIComponent(u.password), ...(role ? { PGOPTIONS: `-c role=${role}` } : {}) }, encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, `psql ${file} failed: ${result.stderr}`);
}
const denied = async (promise, label) => {
  await assert.rejects(promise, error => String(error?.meta?.code) === '42501' || /permission denied|must be owner/i.test(String(error?.meta?.message ?? error?.message)), label);
};

test('the app login can do only what grants.sql allows, on every table', { skip: !adminUrl && !process.env.CI && 'set ROLES_ADMIN_DATABASE_URL to run (CI always does)' }, async () => {
  assert.ok(adminUrl, 'ROLES_ADMIN_DATABASE_URL is required in CI');
  const name = `tayarak_roles_${randomBytes(4).toString('hex')}_test`;
  const admin = new PrismaClient({ datasources: { db: { url: adminUrl } } });
  const target = new URL(adminUrl); target.pathname = `/${name}`; target.search = '';
  await admin.$executeRawUnsafe(`CREATE DATABASE "${name}"`);
  let app, owner, backupDb;
  try {
    runPsql(target.href, `${root}/deploy/db/roles.sql`);
    runPsql(target.href, `${root}/deploy/db/roles.sql`); // safe to run again
    // deploy/db/setup.sh creates the backup login; here only the role, so grants.sql has someone to give INSERT to.
    await admin.$executeRawUnsafe(`DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'tayarak_backup') THEN CREATE ROLE tayarak_backup NOLOGIN NOINHERIT; END IF; END $$`);
    await admin.$executeRawUnsafe(`GRANT CONNECT ON DATABASE "${name}" TO tayarak_backup`);
    const migrate = spawnSync(process.execPath, [`${api}/node_modules/prisma/build/index.js`, 'migrate', 'deploy'], { cwd: api, env: { ...process.env, DATABASE_URL: asRole(target.href, 'tayarak_owner') }, encoding: 'utf8', windowsHide: true });
    assert.equal(migrate.status, 0, migrate.stderr);
    runPsql(target.href, `${root}/deploy/db/grants.sql`, 'tayarak_owner');
    runPsql(target.href, `${root}/deploy/db/grants.sql`, 'tayarak_owner'); // safe to run again

    owner = new PrismaClient({ datasources: { db: { url: asRole(target.href, 'tayarak_owner') } } });
    app = new PrismaClient({ datasources: { db: { url: asRole(target.href, 'tayarak_app') } } });
    const tables = (await owner.$queryRawUnsafe(`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations' ORDER BY 1`)).map(r => r.tablename);
    assert.ok(tables.length >= 70, `found ${tables.length} tables`);
    const notOwned = await owner.$queryRawUnsafe(`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tableowner <> 'tayarak_owner'`);
    assert.deepEqual(notOwned, [], 'every table belongs to tayarak_owner');
    for (const t of [...DELETABLE, ...APPEND_ONLY, ...RETIRED, ...READ_ONLY]) assert.ok(tables.includes(t), `grants.sql names ${t}, which must exist`);

    // The privilege matrix, table by table.
    const rows = await app.$queryRawUnsafe(`SELECT c.relname AS t,
      has_table_privilege(c.oid, 'SELECT') s, has_table_privilege(c.oid, 'INSERT') i, has_table_privilege(c.oid, 'UPDATE') u, has_table_privilege(c.oid, 'DELETE') d,
      has_table_privilege(c.oid, 'TRUNCATE') tr, has_table_privilege(c.oid, 'TRIGGER') tg, has_table_privilege(c.oid, 'REFERENCES') rf
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' ORDER BY 1`);
    for (const r of rows) {
      if (r.t === '_prisma_migrations') { assert.deepEqual([r.s, r.i, r.u, r.d], [false, false, false, false], r.t); continue; }
      assert.deepEqual({ t: r.t, s: r.s, i: r.i, u: r.u, d: r.d, tr: r.tr, tg: r.tg, rf: r.rf },
        { t: r.t, s: true, i: !RETIRED.includes(r.t) && !READ_ONLY.includes(r.t), u: !APPEND_ONLY.includes(r.t) && !RETIRED.includes(r.t) && !READ_ONLY.includes(r.t), d: DELETABLE.includes(r.t), tr: false, tg: false, rf: false });
    }
    // The backup login: INSERT into BackupRun, nothing else (not even reading it back).
    const backup = await owner.$queryRawUnsafe(`SELECT c.relname AS t, has_table_privilege('tayarak_backup', c.oid, 'SELECT') s, has_table_privilege('tayarak_backup', c.oid, 'INSERT') i,
      has_table_privilege('tayarak_backup', c.oid, 'UPDATE') u, has_table_privilege('tayarak_backup', c.oid, 'DELETE') d
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind = 'r' AND (has_table_privilege('tayarak_backup', c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE') OR c.relname = 'BackupRun')`);
    assert.deepEqual(backup, [{ t: 'BackupRun', s: false, i: true, u: false, d: false }]);
    // What deploy/backup/backup.sh runs, twice for the same event: the second is ignored, and it can read nothing back.
    backupDb = new PrismaClient({ datasources: { db: { url: asRole(target.href, 'tayarak_backup') } } });
    for (let i = 0; i < 2; i++) await backupDb.$executeRawUnsafe(`INSERT INTO "BackupRun" (kind, ok, at, name, bytes, seconds, detail) VALUES ('BASE_BACKUP', true, '2026-12-12T00:00:00Z', '20261212T000000Z', NULLIF('', '')::bigint, 5, NULLIF('', '')::jsonb) ON CONFLICT DO NOTHING`);
    assert.equal((await owner.$queryRawUnsafe('SELECT count(*)::int n FROM "BackupRun"'))[0].n, 1);
    await denied(backupDb.$queryRawUnsafe('SELECT * FROM "BackupRun"'), 'the backup login reads nothing');
    // backup.sh also asks for the state of its own replication slot: a system view, open to every login. Here there is none.
    const [, slotState] = readFileSync(`${root}/deploy/backup/backup.sh`, 'utf8').match(/psql -X -At -c "(SELECT [^"]+)"/);
    assert.deepEqual(Object.values((await backupDb.$queryRawUnsafe(slotState))[0]), ['missing']);
    await denied(backupDb.$queryRawUnsafe('SELECT * FROM "User" LIMIT 1'), 'not even users');

    // And the real thing: PostgreSQL refuses each destructive statement.
    const triggers = await owner.$queryRawUnsafe(`SELECT c.relname AS t, min(tg.tgname) AS name FROM pg_trigger tg JOIN pg_class c ON c.oid = tg.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND NOT tg.tgisinternal GROUP BY c.relname`);
    const triggerOf = Object.fromEntries(triggers.map(r => [r.t, r.name]));
    for (const t of tables) {
      if (!DELETABLE.includes(t)) await denied(app.$executeRawUnsafe(`DELETE FROM "${t}" WHERE false`), `DELETE ${t}`);
      await denied(app.$executeRawUnsafe(`TRUNCATE "${t}"`), `TRUNCATE ${t}`);
      await denied(app.$executeRawUnsafe(`ALTER TABLE "${t}" DISABLE TRIGGER ALL`), `DISABLE TRIGGER ${t}`);
      if (triggerOf[t]) await denied(app.$executeRawUnsafe(`DROP TRIGGER "${triggerOf[t]}" ON "${t}"`), `DROP TRIGGER ${t}`);
    }
    for (const t of APPEND_ONLY) await denied(app.$executeRawUnsafe(`UPDATE "${t}" SET id = id WHERE false`), `UPDATE ${t}`);
    for (const t of [...RETIRED, ...READ_ONLY]) await denied(app.$executeRawUnsafe(`INSERT INTO "${t}" DEFAULT VALUES`), `INSERT ${t}`);
    await denied(app.$executeRawUnsafe('CREATE TABLE "Intruder" (id int)'), 'CREATE TABLE');
    await denied(app.$executeRawUnsafe('CREATE FUNCTION intruder() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$'), 'CREATE FUNCTION');
    await denied(app.$queryRawUnsafe('SELECT * FROM "_prisma_migrations"'), 'read migration history');
    assert.ok(triggers.length > 0);
    assert.equal((await owner.$queryRawUnsafe(`SELECT count(*)::int n FROM pg_trigger tg JOIN pg_class c ON c.oid = tg.tgrelid WHERE NOT tg.tgisinternal AND tg.tgenabled = 'D'`))[0].n, 0, 'no trigger was disabled');

    const [setting] = await admin.$queryRawUnsafe(`SELECT array_to_string(s.setconfig, ',') AS config FROM pg_db_role_setting s JOIN pg_roles r ON r.oid = s.setrole WHERE r.rolname = 'tayarak_migrator' AND s.setdatabase = 0`);
    assert.match(setting?.config ?? '', /role=tayarak_owner/, 'migrator sessions act as the owner');
    const [attributes] = await admin.$queryRawUnsafe(`SELECT bool_or(rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls) AS strong, bool_and(NOT rolinherit) FILTER (WHERE rolname IN ('tayarak_app', 'tayarak_retention')) AS noinherit, bool_or(rolcanlogin) FILTER (WHERE rolname = 'tayarak_owner') AS ownerlogin FROM pg_roles WHERE rolname IN ('tayarak_owner', 'tayarak_migrator', 'tayarak_app', 'tayarak_retention')`);
    assert.deepEqual(attributes, { strong: false, noinherit: true, ownerlogin: false });

    // The startup check accepts the app login and refuses the owner.
    assert.deepEqual(await databasePrivilegeProblems(app), []);
    const ownerProblems = await databasePrivilegeProblems(owner);
    assert.ok(ownerProblems.some(p => /owns \d+ table/.test(p)) && ownerProblems.some(p => /create objects/.test(p)), ownerProblems.join('; '));
    assert.ok((await databasePrivilegeProblems(admin)).some(p => /superuser/.test(p)));

    // The retention login runs every purge (scripts/retention.mjs) with only its grants, and may not change a private
    // photo other than by clearing its picture, nor remove one.
    const periods = { RETENTION_RIDER_LOCATION_HOURS: '24', RETENTION_CHAT_DAYS: '90', RETENTION_PHARMACY_CHAT_DAYS: '30', RETENTION_PHARMACY_INVOICE_DAYS: '90', RETENTION_SUPPORT_DAYS: '365', RETENTION_RECEIPTS_DAYS: '30', RETENTION_CHALLENGES_DAYS: '30', RETENTION_JOIN_REQUESTS_DAYS: '365', RETENTION_ANYTHING_RECEIPTS_DAYS: '90', RETENTION_PARCEL_PHOTOS_DAYS: '90', RETENTION_ORDER_PHOTOS_DAYS: '90', RETENTION_CLINIC_DAYS: '365' };
    // One patient of a clinic, last there two years ago: clearing them signals the queue, and that trigger runs with the
    // same few grants.
    const old = days => new Date(Date.now() - days * 86_400_000), region = await owner.region.create({ data: { name: 'Synthetic', slug: 'synthetic' } });
    const booker = await owner.user.create({ data: { phone: '+201000000001', displayName: 'Synthetic', role: 'CUSTOMER', passwordHash: 'NO_LOGIN_SYNTHETIC' } });
    const clinic = await owner.clinic.create({ data: { regionId: region.id, name: 'Synthetic', doctorName: 'Synthetic', specialty: 'GENERAL', addressText: 'Synthetic', examPricePiasters: 100, followUpPricePiasters: 0 } });
    const patient = await owner.clinicPatient.create({ data: { clinicId: clinic.id, name: 'Synthetic', phone: '+201000000002', customerId: booker.id, createdAt: old(730) } });
    await owner.clinicAppointment.create({ data: { clinicId: clinic.id, patientId: patient.id, day: old(700), turnNumber: 1, visitType: 'EXAM', pricePiasters: 100, source: 'APP', status: 'COMPLETED', bookedById: booker.id } });
    const purge = spawnSync(process.execPath, [`${api}/scripts/retention.mjs`], { cwd: api, env: { ...process.env, ...periods, DATABASE_URL: asRole(target.href, 'tayarak_retention') }, encoding: 'utf8', windowsHide: true });
    assert.equal(purge.status, 0, `${purge.stdout}${purge.stderr}`);
    assert.equal((purge.stdout.match(/: 0 rows/g) ?? []).length, Object.keys(periods).length - 1, purge.stdout);
    assert.match(purge.stdout, /RETENTION_CLINIC_DAYS=365 days: 1 rows/);
    assert.deepEqual(await owner.$queryRawUnsafe(`SELECT p.name, p.phone, p."customerId", a."bookedById", a."pricePiasters" FROM "ClinicPatient" p JOIN "ClinicAppointment" a ON a."patientId" = p.id`), [{ name: 'مريض محذوف', phone: '', customerId: null, bookedById: null, pricePiasters: 100 }]);
    const retention = new PrismaClient({ datasources: { db: { url: asRole(target.href, 'tayarak_retention') } } });
    try {
      for (const t of ['AnythingReceiptImage', 'ParcelPhoto', 'OrderPhoto']) {
        await denied(retention.$executeRawUnsafe(`UPDATE "${t}" SET sha256 = sha256 WHERE false`), `retention UPDATE ${t}.sha256`);
        await denied(retention.$executeRawUnsafe(`DELETE FROM "${t}" WHERE false`), `retention DELETE ${t}`);
      }
      await denied(retention.$executeRawUnsafe('UPDATE "AnythingOrder" SET "receiptPiasters" = NULL WHERE false'), 'retention UPDATE AnythingOrder');
      await denied(retention.$queryRawUnsafe('SELECT note FROM "PharmacyInvoice" LIMIT 1'), 'retention cannot read an invoice');
      await denied(retention.$queryRawUnsafe('SELECT bytes FROM "ParcelPhoto" LIMIT 1'), 'retention cannot read a picture');
      await denied(retention.$queryRawUnsafe('SELECT name FROM "ClinicPatient" LIMIT 1'), 'retention cannot read a patient');
      await denied(retention.$executeRawUnsafe('DELETE FROM "ClinicPatient" WHERE false'), 'retention DELETE ClinicPatient');
    } finally { await retention.$disconnect(); }
  } finally {
    await app?.$disconnect(); await owner?.$disconnect(); await backupDb?.$disconnect();
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.$disconnect();
  }
});

test('a production API refuses to start when its database login owns the tables', async () => {
  // The development database is migrated by its owner login, which is exactly what a deployment must not use.
  const { loadEnvFile } = process; try { loadEnvFile(fileURLToPath(new URL('../../../.env', import.meta.url))); } catch { /* CI sets the variables */ }
  const owner = process.env.DATABASE_URL;
  assert.ok(owner && !new URL(owner).pathname.endsWith('_test'), 'DATABASE_URL must be the development database');
  const run = spawnSync(process.execPath, [`${api}/dist/main.js`], {
    env: { PATH: process.env.PATH ?? '', ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}), NODE_ENV: 'production', DATABASE_URL: owner,
      IDENTITY_MFA_KEY: 'ab'.repeat(32), CLIENT_ORIGINS: 'https://portal.example.test', API_PORT: '1' },
    encoding: 'utf8', timeout: 60000, windowsHide: true,
  });
  assert.equal(run.status, 1, run.stderr);
  assert.match(run.stderr, /API configuration refused/);
  assert.match(run.stderr, /DATABASE_URL: the database login (is a superuser|owns \d+ table)/);
  assert.ok(!run.stderr.includes(new URL(owner).password || '\u0000'), 'no password in the message');
});
