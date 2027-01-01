import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { emailProblems } from '../dist/identity/email-config.js';
import { fakeInbox } from '../dist/identity/email.js';
import { emailAddress } from '../dist/identity/mailbox.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// A Rider makes their own account with an email code; staff decide before they get offers (docs/production/RIDER_SIGN_UP.md).
const names = ['EMAIL_PROVIDER', 'EMAIL_DAILY_LIMIT'], saved = {};
let L, base, address = 0;
const secret = () => randomBytes(12).toString('hex'), newPhone = () => '010' + String(randomBytes(4).readUInt32BE() % 1e8).padStart(8, '0'), newEmail = () => `rider.${randomBytes(6).toString('hex')}@example.test`;
async function call(path, body, { token, ip, method = 'POST' } = {}) {
  const r = await fetch(`${base}/api/${path}`, { method, headers: { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID(), 'X-Forwarded-For': ip ?? `198.51.${address >> 8 & 255}.${address++ & 255}`, ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const raw = await r.text(); return { status: r.status, body: raw ? JSON.parse(raw) : null };
}
const inbox = async (to, count = 1) => { for (let i = 0; i < 50 && fakeInbox.filter(m => m.to === to).length < count; i++) await new Promise(r => setTimeout(r, 20)); return fakeInbox.filter(m => m.to === to); };
const codeIn = message => /\d{6}/.exec(message.subject)[0];
const later = email => L.db.$executeRaw`UPDATE "EmailChallenge" SET "createdAt" = "createdAt" - interval '2 minutes' WHERE email = ${email}`;
async function ticketFor(email, path = 'auth/rider/sign-up/code') {
  const before = fakeInbox.filter(m => m.to === email).length, sent = await call(path, { email }); assert.equal(sent.status, 200, JSON.stringify(sent));
  const code = codeIn((await inbox(email, before + 1)).at(-1));
  return (await call('auth/email/verify', { challengeId: sent.body.challengeId, code })).body.ticket;
}
async function joined(extra = {}, email = newEmail()) {
  const phone = newPhone(), password = secret();
  const r = await call('auth/rider/sign-up', { ticket: await ticketFor(email), displayName: 'كابتن تجريبي', phone, regionId: L.region.id, vehicleType: 'MOTORCYCLE', password, ...extra });
  return { ...r, email, phone: `+2${phone}`, password, token: r.body?.accessToken };
}
const request = async phone => (await L.ok(L.admin, `/admin/join-requests?regionId=${L.region.id}`)).find(r => r.phone === phone);

/** One page, no code (1 January 2027). */
const direct = async (extra = {}, options) => { const phone = newPhone(), password = secret(), r = await call('auth/rider/sign-up', { displayName: 'كابتن تجريبي', phone, regionId: L.region.id, vehicleType: 'MOTORCYCLE', password, ...extra }, options); return { ...r, phone: `+2${phone}`, password, token: r.body?.accessToken }; };
const account = phone => L.db.user.findFirstOrThrow({ where: { phone }, select: { id: true, email: true } });

describe('Riders sign up by email', { concurrency: false }, () => {
  before(async () => {
    for (const n of names) saved[n] = process.env[n];
    delete process.env.EMAIL_PROVIDER;
    L = await openRecoveryLab({ vendors: 1 }); L.app.set('trust proxy', 'loopback'); base = await L.app.getUrl();
    await L.db.attemptCounter.deleteMany({ where: { scope: { startsWith: 'email:' } } });
  }, { timeout: 180_000 });
  after(async () => { await L?.close(); for (const n of names) if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; });

  it('is off until a mailbox is set, and names a missing setting without its value', async () => {
    assert.equal((await call('auth/rider/sign-up/code', { email: newEmail() })).status, 503);
    assert.deepEqual(emailProblems({}), []);
    assert.match(emailProblems({ EMAIL_PROVIDER: 'fake', NODE_ENV: 'production' })[0], /tests only/);
    const set = { EMAIL_PROVIDER: 'smtp', SMTP_HOST: 'smtp.example.test', SMTP_USER: 'u', SMTP_PASSWORD: 'hidden-value', EMAIL_FROM: 'noreply@example.test' };
    assert.deepEqual(emailProblems(set), []);
    assert.match(emailProblems({ ...set, SMTP_PORT: '25' })[0], /465 or 587/);
    const missing = emailProblems({ ...set, SMTP_USER: '', EMAIL_FROM: 'a <b@c.d>' }); assert.equal(missing.length, 2); assert.doesNotMatch(missing.join(), /hidden-value/);
    process.env.EMAIL_PROVIDER = 'fake';
    assert.equal(emailAddress(' Rider.One@Example.TEST '), 'rider.one@example.test');
    for (const bad of ['x', 'a@b', 'a b@c.com', 'a@c..com', 'a@c.com\nBcc: x@y.z', 'a@c.com,b@c.com']) assert.throws(() => emailAddress(bad), bad);
  });

  it('signs up on one page with no code, also while email is off, and waits for staff', async () => {
    process.env.EMAIL_PROVIDER = 'disabled';
    const r = await direct(); process.env.EMAIL_PROVIDER = 'fake';
    assert.equal(r.status, 201); assert.equal((await account(r.phone)).email, null);
    const self = await call('rider/self', undefined, { token: r.token, method: 'GET' }); assert.equal(self.body.awaitingApproval, true); assert.equal(self.body.rider.status, 'INACTIVE');
    assert.equal((await call('auth/login', { phone: r.phone, password: r.password, role: 'RIDER' })).status, 200);
    const row = await request(r.phone); assert.deepEqual([row.hasAccount, row.email, row.emailConfirmed, row.user], [true, null, false, undefined]);
    assert.equal((await direct({ phone: r.phone })).status, 409, 'one account per phone');
    assert.equal((await direct({ password: undefined })).status, 400, 'only Google does without a password');
    assert.equal((await direct({ password: 'short1x' })).status, 400); assert.equal((await direct({ email: 'nope' })).status, 400); assert.equal((await direct({ regionId: 'nowhere' })).status, 404);
    assert.equal((await direct({ ticket: 'x'.repeat(43), email: newEmail() })).status, 400, 'a ticket already names the email');
  });

  it('an email nobody proved stays off the account until an administrator accepts', async () => {
    const email = newEmail(), r = await direct({ email }); assert.equal(r.status, 201);
    assert.equal((await account(r.phone)).email, null, 'Google or a recovery code at this address must not reach the account');
    const asked = await call('auth/email/recovery/code', { email, role: 'RIDER' }); assert.equal(asked.status, 200);
    await new Promise(done => setTimeout(done, 150)); assert.equal(fakeInbox.filter(m => m.to === email).length, 0);
    // Its real owner is not kept out: they still sign up with a code.
    await later(email); const owner = await joined({}, email); assert.equal(owner.status, 201); assert.equal((await account(owner.phone)).email, email);
    assert.equal((await request(owner.phone)).emailConfirmed, true);
    const row = await request(r.phone); assert.deepEqual([row.email, row.emailConfirmed], [email, false]);
    const before = fakeInbox.filter(m => m.to === email).length, done = await L.ok(L.admin, `/admin/join-requests/${row.id}`, 'PATCH', { status: 'ACCEPTED' });
    assert.equal(done.emailTaken, true); assert.equal((await account(r.phone)).email, null); assert.equal((await account(owner.phone)).email, email);
    await new Promise(wait => setTimeout(wait, 150)); assert.equal(fakeInbox.filter(m => m.to === email).length, before, 'their mailbox hears nothing of it');
    // A free address goes on the account with the acceptance, and then a forgotten password works.
    const mine = newEmail(), s = await direct({ email: mine }), accepted = await L.ok(L.admin, `/admin/join-requests/${(await request(s.phone)).id}`, 'PATCH', { status: 'ACCEPTED' });
    assert.equal(accepted.emailTaken, undefined); assert.equal(accepted.mailTo, undefined); assert.equal((await account(s.phone)).email, mine);
    assert.ok((await inbox(mine)).some(m => m.subject.includes('اتفعّل')));
    assert.equal((await call('auth/email/recovery', { ticket: await ticketFor(mine, 'auth/email/recovery/code'), password: secret() })).status, 204);
    // Declined: nothing is sent to an address that was never theirs.
    const other = newEmail(), d = await direct({ email: other }); await L.ok(L.admin, `/admin/join-requests/${(await request(d.phone)).id}`, 'PATCH', { status: 'DECLINED' });
    await new Promise(wait => setTimeout(wait, 150)); assert.equal(fakeInbox.filter(m => m.to === other).length, 0);
    assert.equal((await direct({ phone: d.phone })).status, 201, 'the number is free again');
  });

  it('slows a machine that makes accounts from one address or on one number', async () => {
    const ip = '203.0.113.77'; let last;
    for (let i = 0; i < 21; i++) { await L.db.attemptCounter.deleteMany({ where: { scope: 'account' } }); last = await direct({ regionId: 'nowhere' }, { ip }); if (i < 20) assert.equal(last.status, 404); }
    assert.equal(last.status, 429);
    const phone = newPhone(); for (let i = 0; i < 11; i++) { last = await direct({ phone, regionId: 'nowhere' }); if (i < 10) assert.equal(last.status, 404); }
    assert.equal(last.status, 429);
  });

  it('a code proves the mailbox: once, five guesses, one a minute', async () => {
    const email = newEmail(), sent = await call('auth/rider/sign-up/code', { email });
    assert.deepEqual(Object.keys(sent.body).sort(), ['challengeId', 'expiresAt', 'resendAt'], 'the code is only in the email');
    assert.equal((await call('auth/rider/sign-up/code', { email })).status, 429);
    const code = codeIn((await inbox(email))[0]), wrong = String((Number(code) + 1) % 1e6).padStart(6, '0'), id = sent.body.challengeId;
    for (let i = 0; i < 5; i++) assert.equal((await call('auth/email/verify', { challengeId: id, code: wrong })).status, 400);
    assert.equal((await call('auth/email/verify', { challengeId: id, code })).status, 400, 'used up by wrong guesses');
    const stored = await L.db.emailChallenge.findUniqueOrThrow({ where: { id } }); assert.ok(!JSON.stringify(stored).includes(code));
    await later(email);
    const ticket = await ticketFor(email), body = { ticket, displayName: 'كابتن', phone: newPhone(), regionId: L.region.id, vehicleType: 'MOTORCYCLE', password: secret() };
    const options = (await call('auth/rider/sign-up/options', undefined, { method: 'GET' })).body, here = options.regions.find(x => x.id === L.region.id);
    assert.equal(options.enabled, true); assert.ok(here.vehicles.includes('MOTORCYCLE')); assert.deepEqual(Object.keys(here).sort(), ['id', 'name', 'vehicles']);
    assert.equal((await call('auth/rider/sign-up', { ...body, vehicleType: 'PLANE' })).status, 400);
    assert.equal((await call('auth/rider/sign-up', { ...body, password: 'short1x' })).status, 400);
    assert.equal((await call('auth/rider/sign-up', { ...body, regionId: 'nowhere' })).status, 404);
    assert.equal((await call('auth/email/recovery', { ticket, password: secret() })).status, 400, 'a sign-up ticket recovers nothing');
    const made = await call('auth/rider/sign-up', { ...body, keepSignedIn: true }); assert.equal(made.status, 201, 'a refused step keeps the ticket');
    assert.equal((await call('auth/refresh', { refreshToken: made.body.refreshToken })).status, 200, 'the app asked to stay signed in');
    assert.equal((await call('auth/rider/sign-up', { ...body, phone: newPhone() })).status, 400, 'one ticket, one account');
  });

  it('the new Rider can look but not work until an administrator accepts', async () => {
    const r = await joined(); assert.equal(r.status, 201);
    const me = await call('auth/me', undefined, { token: r.token, method: 'GET' }); assert.equal(me.body.role, 'RIDER');
    const self = await call('rider/self', undefined, { token: r.token, method: 'GET' }); assert.equal(self.body.rider.status, 'INACTIVE'); assert.equal(self.body.awaitingApproval, true);
    const online = () => call('rider/availability', { online: true, locationConsent: true }, { token: r.token });
    assert.notEqual(Math.floor((await online()).status / 100), 2, 'not before staff accept');
    const row = await request(r.phone); assert.equal(row.hasAccount, true); assert.equal(row.email, r.email); assert.equal(row.userId, undefined);
    await L.ok(L.support, `/admin/join-requests/${row.id}`, 'PATCH', { status: 'CONTACTED' });
    assert.equal((await L.api(L.support, `/admin/join-requests/${row.id}`, 'PATCH', { status: 'ACCEPTED' })).status, 403, 'support calls, an administrator decides');
    await L.ok(L.admin, `/admin/join-requests/${row.id}`, 'PATCH', { status: 'ACCEPTED', staffNote: 'Synthetic: met in person' });
    const rider = await L.db.rider.findFirstOrThrow({ where: { user: { phone: r.phone } } });
    assert.equal((await call('rider/self', undefined, { token: r.token, method: 'GET' })).body.awaitingApproval, false);
    assert.equal(rider.status, 'ACTIVE'); assert.ok(rider.capacityWeightGrams > 0 && rider.capacityVolumeCm3 > 0 && rider.cashLimitPiasters !== null);
    assert.equal((await L.api(L.admin, `/admin/join-requests/${row.id}`, 'PATCH', { status: 'DECLINED' })).status, 409);
    assert.ok((await inbox(r.email, 2)).some(m => m.subject.includes('اتفعّل')));
    assert.equal((await call('auth/login', { phone: r.phone, password: r.password })).status, 200);
  });

  it('declining closes the account and frees the phone, which was never proved', async () => {
    const r = await joined(), row = await request(r.phone), { id, userId } = await L.db.rider.findFirstOrThrow({ where: { user: { phone: r.phone } } });
    await L.db.riderPhoto.create({ data: { riderId: id, takenById: userId, status: 'PENDING', width: 600, height: 600, sha256: 'b'.repeat(64), bytes: new Uint8Array(2000) } });
    await L.ok(L.admin, `/admin/join-requests/${row.id}`, 'PATCH', { status: 'DECLINED' });
    const photo = await L.db.riderPhoto.findFirstOrThrow({ where: { riderId: id } }); assert.deepEqual([photo.status, photo.bytes === null, photo.removedById], ['REMOVED', true, L.admin.id], 'nor does the picture of the face stay');
    assert.equal((await call('auth/me', undefined, { token: r.token, method: 'GET' })).status, 401);
    assert.equal((await call('auth/login', { phone: r.phone, password: r.password })).status, 401);
    await later(r.email);
    assert.equal((await call('auth/rider/sign-up', { ticket: await ticketFor(r.email), displayName: 'كابتن', phone: r.phone.slice(2), regionId: L.region.id, vehicleType: 'MOTORCYCLE', password: secret() })).status, 201);
  });

  it('never says who has an account: the same answer, and only the mailbox learns more', async () => {
    const r = await joined(), stranger = newEmail(); await later(r.email);
    const known = await call('auth/rider/sign-up/code', { email: r.email }), unknown = await call('auth/rider/sign-up/code', { email: stranger });
    assert.deepEqual(Object.keys(known.body).sort(), Object.keys(unknown.body).sort()); assert.equal(known.status, unknown.status);
    const note = (await inbox(r.email, 2)).at(-1); assert.match(note.subject, /عليه حساب/); assert.doesNotMatch(note.text, /\d{6}/);
    const other = newEmail(), asked = await call('auth/email/recovery/code', { email: other }); assert.equal(asked.status, 200);
    await new Promise(done => setTimeout(done, 150)); assert.equal(fakeInbox.filter(m => m.to === other).length, 0);
    assert.equal((await call('auth/rider/sign-up', { ticket: await ticketFor(newEmail()), displayName: 'x', phone: r.phone, regionId: L.region.id, vehicleType: 'MOTORCYCLE', password: secret() })).status, 409, 'one account per phone');
  });

  it('a forgotten password: a new one by email ends every session; staff cannot use it', async () => {
    const r = await joined(); await later(r.email);
    const next = secret();
    assert.equal((await call('auth/email/recovery', { ticket: await ticketFor(r.email, 'auth/email/recovery/code'), password: next })).status, 204);
    assert.equal((await call('auth/me', undefined, { token: r.token, method: 'GET' })).status, 401);
    assert.equal((await call('auth/login', { phone: r.phone, password: r.password })).status, 401);
    const token = (await call('auth/login', { phone: r.phone, password: next })).body.accessToken; assert.ok(token);
    // Deleting the account takes the email with it.
    assert.equal((await call('auth/account/deletion', { password: next, confirm: 'DELETE' }, { token })).status, 204);
    assert.equal(await L.db.user.count({ where: { email: r.email } }) + await L.db.emailChallenge.count({ where: { email: r.email } }) + await L.db.joinRequest.count({ where: { OR: [{ email: r.email }, { phone: r.phone }] } }), 0);
    const staff = newEmail(); await L.db.user.update({ where: { id: L.support.id }, data: { email: staff } });
    await call('auth/email/recovery/code', { email: staff }); await new Promise(done => setTimeout(done, 150)); assert.equal(fakeInbox.filter(m => m.to === staff).length, 0);
  });
});
