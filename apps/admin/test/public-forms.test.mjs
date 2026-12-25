// The two forms that anyone may open on the web, /join and /delete-account, on a weak line: an answer that comes late or
// not at all, and a phone whose system is old. portal.spec.ts covers the time before the page itself is ready.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isLate, timeLimit, WebSession } from '../src/app/web-session.mjs';
import { open } from './screen.mjs';

const json = (value, status = 200) => new Response(JSON.stringify(value), { status }), regions = [{ id: 'r1', name: 'Synthetic region' }];
const late = () => { throw new DOMException('The operation timed out', 'TimeoutError'); }, lost = () => { throw new TypeError('Failed to fetch'); };
/** Opens a page whose form holds `fields`; `answer(path)` answers its requests, and `sent` keeps them. */
async function form(t, file, fields, answer) {
  const sent = [], before = globalThis.FormData;
  t.mock.method(globalThis, 'fetch', async (path, options = {}) => { sent.push({ path, ...options }); return answer(path); });
  globalThis.FormData = class { get(name) { return fields[name] ?? null; } };
  let page; t.after(() => { page?.close(); globalThis.FormData = before; });
  page = await open(file, { stubs: { 'l10n/preferences': { default: () => null } } });
  return { page, posts: () => sent.filter(one => one.method === 'POST'), sent };
}
const shop = { regionId: 'r1', name: 'Synthetic shop', phone: '01000000000', detail: 'Bakery', note: '' };
const account = { role: 'CUSTOMER', phone: '01000000000', password: 'a synthetic password', confirm: 'on' };

test('/join says that the list of regions did not arrive, and asks for it again', async t => {
  const answers = [lost, () => json({}, 503), () => json(regions)], { page, sent } = await form(t, 'app/join/page.tsx', shop, () => answers.shift()());
  assert.match(page.words(), /قايمة المناطق ماوصلتش/);
  await page.press('جرّب تاني'); assert.match(page.words(), /قايمة المناطق ماوصلتش/); // the service answered with an error
  await page.press('جرّب تاني'); assert.doesNotMatch(page.words(), /ماوصلتش/); assert.match(page.words(), /Synthetic region/);
  assert.deepEqual(sent.map(one => one.path), Array(3).fill('/api/join/regions'));
});

test('/join after a late answer: the person reads that sending again counts once, and the same form goes', async t => {
  const answers = [late, () => json({ received: true }, 201)], { page, posts } = await form(t, 'app/join/page.tsx', shop, path => path === '/api/join' ? answers.shift()() : json(regions));
  await page.press('ابعت'); assert.match(page.words(), /الرد اتأخر\. ابعت تاني، ولو طلبك كان وصل مش هيتسجّل مرتين/); assert.doesNotMatch(page.words(), /مفيش اتصال/);
  await page.press('ابعت'); assert.match(page.words(), /وصلنا طلبك/);
  assert.equal(posts().length, 2); assert.equal(posts()[0].body, posts()[1].body);
});

test('/delete-account without an answer: the account may be gone or not, and the page says how to find out', async t => {
  const answers = [late, lost, () => json({}, 502), () => json({}, 504)], { page, posts } = await form(t, 'app/delete-account/page.tsx', account, () => answers.shift()());
  for (let sent = 1; answers.length; sent++) {
    await page.press('امسح الحساب'); assert.equal(posts().length, sent);
    assert.match(page.words(), /الرد ماوصلش، وممكن يكون الحساب اتمسح\. .*لو فتح يبقى لسه ما اتمسحش/); assert.doesNotMatch(page.words(), /اتمسح حسابك|مفيش اتصال/);
    assert.equal(page.button('امسح الحساب').props.disabled, false);
  }
  // The service answers a deleted account and a wrong password in the same way.
  const press = async answer => { answers.push(answer); await page.press('امسح الحساب'); }, maybeGone = /الحساب اتمسح من المرة اللي فاتت، أو رقم الموبايل أو كلمة المرور غلط/;
  await press(() => json({}, 401)); assert.match(page.words(), maybeGone);
});

test('/delete-account speaks of a lost answer only for the account it was about, and not after the service has seen that account', async t => {
  const fields = { ...account }, answers = [], { page } = await form(t, 'app/delete-account/page.tsx', fields, () => answers.shift()());
  const words = async answer => { answers.push(answer); await page.press('امسح الحساب'); return page.words(); }, maybeGone = /اتمسح من المرة اللي فاتت/, wrong = () => json({}, 401);
  await words(lost); fields.role = 'RIDER'; assert.doesNotMatch(await words(wrong), maybeGone, 'the Rider account of the same number');
  fields.role = 'CUSTOMER'; fields.phone = '01000000001'; assert.doesNotMatch(await words(wrong), maybeGone, 'another number');
  fields.phone = account.phone; assert.match(await words(wrong), maybeGone);
  for (const status of [409, 403]) { await words(lost); assert.doesNotMatch(await words(() => json({}, status)), /اتمسح/); assert.doesNotMatch(await words(wrong), maybeGone, `after ${status}`); }
});

test('/delete-account with a wrong password says so, and nothing about a deleted account', async t => {
  const { page } = await form(t, 'app/delete-account/page.tsx', account, () => json({}, 401));
  await page.press('امسح الحساب'); assert.match(page.words(), /رقم الموبايل أو كلمة المرور غلط/); assert.doesNotMatch(page.words(), /اتمسح من المرة/);
});

test('/delete-account on a phone without a connection sends nothing and says so', async t => {
  const known = Object.getOwnPropertyDescriptor(globalThis, 'navigator'); Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true });
  t.after(() => known ? Object.defineProperty(globalThis, 'navigator', known) : delete globalThis.navigator);
  const { page, posts } = await form(t, 'app/delete-account/page.tsx', account, lost);
  await page.press('امسح الحساب'); assert.equal(posts().length, 0); assert.match(page.words(), /مفيش اتصال\. جرّب تاني/); assert.doesNotMatch(page.words(), /اتمسح/);
});

test('a phone without AbortSignal.timeout (iOS 15) signs in and sends both forms, and still stops waiting in time', async t => {
  const known = AbortSignal.timeout; AbortSignal.timeout = undefined; t.after(() => { AbortSignal.timeout = known; });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const signal = timeLimit(12_000); t.mock.timers.tick(11_999); assert.equal(signal.aborted, false); t.mock.timers.tick(1); assert.equal(signal.aborted, true); assert.ok(isLate(signal.reason));
  const session = new WebSession(async (path, { signal }) => { assert.ok(signal instanceof AbortSignal); return json({ path }); });
  assert.deepEqual(await session.request('auth/activate', { method: 'POST', body: {}, public: true }), { path: '/api/auth/activate' });
  for (const [file, fields, send, done] of [['app/join/page.tsx', shop, 'ابعت', /وصلنا طلبك/], ['app/delete-account/page.tsx', account, 'امسح الحساب', /اتمسح حسابك/]]) await t.test(file, async t => {
    const { page, sent } = await form(t, file, fields, path => path === '/api/join/regions' ? json(regions) : path === '/api/join' ? json({ received: true }, 201) : new Response(null, { status: 204 }));
    await page.press(send); assert.match(page.words(), done); assert.ok(sent.every(one => one.signal instanceof AbortSignal), 'every request of the page has its limit');
  });
});
