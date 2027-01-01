import assert from 'node:assert/strict';
import { it } from 'node:test';
import { calculateDeliveryQuote } from '../../api/src/domain/pricing.mjs';
import { eventFare, eventLabel, parseRideDetail, parseRides, parseRideTariffs, rideEvents, rideFareExample, rideLine, rideStages, rideTariffFrom } from '../src/app/rides.mjs';
import { ApiError } from '../src/app/web-session.mjs';

// Personal rides in the portal: reading the service's answers strictly and shaping the ride fare form.
const place = (text, lat, lng) => ({ text, lat, lng });
const ride = {
  id: 'ride1', code: 'RIDE01', stage: 'SEARCHING', version: 2, vehicleType: 'MOTORCYCLE', currency: 'EGP', farePiasters: 3500, commissionPiasters: 525, paymentMethod: 'CASH',
  pickup: place('نقطة تجريبية', 27.002, 31.002), destination: place('وجهة تجريبية', 27.02, 31.02), routeMeters: 4200, routeSeconds: 600, createdAt: '2026-12-11T10:00:00.000Z',
  acceptedAt: null, arrivedAt: null, startedAt: null, completedAt: null, cancelledAt: null, cancelledBy: null, cancelReason: null,
  regionId: 'r1', customerName: 'عميل تجريبي', riderId: null, riderName: null, searchRound: 3, searchNo: 1, needsStaff: true,
};
const page = { regionId: 'r1', open: true, dispatchEnabled: true, counts: { searching: 1, needsStaff: 1, inHand: 0 }, items: [ride], nextBefore: null };

it('reads the ride list strictly', () => {
  const read = parseRides(page);
  assert.equal(read.items[0].id, 'ride1');
  assert.equal(read.nextBefore, null);
  for (const broken of [{ ...page, open: 'yes' }, { ...page, counts: { ...page.counts, inHand: -1 } }, { ...page, items: [{ ...ride, stage: 'FLYING' }] },
    { ...page, items: [{ ...ride, farePiasters: 1.5 }] }, { ...page, items: [{ ...ride, commissionPiasters: 4000 }] }, { ...page, items: [{ ...ride, pickup: { text: 'x' } }] },
    { ...page, items: [{ ...ride, cancelledBy: 'NOBODY' }] }, { ...page, items: [{ ...ride, needsStaff: 'no' }] }, { ...page, nextBefore: '../x' }])
    assert.throws(() => parseRides(broken), ApiError, JSON.stringify(broken).slice(0, 80));
});

it('reads one ride with its offers and history', () => {
  const detail = parseRideDetail({ ...ride, offers: [{ id: 'o1', riderId: 'rd1', riderName: 'مندوب', state: 'REJECTED', searchNo: 1, byStaff: false, pickupMeters: 300, pickupSeconds: 60, expiresAt: '2026-12-11T10:05:00.000Z', createdAt: '2026-12-11T10:00:01.000Z' }],
    events: [{ id: 'e1', action: 'REQUESTED', actorId: 'c1', detail: {}, createdAt: '2026-12-11T10:00:00.000Z' }] });
  assert.equal(detail.offers.length, 1);
  assert.throws(() => parseRideDetail({ ...ride, offers: [{ id: 'o1', riderId: 'rd1', state: 'MAYBE', pickupMeters: 0, pickupSeconds: 0, createdAt: ride.createdAt }], events: [] }), ApiError);
  assert.throws(() => parseRideDetail({ ...ride, offers: [] }), ApiError, 'events are required');
  assert.throws(() => parseRideDetail({ ...ride, offers: [{ ...detail.offers[0], proposedPiasters: 'a lot' }], events: [] }), ApiError);
  assert.throws(() => parseRideDetail({ ...ride, suggestedFarePiasters: -1, offers: [], events: [] }), ApiError);
});

it('says in one line what staff need to know at each stage', () => {
  assert.match(rideLine(ride), /بإيدك/);
  assert.match(rideLine({ ...ride, needsStaff: false }), /أقرب مندوبين/);
  assert.match(rideLine({ ...ride, stage: 'ASSIGNED', riderName: 'مندوب تجريبي' }), /مندوب تجريبي/);
  assert.match(rideLine({ ...ride, stage: 'COMPLETED' }), /35\.00/);
  assert.match(rideLine({ ...ride, stage: 'COMPLETED' }), /5\.25/);
  assert.match(rideLine({ ...ride, stage: 'CANCELLED', cancelledBy: 'SYSTEM', cancelReason: 'No Rider was found in time' }), /النظام/);
  for (const stage of ['SEARCHING', 'ASSIGNED', 'ARRIVED', 'STARTED', 'COMPLETED', 'CANCELLED']) assert.ok(rideStages[stage].label);
  // Every history action the service writes has words; an unknown one is shown as it is, never hidden.
  for (const action of ['REQUESTED', 'OFFERS_CREATED', 'OFFERS_EXPIRED', 'OFFER_REJECTED', 'STAFF_NEEDED', 'STAFF_OFFER_CREATED', 'RIDER_ACCEPTED', 'PRICE_PROPOSED', 'FARE_RAISED', 'CUSTOMER_CHOSE_RIDER', 'RIDER_ARRIVED', 'TRIP_STARTED', 'TRIP_COMPLETED', 'RIDER_RELEASED', 'CANCELLED'])
    assert.ok(Object.hasOwn(rideEvents, action), action);
  assert.equal(eventLabel('SOMETHING_NEW'), 'SOMETHING_NEW');
  assert.equal(eventFare({ action: 'PRICE_PROPOSED', detail: { farePiasters: 3000 } }), 3000);
  assert.equal(eventFare({ action: 'RIDER_ACCEPTED', detail: { farePiasters: 3000 } }), null, 'said once, where it changed');
  assert.equal(eventFare({ action: 'REQUESTED', detail: {} }), null, 'a ride from before the bargain');
});

it('builds the exact ride tariff body in piasters and refuses a zero fare', () => {
  assert.deepEqual(rideTariffFrom({ base: '15', perKm: '4', min: '25', commission: '15' }, 'Launch'), { basePiasters: 1500, perStartedKmPiasters: 400, minPiasters: 2500, commissionBps: 1500, reason: 'Launch' });
  assert.deepEqual(rideTariffFrom({ base: '١٥٫٥', perKm: '0', min: '0', commission: '0' }, 'x').basePiasters, 1550, 'Arabic digits');
  for (const bad of [{ base: '0', perKm: '0', min: '0', commission: '10' }, { base: '1', perKm: '1', min: '1', commission: '100.01' }, { base: '-1', perKm: '1', min: '1', commission: '1' }, { base: '1.234', perKm: '1', min: '1', commission: '1' }])
    assert.throws(() => rideTariffFrom(bad, 'x'), ApiError, JSON.stringify(bad));
});

it('shows the same fare the service charges: a one-pickup delivery fee on the ride tariff', () => {
  const tariff = { basePiasters: 1500, perStartedKmPiasters: 400, minPiasters: 2500, commissionBps: 1500 };
  // The service's own fixtures (apps/api/test/rides-quote.test.mjs).
  assert.deepEqual(rideFareExample(tariff, 4200), { fare: 3500, commission: 525, rider: 2975 });
  assert.deepEqual(rideFareExample(tariff, 1), { fare: 2500, commission: 375, rider: 2125 });
  assert.deepEqual(rideFareExample({ ...tariff, commissionBps: 3333 }, 5001), { fare: 3900, commission: 1299, rider: 2601 });
  for (const meters of [1, 999, 1000, 1001, 2826, 12000, 49999]) {
    const server = calculateDeliveryQuote({ vehicleType: 'CAR', pickupStops: 1, roadDistanceMeters: meters, tariff: { ...tariff, extraPickupPiasters: 0, vehicleType: 'CAR', version: 1 } });
    assert.deepEqual(rideFareExample(tariff, meters), { fare: server.deliveryFeePiasters, commission: server.platformCommissionPiasters, rider: server.riderEarningsPiasters }, `${meters} m`);
  }
});

it('reads the ride tariffs strictly', () => {
  const row = { id: 't1', regionId: 'r1', vehicleType: 'MOTORCYCLE', version: 1, basePiasters: 1500, perStartedKmPiasters: 400, minPiasters: 2500, commissionBps: 1500, effectiveFrom: '2026-12-11T10:00:00.000Z', createdAt: '2026-12-11T10:00:00.000Z' };
  assert.equal(parseRideTariffs({ regionId: 'r1', open: false, tariffs: [row], current: [row], examples: [] }).tariffs.length, 1);
  for (const broken of [{ open: 1, tariffs: [] }, { open: true, tariffs: [{ ...row, vehicleType: 'BOAT' }] }, { open: true, tariffs: [{ ...row, commissionBps: -1 }] }])
    assert.throws(() => parseRideTariffs(broken), ApiError);
});
