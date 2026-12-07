// SEC-01: every read of one order, by everyone who has nothing to do with it. Synthetic data only.
// Each path is first called by the party it belongs to, so a wrong path (a 404 for everyone) cannot pass.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { openRecoveryLab } from './recovery-fixture.mjs';

let L, o, r, shop, outsiders;
const saved = {};

describe('Order isolation', { concurrency: false }, () => {
  before(async () => {
    for (const name of ['SANDBOX_SETTLEMENTS_ENABLED', 'SANDBOX_SETTLEMENTS_WRITES_ENABLED', 'CHAT_SANDBOX_ENABLED']) { saved[name] = process.env[name]; process.env[name] = 'true'; }
    L = await openRecoveryLab({ vendors: 4 });
    o = await L.order(2); r = await L.rider(); await L.advance(o); await L.assign(o, r);
    shop = await L.db.vendorOrder.findFirstOrThrow({ where: { orderId: o.id, branchId: L.branches[0].id } });
    const farAdmin = await L.user('ADMIN', 'other region');
    const farRegion = await L.db.region.create({ data: { slug: 'far-' + Date.now(), name: 'Synthetic far region' } });
    await L.db.regionMembership.create({ data: { userId: farAdmin.id, regionId: farRegion.id } });
    outsiders = { customer: await L.user('CUSTOMER', 'stranger'), merchant: L.merchants[3], rider: await L.rider(), admin: farAdmin };
  }, { timeout: 180_000 });
  after(async () => { await L?.close(); for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v; });

  const reads = () => [
    ['customer', `/orders/${o.id}`],
    ['customer', `/orders/${o.id}/substitutions`],
    ['customer', `/orders/${o.id}/tracking`],
    ['customer', `/orders/${o.id}/reviews`],
    ['customer', `/customer/orders/${o.id}/return-options`],
    ['customer', `/customer/orders/${o.id}/slots`],
    ['customer', `/customer/orders/${o.id}/sandbox-delivery`],
    ['customer', `/customer/orders/${o.id}/sandbox-delivery-completion`],
    ['customer', `/orders/${o.id}/chat/rider`],
    ['customer', `/orders/${o.id}/chat/${shop.id}`],
    ['merchant', `/vendor-orders/${shop.id}`],
    ['merchant', `/vendor-orders/${shop.id}/substitutions`],
    ['merchant', `/vendor-orders/${shop.id}/chat`],
    ['merchant', `/vendor-orders/${shop.id}/funding-claims`],
    ['customer', `/vendor-orders/${shop.id}/funding-arrangement`],
    ['merchant', `/vendor-orders/${shop.id}/sandbox-custody`],
    ['merchant', `/vendor-orders/${shop.id}/sandbox-custody-declaration`],
    ['rider', `/rider/orders/${o.id}/sandbox-delivery`],
    ['rider', `/rider/orders/${o.id}/sandbox-delivery-completion`],
    ['rider', `/rider/orders/${o.id}/sandbox-pickup-readiness`],
    ['rider', `/rider/vendor-orders/${shop.id}/sandbox-custody`],
    ['rider', `/rider/vendor-orders/${shop.id}/sandbox-pickup-acknowledgement`],
    ['rider', `/orders/${o.id}/chat/rider`],
  ];
  const owner = party => ({ customer: o.customer, merchant: L.merchantOf(shop.branchId), rider: r })[party];

  it('answers each path for the party it belongs to', async () => {
    const wrong = [];
    for (const [party, path] of reads()) { const res = await L.api(owner(party), path); if ([403, 404].includes(res.status)) wrong.push(`${party} ${path} -> ${res.status} ${JSON.stringify(res.body).slice(0, 120)}`); }
    assert.deepEqual(wrong, []);
  });

  it('refuses every other customer, shop, Rider and out-of-region admin, and leaks nothing', async () => {
    const leaks = [];
    for (const [, path] of reads()) for (const [who, actor] of Object.entries(outsiders)) {
      const res = await L.api(actor, path);
      if (res.status < 400 || JSON.stringify(res.body).includes('Synthetic destination')) leaks.push(`${who} ${path} -> ${res.status}`);
    }
    assert.deepEqual(leaks, []);
  });

  it('keeps one customer\'s order out of another customer\'s and shop\'s lists', async () => {
    for (const path of ['/customer/orders', '/orders']) { const res = await L.api(outsiders.customer, path); if (res.status < 300) assert.ok(!JSON.stringify(res.body).includes(o.id), path); }
    for (const path of ['/vendor-orders', '/orders']) { const res = await L.api(outsiders.merchant, path); if (res.status < 300) assert.ok(!JSON.stringify(res.body).includes(o.id), path); }
    for (const path of ['/rider/orders', '/rider/route']) { const res = await L.api(outsiders.rider, path); if (res.status < 300) assert.ok(!JSON.stringify(res.body).includes(o.id), path); }
    const far = await L.api(outsiders.admin, `/admin/dispatch/jobs?regionId=${L.region.id}`); assert.ok(far.status >= 400, 'another region\'s dispatch desk');
  });
});
