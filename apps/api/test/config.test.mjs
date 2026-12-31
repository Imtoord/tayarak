import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ConfigError, isSandboxSetting, loadConfig, mayLoadEnvFile, parseTrustProxy, staffMfaRequired } from '../dist/config.js';
import { reviewWindowDays } from '../dist/reviews/review-config.js';

// Synthetic values only. The password is a marker that must never appear in any message.
const key = 'ab'.repeat(32);
const secret = 'synthetic-secret-marker';
const db = (name) => `postgresql://tayarak:${secret}@127.0.0.1:5432/${name}?schema=public`;
const base = {
  development: { NODE_ENV: 'development', DATABASE_URL: db('tayarak_dev'), IDENTITY_STAFF_MFA_REQUIRED: 'false' },
  test: { NODE_ENV: 'test', DATABASE_URL: db('tayarak_test') },
  staging: { NODE_ENV: 'staging', DATABASE_URL: db('tayarak_staging'), IDENTITY_MFA_KEY: key, CLIENT_ORIGINS: 'https://staging.example.test' },
  production: { NODE_ENV: 'production', DATABASE_URL: db('tayarak'), IDENTITY_MFA_KEY: key, CLIENT_ORIGINS: 'https://portal.example.test' },
};

function refused(env) {
  try { loadConfig(env); } catch (error) {
    assert.ok(error instanceof ConfigError);
    assert.ok(!error.message.includes(secret) && !error.message.includes(key), 'messages never carry values');
    return error.problems.join('\n');
  }
  assert.fail('configuration was accepted');
}

test('safe baseline configurations start', () => {
  for (const [name, env] of Object.entries(base)) {
    const config = loadConfig(env);
    assert.equal(config.environment, name);
    assert.equal(config.host, '127.0.0.1');
    assert.equal(config.port, 3001);
  }
  assert.equal(loadConfig(base.production).staffMfaRequired, false);
  assert.equal(loadConfig(base.development).staffMfaRequired, false);
  assert.deepEqual(loadConfig({ ...base.production, CLIENT_ORIGINS: 'https://a.example.test,https://b.example.test', API_PORT: '8080', API_HOST: '0.0.0.0' }).clientOrigins, ['https://a.example.test', 'https://b.example.test']);
});

test('NODE_ENV must be a known environment', () => {
  for (const value of [undefined, '', 'prod', 'Production', 'dev'])
    assert.match(refused({ ...base.production, NODE_ENV: value }), /NODE_ENV must be one of/);
});

test('every sandbox switch is refused outside test, whatever it is called', () => {
  const names = ['CHAT_SANDBOX_ENABLED', 'FINANCE_SANDBOX_ENABLED', 'FINANCE_SANDBOX_WRITES_ENABLED', 'FINANCE_SANDBOX_MOCK_PROVIDER_ENABLED', 'FINANCE_SANDBOX_MOCK_HMAC_KEY', 'FINANCE_SANDBOX_OUTGOING_ENABLED',
    'CUSTOMER_SANDBOX_JOURNEY_ENABLED', 'CUSTOMER_SANDBOX_CHECKOUT_ENABLED', 'SANDBOX_PICKUP_READS_ENABLED', 'SANDBOX_CUSTODY_DECLARATIONS_ENABLED', 'SANDBOX_CUSTODY_HISTORY_ENABLED',
    'SANDBOX_PICKUP_ACKNOWLEDGEMENTS_ENABLED', 'SANDBOX_DELIVERY_STATEMENTS_ENABLED', 'SANDBOX_DELIVERY_STATEMENTS_WRITES_ENABLED', 'SANDBOX_DELIVERY_COMPLETION_ENABLED',
    'SANDBOX_DELIVERY_COMPLETION_WRITES_ENABLED', 'SANDBOX_RECOVERY_ENABLED', 'SANDBOX_RECOVERY_WRITES_ENABLED', 'SANDBOX_SETTLEMENTS_ENABLED', 'SANDBOX_SETTLEMENTS_WRITES_ENABLED',
    'IDENTITY_SANDBOX_SMS_ENABLED', 'ALLOW_SYNTHETIC_FINANCE_LAB', 'ALLOW_SYNTHETIC_CHAT_PURGE', 'ALLOW_SYNTHETIC_DEMO', 'PHASE2_TEST_CHECKOUT', 'SANDBOX_SOMETHING_ADDED_LATER'];
  for (const name of names) {
    assert.ok(isSandboxSetting(name), name);
    for (const environment of ['development', 'staging', 'production']) {
      for (const value of ['true', 'TRUE', ' true', '1', 'yes', key])
        assert.match(refused({ ...base[environment], [name]: value }), new RegExp(`sandbox settings must be off.*${name}`), `${environment} ${name}=${value}`);
      for (const value of [undefined, '', 'false', 'FALSE', ' false ']) loadConfig({ ...base[environment], [name]: value });
    }
    loadConfig({ ...base.test, [name]: 'true' });
  }
  for (const name of ['SUPPORT_DESK_ENABLED', 'LOGISTICS_DISPATCH_ENABLED', 'DISPATCH_WORKER_ENABLED', 'ROUTE_GEOMETRY_ENABLED', 'SANDBOXED', 'MYSANDBOX_FLAG'])
    assert.equal(isSandboxSetting(name), false, name);
});

test('a _test database is refused outside test', () => {
  for (const environment of ['development', 'staging', 'production'])
    assert.match(refused({ ...base[environment], DATABASE_URL: db('tayarak_test') }), /_test database/);
  loadConfig({ ...base.production, DATABASE_URL: db('tayarak_testing') });
});

test('DATABASE_URL must be a PostgreSQL URL', () => {
  for (const value of [undefined, '', 'not a url', 'mysql://u:p@h/db'])
    assert.match(refused({ ...base.production, DATABASE_URL: value }), /DATABASE_URL must be a postgresql/);
  loadConfig({ ...base.production, DATABASE_URL: 'postgres://u:p@h/tayarak' });
});

test('staff two-step sign-in is off in every environment unless it is turned on', () => {
  for (const NODE_ENV of ['production', 'staging', 'development', 'test'])
    for (const [IDENTITY_STAFF_MFA_REQUIRED, expected] of [[undefined, false], ['', false], ['false', false], ['FALSE', false], ['true', true], [' TRUE ', true]])
      assert.equal(staffMfaRequired({ NODE_ENV, IDENTITY_STAFF_MFA_REQUIRED }), expected, `${NODE_ENV} ${IDENTITY_STAFF_MFA_REQUIRED}`);
  for (const environment of ['staging', 'production']) {
    assert.equal(loadConfig({ ...base[environment], IDENTITY_STAFF_MFA_REQUIRED: 'false' }).staffMfaRequired, false);
    assert.equal(loadConfig({ ...base[environment], IDENTITY_STAFF_MFA_REQUIRED: 'true' }).staffMfaRequired, true);
    for (const value of ['yes', '1', 'ture']) assert.match(refused({ ...base[environment], IDENTITY_STAFF_MFA_REQUIRED: value }), /IDENTITY_STAFF_MFA_REQUIRED must be true or false/);
  }
});

test('a valid two-step key is required in staging and production, and wherever two-step sign-in is required', () => {
  for (const value of [undefined, '', 'short', 'AB'.repeat(32), 'g'.repeat(64), `${key}00`])
    for (const environment of ['staging', 'production']) assert.match(refused({ ...base[environment], IDENTITY_MFA_KEY: value }), /IDENTITY_MFA_KEY must be 64 lowercase hex/);
  for (const environment of ['development', 'test']) {
    loadConfig(base[environment]);
    assert.match(refused({ ...base[environment], IDENTITY_STAFF_MFA_REQUIRED: 'true' }), /IDENTITY_MFA_KEY/);
    assert.equal(loadConfig({ ...base[environment], IDENTITY_STAFF_MFA_REQUIRED: 'true', IDENTITY_MFA_KEY: key }).staffMfaRequired, true);
  }
});

test('browser origins must be set and HTTPS in staging and production', () => {
  for (const environment of ['staging', 'production']) {
    const { CLIENT_ORIGINS, ...missing } = base[environment];
    assert.match(refused(missing), /CLIENT_ORIGINS must be set/);
    assert.match(refused({ ...missing, ADMIN_ORIGIN: 'https://portal.example.test' }), /CLIENT_ORIGINS must be set/);
    assert.match(refused({ ...base[environment], CLIENT_ORIGINS: 'http://localhost:3000' }), /must all be https/);
    assert.match(refused({ ...base[environment], CLIENT_ORIGINS: 'https://ok.example.test,http://127.0.0.1:3000' }), /must all be https/);
    assert.match(refused({ ...base[environment], CLIENT_ORIGINS: '*' }), /comma-separated list of exact origins/);
  }
  assert.deepEqual(loadConfig(base.development).clientOrigins, ['http://localhost:3000']);
  assert.deepEqual(loadConfig({ ...base.development, ADMIN_ORIGIN: 'http://127.0.0.1:3100' }).clientOrigins, ['http://127.0.0.1:3100']);
  assert.match(refused({ ...base.development, CLIENT_ORIGINS: 'http://example.com' }), /exact origins/);
});

test('routing provider and port are checked', () => {
  assert.match(refused({ ...base.production, ROUTES_PROVIDER: 'graphopper' }), /ROUTES_PROVIDER/);
  assert.match(refused({ ...base.production, ROUTES_PROVIDER: 'mock' }), /ROUTES_PROVIDER/);
  for (const value of ['disabled', 'graphhopper', undefined]) loadConfig({ ...base.production, ROUTES_PROVIDER: value });
  for (const value of ['0', '70000', 'abc', '3001.5']) assert.match(refused({ ...base.production, API_PORT: value }), /API_PORT/);
});

test('all problems are reported together', () => {
  const problems = refused({ NODE_ENV: 'production', DATABASE_URL: db('tayarak_test'), FINANCE_SANDBOX_ENABLED: 'true', PHASE2_TEST_CHECKOUT: 'true' });
  for (const part of ['FINANCE_SANDBOX_ENABLED, PHASE2_TEST_CHECKOUT', '_test database', 'IDENTITY_MFA_KEY', 'CLIENT_ORIGINS must be set']) assert.ok(problems.includes(part), part);
});

test('.env is read only outside staging and production', () => {
  for (const [NODE_ENV, expected] of [['development', true], ['test', true], [undefined, true], ['staging', false], ['production', false]])
    assert.equal(mayLoadEnvFile({ NODE_ENV }), expected, String(NODE_ENV));
});

test('the built server refuses to start with unsafe settings, before touching the database, without printing values', () => {
  const main = fileURLToPath(new URL('../dist/main.js', import.meta.url));
  const env = { ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}), PATH: process.env.PATH ?? '', NODE_ENV: 'production', DATABASE_URL: db('tayarak_test'), IDENTITY_MFA_KEY: key, CLIENT_ORIGINS: 'https://portal.example.test', CUSTOMER_SANDBOX_CHECKOUT_ENABLED: 'true', API_PORT: '1' };
  const run = spawnSync(process.execPath, [main], { env, encoding: 'utf8', timeout: 20000, windowsHide: true });
  assert.equal(run.status, 1, run.stderr);
  assert.match(run.stderr, /API configuration refused/);
  assert.match(run.stderr, /CUSTOMER_SANDBOX_CHECKOUT_ENABLED/);
  assert.match(run.stderr, /_test database/);
  assert.ok(!run.stderr.includes(secret) && !run.stdout.includes(secret) && !run.stderr.includes(key));
});

test('TRUST_PROXY: loopback by default, else a small hop count or exact proxy addresses and ranges', () => {
  for (const value of [undefined, '', ' ', 'loopback']) assert.equal(parseTrustProxy(value), 'loopback');
  assert.equal(parseTrustProxy('1'), 1);
  assert.equal(parseTrustProxy('5'), 5);
  assert.deepEqual(parseTrustProxy('172.30.0.2'), ['172.30.0.2']);
  assert.deepEqual(parseTrustProxy('loopback, 172.30.0.0/24,172.30.0.0/24, fd00::/64, 10.0.0.0/8'), ['loopback', '172.30.0.0/24', 'fd00::/64', '10.0.0.0/8']);
  for (const value of ['true', 'false', '*', '0', '6', '-1', '1.5', 'all', 'uniquelocal', 'linklocal', '0.0.0.0', '::', '0.0.0.0/0', '10.0.0.0/7', '::/0', 'fd00::/16',
    '10.0.0.1/33', '10.0.0.1/', '10.0.0.1/8/8', '300.1.1.1', 'proxy.example.test', '10.0.0.1,,10.0.0.2', Array(11).fill('10.0.0.1').join(',')])
    assert.throws(() => parseTrustProxy(value), Error, String(value));
  assert.deepEqual(loadConfig({ ...base.production, TRUST_PROXY: '172.30.0.2' }).trustProxy, ['172.30.0.2']);
  assert.equal(loadConfig(base.production).trustProxy, 'loopback');
  assert.match(refused({ ...base.production, TRUST_PROXY: 'true' }), /TRUST_PROXY must be/);
});

test('REVIEW_WINDOW_DAYS may stay unset, but a value that is set must be a number of days', () => {
  assert.doesNotThrow(() => loadConfig(base.production));
  assert.equal(loadConfig({ ...base.production, REVIEW_WINDOW_DAYS: '30' }).environment, 'production');
  for (const value of ['0', '366', '-1', '1.5', 'soon', '3 0']) assert.match(refused({ ...base.production, REVIEW_WINDOW_DAYS: value }), /REVIEW_WINDOW_DAYS must be/, value);
  assert.equal(reviewWindowDays({}), null); assert.equal(reviewWindowDays({ REVIEW_WINDOW_DAYS: '' }), null); assert.equal(reviewWindowDays({ REVIEW_WINDOW_DAYS: ' 14 ' }), 14);
});
