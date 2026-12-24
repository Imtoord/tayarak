import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { fakeInbox } from '../dist/identity/email.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// A customer makes their own account with an email code and may order at once (docs/production/CUSTOMER_SIGN_UP.md).
const names = ['EMAIL_PROVIDER', 'EMAIL_DAILY_LIMIT', 'CUSTOMER_STAFF_ONBOARDING'], saved = {};
let L, base, address = 0;
const secret = () => 'Nile' + randomBytes(2).toString('hex'), newPhone = () => '010' + String(randomBytes(4).readUInt32BE() % 1e8).padStart(8, '0'), newEmail = () => `customer.${randomBytes(6).toString('hex')}@example.test`;
async function call(path, body, { token, method = 'POST' } = {}) {
  const r = await fetch(`${base}/api/${path}`, { method, headers: { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID(), 'X-Forwarded-For': `198.51.${address >> 8 & 255}.${address++ & 255}`, ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const raw = await r.text(); return { status: r.status, body: raw ? JSON.parse(raw) : null };
}
const inbox = async (to, count) => { for (let i = 0; i < 50 && fakeInbox.filter(m => m.to === to).length < count; i++) await new Promise(r => setTimeout(r, 20)); return fakeInbox.filter(m => m.to === to); };
const later = email => L.db.$executeRaw`UPDATE "EmailChallenge" SET "createdAt" = "createdAt" - interval '2 minutes' WHERE email = ${email}`;
async function ticketFor(email, path = 'auth/customer/sign-up/code') {
  const before = fakeInbox.filter(m => m.to === email).length, sent = await call(path, { email }); assert.equal(sent.status, 200, JSON.stringify(sent));
  const code = /\d{6}/.exec((await inbox(email, before + 1)).at(-1).subject)[0];
  return (await call('auth/email/verify', { challengeId: sent.body.challengeId, code })).body.ticket;
}
async function joined() {
  const email = newEmail(), phone = newPhone(), password = secret(), r = await call('auth/customer/sign-up', { ticket: await ticketFor(email), displayName: 'نهى تجريبية', phone, password });
  assert.equal(r.status, 201, JSON.stringify(r)); return { email, phone, password, token: r.body.accessToken };
}

describe('Customers sign up by email', { concurrency: false }, () => {
  before(async () => {
    for (const n of names) { saved[n] = process.env[n]; delete process.env[n]; }
    L = await openRecoveryLab({ vendors: 1 }); L.app.set('trust proxy', 'loopback'); base = await L.app.getUrl();
    await L.db.attemptCounter.deleteMany({ where: { scope: { startsWith: 'email:' } } });
  }, { timeout: 180_000 });
  after(async () => { await L?.close(); for (const n of names) if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; });

  it('is off until a mailbox is set', async () => {
    assert.equal((await call('auth/customer/sign-up/code', { email: newEmail() })).status, 503);
    process.env.EMAIL_PROVIDER = 'fake';
  });

  it('makes a customer who is signed in and can fill a cart at once', async () => {
    const c = await joined(), me = await call('auth/me', undefined, { token: c.token, method: 'GET' });
    assert.equal(me.body.role, 'CUSTOMER');
    const cart = await call('cart', { regionId: L.region.id }, { token: c.token }); assert.equal(cart.status, 201);
    assert.equal((await call(`cart/items/${L.products[0].id}`, { qty: 1, expectedVersion: cart.body.version }, { token: c.token, method: 'PUT' })).status, 200);
    const user = await L.db.user.findFirstOrThrow({ where: { phone: `+2${c.phone}` } });
    assert.equal(user.email, c.email); assert.ok(user.passwordSetAt); assert.equal(await L.db.joinRequest.count({ where: { userId: user.id } }), 0, 'nobody has to accept');
    assert.equal(await L.db.auditLog.count({ where: { entityId: user.id, action: 'CUSTOMER_SIGNED_UP' } }), 1);
    assert.equal((await call('auth/login', { phone: c.phone.replace('0', '+20'), password: c.password })).status, 200);
  });

  it('keeps the phone signed in from the sign-up on when the app asks, like signing in', async () => {
    const body = { displayName: 'نهى', phone: newPhone(), password: secret(), ticket: await ticketFor(newEmail()) };
    assert.equal((await call('auth/customer/sign-up', { ...body, keepSignedIn: 'yes' })).status, 400);
    const kept = await call('auth/customer/sign-up', { ...body, keepSignedIn: true }); assert.equal(kept.status, 201, JSON.stringify(kept));
    const renewed = await call('auth/refresh', { refreshToken: kept.body.refreshToken }); assert.equal(renewed.status, 200);
    assert.equal((await call('auth/me', undefined, { token: renewed.body.accessToken, method: 'GET' })).body.role, 'CUSTOMER');
    const plain = await call('auth/customer/sign-up', { ...body, phone: newPhone(), ticket: await ticketFor(newEmail()) });
    assert.equal(plain.body.refreshToken, undefined, 'an app that does not ask gets the short session');
  });

  it('refuses easy or short passwords and the phone in one, keeps the ticket, and uses it once', async () => {
    const phone = newPhone(), body = { ticket: await ticketFor(newEmail()), displayName: 'نهى', phone, password: secret() };
    for (const password of ['12345678', 'short7x', `x${phone}`]) assert.equal((await call('auth/customer/sign-up', { ...body, password })).status, 400, password);
    assert.equal((await call('auth/customer/sign-up', { ...body, phone: '123' })).status, 400);
    assert.equal((await call('auth/customer/sign-up', { ...body, role: 'ADMIN' })).status, 400, 'nobody chooses a role');
    assert.equal((await call('auth/customer/sign-up', body)).status, 201);
    assert.equal((await call('auth/customer/sign-up', { ...body, phone: newPhone() })).status, 400, 'one ticket, one account');
  });

  it('takes the right code again until its ticket is used: the first answer may have been lost on the way', async () => {
    const email = newEmail(), sent = await call('auth/customer/sign-up/code', { email }), code = /\d{6}/.exec((await inbox(email, 1)).at(-1).subject)[0];
    const check = () => call('auth/email/verify', { challengeId: sent.body.challengeId, code }), lost = await check(), got = await check(), body = { displayName: 'نهى', phone: newPhone(), password: secret() };
    assert.deepEqual([lost.status, got.status, got.body.expiresAt], [200, 200, lost.body.expiresAt]);
    assert.equal((await call('auth/customer/sign-up', { ...body, ticket: lost.body.ticket })).status, 400, 'only the newest ticket is good');
    assert.equal((await call('auth/customer/sign-up', { ...body, ticket: got.body.ticket })).status, 201);
    assert.equal((await check()).status, 400, 'used');
  });

  it('keeps the two kinds of sign-up apart, with one account per phone and email', async () => {
    const c = await joined(), riderTicket = await ticketFor(newEmail(), 'auth/rider/sign-up/code');
    const body = { displayName: 'x', phone: newPhone(), password: 'a long enough phrase 7' };
    assert.equal((await call('auth/customer/sign-up', { ...body, ticket: riderTicket })).status, 400, 'a Rider’s code makes no customer');
    assert.equal((await call('auth/rider/sign-up', { ...body, ticket: await ticketFor(newEmail()), regionId: L.region.id, vehicleType: 'MOTORCYCLE' })).status, 400, 'nor the other way');
    assert.equal((await call('auth/customer/sign-up', { ...body, phone: c.phone, ticket: await ticketFor(newEmail()) })).status, 409);
    await later(c.email);
    assert.equal((await call('auth/customer/sign-up/code', { email: c.email })).status, 200, 'the same answer for a known address');
    const note = (await inbox(c.email, 2)).at(-1); assert.match(note.subject, /عليه حساب/); assert.doesNotMatch(note.text, /\d{6}/);
  });

  it('lets one email hold a customer and a Rider account, each recovered from its own app', async () => {
    const c = await joined(), riderPhone = newPhone(); await later(c.email);
    const rider = await call('auth/rider/sign-up', { ticket: await ticketFor(c.email, 'auth/rider/sign-up/code'), displayName: 'نهى المندوبة', phone: riderPhone, password: secret(), regionId: L.region.id, vehicleType: 'MOTORCYCLE' });
    assert.equal(rider.status, 201, JSON.stringify(rider));
    await later(c.email);
    // Still one customer per email: a second customer sign-up gets the "already has an account" note, without a code.
    const notes = fakeInbox.filter(m => m.to === c.email).length;
    assert.equal((await call('auth/customer/sign-up/code', { email: c.email })).status, 200);
    assert.match((await inbox(c.email, notes + 1)).at(-1).subject, /عليه حساب/);
    // And the database says the same, whatever the code path.
    await assert.rejects(L.db.user.create({ data: { phone: `+2${newPhone()}`, email: c.email, displayName: 'x', role: 'CUSTOMER', passwordHash: 'NO_LOGIN_SYNTHETIC' } }), /Unique constraint/);
    const row = phone => L.db.user.findFirstOrThrow({ where: { phone: `+2${phone}` }, select: { passwordSetAt: true } }), riderBefore = (await row(riderPhone)).passwordSetAt;
    await later(c.email);
    assert.equal((await call('auth/email/recovery', { ticket: await ticketFor(c.email, 'auth/email/recovery/code'), password: secret() })).status, 409, 'an older app that does not say which is refused');
    await later(c.email);
    const next = secret(), ticket = await ticketFor(c.email, 'auth/email/recovery/code');
    assert.equal((await call('auth/email/recovery', { ticket, password: next, role: 'CUSTOMER' })).status, 204);
    assert.equal((await call('auth/login', { phone: `+2${c.phone}`, password: next })).status, 200);
    assert.deepEqual((await row(riderPhone)).passwordSetAt, riderBefore, 'the Rider account is untouched');
    assert.equal((await call('auth/email/recovery', { ticket: 'x'.repeat(43), password: next, role: 'BOSS' })).status, 400);
  });

  it('a forgotten password comes back by email; staff give a code only to a customer who has none', async () => {
    const c = await joined(), next = secret(); await later(c.email);
    assert.equal((await call('devices', { token: `synthetic-lost-phone-${c.phone}`, platform: 'ANDROID' }, { token: c.token })).status, 201);
    assert.equal((await call('auth/email/recovery', { ticket: await ticketFor(c.email, 'auth/email/recovery/code'), password: next })).status, 204);
    assert.equal(await L.db.deviceToken.count({ where: { user: { phone: `+2${c.phone}` } } }), 0, 'a signed-out phone gets no more notifications');
    assert.equal((await call('auth/me', undefined, { token: c.token, method: 'GET' })).status, 401);
    assert.equal((await call('auth/login', { phone: `+2${c.phone}`, password: next })).status, 200);
    const boss = await L.user('SUPER_ADMIN'), code = id => L.api(boss, `/admin/users/${id}/setup-code`, 'POST', { reason: 'Synthetic: forgot the password' });
    const withEmail = await L.db.user.findFirstOrThrow({ where: { phone: `+2${c.phone}` } }), phone = `+2${newPhone()}`, without = await L.db.user.create({ data: { phone, displayName: 'Synthetic staff-made', role: 'CUSTOMER', passwordHash: 'NO_LOGIN_SYNTHETIC', passwordSetAt: new Date() } });
    assert.equal((await code(without.id)).status, 403, 'only while staff make customer accounts');
    process.env.CUSTOMER_STAFF_ONBOARDING = 'true';
    assert.equal((await code(withEmail.id)).status, 403);
    const found = async id => (await L.ok(boss, `/admin/users?role=CUSTOMER&search=${encodeURIComponent(id === without.id ? phone : `+2${c.phone}`)}`)).items.find(u => u.id === id);
    assert.equal((await found(withEmail.id)).canGetSetupCode, false); assert.equal((await found(without.id)).canGetSetupCode, true); assert.equal((await found(withEmail.id)).email, undefined);
    const given = await code(without.id); assert.equal(given.status, 200);
    const password = secret(); assert.equal((await call('auth/activate', { phone, code: given.body.setupCode, password })).status, 204);
    assert.equal((await call('auth/login', { phone, password })).status, 200);
  });
});
