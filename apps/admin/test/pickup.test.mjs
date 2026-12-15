import assert from 'node:assert/strict';
import { it } from 'node:test';
import { isPickup, noShowOpen, pickupClock, pickupLine, pickupReadyMinutes } from '../src/app/pickup.mjs';

it('offers the shop exactly the ready times the service accepts', () => {
  assert.deepEqual(pickupReadyMinutes, [10, 15, 20, 30, 45]);
});

it('tells a pickup order apart and says what the shop promised, on the Cairo clock', () => {
  assert.equal(isPickup({ fulfilment: 'PICKUP' }), true);
  assert.equal(isPickup({ fulfilment: 'DELIVERY' }), false); assert.equal(isPickup({}), false); assert.equal(isPickup(null), false);
  // 14:15 UTC is 16:15 in Cairo (UTC+2 in December).
  assert.equal(pickupClock('2026-12-15T14:15:00.000Z'), '4:15');
  assert.equal(pickupClock(null), ''); assert.equal(pickupClock('not a time'), '');
  assert.equal(pickupLine({ fulfilment: 'PICKUP', status: 'PREPARING', expectedReadyAt: '2026-12-15T14:15:00.000Z' }), 'وعدت العميل يبقى جاهز الساعة 4:15');
  assert.match(pickupLine({ fulfilment: 'PICKUP', status: 'PENDING' }), /بعد كام دقيقة/);
  assert.match(pickupLine({ fulfilment: 'PICKUP', status: 'READY' }), /مستني العميل/);
  assert.equal(pickupLine({ fulfilment: 'DELIVERY', status: 'READY' }), '');
  assert.equal(pickupLine({ fulfilment: 'PICKUP', status: 'DELIVERED' }), '');
});

it('opens «العميل ما جاش» only from the time the service gives', () => {
  const at = '2026-12-15T16:00:00.000Z', ms = Date.parse(at);
  assert.equal(noShowOpen(at, ms - 1), false);
  assert.equal(noShowOpen(at, ms), true);
  assert.equal(noShowOpen(null, ms), false); assert.equal(noShowOpen('bad', ms), false);
});
