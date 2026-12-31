import { BadRequestException, Body, ConflictException, Controller, Get, Header, HttpException, Injectable, Module, NotFoundException, Param, Post, Query, Req, ServiceUnavailableException } from '@nestjs/common';
import { OrderStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, Principal } from '../identity/identity';
import { boolean, integer, object, text } from '../validation';
import { liveOrderNoticeTitles, orderNoticeTitles, OrderNoticeKind, sandboxMessagingEnabled } from '../commerce/order-notices';
import { dispatchNoticeTitles, liveDispatchNoticeTitles } from '../logistics/dispatch-notices';
import { requestOrigin } from '../request-context';
import { switchedOff } from '../management/region-services';
import { blockState, cairo, chatKind, chatPicture, ChatPicture, liveChatEnabled, NoticeCursor, noticePage, noticePageSize, NoticeRow, photoBody, photoData, photoFile, photoUploads, noSuchMessage, preview, reactionInput, reactionLimit, reactionsOf, replyId, riderShopChannel, rowSelect, shown, staffChatEnabled, staffRoles } from './chat-common';
import { AnythingChatController, AnythingChatService, anythingChannel } from './anything-chat';
import { listReports, reportDecision } from './chat-reports';
import { PharmacyChatController, PharmacyChatReportsController, PharmacyChatService } from './pharmacy-chat';
import { Mutations } from '../management/mutations';
import { PharmacyInvoices, PharmacyInvoicesController } from './pharmacy-invoices';
import { shopPlace } from '../commerce/shop-place';
import { clinicNoticeCursor, clinicNotices, readClinicNotice } from '../clinics/clinic-notice-list';

export { liveChatEnabled, staffChatEnabled } from './chat-common';

/**
 * Order chat. Sandbox orders: only with the chat sandbox (test databases). Real orders: only when
 * LIVE_CHAT_ENABLED=true, which the owner sets after deciding chat retention (D7, RETENTION_CHAT_DAYS).
 * A real order's conversation stays readable for 24 hours after its last change, then closes.
 */
const finished: OrderStatus[] = ['DELIVERED', 'CANCELLED', 'DISPUTED'];
/** What says which Rider an order's conversations are with. */
const riderSelect = { status: true, ride: { select: { riderId: true } }, dispatchAssignment: { select: { active: true, route: { select: { riderId: true, rider: { select: { userId: true, status: true } } } } } } } as const;
/**
 * The Rider holding the order now or, once it finished, the one who held it to the end: finishing an order ends its
 * assignment, while its conversations stay readable for a day. A Rider who gave a ride back leaves an ended assignment
 * too, but the ride no longer names them.
 */
function riderOf(order: Prisma.OrderGetPayload<{ select: typeof riderSelect }>) {
  const held = order.dispatchAssignment;
  if (!held) return null;
  const toTheEnd = finished.includes(order.status) && (!order.ride || order.ride.riderId === held.route.riderId);
  return held.active || toTheEnd ? held.route.rider : null;
}
@Injectable()
export class ChatService {
  constructor(private readonly db: PrismaService, private readonly anything: AnythingChatService, private readonly pharmacy: PharmacyChatService) {}
  async vendorOrder(id: string) {
    this.gate(); text(id, 'id', 64);
    const child = await this.db.vendorOrder.findUnique({ where: { id }, select: { orderId: true } });
    if (!child) throw new NotFoundException();
    return child.orderId;
  }
  /** Some chat is on: the chat sandbox (test only) or real-order chat. */
  private gate() {
    if (!sandboxMessagingEnabled() && !liveChatEnabled()) throw new ServiceUnavailableException('Chat is not enabled');
  }
  /** This order's chat is on: sandbox orders with the chat sandbox, real orders with LIVE_CHAT_ENABLED. */
  private orderGate(isSandbox: boolean) {
    if (isSandbox ? !sandboxMessagingEnabled() : !liveChatEnabled()) throw new ServiceUnavailableException('Chat is not enabled');
  }
  private open(order: { isSandbox: boolean; createdAt: Date; updatedAt: Date; status: string }) {
    const day = Date.now() - 24 * 3600000;
    return order.isSandbox ? order.createdAt.getTime() >= day : !finished.includes(order.status as OrderStatus) || order.updatedAt.getTime() >= day;
  }
  /** Who takes part in a conversation, checked on every call. Throws NotFound for anybody else. */
  private async parties(tx: Prisma.TransactionClient, orderId: string, channel: string) {
    const order = await tx.order.findUnique({ where: { id: orderId }, select: { customerId: true, isSandbox: true, ...riderSelect } });
    if (!order) throw new NotFoundException();
    const kind = chatKind(channel);
    const rider = kind === 'CUSTOMER_SHOP' ? null : riderOf(order);
    if (kind !== 'CUSTOMER_SHOP' && rider?.status !== 'ACTIVE') throw new NotFoundException();
    const vendorOrderId = kind === 'CUSTOMER_SHOP' ? channel : kind === 'RIDER_SHOP' ? channel.slice(3) : null;
    const vendor = vendorOrderId ? await tx.vendorOrder.findFirst({ where: { id: vendorOrderId, orderId }, select: { branchId: true, branch: { select: { vendor: { select: { category: true } } } } } }) : null;
    if (vendorOrderId && (!vendor || vendor.branch.vendor.category === 'PHARMACY')) throw new NotFoundException();
    return { order, kind, riderUserId: rider?.userId ?? null, branchId: vendor?.branchId ?? null };
  }
  private async access(tx: Prisma.TransactionClient, actor: Principal, orderId: string, channel: string) {
    this.gate(); text(orderId, 'orderId', 64); text(channel, 'channel', 64);
    const current = await tx.user.findFirst({ where: { id: actor.id, isActive: true, role: actor.role }, select: { id: true } });
    const found = await tx.order.findUnique({ where: { id: orderId }, select: { isSandbox: true, createdAt: true, updatedAt: true, status: true, regionId: true } });
    if (!current || !found) throw new NotFoundException();
    this.orderGate(found.isSandbox);
    // Staff may switch chat off for a region from the portal (REGION_ROLLOUT.md): the parties then see it as off.
    if (!found.isSandbox && await switchedOff(tx, found.regionId, 'CHAT')) throw new ServiceUnavailableException('Chat is not enabled');
    if (!this.open(found)) throw new NotFoundException();
    const { order, kind, riderUserId, branchId } = await this.parties(tx, orderId, channel);
    const customer = kind !== 'RIDER_SHOP' && actor.role === 'CUSTOMER' && order.customerId === actor.id;
    const rider = kind !== 'CUSTOMER_SHOP' && actor.role === 'RIDER' && riderUserId === actor.id;
    const merchant = kind !== 'CUSTOMER_RIDER' && actor.role === 'MERCHANT' && !!branchId && !!await tx.branchMembership.findUnique({ where: { userId_branchId: { userId: actor.id, branchId } } });
    if (!customer && !rider && !merchant) throw new NotFoundException();
    return this.state(tx, order, orderId, channel, actor.id);
  }
  private async state(tx: Prisma.TransactionClient, order: { status: string; isSandbox: boolean }, orderId: string, channel: string, actorId?: string) {
    const blocks = await tx.chatBlock.findMany({ where: { orderId, channel, blocked: true }, select: { actorId: true } });
    const here = blocks.length ? await this.recipients(tx, orderId, channel).catch(e => { if (e instanceof NotFoundException) return null; throw e; }) : null;
    const { blocked, blockedByMe } = blockState(blocks, here, actorId);
    const moderated = !!await tx.chatReport.findFirst({ where: { orderId, channel, status: 'PAUSED' } });
    const held = !!await tx.chatHold.findUnique({ where: { orderId_channel: { orderId, channel } } });
    return { closed: blocked || moderated || held || finished.includes(order.status as OrderStatus), blocked, blockedByMe, moderated, held, isSandbox: order.isSandbox, kind: chatKind(channel) };
  }
  /** Everybody who receives a notice of a new message in this conversation. */
  private async recipients(tx: Prisma.TransactionClient, orderId: string, channel: string) {
    const { order, kind, riderUserId, branchId } = await this.parties(tx, orderId, channel);
    const ids: string[] = [];
    if (kind !== 'RIDER_SHOP') ids.push(order.customerId);
    if (riderUserId) ids.push(riderUserId);
    if (branchId) ids.push(...(await tx.branchMembership.findMany({ where: { branchId, user: { isActive: true, role: 'MERCHANT' } }, select: { userId: true } })).map(member => member.userId));
    return [...new Set(ids)];
  }
  /** The newest sequence somebody else in the conversation acknowledged (staff never acknowledge). */
  private async peerRead(tx: Prisma.TransactionClient, actorId: string, orderId: string, channel: string) {
    const peer = await tx.chatRead.aggregate({ where: { orderId, channel, actorId: { not: actorId } }, _max: { lastSequence: true } });
    return peer._max.lastSequence ?? 0;
  }
  async history(actor: Principal, orderId: string, channel: string, before?: string) {
    const cursor = before === undefined ? undefined : integer(Number(before), 'before', 1);
    return this.db.$transaction(async tx => {
      const state = await this.access(tx, actor, orderId, channel);
      const rows = await tx.chatMessage.findMany({ where: { orderId, channel, ...(cursor ? { sequence: { lt: cursor } } : {}) }, orderBy: { sequence: 'desc' }, take: 21, select: rowSelect });
      const page = rows.slice(0, 20);
      const ownRead = await tx.chatRead.findUnique({ where: { orderId_channel_actorId: { orderId, channel, actorId: actor.id } } });
      const unreadCount = await tx.chatMessage.count({ where: { orderId, channel, senderId: { not: actor.id }, sequence: { gt: ownRead?.lastSequence ?? 0 } } });
      // Reading history does not claim delivery/read until the client acknowledges it.
      return { ...state, items: page.reverse().map(row => shown(row, actor.id)), unreadCount, peerReadSequence: await this.peerRead(tx, actor.id, orderId, channel), nextBefore: rows.length > 20 ? page[0].sequence : null, retentionHours: state.isSandbox ? 24 : null, staffCanRead: staffChatEnabled() };
    }, { isolationLevel: 'Serializable' });
  }
  /** A picture as a message: the same checks, limits and notice as text, and the same key never sends it twice. */
  async sendPhoto(actor: Principal, orderId: string, channel: string, key: unknown, request: Upload, replyTo?: string) {
    if (channel === anythingChannel) return this.anything.sendPhoto(actor, orderId, key, request, replyTo);
    await this.db.$transaction(tx => this.access(tx, actor, orderId, channel));
    await photoUploads.hit(this.db, actor.id);
    return this.send(actor, orderId, channel, key, { text: photoBody, replyTo }, await chatPicture(request));
  }
  /** The picture of one message, to the people of this conversation while they may read it. */
  async photo(actor: Principal, orderId: string, channel: string, messageId: string) {
    text(messageId, 'messageId', 64);
    if (channel === anythingChannel) return this.anything.photo(actor, orderId, messageId);
    return photoFile(await this.db.$transaction(async tx => {
      await this.access(tx, actor, orderId, channel);
      return tx.chatPhoto.findFirst({ where: { messageId, message: { orderId, channel } }, select: { bytes: true } });
    }));
  }
  async send(actor: Principal, orderId: string, channel: string, key: unknown, body: unknown, picture?: ChatPicture) {
    const input = object(body, ['text', 'replyTo']);
    const message = text(input.text, 'text', 1000), replyToId = replyId(input.replyTo);
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(message)) throw new BadRequestException('Unsupported control characters');
    if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(key)) throw new BadRequestException('Invalid Idempotency-Key');
    return this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${actor.id}))`;
      // Serialize conversation writes and keep rate limits/idempotency in PostgreSQL.
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
      const state = await this.access(tx, actor, orderId, channel);
      const existing = await tx.chatMessage.findUnique({ where: { senderId_clientKey: { senderId: actor.id, clientKey: key } }, include: { photo: { select: { sha256: true } } } });
      if (existing) {
        if (existing.orderId !== orderId || existing.channel !== channel || existing.body !== message || existing.replyToId !== replyToId || existing.photo?.sha256 !== picture?.sha256) throw new ConflictException('Key reused');
        return { id: existing.id, sequence: existing.sequence, createdAt: existing.createdAt, isSandbox: state.isSandbox };
      }
      if (state.closed) throw new ConflictException('Conversation closed');
      if (replyToId && !await tx.chatMessage.findFirst({ where: { id: replyToId, orderId, channel }, select: { id: true } })) throw noSuchMessage();
      const recent = await tx.chatMessage.count({ where: { senderId: actor.id, createdAt: { gt: new Date(Date.now() - 60000) } } });
      if (recent >= 20) throw new HttpException('Message rate exceeded', 429);
      const created = await tx.chatMessage.create({ data: { orderId, channel, senderId: actor.id, senderRole: actor.role, clientKey: key, body: message, replyToId, ...(picture ? { kind: 'PHOTO', photo: { create: photoData(picture) } } : {}) }, select: { id: true, sequence: true, createdAt: true } });
      let recipients = await this.recipients(tx, orderId, channel);
      recipients = recipients.filter(id => id !== actor.id);
      if (recipients.length) await tx.chatNotice.createMany({ data: recipients.map(recipientId => ({ orderId, channel, messageId: created.id, recipientId })) });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: actor.id, action: state.isSandbox ? 'SANDBOX_CHAT_SENT' : 'CHAT_SENT', entityKind: 'Order', entityId: orderId } });
      return { ...created, isSandbox: state.isSandbox };
    });
  }
  /** This person's reaction to one message, their own included. No notice and no audit row: it says nothing new. */
  async react(actor: Principal, orderId: string, channel: string, body: unknown) {
    const { messageId, emoji } = reactionInput(body);
    await this.db.$transaction(tx => this.access(tx, actor, orderId, channel));
    await reactionLimit.hit(this.db, actor.id);
    return this.db.$transaction(async tx => {
      if ((await this.access(tx, actor, orderId, channel)).closed) throw new ConflictException('Conversation closed');
      if (!await tx.chatMessage.findFirst({ where: { id: messageId, orderId, channel }, select: { id: true } })) throw noSuchMessage();
      await tx.chatReaction.upsert({ where: { messageId_actorId: { messageId, actorId: actor.id } }, create: { messageId, actorId: actor.id, emoji }, update: { emoji } });
      return { messageId, reactions: reactionsOf(await tx.chatReaction.findMany({ where: { messageId } }), actor.id) };
    });
  }
  async read(actor: Principal, orderId: string, channel: string, body: unknown) {
    const input = object(body, ['sequence']); const sequence = integer(input.sequence, 'sequence', 1);
    return this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
      await this.access(tx, actor, orderId, channel);
      if (!await tx.chatMessage.findFirst({ where: { orderId, channel, sequence } })) throw new NotFoundException();
      const current = await tx.chatRead.findUnique({ where: { orderId_channel_actorId: { orderId, channel, actorId: actor.id } } });
      await tx.chatRead.upsert({ where: { orderId_channel_actorId: { orderId, channel, actorId: actor.id } }, create: { orderId, channel, actorId: actor.id, lastSequence: sequence }, update: { lastSequence: Math.max(sequence, current?.lastSequence ?? 0) } });
      // What was read on the screen is no longer a new notice.
      const seen = await tx.chatMessage.findMany({ where: { orderId, channel, sequence: { lte: sequence } }, select: { id: true } });
      await tx.chatNotice.updateMany({ where: { orderId, channel, recipientId: actor.id, kind: 'CHAT_MESSAGE', readAt: null, messageId: { in: seen.map(m => m.id) } }, data: { readAt: new Date() } });
      return { acknowledged: true };
    });
  }
  async block(actor: Principal, orderId: string, channel: string, body: unknown) {
    const input = object(body, ['blocked']); const blocked = boolean(input.blocked, 'blocked');
    return this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
      await this.access(tx, actor, orderId, channel);
      await tx.chatBlock.upsert({ where: { orderId_channel_actorId: { orderId, channel, actorId: actor.id } }, create: { orderId, channel, actorId: actor.id, blocked }, update: { blocked } });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: actor.id, action: blocked ? 'CHAT_BLOCKED' : 'CHAT_UNBLOCKED', entityKind: 'Order', entityId: orderId } });
      return { blocked };
    });
  }
  async report(actor: Principal, orderId: string, channel: string, body: unknown) {
    const input = object(body, ['messageId', 'reason']); const messageId = text(input.messageId, 'messageId', 64), reason = text(input.reason, 'reason', 500);
    return this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${actor.id}))`;
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
      await this.access(tx, actor, orderId, channel);
      if (!await tx.chatMessage.findFirst({ where: { id: messageId, orderId, channel, senderId: { not: actor.id } } })) throw new NotFoundException();
      const prior = await tx.chatReport.findUnique({ where: { reporterId_messageId: { reporterId: actor.id, messageId } } });
      if (prior) return { id: prior.id, status: prior.status, version: prior.version };
      if (await tx.chatReport.count({ where: { reporterId: actor.id, createdAt: { gt: new Date(Date.now() - 3600000) } } }) >= 10) throw new HttpException('Report rate exceeded', 429);
      const report = await tx.chatReport.create({ data: { orderId, channel, messageId, reporterId: actor.id, reason }, select: { id: true, status: true, version: true } });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: actor.id, action: 'CHAT_REPORTED', entityKind: 'ChatReport', entityId: report.id } });
      return report;
    });
  }
  /** Staff of the order's region, while its conversations can still be read. Chat switched off since keeps no report from them. */
  private async moderator(tx: Prisma.TransactionClient, actor: Principal, orderId: string) {
    if (!staffRoles.includes(actor.role) || !await tx.user.findFirst({ where: { id: actor.id, role: actor.role, isActive: true } })) throw new NotFoundException();
    const order = await tx.order.findFirst({ where: { id: orderId, ...(actor.role === 'SUPER_ADMIN' ? {} : { region: { members: { some: { userId: actor.id } } } }) }, select: { isSandbox: true, createdAt: true, updatedAt: true, status: true } });
    if (!order || !this.open(order)) throw new NotFoundException();
  }
  /** Reports of every conversation in the region, order or not (chat-reports.ts). */
  reports(actor: Principal, regionId: string, state?: string, before?: string) { return listReports(this.db, actor, regionId, state, before); }
  /** The service of the conversation a report was written in, when it is not on an order. */
  private async elsewhere(id: string) {
    text(id, 'id', 64);
    if (await this.db.pharmacyChatReport.count({ where: { id } })) return this.pharmacy;
    return await this.db.anythingChatReport.count({ where: { id } }) ? this.anything : null;
  }
  /** Reads the reported message (audited each time), or decides the report. */
  async review(actor: Principal, id: string, body?: unknown): Promise<unknown> {
    const other = await this.elsewhere(id); if (other) return other.review(actor, id, body);
    return this.db.$transaction(async tx => {
      const report = await tx.chatReport.findUnique({ where: { id } }); if (!report) throw new NotFoundException();
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${report.orderId} FOR UPDATE`;
      await this.moderator(tx, actor, report.orderId);
      if (body !== undefined) {
        const { status, version, reason } = reportDecision(body);
        const updated = await tx.chatReport.updateMany({ where: { id, version }, data: { status, version: { increment: 1 } } }); if (updated.count !== 1) throw new ConflictException('Report changed');
        await tx.auditLog.create({ data: { ...requestOrigin(), actorId: actor.id, action: `CHAT_REPORT_${status}`, entityKind: 'ChatReport', entityId: id, detailJson: { previousVersion: version, reason } } });
        return { id, status, version: version + 1 };
      }
      const message = await tx.chatMessage.findFirst({ where: { id: report.messageId, orderId: report.orderId, channel: report.channel }, select: { body: true, kind: true, createdAt: true, senderRole: true } });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: actor.id, action: 'CHAT_REPORT_REVIEWED', entityKind: 'ChatReport', entityId: id } });
      return { id, status: report.status, version: report.version, reason: report.reason, message };
    });
  }
  /** The picture of a reported message, for the staff member reviewing it. */
  async reportPhoto(actor: Principal, id: string) {
    const other = await this.elsewhere(id); if (other) return other.reportPhoto(actor, id);
    return photoFile(await this.db.$transaction(async tx => {
      const report = await tx.chatReport.findUnique({ where: { id } }); if (!report) throw new NotFoundException();
      await this.moderator(tx, actor, report.orderId);
      return tx.chatPhoto.findFirst({ where: { messageId: report.messageId, message: { orderId: report.orderId, channel: report.channel } }, select: { bytes: true } });
    }));
  }
  /**
   * This person's conversations (newest first, at most 40): each with the other side, the newest message,
   * unread count and whether it is closed. Built from the same checks as reading a conversation.
   */
  async mine(actor: Principal, orderId?: string) {
    this.gate(); if (orderId !== undefined) text(orderId, 'orderId', 64);
    return this.db.$transaction(async tx => {
      const day = new Date(Date.now() - 24 * 3600000);
      const recent: Prisma.OrderWhereInput = { ...(orderId ? { id: orderId } : {}), OR: [{ status: { notIn: finished } }, { updatedAt: { gt: day } }] };
      const pairs: { orderId: string; channel: string; shop?: string; over?: boolean }[] = [];
      // A finished order's conversations with its Rider are listed only when somebody wrote in them.
      const over = (order: { status: OrderStatus }) => finished.includes(order.status);
      const shopsOf = async (ids: string[]) => new Map((await tx.vendorOrder.findMany({ where: { orderId: { in: ids } }, select: { id: true, orderId: true, branch: { select: { label: true, vendor: { select: { name: true, category: true } } } } } })).map(v => [v.id, v]));
      if (actor.role === 'CUSTOMER') {
        const orders = await tx.order.findMany({ where: { customerId: actor.id, ...recent }, orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, ...riderSelect, vendorOrders: { select: { id: true, branch: { select: { vendor: { select: { name: true, category: true } } } } } } } });
        for (const o of orders) {
          if (riderOf(o)) pairs.push({ orderId: o.id, channel: 'rider', over: over(o) });
          for (const v of o.vendorOrders) if (v.branch.vendor.category !== 'PHARMACY') pairs.push({ orderId: o.id, channel: v.id, shop: v.branch.vendor.name });
        }
      } else if (actor.role === 'RIDER') {
        // The orders in hand, then the ones this Rider finished in the last day and somebody wrote in.
        const rows = (await tx.dispatchAssignment.findMany({ where: { route: { rider: { userId: actor.id } }, order: recent, OR: [{ active: true }, { order: { status: { in: finished }, chatMessages: { some: {} } } }] }, orderBy: [{ active: 'desc' }, { acceptedAt: 'desc' }], take: 20, select: { orderId: true, order: { select: riderSelect } } })).filter(r => riderOf(r.order));
        const shops = await shopsOf(rows.map(r => r.orderId));
        for (const r of rows) {
          pairs.push({ orderId: r.orderId, channel: 'rider', over: over(r.order) });
          for (const v of shops.values()) if (v.orderId === r.orderId && v.branch.vendor.category !== 'PHARMACY') pairs.push({ orderId: r.orderId, channel: riderShopChannel(v.id), shop: v.branch.vendor.name, over: over(r.order) });
        }
      } else if (actor.role === 'MERCHANT') {
        const rows = await tx.vendorOrder.findMany({ where: { branch: { members: { some: { userId: actor.id } }, vendor: { category: { not: 'PHARMACY' } } }, order: recent }, orderBy: { order: { createdAt: 'desc' } }, take: 20, select: { id: true, orderId: true, order: { select: riderSelect } } });
        for (const v of rows) {
          pairs.push({ orderId: v.orderId, channel: v.id });
          if (riderOf(v.order)) pairs.push({ orderId: v.orderId, channel: riderShopChannel(v.id), over: over(v.order) });
        }
      }
      const items: { orderId: string; channel: string; kind: string; shopName: string | null; closed: boolean; isSandbox: boolean; unread: number; last: ReturnType<typeof shown> | null }[] = [];
      for (const pair of pairs.slice(0, 40)) {
        let state;
        try { state = await this.access(tx, actor, pair.orderId, pair.channel); } catch (e) { if (e instanceof NotFoundException || e instanceof ServiceUnavailableException) continue; throw e; }
        const last = await tx.chatMessage.findFirst({ where: { orderId: pair.orderId, channel: pair.channel }, orderBy: { sequence: 'desc' }, select: rowSelect });
        if (!last && pair.over) continue;
        const own = await tx.chatRead.findUnique({ where: { orderId_channel_actorId: { orderId: pair.orderId, channel: pair.channel, actorId: actor.id } } });
        const unread = await tx.chatMessage.count({ where: { orderId: pair.orderId, channel: pair.channel, senderId: { not: actor.id }, sequence: { gt: own?.lastSequence ?? 0 } } });
        items.push({ orderId: pair.orderId, channel: pair.channel, kind: state.kind, shopName: pair.shop ?? null, closed: state.closed, isSandbox: state.isSandbox, unread, last: last ? { ...shown(last, actor.id), body: preview(last.body) } : null });
      }
      // Order-anything requests have their own customer ↔ Rider conversation (anything-chat.ts).
      items.push(...await this.anything.mine(tx, actor, orderId));
      // A customer's conversations with pharmacies (pharmacy-chat.ts); the pharmacy answers them in the portal.
      if (actor.role === 'CUSTOMER' && !orderId) items.push(...await this.pharmacy.mine(tx, actor));
      // Newest message first; order and request messages have separate sequences, so compare times.
      const at = (item: (typeof items)[number]) => item.last ? new Date(item.last.createdAt).getTime() : 0;
      items.sort((a, b) => at(b) - at(a) || (b.last?.sequence ?? 0) - (a.last?.sequence ?? 0));
      return { items, unreadTotal: items.reduce((sum, item) => sum + item.unread, 0) };
    }, { isolationLevel: 'Serializable' });
  }
  /** Staff inbox: on with CHAT_STAFF_INBOX_ENABLED, for support and admins, only their regions (a super admin: all). */
  private async staff(tx: Prisma.TransactionClient, actor: Principal) {
    if (!staffChatEnabled()) throw new ServiceUnavailableException('Chat inbox is not enabled');
    this.gate();
    if (!staffRoles.includes(actor.role) || !await tx.user.findFirst({ where: { id: actor.id, role: actor.role, isActive: true } })) throw new NotFoundException();
  }
  /** The conversation exists and this staff member may see it (region, window, gate). */
  private async staffConversation(tx: Prisma.TransactionClient, actor: Principal, orderId: string, channel: string) {
    await this.staff(tx, actor); text(orderId, 'orderId', 64); text(channel, 'channel', 64);
    const order = await tx.order.findFirst({ where: { id: orderId, ...(actor.role === 'SUPER_ADMIN' ? {} : { region: { members: { some: { userId: actor.id } } } }) }, select: { isSandbox: true, createdAt: true, updatedAt: true, status: true } });
    if (!order) throw new NotFoundException();
    try { this.orderGate(order.isSandbox); } catch { throw new NotFoundException(); }
    if (!this.open(order)) throw new NotFoundException();
    const known = await tx.chatMessage.findFirst({ where: { orderId, channel }, select: { id: true } });
    // A conversation without messages yet is still valid when its parties exist.
    if (!known) await this.parties(tx, orderId, channel);
    return this.state(tx, order, orderId, channel);
  }
  async staffList(actor: Principal, query: { regionId?: string; kind?: string; state?: string; q?: string; before?: string }) {
    const regionId = query.regionId || undefined, kind = query.kind || undefined, state = query.state || undefined, q = query.q?.trim() || undefined;
    if (regionId) text(regionId, 'regionId', 64);
    if (kind && !['CUSTOMER_RIDER', 'CUSTOMER_SHOP', 'RIDER_SHOP', 'ANYTHING'].includes(kind)) throw new BadRequestException('Unknown kind');
    if (state && !['open', 'closed', 'held', 'reported', 'unanswered'].includes(state)) throw new BadRequestException('Unknown state');
    if (q && !/^[A-Za-z0-9]{3,12}$/.test(q)) throw new BadRequestException('Search by order code');
    const before = query.before === undefined || query.before === '' ? undefined : integer(Number(query.before), 'before', 1);
    return this.db.$transaction(async tx => {
      await this.staff(tx, actor);
      if (actor.role !== 'SUPER_ADMIN' && (!regionId || !await tx.regionMembership.findUnique({ where: { userId_regionId: { userId: actor.id, regionId } } }))) throw new NotFoundException();
      // Order-anything conversations are their own kind (their own tables and sequence).
      if (kind === 'ANYTHING') return this.anything.staffList(tx, { regionId, state, q, before });
      const day = new Date(Date.now() - 24 * 3600000);
      const kinds: Prisma.OrderWhereInput[] = [];
      if (sandboxMessagingEnabled()) kinds.push({ isSandbox: true, createdAt: { gt: day } });
      if (liveChatEnabled()) kinds.push({ isSandbox: false, OR: [{ status: { notIn: finished } }, { updatedAt: { gt: day } }] });
      const channel: Prisma.StringFilter | string | undefined = kind === 'CUSTOMER_RIDER' ? 'rider' : kind === 'RIDER_SHOP' ? { startsWith: 'rs-' } : undefined;
      const where: Prisma.ChatMessageWhereInput = {
        ...(channel ? { channel } : {}),
        ...(kind === 'CUSTOMER_SHOP' ? { AND: [{ channel: { not: 'rider' } }, { NOT: { channel: { startsWith: 'rs-' } } }] } : {}),
        order: { ...(regionId ? { regionId } : {}), ...(q ? { id: { endsWith: q.toLowerCase() } } : {}), OR: kinds.length ? kinds : [{ id: '' }] },
      };
      const groups = await tx.chatMessage.groupBy({ by: ['orderId', 'channel'], where, _max: { sequence: true }, _count: { _all: true }, ...(before ? { having: { sequence: { _max: { lt: before } } } } : {}), orderBy: { _max: { sequence: 'desc' } }, take: 21 });
      const items = [];
      for (const group of groups.slice(0, 20)) {
        const order = await tx.order.findUniqueOrThrow({ where: { id: group.orderId }, select: { status: true, isSandbox: true, createdAt: true, region: { select: { name: true } } } });
        const st = await this.state(tx, order, group.orderId, group.channel);
        const last = await tx.chatMessage.findFirstOrThrow({ where: { orderId: group.orderId, channel: group.channel }, orderBy: { sequence: 'desc' }, select: rowSelect });
        const reports = await tx.chatReport.count({ where: { orderId: group.orderId, channel: group.channel, status: 'OPEN' } });
        const item = { orderId: group.orderId, channel: group.channel, kind: st.kind, orderStatus: order.status, regionName: order.region.name, isSandbox: order.isSandbox, closed: st.closed, held: st.held, blocked: st.blocked, openReports: reports, messages: group._count._all, last: { senderRole: last.senderRole, fromStaff: staffRoles.includes(last.senderRole), body: preview(last.body), sequence: last.sequence, createdAt: last.createdAt, createdAtCairo: cairo.format(last.createdAt) } };
        if (state === 'open' && item.closed || state === 'closed' && !item.closed || state === 'held' && !item.held || state === 'reported' && !item.openReports || state === 'unanswered' && item.last.fromStaff) continue;
        items.push(item);
      }
      return { items, nextBefore: groups.length > 20 ? groups[19]._max.sequence : null };
    }, { isolationLevel: 'Serializable' });
  }
  async staffHistory(actor: Principal, orderId: string, channel: string, before?: string) {
    const cursor = before === undefined || before === '' ? undefined : integer(Number(before), 'before', 1);
    return this.db.$transaction(async tx => {
      if (channel === anythingChannel) { await this.staff(tx, actor); return this.anything.staffHistory(tx, actor, orderId, cursor); }
      const state = await this.staffConversation(tx, actor, orderId, channel);
      const rows = await tx.chatMessage.findMany({ where: { orderId, channel, ...(cursor ? { sequence: { lt: cursor } } : {}) }, orderBy: { sequence: 'desc' }, take: 51, select: rowSelect });
      const page = rows.slice(0, 50);
      const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { status: true, createdAt: true, customer: { select: { displayName: true } }, region: { select: { name: true } } } });
      const parties: { role: string; name: string }[] = [];
      const kind = chatKind(channel);
      if (kind !== 'RIDER_SHOP') parties.push({ role: 'CUSTOMER', name: order.customer.displayName });
      if (kind !== 'CUSTOMER_SHOP') {
        const assignment = await tx.dispatchAssignment.findFirst({ where: { orderId }, select: { active: true, route: { select: { rider: { select: { user: { select: { displayName: true } } } } } } } });
        if (assignment) parties.push({ role: 'RIDER', name: assignment.route.rider.user.displayName });
      }
      if (kind !== 'CUSTOMER_RIDER') {
        const vendor = await tx.vendorOrder.findFirst({ where: { id: kind === 'RIDER_SHOP' ? channel.slice(3) : channel, orderId }, select: { branch: { select: { label: true, vendor: { select: { name: true } } } } } });
        if (vendor) parties.push({ role: 'MERCHANT', name: shopPlace(vendor.branch) });
      }
      const hold = await tx.chatHold.findUnique({ where: { orderId_channel: { orderId, channel } }, select: { reason: true, createdAt: true } });
      const reports = await tx.chatReport.findMany({ where: { orderId, channel }, orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, messageId: true, status: true, reason: true, version: true, createdAt: true } });
      // One audit row per person and conversation each hour, without message text, so polling does not flood the log.
      const hour = new Date(Date.now() - 3600000);
      if (!cursor && !await tx.auditLog.findFirst({ where: { actorId: actor.id, action: 'CHAT_STAFF_VIEWED', entityKind: 'Order', entityId: orderId, createdAt: { gt: hour }, detailJson: { path: ['channel'], equals: channel } }, select: { id: true } })) {
        await tx.auditLog.create({ data: { ...requestOrigin(), actorId: actor.id, action: 'CHAT_STAFF_VIEWED', entityKind: 'Order', entityId: orderId, detailJson: { channel } } });
      }
      return { ...state, orderId, channel, orderStatus: order.status, regionName: order.region.name, orderCreatedAt: order.createdAt, parties, hold, reports, items: page.reverse().map(row => ({ ...shown(row, actor.id), mine: false })), nextBefore: rows.length > 50 ? page[0].sequence : null };
    }, { isolationLevel: 'Serializable' });
  }
  /** Staff see a picture in a conversation they may read; opening the conversation is what the audit log records. */
  async staffPhoto(actor: Principal, orderId: string, channel: string, messageId: string) {
    text(messageId, 'messageId', 64);
    return photoFile(await this.db.$transaction(async tx => {
      if (channel === anythingChannel) { await this.staff(tx, actor); return this.anything.staffPhoto(tx, actor, orderId, messageId); }
      await this.staffConversation(tx, actor, orderId, channel);
      return tx.chatPhoto.findFirst({ where: { messageId, message: { orderId, channel } }, select: { bytes: true } });
    }));
  }
  async staffHold(actor: Principal, orderId: string, channel: string, body: unknown) {
    const input = object(body, ['held', 'reason']); const held = boolean(input.held, 'held'); const reason = text(input.reason, 'reason', 500);
    return this.db.$transaction(async tx => {
      if (channel === anythingChannel) { await this.staff(tx, actor); return this.anything.staffHold(tx, actor, orderId, held, reason); }
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
      await this.staffConversation(tx, actor, orderId, channel);
      if (held) await tx.chatHold.upsert({ where: { orderId_channel: { orderId, channel } }, create: { orderId, channel, heldById: actor.id, reason }, update: {} });
      else await tx.chatHold.deleteMany({ where: { orderId, channel } });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: actor.id, action: held ? 'CHAT_HELD' : 'CHAT_RELEASED', entityKind: 'Order', entityId: orderId, detailJson: { channel, reason } } });
      return { held };
    });
  }
  /** A message from support into the conversation: both sides see it as "Tayarak support". Allowed while held, not after the order closed. */
  async staffSend(actor: Principal, orderId: string, channel: string, key: unknown, body: unknown) {
    const input = object(body, ['text']);
    const message = text(input.text, 'text', 1000);
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f‪-‮⁦-⁩]/u.test(message)) throw new BadRequestException('Unsupported control characters');
    if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(key)) throw new BadRequestException('Invalid Idempotency-Key');
    return this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${actor.id}))`;
      if (channel === anythingChannel) { await this.staff(tx, actor); return this.anything.staffSend(tx, actor, orderId, key, message); }
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
      const state = await this.staffConversation(tx, actor, orderId, channel);
      const existing = await tx.chatMessage.findUnique({ where: { senderId_clientKey: { senderId: actor.id, clientKey: key } } });
      if (existing) {
        if (existing.orderId !== orderId || existing.channel !== channel || existing.body !== message) throw new ConflictException('Key reused');
        return { id: existing.id, sequence: existing.sequence, createdAt: existing.createdAt };
      }
      const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { status: true } });
      if (finished.includes(order.status as OrderStatus)) throw new ConflictException('Conversation closed');
      if (await tx.chatMessage.count({ where: { senderId: actor.id, createdAt: { gt: new Date(Date.now() - 60000) } } }) >= 20) throw new HttpException('Message rate exceeded', 429);
      const created = await tx.chatMessage.create({ data: { orderId, channel, senderId: actor.id, senderRole: actor.role, clientKey: key, body: message }, select: { id: true, sequence: true, createdAt: true } });
      const recipients = await this.recipients(tx, orderId, channel).catch(e => { if (e instanceof NotFoundException) return [] as string[]; throw e; });
      if (recipients.length) await tx.chatNotice.createMany({ data: recipients.map(recipientId => ({ orderId, channel, messageId: created.id, recipientId })) });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: actor.id, action: 'CHAT_STAFF_SENT', entityKind: 'Order', entityId: orderId, detailJson: { channel } } });
      return { ...created, isSandbox: state.isSandbox };
    });
  }
  /** Notices of real orders always; notices of sandbox orders only while the chat sandbox is on (test databases). */
  private async orderNotices(tx: Prisma.TransactionClient, actor: Principal, cursor: NoticeCursor | null): Promise<NoticeRow[]> {
    const rows = await tx.chatNotice.findMany(noticePage(actor.id, cursor));
    return rows.map(row => ({ id: row.id, createdAt: row.createdAt, show: async () => {
      let resource: { resourceType: string; regionId?: string; isSandbox: boolean };
      try { resource = await this.noticeAccess(tx, actor, row); } catch (e) { if (e instanceof NotFoundException) return null; throw e; }
      if (!row.deliveredAt) await tx.chatNotice.updateMany({ where: { id: row.id, recipientId: actor.id, deliveredAt: null }, data: { deliveredAt: new Date() } });
      const orderTitle = (resource.isSandbox ? undefined : liveOrderNoticeTitles[row.kind as OrderNoticeKind]) ?? orderNoticeTitles[row.kind as OrderNoticeKind];
      const dispatchTitle = (resource.isSandbox ? dispatchNoticeTitles : liveDispatchNoticeTitles)[row.kind as keyof typeof dispatchNoticeTitles];
      return { id: row.id, kind: row.kind, ...resource, title: row.kind === 'CHAT_MESSAGE' ? 'عندك تحديث في محادثة طلب' : orderTitle ?? dispatchTitle, orderId: row.orderId, channel: row.channel, read: !!row.readAt, createdAt: row.createdAt };
    } }));
  }
  /**
   * One list by time: order notices, shop and pharmacy conversations (pharmacy-chat.ts) and, for an app that asks with
   * ?anything=1 and ?clinics=1, order-anything requests (anything-chat.ts) and doctor bookings (clinic-notice-list.ts).
   * An older app does not know the last two kinds and cannot open them.
   */
  async notifications(actor: Principal, before?: string, withAnything = false, withClinics = false) {
    if (before !== undefined) text(before, 'before', 64);
    return this.db.$transaction(async tx => {
      let cursor: NoticeCursor | null = before ? await tx.chatNotice.findFirst({ where: { id: before, recipientId: actor.id }, select: { id: true, createdAt: true } }) ?? await this.pharmacy.noticeCursor(tx, actor, before) ?? await this.anything.noticeCursor(tx, actor, before) ?? await clinicNoticeCursor(tx, actor, before) : null;
      if (before && !cursor) throw new NotFoundException();
      const items = [];
      // Notices about something this person may no longer open are skipped and the list goes on behind them. The next page
      // starts after the last notice looked at, shown or not, so none is lost or repeated. After five rounds the page ends
      // early and still offers the next one.
      let more = true;
      for (let round = 0; round < 5 && more && items.length < noticePageSize; round++) {
        const rows = [...await this.orderNotices(tx, actor, cursor), ...await this.pharmacy.notices(tx, actor, cursor), ...(withAnything ? await this.anything.notices(tx, actor, cursor) : []), ...(withClinics ? await clinicNotices(tx, actor, cursor) : [])]
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
        let looked = 0;
        for (const row of rows.slice(0, noticePageSize)) {
          if (items.length === noticePageSize) break;
          const item = await row.show();
          if (item) items.push(item);
          cursor = { id: row.id, createdAt: row.createdAt }; looked++;
        }
        more = rows.length > looked;
      }
      return { items, nextBefore: more ? cursor?.id ?? null : null, unreadOnPage: items.filter(item => !item.read).length };
    });
  }
  async readNotification(actor: Principal, id: string) {
    return this.db.$transaction(async tx => {
      const row = await tx.chatNotice.findFirst({ where: { id, recipientId: actor.id } });
      if (!row) { if (await this.pharmacy.readNotice(tx, actor, id) || await this.anything.readNotice(tx, actor, id) || await readClinicNotice(tx, actor, id)) return { read: true }; throw new NotFoundException(); }
      await this.noticeAccess(tx, actor, row);
      await tx.chatNotice.updateMany({ where: { id, recipientId: actor.id, readAt: null }, data: { readAt: new Date() } });
      return { read: true };
    });
  }
  private async noticeAccess(tx: Prisma.TransactionClient, actor: Principal, row: { orderId: string; channel: string; kind: string; createdAt: Date }) {
    if (row.createdAt.getTime() <= Date.now() - 24 * 3600000) throw new NotFoundException();
    const order = await tx.order.findFirst({ where: { id: row.orderId, ...(sandboxMessagingEnabled() ? {} : { isSandbox: false }) }, select: { customerId: true, isSandbox: true, status: true } });
    if (!order) throw new NotFoundException();
    const isSandbox = order.isSandbox;
    if (row.kind === 'CHAT_MESSAGE') {
      // A notice of a conversation that is now switched off is hidden, not an error for the whole list.
      try { await this.access(tx, actor, row.orderId, row.channel); } catch (e) { throw e instanceof ServiceUnavailableException ? new NotFoundException() : e; }
      return { resourceType: 'CHAT', isSandbox };
    }
    if ((!Object.hasOwn(orderNoticeTitles, row.kind) && !Object.hasOwn(dispatchNoticeTitles, row.kind)) || !await tx.user.findFirst({ where: { id: actor.id, role: actor.role, isActive: true } })) throw new NotFoundException();
    if (row.kind === 'ADMIN_ASSISTANCE') {
      if (!['ADMIN', 'SUPER_ADMIN'].includes(actor.role)) throw new NotFoundException();
      const job = await tx.dispatchJob.findFirst({ where: { id: row.channel, orderId: row.orderId }, select: { regionId: true, order: { select: { regionId: true } } } });
      if (!job || job.regionId !== job.order.regionId || (actor.role !== 'SUPER_ADMIN' && !await tx.regionMembership.findUnique({ where: { userId_regionId: { userId: actor.id, regionId: job.regionId } } }))) throw new NotFoundException();
      return { resourceType: 'ADMIN_DISPATCH', regionId: job.regionId, isSandbox };
    }
    if (Object.hasOwn(dispatchNoticeTitles, row.kind)) {
      if (actor.role === 'RIDER' && row.channel === 'offers' && await tx.dispatchOffer.findFirst({ where: { job: { orderId: row.orderId }, rider: { userId: actor.id } } })) return { resourceType: 'RIDER_WORK', isSandbox };
      throw new NotFoundException();
    }
    // A personal ride: the customer's notices open the ride, and a Rider sees those of a ride that was offered to them.
    if (row.kind.startsWith('RIDE_')) {
      if (actor.role === 'CUSTOMER' && order.customerId === actor.id && row.channel === 'order') return { resourceType: 'RIDE', isSandbox };
      if (actor.role === 'RIDER' && row.channel === 'ride' && await tx.rideOffer.findFirst({ where: { rideId: row.orderId, rider: { userId: actor.id } }, select: { id: true } })) return { resourceType: 'RIDER_RIDE', isSandbox };
      throw new NotFoundException();
    }
    if (actor.role === 'CUSTOMER' && order.customerId === actor.id && row.channel === 'order') return { resourceType: 'ORDER', isSandbox };
    if (actor.role === 'MERCHANT' && await tx.vendorOrder.findFirst({ where: { id: row.channel, orderId: row.orderId, branch: { vendor: { category: { not: 'PHARMACY' } }, members: { some: { userId: actor.id } } } } })) return { resourceType: 'VENDOR_ORDER', isSandbox };
    // A cancellation ends the assignment at once, so the Rider still reads its notice once the order is cancelled.
    if (actor.role === 'RIDER' && row.channel === 'route' && await tx.dispatchAssignment.findFirst({ where: { orderId: row.orderId, ...(row.kind === 'ORDER_CANCELLATION' && order.status === 'CANCELLED' ? {} : { active: true }), route: { rider: { userId: actor.id } } } })) return { resourceType: 'RIDER_ROUTE', isSandbox };
    if (actor.role === 'RIDER' && row.kind === 'RETURN_UPDATED' && row.channel === 'return' && await tx.sandboxReturnCase.findFirst({ where: { orderId: row.orderId, riderUserId: actor.id } })) return { resourceType: 'RIDER_RETURN', isSandbox };
    throw new NotFoundException();
  }
}

type Upload = AuthRequest & AsyncIterable<Buffer>;
@Controller('api/orders/:orderId/chat/:channel')
class ChatController {
  constructor(private readonly chat: ChatService) {}
  @Post('photos') @Header('Cache-Control', 'no-store') sendPhoto(@Req() r: Upload, @Param('orderId') order: string, @Param('channel') channel: string, @Query('replyTo') replyTo?: string) { return this.chat.sendPhoto(r.principal, order, channel, r.headers['idempotency-key'], r, replyTo); }
  @Get('photos/:messageId') @Header('Cache-Control', 'private, no-store') photo(@Req() r: AuthRequest, @Param('orderId') order: string, @Param('channel') channel: string, @Param('messageId') message: string) { return this.chat.photo(r.principal, order, channel, message); }
  @Get() @Header('Cache-Control', 'no-store') history(@Req() r: AuthRequest, @Param('orderId') order: string, @Param('channel') channel: string, @Query('before') before?: string) { return this.chat.history(r.principal, order, channel, before); }
  @Post() @Header('Cache-Control', 'no-store') send(@Req() r: AuthRequest, @Param('orderId') order: string, @Param('channel') channel: string, @Body() body: unknown) { return this.chat.send(r.principal, order, channel, r.headers['idempotency-key'], body); }
  @Post('read') @Header('Cache-Control', 'no-store') read(@Req() r: AuthRequest, @Param('orderId') order: string, @Param('channel') channel: string, @Body() body: unknown) { return this.chat.read(r.principal, order, channel, body); }
  @Post('block') @Header('Cache-Control', 'no-store') block(@Req() r: AuthRequest, @Param('orderId') order: string, @Param('channel') channel: string, @Body() body: unknown) { return this.chat.block(r.principal, order, channel, body); }
  @Post('reports') @Header('Cache-Control', 'no-store') report(@Req() r: AuthRequest, @Param('orderId') order: string, @Param('channel') channel: string, @Body() body: unknown) { return this.chat.report(r.principal, order, channel, body); }
  @Post('reactions') @Header('Cache-Control', 'no-store') react(@Req() r: AuthRequest, @Param('orderId') order: string, @Param('channel') channel: string, @Body() body: unknown) { return this.chat.react(r.principal, order, channel, body); }
}

@Controller('api/vendor-orders/:id/chat')
class VendorChatController {
  constructor(private readonly chat: ChatService) {}
  @Post('photos') @Header('Cache-Control', 'no-store') async sendPhoto(@Req() r: Upload, @Param('id') id: string, @Query('replyTo') replyTo?: string) { return this.chat.sendPhoto(r.principal, await this.chat.vendorOrder(id), id, r.headers['idempotency-key'], r, replyTo); }
  @Get('photos/:messageId') @Header('Cache-Control', 'private, no-store') async photo(@Req() r: AuthRequest, @Param('id') id: string, @Param('messageId') message: string) { return this.chat.photo(r.principal, await this.chat.vendorOrder(id), id, message); }
  @Post('rider/photos') @Header('Cache-Control', 'no-store') async sendRiderPhoto(@Req() r: Upload, @Param('id') id: string, @Query('replyTo') replyTo?: string) { return this.chat.sendPhoto(r.principal, await this.chat.vendorOrder(id), riderShopChannel(id), r.headers['idempotency-key'], r, replyTo); }
  @Get('rider/photos/:messageId') @Header('Cache-Control', 'private, no-store') async riderPhoto(@Req() r: AuthRequest, @Param('id') id: string, @Param('messageId') message: string) { return this.chat.photo(r.principal, await this.chat.vendorOrder(id), riderShopChannel(id), message); }
  @Get() @Header('Cache-Control', 'no-store') async history(@Req() r: AuthRequest, @Param('id') id: string, @Query('before') before?: string) { return this.chat.history(r.principal, await this.chat.vendorOrder(id), id, before); }
  @Post() @Header('Cache-Control', 'no-store') async send(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.chat.send(r.principal, await this.chat.vendorOrder(id), id, r.headers['idempotency-key'], body); }
  @Post('read') @Header('Cache-Control', 'no-store') async read(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.chat.read(r.principal, await this.chat.vendorOrder(id), id, body); }
  @Post('block') @Header('Cache-Control', 'no-store') async block(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.chat.block(r.principal, await this.chat.vendorOrder(id), id, body); }
  @Post('reports') @Header('Cache-Control', 'no-store') async report(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.chat.report(r.principal, await this.chat.vendorOrder(id), id, body); }
  @Post('reactions') @Header('Cache-Control', 'no-store') async react(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.chat.react(r.principal, await this.chat.vendorOrder(id), id, body); }
  // The same shop order's conversation with its Rider (the shop does not see the parent order id).
  @Get('rider') @Header('Cache-Control', 'no-store') async riderHistory(@Req() r: AuthRequest, @Param('id') id: string, @Query('before') before?: string) { return this.chat.history(r.principal, await this.chat.vendorOrder(id), riderShopChannel(id), before); }
  @Post('rider') @Header('Cache-Control', 'no-store') async riderSend(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.chat.send(r.principal, await this.chat.vendorOrder(id), riderShopChannel(id), r.headers['idempotency-key'], body); }
  @Post('rider/read') @Header('Cache-Control', 'no-store') async riderRead(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.chat.read(r.principal, await this.chat.vendorOrder(id), riderShopChannel(id), body); }
  @Post('rider/block') @Header('Cache-Control', 'no-store') async riderBlock(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.chat.block(r.principal, await this.chat.vendorOrder(id), riderShopChannel(id), body); }
  @Post('rider/reports') @Header('Cache-Control', 'no-store') async riderReport(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.chat.report(r.principal, await this.chat.vendorOrder(id), riderShopChannel(id), body); }
  @Post('rider/reactions') @Header('Cache-Control', 'no-store') async riderReact(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.chat.react(r.principal, await this.chat.vendorOrder(id), riderShopChannel(id), body); }
}
@Controller('api')
class ChatSafetyController {
  constructor(private readonly chat: ChatService) {}
  @Get('notifications') @Header('Cache-Control', 'no-store') notices(@Req() r: AuthRequest, @Query('before') before?: string, @Query('anything') anything?: string, @Query('clinics') clinics?: string) { return this.chat.notifications(r.principal, before, anything === '1', clinics === '1'); }
  @Post('notifications/:id/read') @Header('Cache-Control', 'no-store') read(@Req() r: AuthRequest, @Param('id') id: string) { return this.chat.readNotification(r.principal, id); }
  @Get('chat-reports/:id') @Header('Cache-Control', 'no-store') review(@Req() r: AuthRequest, @Param('id') id: string) { return this.chat.review(r.principal, id); }
  @Get('chat-reports/:id/photo') @Header('Cache-Control', 'private, no-store') reportPhoto(@Req() r: AuthRequest, @Param('id') id: string) { return this.chat.reportPhoto(r.principal, id); }
  @Get('chat-reports') @Header('Cache-Control', 'no-store') reports(@Req() r: AuthRequest, @Query('regionId') region: string, @Query('state') state?: string, @Query('before') before?: string) { return this.chat.reports(r.principal, region, state, before); }
  @Post('chat-reports/:id') @Header('Cache-Control', 'no-store') resolve(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.chat.review(r.principal, id, body); }
}
@Controller('api/chats')
class MyChatsController {
  constructor(private readonly chat: ChatService) {}
  @Get() @Header('Cache-Control', 'no-store') mine(@Req() r: AuthRequest, @Query('orderId') orderId?: string) { return this.chat.mine(r.principal, orderId || undefined); }
}
@Controller('api/staff/chats')
class StaffChatController {
  constructor(private readonly chat: ChatService) {}
  @Get() @Header('Cache-Control', 'no-store') list(@Req() r: AuthRequest, @Query() q: Record<string, string>) { return this.chat.staffList(r.principal, { regionId: q.regionId, kind: q.kind, state: q.state, q: q.q, before: q.before }); }
  @Get(':orderId/:channel') @Header('Cache-Control', 'no-store') history(@Req() r: AuthRequest, @Param('orderId') order: string, @Param('channel') channel: string, @Query('before') before?: string) { return this.chat.staffHistory(r.principal, order, channel, before); }
  @Get(':orderId/:channel/photos/:messageId') @Header('Cache-Control', 'private, no-store') photo(@Req() r: AuthRequest, @Param('orderId') order: string, @Param('channel') channel: string, @Param('messageId') message: string) { return this.chat.staffPhoto(r.principal, order, channel, message); }
  @Post(':orderId/:channel/hold') @Header('Cache-Control', 'no-store') hold(@Req() r: AuthRequest, @Param('orderId') order: string, @Param('channel') channel: string, @Body() body: unknown) { return this.chat.staffHold(r.principal, order, channel, body); }
  @Post(':orderId/:channel/messages') @Header('Cache-Control', 'no-store') send(@Req() r: AuthRequest, @Param('orderId') order: string, @Param('channel') channel: string, @Body() body: unknown) { return this.chat.staffSend(r.principal, order, channel, r.headers['idempotency-key'], body); }
}
@Module({ controllers: [ChatController, VendorChatController, ChatSafetyController, MyChatsController, StaffChatController, AnythingChatController, PharmacyChatController, PharmacyChatReportsController, PharmacyInvoicesController], providers: [ChatService, AnythingChatService, PharmacyChatService, PharmacyInvoices, Mutations] })
export class ChatModule {}
