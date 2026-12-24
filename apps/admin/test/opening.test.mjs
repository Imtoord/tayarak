import assert from 'node:assert/strict';
import { it } from 'node:test';
import { parseVendors } from '../src/app/management.mjs';
import { ApiError } from '../src/app/web-session.mjs';
import { later, open, service } from './screen.mjs';

/** A branch as the service sends it: `isActive` is the shop's own switch, `openNow` and `nextOpensAt` follow its weekly hours and holidays. */
const branch = (id, change = {}) => ({ id, regionId: 'r1', label: id, readyInSeconds: 600, isActive: true, openNow: true, nextOpensAt: null, ...change });
const shut = { openNow: false, nextOpensAt: '2026-12-26T08:00:00.000Z' }, older = { openNow: undefined, nextOpensAt: undefined };
const vendors = rows => [{ id: 'v1', category: 'GROCERY', name: 'Synthetic shop', branches: rows }];
/** The bar reads again on a clock, so a screen is closed after a test that failed too. */
const show = async (t, file, options) => { const screen = await open(file, options); t.after(screen.close); return screen; };
/** The bar on top of the orders, or with `props` the list; `held.rows` is what the service answers from now on. */
const opened = async (t, rows, { props = { onBranch() {} }, ...options } = {}) => {
  const held = { rows }, session = service((_path, { method, body }) => { if (method === 'GET') return held.answer?.() ?? vendors(held.rows); held.rows = held.rows.map(row => ({ ...row, isActive: body.open })); return {}; }, 'MERCHANT');
  const screen = await show(t, 'app/merchant/opening.tsx', { session, props, ...options });
  return { held, session, screen, knob: () => screen.all().find(node => node.props.role === 'switch') };
};
const takesOrders = /المحل مفتوح وبيستقبل طلبات/, opensAt = /مقفول دلوقتي حسب المواعيد والإجازات\. هيفتح لوحده السبت 26\/12 الساعة 10:00\./;

it('outside its hours the bar says the shop is shut for now and opens by itself, and the switch stays on', async t => {
  const { session, screen, knob } = await opened(t, [branch('main', shut)]);
  assert.match(screen.words(), opensAt); assert.doesNotMatch(screen.words(), takesOrders);
  assert.equal(knob().props['aria-checked'], true); assert.ok(knob().props['data-shut'], 'and it does not look like an open shop');
  knob().props.onClick(); await screen.settle();
  assert.deepEqual(session.sent('branches/main/opening', 'PATCH').map(call => call.body), [{ open: false }]); assert.match(screen.words(), /المحل مقفول ومش بيستقبل طلبات/); assert.equal(knob().props['aria-checked'], false);
});
it('without a next opening it gives no time, and otherwise the switch alone decides, as in answers without the hours', async t => {
  for (const [change, words] of [[{ openNow: false }, /مقفول دلوقتي حسب المواعيد والإجازات\. هيفتح لوحده في ميعاده\./], [{}, takesOrders], [older, takesOrders], [{ isActive: false, openNow: false }, /المحل مقفول ومش بيستقبل طلبات/]]) {
    const { screen } = await opened(t, [branch('main', change)]); assert.match(screen.words(), words); assert.equal(takesOrders.test(screen.words()), words === takesOrders);
  }
});
it('a branch that is shut for now is not counted as open', async t => {
  const { screen } = await opened(t, [branch('one'), branch('two', shut), branch('three', { isActive: false, openNow: false }), branch('four', older)]);
  assert.match(screen.words(), /2 مفتوح من 4/);
});
it('the list says it too, and the answer to «افتح الفرع» is true for a shop with weekly hours and for one without', async t => {
  const { screen, held } = await opened(t, [branch('main', shut), branch('second')], { props: { expanded: true } });
  const row = label => { const words = node => node.children.map(child => typeof child === 'object' ? words(child) : child).join(' '); return screen.all().filter(node => node.type === 'li').map(words).find(text => text.includes(label)); };
  assert.match(row('main'), opensAt); assert.doesNotMatch(row('main'), /فاتح/); assert.match(row('main'), /اقفل الفرع/, 'its switch is still on'); assert.match(row('second'), /فاتح/); assert.doesNotMatch(row('second'), /مقفول/);
  held.rows = [branch('main', { ...shut, isActive: false })]; await screen.press('اقفل فرع main'); await screen.press('افتح فرع main');
  assert.match(screen.words(), /الفرع فتح\. لو ليه مواعيد، الطلبات هتيجي فيها\./); assert.doesNotMatch(screen.words(), /وبيستقبل طلبات/);
});
it('in English it is one whole sentence with the same time', async t => {
  const { screen } = await opened(t, [branch('main', shut)], { locale: 'en' });
  assert.match(screen.words(), /Closed now by its hours or a holiday\. It opens by itself Saturday 26\/12 at 10:00\./);
});
it('takes only a yes or no and a time that can be read', () => {
  for (const change of [shut, older, { openNow: true, nextOpensAt: null }]) assert.equal(parseVendors(vendors([branch('main', change)])).length, 1);
  for (const change of [{ openNow: 'no' }, { openNow: null }, { nextOpensAt: 'soon' }]) assert.throws(() => parseVendors(vendors([branch('main', change)])), ApiError, JSON.stringify(change));
});
it('while the orders stay open the bar follows the hours within a minute, and what was asked for first never covers what was asked for after it', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const { held, session, screen, knob } = await opened(t, [branch('main')]), reads = () => session.sent('vendors', 'GET').length, minute = async () => { t.mock.timers.tick(60_000); await screen.settle(); };
  held.rows = [branch('main', shut)]; await minute(); assert.equal(reads(), 2); assert.match(screen.words(), opensAt);
  held.rows = [branch('main')]; await minute(); assert.match(screen.words(), takesOrders);
  document.visibilityState = 'hidden'; try { await minute(); assert.equal(reads(), 3, 'nobody looks at the page'); } finally { document.visibilityState = 'visible'; }
  const slow = later(); held.answer = () => slow.promise; await minute(); assert.equal(knob().props.disabled, false, 'the switch can be used meanwhile');
  held.answer = null; knob().props.onClick(); await screen.settle(); assert.equal(knob().props['aria-checked'], false);
  slow.done(vendors([branch('main')])); await screen.settle(); assert.equal(knob().props['aria-checked'], false);
});
it('a first read that failed is tried again, and its words leave with it', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let down = true; const session = service(() => { if (down) throw new ApiError(0, 'no signal'); return vendors([branch('main')]); }, 'MERCHANT'), screen = await show(t, 'app/merchant/opening.tsx', { session, props: { onBranch() {} } });
  assert.match(screen.words(), /no signal/);
  down = false; t.mock.timers.tick(60_000); await screen.settle(); assert.match(screen.words(), takesOrders); assert.doesNotMatch(screen.words(), /no signal/);
});
it('a holiday recorded or removed below, and a week saved there, show in the list above at once', async t => {
  let state = { openNow: true, nextOpensAt: null }, closures = [];
  const session = service((path, { method, body }) => {
    if (method === 'GET') return path.endsWith('/hours') ? { branchId: 'main', version: 0, timeZone: 'Africa/Cairo', intervals: [], closures, closedBecause: null, nextClosesAt: null, ...state } : vendors([branch('main', state)]);
    closures = method === 'POST' ? [{ id: 'c1', ...body }] : []; state = method === 'DELETE' ? { openNow: true, nextOpensAt: null } : shut; return {};
  }, 'MERCHANT');
  const screen = await show(t, 'app/merchant/hours/page.tsx', { session }); assert.doesNotMatch(screen.words(), opensAt);
  await screen.press('ضيف إجازة أو قفل مؤقت'); await screen.type('السبب', 'عيد'); await screen.press('سجّل القفل'); assert.match(screen.words(), opensAt, 'recorded');
  await screen.press('شيل قفل عيد'); assert.doesNotMatch(screen.words(), opensAt, 'removed');
  await screen.press('حفظ المواعيد'); assert.match(screen.words(), opensAt, 'saved');
});
