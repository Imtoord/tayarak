import assert from 'node:assert/strict';
import { createDecipheriv, createECDH, hkdfSync, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { after, before, describe, it } from 'node:test';
import { PrismaService } from '../dist/database/prisma.service.js';
import { resetStaffAlertClock, sendStaffAlerts } from '../dist/management/inbox.js';
import { webPushSender } from '../dist/notifications/web-push.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// The admin's bell and its browser alerts (docs/production/STAFF_INBOX.md): only the admin's regions, one alert per new
// item, nothing for what waited before.
const names = ['WEB_PUSH_PRIVATE_KEY', 'WEB_PUSH_SUBJECT', 'WEB_PUSH_TEST_ORIGIN'];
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
  return { path, open, token: JSON.stringify({ endpoint: origin + path, keys: { p256dh: own.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } }) };
}

describe('Staff inbox', { concurrency: false }, () => {
  let L, db, server, origin, other; const got = [];
  before(async () => {
    L = await openRecoveryLab({ vendors: 1 }); db = L.app.get(PrismaService);
    server = createServer((req, res) => { const chunks = []; req.on('data', c => chunks.push(c)).on('end', () => { got.push({ path: req.url, body: Buffer.concat(chunks) }); res.statusCode = 201; res.end(); }); });
    await new Promise(done => server.listen(0, '127.0.0.1', done)); origin = `http://127.0.0.1:${server.address().port}`;
    Object.assign(process.env, { WEB_PUSH_PRIVATE_KEY: key, WEB_PUSH_SUBJECT: 'https://portal.example', WEB_PUSH_TEST_ORIGIN: origin });
    other = await db.region.create({ data: { slug: 'inbox-other-' + randomBytes(4).toString('hex'), name: 'Synthetic other region' } });
  }, { timeout: 180_000 });
  after(async () => { server?.close(); await L?.close(); for (const n of names) if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; });

  const join = (regionId, kind = 'RIDER', createdAt = new Date()) => db.joinRequest.create({ data: { kind, regionId, name: 'Synthetic applicant', phone: '+201000000' + String(Math.floor(Math.random() * 900) + 100), createdAt } });
  const count = (inbox, kind) => inbox.items.find(row => row.key === kind)?.count ?? 0;

  it('counts what waits in the admin’s own regions only, and only for admins', async () => {
    const elsewhere = await L.user('ADMIN', 'Other admin'); await db.regionMembership.create({ data: { userId: elsewhere.id, regionId: other.id } });
    const top = await L.user('SUPER_ADMIN');
    const before = await L.ok(L.admin, '/admin/inbox');
    await join(L.region.id); await join(L.region.id, 'SHOP'); await join(other.id);
    const product = await db.product.create({ data: { branchId: L.branches[0].id, name: 'Synthetic waiting product', pricePiasters: 1000, isApproved: false } });
    const mine = await L.ok(L.admin, '/admin/inbox');
    assert.equal(count(mine, 'joinRequests'), count(before, 'joinRequests') + 2, 'not the other region’s');
    assert.equal(count(mine, 'productsToReview'), count(before, 'productsToReview') + 1);
    assert.equal(mine.items.find(row => row.key === 'joinRequests').href, '/join-requests');
    assert.equal(mine.total, mine.items.reduce((sum, row) => sum + row.count, 0));
    assert.equal(count(await L.ok(elsewhere, '/admin/inbox'), 'joinRequests'), 1);
    assert.ok(count(await L.ok(top, '/admin/inbox'), 'joinRequests') >= count(mine, 'joinRequests') + 1, 'every region');
    for (const role of ['SUPPORT', 'FINANCE', 'MERCHANT', 'CUSTOMER', 'RIDER']) assert.equal((await L.api(await L.user(role), '/admin/inbox')).status, 403, role);
    await db.product.update({ where: { id: product.id }, data: { isApproved: true } });
    await db.joinRequest.updateMany({ data: { status: 'DECLINED' } });
    assert.equal(count(await L.ok(L.admin, '/admin/inbox'), 'joinRequests'), 0, 'decided items leave the bell');
  });

  it('tells each admin browser once about a new item in their region, and nothing about what waited before', async () => {
    const mine = browser(origin), theirs = browser(origin), elsewhere = await L.user('ADMIN', 'Far admin');
    await db.regionMembership.create({ data: { userId: elsewhere.id, regionId: other.id } });
    await L.ok(L.admin, '/devices', 'POST', { token: mine.token, platform: 'WEB' });
    await L.ok(elsewhere, '/devices', 'POST', { token: theirs.token, platform: 'WEB' });
    const web = webPushSender();
    await join(L.region.id, 'RIDER', new Date(Date.now() - 3_600_000));
    resetStaffAlertClock(); got.length = 0;
    assert.equal(await sendStaffAlerts(db, web), 0, 'an item that waited an hour stays in the bell without an alert');
    await join(L.region.id, 'RIDER');
    resetStaffAlertClock(); got.length = 0;
    assert.equal(await sendStaffAlerts(db, web), 1);
    assert.equal(got.length, 1); assert.equal(got[0].path, mine.path, 'not the admin of another region');
    assert.deepEqual(mine.open(got[0].body), { title: 'مندوب جديد عايز ينضم لطيارك', tag: 'staff-joinRequests', kind: 'STAFF_INBOX', url: '/join-requests' });
    resetStaffAlertClock();
    assert.equal(await sendStaffAlerts(db, web), 0, 'once');
    assert.equal(await sendStaffAlerts(db, web), 0, 'and not more often than every 15 seconds');
    await join(other.id, 'SHOP'); resetStaffAlertClock(); got.length = 0;
    assert.equal(await sendStaffAlerts(db, web), 1); assert.equal(got[0].path, theirs.path);
    assert.equal(theirs.open(got[0].body).title, 'محل جديد عايز ينضم لطيارك');
    resetStaffAlertClock(); assert.equal(await sendStaffAlerts(db, null), 0, 'off without browser push');
  });
});
