import { PrismaClient } from '@prisma/client';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const api = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const schemaPattern = /^tayarak_finance_demo_[a-f0-9]{24}$/;

export function financeLabTarget({ allow, developmentUrl, testUrl, environment = process.env.NODE_ENV }) {
  let normal, target;
  try { normal = new URL(developmentUrl); target = new URL(testUrl); } catch { throw new Error('Separate local development/test databases required'); }
  if (allow !== true || environment === 'production' ||
      ![normal, target].every(u => ['postgresql:', 'postgres:'].includes(u.protocol) && ['localhost', '127.0.0.1'].includes(u.hostname)) ||
      !normal.pathname.endsWith('_dev') || !target.pathname.endsWith('_test') || normal.pathname === target.pathname ||
      [normal, target].some(u => u.searchParams.getAll('schema').length > 1 || u.searchParams.has('schema') && u.searchParams.get('schema') !== 'public')) {
    throw new Error('Explicit owned finance lab and separate LOCAL public _dev/_test databases required');
  }
  return { normal, target };
}

// Only this process creates/owns the name and nonce. Neither close nor callers
// can supply a schema to delete. Public immutable rows/triggers are untouched.
/**
 * When the tests run the app as a restricted role (DB_SESSION_ROLE), a schema made for one test gets exactly the
 * deployment's table rights: the same block of deploy/db/grants.sql, run on that schema. Without the variable, nothing.
 */
export async function grantSessionRole(admin, schema) {
  const role = process.env.DB_SESSION_ROLE?.trim();
  if (!role) return;
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(role) || !/^[a-z_][a-z0-9_]{0,62}$/.test(schema)) throw new Error('Invalid DB_SESSION_ROLE or schema');
  const grants = readFileSync(resolve(api, '../../deploy/db/grants.sql'), 'utf8');
  // The first block is the API's rights; later blocks (for example the retention login's) do not apply to a lab.
  const start = grants.indexOf('DO $$'), block = grants.slice(start, grants.indexOf('END $$;', start) + 'END $$'.length);
  await admin.$transaction(async tx => {
    await tx.$executeRawUnsafe(`GRANT USAGE ON SCHEMA "${schema}" TO "${role}"`);
    await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${schema}"`);
    await tx.$executeRawUnsafe(`SELECT set_config('tayarak.app_role', '${role}', true)`);
    await tx.$executeRawUnsafe(block);
  });
}

export async function openOwnedFinanceSchema(options) {
  const { normal, target } = financeLabTarget(options);
  const schema = `tayarak_finance_demo_${randomBytes(12).toString('hex')}`;
  const nonce = `tayarak-owned-finance-lab:${randomBytes(32).toString('hex')}`;
  if (!schemaPattern.test(schema)) throw new Error('Invalid generated finance lab name');
  const admin = new PrismaClient({ datasources: { db: { url: target.href } } });
  let created = false, owned = false, closed = false, closing;
  async function close() {
    if (closed) return;
    if (closing) return closing;
    closing = (async () => {
      if (created) {
        if (!owned || !schemaPattern.test(schema)) throw new Error('Finance lab ownership not established; no schema erased');
        const proof = await admin.$queryRawUnsafe("SELECT obj_description(oid, 'pg_namespace') AS nonce FROM pg_namespace WHERE nspname=$1", schema);
        if (proof.length !== 1 || proof[0].nonce !== nonce) throw new Error('Finance lab ownership changed; no schema erased');
        await admin.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`);
      }
      closed = true;
      await admin.$disconnect();
    })();
    try { await closing; } finally { closing = undefined; }
  }
  try {
    await admin.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`); created = true;
    // A schema comment proves ownership without making Prisma's fresh schema nonempty.
    await admin.$executeRawUnsafe(`COMMENT ON SCHEMA "${schema}" IS '${nonce}'`); owned = true;
    target.searchParams.set('schema', schema);
    execFileSync(process.execPath, ['scripts/prisma.mjs', '--test', 'migrate', 'deploy'], {
      cwd: api, env: { ...process.env, DATABASE_URL: normal.href, TEST_DATABASE_URL: target.href },
      stdio: 'pipe', windowsHide: true, timeout: 90000,
    });
    await grantSessionRole(admin, schema);
    return { schema, databaseUrl: target.href, close };
  } catch (error) {
    const code = /\bP[0-9]{4}\b/.exec(String(error?.stderr ?? ''))?.[0] ?? 'NO_PUBLIC_ERROR_CODE';
    // Never print migration output/URLs/credentials; cleanup requires the nonce.
    try { await close(); } catch { await admin.$disconnect(); throw new Error('Finance lab setup failed; ownership recovery required, no broad reset attempted'); }
    throw new Error(`Finance lab setup failed (${code}); owned schema cleaned without public changes`);
  }
}
