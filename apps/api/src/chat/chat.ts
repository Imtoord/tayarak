import { BadRequestException, Body, ConflictException, Controller, Get, Header, HttpException, Injectable, Module, NotFoundException, Param, Post, Query, Req, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, Principal } from '../identity/identity';
import { integer, object, text } from '../validation';

// Sandbox-only pending an approved production messaging/retention policy.
@Injectable()
export class ChatService {
  constructor(private readonly db: PrismaService) {}
  async vendorOrder(id: string) {
    this.gate();
    const child = await this.db.vendorOrder.findUnique({ where: { id }, select: { orderId: true } });
    if (!child) throw new NotFoundException();
    return child.orderId;
  }
  private gate() {
    if (process.env.CHAT_SANDBOX_ENABLED !== 'true' || process.env.NODE_ENV !== 'test' || !new URL(process.env.DATABASE_URL ?? 'file:///').pathname.endsWith('_test')) throw new ServiceUnavailableException('Chat is not enabled');
  }
  private async access(tx: Prisma.TransactionClient, actor: Principal, orderId: string, channel: string) {
    this.gate(); text(orderId, 'orderId', 64); text(channel, 'channel', 64);
    const current = await tx.user.findFirst({ where: { id: actor.id, isActive: true, role: actor.role }, select: { id: true } });
    const order = await tx.order.findUnique({ where: { id: orderId }, select: { customerId: true, isSandbox: true, createdAt: true, status: true } });
    if (!current || !order?.isSandbox || order.createdAt.getTime() < Date.now() - 24 * 3600000) throw new NotFoundException();
    if (channel === 'rider') {
      const assignment = await tx.dispatchAssignment.findFirst({ where: { orderId, active: true }, include: { route: { include: { rider: { select: { userId: true, status: true } } } } } });
      if (!assignment || assignment.route.rider.status !== 'ACTIVE' || !(actor.role === 'CUSTOMER' && order.customerId === actor.id || actor.role === 'RIDER' && assignment.route.rider.userId === actor.id)) throw new NotFoundException();
    } else {
      const vendor = await tx.vendorOrder.findFirst({ where: { id: channel, orderId }, select: { branchId: true, branch: { select: { vendor: { select: { category: true } } } } } });
      if (!vendor || vendor.branch.vendor.category === 'PHARMACY') throw new NotFoundException();
      if (!(actor.role === 'CUSTOMER' && order.customerId === actor.id) && !(actor.role === 'MERCHANT' && await tx.branchMembership.findUnique({ where: { userId_branchId: { userId: actor.id, branchId: vendor.branchId } } }))) throw new NotFoundException();
    }
    return { closed: ['DELIVERED', 'CANCELLED', 'DISPUTED'].includes(order.status) };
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
      return { ...state, items: page.reverse().map(row => ({ ...row, senderId: undefined, mine: row.senderId === actor.id, createdAtCairo: new Intl.DateTimeFormat('ar-EG', { timeZone: 'Africa/Cairo', dateStyle: 'short', timeStyle: 'short' }).format(row.createdAt) })), unreadCount, nextBefore: rows.length > 20 ? page[0].sequence : null, retentionHours: 24, isSandbox: true };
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
        return { id: existing.id, sequence: existing.sequence, createdAt: existing.createdAt, isSandbox: true };
      }
      if (state.closed) throw new ConflictException('Conversation closed');
      const recent = await tx.chatMessage.count({ where: { senderId: actor.id, createdAt: { gt: new Date(Date.now() - 60000) } } });
      if (recent >= 20) throw new HttpException('Message rate exceeded', 429);
      const created = await tx.chatMessage.create({ data: { orderId, channel, senderId: actor.id, senderRole: actor.role, clientKey: key, body: message }, select: { id: true, sequence: true, createdAt: true } });
      await tx.auditLog.create({ data: { actorId: actor.id, action: 'SANDBOX_CHAT_SENT', entityKind: 'Order', entityId: orderId } });
      return { ...created, isSandbox: true };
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
}

@Controller('api/orders/:orderId/chat/:channel')
class ChatController {
  constructor(private readonly chat: ChatService) {}
  @Get() @Header('Cache-Control', 'no-store') history(@Req() r: AuthRequest, @Param('orderId') order: string, @Param('channel') channel: string, @Query('before') before?: string) { return this.chat.history(r.principal, order, channel, before); }
  @Post() @Header('Cache-Control', 'no-store') send(@Req() r: AuthRequest, @Param('orderId') order: string, @Param('channel') channel: string, @Body() body: unknown) { return this.chat.send(r.principal, order, channel, r.headers['idempotency-key'], body); }
  @Post('read') @Header('Cache-Control', 'no-store') read(@Req() r: AuthRequest, @Param('orderId') order: string, @Param('channel') channel: string, @Body() body: unknown) { return this.chat.read(r.principal, order, channel, body); }
}

@Controller('api/vendor-orders/:id/chat')
class VendorChatController {
  constructor(private readonly chat: ChatService) {}
  @Get() @Header('Cache-Control', 'no-store') async history(@Req() r: AuthRequest, @Param('id') id: string, @Query('before') before?: string) { return this.chat.history(r.principal, await this.chat.vendorOrder(id), id, before); }
  @Post() @Header('Cache-Control', 'no-store') async send(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.chat.send(r.principal, await this.chat.vendorOrder(id), id, r.headers['idempotency-key'], body); }
  @Post('read') @Header('Cache-Control', 'no-store') async read(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.chat.read(r.principal, await this.chat.vendorOrder(id), id, body); }
}
@Module({ controllers: [ChatController, VendorChatController], providers: [ChatService] })
export class ChatModule {}
