// The staff's search. What they type may be a phone number or a name, so it stays in memory: no page address holds it.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { open, service } from './screen.mjs';

const src = new URL('../src/app/', import.meta.url), box = 'رقم الطلب (6 حروف)';
const asks = session => session.calls.map(({ path }) => new URL(path, 'http://portal').searchParams).map(q => [q.get('regionId'), q.get('q')]);
/** The part of the shared session that this page reads. */
function shared(asked) { const state = { asked, ask(text) { state.asked = text; } }; return { state, stubs: { 'session-provider': { useSharedSession: () => state } } }; }
const nothing = () => ({ orders: [], accounts: [], shops: [] });

test('the search page runs the text it was handed, keeps the next one, and repeats the last in another region', async () => {
  const session = service(nothing, 'ADMIN'), { state, stubs } = shared('01000000000'), page = await open('app/search/page.tsx', { session, stubs });
  assert.deepEqual(asks(session), [['r1', '01000000000']]); assert.equal(page.field(box).props.value, '01000000000');
  await page.type(box, ' Synthetic shop '); await page.press('ابحث');
  assert.deepEqual(asks(session).at(-1), ['r1', 'Synthetic shop']); assert.equal(state.asked, 'Synthetic shop');
  await page.change({ region: 'r2' });
  assert.deepEqual(asks(session).slice(2), [['r2', 'Synthetic shop']]);
  page.close();
});

test('without a search before it, the page asks for nothing by itself, and one letter is not a search', async () => {
  const session = service(nothing, 'ADMIN'), { state, stubs } = shared(''), page = await open('app/search/page.tsx', { session, stubs });
  await page.type(box, ' a '); await assert.rejects(page.press('ابحث'), /disabled/);
  assert.deepEqual(session.calls, []); assert.equal(state.asked, '');
  page.close();
});

/** The real provider, gate and search page together. Only the sign-in form and what asks the service by itself are left out. */
async function portal(t, path, screen = 'app/search/page.tsx', props = {}) {
  let who = '', page; const sent = [], at = { path }, json = value => new Response(JSON.stringify(value)), router = { push(to) { at.path = to; }, replace(to) { at.path = to; } };
  t.mock.method(globalThis, 'fetch', async url => { sent.push(url); return json(url === '/api/auth/login' ? { accessToken: 'A'.repeat(43), expiresAt: new Date(Date.now() + 600_000).toISOString() } : url === '/api/auth/me' ? { id: who, displayName: who, role: 'ADMIN' } : url.startsWith('/api/admin/search') ? nothing() : []); });
  let enter; const none = { default: () => null };
  page = await open(screen, { around: 'app/session-provider.tsx', props, stubs: { 'session-gate': null, 'next/navigation': { usePathname: () => at.path, useRouter: () => router }, 'l10n/preferences': none, 'inbox-bell': none, 'second-step': none,
    'browser-push.mjs': { browserToken: async () => null, onAlertTouched: () => () => {} }, 'sign-in': { default: ({ session, onActor }) => { enter = async () => onActor(await session.login('01000000001', 'a synthetic password', ['ADMIN'])); return 'the sign-in form'; } } } });
  t.after(() => page.close());
  return { page, at, searches: () => sent.filter(url => url.startsWith('/api/admin/search')), async signIn(name) { who = name; await enter(); await page.settle(); assert.doesNotMatch(page.words(), /the sign-in form/); },
    async signOut() { await page.press('تسجيل الخروج'); assert.match(page.words(), /the sign-in form/); } };
}
const topBar = 'بحث برقم طلب، محل، مندوب أو موبايل';

test('what one person of the staff typed or searched is gone for the next one who signs in on the same tab', async t => {
  const { page, at, searches, signIn, signOut } = await portal(t, '/overview');
  await signIn('first'); await page.type(topBar, '01000000000'); await signOut();
  await signIn('second'); assert.equal(page.field(topBar).props.value, '');
  // On the search page: the last search runs again for the same person, never for another one.
  await page.type(topBar, '01000000000'); let form = page.field(topBar); while (form.type !== 'form') form = form.parent;
  form.props.onSubmit({ preventDefault() {} }); await page.settle(); assert.equal(at.path, '/search'); assert.equal(searches().length, 0);
  await page.type(box, '01000000000'); await page.press('ابحث'); assert.equal(searches().length, 1);
  await signOut(); await signIn('third'); assert.equal(page.field(box).props.value, ''); assert.equal(searches().length, 1);
});

test('typing in the top bar hands the open screen nothing new, so it does not read its data again', async t => {
  const given = new Set(), { page, signIn } = await portal(t, '/overview', 'app/session-gate.tsx', { title: 'Synthetic', roles: ['ADMIN'], children: (session, expired) => { given.add(expired); return 'the screen'; } });
  await signIn('first'); for (const text of ['0', '01', '010']) await page.type(topBar, text);
  assert.match(page.words(), /the screen/); assert.equal(given.size, 1);
});

test('the portal puts one kind of page address together, and it holds the id of an order', () => {
  const made = new Set();
  for (const file of readdirSync(src, { recursive: true })) if (/\.(tsx?|mjs)$/.test(file)) for (const [address] of readFileSync(new URL(file.replaceAll('\\', '/'), src), 'utf8').matchAll(/`\/(?!api\/)[a-z][^`\s]*\$\{[^`]*`|'\/(?!api\/)[a-z][^'\s]*' *\+/g)) made.add(address);
  assert.deepEqual([...made], ['`/orders?id=${encodeURIComponent(row.id)}`']);
});
