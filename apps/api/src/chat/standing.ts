import { BadRequestException, Body, Controller, ForbiddenException, Get, Header, Injectable, Module, NotFoundException, Param, Post, Query, Req } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AttemptLimit, Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { object, text } from '../validation';
import { maskContacts, maskNotice } from './contact-mask';

/**
 * The standing conversation between a customer and a shop: one thread per pair, on by default, kept across orders.
 * It is how a pharmacy writes an invoice and how the customer hears about it. No contact details travel through it.
 */
const vendorFor = { select: { id: true, name: true, category: true } } as const;
const view = {
  id: true,
  customerId: true,
  vendorId: true,
  regionId: true,
  kind: true,
  status: true,
  version: true,
  updatedAt: true,
  vendor: vendorFor,
  messages: { orderBy: { sequence: 'desc' as const }, take: 1, select: { body: true, createdAt: true, senderRole: true, sequence: true } },
} satisfies Prisma.ConversationSelect;

@Injectable()
export class StandingConversationService {
  private readonly sending = new AttemptLimit('conversation:send', 20, 'Too many messages; wait a moment', 429);
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations) {}

  private async participant(id: string, user: Principal) {
    const conversation = await this.db.conversation.findUnique({ where: { id }, select: view });
    if (!conversation) throw new NotFoundException();
    if (conversation.customerId === user.id) return conversation;
    const staff = user.role === 'MERCHANT' && await this.db.branchMembership.count({ where: { userId: user.id, branch: { vendorId: conversation.vendorId } } });
    if (!staff) throw new NotFoundException();
    return conversation;
  }

  /** The customer's own threads, newest first. */
  async mine(user: Principal) {
    return { conversations: await this.db.conversation.findMany({ where: { customerId: user.id }, orderBy: { updatedAt: 'desc' }, take: 50, select: view }) };
  }

  /** The shop's threads, newest first, for the branch the merchant works at. */
  async shop(user: Principal) {
    if (user.role !== 'MERCHANT') throw new ForbiddenException();
    const branches = await this.db.branchMembership.findMany({ where: { userId: user.id }, select: { branch: { select: { vendorId: true, regionId: true } } } });
    const vendors = [...new Set(branches.map(b => b.branch.vendorId))];
    return { conversations: await this.db.conversation.findMany({ where: { vendorId: { in: vendors }, regionId: { in: [...new Set(branches.map(b => b.branch.regionId))] } }, orderBy: { updatedAt: 'desc' }, take: 50, select: { id: true, vendorId: true, regionId: true, kind: true, status: true, version: true, updatedAt: true, vendor: vendorFor, customer: { select: { displayName: true } }, messages: { orderBy: { sequence: 'desc' }, take: 1, select: { body: true, createdAt: true, senderRole: true, sequence: true } } } }) };
  }

  /** Opening a thread is idempotent: one thread per customer and shop. */
  async open(user: Principal, body: unknown) {
    const input = object(body, ['vendorId']), vendorId = text(input.vendorId, 'vendorId', 40);
    const vendor = await this.db.vendor.findUnique({ where: { id: vendorId }, select: { id: true, isActive: true, category: true, branches: { select: { regionId: true, isActive: true } } } });
    if (!vendor || !vendor.isActive) throw new NotFoundException();
    // The thread lives where the customer actually is: their basket's region, else their last order's.
    const cart = await this.db.cart.findUnique({ where: { customerId: user.id }, select: { regionId: true } });
    const order = cart ? null : await this.db.order.findFirst({ where: { customerId: user.id }, orderBy: { createdAt: 'desc' }, select: { regionId: true } });
    const regionId = cart?.regionId ?? order?.regionId ?? null;
    if (!regionId) throw new BadRequestException('Set your area first');
    if (!vendor.branches.some(b => b.isActive && b.regionId === regionId)) throw new BadRequestException('This shop does not serve your area');
    const conversation = await this.db.conversation.upsert({ where: { customerId_vendorId_kind: { customerId: user.id, vendorId, kind: 'SHOP' } }, create: { customerId: user.id, vendorId, regionId, kind: 'SHOP' }, update: {}, select: view });
    return conversation;
  }

  async messages(user: Principal, id: string, before?: string) {
    await this.participant(id, user);
    const rows = await this.db.conversationMessage.findMany({ where: { conversationId: id, ...(before ? { sequence: { lt: Number(before) } } : {}) }, orderBy: { sequence: 'desc' }, take: 30, select: { id: true, sequence: true, body: true, kind: true, payload: true, senderId: true, senderRole: true, createdAt: true } });
    return { items: rows.reverse().map(row => ({ ...row, mine: row.senderId === user.id })) };
  }

  /** A message from either side. Contact details are hidden, and the sender is told. */
  async send(user: Principal, id: string, key: unknown, body: unknown) {
    const input = object(body, ['text']), raw = text(input.text, 'text', 1000);
    await this.participant(id, user);
    await this.sending.hit(this.db, user.id);
    const masked = maskContacts(raw);
    if (!masked.text.trim()) throw new BadRequestException('Message is empty');
    const clientKey = typeof key === 'string' && key ? key : `manual:${Date.now()}`;
    const message = await this.mutations.run(user, clientKey, 'CONVERSATION_MESSAGE', { id, text: raw }, async tx => {
      const existing = await tx.conversationMessage.findUnique({ where: { senderId_clientKey: { senderId: user.id, clientKey } }, select: { id: true, sequence: true, body: true, createdAt: true } });
      if (existing) return existing;
      const created = await tx.conversationMessage.create({ data: { conversationId: id, senderId: user.id, senderRole: user.role, clientKey, kind: 'TEXT', body: masked.text }, select: { id: true, sequence: true, body: true, createdAt: true } });
      await tx.conversation.update({ where: { id }, data: { updatedAt: new Date(), version: { increment: 1 } } });
      return created;
    });
    const notice = maskNotice(masked.hidden);
    const sent = message as { id: string; sequence: number; body: string; createdAt: Date };
    return notice ? { id: sent.id, sequence: sent.sequence, body: sent.body, createdAt: sent.createdAt, hidden: masked.hidden, notice } : { id: sent.id, sequence: sent.sequence, body: sent.body, createdAt: sent.createdAt };
  }
}

@Controller('api/conversations')
export class StandingConversationController {
  constructor(private readonly conversations: StandingConversationService) {}
  @Get() @Header('Cache-Control', 'no-store') mine(@Req() r: { principal: Principal }) { return this.conversations.mine(r.principal); }
  @Post() @Header('Cache-Control', 'no-store') open(@Req() r: { principal: Principal }, @Body() body: unknown) { return this.conversations.open(r.principal, body); }
  @Get(':id/messages') @Header('Cache-Control', 'no-store') messages(@Req() r: { principal: Principal }, @Param('id') id: string, @Query('before') before?: string) { return this.conversations.messages(r.principal, id, before); }
  @Post(':id/messages') @Header('Cache-Control', 'no-store') send(@Req() r: { principal: Principal; headers: Record<string, string | undefined> }, @Param('id') id: string, @Body() body: unknown) { return this.conversations.send(r.principal, id, r.headers['idempotency-key'], body); }
}

@Controller('api/merchant/conversations')
export class ShopConversationController {
  constructor(private readonly conversations: StandingConversationService) {}
  @Get() @Header('Cache-Control', 'no-store') shop(@Req() r: { principal: Principal }) { return this.conversations.shop(r.principal); }
}

@Module({ providers: [StandingConversationService, Mutations], controllers: [StandingConversationController, ShopConversationController] })
export class StandingConversationModule {}
