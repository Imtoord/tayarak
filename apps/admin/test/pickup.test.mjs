import assert from 'node:assert/strict';
import { it } from 'node:test';
import { isPickup, noShowOpen, pickupClock, pickupLine, pickupReadyMinutes } from '../src/app/pickup.mjs';
import { ApiError } from '../src/app/web-session.mjs';
import { open, service } from './screen.mjs';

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

// A shop's two cards of a real order. One failed read used to hide their buttons until the page was loaded again, which signs the shop out.
for (const [file, button, change] of [
  ['app/merchant/pickup-desk.tsx', 'العميل استلم ودفع', { fulfilment: 'PICKUP' }],
  ['app/merchant/live-cash.tsx', 'البضاعة رجعت الفرع', { orderStatus: 'CANCELLATION_REQUESTED' }],
]) it(`${file}: the card comes back with the next read after the service was closed for a moment`, async () => {
  const view = { vendorOrderId: 'v1', status: 'READY', version: 2, goodsPiasters: 5000, orderStatus: 'PICKING_UP', payment: null, refund: null, ...change };
  for (const status of [503, 404]) {
    let closed = true; const session = service(() => { if (closed) throw new ApiError(status, 'closed'); return view; }, 'MERCHANT');
    const screen = await open(file, { session, props: { vendorOrderId: 'v1', revision: 1, changed: async () => {} } });
    assert.match(screen.words(), /الطلبات الحقيقية مش مفتوحة/); assert.equal(screen.button(button), undefined);
    closed = false; await screen.change({ props: { revision: 2 } });
    assert.doesNotMatch(screen.words(), /الطلبات الحقيقية مش مفتوحة/); assert.ok(screen.button(button), `${status}: ${button}`);
    screen.close();
  }
});
