import assert from 'node:assert/strict';
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from 'node:crypto';
import { createServer } from 'node:http';
import { after, before, describe, it } from 'node:test';
import { RoadRouting } from '../dist/logistics/routing.js';
import { PrismaService } from '../dist/database/prisma.service.js';
import { DispatchService } from '../dist/logistics/dispatch.js';
import { sendPendingPushes } from '../dist/notifications/push.js';
import { encryptForBrowser, webPushProblems, webSubscription } from '../dist/notifications/web-push.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// Browser push for the shops' portal: off by default, only the browsers' own push services, a body only that browser
// opens, and one alert per notice.
const rules = { LIVE_COD_MAX_ORDER_PIASTERS: '1000000', LIVE_COD_MAX_OPEN_ORDERS: '5', LIVE_COD_SHOP_ACCEPT_MINUTES: '10', LIVE_COD_WEEK_START: '6' };
const names = [...Object.keys(rules), 'LOGISTICS_DISPATCH_ENABLED', 'WEB_PUSH_PRIVATE_KEY', 'WEB_PUSH_SUBJECT', 'WEB_PUSH_TEST_ORIGIN', 'PUSH_PROVIDER', 'LIVE_COD_REGIONS'];
const saved = Object.fromEntries(names.map(n => [n, process.env[n]]));
const pair = createECDH('prime256v1'); pair.generateKeys();
const key = Buffer.concat([Buffer.alloc(32), pair.getPrivateKey()]).subarray(-32).toString('base64url');
function browser(origin) {
  const own = createECDH('prime256v1'); own.generateKeys(); const auth = randomBytes(16), path = `/push/${randomBytes(8).toString('hex')}`;
  const open = body => {
    const salt = body.subarray(0, 16), theirs = body.subarray(21, 21 + body[20]), data = body.subarray(21 + body[20]);
    const shared = Buffer.from(hkdfSync('sha256', own.computeSecret(theirs), auth, Buffer.concat([Buffer.from('WebPush: info\0'), own.getPublicKey(), theirs]), 32));
    const d = createDecipheriv('aes-128-gcm', Buffer.from(hkdfSync('sha256', shared, salt, 'Content-Encoding: aes128gcm\0', 16)), Buffer.from(hkdfSync('sha256', shared, salt, 'Content-Encoding: nonce\0', 12)));
    d.setAuthTag(data.subarray(-16));
    return JSON.parse(Buffer.concat([d.update(data.subarray(0, -16)), d.final()]).subarray(0, -1).toString());
  };
  return { path, open, subscription: { endpoint: origin + path, keys: { p256dh: own.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } } };
}

describe('Browser push', { concurrency: false }, () => {
  let L, db, server, origin, answer = 201; const got = [];
  before(async () => {
    L = await openRecoveryLab({ vendors: 1 }); db = L.app.get(PrismaService);
    server = createServer((req, res) => { const chunks = []; req.on('data', c => chunks.push(c)).on('end', () => { got.push({ path: req.url, headers: req.headers, body: Buffer.concat(chunks) }); res.statusCode = answer; res.end(); }); });
    await new Promise(done => server.listen(0, '127.0.0.1', done)); origin = `http://127.0.0.1:${server.address().port}`;
    for (const n of names) delete process.env[n];
    L.app.get(RoadRouting).provider = { matrix: async (points, vehicle) => { const seconds = points.map(a => points.map(b => a.lat === b.lat && a.lng === b.lng ? 0 : 120)); return { seconds, meters: seconds.map(r => r.map(n => n * 8)), provider: 'test-roads', profile: `osrm-${vehicle.toLowerCase()}`, isMock: false, obtainedAt: Date.now() }; } };
    Object.assign(process.env, { LOGISTICS_DISPATCH_ENABLED: 'true', LIVE_COD_REGIONS: L.region.id }, rules);
  }, { timeout: 180_000 });
  after(async () => { server?.close(); await L?.close(); for (const n of names) if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; });
  async function liveOrder(customer) {
    let c = await L.ok(customer, '/cart', 'POST', { regionId: L.region.id });
    c = await L.ok(customer, `/cart/items/${L.products[0].id}`, 'PUT', { qty: 1, expectedVersion: c.version });
    const quote = await L.ok(customer, '/quotes', 'POST', { cartVersion: c.version, vehicleType: 'MOTORCYCLE', destinationText: 'Synthetic', destinationLat: 27.009, destinationLng: 31.009, locationConsent: true });
    return L.ok(customer, '/live/orders', 'POST', { cartVersion: c.version, quoteId: quote.id });
  }

  const on = () => Object.assign(process.env, { WEB_PUSH_PRIVATE_KEY: key, WEB_PUSH_SUBJECT: 'https://portal.example', WEB_PUSH_TEST_ORIGIN: origin });

  it('encrypts exactly as the example of RFC 8291', () => {
    const body = encryptForBrowser('When I grow up, I want to be a watermelon', { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' },
      Buffer.from('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', 'base64url'), Buffer.from('DGv6ra1nlYgDCS1FRnbzlw', 'base64url'));
    assert.equal(body.toString('base64url'), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
  });

  it('checks its settings and calls only the browsers’ own push services', () => {
    assert.deepEqual(webPushProblems({}), []);
    assert.deepEqual(webPushProblems({ WEB_PUSH_PRIVATE_KEY: key, WEB_PUSH_SUBJECT: 'https://portal.example' }), []);
    assert.equal(webPushProblems({ WEB_PUSH_PRIVATE_KEY: 'short', WEB_PUSH_SUBJECT: '' }).length, 2);
    assert.match(webPushProblems({ WEB_PUSH_PRIVATE_KEY: key, WEB_PUSH_SUBJECT: 'https://p.example', WEB_PUSH_TEST_ORIGIN: 'http://x', NODE_ENV: 'production' })[0], /test only/);
    const { keys } = browser('').subscription, read = endpoint => webSubscription(JSON.stringify({ endpoint, keys }), {});
    for (const good of ['https://fcm.googleapis.com/fcm/send/a', 'https://updates.push.services.mozilla.com/wpush/v2/a', 'https://web.push.apple.com/a', 'https://wns2-par02p.notify.windows.com/w/?token=a']) assert.equal(read(good)?.endpoint, good);
    for (const bad of ['http://fcm.googleapis.com/a', 'https://fcm.googleapis.com.evil.example/a', 'https://evilpush.apple.com/a', 'https://127.0.0.1/a', 'https://fcm.googleapis.com:8443/a', 'https://u:p@fcm.googleapis.com/a', 'nonsense']) assert.equal(read(bad), null, bad);
    assert.equal(webSubscription(JSON.stringify({ endpoint: 'https://fcm.googleapis.com/a', keys: { ...keys, p256dh: Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 7)]).toString('base64url') } }), {}), null, 'not a point of the curve');
  });

  it('tells the shop’s browser once, signed and readable only there, and forgets a browser that is gone', async () => {
    const order = await liveOrder(await L.user('CUSTOMER')), part = await db.vendorOrder.findFirstOrThrow({ where: { orderId: order.id } }), shop = L.merchantOf(part.branchId), one = browser(origin), token = JSON.stringify({ expirationTime: null, ...one.subscription });
    assert.equal((await L.ok(shop, '/devices/web-key')).publicKey, null, 'off by default');
    on();
    const { publicKey } = await L.ok(shop, '/devices/web-key');
    assert.equal(publicKey, pair.getPublicKey().toString('base64url'));
    assert.equal((await L.api(shop, '/devices', 'POST', { token: JSON.stringify({ ...one.subscription, endpoint: 'https://internal.example/x' }), platform: 'WEB' })).status, 400);
    assert.equal((await L.ok(shop, '/devices', 'POST', { token, platform: 'WEB' })).provider, 'ON');
    await L.ok(shop, '/devices', 'POST', { token, platform: 'WEB' });
    assert.equal(await db.deviceToken.count({ where: { userId: shop.id } }), 1, 'the same browser is one row');
    got.length = 0;
    assert.equal((await L.ok(shop, '/devices/test', 'POST', { token })).sent, true); assert.equal(one.open(got[0].body).kind, 'TEST');
    assert.equal((await L.ok(await L.user('CUSTOMER'), '/devices/test', 'POST', { token })).sent, false, 'only the person’s own browser');
    const notice = kind => db.chatNotice.create({ data: { orderId: order.id, kind, channel: part.id, messageId: `synthetic:${randomBytes(6).toString('hex')}`, recipientId: shop.id } });
    await db.chatNotice.updateMany({ where: { pushedAt: null }, data: { pushedAt: new Date() } });
    const row = await notice('ORDER_CREATED');
    got.length = 0;
    assert.equal(await sendPendingPushes(db), 1);
    assert.equal(got.length, 1); assert.equal(got[0].path, one.path);
    assert.deepEqual(one.open(got[0].body), { title: 'طلب جديد اتسجل', tag: row.id, orderId: order.id, kind: 'ORDER_CREATED', noticeId: row.id });
    assert.equal(got[0].headers['content-encoding'], 'aes128gcm'); assert.equal(got[0].headers.ttl, '600');
    const [, jwt, k] = /^vapid t=([^,]+), k=(.+)$/.exec(got[0].headers.authorization), [head, claims, signature] = jwt.split('.'), raw = Buffer.from(k, 'base64url');
    assert.equal(k, publicKey); assert.equal(JSON.parse(Buffer.from(claims, 'base64url')).aud, origin);
    const open = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') } });
    assert.ok(verify('sha256', Buffer.from(`${head}.${claims}`), { key: open, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url')));
    assert.equal(await sendPendingPushes(db), 0, 'once');

    // One browser reached and another failing: the first is not rung again every round.
    const two = browser(origin); await L.ok(shop, '/devices', 'POST', { token: JSON.stringify(two.subscription), platform: 'WEB' });
    server.removeAllListeners('request'); server.on('request', (req, res) => { got.push({ path: req.url }); req.resume(); res.statusCode = req.url === two.path ? 500 : 201; res.end(); });
    got.length = 0; await notice('VENDOR_STATUS'); await notice('VENDOR_READY');
    assert.equal(await sendPendingPushes(db), 0, 'no alert for what the shop itself just did');
    await notice('LIVE_SHOP_PAID');
    assert.equal(await sendPendingPushes(db), 1); assert.equal(await sendPendingPushes(db), 0);
    assert.equal(got.filter(g => g.path === one.path).length, 1);

    await L.ok(shop, '/devices', 'DELETE', { token: JSON.stringify(two.subscription) });
    server.removeAllListeners('request'); server.on('request', (req, res) => { req.resume(); res.statusCode = 410; res.end(); });
    await notice('ORDER_ASSIGNED'); await sendPendingPushes(db);
    assert.equal(await db.deviceToken.count({ where: { userId: shop.id } }), 0, 'a browser that is gone is forgotten');
  });

  it('a push service that does not answer holds up neither the dispatch round nor the other browsers', async () => {
    on();
    const dispatch = L.app.get(DispatchService), order = await liveOrder(await L.user('CUSTOMER')), part = await db.vendorOrder.findFirstOrThrow({ where: { orderId: order.id } });
    await db.chatNotice.updateMany({ where: { pushedAt: null }, data: { pushedAt: new Date() } });
    const person = async () => { const user = await L.user('MERCHANT'), one = browser(origin); await db.deviceToken.create({ data: { userId: user.id, token: JSON.stringify(one.subscription), platform: 'WEB' } }); return { user, path: one.path }; };
    const notice = to => db.chatNotice.create({ data: { orderId: order.id, kind: 'ORDER_CREATED', channel: part.id, messageId: `synthetic:${randomBytes(6).toString('hex')}`, recipientId: to.user.id } });
    // The two silent browsers were written to first, twice each: one after the other, that is 40 seconds.
    const silent = [await person(), await person()], fine = await person(), waiting = [];
    for (const one of silent) for (let i = 0; i < 2; i++) waiting.push(await notice(one));
    const theirs = await notice(fine), hung = [], arrived = path => got.filter(g => g.path === path).length;
    got.length = 0;
    server.removeAllListeners('request'); server.on('request', (req, res) => { got.push({ path: req.url }); req.resume(); if (silent.some(one => one.path === req.url)) hung.push(res); else { res.statusCode = 201; res.end(); } });
    const beatAt = async () => (await db.serviceHeartbeat.findUnique({ where: { name: 'dispatch-worker' } }))?.at.getTime() ?? 0;
    const before = await beatAt(), start = Date.now();
    assert.equal(await dispatch.leaderTick(), true);
    assert.ok(Date.now() - start < 5000, `the dispatch round took ${Date.now() - start} ms`); assert.ok(await beatAt() > before, 'and says that it ran');
    const round = dispatch.pushTick(), again = dispatch.pushTick();
    for (let i = 0; i < 40 && !arrived(fine.path); i++) await new Promise(done => setTimeout(done, 100));
    assert.equal(arrived(fine.path), 1, 'the other browser is told while the silent ones are still waited for');
    assert.deepEqual([await round, await again], [true, true]);
    assert.ok(Date.now() - start < 20_000, `the push round took ${Date.now() - start} ms`);
    assert.deepEqual(silent.map(one => arrived(one.path)), [1, 1], 'a silent browser is waited for once, not once for each notice');
    const next = Date.now(); assert.equal(await dispatch.pushTick(), true);
    assert.ok(Date.now() - next < 5000); assert.equal(arrived(fine.path), 1, 'no notice twice');
    assert.ok((await db.chatNotice.findUniqueOrThrow({ where: { id: theirs.id } })).pushedAt);
    assert.equal(await db.chatNotice.count({ where: { id: { in: waiting.map(n => n.id) }, pushedAt: null } }), 4, 'theirs are tried again later');
    for (const res of hung) res.destroy();
    await db.chatNotice.updateMany({ where: { pushedAt: null }, data: { pushedAt: new Date() } });

    // The worker stops in the middle of a round: what is on its way is finished and marked, nothing new starts.
    const mine = [await notice(fine), await notice(fine), await notice(fine)], stopping = new DispatchService(db, dispatch.routing, dispatch.mutations);
    server.removeAllListeners('request'); server.on('request', (req, res) => { got.push({ path: req.url }); req.resume(); setTimeout(() => { res.statusCode = 201; res.end(); }, 700); });
    got.length = 0; void stopping.pushTick();
    for (let i = 0; i < 40 && !got.length; i++) await new Promise(done => setTimeout(done, 50));
    await stopping.onModuleDestroy();
    assert.equal(arrived(fine.path), 1);
    assert.equal(await db.chatNotice.count({ where: { id: { in: mine.map(n => n.id) }, pushedAt: null } }), 2);
  });
});
