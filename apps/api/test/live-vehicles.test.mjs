import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { openRecoveryLab } from './recovery-fixture.mjs';

// QA 2026-12-17: the real checkout offered vehicles the region cannot price. The live region status now names the ones
// it can: a current tariff, a vehicle policy and, with OSRM, a road graph the vehicle may use.
const rules = { LIVE_COD_MAX_ORDER_PIASTERS: '1000000', LIVE_COD_MAX_OPEN_ORDERS: '5', LIVE_COD_SHOP_ACCEPT_MINUTES: '10', LIVE_COD_WEEK_START: '6' };
const names = ['LIVE_COD_REGIONS', 'ROUTES_PROVIDER', 'OSRM_ENDPOINTS', 'OSRM_SHARED_GRAPH_APPROVED', ...Object.keys(rules)];
let L; const saved = {};
describe('Vehicles a real delivery can be priced for', { concurrency: false }, () => {
  before(async () => { for (const k of names) saved[k] = process.env[k]; L = await openRecoveryLab({ vendors: 1 }); Object.assign(process.env, { LIVE_COD_REGIONS: L.region.id }, rules); }, { timeout: 180_000 });
  after(async () => { await L?.close(); for (const k of names) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; });
  const status = async () => L.ok(await L.user('CUSTOMER'), `/live/regions/${L.region.id}/status`);

  it('lists every vehicle with a tariff and a policy, in the app order', async () => {
    assert.deepEqual((await status()).vehicles, ['MOTORCYCLE', 'TUKTUK', 'CAR', 'BICYCLE']);
  });
  it('lists none in a region with no tariff yet, so the app says delivery is not available', async () => {
    const empty = await L.db.region.create({ data: { slug: `no-tariff-${Date.now()}`, name: 'Synthetic region without tariffs' } });
    process.env.LIVE_COD_REGIONS = `${L.region.id},${empty.id}`;
    assert.deepEqual((await L.ok(await L.user('CUSTOMER'), `/live/regions/${empty.id}/status`)).vehicles, []);
    process.env.LIVE_COD_REGIONS = L.region.id;
  });
  it('with OSRM, only vehicles with their own graph or an approved shared one', async () => {
    Object.assign(process.env, { ROUTES_PROVIDER: 'osrm', OSRM_ENDPOINTS: JSON.stringify({ CAR: 'http://127.0.0.1:9/', MOTORCYCLE: { url: 'http://127.0.0.1:9/', graph: 'CAR' } }), OSRM_SHARED_GRAPH_APPROVED: '' });
    assert.deepEqual((await status()).vehicles, ['CAR']);
    process.env.OSRM_SHARED_GRAPH_APPROVED = 'MOTORCYCLE';
    assert.deepEqual((await status()).vehicles, ['MOTORCYCLE', 'CAR']);
    delete process.env.ROUTES_PROVIDER;
  });
});
