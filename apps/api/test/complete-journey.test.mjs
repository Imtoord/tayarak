// One new cash order from checkout to the Rider's repayment, using only what the screens can call.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { openRecoveryLab } from './recovery-fixture.mjs';

let L, dispatch, finance, r, o;
const waiting = async actor => (await L.ok(actor, `/finance/claims?regionId=${L.region.id}`)).items;
const simulate = (actor, claim, key) => L.api(actor, `/finance/claims/${claim.id}/simulated-confirmation`, 'POST', { expectedVersion: claim.version, confirm: true }, key);
const claim = async (actor, link, flow) => L.ok(actor, `/finance/arrangements/${link.intentId}/claims`, 'POST', { flow, amountPiasters: link.goodsPiasters, evidenceToken: 'sandbox_' + randomUUID() });
const receive = (actor, row) => L.ok(actor, `/finance/claims/${row.id}/acknowledgement`, 'POST', { expectedVersion: row.version, amountPiasters: row.amountPiasters, acknowledge: true });

describe('A complete cash order', { concurrency: false }, () => {
  before(async () => {
    L = await openRecoveryLab({ vendors: 3 }); const { DispatchService } = await import('../dist/logistics/dispatch.js'); dispatch = L.app.get(DispatchService, { strict: false });
    finance = await L.user('FINANCE', 'reviewer'); await L.db.regionMembership.create({ data: { userId: finance.id, regionId: L.region.id } });
  }, { timeout: 180_000 });
  after(() => L?.close());

  it('keeps looking for a Rider, also after ten minutes, then shows what the offer is worth', async () => {
    o = await L.order(3, { mode: 'RIDER_COD' }); const job = await L.db.dispatchJob.findUniqueOrThrow({ where: { orderId: o.id } });
    await dispatch.advance(job.id); assert.equal((await L.db.dispatchJob.findUniqueOrThrow({ where: { id: job.id } })).state, 'SINGLE', 'nobody is online yet');
    r = await L.rider(); await dispatch.advance(job.id); const [offer] = (await L.ok(r, '/rider/self')).offers, order = await L.db.order.findUniqueOrThrow({ where: { id: o.id } }), fee = order.deliveryFeePiasters;
    assert.deepEqual([offer.shopCount, offer.cashNeededPiasters, offer.earningsPiasters, offer.routeMeters], [3, 3003, fee - Math.floor(fee * 2000 / 10000), order.routeMeters]); assert.equal(offer.customerCashPiasters, null, 'a practice order does not say what the customer pays'); assert.deepEqual(offer.shops, [0, 1, 2].map(i => `Synthetic vendor ${i} • Synthetic branch ${i}`)); assert.ok(!JSON.stringify(offer).includes('Synthetic destination'));
    const late = await L.order(1), old = await L.db.dispatchJob.findUniqueOrThrow({ where: { orderId: late.id } }); await L.db.$executeRaw`UPDATE "DispatchJob" SET "createdAt"=now()-interval '11 minutes' WHERE id=${old.id}`;
    await L.ok(r, '/rider/availability', 'POST', { online: false, locationConsent: false }); await dispatch.advance(old.id); assert.equal((await L.db.dispatchJob.findUniqueOrThrow({ where: { id: old.id } })).state, 'SINGLE', 'after ten minutes it keeps searching (staff are told by the bell: dispatch-retry.test.mjs)');
    await L.ok(r, '/rider/availability', 'POST', { online: true, locationConsent: true }); await L.ok(r, '/rider/location', 'POST', { latitude: 27, longitude: 31 });
    const manual = await L.ok(L.admin, `/admin/dispatch/jobs/${job.id}/manual-assign`, 'POST', { riderId: r.profileId, reason: 'Back online' }); await L.ok(r, `/dispatch/offers/${manual.offerId}/accept`, 'POST', {});
  });
  it('names each stop for its own Rider only', async () => {
    const { route } = await L.ok(r, '/rider/route'), drop = route.stops.at(-1); assert.deepEqual([drop.title, drop.address], ['العميل', 'Synthetic destination']); assert.ok(route.stops.slice(0, -1).every(stop => stop.title.startsWith('Synthetic vendor') && stop.address.startsWith('Synthetic address')));
    const region = await L.ok(L.admin, `/admin/riders/${r.profileId}/route`); assert.ok(region.route.stops.every(stop => stop.title === undefined && stop.address === undefined));
  });
  it('lets finance confirm a payment only after both sides recorded it, and exactly once', async () => {
    await L.advance(o); const links = o.created.fundingConsents;
    for (const [i, link] of links.entries()) {
      const merchant = L.merchantOf(link.branchId), row = await claim(r, link, 'RIDER_TO_MERCHANT'); let [open] = (await waiting(finance)).filter(item => item.id === row.id);
      assert.deepEqual([open.canConfirm, open.paidBy, open.orderId], [false, 'Synthetic RIDER', o.id]); assert.match(open.shop, /^Synthetic vendor \d • Synthetic branch \d$/); assert.equal((await simulate(finance, open)).status, 409, 'the shop did not record it yet');
      await receive(merchant, row); [open] = (await waiting(finance)).filter(item => item.id === row.id); assert.equal(open.canConfirm, true);
      if (i === 0) {
        for (const actor of [r, merchant, o.customer, L.support]) assert.equal((await simulate(actor, open)).status, 403); const stranger = await L.user('FINANCE'); assert.equal((await simulate(stranger, open)).status, 404); assert.equal((await L.api(stranger, `/finance/claims?regionId=${L.region.id}`)).status, 404); assert.equal((await simulate(finance, { ...open, version: 9 })).status, 409);
        await L.ok(L.admin, `/admin/users/${merchant.id}/setup-code`, 'POST', { reason: 'Synthetic new code' }); assert.equal((await waiting(L.admin)).find(item => item.id === row.id).canConfirm, false); assert.equal((await simulate(L.admin, open)).status, 409, 'who could sign in as the shop is not independent');
        const saved = process.env.FINANCE_SANDBOX_MOCK_PROVIDER_ENABLED; process.env.FINANCE_SANDBOX_MOCK_PROVIDER_ENABLED = 'false'; try { assert.equal((await simulate(finance, open)).status, 503); assert.equal((await L.ok(finance, `/finance/claims?regionId=${L.region.id}`)).simulatedProvider, false); } finally { process.env.FINANCE_SANDBOX_MOCK_PROVIDER_ENABLED = saved; }
      }
      const key = randomUUID(), done = await simulate(finance, open, key); assert.equal(done.status, 201, JSON.stringify(done.body)); assert.equal(done.body.state, 'CONFIRMED'); assert.deepEqual((await simulate(finance, open, key)).body, done.body, 'a repeated command finds its own result'); assert.equal((await simulate(finance, open)).status, 409);
    }
    assert.equal(await L.db.sandboxFundingTransfer.count(), links.length); assert.equal((await waiting(finance)).length, 0);
  });
  it('delivers, repays the Rider and leaves nothing waiting', async () => {
    await L.collect(r, 3); await L.deliver(o, r); assert.equal((await L.db.order.findUniqueOrThrow({ where: { id: o.id } })).status, 'DELIVERED');
    for (const link of o.created.fundingConsents) { const row = await claim(o.customer, link, 'CUSTOMER_TO_RIDER'); await receive(r, row); const [open] = await waiting(finance); assert.equal((await simulate(finance, open)).status, 201); }
    const { riderReservedCash } = await import('../dist/finance/rider-cash.js'); assert.equal(await riderReservedCash(L.db, r.profileId, []), 0); assert.equal((await waiting(finance)).length, 0);
    for (const link of o.created.fundingConsents) { const { intent } = await L.ok(finance, `/finance/arrangements/${link.intentId}`); assert.deepEqual([intent.goodsSettled, intent.merchantDuePiasters, intent.customerCodGoodsDuePiasters, intent.reconciliationHold], [true, 0, 0, false]); }
  });
});
