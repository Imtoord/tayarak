import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { canUnlock, filterParcels, needsAttention, parcelPhotoStages, parcelSummary, parseParcel, parseParcels, staffCanCancel } from '../src/app/parcels.mjs';
import { open, service } from './screen.mjs';

const row = (change = {}) => ({ id: 'cparcel000000000000001', stage: 'PICKED_UP', status: 'OUT_FOR_DELIVERY', createdAt: '2026-12-10T10:00:00.000Z', sender: 'Synthetic sender', pickupText: 'A', dropoffText: 'B', size: 'SMALL', feePayer: 'SENDER', deliveryFeePiasters: 2500, commissionPiasters: 500, feeCollected: true, riderName: 'Rider', codeLocked: false, codeAttempts: 0, returnReason: null, refusedReason: null, collectedPiasters: 2500, commissionAccruedPiasters: 0, returnFeePiasters: 2500, ...change });

test('a parcel row is checked before it is shown', () => {
  assert.equal(parseParcel(row()).stage, 'PICKED_UP');
  for (const change of [{ stage: 'FLYING' }, { size: 'HUGE' }, { feePayer: 'SHOP' }, { deliveryFeePiasters: -1 }, { codeAttempts: 6 }, { pickupText: '' }, { refusedReason: 'BORED' }, { collectedPiasters: -1 }, { photos: [{ id: 'x', stage: 'SELFIE', uploadedAt: '2026-12-10T10:00:00.000Z' }] }, { photos: 'many' }]) assert.throws(() => parseParcel(row(change)), /غير صالحة/);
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

test('money is what the ledger holds: recorded cash, with the trip back on a return, and accrued commission', () => {
  const rows = [
    row({ id: 'delivered', stage: 'DELIVERED', commissionAccruedPiasters: 500 }),
    row({ id: 'picked', stage: 'PICKED_UP' }),
    // A return: the sender paid both trips, and commission accrued on both.
    row({ id: 'returned-paid', stage: 'RETURNED', collectedPiasters: 5000, commissionAccruedPiasters: 1000 }),
    row({ id: 'returned-recipient', stage: 'RETURNED', feePayer: 'RECIPIENT', collectedPiasters: 5000, commissionAccruedPiasters: 1000 }),
    row({ id: 'waiting', stage: 'AWAITING_RIDER', feeCollected: false, collectedPiasters: 0 }),
    row({ id: 'refused', stage: 'CANCELLED', feeCollected: false, collectedPiasters: 0, refusedReason: 'PROHIBITED' }),
  ].map(parseParcel);
  assert.deepEqual(parcelSummary(rows), { active: 2, attention: 1, delivered: 1, returned: 2, collectedPiasters: 15000, commissionPiasters: 2500 });
  assert.equal(rows.at(-1).refusedReason, 'PROHIBITED');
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
  assert.equal(p.collectedPiasters, p.deliveryFeePiasters);
  assert.equal(p.returnFeePiasters, p.deliveryFeePiasters);
  assert.deepEqual(p.photos.map(f => f.stage), ['PICKUP'], 'the Rider photographed it at pickup');
});

test('parcel photos are listed with when they were taken; a row without them has none', () => {
  assert.deepEqual(parseParcel(row()).photos, []);
  const p = parseParcel(row({ photos: [{ id: 'a', stage: 'HANDOVER', uploadedAt: '2026-12-10T12:00:00.000Z' }, { id: 'b', stage: 'CLAIM', uploadedAt: '2026-12-10T13:00:00.000Z' }] }));
  assert.deepEqual(p.photos.map(f => [f.id, parcelPhotoStages[f.stage]]), [['a', 'وقت التسليم'], ['b', 'صورة الراسل للمشكلة']]);
  assert.deepEqual(p.photos.map(f => f.deletedAt), [null, null]);
  const gone = parseParcel(row({ photos: [{ id: 'a', stage: 'PICKUP', uploadedAt: '2026-09-01T12:00:00.000Z', deletedAt: '2026-12-01T03:00:00.000Z' }] }));
  assert.equal(gone.photos[0].deletedAt, '2026-12-01T03:00:00.000Z', 'a photo cleared by the retention job is listed as deleted, not loaded');
});

test('a cancelled parcel leaves the running ones: the list is read again after the action', async () => {
  let stage = 'AWAITING_RIDER';
  const session = service((path, { method }) => { if (method === 'POST') { stage = 'CANCELLED'; return {}; } return [row({ id: 'parcel-one', stage, feeCollected: false, collectedPiasters: 0 })]; }, 'ADMIN');
  const screen = await open('app/parcels/page.tsx', { session });
  await screen.press('افتح'); await screen.press('إلغاء الطرد');
  assert.deepEqual(session.sent('').length, 0, 'the reason is asked on the page first');
  await screen.press('أيوه، الغي الطرد'); assert.deepEqual(session.sent('').length, 0, 'and it is required');
  await screen.type('سبب إلغاء الطرد', ' the sender asked '); await screen.press('أيوه، الغي الطرد');
  assert.equal(session.sent('cancel')[0].body.reason, 'the sender asked');
  assert.deepEqual(session.calls.map(c => [c.method, c.path]), [['GET', 'parcels/staff?regionId=r1'], ['POST', 'parcels/parcel-one/cancel'], ['GET', 'parcels/staff?regionId=r1']]);
  assert.match(screen.words(), /مفيش طرود هنا/); assert.equal(screen.button('إلغاء الطرد'), undefined);
  screen.close();
});
