import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { fakePushOutbox, sendPendingPushes } from '../dist/notifications/push.js';
import { openRecoveryLab } from './recovery-fixture.mjs';

// Chat with any shop before an order, text and photos (owner, 18 December 2026; docs/production/SHOP_CHAT.md). The
// pharmacy conversation's machinery (pharmacy-chat.test.mjs) with the SHOP_CHAT switch for every other shop.
const set = { LIVE_CHAT_ENABLED: 'true', CHAT_SANDBOX_ENABLED: 'false', PUSH_PROVIDER: 'fake' };
const names = Object.keys(set), saved = {};
const box = readFileSync(new URL('../scripts/demo-pictures/box.jpg', import.meta.url));
let L, base, superAdmin, shop, grocer, restaurant, cook, pharmacy;

describe('Shop chat before an order', { concurrency: false }, () => {
  before(async () => {
    for (const n of names) saved[n] = process.env[n];
    L = await openRecoveryLab({ vendors: 1 });
    base = await L.app.getUrl();
    Object.assign(process.env, set);
    superAdmin = await L.user('SUPER_ADMIN');
    shop = L.branches[0]; grocer = L.merchantOf(shop.id);
    const vendor = await L.db.vendor.create({ data: { name: 'Synthetic koshary', category: 'RESTAURANT' } });
    restaurant = await L.db.vendorBranch.create({ data: { vendorId: vendor.id, regionId: L.region.id, label: 'Synthetic koshary branch', addressText: 'Synthetic address', latitude: 27.004, longitude: 31.002, readyInSeconds: 0 } });
    cook = await L.user('MERCHANT', 'koshary cook');
    await L.db.branchMembership.create({ data: { userId: cook.id, branchId: restaurant.id } });
    const chemist = await L.db.vendor.create({ data: { name: 'Synthetic pharmacy', category: 'PHARMACY' } });
    pharmacy = await L.db.vendorBranch.create({ data: { vendorId: chemist.id, regionId: L.region.id, label: 'Synthetic pharmacy branch', addressText: 'Synthetic address', latitude: 27.005, longitude: 31.002, readyInSeconds: 0 } });
  }, { timeout: 180_000 });
  after(async () => { await L?.close(); for (const n of names) if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; });

  const service = async name => (await L.ok(superAdmin, '/admin/rollout')).regions.find(r => r.id === L.region.id).services.find(s => s.service === name);
  const toggle = async (name, enabled) => L.ok(superAdmin, `/admin/regions/${L.region.id}/services/${name}`, 'PUT', { enabled, reason: 'Synthetic shop chat rollout', expectedVersion: (await service(name)).switch.version });
  const chat = id => `/pharmacy-chats/${id}/chat`;
  const say = (actor, id, text) => L.api(actor, chat(id), 'POST', { text });
  async function upload(actor, id) {
    const r = await fetch(`${base}/api${chat(id)}/photos`, { method: 'POST', headers: { Authorization: `Bearer ${L.tokenOf(actor)}`, 'Content-Type': 'image/jpeg', 'Idempotency-Key': randomUUID() }, body: box });
    return { status: r.status, body: await r.json() };
  }
  const picture = (actor, path) => fetch(`${base}/api${path}`, { headers: { Authorization: `Bearer ${L.tokenOf(actor)}` } });

  it('is closed by default, apart from pharmacy chat, and opens from /rollout', async () => {
    const s = await service('SHOP_CHAT');
    assert.equal(s.closedByDefault, true); assert.equal(s.open, false);
    const customer = await L.user('CUSTOMER');
    assert.equal((await L.ok(customer, `/pharmacy-chats/shops/${shop.id}`)).open, false);
    assert.equal((await L.api(customer, '/pharmacy-chats', 'POST', { branchId: shop.id })).status, 503);
    await toggle('PHARMACY_CHAT', true);
    assert.equal((await L.api(customer, '/pharmacy-chats', 'POST', { branchId: shop.id })).status, 503, 'the pharmacy switch does not open other shops');
    assert.equal((await L.ok(customer, `/pharmacy-chats/shops/${pharmacy.id}`)).open, true);
    await toggle('PHARMACY_CHAT', false);
    await toggle('SHOP_CHAT', true);
    assert.equal((await L.ok(customer, `/pharmacy-chats/shops/${shop.id}`)).open, true);
    assert.equal((await L.ok(customer, `/pharmacy-chats/shops/${pharmacy.id}`)).open, false, 'and the shop switch does not open pharmacies');
    assert.equal((await L.api(customer, '/pharmacy-chats', 'POST', { branchId: pharmacy.id })).status, 503);
    assert.equal((await L.api(customer, `/pharmacy-chats/shops/${randomUUID()}`)).status, 404);
    assert.equal((await L.api(grocer, `/pharmacy-chats/shops/${shop.id}`)).status, 403, 'only customers ask');
  });

  it('a customer asks a restaurant with text and a photo before ordering; only the restaurant reads and answers', async () => {
    const customer = await L.user('CUSTOMER');
    await L.db.deviceToken.create({ data: { userId: cook.id, token: 'synthetic-cook-device-' + randomUUID(), platform: 'ANDROID' } });
    const c = await L.ok(customer, '/pharmacy-chats', 'POST', { branchId: restaurant.id });
    assert.equal(c.pharmacyName, 'Synthetic koshary'); assert.equal(c.category, 'RESTAURANT');
    assert.equal((await L.ok(customer, `/pharmacy-chats/shops/${restaurant.id}`)).conversationId, c.id);
    assert.equal((await say(customer, c.id, 'الكشري الجامبو فيه تقلية زيادة؟')).status, 201);
    const photo = await upload(customer, c.id); assert.equal(photo.status, 201, JSON.stringify(photo.body));
    const history = await L.ok(cook, chat(c.id));
    assert.equal(history.kind, 'SHOP'); assert.match(history.note, /قبل الطلب/); assert.equal(history.items.length, 2);
    assert.equal((await picture(cook, `${chat(c.id)}/photos/${photo.body.id}`)).status, 200);
    assert.equal((await say(cook, c.id, 'أيوه، ونقدر نزودها')).status, 201);
    for (const outsider of [grocer, L.admin, await L.user('CUSTOMER')]) {
      assert.equal((await L.api(outsider, chat(c.id))).status, 404, `${outsider.role} cannot read it`);
      assert.equal((await picture(outsider, `${chat(c.id)}/photos/${photo.body.id}`)).status, 404);
    }
    const mine = await L.ok(cook, '/pharmacy-chats');
    assert.deepEqual(mine.branches.map(b => [b.id, b.category, b.open]), [[restaurant.id, 'RESTAURANT', true]], 'any shop sees «محادثات العملاء»');
    assert.equal(mine.items[0].id, c.id); assert.equal(mine.unreadTotal, 2);
    const notice = (await L.ok(customer, '/notifications')).items.find(n => n.conversationId === c.id);
    assert.equal(notice.title, 'رسالة جديدة من المحل');
    fakePushOutbox.length = 0; await sendPendingPushes(L.db);
    assert.ok(fakePushOutbox.some(p => p.title === 'رسالة جديدة من عميل'), JSON.stringify(fakePushOutbox.map(p => p.title)));
    assert.ok(fakePushOutbox.every(p => !JSON.stringify(p).includes('تقلية')), 'the text is never pushed');
    // Only who stopped the messages can allow them again, and a worker who left the shop no longer keeps it closed.
    const helper = await L.user('MERCHANT', 'helper'); await L.db.branchMembership.create({ data: { userId: helper.id, branchId: restaurant.id } });
    const state = async actor => { const page = await L.ok(actor, chat(c.id)); return [page.closed, page.blocked, page.blockedByMe]; };
    await L.ok(helper, `${chat(c.id)}/block`, 'POST', { blocked: true });
    assert.deepEqual([await state(helper), await state(cook), await state(customer)], [[true, true, true], [true, true, false], [true, true, false]]);
    await L.db.branchMembership.deleteMany({ where: { userId: helper.id } });
    assert.deepEqual(await state(customer), [false, false, false]);
    assert.equal((await say(customer, c.id, 'تمام شكرًا')).status, 201);
  });

  it('answers one message, with words or a picture, and reacts; only within the conversation', async () => {
    const customer = await L.user('CUSTOMER'), stranger = await L.user('CUSTOMER');
    const c = await L.ok(customer, '/pharmacy-chats', 'POST', { branchId: restaurant.id }), far = await L.ok(stranger, '/pharmacy-chats', 'POST', { branchId: restaurant.id });
    const asked = (await say(customer, c.id, 'عندكم كشري؟')).body, elsewhere = (await say(stranger, far.id, 'سؤال تاني')).body;
    assert.equal((await L.api(cook, chat(c.id), 'POST', { text: 'أيوه', replyTo: asked.id })).status, 201);
    assert.equal((await L.api(cook, chat(c.id), 'POST', { text: 'أيوه', replyTo: elsewhere.id })).status, 400, 'another customer\'s message is never quoted');
    const sent = await fetch(`${base}/api${chat(c.id)}/photos?replyTo=${asked.id}`, { method: 'POST', headers: { Authorization: `Bearer ${L.tokenOf(cook)}`, 'Content-Type': 'image/jpeg', 'Idempotency-Key': randomUUID() }, body: box });
    assert.equal(sent.status, 201);
    const react = (actor, messageId, emoji) => L.api(actor, `${chat(c.id)}/reactions`, 'POST', { messageId, emoji });
    assert.equal((await react(cook, asked.id, '😂')).status, 201);
    assert.equal((await react(stranger, asked.id, '😂')).status, 404); assert.equal((await react(cook, elsewhere.id, '😂')).status, 400);
    const items = (await L.ok(customer, chat(c.id))).items;
    assert.deepEqual(items.map(m => [m.kind, m.replyTo?.body ?? null, m.replyTo?.mine ?? null]), [['TEXT', null, null], ['TEXT', 'عندكم كشري؟', true], ['PHOTO', 'عندكم كشري؟', true]]);
    assert.deepEqual(items[0].reactions, [{ emoji: '😂', count: 1, mine: false }]);
    // The retention job deletes messages one age at a time: an answer stays without its question, reactions go with their message.
    await L.db.pharmacyChatMessage.delete({ where: { id: asked.id } });
    assert.equal((await L.ok(customer, chat(c.id))).items[0].replyTo, null); assert.equal(await L.db.pharmacyChatReaction.count({ where: { messageId: asked.id } }), 0);
  });

  it('switching SHOP_CHAT off closes the shop conversations and leaves pharmacy ones to their switch', async () => {
    const customer = await L.user('CUSTOMER');
    const c = await L.ok(customer, '/pharmacy-chats', 'POST', { branchId: restaurant.id });
    await toggle('SHOP_CHAT', false);
    assert.equal((await say(customer, c.id, 'x')).status, 503);
    assert.equal((await L.ok(customer, `/pharmacy-chats/shops/${restaurant.id}`)).open, false);
    assert.equal((await L.ok(cook, '/pharmacy-chats')).items.length, 0);
  });
});
