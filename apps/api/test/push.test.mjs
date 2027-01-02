import assert from 'node:assert/strict';
import { createVerify, generateKeyPairSync, randomBytes } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { RoadRouting } from '../dist/logistics/routing.js';
import { PrismaService } from '../dist/database/prisma.service.js';
import { fakePushOutbox, pushApple, pushChannel, pushProblems, pushSender, pushTag, sendPendingPushes } from '../dist/notifications/push.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// Push notifications (D9): off by default, only real-order notices, once each, title and ids only.
const rules = { LIVE_COD_MAX_ORDER_PIASTERS: '1000000', LIVE_COD_MAX_OPEN_ORDERS: '5', LIVE_COD_SHOP_ACCEPT_MINUTES: '10', LIVE_COD_WEEK_START: '6' };
const names = ['LIVE_COD_REGIONS', 'LOGISTICS_DISPATCH_ENABLED', 'PUSH_PROVIDER', 'FCM_PROJECT_ID', 'FCM_CREDENTIALS_FILE', 'FCM_TEST_ORIGIN', ...Object.keys(rules)];
let L, db; const saved = {};
const token = () => 'synthetic-device-' + randomBytes(16).toString('hex');

describe('Push notifications', { concurrency: false }, () => {
  before(async () => {
    for (const n of names) saved[n] = process.env[n];
    L = await openRecoveryLab({ vendors: 1 });
    db = L.app.get(PrismaService);
    L.app.get(RoadRouting).provider = { matrix: async (points, vehicle) => { const seconds = points.map(a => points.map(b => a.lat === b.lat && a.lng === b.lng ? 0 : 120)); return { seconds, meters: seconds.map(r => r.map(n => n * 8)), provider: 'test-roads', profile: `osrm-${vehicle.toLowerCase()}`, isMock: false, obtainedAt: Date.now() }; } };
    Object.assign(process.env, { LOGISTICS_DISPATCH_ENABLED: 'true', LIVE_COD_REGIONS: L.region.id }, rules);
    delete process.env.PUSH_PROVIDER;
  }, { timeout: 180_000 });
  after(async () => { await L?.close(); for (const n of names) if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; });

  async function liveOrder(customer) {
    let c = await L.ok(customer, '/cart', 'POST', { regionId: L.region.id });
    c = await L.ok(customer, `/cart/items/${L.products[0].id}`, 'PUT', { qty: 1, expectedVersion: c.version });
    const quote = await L.ok(customer, '/quotes', 'POST', { cartVersion: c.version, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic', destinationLat: 27.009, destinationLng: 31.009, locationConsent: true });
    return L.ok(customer, '/live/orders', 'POST', { cartVersion: c.version, quoteId: quote.id });
  }

  it('checks its settings: off by default, fake only in tests, FCM needs a project and a key file', () => {
    assert.deepEqual(pushProblems({}), []);
    assert.deepEqual(pushProblems({ PUSH_PROVIDER: 'fake', NODE_ENV: 'test' }), []);
    assert.match(pushProblems({ PUSH_PROVIDER: 'fake', NODE_ENV: 'production' })[0], /tests only/);
    assert.equal(pushProblems({ PUSH_PROVIDER: 'fcm', NODE_ENV: 'production' }).length, 2);
    assert.match(pushProblems({ PUSH_PROVIDER: 'sms' })[0], /disabled or fcm/);
  });

  it('registers a phone, sends each real-order notice once with only a title and ids, and never a sandbox one', async () => {
    const customer = await L.user('CUSTOMER'), phone = token();
    assert.equal((await L.api(customer, '/devices', 'POST', { token: phone, platform: 'WINDOWS' })).status, 400);
    assert.equal((await L.ok(customer, '/devices', 'POST', { token: phone, platform: 'ANDROID', appVersion: '0.1.0' })).provider, 'OFF');
    const order = await liveOrder(customer);
    assert.equal(await sendPendingPushes(db), 0, 'off by default: nothing sent');
    process.env.PUSH_PROVIDER = 'fake';
    fakePushOutbox.length = 0;
    assert.ok(await sendPendingPushes(db) >= 1);
    const mine = fakePushOutbox.filter(m => m.token === phone);
    assert.equal(mine.length, 1); assert.equal(mine[0].data.orderId, order.id); assert.equal(mine[0].data.kind, 'ORDER_CREATED');
    assert.deepEqual(Object.keys(mine[0]).sort(), ['data', 'title', 'token']); assert.deepEqual(Object.keys(mine[0].data).sort(), ['kind', 'noticeId', 'orderId']);
    assert.doesNotMatch(mine[0].title, /تجريبي/);
    await sendPendingPushes(db);
    assert.equal(fakePushOutbox.filter(m => m.token === phone).length, 1, 'once');
    // A sandbox order's notice is never pushed.
    const real = L.app.get(RoadRouting).provider;
    L.app.get(RoadRouting).provider = { ...real, matrix: async (points, vehicle) => ({ ...await real.matrix(points, vehicle), provider: 'SYNTHETIC_NOT_ROADS', isMock: true }) };
    let sandbox;
    try { sandbox = await L.order(1); } finally { L.app.get(RoadRouting).provider = real; }
    await sendPendingPushes(db);
    assert.ok(!fakePushOutbox.some(m => m.data.orderId === sandbox.id));
  });

  it('a chat push says which side wrote and which conversation opens, never the text, and skips what was already read', async () => {
    process.env.PUSH_PROVIDER = 'fake';
    const customer = await L.user('CUSTOMER'), phone = token();
    await L.ok(customer, '/devices', 'POST', { token: phone, platform: 'ANDROID' });
    const order = await liveOrder(customer);
    await sendPendingPushes(db);
    const part = await db.vendorOrder.findFirstOrThrow({ where: { orderId: order.id }, include: { branch: { include: { members: { where: { user: { role: 'MERCHANT' } }, take: 1 } } } } });
    const write = async (body, at) => {
      const message = await db.chatMessage.create({ data: { orderId: order.id, channel: part.id, senderId: at.id, senderRole: at.role, clientKey: randomBytes(12).toString('hex'), body } });
      await db.chatNotice.create({ data: { orderId: order.id, channel: part.id, messageId: message.id, recipientId: customer.id } });
      return message;
    };
    const shop = { id: part.branch.members[0].userId, role: 'MERCHANT' };
    fakePushOutbox.length = 0;
    await write('سر المحل', shop);
    await sendPendingPushes(db);
    const [push] = fakePushOutbox.filter(m => m.token === phone);
    assert.equal(push.title, 'رسالة جديدة من المحل');
    assert.deepEqual(push.data, { orderId: order.id, kind: 'CHAT_MESSAGE', noticeId: push.data.noticeId, channel: part.id });
    assert.doesNotMatch(JSON.stringify(push), /سر المحل/);
    assert.equal(pushChannel(push.data.kind), 'tayarak_chat'); assert.equal(pushTag(push.data), `chat-${order.id}-${part.id}`);
    const read = await write('اتقرت', shop);
    await db.chatRead.create({ data: { orderId: order.id, channel: part.id, actorId: customer.id, lastSequence: read.sequence } });
    await sendPendingPushes(db);
    assert.equal(fakePushOutbox.filter(m => m.token === phone).length, 1, 'already read on the screen');
    assert.equal(await db.chatNotice.count({ where: { messageId: read.id, pushedAt: null } }), 0);
  });

  it('moves a token to whoever signed in last, keeps five per person, drops an unregistered one, and forgets on sign-out', async () => {
    process.env.PUSH_PROVIDER = 'fake';
    const a = await L.user('CUSTOMER'), b = await L.user('CUSTOMER'), shared = token();
    await L.ok(a, '/devices', 'POST', { token: shared, platform: 'ANDROID' });
    await L.ok(b, '/devices', 'POST', { token: shared, platform: 'ANDROID' });
    assert.equal((await db.deviceToken.findUniqueOrThrow({ where: { token: shared } })).userId, b.id);
    for (let i = 0; i < 6; i++) await L.ok(a, '/devices', 'POST', { token: token(), platform: 'ANDROID' });
    assert.equal(await db.deviceToken.count({ where: { userId: a.id } }), 5);
    await L.ok(a, '/devices', 'DELETE', { token: shared });
    assert.equal(await db.deviceToken.count({ where: { token: shared } }), 1, 'a cannot remove b\'s phone');
    await L.ok(b, '/devices', 'DELETE', { token: shared });
    assert.equal(await db.deviceToken.count({ where: { token: shared } }), 0);
    const gone = 'unregistered-' + randomBytes(16).toString('hex');
    await L.ok(b, '/devices', 'POST', { token: gone, platform: 'ANDROID' });
    await liveOrder(b);
    await sendPendingPushes(db);
    assert.equal(await db.deviceToken.count({ where: { token: gone } }), 0, 'FCM said the app is gone');
  });

  it('a phone whose session was ended from elsewhere gets nothing more; the one that stays signed in goes on', async () => {
    process.env.PUSH_PROVIDER = 'fake';
    const customer = await L.user('CUSTOMER'), base = await L.app.getUrl(), here = token(), lost = token(), unknown = token();
    const act = async (path, bearer) => { const r = await fetch(`${base}/api/auth/${path}`, { method: 'POST', headers: { Authorization: `Bearer ${bearer}` } }); assert.equal(r.status, 204, path); };
    const mine = async () => (await db.deviceToken.findMany({ where: { userId: customer.id }, select: { token: true } })).map(d => d.token);
    await L.ok(customer, '/devices', 'POST', { token: lost, platform: 'ANDROID' });
    await db.deviceToken.create({ data: { userId: customer.id, token: unknown, platform: 'ANDROID' } }); // registered before sessions were noted
    await L.signIn(customer); // another phone
    await L.ok(customer, '/devices', 'POST', { token: here, platform: 'ANDROID' });
    await act('sessions/end-others', L.tokenOf(customer));
    assert.deepEqual(await mine(), [here]);
    fakePushOutbox.length = 0; const order = await liveOrder(customer); await sendPendingPushes(db);
    assert.deepEqual(fakePushOutbox.filter(m => m.data.orderId === order.id && [here, lost, unknown].includes(m.token)).map(m => m.token), [here]);
    // The same phone signs in again: its device follows the new session.
    await L.signIn(customer); await L.ok(customer, '/devices', 'POST', { token: here, platform: 'ANDROID' });
    await act('sessions/end-others', L.tokenOf(customer)); assert.deepEqual(await mine(), [here]);
    // Signing out on the phone itself takes that phone, also when the app could not do it first, and no other.
    const left = L.tokenOf(customer), other = token();
    await L.signIn(customer); await L.ok(customer, '/devices', 'POST', { token: other, platform: 'ANDROID' });
    await act('logout', left); assert.deepEqual(await mine(), [other]);
    await L.ok(await L.user('SUPER_ADMIN'), `/admin/users/${customer.id}/sessions/revoke`, 'POST', { reason: 'Synthetic: phone reported lost' });
    assert.deepEqual(await mine(), [], 'staff ended every session');
  });

  it('registers an iPhone and sends to it', async () => {
    const customer = await L.user('CUSTOMER'), phone = token();
    process.env.PUSH_PROVIDER = 'fake';
    assert.equal((await L.ok(customer, '/devices', 'POST', { token: phone, platform: 'IOS', appVersion: '1.0.27' })).provider, 'ON');
    assert.equal((await db.deviceToken.findUniqueOrThrow({ where: { token: phone } })).platform, 'IOS');
    await liveOrder(customer); fakePushOutbox.length = 0;
    await sendPendingPushes(db);
    assert.equal(fakePushOutbox.filter(m => m.token === phone).length, 1);
    // Apple refuses an id longer than 64, and a refused send would drop the phone.
    assert.ok(pushApple({ orderId: 'o'.repeat(80), kind: 'CHAT_MESSAGE', noticeId: 'n', channel: 'rider' }).headers['apns-collapse-id'].length <= 64);
  });

  it('talks FCM HTTP v1 with a signed service-account token (local stand-in, no Google call)', async () => {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const seen = [];
    const server = createServer((req, res) => {
      let body = ''; req.on('data', c => { body += c; }); req.on('end', () => {
        if (req.url === '/token') {
          const jwt = new URLSearchParams(body).get('assertion'), [h, p, s] = jwt.split('.');
          const ok = createVerify('RSA-SHA256').update(`${h}.${p}`).verify(publicKey, Buffer.from(s, 'base64url'));
          seen.push({ kind: 'token', ok, scope: JSON.parse(Buffer.from(p, 'base64url')).scope });
          res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ access_token: 'synthetic-access', expires_in: 3600 })); return;
        }
        seen.push({ kind: 'send', url: req.url, auth: req.headers.authorization, body: JSON.parse(body) });
        res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"name":"projects/x/messages/1"}');
      });
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    try {
      const origin = `http://127.0.0.1:${server.address().port}`, dir = mkdtempSync(join(tmpdir(), 'fcm-'));
      const file = join(dir, 'key.json');
      writeFileSync(file, JSON.stringify({ client_email: 'synthetic@tayarak-test.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }), token_uri: `${origin}/token` }));
      Object.assign(process.env, { PUSH_PROVIDER: 'fcm', FCM_PROJECT_ID: 'tayarak-test', FCM_CREDENTIALS_FILE: file, FCM_TEST_ORIGIN: origin });
      assert.deepEqual(pushProblems(process.env), []);
      assert.equal(await pushSender().send({ token: 'device-token-synthetic-0001', title: 'طلبك اتسلّم', data: { orderId: 'o1', kind: 'LIVE_DELIVERED', noticeId: 'n1' } }), 'SENT');
      assert.deepEqual(seen.map(s => s.kind), ['token', 'send']);
      assert.equal(seen[0].ok, true); assert.equal(seen[0].scope, 'https://www.googleapis.com/auth/firebase.messaging');
      assert.equal(seen[1].url, '/v1/projects/tayarak-test/messages:send'); assert.equal(seen[1].auth, 'Bearer synthetic-access');
      assert.deepEqual(seen[1].body.message.data, { orderId: 'o1', kind: 'LIVE_DELIVERED', noticeId: 'n1' });
      assert.deepEqual(seen[1].body.message.android, { priority: 'high', notification: { channel_id: 'tayarak_orders', tag: 'n1', sound: 'default' } });
      assert.deepEqual(seen[1].body.message.apns, { headers: { 'apns-priority': '10', 'apns-collapse-id': 'n1' }, payload: { aps: { sound: 'default' } } });
    } finally { server.close(); for (const n of ['FCM_PROJECT_ID', 'FCM_CREDENTIALS_FILE', 'FCM_TEST_ORIGIN']) delete process.env[n]; process.env.PUSH_PROVIDER = 'fake'; }
  });
});
