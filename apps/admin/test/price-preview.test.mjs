import assert from 'node:assert/strict';
import { test } from 'node:test';
import { calculateDeliveryQuote } from '../../api/src/domain/pricing.mjs';
import { comparisonKey, priceBreakdown, tripMeters, tripShops } from '../src/app/price-preview.mjs';

const tariff = { basePiasters: 1000, perStartedKmPiasters: 300, extraPickupPiasters: 100, minPiasters: 1500, commissionBps: 2000 };
test('the preview gives exactly the service’s fee, commission and Rider share for every trip', () => {
  const tariffs = [tariff, { ...tariff, minPiasters: 5000 }, { basePiasters: 0, perStartedKmPiasters: 0, extraPickupPiasters: 0, minPiasters: 0, commissionBps: 0 }, { basePiasters: 777, perStartedKmPiasters: 333, extraPickupPiasters: 55, minPiasters: 1, commissionBps: 1234 }, { ...tariff, commissionBps: 10000 }];
  for (const row of tariffs) for (const meters of [0, 1, 999, 1000, 1001, 2500, 3000, 12_345, 200_000]) for (const shops of [1, 2, 4, 30]) {
    const server = calculateDeliveryQuote({ vehicleType: 'MOTORCYCLE', pickupStops: shops, roadDistanceMeters: meters, tariff: { ...row, vehicleType: 'MOTORCYCLE', version: 1 } });
    const mine = priceBreakdown(row, meters, shops);
    assert.deepEqual([mine.fee, mine.commission, mine.rider, mine.billedKm], [server.deliveryFeePiasters, server.platformCommissionPiasters, server.riderEarningsPiasters, server.billedKm], JSON.stringify({ row, meters, shops }));
    assert.equal(mine.fee, Math.max(row.minPiasters, mine.base + mine.distance + mine.extra));
  }
});
test('one shop 3 km on the picture’s motorcycle: 10 + 3 × 3 = 19, 15.20 to the Rider and 3.80 commission', () => {
  assert.deepEqual(priceBreakdown(tariff, 3000, 1), { billedKm: 3, base: 1000, distance: 900, extraShops: 0, extra: 0, raw: 1900, minimumApplied: false, fee: 1900, commission: 380, rider: 1520 });
  const short = priceBreakdown(tariff, 500, 1);
  assert.equal(short.minimumApplied, true); assert.equal(short.fee, 1500);
});
test('the trip typed in the form is read carefully', () => {
  assert.equal(tripMeters('3'), 3000); assert.equal(tripMeters('2.5'), 2500); assert.equal(tripMeters('٣٫٥'), 3500); assert.equal(tripMeters(' 0 '), 0);
  for (const bad of ['', 'x', '-1', '1e3', '201', '1.2345']) assert.equal(tripMeters(bad), null, bad);
  assert.equal(tripMeters('۲۵'), 25_000);
  assert.equal(tripShops('1'), 1); assert.equal(tripShops('30'), 30); assert.equal(tripShops('٣'), 3); assert.equal(tripShops(' ١٢ '), 12); assert.equal(tripShops('۳'), 3);
  for (const bad of ['0', '31', '1.5', '']) assert.equal(tripShops(bad), null, bad);
  assert.equal(priceBreakdown(null, 1000, 1), null); assert.equal(priceBreakdown(tariff, 1000, 0), null); assert.equal(priceBreakdown({ ...tariff, commissionBps: 10001 }, 1, 1), null);
});
test('a comparison with the last 30 days belongs to the numbers it was made with', () => {
  const made = comparisonKey('admin/regions/r1/vehicles/CAR', { ...tariff, reason: '' });
  assert.equal(comparisonKey('admin/regions/r1/vehicles/CAR', { ...tariff, reason: 'سعر الصيف' }), made, 'the reason changes no price');
  for (const key of Object.keys(tariff)) assert.notEqual(comparisonKey('admin/regions/r1/vehicles/CAR', { ...tariff, [key]: tariff[key] + 1 }), made, key);
  assert.notEqual(comparisonKey('admin/regions/r1/vehicles/BICYCLE', tariff), made, 'another vehicle');
});
