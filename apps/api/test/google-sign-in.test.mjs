import assert from 'node:assert/strict';
import { createSign, generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { after, before, describe, it } from 'node:test';
import { fakeInbox } from '../dist/identity/email.js';
import { forgetGoogleKeys } from '../dist/identity/google.js';
import { googleProblems, googleReady } from '../dist/identity/google-config.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// «كمّل بحساب Google» (docs/production/GOOGLE_SIGN_IN.md). Tokens are signed here with throwaway keys that a local
// stand-in publishes the way Google does: nothing in this file talks to Google.
const client = '651399085061-syntheticwebclient0001.apps.googleusercontent.com';
const names = ['EMAIL_PROVIDER', 'EMAIL_DAILY_LIMIT', 'GOOGLE_CLIENT_ID', 'GOOGLE_TEST_KEYS_URL'], saved = {};
const pair = () => generateKeyPairSync('rsa', { modulusLength: 2048 }), keys = { k1: pair() }, stranger = pair();
let L, base, server, address = 0, keyCalls = 0, keysDown = false;
const secret = () => 'Nile' + randomBytes(6).toString('hex'), newPhone = () => '010' + String(randomBytes(4).readUInt32BE() % 1e8).padStart(8, '0');
const gmail = () => `synthetic.${randomBytes(6).toString('hex')}@gmail.com`, newSub = () => '1' + String(randomBytes(6).readUIntBE(0, 6)).padStart(20, '0');
const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
function token(claims = {}, { kid = 'k1', key = keys[kid]?.privateKey, alg = 'RS256' } = {}) {
  const now = Math.floor(Date.now() / 1000), unsigned = `${b64({ alg, kid, typ: 'JWT' })}.${b64({ iss: 'https://accounts.google.com', aud: client, sub: newSub(), email: gmail(), email_verified: true, name: 'نهى تجريبية', iat: now, exp: now + 3600, ...claims })}`;
  return `${unsigned}.${createSign('RSA-SHA256').update(unsigned).sign(key).toString('base64url')}`;
}
async function call(path, body, { token: session, method = 'POST' } = {}) {
  const r = await fetch(`${base}/api/${path}`, { method, headers: { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID(), 'X-Forwarded-For': `198.51.${address >> 8 & 255}.${address++ & 255}`, ...(session ? { Authorization: `Bearer ${session}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const raw = await r.text(); return { status: r.status, body: raw ? JSON.parse(raw) : null };
}
const google = (idToken, role = 'CUSTOMER', extra = {}) => call('auth/google', { idToken, role, ...extra });
const me = async session => (await call('auth/me', undefined, { token: session, method: 'GET' })).body;
const inbox = async (to, count) => { for (let i = 0; i < 50 && fakeInbox.filter(m => m.to === to).length < count; i++) await new Promise(r => setTimeout(r, 20)); return fakeInbox.filter(m => m.to === to); };
async function codeTicket(email, path, extra = {}) {
  await L.db.$executeRaw`UPDATE "EmailChallenge" SET "createdAt" = "createdAt" - interval '2 minutes' WHERE email = ${email}`;
  const count = fakeInbox.filter(m => m.to === email).length, sent = await call(path, { email, ...extra }); assert.equal(sent.status, 200, JSON.stringify(sent));
  const code = /\d{6}/.exec((await inbox(email, count + 1)).at(-1).subject)[0];
  return (await call('auth/email/verify', { challengeId: sent.body.challengeId, code })).body.ticket;
}
async function customer({ sub = newSub(), email = gmail(), ...extra } = {}) {
  const step = await google(token({ sub, email })), phone = newPhone(); assert.equal(step.body.next, 'SIGN_UP', JSON.stringify(step));
  const made = await call('auth/customer/sign-up', { ticket: step.body.ticket, displayName: step.body.name, phone, ...extra }); assert.equal(made.status, 201, JSON.stringify(made));
  return { sub, email, phone: `+2${phone}`, session: made.body };
}
const byPhone = (phone, role = 'CUSTOMER') => L.db.user.findFirstOrThrow({ where: { phone, role } });

describe('Google sign-in', { concurrency: false }, () => {
  before(async () => {
    for (const n of names) { saved[n] = process.env[n]; delete process.env[n]; }
    process.env.EMAIL_PROVIDER = 'fake';
    server = createServer((_, res) => { keyCalls++; if (keysDown) { res.writeHead(500); return res.end(); } res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'public, max-age=3600' }); res.end(JSON.stringify({ keys: Object.entries(keys).map(([kid, k]) => ({ kid, alg: 'RS256', use: 'sig', ...k.publicKey.export({ format: 'jwk' }) })) })); });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    L = await openRecoveryLab({ vendors: 1 }); L.app.set('trust proxy', 'loopback'); base = await L.app.getUrl();
    await L.db.attemptCounter.deleteMany({ where: { scope: { startsWith: 'email:' } } });
  }, { timeout: 180_000 });
  after(async () => { await L?.close(); await new Promise(r => server ? server.close(r) : r()); for (const n of names) if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; });

  it('is off until the client ID is set, and the apps can ask', async () => {
    assert.deepEqual((await call('auth/google/options', undefined, { method: 'GET' })).body, { enabled: false, clientId: null });
    assert.equal((await google(token())).status, 503);
    assert.deepEqual(googleProblems({}), []); assert.equal(googleReady({}), false);
    assert.match(googleProblems({ GOOGLE_CLIENT_ID: 'my-client' })[0], /GOOGLE_CLIENT_ID/);
    assert.match(googleProblems({ GOOGLE_CLIENT_ID: client, GOOGLE_TEST_KEYS_URL: 'http://x', NODE_ENV: 'production' })[0], /test only/);
    Object.assign(process.env, { GOOGLE_CLIENT_ID: client, GOOGLE_TEST_KEYS_URL: `http://127.0.0.1:${server.address().port}/` });
    assert.deepEqual((await call('auth/google/options', undefined, { method: 'GET' })).body, { enabled: true, clientId: client });
  });

  it('refuses every token Google did not make for this app', async () => {
    const now = Math.floor(Date.now() / 1000), good = token(), [head, body, signature] = good.split('.');
    const bad = {
      'another signer': token({}, { key: stranger.privateKey }), 'an unknown key': token({}, { kid: 'zz', key: stranger.privateKey }),
      'another app': token({ aud: 'someone-else.apps.googleusercontent.com' }), 'another issuer': token({ iss: 'https://evil.example' }),
      expired: token({ iat: now - 7200, exp: now - 1 }), 'from the future': token({ iat: now + 600 }), 'no expiry': token({ exp: undefined }), 'no person': token({ sub: undefined }),
      'changed claims': `${head}.${b64({ ...JSON.parse(Buffer.from(body, 'base64url')), email: 'victim@gmail.com' })}.${signature}`,
      'no signature': `${b64({ alg: 'none', kid: 'k1' })}.${body}.x`, 'an HMAC with the public key': token({}, { alg: 'HS256' }), nonsense: 'a.b.c', empty: '', 'a number': 7,
    };
    for (const [name, value] of Object.entries(bad)) assert.equal((await google(value)).status, 401, name);
    assert.equal((await call('auth/google', { idToken: good })).status, 400, 'the app says which side it is');
    assert.equal((await google(good, 'ADMIN')).status, 400);
    assert.equal(await L.db.user.count({ where: { googleSub: { not: null } } }), 0);
  });

  it('asks Google for its keys once, again when Google changes them, and never on demand of a forger', async () => {
    forgetGoogleKeys(); keyCalls = 0;
    await Promise.all([google(token()), google(token()), google(token())]); assert.equal(keyCalls, 1);
    for (let i = 0; i < 4; i++) assert.equal((await google(token({}, { kid: `forged${i}`, key: stranger.privateKey }))).status, 401);
    assert.equal(keyCalls, 1, 'unknown key IDs within a minute do not reach Google');
    keys.k2 = pair(); forgetGoogleKeys();
    assert.equal((await google(token({}, { kid: 'k2' }))).status, 200); assert.equal(keyCalls, 2);
    keysDown = true; forgetGoogleKeys();
    try { assert.equal((await google(token())).status, 503, 'Google unreachable is not a refusal'); } finally { keysDown = false; }
  });

  it('makes a customer from Google, name and email filled in, without a password, and signs in next time', async () => {
    const c = await customer({ keepSignedIn: true }), row = await byPhone(c.phone);
    assert.equal(row.email, c.email); assert.equal(row.googleSub, c.sub); assert.equal(row.passwordSetAt, null); assert.equal(row.displayName, 'نهى تجريبية');
    assert.match(c.session.refreshToken, /^[\w-]{43}$/, 'the app stays signed in');
    const again = await google(token({ sub: c.sub, email: c.email })); assert.equal(again.body.next, 'SIGNED_IN');
    assert.equal((await me(again.body.accessToken)).id, row.id);
    // The person is Google's ID, not the address: a renamed mailbox still opens the account.
    assert.equal((await me((await google(token({ sub: c.sub, email: gmail() }))).body.accessToken)).id, row.id);
    const view = (await call('auth/account', undefined, { token: again.body.accessToken, method: 'GET' })).body;
    assert.equal(view.google, true); assert.equal(view.hasPassword, false); assert.equal(view.googleSub, undefined);
    assert.equal((await call('auth/login', { phone: c.phone, password: secret(), role: 'CUSTOMER' })).status, 401);
    const stored = JSON.stringify(await L.db.auditLog.findMany({ where: { entityId: row.id } })); assert.ok(!stored.includes(c.sub) && !stored.includes(c.email));
  });

  it('keeps the ticket through a taken phone, uses it once, and only Google may leave out the password', async () => {
    const first = await customer(), step = (await google(token())).body, body = { ticket: step.ticket, displayName: 'نهى', phone: first.phone };
    assert.equal((await call('auth/customer/sign-up', body)).status, 409, 'the phone has a customer account');
    assert.equal((await call('auth/customer/sign-up', { ...body, phone: newPhone(), password: '12345678' })).status, 400, 'a password, if typed, still has rules');
    assert.equal((await call('auth/rider/sign-up', { ...body, phone: newPhone(), regionId: L.region.id, vehicleType: 'MOTORCYCLE' })).status, 400, 'a customer ticket makes no Rider');
    assert.equal((await call('auth/customer/sign-up', { ...body, phone: newPhone() })).status, 201);
    assert.equal((await call('auth/customer/sign-up', { ...body, phone: newPhone() })).status, 400, 'one ticket, one account');
    const email = `code.${randomBytes(5).toString('hex')}@example.test`;
    assert.equal((await call('auth/customer/sign-up', { ticket: await codeTicket(email, 'auth/customer/sign-up/code'), displayName: 'نهى', phone: newPhone() })).status, 400, 'an email code needs a password');
  });

  it('makes a Rider who still waits for staff, beside a customer with the same Google account and phone', async () => {
    const c = await customer(), step = await google(token({ sub: c.sub, email: c.email }), 'RIDER'); assert.equal(step.body.next, 'SIGN_UP');
    const made = await call('auth/rider/sign-up', { ticket: step.body.ticket, displayName: 'كابتن تجريبي', phone: c.phone, regionId: L.region.id, vehicleType: 'MOTORCYCLE' }); assert.equal(made.status, 201, JSON.stringify(made));
    const rider = await L.db.user.findFirstOrThrow({ where: { phone: c.phone, role: 'RIDER' }, include: { rider: true } });
    assert.equal(rider.rider.status, 'INACTIVE'); assert.equal(rider.googleSub, c.sub); assert.equal(await L.db.joinRequest.count({ where: { userId: rider.id, status: 'NEW' } }), 1);
    for (const role of ['CUSTOMER', 'RIDER']) assert.equal((await me((await google(token({ sub: c.sub, email: c.email }), role)).body.accessToken)).role, role);
    await assert.rejects(L.db.user.create({ data: { phone: `+2${newPhone()}`, googleSub: c.sub, displayName: 'x', role: 'CUSTOMER', passwordHash: 'NO_LOGIN_SYNTHETIC' } }), /Unique constraint/);
    // Declining frees the Google account with the phone and email; the customer account stays.
    const request = (await L.ok(L.admin, `/admin/join-requests?regionId=${L.region.id}`)).find(r => r.phone === c.phone); assert.ok(request, 'staff see the request');
    await L.ok(L.admin, `/admin/join-requests/${request.id}`, 'PATCH', { status: 'DECLINED' });
    assert.equal((await google(token({ sub: c.sub, email: c.email }), 'RIDER')).body.next, 'SIGN_UP');
    assert.equal((await google(token({ sub: c.sub, email: c.email }))).body.next, 'SIGNED_IN');
  });

  it('opens an account made by email code once Google proves the same mailbox, and says no when it does not run it', async () => {
    const email = gmail(), phone = newPhone(), password = secret();
    assert.equal((await call('auth/customer/sign-up', { ticket: await codeTicket(email, 'auth/customer/sign-up/code'), displayName: 'نهى', phone, password })).status, 201);
    const sub = newSub();
    assert.equal((await google(token({ sub, email, email_verified: false }))).status, 409, 'an unconfirmed address proves nothing');
    const linked = await google(token({ sub, email: email.toUpperCase() })); assert.equal(linked.body.next, 'SIGNED_IN', JSON.stringify(linked));
    const row = await byPhone(`+2${phone}`); assert.equal(row.googleSub, sub);
    assert.equal(await L.db.auditLog.count({ where: { entityId: row.id, action: 'GOOGLE_LINKED' } }), 1);
    assert.equal((await call('auth/login', { phone: `+2${phone}`, password, role: 'CUSTOMER' })).status, 200, 'the password still works');
    assert.equal((await google(token({ email }))).status, 409, 'a second Google account does not take it over');
    // A Google account on a mailbox of another company: Google saw it once, a code must see it now.
    const other = `someone.${randomBytes(5).toString('hex')}@example.test`;
    assert.equal((await call('auth/customer/sign-up', { ticket: await codeTicket(other, 'auth/customer/sign-up/code'), displayName: 'نهى', phone: newPhone(), password })).status, 201);
    assert.deepEqual((await google(token({ email: other }))).body, { next: 'EMAIL_CODE', email: other });
    assert.equal(await L.db.user.count({ where: { email: other, googleSub: { not: null } } }), 0);
    assert.equal((await google(token({ email: other, hd: 'example.test' }))).body.next, 'SIGNED_IN', 'a Workspace mailbox is run by Google');
  });

  const viaCode = async (idToken, role = 'CUSTOMER', extra = {}) => {
    const { email } = JSON.parse(Buffer.from(idToken.split('.')[1], 'base64url')), count = fakeInbox.filter(m => m.to === email).length;
    await L.db.$executeRaw`UPDATE "EmailChallenge" SET "createdAt" = "createdAt" - interval '2 minutes' WHERE email = ${email}`;
    const sent = await call('auth/google/code', { idToken, role }); assert.equal(sent.status, 200, JSON.stringify(sent));
    const mail = (await inbox(email, count + 1)).at(-1), code = /\d{6}/.exec(mail.subject)?.[0];
    return { mail, code, challengeId: sent.body.challengeId, verify: value => call('auth/google/verify', { challengeId: sent.body.challengeId, code: value ?? code, ...extra }) };
  };
  it('a code finishes what Google could not vouch for: the account is linked, and the next tap signs in', async () => {
    const email = `someone.${randomBytes(5).toString('hex')}@example.test`, phone = newPhone(), sub = newSub();
    assert.equal((await call('auth/customer/sign-up', { ticket: await codeTicket(email, 'auth/customer/sign-up/code'), displayName: 'نهى', phone, password: secret() })).status, 201);
    const step = await viaCode(token({ sub, email }), 'CUSTOMER', { keepSignedIn: true }); assert.match(step.mail.text, /كود الدخول بحساب جوجل/);
    assert.equal((await step.verify('000000' === step.code ? '000001' : '000000')).status, 400); assert.equal((await byPhone(`+2${phone}`)).googleSub, null, 'a wrong code links nothing');
    const opened = await step.verify(); assert.equal(opened.body.next, 'SIGNED_IN', JSON.stringify(opened)); assert.match(opened.body.refreshToken, /^[\w-]{43}$/);
    assert.equal((await me(opened.body.accessToken)).id, (await byPhone(`+2${phone}`)).id); assert.equal((await byPhone(`+2${phone}`)).googleSub, sub);
    assert.equal((await step.verify()).status, 400, 'one code, once');
    assert.equal((await google(token({ sub, email }))).body.next, 'SIGNED_IN', 'no code the second time');
    assert.equal((await (await viaCode(token({ email }))).verify()).status, 409, 'another Google account on the same address does not take it over');
  });
  it('a code makes a new account of a Google address too, without a password', async () => {
    const email = `new.${randomBytes(5).toString('hex')}@example.test`, sub = newSub(), phone = newPhone(), opened = await (await viaCode(token({ sub, email }), 'RIDER')).verify();
    assert.equal(opened.body.next, 'SIGN_UP', JSON.stringify(opened)); assert.equal(opened.body.email, email);
    assert.equal((await call('auth/rider/sign-up', { ticket: opened.body.ticket, displayName: 'كابتن تجريبي', phone, regionId: L.region.id, vehicleType: 'MOTORCYCLE' })).status, 201);
    assert.equal((await byPhone(`+2${phone}`, 'RIDER')).googleSub, sub);
    // A code asked for without Google is not one of these.
    const plain = `plain.${randomBytes(5).toString('hex')}@example.test`, sent = await call('auth/customer/sign-up/code', { email: plain }), code = /\d{6}/.exec((await inbox(plain, 1))[0].subject)[0];
    assert.equal((await call('auth/google/verify', { challengeId: sent.body.challengeId, code })).status, 400);
  });
  it('tells nothing about an address the person did not prove', async () => {
    const shop = await L.user('MERCHANT'), closed = await customer(), at = `held.${randomBytes(5).toString('hex')}@example.test`, gone = `gone.${randomBytes(5).toString('hex')}@example.test`;
    await L.db.user.update({ where: { id: shop.id }, data: { email: at } }); await L.db.user.updateMany({ where: { phone: closed.phone }, data: { email: gone, googleSub: null, isActive: false } });
    for (const [email, role] of [[at, 'RIDER'], [gone, 'CUSTOMER'], [`free.${randomBytes(5).toString('hex')}@example.test`, 'CUSTOMER']]) {
      assert.deepEqual((await google(token({ email }), role)).body, { next: 'EMAIL_CODE', email });
      assert.equal((await call('auth/google/code', { idToken: token({ email }), role })).status, 200);
    }
    for (const email of [at, gone]) assert.doesNotMatch((await inbox(email, 1)).map(m => m.subject + m.text).join(), /\d{6}/, 'and no code reaches a shop or a closed account');
  });
  it('knows a Gmail address with other dots, for Google and for a forgotten password', async () => {
    const tail = randomBytes(5).toString('hex'), stored = `ahmedsamy${tail}@gmail.com`, dotted = `ahmed.samy${tail}@gmail.com`, phone = newPhone(), next = secret();
    assert.equal((await call('auth/customer/sign-up', { ticket: await codeTicket(stored, 'auth/customer/sign-up/code'), displayName: 'أحمد', phone, password: secret() })).status, 201);
    await L.db.$executeRaw`UPDATE "EmailChallenge" SET "createdAt" = "createdAt" - interval '2 minutes' WHERE email = ${stored}`;
    const back = await call('auth/email/recovery', { ticket: await codeTicket(dotted, 'auth/email/recovery/code', { role: 'CUSTOMER' }), password: next, role: 'CUSTOMER', signIn: true });
    assert.equal(back.status, 200, JSON.stringify(back)); assert.equal(back.body.phone, `+2${phone}`);
    const opened = await google(token({ email: dotted })); assert.equal(opened.body.next, 'SIGNED_IN', JSON.stringify(opened)); assert.equal((await me(opened.body.accessToken)).id, (await byPhone(`+2${phone}`)).id);
    // One mailbox, one wait and one good code, however it is spelled.
    await L.db.$executeRaw`UPDATE "EmailChallenge" SET "createdAt" = "createdAt" - interval '2 minutes' WHERE email IN (${stored}, ${dotted})`;
    assert.equal((await call('auth/email/recovery/code', { email: stored, role: 'CUSTOMER' })).status, 200);
    assert.equal((await call('auth/email/recovery/code', { email: `a.${stored.slice(1)}`, role: 'CUSTOMER' })).status, 429);
    // Elsewhere dots are part of the address.
    const plain = `no.dots${tail}@example.test`; await L.db.user.updateMany({ where: { phone: `+2${phone}` }, data: { email: plain.replace('.d', 'd'), googleSub: null } });
    assert.equal((await google(token({ email: plain, hd: 'example.test' }))).body.next, 'SIGN_UP');
  });
  it('a new email from staff takes the Google link and the sessions it opened', async () => {
    const step = (await google(token(), 'RIDER')).body, phone = newPhone(), made = await call('auth/rider/sign-up', { ticket: step.ticket, displayName: 'كابتن تجريبي', phone, regionId: L.region.id, vehicleType: 'MOTORCYCLE' });
    const rider = await byPhone(`+2${phone}`, 'RIDER'), email = `right.${randomBytes(5).toString('hex')}@example.test`;
    const same = await L.ok(L.admin, `/admin/users/${rider.id}`, 'PATCH', { expectedVersion: rider.version, displayName: 'كابتن معدّل', email: rider.email, reason: 'Synthetic: name only' });
    assert.equal((await me(made.body.accessToken)).role, 'RIDER', 'the same email changes nothing');
    await L.ok(L.admin, `/admin/users/${rider.id}`, 'PATCH', { expectedVersion: same.version, email, reason: 'Synthetic: wrong address' });
    assert.equal((await call('auth/me', undefined, { token: made.body.accessToken, method: 'GET' })).status, 401);
    assert.equal((await byPhone(`+2${phone}`, 'RIDER')).googleSub, null);
    const next = secret(), back = await call('auth/email/recovery', { ticket: await codeTicket(email, 'auth/email/recovery/code', { role: 'RIDER' }), password: next, role: 'RIDER', signIn: true });
    assert.equal(back.status, 200); assert.equal((await call('auth/account', undefined, { token: back.body.accessToken, method: 'GET' })).body.hasPassword, true);
  });

  it('never opens a shop, staff or closed account', async () => {
    for (const role of ['MERCHANT', 'SUPPORT', 'SUPER_ADMIN']) {
      const email = gmail(), row = await L.user(role); await L.db.user.update({ where: { id: row.id }, data: { email } });
      assert.equal((await google(token({ email }), 'RIDER')).status, 409, role);
      assert.equal((await L.db.user.findUniqueOrThrow({ where: { id: row.id } })).googleSub, null);
      await L.db.user.update({ where: { id: row.id }, data: { googleSub: newSub() } });
      assert.equal((await google(token({ sub: (await L.db.user.findUniqueOrThrow({ where: { id: row.id } })).googleSub }), 'RIDER')).status, 409, `${role} by Google ID`);
    }
    const c = await customer(); await L.db.user.updateMany({ where: { phone: c.phone }, data: { isActive: false } });
    assert.equal((await google(token({ sub: c.sub, email: c.email }))).status, 403);
  });

  it('confirms with Google where a password would be asked: first password, then deletion', async () => {
    const c = await customer(), session = c.session.accessToken, fresh = () => token({ sub: c.sub, email: c.email }), next = secret(), now = Math.floor(Date.now() / 1000);
    assert.equal((await call('auth/password', { googleToken: token(), newPassword: next }, { token: session })).status, 400, 'somebody else’s Google account');
    assert.equal((await call('auth/password', { googleToken: token({ sub: c.sub, iat: now - 1200 }), newPassword: next }, { token: session })).status, 400, 'an old token');
    assert.equal((await call('auth/password', { googleToken: token({ sub: c.sub, aud: 'another' }), newPassword: next }, { token: session })).status, 400, 'a refused token does not read as the end of the session');
    assert.equal((await call('auth/password', { googleToken: fresh(), currentPassword: next, newPassword: next }, { token: session })).status, 400);
    assert.equal((await call('auth/password', { googleToken: fresh(), newPassword: next }, { token: session })).status, 204);
    assert.equal((await call('auth/login', { phone: c.phone, password: next, role: 'CUSTOMER' })).status, 200);
    assert.equal((await call('auth/account', undefined, { token: session, method: 'GET' })).body.hasPassword, true);
    assert.equal((await call('auth/account/deletion', { googleToken: token(), confirm: 'DELETE' }, { token: session })).status, 400);
    assert.equal((await call('auth/account/deletion', { googleToken: fresh(), confirm: 'DELETE' }, { token: session })).status, 204);
    assert.equal(await L.db.user.count({ where: { googleSub: c.sub } }), 0);
    assert.equal((await google(fresh())).body.next, 'SIGN_UP', 'the Google account is free to start again');
  });

  it('a forgotten password works for an account made with Google', async () => {
    const c = await customer(), next = secret();
    const back = await call('auth/email/recovery', { ticket: await codeTicket(c.email, 'auth/email/recovery/code', { role: 'CUSTOMER' }), password: next, role: 'CUSTOMER', signIn: true });
    assert.equal(back.status, 200); assert.equal(back.body.phone, c.phone);
    assert.equal((await call('auth/login', { phone: c.phone, password: next, role: 'CUSTOMER' })).status, 200);
    assert.equal((await google(token({ sub: c.sub, email: c.email }))).body.next, 'SIGNED_IN');
  });
});
