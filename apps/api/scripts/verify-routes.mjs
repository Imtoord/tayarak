// Roadmap F4b: checks road distances from the configured OSRM servers against distances measured on the ground in the
// launch region. Read-only; it never writes to the database.
//
//   node scripts/verify-routes.mjs <pairs.csv> [--tolerance=15]
//
// pairs.csv (owner or staff provide it; keep it out of Git, for example in .local/): a header line, then one row per
// trip:  name,fromLat,fromLng,toLat,toLng,vehicle,measuredMeters
// The run fails (exit 1) when any trip differs from its measured distance by more than the tolerance in percent, when
// a trip has no road, or when a vehicle has no OSRM server. The pass threshold is the owner's decision (default 15%).
import { readFileSync } from 'node:fs';

const [file, ...flags] = process.argv.slice(2);
if (!file) { console.error('usage: node scripts/verify-routes.mjs <pairs.csv> [--tolerance=15]'); process.exit(2); }
const toleranceFlag = flags.find(f => f.startsWith('--tolerance='));
const tolerance = toleranceFlag ? Number(toleranceFlag.split('=')[1]) : 15;
if (!Number.isFinite(tolerance) || tolerance <= 0 || tolerance > 100) { console.error('--tolerance must be a percentage from 0 to 100'); process.exit(2); }
let endpoints;
try { endpoints = JSON.parse(process.env.OSRM_ENDPOINTS ?? ''); } catch { console.error('Set OSRM_ENDPOINTS as for the API, for example {"CAR":"http://127.0.0.1:5001"}'); process.exit(2); }

const rows = readFileSync(file, 'utf8').split(/\r?\n/).map(l => l.trim()).filter(Boolean).slice(1);
let failed = 0;
console.log(`trip | vehicle | measured m | OSRM m | difference`);
for (const line of rows) {
  const [name, fromLat, fromLng, toLat, toLng, vehicle, measured] = line.split(',').map(v => v.trim());
  const coords = [fromLat, fromLng, toLat, toLng, measured].map(Number);
  if (!name || coords.some(n => !Number.isFinite(n)) || coords[4] <= 0) { console.log(`${name || '?'} | bad row`); failed++; continue; }
  // A plain URL, or {url, graph} for a vehicle on another vehicle's graph (LOG-01): the check names the graph it used.
  const entry = endpoints[vehicle], base = typeof entry === 'string' ? entry : entry?.url;
  if (entry && typeof entry === 'object' && entry.graph !== vehicle) console.log(`${name} | ${vehicle} | checked on the ${entry.graph} graph`);
  if (!base) { console.log(`${name} | ${vehicle} | no OSRM server for this vehicle`); failed++; continue; }
  try {
    const response = await fetch(`${base.replace(/\/$/, '')}/route/v1/driving/${coords[1]},${coords[0]};${coords[3]},${coords[2]}?overview=false`, { signal: AbortSignal.timeout(10000) });
    const data = await response.json();
    const meters = data.code === 'Ok' ? Math.round(data.routes[0].distance) : null;
    if (meters === null) { console.log(`${name} | ${vehicle} | ${coords[4]} | no road | FAIL`); failed++; continue; }
    const diff = Math.abs(meters - coords[4]) / coords[4] * 100;
    const ok = diff <= tolerance;
    if (!ok) failed++;
    console.log(`${name} | ${vehicle} | ${coords[4]} | ${meters} | ${diff.toFixed(1)}% ${ok ? 'ok' : 'FAIL'}`);
  } catch { console.log(`${name} | ${vehicle} | OSRM unreachable | FAIL`); failed++; }
}
console.log(`${rows.length - failed} of ${rows.length} trips within ${tolerance}%`);
process.exitCode = failed ? 1 : 0;
