import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { fakeInbox } from '../dist/identity/email.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

let L, S, P, base, address = 0, other;
const names = ['EMAIL_PROVIDER', 'EMAIL_DAILY_LIMIT', 'IDENTITY_MFA_KEY', 'IDENTITY_STAFF_MFA_REQUIRED'], saved = {};
const secret = () => randomBytes(12).toString('hex'), newPhone = () => '+2010' + String(randomBytes(5).readUIntBE(0, 5) % 1e8).padStart(8, '0');
/** Every call comes from a new address unless one is given, so each limit is tested on its own. */
async function call(path, body, { token, method = 'POST', ip, key = randomUUID() } = {}) {
  const r = await fetch(`${base}/api/${path}`, { method, headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key, 'X-Forwarded-For': ip ?? `203.0.${address >> 8 & 255}.${address++ & 255}`, ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const raw = await r.text(); return { status: r.status, body: raw ? JSON.parse(raw) : null };
}
const yes = async promise => { const r = await promise; assert.ok([200, 201, 204].includes(r.status), JSON.stringify(r)); return r.body; };
const later = (phone, minutes = 2) => L.db.$executeRaw`UPDATE "IdentityChallenge" SET "createdAt"="createdAt"-make_interval(mins=>${minutes}::int) WHERE phone=${phone}`;
// No SMS (owner, 18 December 2026): a phone account's codes go to the email on that account; here, the fake inbox.
const emailOf = phone => `p${phone.replace(/\D/g, '')}@example.test`, mails = to => fakeInbox.filter(m => m.to === to);
async function codeTo(to, before) {
  for (let i = 0; i < 50 && mails(to).length <= before; i++) await new Promise(r => setTimeout(r, 20));
  return mails(to).length > before ? /\d{6}/.exec(mails(to).at(-1).subject)[0] : null;
}
/** Asks for a phone code; `code` is what reached `to` (null when nothing did). */
async function codeCall(path, body, options, to) { const before = mails(to).length, r = await call(path, body, options); if (r.status === 200) r.body.code = await codeTo(to, before); return r; }
const verified = async (kind, phone, options, to = emailOf(phone)) => { const sent = await yes(codeCall(`${kind}/code`, { phone, ...(options?.password ? { password: options.password } : {}) }, options, to)); return (await yes(call('auth/code/verify', { challengeId: sent.challengeId, code: sent.code }))).ticket; };
async function emailTicket(email) { const before = mails(email).length, sent = await yes(call('auth/customer/sign-up/code', { email })); return (await yes(call('auth/email/verify', { challengeId: sent.challengeId, code: await codeTo(email, before) }))).ticket; }
const signUp = async (phone = newPhone(), password = secret(), displayName = 'عميل جديد') => { const email = emailOf(phone), token = (await yes(call('auth/customer/sign-up', { ticket: await emailTicket(email), displayName, phone: '0' + phone.slice(3), password }))).accessToken; return { phone, password, token, email }; };
const login = (phone, password, options) => call('auth/login', { phone, password }, options);
const row = phone => L.db.user.findFirstOrThrow({ where: { phone } });
const base32 = text => { let bits = ''; for (const c of text) bits += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0'); return Buffer.from(bits.match(/.{8}/g).map(b => parseInt(b, 2))); };
const codeAt = (key, offset = 0) => S.totp(base32(key), S.totpStep() + offset);
/** A staff account with a real password, and optionally with its second step. */
/** Runs `work` while staff are asked for an authenticator code too; without it they sign in with the password alone. */
async function staffCodes(work) { process.env.IDENTITY_STAFF_MFA_REQUIRED = 'true'; try { return await work(); } finally { process.env.IDENTITY_STAFF_MFA_REQUIRED = 'false'; } }
async function person(role, { mfa = false } = {}) {
  const user = await L.user(role), password = secret(), phone = newPhone(); await L.db.user.update({ where: { id: user.id }, data: { phone, passwordHash: await P.hashPassword(password) } });
  if (role !== 'MERCHANT') await L.db.regionMembership.create({ data: { userId: user.id, regionId: L.region.id } });
  const token = (await yes(login(phone, password))).accessToken, result = { ...user, phone, password, token };
  if (mfa) { const started = await yes(call('auth/mfa/start', { password }, { token })); Object.assign(result, { key: started.secret, uri: started.uri }, await yes(call('auth/mfa/confirm', { code: codeAt(started.secret) }, { token }))); await L.db.userMfa.update({ where: { userId: user.id }, data: { lastStep: 0 } }); }
  return result;
}

describe('Accounts, email codes for phone accounts, recovery and two-step sign-in', { concurrency: false }, () => {
  before(async () => {
    for (const name of names) saved[name] = process.env[name];
    delete process.env.EMAIL_DAILY_LIMIT;
    Object.assign(process.env, { EMAIL_PROVIDER: 'fake', IDENTITY_MFA_KEY: randomBytes(32).toString('hex'), IDENTITY_STAFF_MFA_REQUIRED: 'false' });
    L = await openRecoveryLab({ vendors: 2 }); S = await import('../dist/identity/secrets.js'); P = await import('../dist/identity/password.js');
    L.app.set('trust proxy', 'loopback'); base = await L.app.getUrl();
    other = await L.db.region.create({ data: { slug: 'accounts-' + randomUUID(), name: 'Synthetic other region' } });
    // Earlier runs on this test database may have used up the shared email limits; they are counted per hour and per day.
    await L.db.attemptCounter.deleteMany({ where: { scope: { startsWith: 'email:' } } });
  }, { timeout: 180_000 });
  after(async () => { await L?.close(); for (const name of names) if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name]; });

  it('computes the published RFC 6238 and RFC 4648 values and never accepts a step twice', () => {
    const key = Buffer.from('12345678901234567890');
    for (const [seconds, code] of [[59, '287082'], [1111111109, '081804'], [1234567890, '005924'], [20000000000, '353130']]) assert.equal(S.totp(key, S.totpStep(seconds * 1000)), code);
    assert.equal(S.base32(Buffer.from('foobar')), 'MZXW6YTBOI'); assert.equal(S.base32(key), 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    const now = 1111111109000, step = S.totpStep(now); assert.equal(S.matchTotp(key, '081804', step - 1, now), step); assert.equal(S.matchTotp(key, '081804', step, now), null); assert.equal(S.matchTotp(key, '08180x', 0, now), null);
    const box = S.seal(key, 'a'); assert.deepEqual(S.unseal(box, 'a'), key); assert.throws(() => S.unseal(box, 'b')); assert.ok(!box.includes(key.toString('base64url')));
  });

  it('has no phone sign-up any more: customers sign up by email, then sign in with their phone', async () => {
    for (const path of ['auth/sign-up/code', 'auth/sign-up']) assert.equal((await call(path, { phone: newPhone() })).status, 404, path);
    const p = await signUp(undefined, undefined, ' نهى '), me = await yes(call('auth/me', undefined, { method: 'GET', token: p.token }));
    assert.deepEqual([me.role, me.phone, me.displayName], ['CUSTOMER', p.phone, 'نهى']);
    assert.equal((await yes(login(p.phone, p.password))).tokenType, 'Bearer');
    await yes(call('cart', { regionId: L.region.id }, { token: p.token }));
  });

  it('limits codes per phone and guesses per code, also in parallel', async () => {
    const { phone, email } = await signUp(), sent = (await yes(codeCall('auth/recovery/code', { phone }, undefined, email))); assert.equal((await call('auth/recovery/code', { phone })).status, 429);
    const wrong = sent.code === '000000' ? '111111' : '000000', guess = code => call('auth/code/verify', { challengeId: sent.challengeId, code });
    assert.deepEqual((await Promise.all(Array.from({ length: 5 }, () => guess(wrong)))).map(r => r.status), Array(5).fill(400));
    assert.equal((await guess(sent.code)).status, 400, 'five wrong guesses end the code'); assert.equal((await L.db.identityChallenge.findUnique({ where: { id: sent.challengeId } })).attempts, 5);
    for (let i = 0; i < 4; i++) { await later(phone); await yes(call('auth/recovery/code', { phone })); } await later(phone); const sixth = await call('auth/recovery/code', { phone }); assert.equal(sixth.status, 429, 'five codes an hour'); assert.match(sixth.body.message, /this hour/);
    const second = await signUp(), old = await yes(codeCall('auth/recovery/code', { phone: second.phone }, undefined, second.email)); await later(second.phone); await yes(call('auth/recovery/code', { phone: second.phone })); assert.equal((await call('auth/code/verify', { challengeId: old.challengeId, code: old.code })).status, 400, 'a new code replaces the old one');
    const third = await signUp(), expired = await yes(codeCall('auth/recovery/code', { phone: third.phone }, undefined, third.email)); await L.db.$executeRaw`UPDATE "IdentityChallenge" SET "createdAt"=now()-interval '20 minutes',"expiresAt"=now()-interval '5 minutes' WHERE id=${expired.challengeId}`; assert.equal((await call('auth/code/verify', { challengeId: expired.challengeId, code: expired.code })).status, 400);
    const ip = '198.51.100.7', many = []; for (let i = 0; i < 22; i++) many.push((await call('auth/code/verify', { challengeId: 'x', code: '1' }, { ip })).status); assert.deepEqual([many[19], many[20]], [400, 429]);
  });

  it('takes the right code again until its ticket is used: the first answer may have been lost on the way', async () => {
    const { phone, email } = await signUp(), sent = await yes(codeCall('auth/recovery/code', { phone }, undefined, email)), check = code => call('auth/code/verify', { challengeId: sent.challengeId, code });
    const lost = await yes(check(sent.code)), got = await yes(check(sent.code)), password = secret();
    assert.equal(got.expiresAt, lost.expiresAt, 'asking again does not make it last longer');
    assert.equal((await call('auth/recovery', { ticket: lost.ticket, password })).status, 400, 'only the newest ticket is good');
    await yes(call('auth/recovery', { ticket: got.ticket, password })); await yes(login(phone, password));
    assert.equal((await check(sent.code)).status, 400, 'used');
    // Wrong guesses still end a code, also one that was already right once.
    await later(phone); const next = await yes(codeCall('auth/recovery/code', { phone }, undefined, email)), guess = code => call('auth/code/verify', { challengeId: next.challengeId, code });
    await yes(guess(next.code)); for (let i = 0; i < 5; i++) assert.equal((await guess(next.code === '000000' ? '111111' : '000000')).status, 400);
    assert.equal((await guess(next.code)).status, 400);
  });

  it('reads a code typed on an Arabic or Persian keyboard', async () => {
    const typed = (code, zero) => code.replace(/\d/g, d => String.fromCharCode(zero + Number(d)));
    for (const zero of [0x660, 0x6f0]) {
      const { phone, email } = await signUp(), sent = await yes(codeCall('auth/recovery/code', { phone }, undefined, email));
      await yes(call('auth/code/verify', { challengeId: sent.challengeId, code: typed(sent.code, zero) }));
      assert.equal(S.codeHash('a', typed(sent.code, zero)), S.codeHash('a', sent.code));
    }
    const shop = await person('MERCHANT', { mfa: true }), first = await yes(login(shop.phone, shop.password));
    await yes(call('auth/login/second-step', { ticket: first.ticket, code: typed(codeAt(shop.key), 0x660) }));
  });

  it('lets an administrator make a customer account with a one-time setup code, only when switched on (F5b)', async () => {
    const admin = await person('ADMIN'), phone = newPhone(), body = { phone, displayName: 'عميل التجربة', reason: 'Pilot customer checked by phone call' };
    assert.equal((await call('admin/users/customers', body, { token: admin.token })).status, 503, 'off by default');
    process.env.CUSTOMER_STAFF_ONBOARDING = 'true';
    try {
      const support = await person('SUPPORT');
      assert.equal((await call('admin/users/customers', body, { token: support.token })).status, 403);
      const made = await yes(call('admin/users/customers', body, { token: admin.token }));
      assert.ok(typeof made.setupCode === 'string' && made.setupCode.length >= 8);
      assert.equal((await call('admin/users/customers', body, { token: admin.token })).status, 409);
      const password = secret();
      await yes(call('auth/activate', { phone, code: made.setupCode, password }));
      const me = await yes(call('auth/me', undefined, { method: 'GET', token: (await yes(login(phone, password))).accessToken }));
      assert.equal(me.role, 'CUSTOMER');
      assert.equal(await L.db.auditLog.count({ where: { entityId: made.id, action: 'CUSTOMER_CREATED_BY_STAFF', actorId: admin.id } }), 1);
      assert.ok(!JSON.stringify(await L.db.mutationReceipt.findMany({ where: { actorId: admin.id } })).includes(made.setupCode));
    } finally { delete process.env.CUSTOMER_STAFF_ONBOARDING; }
  });

  it('lets an administrator of the region list and end every session of an account, with a reason', async () => {
    const admin = await person('ADMIN'), rider = await person('RIDER');
    const second = (await yes(login(rider.phone, rider.password))).accessToken;
    const list = await yes(call(`admin/users/${rider.id}/sessions`, undefined, { method: 'GET', token: admin.token }));
    assert.ok(list.length >= 2, 'at least the two sign-ins of this test');
    assert.ok(list.every(row => !('tokenHash' in row) && !('refreshHash' in row)), 'never a token');
    const support = await person('SUPPORT');
    assert.equal((await call(`admin/users/${rider.id}/sessions`, undefined, { method: 'GET', token: support.token })).status, 403);
    assert.equal((await call(`admin/users/${rider.id}/sessions/revoke`, {}, { token: admin.token })).status, 400, 'a reason is required');
    assert.equal((await call(`admin/users/${admin.id}/sessions/revoke`, { reason: 'self' }, { token: admin.token })).status, 403, 'not on the own account of the admin');
    const done = await yes(call(`admin/users/${rider.id}/sessions/revoke`, { reason: 'Synthetic: phone reported lost' }, { token: admin.token }));
    assert.equal(done.ended, list.length);
    for (const token of [rider.token, second]) assert.equal((await call('auth/me', undefined, { method: 'GET', token })).status, 401);
    assert.equal(await L.db.auditLog.count({ where: { entityId: rider.id, action: 'ACCOUNT_SESSIONS_REVOKED', actorId: admin.id } }), 1);
  });

  it('goes on listing a phone nobody touched for a quarter of an hour: it is still signed in, and can be signed out', async () => {
    const admin = await person('ADMIN'), rider = await person('RIDER'), monthAway = s => new Date(s.expiresAt).getTime() > Date.now() + 29 * 86_400_000;
    const own = async () => (await yes(call('auth/account', undefined, { method: 'GET', token: rider.token }))).sessions, staff = () => yes(call(`admin/users/${rider.id}/sessions`, undefined, { method: 'GET', token: admin.token }));
    const before = [(await own()).length, (await staff()).length];
    const phone = await yes(call('auth/login', { phone: rider.phone, password: rider.password, keepSignedIn: true }));
    await L.db.authSession.updateMany({ where: { tokenHash: P.hashToken(phone.accessToken) }, data: { expiresAt: new Date(Date.now() - 60_000) } });
    for (const [n, list] of [await own(), await staff()].entries()) { assert.equal(list.length, before[n] + 1); assert.equal(list.filter(monthAway).length, 1, 'with the end of the sign-in, not of its last quarter of an hour'); assert.ok(list.every(s => !('refreshExpiresAt' in s) && !('refreshHash' in s))); }
    assert.equal((await yes(call(`admin/users/${rider.id}/sessions/revoke`, { reason: 'Synthetic: phone reported lost' }, { token: admin.token }))).ended, before[1] + 1);
    assert.equal((await call('auth/refresh', { refreshToken: phone.refreshToken })).status, 401);
    assert.equal((await staff()).length, 0);
  });

  it('refuses an easy new password, while an existing one still signs in (SEC-22)', async () => {
    const { newPassword } = await import('../dist/identity/password-policy.js');
    for (const weak of ['aaaaaaaaaaaaaaa', '123456789012345', 'qwertyuiopasdfgh', 'PasswordPassword', 'zero' + String.fromCharCode(0x200b) + 'width-password']) assert.throws(() => newPassword(weak), /easy|invisible|different/, weak);
    assert.throws(() => newPassword('mine-201001234567-x', '+201001234567'), /phone/);
    assert.equal(newPassword('correct horse battery staple'), 'correct horse battery staple');
    const user = await person('RIDER');
    assert.equal((await call('auth/password', { currentPassword: user.password, newPassword: '111111111111111' }, { token: user.token })).status, 400);
    await yes(login(user.phone, user.password));
  });

  it('refuses the phone number in any form and the most common passwords on every path that sets one', async () => {
    const { newPassword, phoneForms } = await import('../dist/identity/password-policy.js');
    assert.deepEqual(phoneForms('+201001234567').sort(), ['001234567', '01001234567', '1001234567', '201001234567']);
    for (const typed of ['201001234567ab', '01001234567x', 'my 0100 123 4567', 'Zz1001234567', 'x-001234567-y']) assert.throws(() => newPassword(typed, '+201001234567'), /phone/, typed);
    for (const easy of ['mohamed2024', 'Zamalek1911!', 'qwerty123', 'P@ssw0rd', '2024ahmed', 'bismillah', 'iloveyou123', '1q2w3e4r5t', 'alahly1907', 'abcd1234']) assert.throws(() => newPassword(easy), /easy/, easy);
    for (const fine of ['correct horse battery staple', 'Nile-boat-7x', 'mohamed walks 2km']) assert.equal(newPassword(fine, '+201001234567'), fine);

    // Sign-up: a refusal leaves the email ticket usable.
    const phone = newPhone(), local = '0' + phone.slice(3), ticket = await emailTicket(emailOf(phone)), join = password => call('auth/customer/sign-up', { ticket, displayName: 'x', phone: local, password });
    const refused = await join(local + 'x'); assert.equal(refused.status, 400); assert.match(refused.body.message, /phone/);
    assert.equal((await join('ab' + phone.slice(-9))).status, 400, 'the last 9 digits');
    const token = (await yes(join('Nile-boat-7x'))).accessToken;
    // Changing the password: the account's own phone.
    assert.match((await call('auth/password', { currentPassword: 'Nile-boat-7x', newPassword: phone.slice(3) + 'Zz' }, { token })).body.message, /phone/, 'the national number');
    assert.equal((await call('auth/password', { currentPassword: 'Nile-boat-7x', newPassword: 'qwerty2026!' }, { token })).status, 400);
    // Recovery: the phone is known from the ticket.
    await later(phone); const again = await verified('auth/recovery', phone);
    assert.match((await call('auth/recovery', { ticket: again, password: phone.slice(1) + '!' })).body.message, /phone/, 'the full number');
    await yes(call('auth/recovery', { ticket: again, password: 'river boats 42' }));
    await yes(login(phone, 'river boats 42'));
    // Activation (already checked): the phone from the request.
    const admin = await person('ADMIN'), riderPhone = newPhone(), made = await yes(call('admin/users', { phone: riderPhone, displayName: 'مندوب', role: 'RIDER', regionIds: [L.region.id], reason: 'Synthetic' }, { token: admin.token }));
    const { setupCode } = await yes(call(`admin/users/${made.id}/setup-code`, { reason: 'New account' }, { token: admin.token }));
    assert.match((await call('auth/activate', { phone: riderPhone, code: setupCode, password: 'long words then ' + '0' + riderPhone.slice(3) })).body.message, /phone/);
  });

  it('answers activation the same for a wrong code and for a password too short for the role', async () => {
    // Staff keep 15, so 8 characters are too short for this role.
    const admin = await person('ADMIN'), riderPhone = newPhone(), made = await yes(call('admin/users', { phone: riderPhone, displayName: 'خدمة عملاء', role: 'SUPPORT', regionIds: [L.region.id], reason: 'Synthetic' }, { token: admin.token }));
    const { setupCode } = await yes(call(`admin/users/${made.id}/setup-code`, { reason: 'New account' }, { token: admin.token }));
    const short = 'Omega' + randomBytes(2).toString('hex').slice(0, 3), wrong = setupCode.startsWith('A') ? 'BBBBB-BBBBB' : 'AAAAA-AAAAA';
    const answers = [await call('auth/activate', { phone: riderPhone, code: setupCode, password: short }), await call('auth/activate', { phone: riderPhone, code: wrong, password: short }), await call('auth/activate', { phone: riderPhone, code: wrong, password: secret() })];
    assert.deepEqual(answers.map(r => r.status), [400, 400, 400]);
    assert.ok(answers.every(r => JSON.stringify(r.body) === JSON.stringify(answers[0].body)), 'a right code with a short password looks like a wrong code');
    // A rule the password breaks by itself is checked before the code is read, so the portal may name it: it says nothing about the code.
    const [right, other] = [await call('auth/activate', { phone: riderPhone, code: setupCode, password: 'aaaaaaaaaaaaaaaa' }), await call('auth/activate', { phone: riderPhone, code: wrong, password: 'aaaaaaaaaaaaaaaa' })];
    assert.equal(right.status, 400); assert.match(right.body.message, /easy|different/); assert.deepEqual(right.body, other.body);
    await yes(call('auth/activate', { phone: riderPhone, code: setupCode, password: secret() }));
  });

  it('limits password guesses per phone across sign-in and web deletion, by the minute and by the day', async () => {
    const victim = await signUp(), wrong = 'not the password 1';
    for (let i = 0; i < 6; i++) assert.equal((await call('auth/account/deletion-by-password', { phone: victim.phone, password: wrong, confirm: 'DELETE' })).status, 401);
    for (let i = 0; i < 4; i++) assert.equal((await login(victim.phone, wrong)).status, 401);
    assert.equal((await call('auth/account/deletion-by-password', { phone: victim.phone, password: victim.password, confirm: 'DELETE' })).status, 429, 'ten a minute, both screens together, from any address');
    assert.equal((await login(victim.phone, victim.password)).status, 429);

    const daily = await signUp(), keyHash = createHash('sha256').update(`login:phone-day\u0000${daily.phone}`).digest('hex');
    await L.db.$executeRaw`INSERT INTO "AttemptCounter" ("scope", "keyHash", "count", "until") VALUES ('login:phone-day', ${keyHash}, 50, clock_timestamp() + interval '20 hours')`;
    const blocked = await login(daily.phone, daily.password); assert.equal(blocked.status, 429); assert.match(blocked.body.message, /today/);
    assert.equal((await call('auth/account/deletion-by-password', { phone: daily.phone, password: daily.password, confirm: 'DELETE' })).status, 429);
    // Recovering with a phone code proves the number and starts the day's count again.
    await later(daily.phone); const ticket = await verified('auth/recovery', daily.phone), next = secret();
    await yes(call('auth/recovery', { ticket, password: next }));
    assert.equal((await yes(login(daily.phone, next))).tokenType, 'Bearer');
  });

  it('deletes an account in the app and on the web, keeping orders under a pseudonym (F5e)', async () => {
    const customer = await signUp(), id = (await row(customer.phone)).id;
    await yes(call('customer/addresses', { label: 'البيت', details: 'شارع ١', latitude: 27.001, longitude: 31.001 }, { token: customer.token }));
    assert.equal((await call('auth/account/deletion', { password: customer.password }, { token: customer.token })).status, 400, 'needs DELETE');
    assert.equal((await call('auth/account/deletion', { password: 'a wrong long password', confirm: 'DELETE' }, { token: customer.token })).status, 400);
    assert.equal((await call('auth/account/deletion', { password: customer.password, confirm: 'DELETE' }, { token: customer.token })).status, 204);
    const gone = await L.db.user.findUniqueOrThrow({ where: { id } });
    assert.deepEqual([gone.phone, gone.displayName, gone.isActive, !!gone.deletedAt], [`deleted:${id}`, 'حساب محذوف', false, true]);
    assert.equal(await L.db.customerAddress.count({ where: { customerId: id } }), 0);
    assert.equal(await L.db.authSession.count({ where: { userId: id } }), 0);
    assert.equal((await login(customer.phone, customer.password)).status, 401);
    await later(customer.phone, 120); await signUp(customer.phone); // the number is free again
    await assert.rejects(L.db.user.update({ where: { id }, data: { displayName: 'back' } }), /User_deleted_anonymous/);

    // On the web, with the phone and password; and refused while an order is open.
    const web = await signUp();
    assert.equal((await call('auth/account/deletion-by-password', { phone: web.phone, password: 'a wrong long password', confirm: 'DELETE' })).status, 401);
    assert.equal((await call('auth/account/deletion-by-password', { phone: web.phone, password: web.password, confirm: 'DELETE' })).status, 204);
    const shopper = await L.order(1), password = secret(), shopperPhone = newPhone();
    await L.db.user.update({ where: { id: shopper.customer.id }, data: { phone: shopperPhone, passwordHash: await P.hashPassword(password) } });
    assert.equal((await call('auth/account/deletion-by-password', { phone: shopperPhone, password, confirm: 'DELETE' })).status, 409, 'an open order keeps the account');
    await L.db.user.update({ where: { id: shopper.customer.id }, data: { phone: shopper.customer.phone } }); // as the other tests expect lab customers
    const staff = await person('SUPPORT');
    assert.equal((await call('auth/account/deletion', { password: staff.password, confirm: 'DELETE' }, { token: staff.token })).status, 403);
  });

  it('answers the same for known, unknown and email-less phones; the code only reaches the account\'s own email', async () => {
    const known = await signUp(), unknown = newPhone(), shop = await person('MERCHANT'), staff = await person('SUPPORT');
    await L.db.user.update({ where: { id: staff.id }, data: { email: emailOf(staff.phone) } });
    const shape = async phone => { const r = await call('auth/recovery/code', { phone }); return [r.status, Object.keys(r.body).sort()]; };
    const answers = await Promise.all([known.phone, unknown, shop.phone, staff.phone].map(shape));
    for (const a of answers) assert.deepEqual(a, answers[0]);
    assert.equal(answers[0][0], 200); assert.ok(!answers[0][1].includes('code') && !answers[0][1].includes('simulatedCode'), 'the code is never in the answer');
    await new Promise(r => setTimeout(r, 200));
    assert.equal(mails(known.email).length > 0, true); assert.equal(mails(emailOf(staff.phone)).filter(m => /كلمة المرور/.test(m.text)).length, 0, 'staff recover through their administrator, never by email');
    const before = process.env.EMAIL_PROVIDER;
    try { process.env.EMAIL_PROVIDER = 'disabled'; assert.equal((await call('auth/recovery/code', { phone: newPhone() })).status, 503); } finally { process.env.EMAIL_PROVIDER = before; }
  });

  it('keeps five sessions per account, signs staff out after 30 idle minutes, and purges expired sessions', async () => {
    const me = token => call('auth/me', undefined, { method: 'GET', token });
    const customer = await signUp(), tokens = [customer.token];
    for (let i = 0; i < 5; i++) tokens.push((await yes(login(customer.phone, customer.password))).accessToken);
    const id = (await row(customer.phone)).id;
    assert.equal(await L.db.authSession.count({ where: { userId: id } }), 5, 'the sixth sign-in ends the oldest session');
    assert.equal((await me(tokens[0])).status, 401); for (const token of tokens.slice(1)) await yes(me(token));

    // A customer is not timed out for being idle; staff are, and their session row is removed.
    const idle = () => new Date(Date.now() - 31 * 60_000);
    await L.db.authSession.updateMany({ where: { userId: id }, data: { lastSeenAt: idle() } });
    await yes(me(tokens[5])); const seen = await L.db.authSession.findFirst({ where: { userId: id }, orderBy: { lastSeenAt: 'desc' } });
    assert.ok(Date.now() - seen.lastSeenAt.getTime() < 60_000, 'a request moves lastSeenAt forward');
    const support = await person('SUPPORT'); await yes(me(support.token));
    await L.db.authSession.updateMany({ where: { userId: support.id }, data: { lastSeenAt: new Date(Date.now() - 29 * 60_000) } }); await yes(me(support.token));
    await L.db.authSession.updateMany({ where: { userId: support.id }, data: { lastSeenAt: idle() } });
    assert.equal((await me(support.token)).status, 401); assert.equal(await L.db.authSession.count({ where: { tokenHash: P.hashToken(support.token) } }), 0, 'the idle session row is removed');
    assert.equal((await me(support.token)).status, 401, 'and stays signed out');

    // Any sign-in removes expired sessions of every account.
    await L.db.authSession.updateMany({ where: { userId: id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await yes(login(support.phone, support.password));
    assert.equal(await L.db.authSession.count({ where: { userId: id } }), 0);
    assert.equal(await L.db.authSession.count({ where: { expiresAt: { lte: new Date() } } }), 0);
  });

  it('lets the phone apps stay signed in with a refresh token that changes on every use and ends the session if an old one comes back', async () => {
    const me = token => call('auth/me', undefined, { method: 'GET', token }), refresh = refreshToken => call('auth/refresh', { refreshToken });
    const customer = await signUp(), id = (await row(customer.phone)).id;
    assert.equal((await call('auth/login', { phone: customer.phone, password: customer.password, keepSignedIn: 'yes' })).status, 400);
    const first = await yes(call('auth/login', { phone: customer.phone, password: customer.password, keepSignedIn: true }));
    const minutes = at => (new Date(at).getTime() - Date.now()) / 60_000;
    assert.ok(minutes(first.expiresAt) > 14 && minutes(first.expiresAt) <= 15, 'a 15-minute access token');
    assert.ok(minutes(first.refreshExpiresAt) > 30 * 24 * 60 - 2, 'a 30-day refresh token');
    await yes(me(first.accessToken));
    const plain = await yes(login(customer.phone, customer.password)); assert.equal(plain.refreshToken, undefined, 'only when asked');
    const support = await person('SUPPORT'), staff = await yes(call('auth/login', { phone: support.phone, password: support.password, keepSignedIn: true }));
    assert.equal(staff.refreshToken, undefined, 'never for staff'); assert.ok(minutes(staff.expiresAt) > 7 * 60);

    // Each use swaps both tokens; the old access token stops working.
    const second = await yes(refresh(first.refreshToken));
    assert.notEqual(second.refreshToken, first.refreshToken); assert.equal((await me(first.accessToken)).status, 401); await yes(me(second.accessToken));
    const third = await yes(refresh(second.refreshToken)); await yes(me(third.accessToken));
    // The new pair is in use, so an old refresh token means a copy exists somewhere: the whole session ends.
    assert.equal((await refresh(second.refreshToken)).status, 401);
    assert.equal((await me(third.accessToken)).status, 401); assert.equal((await refresh(third.refreshToken)).status, 401);
    assert.equal(await L.db.auditLog.count({ where: { actorId: id, action: 'AUTH_REFRESH_REUSED' } }), 1);
    const stored = JSON.stringify(await L.db.authSession.findMany({ where: { userId: id } }));
    assert.ok(![first, second, third].some(t => stored.includes(t.refreshToken) || stored.includes(t.accessToken)), 'only hashes are stored');

    // An expired access token with a live refresh token survives the sign-in purge and can be renewed.
    const kept = await yes(call('auth/login', { phone: customer.phone, password: customer.password, keepSignedIn: true }));
    await L.db.authSession.updateMany({ where: { tokenHash: P.hashToken(kept.accessToken) }, data: { expiresAt: new Date(Date.now() - 1000) } });
    assert.equal((await me(kept.accessToken)).status, 401); await yes(login(support.phone, support.password));
    const renewed = await yes(refresh(kept.refreshToken)); await yes(me(renewed.accessToken));
    // Not after the refresh token's end, not for a disabled account, and not for garbage.
    await L.db.authSession.updateMany({ where: { refreshHash: P.hashToken(renewed.refreshToken) }, data: { refreshExpiresAt: new Date(Date.now() - 1000) } });
    assert.equal((await refresh(renewed.refreshToken)).status, 401);
    const last = await yes(call('auth/login', { phone: customer.phone, password: customer.password, keepSignedIn: true }));
    await L.db.user.update({ where: { id }, data: { isActive: false } });
    try { assert.equal((await refresh(last.refreshToken)).status, 401); } finally { await L.db.user.update({ where: { id }, data: { isActive: true } }); }
    for (const bad of ['short', 42, null]) assert.equal((await refresh(bad)).status, 401);
    assert.equal((await call('auth/refresh', { refreshToken: last.refreshToken, extra: 1 })).status, 400);
  });

  it('exchanges a refresh token again while nobody used the pair it gave: the answer may have been lost on the way', async () => {
    const me = token => call('auth/me', undefined, { method: 'GET', token }), refresh = refreshToken => call('auth/refresh', { refreshToken });
    const customer = await signUp(), id = (await row(customer.phone)).id, reused = () => L.db.auditLog.count({ where: { actorId: id, action: 'AUTH_REFRESH_REUSED' } });
    const signIn = () => yes(call('auth/login', { phone: customer.phone, password: customer.password, keepSignedIn: true }));
    // Two answers never arrive. The phone goes on asking with what it has, and only the newest pair is good.
    const start = await signIn(), lost = await yes(refresh(start.refreshToken)), again = await yes(refresh(start.refreshToken)), got = await yes(refresh(start.refreshToken));
    for (const pair of [lost, again]) { assert.equal((await me(pair.accessToken)).status, 401); assert.equal((await refresh(pair.refreshToken)).status, 401); }
    await yes(me(got.accessToken)); assert.equal(await reused(), 0);
    // It is in use now, by its access token or by its refresh token: the one before it is over.
    assert.equal((await refresh(start.refreshToken)).status, 401); assert.equal(await reused(), 1);
    assert.equal((await me(got.accessToken)).status, 401); assert.equal((await refresh(got.refreshToken)).status, 401);
    const second = await signIn(), next = await yes(refresh(second.refreshToken)), after = await yes(refresh(next.refreshToken));
    assert.equal((await refresh(second.refreshToken)).status, 401); await yes(me(after.accessToken));
    // Never past the end of the sign-in, nor for a disabled account.
    const late = await signIn(), unseen = await yes(refresh(late.refreshToken));
    await L.db.authSession.updateMany({ where: { refreshHash: P.hashToken(unseen.refreshToken) }, data: { refreshExpiresAt: new Date(Date.now() - 1000) } });
    assert.equal((await refresh(late.refreshToken)).status, 401);
    const last = await signIn(); await yes(refresh(last.refreshToken));
    await L.db.user.update({ where: { id }, data: { isActive: false } });
    try { assert.equal((await refresh(last.refreshToken)).status, 401); } finally { await L.db.user.update({ where: { id }, data: { isActive: true } }); }
  });

  it('limits email codes per address and per day, counted in PostgreSQL, with hashed counters', async () => {
    const ip = '198.51.100.' + (20 + Number(randomBytes(1)[0] % 200));
    for (let n = 0; n < 10; n++) await yes(call('auth/recovery/code', { phone: newPhone() }, { ip }));
    assert.equal((await call('auth/recovery/code', { phone: newPhone() }, { ip })).status, 429);
    assert.ok(!JSON.stringify(await L.db.attemptCounter.findMany({ where: { scope: { startsWith: 'email:' } } })).includes(ip));
    const before = process.env.EMAIL_DAILY_LIMIT;
    try {
      const used = (await L.db.attemptCounter.findMany({ where: { scope: 'email:all' } }))[0]?.count ?? 0;
      process.env.EMAIL_DAILY_LIMIT = String(used + 1);
      await yes(call('auth/recovery/code', { phone: newPhone() }));
      assert.equal((await call('auth/recovery/code', { phone: newPhone() })).status, 503, 'the daily cap');
    } finally { if (before === undefined) delete process.env.EMAIL_DAILY_LIMIT; else process.env.EMAIL_DAILY_LIMIT = before; await L.db.attemptCounter.deleteMany({ where: { scope: 'email:all' } }); }
  });

  it('recovers a password by a code to the account email, ends every session, and refuses staff and unknown phones', async () => {
    const p = await signUp(), next = secret(); const ticket = await verified('auth/recovery', p.phone);
    assert.equal((await call('auth/customer/sign-up', { ticket, displayName: 'x', phone: '01012345678', password: next })).status, 400, 'a ticket has one purpose');
    await yes(call('auth/recovery', { ticket, password: next }));
    assert.equal((await call('auth/me', undefined, { method: 'GET', token: p.token })).status, 401); assert.equal((await login(p.phone, p.password)).status, 401); assert.equal((await login(p.phone, next)).status, 200);
    // A shop with an email set by staff recovers the same way (the portal's «نسيت كلمة المرور»); 15 characters for shops.
    const shop = await person('MERCHANT'), shopNext = 'shop-' + secret(); await L.db.user.update({ where: { id: shop.id }, data: { email: emailOf(shop.phone) } });
    await yes(call('auth/recovery', { ticket: await verified('auth/recovery', shop.phone), password: shopNext })); assert.equal((await login(shop.phone, shopNext)).status, 200);
    // Staff and unknown phones get no code at all.
    const staff = await person('SUPPORT'); await L.db.user.update({ where: { id: staff.id }, data: { email: emailOf(staff.phone) } });
    for (const phone of [staff.phone, newPhone()]) assert.equal((await yes(codeCall('auth/recovery/code', { phone }, undefined, emailOf(phone)))).code, null, phone);
    assert.equal((await login(staff.phone, staff.password)).status, 200);
    // One phone with a shop and a customer account (#244): without a side the code goes to the shop (the portal's
    // account, the one recover() picks); with role CUSTOMER it goes to the customer's own email.
    const both = await person('MERCHANT'), shopMail = `shop.${both.phone.slice(-8)}@example.test`;
    await L.db.user.update({ where: { id: both.id }, data: { email: shopMail } }); const buyer = await signUp(both.phone);
    assert.notEqual((await yes(codeCall('auth/recovery/code', { phone: both.phone }, undefined, shopMail))).code, null, 'the shop email');
    await L.db.identityChallenge.deleteMany({ where: { phone: both.phone } });
    assert.notEqual((await yes(codeCall('auth/recovery/code', { phone: both.phone, role: 'CUSTOMER' }, undefined, buyer.email))).code, null, 'the customer email');
    assert.equal((await call('auth/recovery/code', { phone: both.phone, role: 'SHOP' })).status, 400);
  });

  it('lets a person change their own name, password and phone, and end other sessions', async () => {
    const p = await signUp(), second = (await yes(login(p.phone, p.password))).accessToken, own = { token: p.token };
    assert.equal((await yes(call('auth/account', { displayName: 'اسم جديد' }, { ...own, method: 'PATCH' }))).displayName, 'اسم جديد'); assert.equal((await call('auth/account', { role: 'ADMIN' }, { ...own, method: 'PATCH' })).status, 400);
    const view = await yes(call('auth/account', undefined, { ...own, method: 'GET' })); assert.deepEqual([view.sessions.length, view.sessions.filter(s => s.current).length, view.mfa.available], [2, 1, false]);
    const next = secret(); assert.equal((await call('auth/password', { currentPassword: 'not my password', newPassword: next }, own)).status, 400); assert.equal((await call('auth/password', { currentPassword: p.password, newPassword: p.password }, own)).status, 400);
    await yes(call('auth/password', { currentPassword: p.password, newPassword: next }, own)); assert.equal((await call('auth/me', undefined, { method: 'GET', token: second })).status, 401); assert.equal((await call('auth/me', undefined, { method: 'GET', ...own })).status, 200);
    const phone = newPhone(); assert.equal((await call('auth/phone/code', { phone, password: p.password }, own)).status, 400);
    const sent = await yes(codeCall('auth/phone/code', { phone, password: next }, own, p.email)), change = (await yes(call('auth/code/verify', { challengeId: sent.challengeId, code: sent.code }))).ticket;
    assert.match(mails(p.email).at(-1).text, /رقم الموبايل/, 'the code went to the account\'s own email');
    const thief = await signUp(); assert.equal((await call('auth/phone', { ticket: change }, { token: thief.token })).status, 400, 'a ticket belongs to one account');
    assert.equal((await yes(call('auth/phone', { ticket: change }, own))).phone, phone); assert.equal((await login(p.phone, next)).status, 401); const more = (await yes(login(phone, next))).accessToken;
    const taken = await yes(codeCall('auth/phone/code', { phone: thief.phone, password: next }, own, p.email)), t2 = (await yes(call('auth/code/verify', { challengeId: taken.challengeId, code: taken.code }))).ticket; assert.equal((await call('auth/phone', { ticket: t2 }, own)).status, 409);
    // An account without an email cannot move its phone by itself: staff help.
    const bare = await person('MERCHANT'); assert.equal((await call('auth/phone/code', { phone: newPhone(), password: bare.password }, { token: bare.token })).status, 409);
    await yes(call('auth/sessions/end-others', undefined, own)); assert.equal((await call('auth/me', undefined, { method: 'GET', token: more })).status, 401);
  });

  it('turns on the second step and needs it at every sign-in', async () => {
    const p = await person('MERCHANT', { mfa: true }); assert.match(p.uri, /^otpauth:\/\/totp\/Tayarak%3A%2B201\d{9}\?secret=[A-Z2-7]{32}&issuer=Tayarak/); assert.equal(p.recoveryCodes.length, 8); assert.equal((await call('auth/mfa/start', { password: p.password }, { token: p.token })).status, 409);
    const first = await yes(login(p.phone, p.password)); assert.deepEqual([first.mfaRequired, first.accessToken], [true, undefined]); assert.equal((await call('auth/me', undefined, { method: 'GET', token: first.ticket })).status, 401);
    const finish = (code, ticket = first.ticket) => call('auth/login/second-step', { ticket, code }), good = codeAt(p.key), wrong = good === '000000' ? '111111' : '000000';
    assert.equal((await finish(wrong)).status, 400); const opened = await yes(finish(good)); assert.equal((await call('auth/me', undefined, { method: 'GET', token: opened.accessToken })).body.role, 'MERCHANT'); assert.equal((await finish(good)).status, 400, 'the ticket is used');
    const replay = await yes(login(p.phone, p.password)); assert.equal((await finish(good, replay.ticket)).status, 400, 'the same code is refused'); await yes(finish(p.recoveryCodes[0].toLowerCase(), replay.ticket));
    const third = await yes(login(p.phone, p.password)); assert.equal((await finish(p.recoveryCodes[0], third.ticket)).status, 400, 'a recovery code works once');
    const token = opened.accessToken; assert.equal((await yes(call('auth/account', undefined, { method: 'GET', token }))).mfa.recoveryCodesLeft, 7);
    const renewed = await yes(call('auth/mfa/recovery-codes', { password: p.password, code: p.recoveryCodes[1] }, { token })); assert.equal((await finish(p.recoveryCodes[2], third.ticket)).status, 400); await yes(finish(renewed.recoveryCodes[0], third.ticket));
    const stored = JSON.stringify([await L.db.userMfa.findMany(), await L.db.mfaRecoveryCode.findMany(), await L.db.auditLog.findMany({ where: { actorId: p.id } })]); for (const value of [p.key, ...p.recoveryCodes, ...renewed.recoveryCodes]) assert.ok(!stored.includes(value) && !stored.includes(value.replace('-', '')));
    const guesser = await person('MERCHANT', { mfa: true }); for (let i = 0; i < 10; i++) assert.equal((await call(i % 2 ? 'auth/mfa/disable' : 'auth/mfa/recovery-codes', { password: guesser.password, code: 'AAAAA-AAAAA' }, { token: guesser.token })).status, 400);
    assert.equal((await call('auth/mfa/recovery-codes', { password: guesser.password, code: guesser.recoveryCodes[0] }, { token: guesser.token })).status, 429, 'ten wrong codes stop this screen too');
    assert.equal((await call('auth/mfa/disable', { password: p.password, code: 'nothing' }, { token })).status, 400); await yes(call('auth/mfa/disable', { password: p.password, code: renewed.recoveryCodes[1] }, { token })); assert.equal((await yes(login(p.phone, p.password))).tokenType, 'Bearer');
    const customer = await signUp(); assert.equal((await call('auth/mfa/start', { password: customer.password }, { token: customer.token })).status, 403);
  });

  it('stops second-step guessing across many sign-ins and addresses', async () => {
    const p = await person('MERCHANT', { mfa: true }), results = [];
    for (let i = 0; i < 3; i++) { const { ticket } = await yes(login(p.phone, p.password)); for (let n = 0; n < 5; n++) results.push((await call('auth/login/second-step', { ticket, code: 'AAAAA-AAAAA' })).status); }
    assert.deepEqual(results, [...Array(10).fill(400), ...Array(5).fill(429)]); const { ticket } = await yes(login(p.phone, p.password)); assert.equal((await call('auth/login/second-step', { ticket, code: codeAt(p.key) })).status, 429, 'the right code waits as well');
    await L.db.$executeRaw`UPDATE "IdentityChallenge" SET "createdAt"="createdAt"-interval '16 minutes',"expiresAt"="expiresAt"-interval '4 minutes' WHERE "userId"=${p.id} AND attempts>0`; await yes(call('auth/login/second-step', { ticket, code: codeAt(p.key) }));
  });

  it('signs every staff role in with the phone and the password alone, also one that had a second step', async () => {
    for (const role of ['SUPPORT', 'FINANCE', 'ADMIN', 'SUPER_ADMIN']) {
      const p = await staffCodes(() => person(role, { mfa: true })), opened = await yes(login(p.phone, p.password)), token = opened.accessToken;
      assert.deepEqual([opened.tokenType, opened.mfaRequired, opened.mfaEnrollmentRequired], ['Bearer', undefined, undefined], role);
      assert.equal((await call('regions', undefined, { method: 'GET', token })).status, 200, role);
      const { mfa } = await yes(call('auth/account', undefined, { method: 'GET', token })); assert.deepEqual([mfa.available, mfa.required], [false, false], role);
      assert.equal((await call('auth/mfa/start', { password: p.password }, { token })).status, 409, role);
      assert.equal((await login(p.phone, secret())).status, 401, 'a wrong password still opens nothing');
      // The switch turned on again: the code is asked as before, and a session opened without it no longer opens the portal.
      await staffCodes(async () => { assert.equal((await yes(login(p.phone, p.password))).mfaRequired, true, role); assert.equal((await call('regions', undefined, { method: 'GET', token })).status, 403, role); });
    }
    const boss = await person('SUPER_ADMIN'), list = await yes(call(`admin/users?regionId=${L.region.id}`, undefined, { method: 'GET', token: boss.token }));
    assert.ok(list.items.length); for (const row of list.items) assert.equal(row.mfaOffered, row.role === 'MERCHANT', row.role);
  });

  it('gives staff nothing but enrolment when the second step is required', async () => {
    const admin = await person('ADMIN'), merchant = await person('MERCHANT'); process.env.IDENTITY_STAFF_MFA_REQUIRED = 'true';
    try {
      const opened = await yes(login(admin.phone, admin.password)), token = opened.accessToken; assert.equal(opened.mfaEnrollmentRequired, true);
      for (const path of ['regions', 'orders', 'vendors', `admin/users?regionId=${L.region.id}`]) assert.equal((await call(path, undefined, { method: 'GET', token })).status, 403, path);
      assert.equal((await call('auth/password', { currentPassword: admin.password, newPassword: secret() }, { token })).status, 403); assert.equal((await yes(call('auth/account', undefined, { method: 'GET', token }))).mfa.required, true);
      const { secret: key } = await yes(call('auth/mfa/start', { password: admin.password }, { token })), { recoveryCodes } = await yes(call('auth/mfa/confirm', { code: codeAt(key) }, { token }));
      assert.equal((await call('regions', undefined, { method: 'GET', token })).status, 200); assert.equal((await call('auth/mfa/disable', { password: admin.password, code: recoveryCodes[0] }, { token })).status, 409);
      assert.equal((await yes(login(merchant.phone, merchant.password))).mfaEnrollmentRequired, undefined);
    } finally { process.env.IDENTITY_STAFF_MFA_REQUIRED = 'false'; }
  });

  it('lets customers and Riders choose an 8-character password; staff still need 15 (D10)', async () => {
    const short = 'Nile' + randomBytes(2).toString('hex');
    assert.equal(short.length, 8);
    const customer = await signUp(newPhone(), short);
    assert.ok((await yes(login(customer.phone, short))).accessToken, 'an 8-character customer password signs in');
    const ticket = await emailTicket(emailOf(newPhone())), join = password => call('auth/customer/sign-up', { ticket, displayName: 'x', phone: '0' + newPhone().slice(3), password });
    for (const easy of ['password', '12345678', 'aaaaaaaa', 'tayarak1']) assert.equal((await join(easy)).status, 400, easy);
    assert.equal((await join('Ab3$xyz')).status, 400, 'seven characters are refused');
    const next = 'Delta' + randomBytes(2).toString('hex').slice(0, 3);
    await yes(call('auth/password', { currentPassword: short, newPassword: next }, { token: customer.token }));
    assert.ok((await yes(login(customer.phone, next))).accessToken);
    const admin = await person('ADMIN');
    assert.equal((await call('auth/password', { currentPassword: admin.password, newPassword: 'Gamma' + randomBytes(2).toString('hex').slice(0, 3) }, { token: admin.token })).status, 400, 'staff keep 15');
    const riderPhone = newPhone(), made = await yes(call('admin/users', { phone: riderPhone, displayName: 'مندوب', role: 'RIDER', regionIds: [L.region.id], reason: 'Synthetic' }, { token: admin.token }));
    const { setupCode } = await yes(call(`admin/users/${made.id}/setup-code`, { reason: 'New account' }, { token: admin.token }));
    assert.equal((await call('auth/activate', { phone: riderPhone, code: setupCode, password: 'Omega' + randomBytes(2).toString('hex').slice(0, 2) })).status, 400, 'seven characters are refused');
    const riderShort = 'Omega' + randomBytes(2).toString('hex').slice(0, 3);
    await yes(call('auth/activate', { phone: riderPhone, code: setupCode, password: riderShort }));
    assert.ok((await yes(login(riderPhone, riderShort))).accessToken, 'a Rider may choose 8 characters too');
  });

  it('creates staff accounts that the person activates, without anyone knowing their password', async () => {
    const admin = await person('ADMIN'), own = { token: admin.token }, phone = newPhone(), body = { phone, displayName: 'خدمة عملاء', role: 'SUPPORT', regionIds: [L.region.id], reason: 'Synthetic' }, key = randomUUID();
    const made = await yes(call('admin/users', body, { ...own, key })); assert.deepEqual([made.activated, made.canManage, made.regions[0].id], [false, true, L.region.id]); assert.equal((await yes(call('admin/users', body, { ...own, key }))).id, made.id); assert.equal((await call('admin/users', body, own)).status, 409);
    const first = await yes(call(`admin/users/${made.id}/setup-code`, { reason: 'New account' }, own)), { setupCode } = await yes(call(`admin/users/${made.id}/setup-code`, { reason: 'Sent again' }, own)), password = secret(); assert.match(setupCode, /^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
    assert.equal((await call('auth/activate', { phone, code: first.setupCode, password })).status, 400, 'only the newest code works'); assert.equal((await call('auth/activate', { phone: newPhone(), code: setupCode, password })).status, 400);
    await yes(call('auth/activate', { phone, code: setupCode.toLowerCase().replace('-', ' '), password })); assert.equal((await call('auth/activate', { phone, code: setupCode, password })).status, 400); const opened = await yes(login(phone, password)); assert.equal((await call('admin/users', undefined, { method: 'GET', token: opened.accessToken })).status, 403);
    const stored = JSON.stringify([await L.db.mutationReceipt.findMany({ where: { actorId: admin.id } }), await L.db.identityChallenge.findMany({ where: { phone } }), await L.db.auditLog.findMany({ where: { entityId: made.id } })]); assert.ok(!stored.includes(setupCode) && !stored.includes(setupCode.replace('-', '')));
    const guessed = await yes(call('admin/users', { ...body, phone: newPhone() }, own)), real = await yes(call(`admin/users/${guessed.id}/setup-code`, { reason: 'x' }, own)); for (let i = 0; i < 5; i++) assert.equal((await call('auth/activate', { phone: guessed.phone, code: 'AAAAA-AAAAA', password })).status, 400); await yes(call('auth/activate', { phone: guessed.phone, code: real.setupCode, password })); // Guesses by a stranger must not destroy the code.
    const entry = (await yes(call(`admin/regions/${L.region.id}/activity`, undefined, { ...own, method: 'GET' }))).items.find(item => item.action === 'ACCOUNT_CREATED'); assert.equal(entry.actorRole, 'ADMIN');
  });

  it('keeps each administrator inside their regions and below their own level', async () => {
    const admin = await person('ADMIN'), top = await person('SUPER_ADMIN'), own = { token: admin.token }, above = { token: top.token }, branch = L.branches[0];
    const body = extra => ({ phone: newPhone(), displayName: 'حساب', role: 'SUPPORT', regionIds: [L.region.id], reason: 'Synthetic', ...extra });
    for (const role of ['ADMIN', 'FINANCE', 'SUPER_ADMIN', 'CUSTOMER']) assert.equal((await call('admin/users', body({ role }), own)).status, 403, role); for (const role of ['SUPER_ADMIN', 'CUSTOMER']) assert.equal((await call('admin/users', body({ role }), above)).status, 403, role);
    assert.equal((await call('admin/users', body({ regionIds: [other.id] }), own)).status, 404); assert.equal((await call('admin/users', body({ regionIds: [] }), own)).status, 400); assert.equal((await call('admin/users', body({ role: 'RIDER', regionIds: [L.region.id, other.id] }), above)).status, 400); assert.equal((await call('admin/users', body({ role: 'MERCHANT' }), own)).status, 400);
    const shop = await yes(call('admin/users', { ...body({ role: 'MERCHANT', branchIds: [branch.id] }), regionIds: undefined }, own)); assert.equal(shop.branches[0].id, branch.id);
    const finance = await yes(call('admin/users', body({ role: 'FINANCE' }), above)); for (const path of ['setup-code', 'mfa-reset']) assert.equal((await call(`admin/users/${finance.id}/${path}`, { reason: 'x' }, own)).status, 403);
    const shared = await yes(call('admin/users', body({ regionIds: [L.region.id, other.id] }), above)); assert.equal((await call(`admin/users/${shared.id}`, { expectedVersion: 0, isActive: false, reason: 'x' }, { ...own, method: 'PATCH' })).status, 403, 'it also works in a region this admin does not have');
    const far = await yes(call('admin/users', body({ regionIds: [other.id] }), above)); assert.equal((await call(`admin/users/${far.id}`, { expectedVersion: 0, isActive: false, reason: 'x' }, { ...own, method: 'PATCH' })).status, 404); assert.equal((await call(`admin/users/${admin.id}`, { expectedVersion: 0, isActive: false, reason: 'x' }, { ...own, method: 'PATCH' })).status, 403, 'nobody disables themselves');
    const list = async (query, options = own) => call(`admin/users?${query}`, undefined, { ...options, method: 'GET' }); assert.equal((await list('')).status, 400); assert.equal((await list(`regionId=${other.id}`)).status, 404); const rows = (await yes(list(`regionId=${L.region.id}`))).items; assert.ok(rows.some(r => r.id === shop.id) && !rows.some(r => r.id === far.id)); assert.equal(rows.find(r => r.id === finance.id).canManage, false);
    const o = await L.order(1), buyer = await L.db.user.findUniqueOrThrow({ where: { id: o.customer.id } }), [found] = (await yes(list(`regionId=${L.region.id}&role=CUSTOMER&search=${encodeURIComponent(buyer.displayName)}`))).items; assert.match(found.phone, /^\+19•••\d{3}$/); assert.equal((await call(`admin/users/${o.customer.id}/setup-code`, { reason: 'x' }, above)).status, 403);
    // An Arabic or Persian keyboard types the same phone.
    const mine = shop.phone.slice(2), typed = zero => mine.replace(/\d/g, d => String.fromCharCode(zero + Number(d)));
    for (const search of [mine, typed(0x660), typed(0x6f0), `+٢${typed(0x660)}`]) assert.deepEqual((await yes(list(`regionId=${L.region.id}&search=${encodeURIComponent(search)}`))).items.map(r => r.id), [shop.id], search);
    assert.equal((await list(`regionId=${L.region.id}`, { token: (await person('SUPPORT')).token })).status, 403);
    const moved = await yes(call(`admin/users/${shop.id}`, { expectedVersion: shop.version, branchIds: [L.branches[1].id], reason: 'Moved' }, { ...own, method: 'PATCH' })); assert.deepEqual(moved.branches.map(b => b.id), [L.branches[1].id]); assert.equal((await call(`admin/users/${shop.id}`, { expectedVersion: shop.version, displayName: 'x', reason: 'Old screen' }, { ...own, method: 'PATCH' })).status, 409);
  });

  it('disabling an account ends its sessions at once and enabling it gives them back nothing', async () => {
    const admin = await person('ADMIN'), own = { token: admin.token }, r = await person('RIDER'), profile = { userId: r.id, regionId: L.region.id, vehicleType: 'CAR', status: 'ACTIVE', capacityWeightGrams: 1, capacityVolumeCm3: 1, cargoClasses: ['GENERAL'], maxOrdersOverride: null, cashLimitPiasters: 1, expectedVersion: 0, reason: 'x' };
    await L.ok(L.admin, '/admin/riders', 'PUT', profile); await yes(call('rider/availability', { online: true, locationConsent: true }, { token: r.token }));
    const change = async body => yes(call(`admin/users/${r.id}`, { expectedVersion: (await row(r.phone)).version, reason: 'Synthetic', ...body }, { ...own, method: 'PATCH' })); await change({ isActive: false });
    assert.equal((await call('auth/me', undefined, { method: 'GET', token: r.token })).status, 401); assert.equal((await login(r.phone, r.password)).status, 401); assert.equal((await L.db.rider.findUniqueOrThrow({ where: { userId: r.id } })).online, false); assert.equal((await call(`admin/users/${r.id}/setup-code`, { reason: 'x' }, own)).status, 409);
    await L.db.user.update({ where: { id: r.id }, data: { email: emailOf(r.phone) } }); assert.equal((await yes(codeCall('auth/recovery/code', { phone: r.phone }, undefined, emailOf(r.phone)))).code, null, 'a disabled account gets no code'); await change({ isActive: true }); assert.equal((await call('auth/me', undefined, { method: 'GET', token: r.token })).status, 401); assert.equal((await login(r.phone, r.password)).status, 200);
    const locked = await staffCodes(() => person('SUPPORT', { mfa: true })); await yes(call(`admin/users/${locked.id}/mfa-reset`, { reason: 'Lost phone, checked in person' }, own)); assert.equal((await call('auth/me', undefined, { method: 'GET', token: locked.token })).status, 401); assert.equal((await staffCodes(() => yes(login(locked.phone, locked.password)))).mfaEnrollmentRequired, true); assert.equal((await call(`admin/users/${locked.id}/mfa-reset`, { reason: 'x' }, own)).status, 409);
  });

  it('lets staff give a shop or Rider account the email its codes go to, never a customer\'s', async () => {
    const admin = await person('ADMIN'), own = { token: admin.token }, shopEmail = `shop.${randomBytes(4).toString('hex')}@example.test`;
    const made = await yes(call('admin/users', { phone: newPhone(), displayName: 'محل', role: 'RIDER', regionIds: [L.region.id], reason: 'Synthetic', email: shopEmail.toUpperCase() }, own));
    assert.equal(made.email, shopEmail, 'stored in small letters');
    const again = await call('admin/users', { phone: newPhone(), displayName: 'تاني', role: 'RIDER', regionIds: [L.region.id], reason: 'Synthetic', email: shopEmail }, own);
    assert.equal(again.status, 409); assert.match(again.body.message, /email/);
    const moved = await yes(call(`admin/users/${made.id}`, { expectedVersion: made.version, reason: 'Synthetic', email: null }, { ...own, method: 'PATCH' }));
    assert.equal(moved.email, null);
    assert.equal((await call(`admin/users/${made.id}`, { expectedVersion: moved.version, reason: 'Synthetic', email: 'not an email' }, { ...own, method: 'PATCH' })).status, 400);
    const customer = await signUp(), row = await L.db.user.findFirstOrThrow({ where: { phone: customer.phone, role: 'CUSTOMER' } });
    assert.equal((await call(`admin/users/${row.id}`, { expectedVersion: row.version, reason: 'Synthetic', email: 'x@example.test' }, { ...(await person('SUPER_ADMIN')), method: 'PATCH' })).status, 403, 'a customer changes their own email');
  });
});
