import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { accountState, grantsFor, invitation, parseAccounts } from '../src/app/accounts.mjs';
import { qrMatrix, qrPath } from '../src/app/qr.mjs';
import { ApiError, phoneNumber, WebSession } from '../src/app/web-session.mjs';

const row = (change = {}) => ({ id: 'u1', phone: '+201012345678', displayName: 'سارة', role: 'SUPPORT', isActive: true, activated: true, mfaEnabled: false, canManage: true, version: 0, riderStatus: null, regions: [{ id: 'r1', name: 'منطقة' }], branches: [], ...change });
const json = (data, status = 200) => Response.json(data, { status }), later = () => new Date(Date.now() + 3600000).toISOString();

test('accepts Egyptian numbers the way people write them', () => {
  for (const value of ['01012345678', '٠١٠١٢٣٤٥٦٧٨', '010 1234-5678', '+20 10 1234 5678', '00201012345678', '+20 010 1234 5678', '002001012345678', '201012345678', '٢٠١٠١٢٣٤٥٦٧٨', '\u202a+20 10 1234 5678\u202c']) assert.equal(phoneNumber(value), '+201012345678');
  for (const value of ['', '0101234567', '1012345678', 'abc', '+0123456789']) assert.throws(() => phoneNumber(value), ApiError);
});
test('the second step uses its own ticket and opens nothing before the code', async () => {
  const calls = [], session = new WebSession(async (path, options) => { calls.push([path, options.body && JSON.parse(options.body), options.headers.Authorization]); return path.endsWith('auth/login') ? json({ mfaRequired: true, ticket: 'T'.repeat(43), expiresAt: later() }) : path.endsWith('second-step') ? calls.filter(call => call[0].endsWith('second-step')).length === 1 ? json({}, 400) : json({ accessToken: 'A'.repeat(43), expiresAt: later(), mfaEnrollmentRequired: false }) : json({ id: 'a', displayName: 'مدير', role: 'ADMIN' }); });
  assert.equal(await session.login('+201012345678', 'synthetic password', ['ADMIN']), null); assert.equal(session.authenticated, false);
  await assert.rejects(session.finishLogin('000000', ['ADMIN']), error => error.message.includes('الكود غلط')); const actor = await session.finishLogin('123456', ['ADMIN']);
  assert.deepEqual([actor.role, actor.mustEnroll, session.authenticated], ['ADMIN', false, true]); assert.deepEqual(calls[2].slice(1), [{ ticket: 'T'.repeat(43), code: '123456' }, undefined]);
});
test('an account that must enrol says so until it is done', async () => {
  const session = new WebSession(async path => path.endsWith('login') ? json({ accessToken: 'A'.repeat(43), expiresAt: later(), mfaEnrollmentRequired: true }) : json({ id: 'a', displayName: 'مدير', role: 'ADMIN' }));
  assert.equal((await session.login('+201012345678', 'synthetic password', ['ADMIN'])).mustEnroll, true); assert.equal(session.enrolled().mustEnroll, false);
});
test('lists accounts strictly and names the next action', () => {
  assert.equal(parseAccounts({ items: [row()], creatableRoles: ['SUPPORT', 'UNKNOWN'] }).creatableRoles.length, 1); for (const bad of [{ role: 'ROOT' }, { canManage: 'yes' }, { version: -1.5 }, { regions: null }]) assert.throws(() => parseAccounts({ items: [row(bad)], creatableRoles: [] }), ApiError);
  assert.deepEqual([row(), row({ isActive: false }), row({ activated: false }), row({ role: 'RIDER' }), row({ role: 'RIDER', riderStatus: 'ACTIVE' })].map(value => accountState(value).label), ['شغال', 'مقفول', 'مستني التفعيل', 'محتاج ملف مندوب', 'شغال']);
  assert.deepEqual(grantsFor('RIDER', 'r1', ['b']), { regionIds: ['r1'] }); assert.deepEqual(grantsFor('MERCHANT', 'r1', ['b']), { branchIds: ['b'] }); assert.throws(() => grantsFor('MERCHANT', 'r1', [])); assert.ok(invitation('سارة', 'ABCDE-23456', 'https://portal.test').includes('ABCDE-23456'));
});
test('draws the same QR codes that an independent reader decoded', () => {
  // Every version from 1 to 10 was decoded with OpenCV when this was written; these two pin the output.
  const digest = text => createHash('sha256').update(JSON.stringify(qrMatrix(text))).digest('hex').slice(0, 16);
  assert.equal(qrMatrix('A').length, 21); assert.equal(qrMatrix('x'.repeat(213)).length, 57); assert.throws(() => qrMatrix('x'.repeat(214)), RangeError); assert.match(qrPath('A').path, /^M4 4h1v1h-1z/);
  assert.deepEqual([digest('A'), digest('otpauth://totp/Tayarak%3A%2B201012345678?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Tayarak&algorithm=SHA1&digits=6&period=30')], ['ad36f22707e8bdd5', 'da52ebca1af0b500']);
});
