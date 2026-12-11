import { BadRequestException, Body, ConflictException, Controller, Get, Header, HttpException, Injectable, Module, NotFoundException, Param, Post, Query, Req, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, Principal } from '../identity/identity';
import { boolean, integer, object, text } from '../validation';
import { liveOrderNoticeTitles, orderNoticeTitles, OrderNoticeKind, sandboxMessagingEnabled } from '../commerce/order-notices';
import { dispatchNoticeTitles, liveDispatchNoticeTitles } from '../logistics/dispatch-notices';
import { requestOrigin } from '../request-context';

/**
 * Order chat. Sandbox orders: only with the chat sandbox (test databases). Real orders: only when
 * LIVE_CHAT_ENABLED=true, which the owner sets after deciding chat retention (D7, RETENTION_CHAT_DAYS).
 * A real order's conversation stays readable for 24 hours after its last change, then closes.
 */
export const liveChatEnabled = () => process.env.LIVE_CHAT_ENABLED === 'true';
const finished = ['DELIVERED', 'CANCELLED', 'DISPUTED'];
@Injectable()
export class ChatService {
  constructor(private readonly db: PrismaService) {}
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
    return order.isSandbox ? order.createdAt.getTime() >= day : !finished.includes(order.status) || order.updatedAt.getTime() >= day;
  }
  private async access(tx: Prisma.TransactionClient, actor: Principal, orderId: string, channel: string) {
    this.gate(); text(orderId, 'orderId', 64); text(channel, 'channel', 64);
    const current = await tx.user.findFirst({ where: { id: actor.id, isActive: true, role: actor.role }, select: { id: true } });
    const order = await tx.order.findUnique({ where: { id: orderId }, select: { customerId: true, isSandbox: true, createdAt: true, updatedAt: true, status: true } });
    if (!current || !order) throw new NotFoundException();
    this.orderGate(order.isSandbox);
    if (!this.open(order)) throw new NotFoundException();
    if (channel === 'rider') {
      const assignment = await tx.dispatchAssignment.findFirst({ where: { orderId, active: true }, include: { route: { include: { rider: { select: { userId: true, status: true } } } } } });
      if (!assignment || assignment.route.rider.status !== 'ACTIVE' || !(actor.role === 'CUSTOMER' && order.customerId === actor.id || actor.role === 'RIDER' && assignment.route.rider.userId === actor.id)) throw new NotFoundException();
    } else {
      const vendor = await tx.vendorOrder.findFirst({ where: { id: channel, orderId }, select: { branchId: true, branch: { select: { vendor: { select: { category: true } } } } } });
      if (!vendor || vendor.branch.vendor.category === 'PHARMACY') throw new NotFoundException();
      if (!(actor.role === 'CUSTOMER' && order.customerId === actor.id) && !(actor.role === 'MERCHANT' && await tx.branchMembership.findUnique({ where: { userId_branchId: { userId: actor.id, branchId: vendor.branchId } } }))) throw new NotFoundException();
    }
    const blocked = !!await tx.chatBlock.findFirst({ where: { orderId, channel, blocked: true } });
    const moderated = !!await tx.chatReport.findFirst({ where: { orderId, channel, status: 'PAUSED' } });
    return { closed: blocked || moderated || finished.includes(order.status), blocked, moderated, isSandbox: order.isSandbox };
  }
  async history(actor: Principal, orderId: string, channel: string, before?: string) {
    const cursor = before === undefined ? undefined : integer(Number(before), 'before', 1);
    return this.db.$transaction(async tx => {
      const state = await this.access(tx, actor, orderId, channel);
      const rows = await tx.chatMessage.findMany({ where: { orderId, channel, ...(cursor ? { sequence: { lt: cursor } } : {}) }, orderBy: { sequence: 'desc' }, take: 21, select: { id: true, sequence: true, senderId: true, senderRole: true, body: true, createdAt: true } });
      const page = rows.slice(0, 20);
      const ownRead = await tx.chatRead.findUnique({ where: { orderId_channel_actorId: { orderId, channel, actorId: actor.id } } });
      const unreadCount = await tx.chatMessage.count({ where: { orderId, channel, senderId: { not: actor.id }, sequence: { gt: ownRead?.lastSequence ?? 0 } } });
      // Reading history does not claim delivery/read until the client acknowledges it.
      return { ...state, items: page.reverse().map(row => ({ ...row, senderId: undefined, mine: row.senderId === actor.id, createdAtCairo: new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', dateStyle: 'short', timeStyle: 'short' }).format(row.createdAt) })), unreadCount, nextBefore: rows.length > 20 ? page[0].sequence : null, retentionHours: state.isSandbox ? 24 : null };
    }, { isolationLevel: 'Serializable' });
  }
  async send(actor: Principal, orderId: string, channel: string, key: unknown, body: unknown) {
    const input = object(body, ['text']);
    const message = text(input.text, 'text', 1000);
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(message)) throw new BadRequestException('Unsupported control characters');
    if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(key)) throw new BadRequestException('Invalid Idempotency-Key');
    return this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${actor.id}))`;
      // Serialize conversation writes and keep rate limits/idempotency in PostgreSQL.
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
      const state = await this.access(tx, actor, orderId, channel);
      const existing = await tx.chatMessage.findUnique({ where: { senderId_clientKey: { senderId: actor.id, clientKey: key } } });
      if (existing) {
        if (existing.orderId !== orderId || existing.channel !== channel || existing.body !== message) throw new ConflictException('Key reused');
        return { id: existing.id, sequence: existing.sequence, createdAt: existing.createdAt, isSandbox: state.isSandbox };
      }
      if (state.closed) throw new ConflictException('Conversation closed');
      const recent = await tx.chatMessage.count({ where: { senderId: actor.id, createdAt: { gt: new Date(Date.now() - 60000) } } });
      if (recent >= 20) throw new HttpException('Message rate exceeded', 429);
      const created = await tx.chatMessage.create({ data: { orderId, channel, senderId: actor.id, senderRole: actor.role, clientKey: key, body: message }, select: { id: true, sequence: true, createdAt: true } });
      const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, select: { customerId: true } });
      let recipients: string[] = [order.customerId];
      if (channel === 'rider') {
        const assignment = await tx.dispatchAssignment.findUniqueOrThrow({ where: { orderId }, include: { route: { include: { rider: true } } } });
        recipients.push(assignment.route.rider.userId);
      } else {
        const vendor = await tx.vendorOrder.findUniqueOrThrow({ where: { id: channel }, select: { branchId: true } });
        recipients.push(...(await tx.branchMembership.findMany({ where: { branchId: vendor.branchId, user: { isActive: true, role: 'MERCHANT' } }, select: { userId: true } })).map(member => member.userId));
      }
      recipients = [...new Set(recipients)].filter(id => id !== actor.id);
      if (recipients.length) await tx.chatNotice.createMany({ data: recipients.map(recipientId => ({ orderId, channel, messageId: created.id, recipientId })) });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: actor.id, action: state.isSandbox ? 'SANDBOX_CHAT_SENT' : 'CHAT_SENT', entityKind: 'Order', entityId: orderId } });
      return { ...created, isSandbox: state.isSandbox };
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
  private async moderator(tx: Prisma.TransactionClient, actor: Principal, orderId: string) {
    this.gate();
    if (!['SUPPORT', 'ADMIN', 'SUPER_ADMIN'].includes(actor.role) || !await tx.user.findFirst({ where: { id: actor.id, role: actor.role, isActive: true } })) throw new NotFoundException();
    const order = await tx.order.findFirst({ where: { id: orderId, ...(actor.role === 'SUPER_ADMIN' ? {} : { region: { members: { some: { userId: actor.id } } } }) }, select: { isSandbox: true, createdAt: true, updatedAt: true, status: true } });
    if (!order) throw new NotFoundException();
    try { this.orderGate(order.isSandbox); } catch { throw new NotFoundException(); }
    if (!this.open(order)) throw new NotFoundException();
  }
  async reports(actor: Principal, regionId: string, before?: string) {
    this.gate(); text(regionId, 'regionId', 64); if (before) text(before, 'before', 64);
    return this.db.$transaction(async tx => {
      if (!['SUPPORT', 'ADMIN', 'SUPER_ADMIN'].includes(actor.role) || !await tx.user.findFirst({ where: { id: actor.id, role: actor.role, isActive: true } })) throw new NotFoundException();
      if (actor.role !== 'SUPER_ADMIN' && !await tx.regionMembership.findUnique({ where: { userId_regionId: { userId: actor.id, regionId } } })) throw new NotFoundException();
      const day = new Date(Date.now() - 24 * 3600000);
      const kinds: Prisma.OrderWhereInput[] = [];
      if (sandboxMessagingEnabled()) kinds.push({ isSandbox: true, createdAt: { gt: day } });
      if (liveChatEnabled()) kinds.push({ isSandbox: false, OR: [{ status: { notIn: ['DELIVERED', 'CANCELLED', 'DISPUTED'] } }, { updatedAt: { gt: day } }] });
      const rows = await tx.chatReport.findMany({ where: { ...(before ? { id: { lt: before } } : {}), order: { regionId, OR: kinds } }, orderBy: { id: 'desc' }, take: 21, select: { id: true, status: true, version: true, createdAt: true } });
      return { items: rows.slice(0, 20), nextBefore: rows.length > 20 ? rows[19].id : null };
    });
  }
  async review(actor: Principal, id: string, body?: unknown) {
    return this.db.$transaction(async tx => {
      const report = await tx.chatReport.findUnique({ where: { id } }); if (!report) throw new NotFoundException();
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${report.orderId} FOR UPDATE`;
      await this.moderator(tx, actor, report.orderId);
      if (body !== undefined) {
        const input = object(body, ['status', 'expectedVersion', 'reason']); const status = text(input.status, 'status', 20), version = integer(input.expectedVersion, 'expectedVersion'); const reason = text(input.reason, 'reason', 500);
        if (!['PAUSED', 'DISMISSED'].includes(status)) throw new BadRequestException();
        const updated = await tx.chatReport.updateMany({ where: { id, version }, data: { status, version: { increment: 1 } } }); if (updated.count !== 1) throw new ConflictException('Report changed');
        await tx.auditLog.create({ data: { ...requestOrigin(), actorId: actor.id, action: `CHAT_REPORT_${status}`, entityKind: 'ChatReport', entityId: id, detailJson: { previousVersion: version, reason } } });
        return { id, status, version: version + 1 };
      }
      const message = await tx.chatMessage.findFirst({ where: { id: report.messageId, orderId: report.orderId, channel: report.channel }, select: { body: true, createdAt: true, senderRole: true } });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: actor.id, action: 'CHAT_REPORT_REVIEWED', entityKind: 'ChatReport', entityId: id } });
      return { id, status: report.status, version: report.version, reason: report.reason, message };
    });
  }
  /** Notices of real orders always; notices of sandbox orders only while the chat sandbox is on (test databases). */
  async notifications(actor: Principal, before?: string) {
    if (before !== undefined) text(before, 'before', 64);
    return this.db.$transaction(async tx => {
      const cursor = before ? await tx.chatNotice.findFirst({ where: { id: before, recipientId: actor.id } }) : null;
      if (before && !cursor) throw new NotFoundException();
      const rows = await tx.chatNotice.findMany({ where: { recipientId: actor.id, createdAt: { gt: new Date(Date.now() - 24 * 3600000) }, ...(cursor ? { OR: [{ createdAt: { lt: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { lt: cursor.id } }] } : {}) }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 21 });
      const items = [];
      for (const row of rows.slice(0, 20)) {
        let resource: { resourceType: string; regionId?: string; isSandbox: boolean };
        try { resource = await this.noticeAccess(tx, actor, row); } catch (e) { if (e instanceof NotFoundException) continue; throw e; }
        if (!row.deliveredAt) await tx.chatNotice.updateMany({ where: { id: row.id, recipientId: actor.id, deliveredAt: null }, data: { deliveredAt: new Date() } });
        const orderTitle = (resource.isSandbox ? undefined : liveOrderNoticeTitles[row.kind as OrderNoticeKind]) ?? orderNoticeTitles[row.kind as OrderNoticeKind];
        const dispatchTitle = (resource.isSandbox ? dispatchNoticeTitles : liveDispatchNoticeTitles)[row.kind as keyof typeof dispatchNoticeTitles];
        items.push({ id: row.id, kind: row.kind, ...resource, title: row.kind === 'CHAT_MESSAGE' ? 'عندك تحديث في محادثة طلب' : orderTitle ?? dispatchTitle, orderId: row.orderId, channel: row.channel, read: !!row.readAt, createdAt: row.createdAt });
      }
      return { items, nextBefore: rows.length > 20 ? rows[19].id : null, unreadOnPage: items.filter(item => !item.read).length };
    });
  }
  async readNotification(actor: Principal, id: string) {
    return this.db.$transaction(async tx => {
      const row = await tx.chatNotice.findFirst({ where: { id, recipientId: actor.id } }); if (!row) throw new NotFoundException();
      await this.noticeAccess(tx, actor, row);
      await tx.chatNotice.updateMany({ where: { id, recipientId: actor.id, readAt: null }, data: { readAt: new Date() } });
      return { read: true };
    });
  }
  private async noticeAccess(tx: Prisma.TransactionClient, actor: Principal, row: { orderId: string; channel: string; kind: string; createdAt: Date }) {
    if (row.createdAt.getTime() <= Date.now() - 24 * 3600000) throw new NotFoundException();
    const order = await tx.order.findFirst({ where: { id: row.orderId, ...(sandboxMessagingEnabled() ? {} : { isSandbox: false }) }, select: { customerId: true, isSandbox: true } });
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
    if (actor.role === 'RIDER' && row.channel === 'route' && await tx.dispatchAssignment.findFirst({ where: { orderId: row.orderId, active: true, route: { rider: { userId: actor.id } } } })) return { resourceType: 'RIDER_ROUTE', isSandbox };
    if (actor.role === 'RIDER' && row.kind === 'RETURN_UPDATED' && row.channel === 'return' && await tx.sandboxReturnCase.findFirst({ where: { orderId: row.orderId, riderUserId: actor.id } })) return { resourceType: 'RIDER_RETURN', isSandbox };
    throw new NotFoundException();
  }
}

@Controller('api/orders/:orderId/chat/:channel')
class ChatController {
  constructor(private readonly chat: ChatService) {}
  @Get() @Header('Cache-Control', 'no-store') history(@Req() r: AuthRequest, @Param('orderId') order: string, @Param('channel') channel: string, @Query('before') before?: string) { return this.chat.history(r.principal, order, channel, before); }
  @Post() @Header('Cache-Control', 'no-store') send(@Req() r: AuthRequest, @Param('orderId') order: string, @Param('channel') channel: string, @Body() body: unknown) { return this.chat.send(r.principal, order, channel, r.headers['idempotency-key'], body); }
  @Post('read') @Header('Cache-Control', 'no-store') read(@Req() r: AuthRequest, @Param('orderId') order: string, @Param('channel') channel: string, @Body() body: unknown) { return this.chat.read(r.principal, order, channel, body); }
  @Post('block') @Header('Cache-Control', 'no-store') block(@Req() r: AuthRequest, @Param('orderId') order: string, @Param('channel') channel: string, @Body() body: unknown) { return this.chat.block(r.principal, order, channel, body); }
  @Post('reports') @Header('Cache-Control', 'no-store') report(@Req() r: AuthRequest, @Param('orderId') order: string, @Param('channel') channel: string, @Body() body: unknown) { return this.chat.report(r.principal, order, channel, body); }
}

@Controller('api/vendor-orders/:id/chat')
class VendorChatController {
  constructor(private readonly chat: ChatService) {}
  @Get() @Header('Cache-Control', 'no-store') async history(@Req() r: AuthRequest, @Param('id') id: string, @Query('before') before?: string) { return this.chat.history(r.principal, await this.chat.vendorOrder(id), id, before); }
  @Post() @Header('Cache-Control', 'no-store') async send(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.chat.send(r.principal, await this.chat.vendorOrder(id), id, r.headers['idempotency-key'], body); }
  @Post('read') @Header('Cache-Control', 'no-store') async read(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.chat.read(r.principal, await this.chat.vendorOrder(id), id, body); }
  @Post('block') @Header('Cache-Control', 'no-store') async block(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.chat.block(r.principal, await this.chat.vendorOrder(id), id, body); }
  @Post('reports') @Header('Cache-Control', 'no-store') async report(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.chat.report(r.principal, await this.chat.vendorOrder(id), id, body); }
}
@Controller('api')
class ChatSafetyController {
  constructor(private readonly chat: ChatService) {}
  @Get('notifications') @Header('Cache-Control', 'no-store') notices(@Req() r: AuthRequest, @Query('before') before?: string) { return this.chat.notifications(r.principal, before); }
  @Post('notifications/:id/read') @Header('Cache-Control', 'no-store') read(@Req() r: AuthRequest, @Param('id') id: string) { return this.chat.readNotification(r.principal, id); }
  @Get('chat-reports/:id') @Header('Cache-Control', 'no-store') review(@Req() r: AuthRequest, @Param('id') id: string) { return this.chat.review(r.principal, id); }
  @Get('chat-reports') @Header('Cache-Control', 'no-store') reports(@Req() r: AuthRequest, @Query('regionId') region: string, @Query('before') before?: string) { return this.chat.reports(r.principal, region, before); }
  @Post('chat-reports/:id') @Header('Cache-Control', 'no-store') resolve(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.chat.review(r.principal, id, body); }
}
@Module({ controllers: [ChatController, VendorChatController, ChatSafetyController], providers: [ChatService] })
export class ChatModule {}
