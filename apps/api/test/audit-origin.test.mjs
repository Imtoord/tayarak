import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { ipPrefix } from '../dist/request-context.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// SEC-08 / P2-10: every audited action names the network it came from (a prefix, not the address) and the user agent.
describe('Audit origin', { concurrency: false }, () => {
  let L;
  before(async () => { L = await openRecoveryLab({ vendors: 1, http: true }); }, { timeout: 180_000 });
  after(async () => { await L?.close(); });

  it('keeps only a network prefix of the address', () => {
    assert.equal(ipPrefix('203.0.113.77'), '203.0.113.0/24');
    assert.equal(ipPrefix('::ffff:198.51.100.9'), '198.51.100.0/24');
    assert.equal(ipPrefix('2001:db8:abcd:12::1'), '2001:db8:abcd::/48');
    assert.equal(ipPrefix('::1'), '0:0:0::/48');
    assert.equal(ipPrefix('not an address'), null);
    assert.equal(ipPrefix(undefined), null);
  });

  it('stamps an audited action with the caller prefix and user agent, from behind a trusted local proxy', async () => {
    // A staff account of the same region: an administrator may end its sessions.
    const rider = await L.user('SUPPORT');
    await L.db.regionMembership.create({ data: { userId: rider.id, regionId: L.region.id } });
    const res = await fetch(`${await L.app.getUrl()}/api/admin/users/${rider.id}/sessions/revoke`, { method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${L.tokenOf(L.admin)}`, 'user-agent': 'SyntheticBrowser/1.0', 'x-forwarded-for': '203.0.113.77' },
      body: JSON.stringify({ reason: 'Synthetic: audit origin check' }) });
    assert.equal(res.status, 200, await res.text());
    const row = await L.db.auditLog.findFirstOrThrow({ where: { entityId: rider.id, action: 'ACCOUNT_SESSIONS_REVOKED' } });
    assert.equal(row.ipPrefix, '203.0.113.0/24');
    assert.equal(row.userAgent, 'SyntheticBrowser/1.0');
    assert.doesNotMatch(JSON.stringify(row), /203\.0\.113\.77/, 'never the full address');
  });
});
