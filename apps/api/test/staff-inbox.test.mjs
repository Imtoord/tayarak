import assert from 'node:assert/strict';
import { createDecipheriv, createECDH, hkdfSync, randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { after, before, describe, it } from 'node:test';
import { PrismaService } from '../dist/database/prisma.service.js';
import { inboxKinds, resetStaffAlertClock, sendStaffAlerts } from '../dist/management/inbox.js';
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
    // One picture of a shop with branches in two regions: either admin may decide it, so both are told, once.
    const vendor = await db.vendor.create({ data: { name: 'Synthetic chain', category: 'GROCERY', branches: { create: [L.region.id, other.id].map(regionId => ({ regionId, label: 'Synthetic branch', addressText: 'Synthetic', latitude: 27, longitude: 31 })) } } });
    await db.shopImage.create({ data: { vendorId: vendor.id, kind: 'LOGO', status: 'PENDING', uploadedById: L.admin.id, sha256: 'b'.repeat(64), bytes: Buffer.alloc(200, 1), width: 300, height: 300 } });
    resetStaffAlertClock(); got.length = 0;
    assert.equal(await sendStaffAlerts(db, web), 2); assert.deepEqual(got.map(g => g.path).sort(), [mine.path, theirs.path].sort());
    resetStaffAlertClock(); assert.equal(await sendStaffAlerts(db, web), 0, 'once'); await L.db.shopImage.deleteMany({ where: { vendorId: vendor.id } });
    resetStaffAlertClock(); assert.equal(await sendStaffAlerts(db, null), 0, 'off without browser push');
  });

  // A real order in one of the lab's regions, with one shop, seeded: these tests are about what is counted, not how it got there.
  const realOrder = async (status, at = new Date()) => {
    const customer = await L.user('CUSTOMER');
    const order = await db.order.create({ data: { customerId: customer.id, regionId: L.region.id, status, isSandbox: false, destinationText: 'Synthetic', destinationLat: 27, destinationLng: 31, idempotencyKey: randomUUID(), createdAt: at, updatedAt: at } });
    return { ...order, customer };
  };

  it('shows the same counts in the bell and on the overview, for every kind', async () => {
    const o = await realOrder('CONFIRMED');
    const shop = await db.vendorOrder.create({ data: { orderId: o.id, branchId: L.branches[0].id, itemTotalPiasters: 0 } });
    await db.liveReturnCase.create({ data: { orderId: o.id, vendorOrderId: shop.id, regionId: L.region.id, customerId: o.customer.id, reason: 'DAMAGED', items: [{ orderItemId: 'synthetic', qty: 1 }], goodsPiasters: 100, windowHours: 24, state: 'REQUESTED' } });
    await db.joinRequest.updateMany({ data: { status: 'DECLINED' } }); await join(L.region.id); await join(other.id);
    const vendorId = L.branches[0].vendorId, picture = { bytes: Buffer.alloc(200, 1), width: 300, height: 300 };
    // One picture of a shop with branches in two regions is one decision, also for the staff of both.
    await db.vendorBranch.create({ data: { vendorId, regionId: other.id, label: 'Synthetic far branch', addressText: 'x', latitude: 27, longitude: 31 } });
    await db.shopImage.create({ data: { vendorId, kind: 'LOGO', status: 'PENDING', uploadedById: L.admin.id, sha256: 'a'.repeat(64), ...picture } });
    const bell = await L.ok(L.admin, '/admin/inbox'), overview = await L.ok(L.admin, `/admin/regions/${L.region.id}/overview`);
    for (const kind of inboxKinds) assert.equal(overview[kind], count(bell, kind), kind);
    assert.deepEqual([overview.liveReturns, overview.joinRequests, overview.shopImages], [1, 1, 1]);
    assert.equal(count(await L.ok(await L.user('SUPER_ADMIN'), '/admin/inbox'), 'shopImages'), 1, 'counted once');
    await L.db.shopImage.deleteMany({ where: { vendorId } });
  });

  it('keeps a chat report of a real order until it is decided, as long as the reports screen can open it', async () => {
    const hours = n => new Date(Date.now() - n * 3_600_000);
    const report = async (status, at) => {
      const o = await realOrder(status, at);
      return db.chatReport.create({ data: { orderId: o.id, channel: 'CUSTOMER_RIDER', messageId: randomUUID(), reporterId: o.customer.id, reason: 'Synthetic' } });
    };
    const moving = await report('OUT_FOR_DELIVERY', hours(30)), over = await report('DELIVERED', hours(30)), before = count(await L.ok(L.admin, '/admin/inbox'), 'chatReports');
    assert.equal(before, 1, 'an order that is still moving counts, whenever it was placed; one that ended a day ago is closed to staff');
    assert.equal((await L.ok(L.admin, `/admin/regions/${L.region.id}/overview`)).chatReports, 1);
    const open = async () => (await L.ok(L.admin, `/chat-reports?regionId=${L.region.id}&state=OPEN`)).items.map(r => r.id);
    assert.deepEqual(await open(), [moving.id], 'the screen lists what the bell counts');
    assert.equal((await L.api(L.admin, `/chat-reports/${over.id}`)).status, 404);
    await db.chatReport.updateMany({ where: { id: { in: [moving.id, over.id] } }, data: { status: 'DISMISSED' } });
    assert.equal(count(await L.ok(L.admin, '/admin/inbox'), 'chatReports'), 0); assert.deepEqual(await open(), []);
  });

  it('pages the reports of orders and of shop chats together, newest first, each once', async () => {
    const o = await realOrder('CONFIRMED'), at = Date.now() - 60_000, made = [];
    const talk = await db.pharmacyConversation.create({ data: { customerId: o.customer.id, branchId: L.branches[0].id } });
    for (let i = 0; i < 25; i++) {
      // Two of each moment, so the page's edge also falls between equals.
      const row = { messageId: randomUUID(), reporterId: o.customer.id, reason: 'Synthetic', status: i % 5 ? 'OPEN' : 'PAUSED', createdAt: new Date(at - Math.floor(i / 2) * 1000) };
      made.push(i % 3 ? await db.chatReport.create({ data: { ...row, orderId: o.id, channel: 'rider' } }) : await db.pharmacyChatReport.create({ data: { ...row, conversationId: talk.id } }));
    }
    const path = `/chat-reports?regionId=${L.region.id}`, all = [];
    for (let before = ''; before !== null;) { const page = await L.ok(L.admin, path + (before && `&before=${before}`)); assert.ok(page.items.length <= 20); all.push(...page.items); before = page.nextBefore; }
    const mine = all.filter(r => made.some(m => m.id === r.id));
    assert.equal(mine.length, 25); assert.equal(new Set(all.map(r => r.id)).size, all.length, 'none twice');
    assert.deepEqual(all.map(r => r.createdAt), all.map(r => r.createdAt).toSorted().reverse());
    assert.deepEqual([...new Set(mine.map(r => r.kind))].sort(), ['CUSTOMER_RIDER', 'SHOP']);
    const open = await L.ok(L.admin, `${path}&state=OPEN`); assert.equal(open.items.length, 20); assert.ok(open.items.every(r => r.status === 'OPEN')); assert.equal(open.nextBefore, null);
    for (const bad of ['&state=CLOSED', '&before=' + 'x'.repeat(65)]) assert.equal((await L.api(L.admin, path + bad)).status, 400, bad);
    assert.equal((await L.api(L.admin, `/chat-reports?regionId=${other.id}`)).status, 404, 'another region’s');
    assert.equal(count(await L.ok(L.admin, '/admin/inbox'), 'chatReports'), 20);
    // The service's own login may not delete these rows, so the fixtures' login tidies up.
    await L.db.pharmacyConversation.delete({ where: { id: talk.id } }); await L.db.chatReport.deleteMany({ where: { orderId: o.id } });
  });
});
