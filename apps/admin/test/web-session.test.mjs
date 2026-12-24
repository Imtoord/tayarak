import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ApiError, egp, explain, parseEgpPiasters, readAllPages, serviceOff, WebSession } from '../src/app/web-session.mjs';
const token = 'A'.repeat(43);
const json = (data, status = 200) => Response.json(data, { status });
const login = () => json({ accessToken: token, expiresAt: new Date(Date.now() + 3600000).toISOString() });
test('web session uses only same-origin memory bearer and server role checks', async () => {
  const requests = [];
  const session = new WebSession(async (path, options) => { requests.push([path, options]); return path.endsWith('login') ? login() : json({ id: 'admin-1', displayName: 'Synthetic admin', role: 'ADMIN' }); });
  await session.login('+10000000000', 'synthetic test password', ['ADMIN']);
  assert.deepEqual(JSON.parse(requests[0][1].body), { phone: '+10000000000', password: 'synthetic test password' });
  assert.equal(requests[0][1].headers.Authorization, undefined); assert.equal(requests[1][1].headers.Authorization, `Bearer ${token}`);
  for (const [, options] of requests) { assert.equal(options.credentials, 'omit'); assert.equal(options.cache, 'no-store'); assert.equal(options.redirect, 'error'); }
  assert.ok(!JSON.stringify(session).includes(token));
  await assert.rejects(session.request('https://another.example.com'), ApiError);
});
test('wrong portal role logs out, and expired server sessions clear identity', async () => {
  let logouts = 0;
  const session = new WebSession(async path => path.endsWith('login') ? login() : path.endsWith('logout') ? (logouts++, new Response(null, { status: 204 })) : json({ id: 'rider', displayName: 'Synthetic rider', role: 'RIDER' }));
  await assert.rejects(session.login('+10000000000', 'synthetic test password', ['MERCHANT']), error => error.status === 403);
  assert.equal(logouts, 1); assert.equal(session.actor, null);
  const admin = new WebSession(async path => path.endsWith('login') ? login() : path.endsWith('me') ? json({ id: 'admin', displayName: 'Synthetic admin', role: 'ADMIN' }) : json({}, 401));
  await admin.login('+10000000000', 'synthetic test password', ['ADMIN']); await assert.rejects(admin.request('regions'), error => error.status === 401); assert.equal(admin.actor, null);
});
test('an in-flight private read cannot revive data after logout', async () => {
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const session = new WebSession(async path => path.endsWith('login') ? login() : path.endsWith('me') ? json({ id: 'admin', displayName: 'Synthetic admin', role: 'ADMIN' }) : path.endsWith('logout') ? new Response(null, { status: 204 }) : pending);
  await session.login('+10000000000', 'synthetic test password', ['ADMIN']);
  const request = session.request('regions'); const check = assert.rejects(request, error => error.status === 401); await session.logout(); release(json([{ id: 'private-region' }])); await check;
  assert.equal(session.actor, null);
});
test('money remains integer piasters and does not accept floating-point or invalid totals', () => {
  assert.equal(egp(101), '1.01 ج.م'); assert.equal(egp(2147483647), '21474836.47 ج.م');
  for (const value of [1.1, NaN, -1, '100', 2147483648]) assert.throws(() => egp(value), ApiError);
});

test('logout also invalidates a response whose headers arrived before its body', async () => {
  let release;
  let bodyStarted;
  const started = new Promise(resolve => { bodyStarted = resolve; });
  const body = new Promise(resolve => { release = resolve; });
  const session = new WebSession(async path => path.endsWith('login') ? login() : path.endsWith('me') ? json({ id: 'admin', displayName: 'Synthetic admin', role: 'ADMIN' }) : path.endsWith('logout') ? new Response(null, { status: 204 }) : { ok: true, status: 200, json: () => { bodyStarted(); return body; } });
  await session.login('+10000000000', 'synthetic test password', ['ADMIN']);
  const request = session.request('regions');
  const rejected = assert.rejects(request, error => error.status === 401);
  await started; await session.logout(); release([{ id: 'private-region' }]);
  await rejected; assert.equal(session.actor, null);
});

test('instruction EGP input preserves Arabic/Persian piasters exactly and rejects rounding or unsafe values',()=>{
 for(const [input,expected] of [['١٢٫٥٠',1250],['۱۲.۵۰',1250],['0.01',1],['21474836.47',2147483647]])assert.equal(parseEgpPiasters(input),expected);
 for(const input of ['0','-1','1.005','1e3','1,000','NaN','','21474836.48','9'.repeat(33),null,10])assert.throws(()=>parseEgpPiasters(input),e=>e.status===400);
});
test('a refused sign-in names the real problem and leaves the portal signed out', async () => {
  const session = new WebSession(async () => json({}, 401));
  await assert.rejects(session.login('+10000000000', 'wrong synthetic password', ['ADMIN']), error => error.status === 401 && error.message === 'رقم الموبايل أو كلمة المرور غلط.');
  assert.equal(session.authenticated, false);
});
test('a refusal the shop can act on says what to do; any other 409 keeps the usual text and never shows the service\'s own', async () => {
  let body;
  const session = new WebSession(async path => path.endsWith('login') ? login() : path.endsWith('me') ? json({ id: 'm', displayName: 'Synthetic shop', role: 'MERCHANT' }) : body());
  await session.login('+10000000000', 'synthetic test password', ['MERCHANT']);
  const refused = async (message, text) => { body = () => json({ message, statusCode: 409 }, 409); await assert.rejects(session.request('vendor-orders/v/status'), error => error.status === 409 && error.message === text); };
  await refused('Order is frozen or not ready for merchant preparation', 'الطلب ده بيتلغى أو اتلغى، فمفيش تجهيز عليه.');
  await refused('Give the Rider the money back and confirm it first', 'رجّع للمندوب فلوسه وأكّد إنها رجعت الأول، وبعدها سجّل إن البضاعة رجعت.');
  for (const other of ['Invalid or stale transition', 'toString', ['x'], undefined]) await refused(other, 'البيانات اتغيّرت. حدّثها وراجعها قبل المحاولة.');
  body = () => new Response('<html>', { status: 409 });
  await assert.rejects(session.request('vendor-orders/v/status'), error => error.status === 409 && error.message === 'البيانات اتغيّرت. حدّثها وراجعها قبل المحاولة.');
});
test('a busy server is not a service that is switched off, and a limit says how long it lasts', async () => {
  let answer;
  const session = new WebSession(async () => json({ message: answer[1] }, answer[0]));
  const said = async (status, message) => { answer = [status, message]; try { await session.request('auth/login', { public: true }); } catch (error) { assert.equal(error.status, status); return error.message; } };
  // The words of the service itself, so that the two sides stay together.
  const source = name => readFileSync(new URL(`../../api/src/${name}`, import.meta.url), 'utf8'), busy = [...source('database/conflicts.ts').split('export const busy')[1].matchAll(/'([^']+)'/g)].map(match => match[1]);
  assert.equal(busy.length, 3);
  for (const message of busy) assert.match(await said(429, message), /السيرفر مشغول دلوقتي ومفيش حاجة اتسجلت/, message);
  const limits = [['identity/identity.ts', 'Too many login attempts for this number today; try again tomorrow or reset the password', /جرّب بكرة/], ['identity/email.ts', 'Too many codes from this address; try again later', /من نفس الشبكة/]];
  for (const [file, message, words] of limits) { assert.ok(source(file).includes(`'${message}'`), message); assert.match(await said(429, message), words); }
  assert.equal(await said(429, 'Too many login attempts'), 'محاولات كتير. استنى شوية وجرب تاني.');
  assert.equal(await said(503, 'This service is not enabled'), serviceOff);
});
test('any typed text can be searched, and a path outside the service still cannot', async () => {
  const asked = [], session = new WebSession(async path => { asked.push(path); return json({}); });
  for (const text of ["Papa John's (1)", 'كشري (التحرير)', 'عرض!*~', 'Dr.. Omar', '../users']) {
    await session.request(`admin/search?regionId=r1&q=${encodeURIComponent(text)}`, { public: true });
    assert.equal(new URL(asked.at(-1), 'https://portal.test').pathname, '/api/admin/search'); assert.equal(new URL(asked.at(-1), 'https://portal.test').searchParams.get('q'), text);
  }
  assert.match(asked[0], /q=Papa%20John%27s%20%281%29$/);
  const before = asked.length;
  for (const path of ['../users', 'vendors/../users', 'vendors/..?q=1', '/vendors', 'https://another.example.com', 'vendors#x', 'vendors?q=a b']) await assert.rejects(session.request(path, { public: true }), error => error.status === 0, path);
  assert.equal(asked.length, before);
});
test('a large file gets as long to arrive as a picture', async t => {
  const waits = []; t.mock.method(AbortSignal, 'timeout', ms => { waits.push(ms); return new AbortController().signal; });
  const session = new WebSession(async () => json({}));
  await session.request('auth/activate', { method: 'POST', body: { code: 'x' }, public: true });
  await session.request('branches/b1/catalog/import', { method: 'POST', body: { rows: [{ name: 'ل'.repeat(120_000) }] }, public: true });
  await session.request('products/p1/image', { method: 'POST', picture: new Blob(['x']), public: true });
  assert.deepEqual(waits, [12000, 40000, 40000]);
});
test('a list given in pages is read to its end', async () => {
  const rows = Array.from({ length: 53 }, (_, i) => ({ id: `v${String(i).padStart(3, '0')}` })), asked = [], parts = [];
  const session = { request: async path => { asked.push(path); const cursor = new URL(path, 'https://portal.test').searchParams.get('cursor') ?? ''; return rows.filter(row => row.id > cursor).slice(0, 50); } };
  assert.deepEqual(await readAllPages(session, 'vendors?regionId=r1', part => parts.push(part.length)), rows);
  assert.deepEqual(asked, ['vendors?regionId=r1', 'vendors?regionId=r1&cursor=v049']); assert.deepEqual(parts, [50, 3]);
  asked.length = 0; await readAllPages(session, 'branches/b1/products'); assert.equal(asked[1], 'branches/b1/products?cursor=v049');
  await assert.rejects(readAllPages({ request: async () => ({ items: [] }) }, 'vendors'), error => error.status === 502);
});
test('a refused new password says which rule it broke; every other refusal keeps the words of its screen', async () => {
  let message;
  const session = new WebSession(async () => json({ statusCode: 400, message, error: 'Bad Request' }, 400));
  const refused = async (path, texts) => { try { await explain(session.request(path, { method: 'POST', body: {}, public: true }), texts); } catch (error) { return error; } };
  const code = { 400: 'كلام الشاشة عن كود غلط.' };
  // Every rule of the service that is checked before the code, so its answer tells a stranger nothing (accounts.test.mjs of the API).
  const policy = readFileSync(new URL('../../api/src/identity/password-policy.ts', import.meta.url), 'utf8'), rules = [...policy.matchAll(/BadRequestException\('([^']+)'\)/g)].map(match => match[1]);
  assert.equal(rules.length, 5);
  for (message of rules) for (const path of ['auth/activate', 'auth/recovery', 'auth/password']) { const error = await refused(path, code); assert.equal(error.status, 400); assert.match(error.message, /كلمة المرور/, message); }
  message = 'Password must not contain your phone number'; assert.match((await refused('auth/activate', code)).message, /رقم موبايلك/);
  // A right code with a password too short for the role must look like a wrong code.
  for (message of ['Invalid or expired code, or a password shorter than this account needs', 'Invalid or expired code', 'This step expired; start again', 'The current password is wrong', undefined]) assert.equal((await refused('auth/activate', code)).message, code[400], message);
  assert.equal((await refused('auth/activate', { 409: 'x' })).message, 'تعذّر تنفيذ الخطوة.');
  assert.equal(await explain(Promise.resolve(5), code), 5);
});
