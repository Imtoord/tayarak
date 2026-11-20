import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateDeliveryQuote } from './pricing.mjs';

const motorcycle = Object.freeze({
  vehicleType: 'MOTORCYCLE', version: 1, basePiasters: 1500,
  perStartedKmPiasters: 500, extraPickupPiasters: 600,
  minPiasters: 1500, commissionBps: 2000,
});

test('4 shops, 6 km, motorcycle: fee and commission in piasters', () => {
  const result = calculateDeliveryQuote({ vehicleType: 'MOTORCYCLE', pickupStops: 4, roadDistanceMeters: 6000, tariff: motorcycle });
  assert.equal(result.deliveryFeePiasters, 6300);
  assert.equal(result.platformCommissionPiasters, 1260);
  assert.equal(result.riderEarningsPiasters, 5040);
  assert.equal(result.tariffVersion, 1);
});

test('supports 30 shops without an arbitrary max', () => {
  const result = calculateDeliveryQuote({ vehicleType: 'MOTORCYCLE', pickupStops: 30, roadDistanceMeters: 19000, tariff: motorcycle });
  assert.equal(result.pickupStops, 30);
  assert.equal(result.deliveryFeePiasters, 1500 + 19*500 + 29*600);
});

test('bills started kilometers explicitly', () => {
  const result = calculateDeliveryQuote({ vehicleType: 'MOTORCYCLE', pickupStops: 1, roadDistanceMeters: 1001, tariff: motorcycle });
  assert.equal(result.billedKm, 2);
});

test('protects calculations from negative, mismatched or fractional values', () => {
  for (const bad of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => calculateDeliveryQuote({vehicleType:'MOTORCYCLE', pickupStops:4, roadDistanceMeters:bad, tariff:motorcycle}));
  }
  assert.throws(() => calculateDeliveryQuote({vehicleType:'CAR', pickupStops:4, roadDistanceMeters:1000, tariff:motorcycle}));
});

test('tariff snapshotted input is not mutated', () => {
  calculateDeliveryQuote({ vehicleType: 'MOTORCYCLE', pickupStops: 1, roadDistanceMeters: 1000, tariff: motorcycle });
  assert.equal(motorcycle.commissionBps, 2000);
});
