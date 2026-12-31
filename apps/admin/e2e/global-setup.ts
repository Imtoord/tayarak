// Starts the built API and the portal on free loopback ports, seeds a synthetic world, and stops both afterwards.
// The API runs in development mode against the worktree's own development database (see e2e/seed.mjs for the
// guards). Staff sign in with the password alone, as they do everywhere (docs/ACCOUNTS.md).
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, resolve } from 'node:path';
import { parseEnv } from 'node:util';

const admin = resolve(__dirname, '..'); // Playwright loads this file as CommonJS
const api = resolve(admin, '../api');
const next = resolve(admin, 'node_modules/next/dist/bin/next');
export const fixtureFile = resolve(admin, 'node_modules/.cache/tayarak-e2e/fixture.json');

const portFree = (port: number) => new Promise<boolean>(done => { const probe = createServer(); probe.once('error', () => done(false)); probe.listen(port, '127.0.0.1', () => probe.close(() => done(true))); });
const anyPort = () => new Promise<number>((done, fail) => { const probe = createServer(); probe.once('error', fail); probe.listen(0, '127.0.0.1', () => { const { port } = probe.address() as { port: number }; probe.close(() => done(port)); }); });
/** A stable API port lets a second run reuse the portal build (the API address is baked into it). */
async function pick(preferred: number) { return await portFree(preferred) ? preferred : anyPort(); }

async function waitFor(url: string, child: ChildProcess, label: string, seconds = 90) {
  for (let i = 0; i < seconds * 4; i++) {
    if (child.exitCode !== null) throw new Error(`${label} exited early with code ${child.exitCode}`);
    try { const response = await fetch(url, { signal: AbortSignal.timeout(2000) }); if (response.ok) return; } catch { /* not up yet */ }
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error(`${label} did not answer at ${url}`);
}
function start(label: string, args: string[], cwd: string, env: NodeJS.ProcessEnv) {
  const child = spawn(process.execPath, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'ignore', 'pipe'] });
  let tail = '';
  child.stderr?.on('data', chunk => { tail = (tail + chunk).slice(-4000); });
  child.on('exit', code => { if (code && code !== 0 && !stopping) process.stderr.write(`[e2e] ${label} exited ${code}\n${tail}\n`); });
  return child;
}
let stopping = false;

/** The rewrite target the current portal build was made with, or null when there is no build. */
function builtApiOrigin(): string | null {
  const manifest = resolve(admin, '.next/routes-manifest.json');
  if (!existsSync(manifest) || !existsSync(resolve(admin, '.next/BUILD_ID'))) return null;
  const routes = JSON.parse(readFileSync(manifest, 'utf8')) as { rewrites?: { beforeFiles?: { destination: string }[]; afterFiles?: { destination: string }[] } | { destination: string }[] };
  const list = Array.isArray(routes.rewrites) ? routes.rewrites : [...(routes.rewrites?.beforeFiles ?? []), ...(routes.rewrites?.afterFiles ?? [])];
  const target = list.find(rule => rule.destination.includes('/api/'))?.destination;
  return target ? new URL(target.replace(/:path\*/, 'x')).origin : null;
}

/** The database the run writes to, named explicitly: E2E_DATABASE_URL, else the worktree .env's development DATABASE_URL.
 *  e2e/seed.mjs refuses it unless it is a loopback database named …_dev or …_e2e. */
function e2eDatabase(): string {
  if (process.env.E2E_DATABASE_URL) return process.env.E2E_DATABASE_URL;
  const envFile = resolve(admin, '../../.env');
  const url = existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')).DATABASE_URL : undefined;
  if (!url) throw new Error('Set E2E_DATABASE_URL, or DATABASE_URL in the worktree .env, to a loopback development database');
  return url;
}

export default async function globalSetup() {
  if (!existsSync(resolve(api, 'dist/main.js'))) throw new Error('Build the API first: corepack pnpm --filter @tayarak/api build');
  const database = e2eDatabase();
  const apiPort = await pick(Number(process.env.E2E_API_PORT ?? 3911));
  const portalPort = await anyPort();
  const apiOrigin = `http://127.0.0.1:${apiPort}`, portalOrigin = `http://127.0.0.1:${portalPort}`;

  // The portal is rebuilt every run so the tests see the current source. E2E_REUSE_BUILD=1 skips that while iterating
  // on the tests alone, as long as the existing build points at the same API address.
  if (process.env.E2E_REUSE_BUILD !== '1' || builtApiOrigin() !== apiOrigin) {
    process.stderr.write(`[e2e] building the portal for ${apiOrigin}…\n`);
    execFileSync(process.execPath, [resolve(admin, 'scripts/prepare-map.mjs')], { cwd: admin, stdio: 'ignore' });
    execFileSync(process.execPath, [next, 'build'], { cwd: admin, stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, NODE_ENV: 'production', TAYARAK_API_ORIGIN: apiOrigin, NEXT_PUBLIC_MAP_PROVIDER: 'protomaps' } });
  }

  const seed = execFileSync(process.execPath, [resolve(admin, 'e2e/seed.mjs')], { cwd: admin, encoding: 'utf8', env: { ...process.env, E2E_DATABASE_URL: database } });

  const apiChild = start('API', ['dist/main.js'], api, {
    NODE_ENV: 'development', API_HOST: '127.0.0.1', API_PORT: String(apiPort), CLIENT_ORIGINS: portalOrigin, ADMIN_ORIGIN: portalOrigin,
    IDENTITY_STAFF_MFA_REQUIRED: 'false', ROUTES_PROVIDER: 'disabled', DISPATCH_WORKER_ENABLED: 'false', LOGISTICS_DISPATCH_ENABLED: 'false',
    DATABASE_URL: database, SUPPORT_DESK_ENABLED: 'true', LIVE_CHAT_ENABLED: 'true', CLINICS_ENABLED: 'true', PHARMACY_INVOICES_ENABLED: 'true', IDENTITY_MFA_KEY: randomBytes(32).toString('hex'),
    // The street map is on in the build; support.ts answers its tiles, so no run asks the map company for anything.
    PROTOMAPS_API_KEY: '',
    // Real orders only in the seed's second region, with made-up limits.
    LIVE_COD_REGIONS: (JSON.parse(seed) as { live: { regionId: string } }).live.regionId,
    LIVE_COD_MAX_ORDER_PIASTERS: '100000', LIVE_COD_MAX_OPEN_ORDERS: '2', LIVE_COD_SHOP_ACCEPT_MINUTES: '10', LIVE_COD_WEEK_START: '6',
  });
  const portalChild = start('portal', [next, 'start', '--hostname', '127.0.0.1', '--port', String(portalPort)], admin, { NODE_ENV: 'production', TAYARAK_API_ORIGIN: apiOrigin });
  const stop = async () => {
    stopping = true;
    for (const child of [portalChild, apiChild]) if (child.exitCode === null) child.kill();
    await Promise.all([portalChild, apiChild].map(child => child.exitCode === null ? new Promise(r => child.once('exit', r)) : null));
  };
  try {
    await waitFor(`${apiOrigin}/api/health`, apiChild, 'API');
    await waitFor(`${portalOrigin}/api/health`, portalChild, 'portal');
  } catch (problem) { await stop(); throw problem; }
  mkdirSync(dirname(fixtureFile), { recursive: true });
  rmSync(resolve(dirname(fixtureFile), 'sign-ins.json'), { force: true }); // the seed cleared the service's own counters
  writeFileSync(fixtureFile, JSON.stringify({ ...JSON.parse(seed), baseUrl: portalOrigin }));
  return stop;
}
