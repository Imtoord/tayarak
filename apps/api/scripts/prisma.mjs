import { existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const api = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const env = resolve(api, '../../.env');
if (existsSync(env)) process.loadEnvFile(env);
const args = process.argv.slice(2);
if (args[0] === '--test') {
  args.shift();
  if (!process.env.TEST_DATABASE_URL) throw new Error('TEST_DATABASE_URL is required');
  const url = new URL(process.env.TEST_DATABASE_URL);
  if (!url.pathname.endsWith('_test')) throw new Error('Test database name must end with _test');
  if (process.env.DATABASE_URL && new URL(process.env.DATABASE_URL).pathname === url.pathname) throw new Error('Test and development database names must differ');
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
} else if (args[0] === 'migrate' && process.env.MIGRATION_DATABASE_URL) {
  // Migrations run as tayarak_migrator (acting as tayarak_owner); the API's DATABASE_URL is tayarak_app and cannot.
  process.env.DATABASE_URL = process.env.MIGRATION_DATABASE_URL;
}
const result = spawnSync(process.execPath, [resolve(api, 'node_modules/prisma/build/index.js'), ...args], { cwd: api, env: process.env, stdio: 'inherit', windowsHide: true });
process.exit(result.status ?? 1);
