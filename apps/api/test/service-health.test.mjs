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

  it('knows the worker from its heartbeat, because only the worker container has the switch', async () => {
    assert.notEqual(process.env.DISPATCH_WORKER_ENABLED, 'true', 'like the API container in deploy/compose.prod.yml');
    const worker = async () => (await L.ok(L.admin, '/admin/health')).dispatchWorker;
    await L.db.serviceHeartbeat.deleteMany({ where: { name: 'dispatch-worker' } });
    assert.deepEqual(await worker(), { enabled: false, lastRound: null, late: null }, 'never ran');
    assert.equal(await L.app.get(DispatchService).leaderTick(), true);
    const running = await worker(); assert.deepEqual([running.enabled, running.late], [true, false]);
    await L.db.serviceHeartbeat.update({ where: { name: 'dispatch-worker' }, data: { at: new Date(Date.now() - 5 * 60_000) } });
    const stopped = await worker(); assert.deepEqual([stopped.enabled, stopped.late], [true, true], 'a worker that stopped is late, not switched off');
  });

  it('calls a backup late two hours after the interval the backup service runs on', async () => {
    const hour = 3_600_000, saved = process.env.BACKUP_INTERVAL_HOURS;
    const backup = async interval => { if (interval === undefined) delete process.env.BACKUP_INTERVAL_HOURS; else process.env.BACKUP_INTERVAL_HOURS = interval; const b = await L.ok(L.admin, '/admin/backups'); return [b.lateAfterHours, b.late]; };
    await L.db.backupRun.create({ data: { kind: 'BASE_BACKUP', ok: true, at: new Date(Date.now() - 10 * hour), name: '20261210T010000Z' } });
    try {
      assert.deepEqual(await backup(undefined), [26, false], 'once a day by default');
      assert.deepEqual(await backup('6'), [8, true]);
      assert.deepEqual(await backup('12'), [14, false]);
      assert.deepEqual(await backup('soon'), [26, false], 'not a number: the default');
      process.env.BACKUP_INTERVAL_HOURS = '6';
      assert.equal((await L.ok(L.admin, '/admin/health')).backups.late, true, 'the health page says the same');
    } finally { if (saved === undefined) delete process.env.BACKUP_INTERVAL_HOURS; else process.env.BACKUP_INTERVAL_HOURS = saved; await L.db.backupRun.deleteMany(); }
  });
});
