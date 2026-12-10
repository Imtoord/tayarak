// One command for the whole offline demo: owned synthetic API, portal, customer and Rider web apps.
// Loopback only. Ctrl+C stops everything and removes only the schema this run created.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createServer as tcp } from 'node:net';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ownedScenarioOptions } from '../apps/api/scripts/owned-scenario-options.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), windows = process.platform === 'win32';
export const ports = { portal: 3000, customer: 3002, api: 3003, rider: 3100 };
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.ttf': 'font/ttf', '.otf': 'font/otf' };

/** The lab owns the scenario rules; only --skip-build belongs to this launcher. */
export function demoOptions(args) {
  const scenario = args.filter(arg => arg !== '--skip-build');
  if (args.length - scenario.length > 1 || scenario.includes('--pickup-scenario')) throw new Error('Unsupported demo option');
  const { vendors, vehicle, freeRider } = ownedScenarioOptions(['--delivery-scenario', ...scenario]);
  return { vendors, vehicle, freeRider, build: scenario.length === args.length };
}
/** Serves one finished web build. Nothing outside that folder can be read. */
export function staticServer(directory) {
  const base = resolve(directory);
  return createServer(async (request, response) => {
    try {
      const path = decodeURIComponent(new URL(request.url, 'http://localhost').pathname), file = resolve(base, `.${path === '/' ? '/index.html' : path}`);
      if (!file.startsWith(base + sep) || !['GET', 'HEAD'].includes(request.method)) return void response.writeHead(404).end();
      const body = await readFile(file);
      response.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }).end(body);
    } catch { response.writeHead(404).end(); }
  });
}
const free = port => new Promise(done => { const probe = tcp(); probe.once('error', () => done(false)); probe.listen(port, '127.0.0.1', () => probe.close(() => done(true))); });

async function main() {
  const options = demoOptions(process.argv.slice(2)), origin = `http://127.0.0.1:${ports.api}`, marker = join(root, '.local/owned-finance-lab.json');
  if (existsSync(marker)) throw new Error('A lab is already recorded in .local. Stop it first: node apps/api/scripts/stop-owned-finance-lab.mjs');
  for (const [name, port] of Object.entries(ports)) if (!await free(port)) throw new Error(`Port ${port} (${name}) is in use. Close that program and try again.`);
  // Commands and arguments are fixed here; a shell is needed only for .cmd/.bat files on Windows.
  const run = (label, command, args, cwd = root, env = {}) => { console.log(`• ${label}`); const options = { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'ignore', 'inherit'] }, result = windows ? spawnSync([command, ...args].join(' '), { ...options, shell: true }) : spawnSync(command, args, options); if (result.status !== 0) throw new Error(`${label} failed`); };
  const flutter = process.env.TAYARAK_FLUTTER ?? 'flutter', quoted = windows ? `"${flutter}"` : flutter, hasFlutter = options.build && (windows ? spawnSync(`${quoted} --version`, { shell: true, stdio: 'ignore' }) : spawnSync(flutter, ['--version'], { stdio: 'ignore' })).status === 0;
  if (options.build) {
    run('Building the API', 'corepack', ['pnpm', '--filter', '@tayarak/api', 'build']);
    run('Building the portal', 'corepack', ['pnpm', '--filter', '@tayarak/admin', 'build'], root, { TAYARAK_API_ORIGIN: origin });
    if (hasFlutter) for (const app of ['customer', 'rider']) run(`Building the ${app} app`, quoted, ['build', 'web', '--no-web-resources-cdn', '--no-wasm-dry-run', `--dart-define=API_BASE_URL=${origin}/api/`, '--dart-define=ALLOW_LOCAL_API=true', '--dart-define=SIMULATED_POSITION=true'], join(root, 'apps', app));
  }
  const children = [], servers = []; let stopping = false;
  const stop = async code => {
    if (stopping) return; stopping = true; console.log('Stopping the demo…');
    if (existsSync(marker)) code = spawnSync(process.execPath, ['apps/api/scripts/stop-owned-finance-lab.mjs'], { cwd: root, stdio: 'inherit' }).status || code;
    for (const child of children) child.kill();
    for (const server of servers) { server.closeAllConnections(); server.close(); }
    process.exitCode = code; setTimeout(() => process.exit(code), 500);
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', ...(windows ? ['SIGBREAK'] : [])]) process.on(signal, () => void stop(0));
  const start = (args, env, cwd = root) => {
    // Detached, so Ctrl+C reaches only this script. A shared one let the lab and this script
    // clean up at the same time, and the lab was killed half way.
    const child = spawn(process.execPath, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'ignore', 'inherit'], detached: true, windowsHide: true });
    child.once('exit', code => { if (!stopping) { console.error(`${args[0]} stopped unexpectedly (${code}).`); void stop(1); } }); children.push(child);
  };
  try {
    console.log('• Starting the synthetic API');
    start(['apps/api/scripts/owned-finance-lab.mjs', '--delivery-scenario', `--vendors=${options.vendors}`, `--vehicle=${options.vehicle}`, ...(options.freeRider ? ['--free-rider'] : [])], { ALLOW_SYNTHETIC_FINANCE_LAB: 'true', FINANCE_LAB_PORT: String(ports.api) });
    const ready = async url => { for (let i = 0; i < 180 && !stopping; i++) { if (await fetch(url, { signal: AbortSignal.timeout(2000) }).then(() => true, () => false)) return; await new Promise(done => setTimeout(done, 500)); } throw new Error(`${url} did not start`); };
    await ready(`${origin}/api/health`);
    while (!existsSync(marker) && !stopping) await new Promise(done => setTimeout(done, 200));
    start([join(root, 'apps/admin/node_modules/next/dist/bin/next'), 'start', '--hostname', '127.0.0.1', '--port', String(ports.portal)], { TAYARAK_API_ORIGIN: origin }, join(root, 'apps/admin'));
    await ready(`http://127.0.0.1:${ports.portal}/`);
    const lines = [['Portal (admin, finance, merchant)', ports.portal]];
    for (const app of ['customer', 'rider']) {
      const directory = join(root, 'apps', app, 'build/web');
      if (!existsSync(join(directory, 'index.html'))) { console.log(`• The ${app} app is not built: install Flutter 3.50 or set TAYARAK_FLUTTER to its path.`); continue; }
      if (options.build && !hasFlutter) console.log(`• Flutter was not found, so the ${app} app is an earlier build.`);
      const server = staticServer(directory); await new Promise((done, fail) => server.once('error', fail).listen(ports[app], '127.0.0.1', done)); servers.push(server); lines.push([`${app === 'rider' ? 'Rider' : 'Customer'} app`, ports[app]]);
    }
    console.log(`\nTAYARAK DEMO READY • synthetic data, no real money, nothing public\n${lines.map(([name, port]) => `  ${name}: http://127.0.0.1:${port}`).join('\n')}\n  Logins for this run only: .local/owned-finance-lab.json\n  Press Ctrl+C to stop and clean up.`);
  } catch (error) { if (!stopping) console.error(error.message); await stop(1); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(error => { console.error(error.message); process.exitCode = 1; });
