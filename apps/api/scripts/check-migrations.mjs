// Read-only. Compares the checksum of every applied migration with the committed file, and changes nothing.
// `prisma migrate deploy` does not stop when an applied file differs, so run this before it on any existing database.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const api = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sha = value => createHash('sha256').update(value).digest('hex');
export function committedMigrations(folder = resolve(api, 'prisma/migrations')) {
  return readdirSync(folder, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => ({ name: entry.name, bytes: readFileSync(resolve(folder, entry.name, 'migration.sql')) })).sort((a, b) => a.name < b.name ? -1 : 1);
}
/** Pure comparison, so the same rules are tested without a database. */
export function compareMigrations(files, rows) {
  const report = { matched: [], pending: [], lineEndings: [], changed: [], missingFile: [], unfinished: [] };
  const applied = new Map();
  for (const row of rows) {
    if (row.rolled_back_at) continue;
    if (!row.finished_at) report.unfinished.push(row.migration_name); else applied.set(row.migration_name, row.checksum);
  }
  for (const { name, bytes } of files) {
    const checksum = applied.get(name); applied.delete(name);
    if (checksum === undefined) { if (!report.unfinished.includes(name)) report.pending.push(name); continue; }
    const lf = bytes.toString('utf8').replaceAll('\r\n', '\n');
    if (checksum === sha(bytes)) report.matched.push(name);
    else if ([lf, lf.replaceAll('\n', '\r\n')].some(variant => checksum === sha(variant))) report.lineEndings.push(name);
    else report.changed.push(name);
  }
  report.missingFile.push(...applied.keys());
  return { ...report, safe: !report.lineEndings.length && !report.changed.length && !report.missingFile.length && !report.unfinished.length };
}

async function main() {
  const env = resolve(api, '../../.env'), test = process.argv.includes('--test');
  if (existsSync(env)) process.loadEnvFile(env);
  // The migration history is closed to the API login (deploy/db/grants.sql), so read it as the migrator when one is set.
  const url = test ? process.env.TEST_DATABASE_URL : (process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL);
  if (!url) throw new Error(`${test ? 'TEST_DATABASE_URL' : 'DATABASE_URL'} is required`);
  const { PrismaClient } = await import('@prisma/client');
  const db = new PrismaClient({ datasourceUrl: url, log: [] });
  try {
    const rows = await db.$transaction(async tx => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      const [{ found }] = await tx.$queryRaw`SELECT to_regclass('_prisma_migrations') IS NOT NULL AS found`;
      return found ? tx.$queryRaw`SELECT migration_name, checksum, finished_at, rolled_back_at FROM _prisma_migrations ORDER BY started_at` : [];
    });
    const { safe, ...report } = compareMigrations(committedMigrations(), rows);
    for (const [kind, names] of Object.entries(report)) { console.log(`${kind}: ${names.length}`); if (kind !== 'matched') for (const name of names) console.log(`  ${name}`); }
    if (!safe) { console.error('STOP: this database was migrated from different files. Back it up and review it; do not deploy, reset or edit its migration table.'); process.exitCode = 1; }
    else console.log('OK: every applied migration matches its committed file.');
  } finally { await db.$disconnect(); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(error => { console.error(error.name === 'Error' ? error.message : 'Could not read the migration table. Check the database address and login.'); process.exitCode = 1; });
