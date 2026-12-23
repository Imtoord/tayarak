import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { browserToken, connectBrowser, needsHomeScreen, onAlertTouched, pushSupported } from '../src/app/browser-push.mjs';
import { WebSession } from '../src/app/web-session.mjs';

// A browser as far as push is concerned: one registration, one subscription.
const key = Buffer.alloc(65, 4).toString('base64url');
function browser({ permission = 'granted', current = null } = {}) {
  const made = [], scope = { Notification: { permission }, PushManager: class {}, navigator: { userAgent: 'Chrome', serviceWorker: {} } };
  const subscription = applicationServerKey => ({ options: { applicationServerKey: Buffer.from(applicationServerKey, 'base64url') }, toJSON: () => ({ endpoint: `https://push.example/${made.length}`, keys: {} }), unsubscribe: async () => { current = null; } });
  if (current) current = subscription(current);
  const registration = { pushManager: { getSubscription: async () => current, subscribe: async options => { assert.equal(options.userVisibleOnly, true); made.push(options); return current = subscription(options.applicationServerKey); } } };
  Object.assign(scope.navigator.serviceWorker, { register: async () => registration, ready: Promise.resolve(registration), getRegistration: async () => registration });
  return { scope, made };
}
const session = publicKey => { const sent = []; return { sent, revision: 1, request: async (path, options) => { if (path === 'devices/web-key') return { publicKey }; sent.push([path, options.body]); return {}; } }; };

test('connects once allowed, keeps one subscription, and makes a new one after the server key changed', async () => {
  const b = browser(), s = session(key);
  assert.deepEqual(await Promise.all([connectBrowser(s, b.scope), connectBrowser(s, b.scope)]), [true, true], 'together is still one');
  assert.equal(await connectBrowser(s, b.scope), true);
  assert.equal(b.made.length, 1); assert.equal(s.sent.length, 1, 'moving between pages does not register again');
  s.revision = 2; assert.equal(await connectBrowser(s, b.scope), true); assert.equal(s.sent.length, 2, 'another sign-in does'); assert.equal(s.sent[0][1].platform, 'WEB');
  assert.equal(await browserToken(b.scope), s.sent[0][1].token);
  const other = browser({ current: Buffer.alloc(65, 9).toString('base64url') });
  assert.equal(await connectBrowser(session(key), other.scope), true); assert.equal(other.made.length, 1);
});
test('does nothing without permission, without support, or with the server switch off', async () => {
  const refused = browser({ permission: 'default' }), off = browser();
  assert.equal(await connectBrowser(session(key), refused.scope), false); assert.equal(await connectBrowser(session(null), off.scope), false);
  assert.equal(refused.made.length + off.made.length, 0);
  const iphone = { navigator: { userAgent: 'iPhone' } };
  assert.equal(pushSupported(iphone), false); assert.equal(needsHomeScreen(iphone), true); assert.equal(await browserToken(iphone), null); assert.equal(needsHomeScreen(off.scope), false);
});
test('a touched alert moves the open tab to its screen, for the shop as for the team', () => {
  const serviceWorker = new EventTarget(), opened = [], tell = data => serviceWorker.dispatchEvent(new MessageEvent('message', { data }));
  const stop = onAlertTouched(url => opened.push(url), { navigator: { serviceWorker } });
  tell({ type: 'tayarak-open', url: '/merchant' }); tell({ type: 'tayarak-open', url: '/merchant/pharmacy-chats' });
  for (const data of [null, 'x', { url: '/merchant' }, { type: 'tayarak-open' }, { type: 'tayarak-open', url: 'https://another.example.com' }, { type: 'tayarak-open', url: '//another.example.com' }]) tell(data);
  assert.deepEqual(opened, ['/merchant', '/merchant/pharmacy-chats']);
  stop(); tell({ type: 'tayarak-open', url: '/merchant' }); assert.equal(opened.length, 2);
  assert.doesNotThrow(onAlertTouched(() => {}, { navigator: {} }));
  // The worker's message and the screens speak the same word, and every signed-in screen has the listener: the bell is only the team's.
  const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  assert.match(read('public/sw.js'), /postMessage\(\{ type: 'tayarak-open', url \}\)/);
  assert.match(read('src/app/session-gate.tsx'), /useEffect\(\(\) => onAlertTouched\(url => router\.push\(url\)\)/);
});
test('signing out removes this browser’s alerts with the old session, even if reading them fails', async () => {
  const token = 'a'.repeat(43), calls = [];
  const api = new WebSession(async (url, options) => { calls.push([url, options.method ?? 'GET', options.headers.Authorization]); return Response.json(url.endsWith('/login') ? { accessToken: token, expiresAt: new Date(Date.now() + 60000).toISOString() } : { id: 'x', displayName: 'x', role: 'MERCHANT' }); });
  await api.login('+201000000000', 'secret', ['MERCHANT']); calls.length = 0;
  await api.logout(async () => '{"endpoint":"x"}');
  assert.deepEqual(calls, [['/api/devices', 'DELETE', `Bearer ${token}`], ['/api/auth/logout', 'POST', `Bearer ${token}`]]);
  await api.login('+201000000000', 'secret', ['MERCHANT']); calls.length = 0;
  await api.logout(async () => { throw new Error('no worker'); });
  assert.deepEqual(calls.map(c => c[0]), ['/api/auth/logout']);
});
