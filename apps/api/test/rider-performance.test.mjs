import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { openRecoveryLab } from './recovery-fixture.mjs';

// Winter in Cairo is UTC+2, so the Cairo day 2026-01-10 runs from 2026-01-09T22:00:00Z to 2026-01-10T22:00:00Z.
const at = iso => new Date(iso);
const minutes = (iso, m) => new Date(at(iso).getTime() - m * 60000);

describe('Rider performance', () => {
  let L, a, b, other, farAdmin, superAdmin, customer;
  const own = (actor, q = 'from=2026-01-10&to=2026-01-10') => L.api(actor, `/rider/performance?${q}`);
  const staff = (actor, rider = a, q = 'from=2026-01-10&to=2026-01-10', region = L.region.id) => L.api(actor, `/admin/regions/${region}/riders/${rider.profileId}/performance?${q}`);

  const order = (sandbox = false, extra = {}) => L.db.order.create({ data: { customerId: customer.id, regionId: L.region.id, status: 'DELIVERED', isSandbox: sandbox, destinationText: 'Synthetic', destinationLat: 27, destinationLng: 31, idempotencyKey: randomUUID(), ...extra } });
  /** A delivered order with the audit rows the live cash-on-delivery flow writes. */
  const delivered = async (rider, deliveredAt, { sandbox = false, deliveryBy = null, pickups = [] } = {}) => {
    const o = await order(sandbox, { deliveryBy });
    const v = await L.db.vendorOrder.create({ data: { orderId: o.id, branchId: L.branches[0].id, itemTotalPiasters: 0 } });
    for (const p of pickups) await L.db.auditLog.create({ data: { actorId: rider.id, action: 'LIVE_GOODS_HANDED_OVER', entityKind: 'VendorOrder', entityId: v.id, detailJson: {}, createdAt: p } });
    await L.db.auditLog.create({ data: { actorId: rider.id, action: 'LIVE_ORDER_DELIVERED', entityKind: 'Order', entityId: o.id, detailJson: {}, createdAt: deliveredAt } });
    return o;
  };
  const offer = async (rider, state, createdAt, { sandbox = false, expiresAt = new Date(Date.now() + 3600000) } = {}) => {
    const o = await order(sandbox, { status: 'CONFIRMED' }), job = await L.db.dispatchJob.create({ data: { orderId: o.id, regionId: L.region.id, reason: 'Synthetic' } });
    return L.db.dispatchOffer.create({ data: { jobId: job.id, riderId: rider.profileId, state, createdAt, expiresAt, scoreSeconds: 60, routeVersion: 0 } });
  };

  before(async () => {
    L = await openRecoveryLab({ vendors: 1 });
    a = await L.rider(); b = await L.rider();
    customer = await L.user('CUSTOMER');
    const region = await L.db.region.create({ data: { slug: `far-${randomUUID()}`, name: 'Synthetic far region' } });
    farAdmin = await L.user('ADMIN', 'far admin'); await L.db.regionMembership.create({ data: { userId: farAdmin.id, regionId: region.id } });
    superAdmin = await L.user('SUPER_ADMIN');
    other = region;

    // Deliveries of A on the Cairo day 2026-01-10, and the ones that must stay out of it.
    await delivered(a, at('2026-01-10T12:00:00Z'), { deliveryBy: at('2026-01-10T12:30:00Z'), pickups: [minutes('2026-01-10T12:00:00Z', 40), minutes('2026-01-10T12:00:00Z', 30)] });
    await delivered(a, at('2026-01-10T21:59:59Z'), { deliveryBy: at('2026-01-10T21:00:00Z'), pickups: [minutes('2026-01-10T21:59:59Z', 10)] });
    await delivered(a, at('2026-01-09T22:00:00Z'));
    await delivered(a, at('2026-01-10T22:00:00Z'), { deliveryBy: at('2026-01-10T23:00:00Z') });
    await delivered(a, at('2026-01-09T21:59:59Z'));
    await delivered(a, at('2026-01-10T12:00:00Z'), { sandbox: true, deliveryBy: at('2026-01-10T13:00:00Z') });
    await delivered(b, at('2026-01-10T12:00:00Z'), { deliveryBy: at('2026-01-10T13:00:00Z') });
    // Offers of A.
    const day = at('2026-01-10T08:00:00Z'), past = new Date(Date.now() - 3600000);
    for (const state of ['ACCEPTED', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'REVOKED']) await offer(a, state, day);
    await offer(a, 'OFFERED', day, { expiresAt: past });
    await offer(a, 'OFFERED', day);
    await offer(a, 'ACCEPTED', day, { sandbox: true });
    await offer(a, 'ACCEPTED', at('2026-01-11T08:00:00Z'));
    await offer(b, 'REJECTED', day);
    // Reviews: only published, real ones count.
    const mine = (rating, extra = {}) => order().then(o => L.db.review.create({ data: { orderId: o.id, regionId: L.region.id, kind: 'RIDER', subjectId: a.profileId, authorId: customer.id, rating, ...extra } }));
    await mine(4); await mine(5); await mine(1, { status: 'HIDDEN' }); await mine(1, { isSandbox: true });
  });
  after(async () => { await L?.close(); });

  it('counts exactly what is recorded for a Cairo day, and nothing synthetic or foreign', async () => {
    const r = await own(a); assert.equal(r.status, 200, JSON.stringify(r.body));
    const x = r.body;
    assert.equal(x.informationalOnly, true);
    assert.deepEqual([x.period.from, x.period.to, x.period.days, x.period.timeZone], ['2026-01-10', '2026-01-10', 1, 'Africa/Cairo']);
    assert.equal(x.period.startsAt, '2026-01-09T22:00:00.000Z'); assert.equal(x.period.endsBefore, '2026-01-10T22:00:00.000Z');
    assert.equal(x.completedDeliveries, 3, 'the first instant of the day counts, the last instant of the day before and the first of the next do not');
    assert.deepEqual(x.offers, { received: 7, accepted: 2, rejected: 1, expired: 2, revoked: 1, open: 1, acceptanceRateBps: 4000, acceptanceRateReason: null });
    assert.deepEqual(x.onTime, { eligible: 2, onTime: 1, rateBps: 5000, reason: null });
    assert.deepEqual(x.deliveryDuration, { samples: 2, averageSeconds: 1200, reason: null });
    assert.deepEqual(x.rating, { average: 4.5, count: 2, scope: 'ALL_TIME' });
    assert.equal(x.failedDeliveryRate.value, null); assert.match(x.failedDeliveryRate.reason, /does not record/);
    assert.deepEqual(x.definitions.map(d => d.key), ['completedDeliveries', 'offers', 'acceptanceRateBps', 'failedDeliveryRate', 'onTime', 'averageDeliverySeconds', 'rating']);
    assert.equal(x.definitions.every(d => d.source && d.boundary && d.calculation), true);
  });

  it('moves a delivery to the Cairo day it fell in, and sums several days', async () => {
    const next = (await own(a, 'from=2026-01-11&to=2026-01-11')).body;
    assert.equal(next.completedDeliveries, 1); assert.equal(next.offers.received, 1); assert.equal(next.onTime.rateBps, 10000);
    assert.equal(next.deliveryDuration.averageSeconds, null);
    const span = (await own(a, 'from=2026-01-09&to=2026-01-11')).body;
    assert.equal(span.completedDeliveries, 5); assert.equal(span.period.days, 3);
  });

  it('answers null with a reason instead of an estimate when nothing recorded supports a figure', async () => {
    const empty = (await own(b, 'from=2026-02-01&to=2026-02-07')).body;
    assert.equal(empty.completedDeliveries, 0);
    assert.equal(empty.offers.received, 0); assert.equal(empty.offers.acceptanceRateBps, null); assert.match(empty.offers.acceptanceRateReason, /No offer/);
    assert.equal(empty.onTime.rateBps, null); assert.equal(empty.onTime.onTime, null); assert.match(empty.onTime.reason, /committed/);
    assert.equal(empty.deliveryDuration.averageSeconds, null); assert.match(empty.deliveryDuration.reason, /pickup time/);
    assert.deepEqual(empty.rating, { average: null, count: 0, scope: 'ALL_TIME' });
    // B has one delivery that day with a deliveryBy but no pickup row: on time is known, duration is not.
    const part = (await own(b)).body;
    assert.equal(part.onTime.rateBps, 10000); assert.equal(part.deliveryDuration.averageSeconds, null);
    assert.equal(part.offers.acceptanceRateBps, 0, 'one rejection and no acceptance is a real zero');
  });

  it('validates the period', async () => {
    for (const q of ['from=2026-01-10', 'to=2026-01-10', 'from=2026-02-30&to=2026-03-01', 'from=10-01-2026&to=2026-01-10', 'from=2026-01-10&to=2026-01-09', 'from=2026-01-01&to=2026-04-03', 'from=2026-01-01&to=2026-01-02&x=1']) assert.equal((await own(a, q)).status, 400, q);
    assert.equal((await own(a, 'from=2026-01-01&to=2026-04-02')).status, 200, '92 days is allowed');
    const usual = (await own(a, '')).body; assert.equal(usual.period.days, 30, 'defaults to the last 30 days');
  });

  it('lets a Rider see only their own figures', async () => {
    assert.equal((await L.api(null, '/rider/performance')).status, 401);
    for (const actor of [customer, L.merchants[0], L.admin, L.support, superAdmin]) assert.equal((await own(actor)).status, 403);
    const norecord = await L.user('RIDER'); assert.equal((await own(norecord)).status, 404, 'a Rider account with no profile');
    assert.equal((await own(b)).body.completedDeliveries, 1);
    assert.equal(JSON.stringify((await own(a)).body).includes(b.profileId), false);
    // Another Rider cannot reach the staff view, or a colleague's figures.
    assert.equal((await staff(b, a)).status, 403);
  });

  it('lets staff of the region, and a super admin, read a Rider, and nobody else', async () => {
    const viaStaff = await staff(L.admin); assert.equal(viaStaff.status, 200); assert.equal(viaStaff.body.completedDeliveries, 3); assert.equal(viaStaff.body.rating.count, 2);
    assert.equal((await staff(L.support)).status, 200);
    assert.equal((await staff(superAdmin)).status, 200);
    assert.equal((await staff(farAdmin)).status, 404, 'staff of another region');
    assert.equal((await staff(superAdmin, a, undefined, 'nosuchregion')).status, 404);
    assert.equal((await staff(L.admin, { profileId: 'nosuchrider' })).status, 404);
    const stranger = await L.db.rider.create({ data: { userId: (await L.user('RIDER')).id, regionId: other.id, vehicleType: 'MOTORCYCLE', status: 'ACTIVE' } });
    assert.equal((await staff(L.admin, { profileId: stranger.id })).status, 404, 'a Rider of another region');
    for (const actor of [customer, L.merchants[0], await L.user('FINANCE'), a]) assert.equal((await staff(actor)).status, 403);
    assert.equal((await staff(L.admin, a, 'from=2026-01-10')).status, 400);
    assert.equal((await L.api(null, `/admin/regions/${L.region.id}/riders/${a.profileId}/performance`)).status, 401);
  });

  it('is read only: no audit, offer or order row changes', async () => {
    const before = [await L.db.auditLog.count(), await L.db.dispatchOffer.count(), await L.db.order.count()];
    await own(a); await staff(L.admin);
    assert.deepEqual([await L.db.auditLog.count(), await L.db.dispatchOffer.count(), await L.db.order.count()], before);
  });
});
