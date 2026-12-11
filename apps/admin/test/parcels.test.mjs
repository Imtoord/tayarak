import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { canUnlock, filterParcels, needsAttention, parcelSummary, parseParcel, parseParcels, staffCanCancel } from '../src/app/parcels.mjs';

const row = (change = {}) => ({ id: 'cparcel000000000000001', stage: 'PICKED_UP', status: 'OUT_FOR_DELIVERY', createdAt: '2026-12-10T10:00:00.000Z', sender: 'Synthetic sender', pickupText: 'A', dropoffText: 'B', size: 'SMALL', feePayer: 'SENDER', deliveryFeePiasters: 2500, commissionPiasters: 500, feeCollected: true, riderName: 'Rider', codeLocked: false, codeAttempts: 0, returnReason: null, ...change });

test('a parcel row is checked before it is shown', () => {
  assert.equal(parseParcel(row()).stage, 'PICKED_UP');
  for (const change of [{ stage: 'FLYING' }, { size: 'HUGE' }, { feePayer: 'SHOP' }, { deliveryFeePiasters: -1 }, { codeAttempts: 6 }, { pickupText: '' }]) assert.throws(() => parseParcel(row(change)), /غير صالحة/);
  assert.throws(() => parseParcels({}), /غير صالحة/);
});

test('needs staff: no Rider yet, coming back, or a locked code', () => {
  assert.equal(needsAttention(row()), false);
  assert.equal(needsAttention(row({ stage: 'AWAITING_RIDER' })), true);
  assert.equal(needsAttention(row({ stage: 'RETURNING' })), true);
  assert.equal(needsAttention(row({ codeLocked: true })), true);
});

test('filters split active, attention and finished parcels', () => {
  const rows = [row({ id: 'a', stage: 'AWAITING_RIDER' }), row({ id: 'b' }), row({ id: 'c', stage: 'DELIVERED' }), row({ id: 'd', stage: 'CANCELLED', feeCollected: false })].map(parseParcel);
  assert.deepEqual(filterParcels(rows, 'ACTIVE').map(p => p.id), ['a', 'b']);
  assert.deepEqual(filterParcels(rows, 'ATTENTION').map(p => p.id), ['a']);
  assert.deepEqual(filterParcels(rows, 'DONE').map(p => p.id), ['c', 'd']);
  assert.equal(filterParcels(rows, 'ALL').length, 4);
});

test('money counts only recorded cash, and commission only where it was accrued', () => {
  const rows = [
    row({ id: 'delivered', stage: 'DELIVERED' }),
    row({ id: 'picked', stage: 'PICKED_UP' }),
    row({ id: 'returned-paid', stage: 'RETURNED' }),
    row({ id: 'returned-unpaid', stage: 'RETURNED', feePayer: 'RECIPIENT', feeCollected: false }),
    row({ id: 'waiting', stage: 'AWAITING_RIDER', feeCollected: false }),
  ].map(parseParcel);
  assert.deepEqual(parcelSummary(rows), { active: 2, attention: 1, delivered: 1, returned: 2, collectedPiasters: 7500, commissionPiasters: 1000 });
});

test('staff cancel only before the Rider has the parcel, and unlock only a tried code', () => {
  assert.deepEqual(['AWAITING_RIDER', 'RIDER_ASSIGNED', 'PICKED_UP', 'RETURNING', 'DELIVERED'].map(stage => staffCanCancel(parseParcel(row({ stage })))), [true, true, false, false, false]);
  assert.equal(canUnlock(row()), false);
  assert.equal(canUnlock(row({ codeAttempts: 2 })), true);
  assert.equal(canUnlock(row({ codeLocked: true, codeAttempts: 5 })), true);
});

test('reads the real staff answer recorded by the API test', () => {
  const api = JSON.parse(readFileSync(new URL('../../../packages/tayarak_api/test/fixtures/parcel_api.json', import.meta.url), 'utf8'));
  const [p] = parseParcels(api.staffParcels);
  assert.equal(p.stage, 'DELIVERED');
  assert.equal(p.feeCollected, true);
  assert.equal(parcelSummary([p]).commissionPiasters, p.commissionPiasters);
});
