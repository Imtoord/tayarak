// The red number beside «رسايل العملاء»: how many customers wrote and were not read yet, on every screen of the shop.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { peopleWaiting } from '../src/app/pharmacy-chat.mjs';
import { open } from './screen.mjs';

const chats = '/merchant/pharmacy-chats', row = (id, unread) => ({ id, branchId: 'b1', pharmacyName: 'Synthetic', branchLabel: 'Synthetic', customerName: id, unread, closed: false, last: null });
const branches = [{ id: 'b1', label: 'Synthetic', pharmacyName: 'Synthetic', category: 'PHARMACY', open: true }];

test('customers are counted, not their messages', () => {
  assert.equal(peopleWaiting({ items: [row('a', 3), row('b', 0), row('c', 1)] }), 2);
  assert.equal(peopleWaiting({ items: [] }), 0); assert.equal(peopleWaiting(null), 0); assert.equal(peopleWaiting({}), 0);
});

/** The real provider and gate, signed in as a shop. `answer` is what the service says about its conversations. */
async function shop(t, id, path, answer, role = 'MERCHANT') {
  const heard = {}, asked = [], none = { default: () => null }, json = (value, status = 200) => new Response(JSON.stringify(value), { status }), before = globalThis.document;
  globalThis.document = { visibilityState: 'visible', addEventListener: (name, run) => { heard[name] = run; }, removeEventListener: name => { delete heard[name]; } };
  t.mock.timers.enable({ apis: ['setInterval'] });
  t.mock.method(globalThis, 'fetch', async url => {
    if (url === '/api/auth/login') return json({ accessToken: 'A'.repeat(43), expiresAt: new Date(Date.now() + 600_000).toISOString() });
    if (url === '/api/auth/me') return json({ id, displayName: id, role });
    if (url !== '/api/pharmacy-chats') return json([]);
    asked.push(url); const page = answer(); return page.items ? json(page) : json({ message: 'Synthetic failure' }, 503);
  });
  let enter;
  const page = await open('app/session-gate.tsx', { around: 'app/session-provider.tsx', props: { title: 'Synthetic', roles: [role], children: () => 'the screen' }, stubs: { 'session-gate': null, 'next/navigation': { usePathname: () => path, useRouter: () => ({ push() {}, replace() {} }) }, 'l10n/preferences': none, 'inbox-bell': none, 'second-step': none,
    'browser-push.mjs': { browserToken: async () => null, onAlertTouched: () => () => {} }, 'sign-in': { default: ({ session, onActor }) => { enter = async () => onActor(await session.login('01000000001', 'a synthetic password', [role])); return 'the sign-in form'; } } } });
  t.after(() => { page.close(); globalThis.document = before; });
  await enter(); await page.settle();
  const number = node => node && node.children.find(child => child.props?.className === 'nav-count')?.children.join('');
  return { page, asked, heard, link: () => page.all().filter(n => n.props.href === chats).map(number), more: () => number(page.all().find(n => n.props.className?.includes('menu-toggle'))), later: async () => { t.mock.timers.tick(30_000); await page.settle(); } };
}

test('the number shows on another screen, follows what arrives, and goes when all is read', async t => {
  let items = [row('a', 3)];
  const { link, more, later, asked, heard, page } = await shop(t, 'shop-1', '/merchant', () => ({ items, branches }));
  assert.deepEqual([...new Set(link())], ['1']); assert.equal(more(), '1', 'on a phone the screen is inside «المزيد»');
  items = [row('b', 1), row('a', 4)]; await later(); assert.deepEqual([...new Set(link())], ['2']);
  // A failed look keeps the number that is there.
  items = null; await later(); assert.deepEqual([...new Set(link())], ['2']);
  // Not while the tab is behind another; at once when it is back.
  const before = asked.length; document.visibilityState = 'hidden'; await later(); assert.equal(asked.length, before);
  items = [row('a', 0)]; document.visibilityState = 'visible'; heard.visibilitychange(); await page.settle();
  assert.equal(asked.length, before + 1); assert.deepEqual([...new Set(link())], [undefined]); assert.equal(more(), undefined);
});

test('on the chats screen the gate asks once: the screen’s own list says the number from there', async t => {
  const { asked, later, link } = await shop(t, 'shop-2', chats, () => ({ items: [row('a', 1)], branches }));
  assert.equal(asked.length, 1); assert.deepEqual([...new Set(link())], ['1']);
  await later(); assert.equal(asked.length, 1);
});

test('a shop without chats has no link and no number', async t => {
  const shopOnly = await shop(t, 'shop-3', '/merchant', () => ({ items: [], branches: [] }));
  assert.deepEqual(shopOnly.link(), []); assert.equal(shopOnly.more(), undefined);
});
test('the team’s screens never ask for a shop’s conversations', async t => {
  const { asked, link } = await shop(t, 'staff-1', '/overview', () => ({ items: [row('a', 1)], branches }), 'ADMIN');
  assert.deepEqual(asked, []); assert.deepEqual(link(), []);
});
