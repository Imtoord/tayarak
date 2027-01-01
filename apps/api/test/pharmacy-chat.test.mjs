import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { promisify } from 'node:util';
import { fakePushOutbox, sendPendingPushes } from '../dist/notifications/push.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// Customer ↔ pharmacy conversation without an order (owner, 17 December 2026; docs/production/PHARMACY_CHAT.md).
// A conversation only: the pharmacy's products stay out of every shop list and cart, and nothing here orders medicine.
const set = { LIVE_CHAT_ENABLED: 'true', CHAT_SANDBOX_ENABLED: 'false', PUSH_PROVIDER: 'fake' };
const names = Object.keys(set), saved = {};
const box = readFileSync(new URL('../scripts/demo-pictures/box.jpg', import.meta.url));
let L, base, superAdmin, pharmacy, otherPharmacy, pharmacist, otherPharmacist, grocer;

describe('Pharmacy chat', { concurrency: false }, () => {
  before(async () => {
    for (const n of names) saved[n] = process.env[n];
    L = await openRecoveryLab({ vendors: 1 });
    base = await L.app.getUrl();
    Object.assign(process.env, set);
    superAdmin = await L.user('SUPER_ADMIN');
    const branch = async (name, i) => {
      const vendor = await L.db.vendor.create({ data: { name, category: 'PHARMACY' } });
      const b = await L.db.vendorBranch.create({ data: { vendorId: vendor.id, regionId: L.region.id, label: `${name} branch`, addressText: 'Synthetic pharmacy address', latitude: 27.002 + i * .001, longitude: 31.002, readyInSeconds: 0 } });
      const m = await L.user('MERCHANT', `${name} pharmacist`);
      await L.db.branchMembership.create({ data: { userId: m.id, branchId: b.id } });
      return [b, m];
    };
    [pharmacy, pharmacist] = await branch('Synthetic pharmacy', 0);
    [otherPharmacy, otherPharmacist] = await branch('Synthetic other pharmacy', 1);
    grocer = L.merchantOf(L.branches[0].id);
  }, { timeout: 180_000 });
  after(async () => { await L?.close(); for (const n of names) if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; });

  const service = async () => (await L.ok(superAdmin, '/admin/rollout')).regions.find(r => r.id === L.region.id).services.find(s => s.service === 'PHARMACY_CHAT');
  const toggle = async enabled => L.ok(superAdmin, `/admin/regions/${L.region.id}/services/PHARMACY_CHAT`, 'PUT', { enabled, reason: 'Synthetic pharmacy chat rollout', expectedVersion: (await service()).switch.version });
  const chat = id => `/pharmacy-chats/${id}/chat`;
  const say = (actor, id, text, key) => L.api(actor, chat(id), 'POST', { text }, key);
  async function upload(actor, id, { key = randomUUID(), body = box } = {}) {
    const r = await fetch(`${base}/api${chat(id)}/photos`, { method: 'POST', headers: { Authorization: `Bearer ${L.tokenOf(actor)}`, 'Content-Type': 'image/jpeg', 'Idempotency-Key': key }, body });
    return { status: r.status, body: await r.json() };
  }
  const picture = (actor, path) => fetch(`${base}/api${path}`, { headers: { Authorization: `Bearer ${L.tokenOf(actor)}` } });
  const start = async (customer, branchId = pharmacy.id) => L.ok(customer, '/pharmacy-chats', 'POST', { branchId });

  it('is closed by default: the switch is off, every call answers 503 and nothing is listed', async () => {
    const s = await service();
    assert.equal(s.closedByDefault, true); assert.equal(s.open, false); assert.equal(s.closedBy, 'STAFF_SWITCH');
    const customer = await L.user('CUSTOMER');
    assert.deepEqual(await L.ok(customer, `/pharmacy-chats/pharmacies?regionId=${L.region.id}`), { open: false, invoicesOpen: false, retentionDays: 30, items: [] });
    const r = await L.api(customer, '/pharmacy-chats', 'POST', { branchId: pharmacy.id });
    assert.equal(r.status, 503); assert.match(r.body.message, /not open/);
    // Open in the switch but chat itself off on the server: still closed.
    await toggle(true);
    process.env.LIVE_CHAT_ENABLED = 'false';
    assert.equal((await L.api(customer, '/pharmacy-chats', 'POST', { branchId: pharmacy.id })).status, 503);
    assert.equal((await service()).closedBy, 'NOT_IN_SERVER_SETTINGS');
    process.env.LIVE_CHAT_ENABLED = 'true';
    assert.equal((await service()).open, true);
    const audit = await L.db.auditLog.findFirstOrThrow({ where: { action: 'REGION_SERVICE_SET', entityId: L.region.id, detailJson: { path: ['service'], equals: 'PHARMACY_CHAT' } } });
    assert.equal(audit.detailJson.enabled, true);
  });

  it('lists only pharmacy branches; a shop or a non-customer cannot start one; one conversation per pharmacy', async () => {
    const customer = await L.user('CUSTOMER');
    const list = await L.ok(customer, `/pharmacy-chats/pharmacies?regionId=${L.region.id}`);
    assert.equal(list.open, true);
    assert.deepEqual(list.items.map(i => i.branchId).sort(), [pharmacy.id, otherPharmacy.id].sort());
    assert.equal((await L.api(customer, '/pharmacy-chats', 'POST', { branchId: L.branches[0].id })).status, 503, 'a grocery opens with its own switch (SHOP_CHAT, shop-chat.test.mjs), still closed');
    assert.equal((await L.api(pharmacist, '/pharmacy-chats', 'POST', { branchId: pharmacy.id })).status, 403);
    assert.equal((await L.api(L.admin, `/pharmacy-chats/pharmacies?regionId=${L.region.id}`)).status, 403);
    const [a, b] = await Promise.all([start(customer), start(customer)]);
    assert.equal(a.id, b.id, 'a double tap opens the same conversation');
    assert.equal(await L.db.pharmacyConversation.count({ where: { customerId: customer.id } }), 1);
    assert.equal(a.pharmacyName, 'Synthetic pharmacy');
    assert.equal((await L.ok(customer, `/pharmacy-chats/pharmacies?regionId=${L.region.id}`)).items.find(i => i.branchId === pharmacy.id).conversationId, a.id);
    // The pharmacy's products stay out of the shop lists: only the conversation is new.
    assert.equal((await L.ok(customer, `/catalog/branches?regionId=${L.region.id}`)).some(i => i.id === pharmacy.id), false);
  });

  it('says how far each pharmacy is from the customer\'s last address, whether it is open and its rating, never the address', async () => {
    const customer = await L.user('CUSTOMER'), path = `/pharmacy-chats/pharmacies?regionId=${L.region.id}`;
    const far = await L.ok(customer, path);
    assert.deepEqual(far.items.map(i => i.distanceMeters), [null, null], 'no saved address: nobody guesses');
    assert.deepEqual(far.items.map(i => [i.openNow, i.nextOpensAt, i.nextClosesAt]), [[true, null, null], [true, null, null]], 'no weekly hours: open as before');
    assert.deepEqual(far.items[0].rating, { average: null, count: 0 });
    // An older address beside the first pharmacy, and the one used last beside the second.
    const saved = (latitude, lastUsedAt) => L.db.customerAddress.create({ data: { customerId: customer.id, label: 'Synthetic', details: 'Synthetic private details', latitude, longitude: 31.002, lastUsedAt } });
    await saved(27.002, new Date(Date.now() - 86_400_000)); await saved(27.0031, new Date());
    await L.db.branchClosure.create({ data: { branchId: pharmacy.id, startsAt: new Date(Date.now() - 60_000), endsAt: new Date(Date.now() + 3_600_000), reason: 'Synthetic', createdById: superAdmin.id } });
    try {
      const near = await L.ok(customer, path);
      assert.deepEqual(near.items.map(i => i.branchId), [otherPharmacy.id, pharmacy.id], 'the nearest first');
      assert.ok(near.items[0].distanceMeters < 20 && near.items[1].distanceMeters > 100 && near.items[1].distanceMeters < 140, JSON.stringify(near.items));
      assert.equal(near.items[1].openNow, false); assert.ok(near.items[1].nextOpensAt);
      assert.ok(!JSON.stringify(near).includes('Synthetic private') && !JSON.stringify(near).includes('27.003'));
    } finally { await L.db.branchClosure.deleteMany({ where: { branchId: pharmacy.id } }); }
  });

  it('the customer and the pharmacy write text and photos; only they read them; notices and pushes go to the other side', async () => {
    const customer = await L.user('CUSTOMER'), stranger = await L.user('CUSTOMER'), rider = await L.rider();
    await L.db.deviceToken.create({ data: { userId: pharmacist.id, token: 'synthetic-pharmacist-device-' + randomUUID(), platform: 'ANDROID' } });
    const c = await start(customer);
    const key = randomUUID();
    const first = await say(customer, c.id, 'عندكم الدوا ده؟', key);
    assert.equal(first.status, 201, JSON.stringify(first.body));
    assert.equal((await say(customer, c.id, 'عندكم الدوا ده؟', key)).body.id, first.body.id, 'a retry is the same message');
    assert.equal((await say(customer, c.id, 'غير', key)).status, 409, 'a key reused for other words');
    const photo = await upload(customer, c.id);
    assert.equal(photo.status, 201, JSON.stringify(photo.body));
    // The pharmacy sees the conversation, unread, in its list.
    const theirs = await L.ok(pharmacist, '/pharmacy-chats');
    const row = theirs.items.find(i => i.id === c.id);
    assert.equal(row.unread, 2); assert.equal(row.customerName, customer.displayName); assert.equal(theirs.unreadTotal >= 2, true);
    assert.deepEqual(theirs.branches, [{ id: pharmacy.id, label: pharmacy.label, pharmacyName: 'Synthetic pharmacy', category: 'PHARMACY', open: true, invoicesOpen: false }], 'the portal shows the screen to pharmacy staff');
    assert.deepEqual((await L.ok(grocer, '/pharmacy-chats')).branches, [], 'and not to a grocery');
    const history = await L.ok(pharmacist, chat(c.id));
    assert.deepEqual(history.items.map(m => m.kind), ['TEXT', 'PHOTO']);
    assert.equal(history.kind, 'PHARMACY'); assert.equal(history.closed, false); assert.match(history.note, /مش طلب دوا/);
    const shown = await picture(pharmacist, `${chat(c.id)}/photos/${photo.body.id}`);
    assert.equal(shown.status, 200); assert.equal(shown.headers.get('content-type'), 'image/jpeg'); assert.match(shown.headers.get('cache-control'), /private, no-store/);
    assert.equal((await upload(pharmacist, c.id)).status, 201, 'the pharmacy sends a photo back');
    assert.equal((await say(pharmacist, c.id, 'أيوه متوفر')).status, 201);
    // Nobody else: another customer, another pharmacy, a grocery, a Rider or staff.
    for (const actor of [stranger, otherPharmacist, grocer, rider, L.admin, L.support]) {
      assert.equal((await L.api(actor, chat(c.id))).status, 404, `${actor.role} cannot read it`);
      assert.equal((await say(actor, c.id, 'x')).status, 404);
      assert.equal((await picture(actor, `${chat(c.id)}/photos/${photo.body.id}`)).status, 404);
    }
    assert.equal((await L.ok(otherPharmacist, '/pharmacy-chats')).items.length, 0);
    assert.equal((await L.ok(stranger, '/pharmacy-chats')).items.length, 0);
    // Notices: the pharmacist for the customer's two messages, the customer for the pharmacy's two.
    assert.equal(await L.db.pharmacyChatNotice.count({ where: { conversationId: c.id, recipientId: pharmacist.id } }), 2);
    assert.equal(await L.db.pharmacyChatNotice.count({ where: { conversationId: c.id, recipientId: customer.id } }), 2);
    const notices = await L.ok(customer, '/notifications');
    const notice = notices.items.find(n => n.kind === 'PHARMACY_CHAT_MESSAGE');
    assert.equal(notice.resourceType, 'PHARMACY_CHAT'); assert.equal(notice.orderId, c.id); assert.equal(notice.channel, 'pharmacy'); assert.equal(notice.title, 'رسالة جديدة من الصيدلية');
    assert.deepEqual(await L.ok(customer, `/notifications/${notice.id}/read`, 'POST'), { read: true });
    // «محادثاتي» lists it with the order chats.
    const mine = await L.ok(customer, '/chats');
    assert.equal(mine.items.find(i => i.orderId === c.id).channel, 'pharmacy');
    assert.equal(mine.items.find(i => i.orderId === c.id).unread, 2);
    // Push: who wrote, never the text.
    fakePushOutbox.length = 0;
    await sendPendingPushes(L.db);
    const pushed = fakePushOutbox.filter(m => m.data.pharmacyChatId === c.id);
    assert.ok(pushed.length >= 1);
    assert.equal(pushed[0].title, 'رسالة جديدة من عميل للصيدلية'); assert.equal(pushed[0].data.kind, 'PHARMACY_CHAT_MESSAGE');
    assert.ok(!JSON.stringify(pushed).includes('الدوا'), 'no message text in a push');
    // Reading the conversation clears its notices for that person.
    const last = (await L.ok(customer, chat(c.id))).items.at(-1);
    await L.ok(customer, `${chat(c.id)}/read`, 'POST', { sequence: last.sequence });
    assert.equal(await L.db.pharmacyChatNotice.count({ where: { conversationId: c.id, recipientId: customer.id, readAt: null } }), 0);
    assert.equal((await L.ok(customer, chat(c.id))).unreadCount, 0);
    assert.equal((await L.ok(pharmacist, chat(c.id))).peerReadSequence, last.sequence);
    assert.ok(await L.db.auditLog.count({ where: { entityId: c.id, action: 'PHARMACY_CHAT_SENT' } }) >= 4);
  });

  it('a report paused by regional staff closes the conversation; blocks close it too', async () => {
    const customer = await L.user('CUSTOMER'), c = await start(customer);
    const sent = await say(pharmacist, c.id, 'رسالة تجريبية');
    const report = await L.ok(customer, `${chat(c.id)}/reports`, 'POST', { messageId: sent.body.id, reason: 'Synthetic report' });
    assert.equal(report.status, 'OPEN');
    assert.equal((await L.api(customer, `${chat(c.id)}/reports`, 'POST', { messageId: (await say(customer, c.id, 'x')).body.id, reason: 'own' })).status, 404, 'not one\'s own message');
    const listed = await L.ok(L.support, `/pharmacy-chat-reports?regionId=${L.region.id}`);
    assert.ok(listed.items.some(r => r.id === report.id));
    const outsider = await L.user('SUPPORT');
    assert.equal((await L.api(outsider, `/pharmacy-chat-reports/${report.id}`)).status, 404, 'support of another region');
    assert.equal((await L.api(pharmacist, `/pharmacy-chat-reports/${report.id}`)).status, 404);
    const review = await L.ok(L.support, `/pharmacy-chat-reports/${report.id}`);
    assert.equal(review.message.body, 'رسالة تجريبية');
    await L.ok(L.support, `/pharmacy-chat-reports/${report.id}`, 'POST', { status: 'PAUSED', expectedVersion: review.version, reason: 'Synthetic moderation' });
    const paused = await L.ok(customer, chat(c.id));
    assert.equal(paused.closed, true); assert.equal(paused.moderated, true);
    assert.equal((await say(pharmacist, c.id, 'تاني')).status, 409);
    const other = await start(customer, otherPharmacy.id);
    await L.ok(otherPharmacist, `${chat(other.id)}/block`, 'POST', { blocked: true });
    assert.equal((await say(customer, other.id, 'مرحبا')).status, 409);
  });

  it('a report from a pharmacy or a shop is in the staff’s one list and in the bell, and is decided there', async () => {
    const customer = await L.user('CUSTOMER'), c = await start(customer);
    const waiting = async () => (await L.ok(L.admin, '/admin/inbox')).items.find(row => row.key === 'chatReports')?.count ?? 0, before = await waiting();
    const sent = await upload(pharmacist, c.id), report = await L.ok(customer, `${chat(c.id)}/reports`, 'POST', { messageId: sent.body.id, reason: 'Synthetic picture report' });
    assert.equal(await waiting(), before + 1);
    const row = (await L.ok(L.support, `/chat-reports?regionId=${L.region.id}&state=OPEN`)).items.find(r => r.id === report.id);
    const branch = await L.db.vendorBranch.findUniqueOrThrow({ where: { id: pharmacy.id }, include: { vendor: true } });
    assert.deepEqual([row.kind, row.orderId, row.shop, row.branch, row.status, row.version], ['PHARMACY', null, branch.vendor.name, branch.label, 'OPEN', 0]);
    assert.ok(!JSON.stringify(row).includes('Synthetic picture report'), 'the list says where, never the words');
    const review = await L.ok(L.support, `/chat-reports/${report.id}`);
    assert.deepEqual([review.reason, review.message.kind, review.message.senderRole], ['Synthetic picture report', 'PHOTO', 'MERCHANT']);
    const picture = await fetch(`${await L.app.getUrl()}/api/chat-reports/${report.id}/photo`, { headers: { Authorization: `Bearer ${L.tokenOf(L.support)}` } });
    assert.equal(picture.status, 200); assert.equal(picture.headers.get('content-type'), 'image/jpeg'); assert.match(picture.headers.get('cache-control'), /no-store/);
    const outsider = await L.user('SUPPORT');
    for (const actor of [outsider, pharmacist, customer]) {
      for (const path of [`/chat-reports?regionId=${L.region.id}`, `/chat-reports/${report.id}`, `/chat-reports/${report.id}/photo`]) assert.equal((await L.api(actor, path)).status, 404, `${actor.role} ${path}`);
      assert.equal((await L.api(actor, `/chat-reports/${report.id}`, 'POST', { status: 'DISMISSED', expectedVersion: 0, reason: 'x' })).status, 404, actor.role);
    }
    assert.equal((await L.api(L.support, `/chat-reports/${report.id}`, 'POST', { status: 'DELETED', expectedVersion: 0, reason: 'x' })).status, 400);
    await L.ok(L.support, `/chat-reports/${report.id}`, 'POST', { status: 'PAUSED', expectedVersion: 0, reason: 'Synthetic moderation' });
    assert.equal((await L.ok(customer, chat(c.id))).moderated, true); assert.equal(await waiting(), before, 'decided: it leaves the bell');
    assert.ok(!(await L.ok(L.support, `/chat-reports?regionId=${L.region.id}&state=OPEN`)).items.some(r => r.id === report.id));
    assert.equal((await L.ok(L.support, `/chat-reports?regionId=${L.region.id}`)).items.find(r => r.id === report.id).status, 'PAUSED');
    // Switched off since, the region's staff can still take the decision back.
    await toggle(false);
    await L.ok(L.support, `/chat-reports/${report.id}`, 'POST', { status: 'DISMISSED', expectedVersion: 1, reason: 'Synthetic second look' });
    await toggle(true);
    assert.equal((await L.ok(customer, chat(c.id))).moderated, false);
  });

  it('switching it off closes existing conversations as well (503)', async () => {
    const customer = await L.user('CUSTOMER'), c = await start(customer);
    await say(customer, c.id, 'سؤال');
    await toggle(false);
    assert.equal((await L.api(customer, chat(c.id))).status, 503);
    assert.equal((await L.api(pharmacist, chat(c.id))).status, 503);
    assert.equal((await L.ok(customer, '/pharmacy-chats')).items.length, 0);
    assert.ok(!(await L.ok(customer, '/notifications')).items.some(n => n.kind === 'PHARMACY_CHAT_MESSAGE'));
    await toggle(true);
    assert.equal((await L.api(customer, chat(c.id))).status, 200);
  });

  it('RETENTION_PHARMACY_CHAT_DAYS (default 30) deletes messages and photos sent that long ago, and nothing else', async () => {
    const customer = await L.user('CUSTOMER'), c = await start(customer);
    await say(customer, c.id, 'قديمة'); const oldPhoto = await upload(customer, c.id);
    await say(pharmacist, c.id, 'جديدة');
    const old = await L.db.pharmacyChatMessage.findMany({ where: { conversationId: c.id, senderRole: 'CUSTOMER' }, select: { id: true } });
    await L.db.pharmacyChatMessage.updateMany({ where: { id: { in: old.map(m => m.id) } }, data: { createdAt: new Date(Date.now() - 31 * 86_400_000) } });
    const periods = { RETENTION_RIDER_LOCATION_HOURS: '', RETENTION_CHAT_DAYS: '', RETENTION_SUPPORT_DAYS: '', RETENTION_RECEIPTS_DAYS: '', RETENTION_CHALLENGES_DAYS: '', RETENTION_JOIN_REQUESTS_DAYS: '', RETENTION_ANYTHING_RECEIPTS_DAYS: '', RETENTION_ORDER_PHOTOS_DAYS: '', RETENTION_PARCEL_PHOTOS_DAYS: '' };
    const run = extra => promisify(execFile)(process.execPath, ['scripts/retention.mjs'], { env: { ...process.env, DATABASE_URL: L.lab.databaseUrl, ...periods, ...extra }, windowsHide: true });
    const { stdout } = await run({ RETENTION_PHARMACY_CHAT_DAYS: '' });
    assert.match(stdout, /RETENTION_PHARMACY_CHAT_DAYS=30 days: \d+ rows/, 'the default applies when unset');
    assert.deepEqual((await L.db.pharmacyChatMessage.findMany({ where: { conversationId: c.id } })).map(m => m.body), ['جديدة']);
    assert.equal(await L.db.pharmacyChatPhoto.count({ where: { messageId: oldPhoto.body.id } }), 0, 'the photo went with its message');
    assert.equal(await L.db.pharmacyChatNotice.count({ where: { messageId: { in: old.map(m => m.id) } } }), 0);
    assert.equal(await L.db.pharmacyConversation.count({ where: { id: c.id } }), 1, 'the conversation row stays');
    assert.equal((await L.ok(customer, chat(c.id))).items.length, 1);
    // A shorter period from the server setting deletes the rest once it is that old.
    await L.db.pharmacyChatMessage.updateMany({ where: { conversationId: c.id }, data: { createdAt: new Date(Date.now() - 3 * 86_400_000) } });
    await run({ RETENTION_PHARMACY_CHAT_DAYS: '2' });
    assert.equal(await L.db.pharmacyChatMessage.count({ where: { conversationId: c.id } }), 0);
  });
});
