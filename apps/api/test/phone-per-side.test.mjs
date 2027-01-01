import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { fakeInbox } from '../dist/identity/email.js';
import { hashPassword } from '../dist/identity/password.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// One phone number, like one email, may hold a customer account and a Rider account (owner, 18 December 2026).
const names = ['EMAIL_PROVIDER', 'EMAIL_DAILY_LIMIT', 'CUSTOMER_STAFF_ONBOARDING'], saved = {};
let L, base, address = 0;
const secret = () => 'Nile' + randomBytes(6).toString('hex'), newPhone = () => '010' + String(randomBytes(4).readUInt32BE() % 1e8).padStart(8, '0'), newEmail = () => `both.${randomBytes(6).toString('hex')}@example.test`;
async function call(path, body, { token, method = 'POST' } = {}) {
  const r = await fetch(`${base}/api/${path}`, { method, headers: { 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID(), 'X-Forwarded-For': `198.51.${address >> 8 & 255}.${address++ & 255}`, ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const raw = await r.text(); return { status: r.status, body: raw ? JSON.parse(raw) : null };
}
const inbox = async (to, count) => { for (let i = 0; i < 50 && fakeInbox.filter(m => m.to === to).length < count; i++) await new Promise(r => setTimeout(r, 20)); return fakeInbox.filter(m => m.to === to); };
const later = email => L.db.$executeRaw`UPDATE "EmailChallenge" SET "createdAt" = "createdAt" - interval '2 minutes' WHERE email = ${email}`;
async function ticketFor(email, path, extra = {}) {
  await later(email);
  const before = fakeInbox.filter(m => m.to === email).length, sent = await call(path, { email, ...extra }); assert.equal(sent.status, 200, JSON.stringify(sent));
  const code = /\d{6}/.exec((await inbox(email, before + 1)).at(-1).subject)[0];
  return (await call('auth/email/verify', { challengeId: sent.body.challengeId, code })).body.ticket;
}
const roleOf = async token => (await call('auth/me', undefined, { token, method: 'GET' })).body.role;
const login = (phone, password, role) => call('auth/login', { phone, password, ...(role ? { role } : {}) });
/** A Rider and a customer who signed up with the same phone and email, each with their own password. */
async function both() {
  const email = newEmail(), phone = newPhone(), rider = secret(), customer = secret();
  const r = await call('auth/rider/sign-up', { ticket: await ticketFor(email, 'auth/rider/sign-up/code'), displayName: 'كابتن تجريبي', phone, regionId: L.region.id, vehicleType: 'MOTORCYCLE', password: rider });
  assert.equal(r.status, 201, JSON.stringify(r));
  const c = await call('auth/customer/sign-up', { ticket: await ticketFor(email, 'auth/customer/sign-up/code'), displayName: 'كابتن بيطلب', phone, password: customer });
  assert.equal(c.status, 201, 'the Rider orders as a customer with the same number and email');
  return { email, phone: `+2${phone}`, rider, customer };
}

describe('One phone number holds a customer and a Rider account', { concurrency: false }, () => {
  before(async () => {
    for (const n of names) { saved[n] = process.env[n]; delete process.env[n]; }
    process.env.EMAIL_PROVIDER = 'fake';
    L = await openRecoveryLab({ vendors: 1 }); L.app.set('trust proxy', 'loopback'); base = await L.app.getUrl();
    await L.db.attemptCounter.deleteMany({ where: { scope: { startsWith: 'email:' } } });
  }, { timeout: 180_000 });
  after(async () => { await L?.close(); for (const n of names) if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; });

  it('signs each app in to its own account, and an app that does not say goes by the password', async () => {
    const p = await both();
    assert.equal(await roleOf((await login(p.phone, p.customer, 'CUSTOMER')).body.accessToken), 'CUSTOMER');
    assert.equal(await roleOf((await login(p.phone, p.rider, 'RIDER')).body.accessToken), 'RIDER');
    for (const [password, role] of [[p.rider, 'CUSTOMER'], [p.customer, 'RIDER']]) {
      const other = await login(p.phone, password, role);
      assert.equal(other.status, 401, 'the password of one account does not open the other'); assert.equal(other.body.message, 'This password opens your account in the other app');
      assert.equal((await login(p.phone, secret(), role)).body.message, 'Invalid credentials', 'and a wrong one learns nothing');
    }
    assert.equal(await roleOf((await login(p.phone, p.customer)).body.accessToken), 'CUSTOMER', 'an older app: the password says which');
    assert.equal(await roleOf((await login(p.phone, p.rider)).body.accessToken), 'RIDER');
    assert.equal((await login(p.phone, p.rider, 'ADMIN')).status, 400);
    // The same password on both: without a side, the account that is not a customer's (the portal never serves customers).
    const same = secret(), hash = await hashPassword(same);
    await L.db.user.updateMany({ where: { phone: p.phone }, data: { passwordHash: hash } });
    assert.equal(await roleOf((await login(p.phone, same)).body.accessToken), 'RIDER');
    assert.equal(await roleOf((await login(p.phone, same, 'CUSTOMER')).body.accessToken), 'CUSTOMER');
  });

  it('still one account per side, in the API and in the database', async () => {
    const p = await both(), local = p.phone.replace('+2', '');
    assert.equal((await call('auth/customer/sign-up', { ticket: await ticketFor(newEmail(), 'auth/customer/sign-up/code'), displayName: 'x', phone: local, password: secret() })).status, 409);
    assert.equal((await call('auth/rider/sign-up', { ticket: await ticketFor(newEmail(), 'auth/rider/sign-up/code'), displayName: 'x', phone: local, regionId: L.region.id, vehicleType: 'MOTORCYCLE', password: secret() })).status, 409);
    for (const role of ['CUSTOMER', 'MERCHANT', 'SUPPORT'])
      await assert.rejects(L.db.user.create({ data: { phone: p.phone, displayName: 'x', role, passwordHash: 'NO_LOGIN_SYNTHETIC' } }), /Unique constraint/, role);
    assert.equal(await L.db.user.count({ where: { phone: p.phone } }), 2);
  });

  it('a forgotten password comes back by email for the account the app is, and leaves the other alone', async () => {
    const p = await both(), next = secret();
    const ticket = await ticketFor(p.email, 'auth/email/recovery/code', { role: 'RIDER' });
    assert.equal((await call('auth/email/recovery', { ticket, password: next, role: 'RIDER' })).status, 204);
    assert.equal(await roleOf((await login(p.phone, next, 'RIDER')).body.accessToken), 'RIDER');
    assert.equal((await login(p.phone, p.rider, 'RIDER')).status, 401, 'the old Rider password is gone');
    assert.equal(await roleOf((await login(p.phone, p.customer, 'CUSTOMER')).body.accessToken), 'CUSTOMER', 'the customer password is untouched');
  });

  it('a phone recovery code changes only the account whose email received it, never the other one on the number', async () => {
    const codeFor = async (phone, role, to) => { await L.db.identityChallenge.updateMany({ where: { phone }, data: { createdAt: new Date(Date.now() - 2 * 60_000) } });
      const n = fakeInbox.filter(m => m.to === to).length, sent = await call('auth/recovery/code', { phone, ...(role ? { role } : {}) }); assert.equal(sent.status, 200, JSON.stringify(sent));
      return (await call('auth/code/verify', { challengeId: sent.body.challengeId, code: /\d{6}/.exec((await inbox(to, n + 1)).at(-1).subject)[0] })).body.ticket; };
    for (const role of ['RIDER', 'MERCHANT']) {
      const phone = newPhone(), full = `+2${phone}`, own = secret() + 'long-enough', ownEmail = newEmail(), customerEmail = newEmail(), customerPass = secret(), changed = secret() + 'long-enough';
      const owner = await L.db.user.create({ data: { phone: full, displayName: 'Owner', role, email: ownEmail, passwordHash: await hashPassword(own) } });
      assert.equal((await call('auth/customer/sign-up', { ticket: await ticketFor(customerEmail, 'auth/customer/sign-up/code'), displayName: 'x', phone, password: customerPass })).status, 201);
      const refused = await call('auth/recovery', { ticket: await codeFor(full, 'CUSTOMER', customerEmail), password: changed, role: 'RIDER' });
      assert.equal(refused.status, 409, `${role}: the other side of the number is refused`);
      // An app that does not say a side changes the account the code went to.
      assert.equal((await call('auth/recovery', { ticket: await codeFor(full, 'CUSTOMER', customerEmail), password: changed })).status, 204);
      assert.equal((await login(full, changed, 'RIDER')).status, 401, `${role}: the customer account's code leaves this one alone`);
      assert.equal(await roleOf((await login(full, changed, 'CUSTOMER')).body.accessToken), 'CUSTOMER');
      assert.equal(await roleOf((await login(full, own, 'RIDER')).body.accessToken), role, `${role}: the owner's password still works`);
      // The owner still gets back in with a code to their own email, and the customer account is left alone.
      const next = secret() + 'long-enough';
      assert.equal((await call('auth/recovery', { ticket: await codeFor(full, null, ownEmail), password: next })).status, 204);
      assert.equal(await roleOf((await login(full, next, 'RIDER')).body.accessToken), role);
      assert.equal(await roleOf((await login(full, changed, 'CUSTOMER')).body.accessToken), 'CUSTOMER');
      assert.equal(await L.db.auditLog.count({ where: { actorId: owner.id, action: 'PASSWORD_RECOVERED' } }), 1);
    }
  });

  it('the app of the other side is told so, instead of a code that fails at the last step or "wrong password"', async () => {
    // Staging, 21 December 2026: a customer reset their password, then tried it in the Rider app.
    const email = newEmail(), phone = newPhone(), old = secret(), next = secret();
    assert.equal((await call('auth/customer/sign-up', { ticket: await ticketFor(email, 'auth/customer/sign-up/code'), displayName: 'نهى', phone, password: old })).status, 201);
    await later(email); const before = fakeInbox.filter(m => m.to === email).length;
    const asked = await call('auth/email/recovery/code', { email, role: 'RIDER' });
    assert.equal(asked.status, 200); assert.deepEqual(Object.keys(asked.body).sort(), ['challengeId', 'expiresAt', 'resendAt'], 'the answer tells nothing');
    const note = (await inbox(email, before + 1)).at(-1);
    assert.match(note.subject, /حساب عميل/); assert.doesNotMatch(note.subject + note.text, /\d{6}/, 'no code that would be refused later');
    const ticket = await ticketFor(email, 'auth/email/recovery/code', { role: 'CUSTOMER' });
    assert.equal((await call('auth/email/recovery', { ticket, password: next, role: 'CUSTOMER' })).status, 204);
    const wrongApp = await login(`+2${phone}`, next, 'RIDER');
    assert.equal(wrongApp.status, 401); assert.equal(wrongApp.body.message, 'This account belongs to the other app');
    assert.equal((await login(`+2${phone}`, old, 'RIDER')).body.message, 'Invalid credentials', 'only the right password learns that');
    assert.equal(await roleOf((await login(`+2${phone}`, next, 'CUSTOMER')).body.accessToken), 'CUSTOMER');
  });

  it('an account that cannot come back from the app is told to call, not to sign up again', async () => {
    // The Rider account is closed and the customer account works: «make a new Rider account» would only be refused.
    const p = await both(); await L.db.user.updateMany({ where: { phone: p.phone, role: 'RIDER' }, data: { isActive: false } });
    await later(p.email); const count = fakeInbox.filter(m => m.to === p.email).length;
    assert.equal((await call('auth/email/recovery/code', { email: p.email, role: 'RIDER' })).status, 200);
    const note = (await inbox(p.email, count + 1)).at(-1); assert.match(note.text, /كلّم إدارة طيارك/); assert.doesNotMatch(note.subject + note.text, /\d{6}|حساب مندوب جديد|سجّل حساب مندوب/);
  });

  it('a phone typed as +20 010… is the same phone as 010…', async () => {
    const phone = newPhone(), password = secret();
    assert.equal((await call('auth/customer/sign-up', { ticket: await ticketFor(newEmail(), 'auth/customer/sign-up/code'), displayName: 'نهى', phone: `+20 ${phone}`, password })).status, 201);
    assert.equal(await roleOf((await login(`+2${phone}`, password, 'CUSTOMER')).body.accessToken), 'CUSTOMER');
    // The apps before 23 December 2026 send it as typed, at every step.
    const session = (await login(`+20${phone}`, password, 'CUSTOMER')).body.accessToken; assert.equal(await roleOf(session), 'CUSTOMER');
    const next = newPhone(), email = (await L.db.user.findFirstOrThrow({ where: { phone: `+2${phone}` } })).email; await L.db.$executeRaw`UPDATE "IdentityChallenge" SET "createdAt" = "createdAt" - interval '2 minutes'`;
    const count = fakeInbox.filter(m => m.to === email).length, sent = await call('auth/phone/code', { phone: `+20${next}`, password }, { token: session }); assert.equal(sent.status, 200, JSON.stringify(sent));
    const code = /\d{6}/.exec((await inbox(email, count + 1)).at(-1).subject)[0], ticket = (await call('auth/code/verify', { challengeId: sent.body.challengeId, code })).body.ticket;
    const moved = await call('auth/phone', { ticket }, { token: session }); assert.ok(moved.status < 300, JSON.stringify(moved));
    assert.equal(await roleOf((await login(`+2${next}`, password, 'CUSTOMER')).body.accessToken), 'CUSTOMER', 'the new number is stored without the extra 0');
  });

  it('the migration puts a phone stored with the extra 0 right, unless the right one is taken', async () => {
    const sql = readFileSync(new URL('../prisma/migrations/20261223140000_phone_extra_zero/migration.sql', import.meta.url), 'utf8');
    const add = (phone, role = 'CUSTOMER') => L.db.user.create({ data: { phone, displayName: 'x', role, passwordHash: 'NO_LOGIN_SYNTHETIC' } }), now = async row => (await L.db.user.findUniqueOrThrow({ where: { id: row.id } })).phone;
    const [alone, twice, side, landline] = Array.from({ length: 4 }, newPhone);
    const old = await add(`+20${alone}`), right = await add(`+2${twice}`), second = await add(`+20${twice}`), rider = await add(`+2${side}`, 'RIDER'), customer = await add(`+20${side}`), other = await add(`+2002${landline.slice(2)}`);
    for (let i = 0; i < 2; i++) await L.db.$executeRawUnsafe(sql);
    assert.equal(await now(old), `+2${alone}`);
    assert.deepEqual([await now(right), await now(second)], [`+2${twice}`, `+20${twice}`], 'two customers: staff decide');
    assert.deepEqual([await now(rider), await now(customer)], [`+2${side}`, `+2${side}`], 'one of each side may share it');
    assert.equal(await now(other), `+2002${landline.slice(2)}`, 'only Egyptian mobiles');
  });

  it('a password pasted with a space at the end is refused instead of saved', async () => {
    const email = newEmail(), ticket = await ticketFor(email, 'auth/customer/sign-up/code'), body = { ticket, displayName: 'نهى', phone: newPhone() };
    for (const password of [`${secret()} `, ` ${secret()}`, `${secret()}\u00a0`]) assert.equal((await call('auth/customer/sign-up', { ...body, password })).status, 400);
    assert.equal((await call('auth/customer/sign-up', { ...body, password: 'three plain words 7' })).status, 201, 'spaces inside are fine');
  });

  it('says when the limit is the hour and not the minute', async () => {
    const email = newEmail(); let last;
    for (let i = 0; i < 6; i++) { await later(email); last = await call('auth/customer/sign-up/code', { email }); if (i < 5) assert.equal(last.status, 200); }
    assert.equal(last.status, 429); assert.match(last.body.message, /this hour/);
  });

  it('an email code never opens a staff or shop account that shares the address with a customer', async () => {
    for (const role of ['MERCHANT', 'SUPPORT']) {
      const email = newEmail(), phone = newPhone();
      assert.equal((await call('auth/customer/sign-up', { ticket: await ticketFor(email, 'auth/customer/sign-up/code'), displayName: 'x', phone, password: secret() })).status, 201);
      const staff = await L.db.user.create({ data: { phone: `+2${newPhone()}`, email, displayName: 'x', role, passwordHash: 'NO_LOGIN_SYNTHETIC' } });
      const ticket = await ticketFor(email, 'auth/email/recovery/code', { role: 'CUSTOMER' });
      assert.equal((await call('auth/email/recovery', { ticket, password: 'a long enough phrase 7', role: 'RIDER' })).status, 409, role);
      assert.equal((await L.db.user.findUniqueOrThrow({ where: { id: staff.id } })).passwordHash, 'NO_LOGIN_SYNTHETIC');
    }
  });

  it('a new password signs in at once and names the phone the account signs in with', async () => {
    const p = await both(), next = secret(), ticket = await ticketFor(p.email, 'auth/email/recovery/code', { role: 'RIDER' });
    const weak = await call('auth/email/recovery', { ticket, password: 'mohamed2024', role: 'RIDER', signIn: true });
    assert.equal(weak.status, 400); assert.match(weak.body.message, /too easy/);
    const back = await call('auth/email/recovery', { ticket, password: next, role: 'RIDER', signIn: true, keepSignedIn: true });
    assert.equal(back.status, 200, JSON.stringify(back)); assert.equal(back.body.phone, p.phone); assert.match(back.body.refreshToken, /^[\w-]{43}$/);
    assert.equal(await roleOf(back.body.accessToken), 'RIDER');
    assert.equal((await call('auth/email/recovery', { ticket, password: next, role: 'RIDER', signIn: true })).status, 400, 'one ticket, once');
  });

  it('a person whose number is not the one they remember signs in with the email that received the code', async () => {
    const p = await both(), next = secret(), byEmail = (email, password, role) => call('auth/login', { email, password, role });
    const ticket = await ticketFor(p.email, 'auth/email/recovery/code', { role: 'CUSTOMER' }), before = fakeInbox.filter(m => m.to === p.email).length;
    assert.equal((await call('auth/email/recovery', { ticket, password: next, role: 'CUSTOMER' })).status, 204);
    // The mail names the account and the number, for the apps that do not show it.
    const note = (await inbox(p.email, before + 1)).at(-1);
    assert.match(note.subject, /كلمة المرور اتغيرت/); assert.match(note.text, /حساب العميل/); assert.ok(note.text.includes(p.phone.replace('+2', ''))); assert.ok(!note.text.includes(next));
    assert.equal((await login(`+2${newPhone()}`, next, 'CUSTOMER')).status, 401, 'another number');
    assert.equal(await roleOf((await byEmail(p.email.toUpperCase(), next, 'CUSTOMER')).body.accessToken), 'CUSTOMER');
    // The email holds both accounts: each keeps its own password, and the app says which one it means.
    assert.equal((await byEmail(p.email, next, 'RIDER')).body.message, 'This password opens your account in the other app');
    assert.equal(await roleOf((await byEmail(p.email, p.rider, 'RIDER')).body.accessToken), 'RIDER');
    assert.equal((await byEmail(p.email, p.customer, 'CUSTOMER')).body.message, 'Invalid credentials', 'the old password is gone');
    assert.equal((await byEmail(newEmail(), next, 'CUSTOMER')).body.message, 'Invalid credentials', 'nothing tells whether an email has an account');
    assert.equal((await call('auth/login', { email: p.email, password: next })).status, 400, 'an email needs the app to say its side');
    assert.equal((await call('auth/login', { email: p.email, phone: p.phone, password: next, role: 'CUSTOMER' })).status, 400);
  });

  it('a shop or staff email never signs in, and guesses on an email are limited like guesses on a number', async () => {
    for (const role of ['MERCHANT', 'SUPPORT']) {
      const email = newEmail(), own = secret() + 'long-enough'; await L.db.user.create({ data: { phone: `+2${newPhone()}`, email, displayName: 'x', role, passwordHash: await hashPassword(own) } });
      for (const side of ['RIDER', 'CUSTOMER']) assert.equal((await call('auth/login', { email, password: own, role: side })).body.message, 'Invalid credentials', role);
    }
    const p = await both(); const answers = [];
    for (let i = 0; i < 12; i++) answers.push((await call('auth/login', { email: p.email, password: 'wrong wrong 7', role: 'CUSTOMER' })).status);
    assert.equal(answers[0], 401); assert.equal(answers.at(-1), 429);
  });

  it('guesses on one Gmail mailbox count together, whichever way its dots are written', async () => {
    const box = 'mail' + randomBytes(5).toString('hex'), written = n => `${box.slice(0, n + 1)}.${box.slice(n + 1)}@gmail.com`, answers = [];
    for (let i = 0; i < 12; i++) answers.push((await call('auth/login', { email: written(i), password: 'wrong wrong 7', role: 'CUSTOMER' })).status);
    assert.deepEqual([answers[0], answers.at(-1)], [401, 429]);
    // Any other mail service may tell them apart, and so does the count.
    for (let i = 0; i < 12; i++) assert.equal((await call('auth/login', { email: written(i).replace('gmail.com', 'example.test'), password: 'wrong wrong 7', role: 'CUSTOMER' })).status, 401);
  });

  it('a new password starts the day of guesses again on the number and on the mailbox, whichever way it was set', async () => {
    const box = 'day' + randomBytes(5).toString('hex'), email = `${box.slice(0, 5)}.${box.slice(5)}@gmail.com`, phone = newPhone(), first = secret();
    assert.equal((await call('auth/rider/sign-up', { ticket: await ticketFor(email, 'auth/rider/sign-up/code'), displayName: 'كابتن تجريبي', phone, regionId: L.region.id, vehicleType: 'MOTORCYCLE', password: first })).status, 201);
    const rider = await L.db.user.findFirstOrThrow({ where: { phone: `+2${phone}` } }), boss = await L.user('SUPER_ADMIN');
    const full = async () => { for (const name of [rider.phone, `${box}@gmail.com`]) { const keyHash = createHash('sha256').update(`login:phone-day\u0000${name}`).digest('hex'); await L.db.$executeRaw`INSERT INTO "AttemptCounter" ("scope", "keyHash", "count", "until") VALUES ('login:phone-day', ${keyHash}, 50, clock_timestamp() + interval '20 hours') ON CONFLICT ("scope", "keyHash") DO UPDATE SET "count" = 50, "until" = EXCLUDED."until"`; } };
    const ways = async password => [(await login(rider.phone, password, 'RIDER')).status, (await call('auth/login', { email, password, role: 'RIDER' })).status];
    await full(); assert.deepEqual(await ways(first), [429, 429]);
    // Staff's setup code.
    const setup = await L.api(boss, `/admin/users/${rider.id}/setup-code`, 'POST', { reason: 'Synthetic: new password' }), second = secret(); assert.equal(setup.status, 200, JSON.stringify(setup.body));
    assert.equal((await call('auth/activate', { phone: rider.phone, code: setup.body.setupCode, password: second })).status, 204);
    assert.deepEqual(await ways(second), [200, 200]);
    // A code by email, asked for by the mailbox and by the phone number.
    await full(); const third = secret();
    assert.equal((await call('auth/email/recovery', { ticket: await ticketFor(email, 'auth/email/recovery/code', { role: 'RIDER' }), password: third, role: 'RIDER' })).status, 204);
    assert.deepEqual(await ways(third), [200, 200]);
    await full(); const before = fakeInbox.filter(m => m.to === email).length, fourth = secret(), sent = await call('auth/recovery/code', { phone: rider.phone, role: 'RIDER' }); assert.equal(sent.status, 200, JSON.stringify(sent));
    const checked = await call('auth/code/verify', { challengeId: sent.body.challengeId, code: /\d{6}/.exec((await inbox(email, before + 1)).at(-1).subject)[0] });
    assert.equal((await call('auth/recovery', { ticket: checked.body.ticket, password: fourth })).status, 204);
    assert.deepEqual(await ways(fourth), [200, 200]);
  });

  it('deleting on the web asks which account when one password opens both, and removes only that one', async () => {
    const p = await both(), same = secret(), hash = await hashPassword(same), local = p.phone.replace('+2', '');
    await L.db.user.updateMany({ where: { phone: p.phone }, data: { passwordHash: hash } });
    assert.equal((await call('auth/account/deletion-by-password', { phone: p.phone, password: same, confirm: 'DELETE' })).status, 409);
    assert.equal((await call('auth/account/deletion-by-password', { phone: p.phone, password: same, role: 'CUSTOMER', confirm: 'DELETE' })).status, 204);
    assert.equal((await login(p.phone, same, 'CUSTOMER')).body.message, 'This account belongs to the other app', 'only the Rider account is left on the number');
    assert.equal(await roleOf((await login(p.phone, same, 'RIDER')).body.accessToken), 'RIDER', 'the Rider account stays');
    // The number is free on the customer side again.
    assert.equal((await call('auth/customer/sign-up', { ticket: await ticketFor(newEmail(), 'auth/customer/sign-up/code'), displayName: 'x', phone: local, password: secret() })).status, 201);
  });

  it('deleting one account leaves the codes of the other account on the number and email alone', async () => {
    const p = await both(), next = secret(), boss = await L.user('SUPER_ADMIN');
    const rider = await L.db.user.findFirstOrThrow({ where: { phone: p.phone, role: 'RIDER' } });
    const setup = await L.api(boss, `/admin/users/${rider.id}/setup-code`, 'POST', { reason: 'Synthetic: first password' }); assert.equal(setup.status, 200, JSON.stringify(setup.body));
    const ticket = await ticketFor(p.email, 'auth/email/recovery/code', { role: 'RIDER' });
    // Codes of the customer account itself go with it.
    await later(p.email); assert.equal((await call('auth/recovery/code', { phone: p.phone, role: 'CUSTOMER' })).status, 200);
    const customer = await L.db.user.findFirstOrThrow({ where: { phone: p.phone, role: 'CUSTOMER' } });
    assert.equal(await L.db.identityChallenge.count({ where: { forUserId: customer.id } }), 1);
    assert.equal((await call('auth/account/deletion-by-password', { phone: p.phone, password: p.customer, role: 'CUSTOMER', confirm: 'DELETE' })).status, 204);
    assert.equal(await L.db.identityChallenge.count({ where: { OR: [{ forUserId: customer.id }, { userId: customer.id }] } }), 0);
    assert.equal((await call('auth/activate', { phone: p.phone, code: setup.body.setupCode, password: next })).status, 204, "the Rider's setup code still works");
    const last = secret();
    assert.equal((await call('auth/email/recovery', { ticket, password: last, role: 'RIDER' })).status, 204, 'and so does the code by email');
    assert.equal(await roleOf((await login(p.phone, last, 'RIDER')).body.accessToken), 'RIDER');
    // With nobody else on them, the number and the email leave no codes behind.
    assert.equal((await call('auth/account/deletion-by-password', { phone: p.phone, password: last, role: 'RIDER', confirm: 'DELETE' })).status, 204);
    assert.equal(await L.db.identityChallenge.count({ where: { phone: p.phone } }) + await L.db.emailChallenge.count({ where: { email: p.email } }), 0);
  });

  it('staff may make a customer account on a Rider\'s number, and each setup code opens its own account', async () => {
    process.env.CUSTOMER_STAFF_ONBOARDING = 'true';
    const boss = await L.user('SUPER_ADMIN'), phone = `+2${newPhone()}`;
    const rider = await L.db.user.create({ data: { phone, displayName: 'Synthetic Rider', role: 'RIDER', passwordHash: 'NO_LOGIN_SYNTHETIC', regions: { create: { regionId: L.region.id } }, rider: { create: { regionId: L.region.id, vehicleType: 'MOTORCYCLE', status: 'INACTIVE' } } } });
    const made = await L.api(boss, '/admin/users/customers', 'POST', { phone, displayName: 'Synthetic customer', reason: 'Synthetic: Rider also orders' });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    assert.equal((await L.api(boss, '/admin/users/customers', 'POST', { phone, displayName: 'Again', reason: 'Synthetic' })).status, 409, 'one customer per number');
    const riderCode = await L.api(boss, `/admin/users/${rider.id}/setup-code`, 'POST', { reason: 'Synthetic: first password' });
    assert.equal(riderCode.status, 200, JSON.stringify(riderCode.body));
    const forCustomer = secret(), forRider = secret();
    assert.equal((await call('auth/activate', { phone, code: made.body.setupCode, password: forCustomer })).status, 204);
    assert.equal((await call('auth/activate', { phone, code: riderCode.body.setupCode, password: forRider })).status, 204);
    assert.equal(await roleOf((await login(phone, forCustomer, 'CUSTOMER')).body.accessToken), 'CUSTOMER');
    assert.equal(await roleOf((await login(phone, forRider, 'RIDER')).body.accessToken), 'RIDER');
  });
});
