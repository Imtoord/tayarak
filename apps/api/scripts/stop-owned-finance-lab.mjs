import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const file = resolve(dirname(fileURLToPath(import.meta.url)), '../../../.local/owned-finance-lab.json');
const meta = JSON.parse(await readFile(file, 'utf8'));
const origin = new URL(meta.apiOrigin);
if (meta.mode !== 'SYNTHETIC_OWNED_FINANCE_SCHEMA_ONLY' || meta.providerSending !== false || origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1' || origin.origin !== meta.apiOrigin || !/^[a-f0-9-]{36}$/.test(meta.runId) || !/^tayarak_finance_demo_[a-f0-9]{24}$/.test(meta.schema)) throw new Error('Invalid owned finance lab marker');
const headers = { 'x-demo-control': meta.runId };
const response = await fetch(`${origin.origin}/__owned-finance-lab/status`, { headers, signal: AbortSignal.timeout(3000) });
const state = response.ok ? await response.json() : null;
if (!state || state.runId !== meta.runId || state.schema !== meta.schema || state.mode !== meta.mode || state.providerSending !== false) throw new Error('Not the matching owned finance lab');
const stop = await fetch(`${origin.origin}/__owned-finance-lab/stop`, { method: 'POST', headers, signal: AbortSignal.timeout(3000) });
if (stop.status !== 202) throw new Error('Owned finance lab stop rejected');
for (let i = 0; i < 25; i++) {
  await new Promise(r => setTimeout(r, 200));
  try { await readFile(file); } catch { console.log('Stopped finance lab and removed only its nonce-owned schema.'); process.exit(0); }
}
throw new Error('Owned finance cleanup not confirmed; preserve marker for review');
