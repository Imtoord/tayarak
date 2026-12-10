import 'reflect-metadata';
import '../dist/env.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { PrismaClient } from '@prisma/client';
import { AppModule } from '../dist/app.module.js';
import { hashPassword, hashToken } from '../dist/identity/password.js';
if (!process.env.TEST_DATABASE_URL || !new URL(process.env.TEST_DATABASE_URL).pathname.endsWith('_test') || new URL(process.env.DATABASE_URL).pathname === new URL(process.env.TEST_DATABASE_URL).pathname) throw Error('Separate test DB required');
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.NODE_ENV = 'test'; process.env.CHAT_SANDBOX_ENABLED = 'true';

// Rider ↔ shop chat, the "my conversations" list, read receipts and the staff inbox (hold, support message, audit).
test('rider-shop chat, my conversations and the staff inbox keep every party in its own scope', async () => {
  const db = new PrismaClient(), users = [], name = randomUUID(), tokens = new Map(), regions = [], vendors = [], orders = [], routes = [];
  let app;
  const savedInbox = process.env.CHAT_STAFF_INBOX_ENABLED;
  try {
    const hash = await hashPassword(randomBytes(24).toString('hex'));
    async function user(role) {
      const u = await db.user.create({ data: { displayName: `${role} ${name.slice(0, 6)}`, role, phone: '+1998' + String(BigInt('0x' + randomBytes(5).toString('hex'))).padStart(10, '0').slice(-10), passwordHash: hash } });
      users.push(u.id); const token = randomBytes(32).toString('base64url'); tokens.set(u.id, token);
      await db.authSession.create({ data: { userId: u.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + 3600000) } });
      return u;
    }
    const customer = await user('CUSTOMER'), merchant = await user('MERCHANT'), otherMerchant = await user('MERCHANT'), pharmacist = await user('MERCHANT');
    const rider = await user('RIDER'), otherRider = await user('RIDER'), support = await user('SUPPORT'), admin = await user('ADMIN'), superAdmin = await user('SUPER_ADMIN'), finance = await user('FINANCE');
    const region = await db.region.create({ data: { name: `R ${name}`, slug: name } }); regions.push(region.id);
    const far = await db.region.create({ data: { name: `F ${name}`, slug: `f${name}` } }); regions.push(far.id);
    async function shop(category, member) {
      const v = await db.vendor.create({ data: { name: `${category} ${name.slice(0, 6)}`, category, branches: { create: { regionId: region.id, label: 'فرع', addressText: 'Synthetic', latitude: 27, longitude: 31 } } }, include: { branches: true } });
      vendors.push(v.id); await db.branchMembership.create({ data: { userId: member.id, branchId: v.branches[0].id } }); return v.branches[0];
    }
    const grocery = await shop('GROCERY', merchant), bakery = await shop('GROCERY', otherMerchant), pharmacy = await shop('PHARMACY', pharmacist);
    const order = await db.order.create({ data: { customerId: customer.id, regionId: region.id, isSandbox: true, idempotencyKey: name, destinationText: 'Synthetic', destinationLat: 27, destinationLng: 31, productsTotalPiasters: 300, vendorOrders: { create: [{ branchId: grocery.id, itemTotalPiasters: 100 }, { branchId: bakery.id, itemTotalPiasters: 100 }, { branchId: pharmacy.id, itemTotalPiasters: 100 }] } }, include: { vendorOrders: true } });
    orders.push(order.id);
    const [groceryPart, bakeryPart, pharmacyPart] = [grocery, bakery, pharmacy].map(b => order.vendorOrders.find(v => v.branchId === b.id));
    const profile = await db.rider.create({ data: { userId: rider.id, regionId: region.id, vehicleType: 'MOTORCYCLE', status: 'ACTIVE' } });
    await db.rider.create({ data: { userId: otherRider.id, regionId: region.id, vehicleType: 'MOTORCYCLE', status: 'ACTIVE' } });
    app = await NestFactory.create(AppModule, { logger: false }); await app.listen(0, '127.0.0.1'); const base = await app.getUrl();
    async function call(actor, path, method = 'GET', body, key = randomUUID()) {
      const r = await fetch(`${base}/api/${path}`, { method, headers: { ...(actor ? { Authorization: `Bearer ${tokens.get(actor.id)}` } : {}), 'Content-Type': 'application/json', 'Idempotency-Key': key }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: r.status, body: await r.json().catch(() => null), cache: r.headers.get('cache-control') };
    }
    const rs = `rs-${groceryPart.id}`, chatOf = channel => `orders/${order.id}/chat/${channel}`;

    // Before a Rider accepts, nobody has a rider-shop conversation.
    for (const actor of [merchant, rider]) assert.equal((await call(actor, chatOf(rs))).status, 404);
    const route = await db.dispatchRoute.create({ data: { riderId: profile.id, plan: {}, assignments: { create: { orderId: order.id } } } }); routes.push(route.id);

    // Only the assigned Rider and that shop's staff; never the customer, another shop, another Rider, staff or a pharmacy.
    for (const actor of [customer, otherMerchant, otherRider, pharmacist, support, superAdmin, null]) assert.ok([401, 404].includes((await call(actor, chatOf(rs))).status), `rider-shop open to ${actor?.role}`);
    assert.equal((await call(rider, chatOf(`rs-${pharmacyPart.id}`))).status, 404);
    assert.equal((await call(pharmacist, chatOf(`rs-${pharmacyPart.id}`))).status, 404);
    assert.equal((await call(merchant, chatOf(`rs-${bakeryPart.id}`))).status, 404);
    assert.equal((await call(rider, chatOf('rs-nothing'))).status, 404);
    const empty = await call(merchant, chatOf(rs)); assert.equal(empty.status, 200); assert.equal(empty.body.kind, 'RIDER_SHOP'); assert.equal(empty.cache, 'no-store');
    assert.equal(empty.body.staffCanRead, false);

    const fromRider = await call(rider, chatOf(rs), 'POST', { text: 'أنا عند الفرع، الطلب جاهز؟' }); assert.equal(fromRider.status, 201);
    const notices = await db.chatNotice.findMany({ where: { messageId: fromRider.body.id } });
    assert.deepEqual(notices.map(n => n.recipientId).sort(), [merchant.id]);
    let page = await call(merchant, chatOf(rs));
    assert.equal(page.body.unreadCount, 1); assert.equal(page.body.items[0].kind, 'TEXT'); assert.equal(page.body.items[0].senderRole, 'RIDER'); assert.equal(page.body.items[0].fromStaff, false); assert.equal(page.body.items[0].senderId, undefined);
    assert.equal((await call(rider, chatOf(rs))).body.peerReadSequence, 0);
    assert.equal((await call(merchant, `${chatOf(rs)}/read`, 'POST', { sequence: fromRider.body.sequence })).status, 201);
    assert.equal((await call(rider, chatOf(rs))).body.peerReadSequence, fromRider.body.sequence, 'the Rider sees the message was read');
    const reply = await call(merchant, chatOf(rs), 'POST', { text: 'خمس دقايق ويكون جاهز' }); assert.equal(reply.status, 201);
    assert.deepEqual((await db.chatNotice.findMany({ where: { messageId: reply.body.id } })).map(n => n.recipientId), [rider.id]);
    const notice = (await call(rider, 'notifications')).body.items.find(n => n.channel === rs); assert.equal(notice.resourceType, 'CHAT');
    // The shop's alias for its Rider conversation, without the parent order id.
    const alias = await call(merchant, `vendor-orders/${groceryPart.id}/chat/rider`);
    assert.equal(alias.status, 200); assert.equal(alias.body.kind, 'RIDER_SHOP'); assert.equal(alias.body.items.length, 2);
    for (const actor of [customer, otherMerchant]) assert.equal((await call(actor, `vendor-orders/${groceryPart.id}/chat/rider`)).status, 404);
    // The assigned Rider is a party of this conversation, by either path.
    assert.equal((await call(rider, `vendor-orders/${groceryPart.id}/chat/rider`)).status, 200);
    assert.equal((await call(otherMerchant, `vendor-orders/${bakeryPart.id}/chat/rider`)).status, 200);

    // The other two conversations still work, and their parties are unchanged.
    assert.equal((await call(customer, chatOf('rider'), 'POST', { text: 'الباب الأزرق' })).status, 201);
    assert.equal((await call(customer, chatOf(groceryPart.id), 'POST', { text: 'من غير بصل' })).status, 201);
    assert.equal((await call(rider, chatOf(groceryPart.id))).status, 404);

    // My conversations: each party sees only its own, with unread counts.
    const customerList = await call(customer, 'chats');
    assert.equal(customerList.status, 200); assert.equal(customerList.cache, 'no-store');
    assert.deepEqual(customerList.body.items.map(i => i.kind).sort(), ['CUSTOMER_RIDER', 'CUSTOMER_SHOP', 'CUSTOMER_SHOP']);
    assert.ok(customerList.body.items.every(i => i.channel !== pharmacyPart.id && !i.channel.startsWith('rs-')));
    const riderList = await call(rider, 'chats');
    assert.deepEqual(riderList.body.items.map(i => i.channel).sort(), ['rider', rs, `rs-${bakeryPart.id}`].sort());
    assert.equal(riderList.body.items.find(i => i.channel === 'rider').unread, 1);
    assert.equal(riderList.body.items.find(i => i.channel === rs).unread, 1);
    assert.equal(riderList.body.unreadTotal, 2);
    assert.ok(riderList.body.items.find(i => i.channel === rs).shopName.startsWith('GROCERY'));
    const merchantList = await call(merchant, 'chats');
    assert.deepEqual(merchantList.body.items.map(i => i.channel).sort(), [groceryPart.id, rs].sort());
    assert.equal(merchantList.body.items.find(i => i.channel === groceryPart.id).last.body, 'من غير بصل');
    assert.deepEqual((await call(otherRider, 'chats')).body.items, []);
    assert.equal((await call(customer, `chats?orderId=${order.id}`)).body.items.length, 3);
    assert.deepEqual((await call(customer, 'chats?orderId=other')).body.items, []);

    // Staff inbox: off by default.
    delete process.env.CHAT_STAFF_INBOX_ENABLED;
    assert.equal((await call(superAdmin, 'staff/chats')).status, 503);
    process.env.CHAT_STAFF_INBOX_ENABLED = 'true';
    assert.equal((await call(merchant, chatOf(rs))).body.staffCanRead, true);
    for (const actor of [customer, merchant, rider, finance]) assert.equal((await call(actor, `staff/chats?regionId=${region.id}`)).status, 404, `inbox open to ${actor.role}`);
    // Support and admins see only regions they belong to; a super admin sees all.
    assert.equal((await call(support, `staff/chats?regionId=${region.id}`)).status, 404);
    assert.equal((await call(support, 'staff/chats')).status, 404);
    await db.regionMembership.create({ data: { userId: support.id, regionId: region.id } });
    await db.regionMembership.create({ data: { userId: admin.id, regionId: far.id } });
    const list = await call(support, `staff/chats?regionId=${region.id}`);
    assert.equal(list.status, 200); assert.equal(list.cache, 'no-store');
    assert.deepEqual(list.body.items.map(i => i.kind).sort(), ['CUSTOMER_RIDER', 'CUSTOMER_SHOP', 'RIDER_SHOP']);
    assert.equal(list.body.items[0].regionName, `R ${name}`);
    assert.equal((await call(admin, `staff/chats?regionId=${region.id}`)).status, 404);
    assert.deepEqual((await call(admin, `staff/chats?regionId=${far.id}`)).body.items, []);
    assert.ok((await call(superAdmin, 'staff/chats')).body.items.length >= 3);
    assert.deepEqual((await call(support, `staff/chats?regionId=${region.id}&kind=RIDER_SHOP`)).body.items.map(i => i.channel), [rs]);
    assert.deepEqual((await call(support, `staff/chats?regionId=${region.id}&kind=CUSTOMER_SHOP`)).body.items.map(i => i.channel), [groceryPart.id]);
    assert.equal((await call(support, `staff/chats?regionId=${region.id}&q=${order.id.slice(-6).toUpperCase()}`)).body.items.length, 3);
    assert.equal((await call(support, `staff/chats?regionId=${region.id}&q=ZZZZZZ`)).body.items.length, 0);
    assert.equal((await call(support, `staff/chats?regionId=${region.id}&q=<script>`)).status, 400);
    assert.equal((await call(support, `staff/chats?regionId=${region.id}&kind=OTHER`)).status, 400);

    // Reading a conversation: parties by name, the whole history, one audit row an hour without text.
    assert.equal((await call(admin, `staff/chats/${order.id}/${rs}`)).status, 404);
    const viewed = await call(support, `staff/chats/${order.id}/${rs}`);
    assert.equal(viewed.status, 200); assert.equal(viewed.body.items.length, 2); assert.equal(viewed.body.kind, 'RIDER_SHOP');
    assert.deepEqual(viewed.body.parties.map(p => p.role).sort(), ['MERCHANT', 'RIDER']);
    await call(support, `staff/chats/${order.id}/${rs}`);
    const audits = await db.auditLog.findMany({ where: { actorId: support.id, action: 'CHAT_STAFF_VIEWED' } });
    assert.equal(audits.length, 1); assert.deepEqual(audits[0].detailJson, { channel: rs });
    assert.ok(!JSON.stringify(audits).includes('جاهز'));
    assert.equal((await call(support, `staff/chats/${order.id}/rs-${pharmacyPart.id}`)).status, 404);
    // Staff reading never marks a message read for the parties.
    assert.equal((await call(rider, chatOf(rs))).body.peerReadSequence, fromRider.body.sequence);

    // Hold: both sides stop; support can still write; release opens it again.
    assert.equal((await call(support, `staff/chats/${order.id}/${rs}/hold`, 'POST', { held: true })).status, 400);
    assert.equal((await call(support, `staff/chats/${order.id}/${rs}/hold`, 'POST', { held: true, reason: 'مراجعة شكوى' })).status, 201);
    assert.equal((await call(rider, chatOf(rs), 'POST', { text: 'held' })).status, 409);
    const heldPage = await call(merchant, chatOf(rs)); assert.equal(heldPage.body.held, true); assert.equal(heldPage.body.closed, true);
    assert.equal((await call(support, `staff/chats?regionId=${region.id}&state=held`)).body.items.length, 1);
    assert.equal((await call(customer, chatOf('rider'), 'POST', { text: 'still open' })).status, 201, 'a hold is per conversation');
    const key = randomUUID();
    const staffMessage = await call(support, `staff/chats/${order.id}/${rs}/messages`, 'POST', { text: 'معاكم دعم طيارك، بنراجع الطلب' }, key);
    assert.equal(staffMessage.status, 201);
    assert.equal((await call(support, `staff/chats/${order.id}/${rs}/messages`, 'POST', { text: 'معاكم دعم طيارك، بنراجع الطلب' }, key)).body.id, staffMessage.body.id);
    assert.equal((await call(support, `staff/chats/${order.id}/${rs}/messages`, 'POST', { text: 'different' }, key)).status, 409);
    assert.equal((await call(support, `staff/chats/${order.id}/${rs}/messages`, 'POST', { text: 'no key' }, 'x')).status, 400);
    assert.deepEqual((await db.chatNotice.findMany({ where: { messageId: staffMessage.body.id } })).map(n => n.recipientId).sort(), [merchant.id, rider.id].sort());
    const seen = (await call(rider, chatOf(rs))).body.items.at(-1);
    assert.equal(seen.fromStaff, true); assert.equal(seen.senderRole, 'SUPPORT'); assert.equal(seen.mine, false);
    assert.equal((await call(support, `staff/chats?regionId=${region.id}&state=unanswered`)).body.items.some(i => i.channel === rs), false);
    assert.equal((await call(support, `staff/chats/${order.id}/${rs}/hold`, 'POST', { held: false, reason: 'تمت المراجعة' })).status, 201);
    assert.equal((await call(rider, chatOf(rs), 'POST', { text: 'تمام شكراً' })).status, 201);
    assert.deepEqual((await db.auditLog.findMany({ where: { actorId: support.id, action: { in: ['CHAT_HELD', 'CHAT_RELEASED', 'CHAT_STAFF_SENT'] } }, orderBy: { createdAt: 'asc' } })).map(a => a.action), ['CHAT_HELD', 'CHAT_STAFF_SENT', 'CHAT_RELEASED']);

    // Losing the region, the Rider or the shop membership closes access at once.
    await db.regionMembership.deleteMany({ where: { userId: support.id } });
    assert.equal((await call(support, `staff/chats/${order.id}/${rs}`)).status, 404);
    await db.branchMembership.deleteMany({ where: { userId: merchant.id } });
    assert.equal((await call(merchant, chatOf(rs))).status, 404);
    await db.dispatchAssignment.update({ where: { orderId: order.id }, data: { active: false } });
    assert.equal((await call(rider, chatOf(rs))).status, 404);
    assert.deepEqual((await call(rider, 'chats')).body.items, []);

    // A finished order: staff can read but nobody can write.
    await db.dispatchAssignment.update({ where: { orderId: order.id }, data: { active: true } });
    await db.order.update({ where: { id: order.id }, data: { status: 'DELIVERED' } });
    assert.equal((await call(superAdmin, `staff/chats/${order.id}/${rs}`)).status, 200);
    assert.equal((await call(superAdmin, `staff/chats/${order.id}/${rs}/messages`, 'POST', { text: 'late' })).status, 409);
    assert.equal((await call(rider, chatOf(rs), 'POST', { text: 'late' })).status, 409);
    // Real orders need LIVE_CHAT_ENABLED: the staff inbox never opens them alone.
    await db.order.update({ where: { id: order.id }, data: { isSandbox: false, status: 'CONFIRMED' } });
    assert.equal((await call(superAdmin, `staff/chats/${order.id}/${rs}`)).status, 404);
    assert.deepEqual((await call(superAdmin, `staff/chats?regionId=${region.id}`)).body.items, []);
  } finally {
    if (savedInbox === undefined) delete process.env.CHAT_STAFF_INBOX_ENABLED; else process.env.CHAT_STAFF_INBOX_ENABLED = savedInbox;
    if (app) await app.close();
    await db.dispatchAssignment.deleteMany({ where: { orderId: { in: orders } } });
    await db.vendorOrder.deleteMany({ where: { orderId: { in: orders } } });
    await db.order.deleteMany({ where: { id: { in: orders } } });
    await db.dispatchRoute.deleteMany({ where: { id: { in: routes } } });
    await db.rider.deleteMany({ where: { userId: { in: users } } });
    await db.branchMembership.deleteMany({ where: { userId: { in: users } } });
    await db.regionMembership.deleteMany({ where: { userId: { in: users } } });
    await db.vendorBranch.deleteMany({ where: { vendorId: { in: vendors } } });
    await db.vendor.deleteMany({ where: { id: { in: vendors } } });
    await db.region.deleteMany({ where: { id: { in: regions } } });
    await db.auditLog.deleteMany({ where: { actorId: { in: users } } });
    await db.user.deleteMany({ where: { id: { in: users } } });
    await db.$disconnect();
  }
});
