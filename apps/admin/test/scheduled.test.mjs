import assert from 'node:assert/strict';
import { it } from 'node:test';
import { clockWaiting, parseUpcoming, scheduledBadge, slotText, upcomingLine } from '../src/app/scheduled.mjs';

// Directive F10.7. Synthetic rows only.
const row = (change = {}) => ({ id: 'order-xyz123', orderCode: 'XYZ123', status: 'PENDING_CONFIRMATION', isSandbox: false, scheduledFor: '2026-12-10T12:00:00.000Z', dispatchAt: '2026-12-10T11:30:00.000Z', scheduleIssue: null, dispatchStarted: false, dispatchState: null,
  vendorOrders: [{ id: 'v1', status: 'PENDING', branch: { label: 'فرع المعادي', vendor: { name: 'بقالة تجريبية' } } }], ...change });

it('shows slot times on the Cairo clock, winter and summer', () => {
  assert.equal(slotText('2026-12-10T12:00:00.000Z'), 'الخميس 10/12 الساعة 14:00');
  assert.equal(slotText('2026-07-02T12:00:00.000Z'), 'الخميس 2/7 الساعة 15:00');
  assert.equal(scheduledBadge('2026-12-10T12:00:00.000Z'), 'مجدول لـ الخميس 10/12 الساعة 14:00');
  assert.equal(slotText('nope'), '');
});
it('knows when the shop\'s answer clock has not started', () => {
  const now = Date.parse('2026-12-10T11:00:00.000Z');
  assert.equal(clockWaiting({ dispatchAt: '2026-12-10T11:30:00.000Z' }, now), true);
  assert.equal(clockWaiting({ dispatchAt: '2026-12-10T10:30:00.000Z' }, now), false);
  assert.equal(clockWaiting({ dispatchAt: null }, now), false);
});
it('reads the upcoming list and says where each order stands', () => {
  const [one] = parseUpcoming([row()]);
  assert.deepEqual(one.shops, [{ id: 'v1', status: 'PENDING', name: 'بقالة تجريبية • فرع المعادي' }]);
  const before = Date.parse('2026-12-10T11:00:00.000Z'), afterStart = Date.parse('2026-12-10T11:31:00.000Z');
  assert.equal(upcomingLine(one, before), 'التوزيع يبدأ الخميس 10/12 الساعة 13:30');
  assert.equal(upcomingLine(one, afterStart), 'التوزيع هيبدأ مع التحديث الجاي');
  assert.equal(upcomingLine(parseUpcoming([row({ dispatchStarted: true, dispatchState: 'ASSIGNED' })])[0]), 'التوزيع بدأ • مع مندوب');
  assert.match(upcomingLine(parseUpcoming([row({ scheduleIssue: 'STOCK_UNAVAILABLE', dispatchStarted: true, dispatchState: 'FROZEN' })])[0]), /منتج خلص/);
  for (const broken of [null, {}, [{ id: 1 }], [row({ vendorOrders: null })]]) assert.throws(() => parseUpcoming(broken));
});
