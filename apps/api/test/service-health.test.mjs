import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { DispatchService } from '../dist/logistics/dispatch.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// Phase 6: the staff health page. Counts and times only; a worker round leaves its heartbeat.
describe('Service health', { concurrency: false }, () => {
  let L;
  before(async () => { L = await openRecoveryLab({ vendors: 1 }); }, { timeout: 180_000 });
  after(async () => { await L?.close(); });

  it('shows the database, the worker heartbeat and counts to administrators only', async () => {
    assert.equal(await L.app.get(DispatchService).leaderTick(), true);
    const h = await L.ok(L.admin, '/admin/health');
    assert.equal(h.database.up, true); assert.ok(h.database.latencyMs >= 0);
    assert.ok(h.dispatchWorker.lastRound && h.dispatchWorker.lastRound.seconds < 60);
    assert.deepEqual(h.backups, { lastSuccessAt: null, late: null, lastDrillAt: null }, 'nothing recorded yet: never claims a backup');
    assert.equal(typeof h.clientErrorsLastDay, 'number');
    assert.doesNotMatch(JSON.stringify(h), /\+\d{8,}/, 'no phone numbers');
    for (const actor of [L.support, L.merchants[0], await L.user('CUSTOMER')]) assert.equal((await L.api(actor, '/admin/health')).status, 403);
  });
});
