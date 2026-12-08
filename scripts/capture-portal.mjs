// Portal screen capture for the UI inventory (docs/UI_SCREEN_INVENTORY.md), over the Chrome DevTools Protocol with
// headless Edge; no extra package. It signs in with the synthetic lab's per-run logins (never printed), moves with the
// sidebar's links (the session lives in memory only), and writes a picture plus simple page checks per screen.
//
// usage: node scripts/capture-portal.mjs <.local/owned-finance-lab.json> <outDir>
// Needs the lab on 3013 and the portal on 3010, built with TAYARAK_API_ORIGIN=http://127.0.0.1:3013. Windows (Edge path).
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const [labFile, out] = process.argv.slice(2);
const creds = JSON.parse(readFileSync(labFile, 'utf8')).credentials;
const portal = 'http://127.0.0.1:3010';
const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
mkdirSync(out, { recursive: true });
const wait = ms => new Promise(r => setTimeout(r, ms));

const plan = {
  admin: ['/overview', '/operations', '/orders', '/recovery', '/accounts', '/riders', '/vendors', '/pricing', '/promotions', '/referrals', '/audit', '/catalog'],
  finance: ['/finance', '/finance/payments', '/finance/settlements', '/finance/live'],
  support: ['/support', '/support/reports', '/support/reviews'],
  merchant: ['/merchant', '/merchant/returns', '/merchant/statement', '/merchant/sales', '/merchant/reviews', '/merchant/promotions', '/merchant/help'],
};
const mobile = new Set(['/overview', '/orders', '/finance/settlements', '/merchant', '/merchant/sales']);

async function session(port) {
  for (let i = 0; i < 50; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find(t => t.type === 'page');
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await wait(200);
  }
  throw new Error('no DevTools endpoint');
}

function client(url) {
  const ws = new WebSocket(url);
  let id = 0;
  const pending = new Map();
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); }
  };
  const ready = new Promise(r => (ws.onopen = r));
  return {
    ready,
    send: (method, params = {}) => new Promise((resolve, reject) => { const n = ++id; pending.set(n, { resolve, reject }); ws.send(JSON.stringify({ id: n, method, params })); }),
    close: () => ws.close(),
  };
}

const evaluate = async (c, expression) => (await c.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value;

// Simple page checks; not an accessibility audit.
const checks = `(() => {
  const name = el => (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby') || el.title || el.textContent || '').trim();
  const visible = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const unnamedButtons = [...document.querySelectorAll('button, a[href], [role=button]')].filter(el => visible(el) && !name(el) && !el.querySelector('img[alt]:not([alt=""])')).length;
  const unlabeledFields = [...document.querySelectorAll('input:not([type=hidden]), select, textarea')].filter(el => visible(el) && !(el.labels && el.labels.length) && !el.getAttribute('aria-label') && !el.getAttribute('aria-labelledby') && !el.title).length;
  const imagesWithoutAlt = [...document.querySelectorAll('img')].filter(el => !el.hasAttribute('alt')).length;
  return { overflowX: document.documentElement.scrollWidth - window.innerWidth, unnamedButtons, unlabeledFields, imagesWithoutAlt, dir: document.documentElement.dir, lang: document.documentElement.lang, h1: document.querySelectorAll('h1').length, title: document.title };
})()`;

async function shot(c, file, width, height) {
  await c.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
  await wait(900);
  const { data } = await c.send('Page.captureScreenshot', { format: 'jpeg', quality: 78, captureBeyondViewport: false });
  writeFileSync(file, Buffer.from(data, 'base64'));
}

const report = [];
let port = 9333;
for (const [role, routes] of Object.entries(plan)) {
  const profile = join(tmpdir(), `tayarak-capture-${role}-${Date.now()}`);
  const browser = spawn(edge, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--disable-extensions', '--lang=ar', 'about:blank'], { stdio: 'ignore' });
  try {
    const c = client(await session(port));
    await c.ready;
    await c.send('Page.enable');
    await c.send('Runtime.enable');
    await c.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await c.send('Page.navigate', { url: portal + routes[0] });
    await wait(3500);
    if (role === 'admin') {
      await shot(c, join(out, 'portal-sign-in-desktop.jpg'), 1440, 900);
      await shot(c, join(out, 'portal-sign-in-mobile.jpg'), 390, 844);
      report.push({ role: 'anyone', route: 'sign-in', desktop: await evaluate(c, checks) });
      await c.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    }
    const { phone, password } = creds[role];
    const signedIn = await evaluate(c, `(async () => {
      const set = (el, v) => { const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value'); d.set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); };
      const phone = document.querySelector('input[name=phone]'), pass = document.querySelector('input[name=password]');
      if (!phone || !pass) return 'no form';
      set(phone, ${JSON.stringify(phone)}); set(pass, ${JSON.stringify(password)});
      (pass.form.querySelector('button[type=submit]') || pass.form.querySelector('button')).click();
      for (let i = 0; i < 40; i++) { await new Promise(r => setTimeout(r, 250)); if (!document.querySelector('input[name=password]')) return 'ok'; }
      return document.querySelector('[role=alert]')?.textContent?.slice(0, 120) || 'still on sign-in';
    })()`);
    if (signedIn !== 'ok') { report.push({ role, route: '/', error: `sign-in: ${signedIn}` }); continue; }
    for (const route of routes) {
      await c.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
      // The session lives in memory only (by design), so move with the sidebar's links, never a reload.
      const moved = route === routes[0] ? 'here' : await evaluate(c, `(() => { const a = document.querySelector('a[href="${route}"]'); if (!a) return 'no link'; a.click(); return 'ok'; })()`);
      await wait(3500);
      const where = await evaluate(c, 'location.pathname + (document.querySelector("input[name=password]") ? " SIGN-IN" : "")');
      if (moved === 'no link' || where !== route) { report.push({ role, route, error: `not reached (${moved}, at ${where})` }); continue; }
      const id = `portal-${role}${route.replaceAll('/', '-')}`;
      await shot(c, join(out, `${id}-desktop.jpg`), 1440, 900);
      const desktop = await evaluate(c, checks);
      let phoneCheck = null;
      if (mobile.has(route)) {
        await shot(c, join(out, `${id}-mobile.jpg`), 390, 844);
        phoneCheck = await evaluate(c, checks);
      }
      report.push({ role, route, desktop, mobile: phoneCheck });
    }
    c.close();
  } catch (error) {
    report.push({ role, error: String(error.message) });
  } finally {
    browser.kill();
    // Edge leaves its child processes behind; stop exactly the ones using this run's profile.
    spawnSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -like '*${profile.split(/[\/]/).pop()}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`], { stdio: 'ignore' });
    await wait(800);
    try { rmSync(profile, { recursive: true, force: true }); } catch {}
    port++;
  }
}
writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 2));
process.exitCode = 0;
console.log(JSON.stringify(report.map(r => r.error ? `${r.role} ${r.route ?? ''} ERROR ${r.error}` : `${r.role} ${r.route} overflowX=${r.desktop.overflowX}/${r.mobile?.overflowX ?? '-'} unnamed=${r.desktop.unnamedButtons} unlabeled=${r.desktop.unlabeledFields} noAlt=${r.desktop.imagesWithoutAlt} dir=${r.desktop.dir} h1=${r.desktop.h1}`), null, 1));

setTimeout(() => process.exit(0), 500);
