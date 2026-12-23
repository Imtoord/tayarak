import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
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
    assert.equal((await login(p.phone, p.rider, 'CUSTOMER')).status, 401, "the Rider's password does not open the customer account");
    assert.equal((await login(p.phone, p.customer, 'RIDER')).status, 401);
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
      const phone = newPhone(), full = `+2${phone}`, own = secret() + 'long-enough', ownEmail = newEmail(), stranger = newEmail(), strangerPass = secret(), stolen = secret() + 'long-enough';
      const owner = await L.db.user.create({ data: { phone: full, displayName: 'Owner', role, email: ownEmail, passwordHash: await hashPassword(own) } });
      assert.equal((await call('auth/customer/sign-up', { ticket: await ticketFor(stranger, 'auth/customer/sign-up/code'), displayName: 'x', phone, password: strangerPass })).status, 201);
      const refused = await call('auth/recovery', { ticket: await codeFor(full, 'CUSTOMER', stranger), password: stolen, role: 'RIDER' });
      assert.equal(refused.status, 409, `${role}: the other side of the number is refused`);
      // An app that does not say a side changes the account the code went to.
      assert.equal((await call('auth/recovery', { ticket: await codeFor(full, 'CUSTOMER', stranger), password: stolen })).status, 204);
      assert.equal((await login(full, stolen, 'RIDER')).status, 401, `${role}: a stranger's code leaves this account alone`);
      assert.equal(await roleOf((await login(full, stolen, 'CUSTOMER')).body.accessToken), 'CUSTOMER');
      assert.equal(await roleOf((await login(full, own, 'RIDER')).body.accessToken), role, `${role}: the owner's password still works`);
      // The owner still gets back in with a code to their own email, and the customer account is left alone.
      const next = secret() + 'long-enough';
      assert.equal((await call('auth/recovery', { ticket: await codeFor(full, null, ownEmail), password: next })).status, 204);
      assert.equal(await roleOf((await login(full, next, 'RIDER')).body.accessToken), role);
      assert.equal(await roleOf((await login(full, stolen, 'CUSTOMER')).body.accessToken), 'CUSTOMER');
      assert.equal(await L.db.auditLog.count({ where: { actorId: owner.id, action: 'PASSWORD_RECOVERED' } }), 1);
    }
  });

  it('deleting on the web asks which account when one password opens both, and removes only that one', async () => {
    const p = await both(), same = secret(), hash = await hashPassword(same), local = p.phone.replace('+2', '');
    await L.db.user.updateMany({ where: { phone: p.phone }, data: { passwordHash: hash } });
    assert.equal((await call('auth/account/deletion-by-password', { phone: p.phone, password: same, confirm: 'DELETE' })).status, 409);
    assert.equal((await call('auth/account/deletion-by-password', { phone: p.phone, password: same, role: 'CUSTOMER', confirm: 'DELETE' })).status, 204);
    assert.equal((await login(p.phone, same, 'CUSTOMER')).status, 401);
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
