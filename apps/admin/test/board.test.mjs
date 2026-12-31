import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ageText, answerText, boardColumns, columnCount, columnOf, isLate, ratingText, readyText } from '../src/app/board.mjs';
import { ApiError } from '../src/app/web-session.mjs';
import { open, service } from './screen.mjs';

const now = Date.parse('2026-12-19T12:00:00.000Z'), before = minutes => new Date(now - minutes * 60_000).toISOString(), after = minutes => new Date(now + minutes * 60_000).toISOString();
test('each waiting status has one column; finished orders have none', () => {
  assert.deepEqual(boardColumns.map(c => c.key), ['NEW', 'WORK', 'READY']);
  assert.equal(columnOf('PENDING'), 'NEW'); assert.equal(columnOf('ACCEPTED'), 'WORK'); assert.equal(columnOf('PREPARING'), 'WORK');
  assert.equal(columnOf('READY'), 'READY'); assert.equal(columnOf('PICKED_UP'), 'READY');
  for (const status of ['DELIVERED', 'CANCELLED', 'RETURNED', 'x']) assert.equal(columnOf(status), null);
  assert.equal(columnCount([{ status: 'PENDING' }, { status: 'PENDING' }, { status: 'READY' }, { status: 'DELIVERED' }], 'NEW'), 2);
});
test('the age of an order reads as a shop says it', () => {
  assert.equal(ageText(before(0.5), now), 'دلوقتي');
  assert.equal(ageText(before(1), now), 'من دقيقة');
  assert.equal(ageText(before(2), now), 'من دقيقتين');
  assert.equal(ageText(before(3), now), 'من 3 دقايق');
  assert.equal(ageText(before(25), now), 'من 25 دقيقة');
  assert.equal(ageText(before(61), now), 'من ساعة');
  assert.equal(ageText(before(185), now), 'من 3 ساعات');
  assert.equal(ageText(before(60 * 30), now), 'من يوم واحد'); assert.equal(ageText(before(60 * 50), now), 'من يومين');
  assert.equal(ageText(before(60 * 24 * 5), now), 'من 5 أيام'); assert.equal(ageText(before(60 * 24 * 12), now), 'من 12 يوم');
  assert.equal(ageText(after(5), now), 'دلوقتي', 'a clock a little ahead is not a negative age');
  assert.equal(ageText(null, now), ''); assert.equal(ageText('soon', now), '');
});
test('the time left to the promised ready time, or how late it is', () => {
  assert.equal(readyText(after(8), now), 'باقي 8 دقايق');
  assert.equal(readyText(after(12), now), 'باقي 12 دقيقة');
  assert.equal(readyText(after(1), now), 'باقي دقيقة');
  assert.equal(readyText(before(2), now), 'اتأخر دقيقتين');
  assert.equal(readyText(before(15), now), 'اتأخر 15 دقيقة');
  assert.equal(readyText(new Date(now).toISOString(), now), 'المفروض يبقى جاهز دلوقتي');
  assert.equal(readyText(undefined, now), '');
  assert.equal(isLate(before(2), now), true); assert.equal(isLate(after(2), now), false); assert.equal(isLate(null, now), false);
});
test('the reply clock counts down to the deadline the service gave, and says when it passed', () => {
  assert.deepEqual(answerText(new Date(now + 160_000).toISOString(), now), { text: 'رد خلال 2:40 دقيقة', late: false });
  assert.deepEqual(answerText(new Date(now + 9_000).toISOString(), now), { text: 'رد خلال 0:09 دقيقة', late: true });
  assert.equal(answerText(new Date(now - 1000).toISOString(), now).late, true);
  assert.equal(answerText(null, now), null); assert.equal(answerText('x', now), null);
});
test('a rating reads as average and count, and not at all before the first one', () => {
  assert.equal(ratingText({ average: 4.66, count: 230 }), '4.7 (230)');
  assert.equal(ratingText({ average: null, count: 0 }), '');
  assert.equal(ratingText(null), ''); assert.equal(ratingText({ average: 5, count: 0 }), '');
});

// ---- the board itself, on /merchant ----------------------------------------------------------------------------------

const waiting = (id, change = {}) => ({ id, orderCode: id.toUpperCase(), branchId: 'b1', branchLabel: 'Synthetic branch', createdAt: new Date().toISOString(), status: 'PENDING', version: 1, isSandbox: false, cancellationRequested: false, itemTotalPiasters: 5000, items: [], ...change });
const nothing = { default: () => null };
/** The shop's board over a small service that knows `orders`; `write` answers the shop's steps. */
async function shopBoard(t, orders, write) {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const session = service((path, options) => { if (path === 'custody-capabilities') throw new ApiError(404, 'closed'); return options.method === 'PATCH' ? write(path) : path === 'chats' ? { items: [] } : { items: orders().filter(order => order.status === new URLSearchParams(path.split('?')[1]).get('status')), pageInfo: { nextCursor: null } }; }, 'MERCHANT');
  const screen = await open('app/merchant/page.tsx', { session, stubs: { opening: nothing, notifications: nothing, 'live-cash': nothing, 'pickup-desk': nothing, chat: nothing, substitutions: nothing } });
  return { session, screen };
}
test('a refused step reads the board again: the reason shows, and the other orders stay and can be answered', async t => {
  for (const status of [409, 503]) {
    t.mock.timers.reset();
    let orders = [waiting('aaaaaa'), waiting('bbbbbb'), waiting('cccccc', { status: 'PICKED_UP' })], refuse = true;
    const { session, screen } = await shopBoard(t, () => orders, () => { if (!refuse) return {}; orders = orders.slice(1); throw new ApiError(status, 'the customer cancelled'); });
    await screen.press('اقبل الطلب');
    assert.match(screen.words(), /the customer cancelled/); assert.doesNotMatch(screen.words(), /AAAAAA/, 'the order that ended is gone'); assert.match(screen.words(), /BBBBBB/); assert.match(screen.words(), /CCCCCC/);
    refuse = false; await screen.press('اقبل الطلب');
    assert.deepEqual(session.sent('', 'PATCH').map(call => call.path), ['vendor-orders/aaaaaa/status', 'vendor-orders/bbbbbb/status']); assert.doesNotMatch(screen.words(), /the customer cancelled/, 'the reason leaves with the next step');
    screen.close();
  }
});
test('a board that could not be read says so, and never that nothing is waiting', async t => {
  const { screen } = await shopBoard(t, () => [waiting('aaaaaa'), waiting('cccccc', { status: 'PICKED_UP' })], () => { throw new ApiError(0, 'no connection'); });
  await screen.press('اقبل الطلب');
  assert.match(screen.words(), /no connection/); assert.doesNotMatch(screen.words(), /مفيش طلبات/);
  screen.close();
});
test('a prescription’s order: the medicines come from the invoice, and it is ready only after both checks', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const order = waiting('aaaaaa', { status: 'PREPARING', items: [{ id: 'i1', productNameSnapshot: 'طلب صيدلية RX-482913', qty: 1, unitPricePiasters: 9000, totalPiasters: 9000, pharmacyInvoice: { id: 'inv1', number: 'RX-482913' } }] });
  const invoice = { id: 'inv1', number: 'RX-482913', conversationId: 'c1', state: 'PREPARING', wasOrdered: true, version: 1, totalPiasters: 9000, note: null, createdAt: order.createdAt, lines: [{ name: 'دوا تجريبي', qty: 2, unitPricePiasters: 4500, totalPiasters: 9000, substitute: false, unavailable: false }] };
  const session = service((path, options) => { if (path === 'custody-capabilities') throw new ApiError(404, 'closed'); return options.method === 'PATCH' ? {} : path === 'chats' ? { items: [] } : path === 'pharmacy-invoices/inv1' ? invoice : { items: path.includes('=PREPARING') ? [order] : [], pageInfo: { nextCursor: null } }; }, 'MERCHANT');
  const screen = await open('app/merchant/page.tsx', { session, stubs: { opening: nothing, notifications: nothing, 'live-cash': nothing, 'pickup-desk': nothing, chat: nothing, substitutions: nothing } });
  assert.match(screen.words(), /روشتة/); assert.match(screen.words(), /دوا تجريبي/); assert.doesNotMatch(screen.words(), /محتاج بديل/, 'an ordered invoice is not changed');
  const tick = async label => { screen.field(label).props.onChange({ target: { checked: true } }); await screen.settle(); };
  assert.equal(screen.button('الطلب جاهز').props.disabled, true); await tick('راجعت الأدوية'); assert.equal(screen.button('الطلب جاهز').props.disabled, true); await tick('الكيس مقفول');
  await screen.press('الطلب جاهز'); assert.equal(session.sent('', 'PATCH')[0].body.status, 'READY');
  screen.close();
});
