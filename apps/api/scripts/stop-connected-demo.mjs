import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const file = resolve(dirname(fileURLToPath(import.meta.url)), '../../../.local/connected-demo.json');
const meta = JSON.parse(await readFile(file, 'utf8'));
const origin = new URL(meta.apiOrigin);
if (meta.mode !== 'SYNTHETIC_TEST_DATABASE_ONLY' || origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1' || origin.origin !== meta.apiOrigin || !/^[a-f0-9-]{36}$/.test(meta.runId)) throw new Error('Invalid synthetic run marker');
const headers = { 'x-demo-control': meta.runId };
const state = await fetch(`${origin.origin}/__synthetic-demo/status`, { headers, signal: AbortSignal.timeout(3000) });
if (!state.ok || (await state.json()).runId !== meta.runId) throw new Error('This is not the matching isolated synthetic server');
const stop = await fetch(`${origin.origin}/__synthetic-demo/stop`, { method: 'POST', headers, signal: AbortSignal.timeout(3000) });
if (stop.status !== 202) throw new Error('Synthetic stop rejected');
for (let attempt = 0; attempt < 25; attempt++) {
  await new Promise(resolve => setTimeout(resolve, 200));
  try { await readFile(file); } catch { console.log('Stopped synthetic server and removed only its fixture records.'); process.exit(0); }
}
throw new Error('Synthetic cleanup not confirmed; preserve the marker for operator recovery');
