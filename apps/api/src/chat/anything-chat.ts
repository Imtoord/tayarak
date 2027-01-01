import { BadRequestException, Body, ConflictException, Controller, Get, Header, HttpException, Injectable, NotFoundException, Param, Post, Query, Req, ServiceUnavailableException } from '@nestjs/common';
import { AnythingOrderStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, Principal } from '../identity/identity';
import { boolean, integer, object, text } from '../validation';
import { requestOrigin } from '../request-context';
import { assertAnythingRegion } from '../anything/anything-config';
import { anythingNoticeTitles } from '../anything/anything-notices';
import { switchedOff } from '../management/region-services';
import { blockState, cairo, chatPicture, ChatPicture, liveChatEnabled, NoticeCursor, noticePage, NoticeRow, photoBody, photoData, photoFile, photoUploads, noSuchMessage, preview, reactionInput, reactionLimit, reactionsOf, replyId, rowSelect, shown, staffChatEnabled, staffRoles } from './chat-common';
import { reportDecision } from './chat-reports';

/**
 * Customer ↔ Rider conversation on an order-anything request (docs/production/CHAT.md). A request is an AnythingOrder,
 * not an Order, so it has its own tables, with the order chat's rules for its customer ↔ Rider channel:
 *
 * - Only real requests exist, so it is on only with LIVE_CHAT_ENABLED=true and while the request's region is open for
 *   order anything (ANYTHING_ORDERS_REGIONS). Otherwise every call answers 503.
 * - The customer and the Rider holding the request now. It opens when a Rider accepts (or staff assign one) and closes
 *   for writing when the request is delivered, cancelled or disputed, or on a block, a paused report or a staff hold.
 *   It stays readable for 24 hours after the request's last change, then it is gone for the parties.
 * - The same text limits, rate limits, idempotency, read markers, reports and audit as order chat. A new message is
 *   a notice (AnythingOrderNotice ANYTHING_CHAT_MESSAGE) that the push worker sends without the text.
 */
export const anythingChannel = 'anything';
const chatNotice = 'ANYTHING_CHAT_MESSAGE';
const finished: AnythingOrderStatus[] = ['DELIVERED', 'CANCELLED', 'DISPUTED'];
const day = () => new Date(Date.now() - 24 * 3600000);
type Tx = Prisma.TransactionClient;
type Upload = AuthRequest & AsyncIterable<Buffer>;
type Request = { id: string; customerId: string; riderId: string | null; status: AnythingOrderStatus; regionId: string; updatedAt: Date };
const requestSelect = { id: true, customerId: true, riderId: true, status: true, regionId: true, updatedAt: true, rider: { select: { userId: true, status: true } } } as const;
const within = (o: { status: AnythingOrderStatus; updatedAt: Date }) => !finished.includes(o.status) || o.updatedAt.getTime() >= day().getTime();
const regionOpen = (regionId: string) => { try { assertAnythingRegion(regionId); return true; } catch { return false; } };
const recentRequests = (): Prisma.AnythingOrderWhereInput => ({ riderId: { not: null }, OR: [{ status: { notIn: finished } }, { updatedAt: { gt: day() } }] });

/** Whether the parties may open the conversation now (for the request views, which also look at the region's chat switch; the chat calls check again). */
export function anythingChatOpen(o: Request) {
  return liveChatEnabled() && !!o.riderId && within(o) && regionOpen(o.regionId);
}

@Injectable()
export class AnythingChatService {
  constructor(private readonly db: PrismaService) {}
  private gate() {
    if (!liveChatEnabled()) throw new ServiceUnavailableException('Chat is not enabled');
  }
  /** The customer or the Rider holding the request now, checked on every call. NotFound for anybody else. */
  private async access(tx: Tx, actor: Principal, id: string) {
    this.gate(); text(id, 'id', 64);
    const current = await tx.user.findFirst({ where: { id: actor.id, isActive: true, role: actor.role }, select: { id: true } });
    const o = await tx.anythingOrder.findUnique({ where: { id }, select: requestSelect });
    if (!current || !o) throw new NotFoundException();
    assertAnythingRegion(o.regionId);
    // Staff may switch chat off for the region from the portal (REGION_ROLLOUT.md).
    if (await switchedOff(tx, o.regionId, 'CHAT')) throw new ServiceUnavailableException('Chat is not enabled');
    if (!o.riderId || !within(o)) throw new NotFoundException();
    const customer = actor.role === 'CUSTOMER' && o.customerId === actor.id;
    const rider = actor.role === 'RIDER' && o.rider?.userId === actor.id && o.rider.status === 'ACTIVE';
    if (!customer && !rider) throw new NotFoundException();
    return { o, state: await this.state(tx, o, actor.id) };
  }
  private async state(tx: Tx, o: { id: string; status: AnythingOrderStatus; customerId: string; rider: { userId: string } | null }, actorId?: string) {
    const blocks = await tx.anythingChatBlock.findMany({ where: { anythingOrderId: o.id, blocked: true }, select: { actorId: true } });
    const { blocked, blockedByMe } = blockState(blocks, o.rider && [o.customerId, o.rider.userId], actorId);
    const moderated = !!await tx.anythingChatReport.findFirst({ where: { anythingOrderId: o.id, status: 'PAUSED' } });
    const held = !!await tx.anythingChatHold.findUnique({ where: { anythingOrderId: o.id } });
    return { closed: blocked || moderated || held || finished.includes(o.status), blocked, blockedByMe, moderated, held, isSandbox: false, kind: 'ANYTHING' as const };
  }
  /** The customer and the Rider holding it (if still active): who receives a notice of a new message. */
  private async recipients(tx: Tx, id: string) {
    const o = await tx.anythingOrder.findUniqueOrThrow({ where: { id }, select: requestSelect });
    return [o.customerId, ...(o.rider?.status === 'ACTIVE' ? [o.rider.userId] : [])];
  }
  private lock(tx: Tx, id: string) {
    return tx.$queryRaw`SELECT id FROM "AnythingOrder" WHERE id = ${id} FOR UPDATE`;
  }
  private async notify(tx: Tx, id: string, messageId: string, recipients: string[]) {
    if (recipients.length) await tx.anythingOrderNotice.createMany({ data: recipients.map(recipientId => ({ anythingOrderId: id, recipientId, kind: chatNotice, messageId: `chat:${messageId}` })), skipDuplicates: true });
  }
  private async unread(tx: Tx, actorId: string, id: string) {
    const own = await tx.anythingChatRead.findUnique({ where: { anythingOrderId_actorId: { anythingOrderId: id, actorId } } });
    return tx.anythingChatMessage.count({ where: { anythingOrderId: id, senderId: { not: actorId }, sequence: { gt: own?.lastSequence ?? 0 } } });
  }
  /** One rate limit across order chat and request chat: 20 messages a minute per person. */
  private async rate(tx: Tx, actorId: string) {
    const since = new Date(Date.now() - 60000);
    const recent = await tx.chatMessage.count({ where: { senderId: actorId, createdAt: { gt: since } } }) + await tx.anythingChatMessage.count({ where: { senderId: actorId, createdAt: { gt: since } } });
    if (recent >= 20) throw new HttpException('Message rate exceeded', 429);
  }
  private message(body: unknown, key: unknown) {
    const input = object(body, ['text', 'replyTo']);
    const message = text(input.text, 'text', 1000);
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f‪-‮⁦-⁩]/u.test(message)) throw new BadRequestException('Unsupported control characters');
    if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(key)) throw new BadRequestException('Invalid Idempotency-Key');
    return { message, key, replyToId: replyId(input.replyTo) };
  }

  async history(actor: Principal, id: string, before?: string) {
    const cursor = before === undefined ? undefined : integer(Number(before), 'before', 1);
    return this.db.$transaction(async tx => {
      const { state } = await this.access(tx, actor, id);
      const rows = await tx.anythingChatMessage.findMany({ where: { anythingOrderId: id, ...(cursor ? { sequence: { lt: cursor } } : {}) }, orderBy: { sequence: 'desc' }, take: 21, select: rowSelect });
      const page = rows.slice(0, 20);
      const peer = await tx.anythingChatRead.aggregate({ where: { anythingOrderId: id, actorId: { not: actor.id } }, _max: { lastSequence: true } });
      // Reading history does not claim delivery/read until the client acknowledges it.
      return { ...state, items: page.reverse().map(row => shown(row, actor.id)), unreadCount: await this.unread(tx, actor.id, id), peerReadSequence: peer._max.lastSequence ?? 0, nextBefore: rows.length > 20 ? page[0].sequence : null, retentionHours: null, staffCanRead: staffChatEnabled() };
    }, { isolationLevel: 'Serializable' });
  }
  async sendPhoto(actor: Principal, id: string, key: unknown, request: Upload, replyTo?: string) {
    await this.db.$transaction(tx => this.access(tx, actor, id));
    await photoUploads.hit(this.db, actor.id);
    return this.send(actor, id, key, { text: photoBody, replyTo }, await chatPicture(request));
  }
  async photo(actor: Principal, id: string, messageId: string) {
    text(messageId, 'messageId', 64);
    return photoFile(await this.db.$transaction(async tx => { await this.access(tx, actor, id); return this.picture(tx, id, messageId); }));
  }
  private picture(tx: Tx, id: string, messageId: string) {
    return tx.anythingChatPhoto.findFirst({ where: { messageId, message: { anythingOrderId: id } }, select: { bytes: true } });
  }
  /** For the staff inbox (chat.ts), which has checked that the inbox is on and who asks. */
  async staffPhoto(tx: Tx, actor: Principal, id: string, messageId: string) {
    await this.staffConversation(tx, actor, id);
    return this.picture(tx, id, messageId);
  }
  async send(actor: Principal, id: string, rawKey: unknown, body: unknown, picture?: ChatPicture) {
    const { message, key, replyToId } = this.message(body, rawKey);
    return this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${actor.id}))`;
      await this.lock(tx, id);
      const { state } = await this.access(tx, actor, id);
      const existing = await tx.anythingChatMessage.findUnique({ where: { senderId_clientKey: { senderId: actor.id, clientKey: key } }, include: { photo: { select: { sha256: true } } } });
      if (existing) {
        if (existing.anythingOrderId !== id || existing.body !== message || existing.replyToId !== replyToId || existing.photo?.sha256 !== picture?.sha256) throw new ConflictException('Key reused');
        return { id: existing.id, sequence: existing.sequence, createdAt: existing.createdAt, isSandbox: false };
      }
      if (state.closed) throw new ConflictException('Conversation closed');
      if (replyToId && !await tx.anythingChatMessage.findFirst({ where: { id: replyToId, anythingOrderId: id }, select: { id: true } })) throw noSuchMessage();
      await this.rate(tx, actor.id);
      const created = await tx.anythingChatMessage.create({ data: { anythingOrderId: id, senderId: actor.id, senderRole: actor.role, clientKey: key, body: message, replyToId, ...(picture ? { kind: 'PHOTO', photo: { create: photoData(picture) } } : {}) }, select: { id: true, sequence: true, createdAt: true } });
      await this.notify(tx, id, created.id, (await this.recipients(tx, id)).filter(r => r !== actor.id));
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: actor.id, action: 'CHAT_SENT', entityKind: 'AnythingOrder', entityId: id } });
      return { ...created, isSandbox: false };
    });
  }
  /** This person's reaction to one message, as in order chat. */
  async react(actor: Principal, id: string, body: unknown) {
    const { messageId, emoji } = reactionInput(body);
    await this.db.$transaction(tx => this.access(tx, actor, id));
    await reactionLimit.hit(this.db, actor.id);
    return this.db.$transaction(async tx => {
      if ((await this.access(tx, actor, id)).state.closed) throw new ConflictException('Conversation closed');
      if (!await tx.anythingChatMessage.findFirst({ where: { id: messageId, anythingOrderId: id }, select: { id: true } })) throw noSuchMessage();
      await tx.anythingChatReaction.upsert({ where: { messageId_actorId: { messageId, actorId: actor.id } }, create: { messageId, actorId: actor.id, emoji }, update: { emoji } });
      return { messageId, reactions: reactionsOf(await tx.anythingChatReaction.findMany({ where: { messageId } }), actor.id) };
    });
  }
  async read(actor: Principal, id: string, body: unknown) {
    const input = object(body, ['sequence']); const sequence = integer(input.sequence, 'sequence', 1);
    return this.db.$transaction(async tx => {
      await this.lock(tx, id);
      await this.access(tx, actor, id);
      if (!await tx.anythingChatMessage.findFirst({ where: { anythingOrderId: id, sequence } })) throw new NotFoundException();
      const where = { anythingOrderId_actorId: { anythingOrderId: id, actorId: actor.id } };
      const current = await tx.anythingChatRead.findUnique({ where });
      await tx.anythingChatRead.upsert({ where, create: { anythingOrderId: id, actorId: actor.id, lastSequence: sequence }, update: { lastSequence: Math.max(sequence, current?.lastSequence ?? 0) } });
      // What was read on the screen is no longer a new notice.
      const seen = await tx.anythingChatMessage.findMany({ where: { anythingOrderId: id, sequence: { lte: sequence } }, select: { id: true } });
      await tx.anythingOrderNotice.updateMany({ where: { anythingOrderId: id, recipientId: actor.id, kind: chatNotice, readAt: null, messageId: { in: seen.map(m => `chat:${m.id}`) } }, data: { readAt: new Date() } });
      return { acknowledged: true };
    });
  }
  async block(actor: Principal, id: string, body: unknown) {
    const input = object(body, ['blocked']); const blocked = boolean(input.blocked, 'blocked');
    return this.db.$transaction(async tx => {
      await this.lock(tx, id);
      await this.access(tx, actor, id);
      await tx.anythingChatBlock.upsert({ where: { anythingOrderId_actorId: { anythingOrderId: id, actorId: actor.id } }, create: { anythingOrderId: id, actorId: actor.id, blocked }, update: { blocked } });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: actor.id, action: blocked ? 'CHAT_BLOCKED' : 'CHAT_UNBLOCKED', entityKind: 'AnythingOrder', entityId: id } });
      return { blocked };
    });
  }
  async report(actor: Principal, id: string, body: unknown) {
    const input = object(body, ['messageId', 'reason']); const messageId = text(input.messageId, 'messageId', 64), reason = text(input.reason, 'reason', 500);
    return this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${actor.id}))`;
      await this.lock(tx, id);
      await this.access(tx, actor, id);
      if (!await tx.anythingChatMessage.findFirst({ where: { id: messageId, anythingOrderId: id, senderId: { not: actor.id } } })) throw new NotFoundException();
      const prior = await tx.anythingChatReport.findUnique({ where: { reporterId_messageId: { reporterId: actor.id, messageId } } });
      if (prior) return { id: prior.id, status: prior.status, version: prior.version };
      const hour = new Date(Date.now() - 3600000);
      // One limit across order chat and request chat: 10 reports an hour per person.
      if (await tx.chatReport.count({ where: { reporterId: actor.id, createdAt: { gt: hour } } }) + await tx.anythingChatReport.count({ where: { reporterId: actor.id, createdAt: { gt: hour } } }) >= 10) throw new HttpException('Report rate exceeded', 429);
      const report = await tx.anythingChatReport.create({ data: { anythingOrderId: id, messageId, reporterId: actor.id, reason }, select: { id: true, status: true, version: true } });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: actor.id, action: 'CHAT_REPORTED', entityKind: 'AnythingChatReport', entityId: report.id } });
      return report;
    });
  }
  /** Staff of the request's region: reads the reported message (audited each time), or decides the report (chat-reports.ts). */
  async review(actor: Principal, id: string, body?: unknown) {
    return this.db.$transaction(async tx => {
      const report = await this.reported(tx, actor, id);
      await this.lock(tx, report.anythingOrderId);
      if (body !== undefined) {
        const { status, version, reason } = reportDecision(body);
        const updated = await tx.anythingChatReport.updateMany({ where: { id, version }, data: { status, version: { increment: 1 } } });
        if (updated.count !== 1) throw new ConflictException('Report changed');
        await tx.auditLog.create({ data: { ...requestOrigin(), actorId: actor.id, action: `CHAT_REPORT_${status}`, entityKind: 'AnythingChatReport', entityId: id, detailJson: { previousVersion: version, reason } } });
        return { id, status, version: version + 1 };
      }
      const message = await tx.anythingChatMessage.findFirst({ where: { id: report.messageId, anythingOrderId: report.anythingOrderId }, select: { body: true, kind: true, createdAt: true, senderRole: true } });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: actor.id, action: 'CHAT_REPORT_REVIEWED', entityKind: 'AnythingChatReport', entityId: id } });
      return { id, status: report.status, version: report.version, reason: report.reason, message };
    });
  }
  /** The picture of a reported message, for the staff member reviewing it. */
  async reportPhoto(actor: Principal, id: string) {
    return photoFile(await this.db.$transaction(async tx => { const report = await this.reported(tx, actor, id); return this.picture(tx, report.anythingOrderId, report.messageId); }));
  }
  private async reported(tx: Tx, actor: Principal, id: string) {
    text(id, 'id', 64);
    if (!staffRoles.includes(actor.role) || !await tx.user.findFirst({ where: { id: actor.id, role: actor.role, isActive: true }, select: { id: true } })) throw new NotFoundException();
    const report = await tx.anythingChatReport.findFirst({ where: { id, ...(actor.role === 'SUPER_ADMIN' ? {} : { anythingOrder: { region: { members: { some: { userId: actor.id } } } } }) }, include: { anythingOrder: { select: { status: true, updatedAt: true } } } });
    if (!report || !within(report.anythingOrder)) throw new NotFoundException();
    return report;
  }

  /** This person's request conversations for "My chats" (ChatService.mine merges them with order conversations). */
  async mine(tx: Tx, actor: Principal, orderId?: string) {
    if (!liveChatEnabled() || !['CUSTOMER', 'RIDER'].includes(actor.role)) return [];
    let where: Prisma.AnythingOrderWhereInput;
    if (actor.role === 'CUSTOMER') where = { customerId: actor.id };
    else {
      const rider = await tx.rider.findUnique({ where: { userId: actor.id }, select: { id: true } });
      if (!rider) return [];
      where = { riderId: rider.id };
    }
    const rows = await tx.anythingOrder.findMany({ where: { ...where, ...(orderId ? { id: orderId } : {}), ...recentRequests() }, orderBy: { createdAt: 'desc' }, take: 20, select: { id: true } });
    const items = [];
    for (const row of rows) {
      let state;
      try { ({ state } = await this.access(tx, actor, row.id)); } catch (e) { if (e instanceof NotFoundException || e instanceof ServiceUnavailableException) continue; throw e; }
      const last = await tx.anythingChatMessage.findFirst({ where: { anythingOrderId: row.id }, orderBy: { sequence: 'desc' }, select: rowSelect });
      items.push({ orderId: row.id, channel: anythingChannel, kind: state.kind, shopName: null, closed: state.closed, isSandbox: false, unread: await this.unread(tx, actor.id, row.id), last: last ? { ...shown(last, actor.id), body: preview(last.body) } : null });
    }
    return items;
  }

  // ---- Notices (ChatService.notifications lists them with the order notices when the app asks for them) -------------

  /** What happened on this person's requests in the last 24 hours, chat messages included, newest first, after the cursor. */
  async notices(tx: Tx, actor: Principal, cursor: NoticeCursor | null): Promise<NoticeRow[]> {
    const rows = await tx.anythingOrderNotice.findMany(noticePage(actor.id, cursor));
    return rows.map(row => ({ id: row.id, createdAt: row.createdAt, show: async () => {
      try { await this.noticeAccess(tx, actor, row); } catch (e) { if (e instanceof NotFoundException || e instanceof ServiceUnavailableException) return null; throw e; }
      return { id: row.id, kind: row.kind, resourceType: 'ANYTHING', isSandbox: false, title: anythingNoticeTitles[row.kind] ?? 'في تحديث على طلبك', anythingOrderId: row.anythingOrderId, read: !!row.readAt, createdAt: row.createdAt };
    } }));
  }
  async noticeCursor(tx: Tx, actor: Principal, id: string) {
    return tx.anythingOrderNotice.findFirst({ where: { id, recipientId: actor.id }, select: { id: true, createdAt: true } });
  }
  /** Marks one request notice read; false when it is not this person's request notice. */
  async readNotice(tx: Tx, actor: Principal, id: string) {
    const row = await tx.anythingOrderNotice.findFirst({ where: { id, recipientId: actor.id } });
    if (!row) return false;
    await this.noticeAccess(tx, actor, row);
    await tx.anythingOrderNotice.updateMany({ where: { id, recipientId: actor.id, readAt: null }, data: { readAt: new Date() } });
    return true;
  }
  /** The request's customer or the Rider holding it now; a message notice also needs the conversation to be open to them. */
  private async noticeAccess(tx: Tx, actor: Principal, row: { anythingOrderId: string; kind: string; createdAt: Date }) {
    if (row.createdAt <= day()) throw new NotFoundException();
    if (row.kind === chatNotice) { await this.access(tx, actor, row.anythingOrderId); return; }
    // An offer is for a Rider who holds nothing of it yet; it is gone once the request is no longer open.
    if (row.kind === 'ANYTHING_OFFER' && await tx.anythingOrder.count({ where: { id: row.anythingOrderId, status: 'OPEN' } })) return;
    const o = await tx.anythingOrder.findUnique({ where: { id: row.anythingOrderId }, select: { customerId: true, rider: { select: { userId: true } } } });
    const mine = actor.role === 'CUSTOMER' ? o?.customerId : actor.role === 'RIDER' ? o?.rider?.userId : undefined;
    if (mine !== actor.id || !await tx.user.findFirst({ where: { id: actor.id, isActive: true, role: actor.role }, select: { id: true } })) throw new NotFoundException();
  }

  // ---- Staff inbox (ChatService checks the inbox flag and the staff member first) -----------------------------------

  /** The request exists, this staff member may see it (region, window, gates), and it has a conversation. */
  async staffConversation(tx: Tx, actor: Principal, id: string) {
    text(id, 'orderId', 64);
    const o = await tx.anythingOrder.findFirst({ where: { id, ...(actor.role === 'SUPER_ADMIN' ? {} : { region: { members: { some: { userId: actor.id } } } }) }, select: requestSelect });
    if (!o || !liveChatEnabled() || !regionOpen(o.regionId) || !within(o)) throw new NotFoundException();
    // A conversation without messages yet is still valid while a Rider holds the request.
    if (!o.riderId && !await tx.anythingChatMessage.findFirst({ where: { anythingOrderId: id }, select: { id: true } })) throw new NotFoundException();
    return { o, state: await this.state(tx, o) };
  }
  async staffList(tx: Tx, query: { regionId?: string; state?: string; q?: string; before?: number }) {
    const { regionId, state, q, before } = query;
    const where: Prisma.AnythingChatMessageWhereInput = { anythingOrder: { ...(regionId ? { regionId } : {}), ...(q ? { id: { endsWith: q.toLowerCase() } } : {}), ...(liveChatEnabled() ? { OR: [{ status: { notIn: finished } }, { updatedAt: { gt: day() } }] } : { id: '' }) } };
    const groups = await tx.anythingChatMessage.groupBy({ by: ['anythingOrderId'], where, _max: { sequence: true }, _count: { _all: true }, ...(before ? { having: { sequence: { _max: { lt: before } } } } : {}), orderBy: { _max: { sequence: 'desc' } }, take: 21 });
    const items = [];
    for (const group of groups.slice(0, 20)) {
      const o = await tx.anythingOrder.findUniqueOrThrow({ where: { id: group.anythingOrderId }, select: { id: true, status: true, regionId: true, customerId: true, rider: { select: { userId: true } }, region: { select: { name: true } } } });
      if (!regionOpen(o.regionId)) continue;
      const st = await this.state(tx, o);
      const last = await tx.anythingChatMessage.findFirstOrThrow({ where: { anythingOrderId: o.id }, orderBy: { sequence: 'desc' }, select: rowSelect });
      const reports = await tx.anythingChatReport.count({ where: { anythingOrderId: o.id, status: 'OPEN' } });
      const item = { orderId: o.id, channel: anythingChannel, kind: st.kind, orderStatus: o.status, regionName: o.region.name, isSandbox: false, closed: st.closed, held: st.held, blocked: st.blocked, openReports: reports, messages: group._count._all, last: { senderRole: last.senderRole, fromStaff: staffRoles.includes(last.senderRole), body: preview(last.body), sequence: last.sequence, createdAt: last.createdAt, createdAtCairo: cairo.format(last.createdAt) } };
      if (state === 'open' && item.closed || state === 'closed' && !item.closed || state === 'held' && !item.held || state === 'reported' && !item.openReports || state === 'unanswered' && item.last.fromStaff) continue;
      items.push(item);
    }
    return { items, nextBefore: groups.length > 20 ? groups[19]._max.sequence : null };
  }
  async staffHistory(tx: Tx, actor: Principal, id: string, cursor?: number) {
    const { o, state } = await this.staffConversation(tx, actor, id);
    const rows = await tx.anythingChatMessage.findMany({ where: { anythingOrderId: id, ...(cursor ? { sequence: { lt: cursor } } : {}) }, orderBy: { sequence: 'desc' }, take: 51, select: rowSelect });
    const page = rows.slice(0, 50);
    const request = await tx.anythingOrder.findUniqueOrThrow({ where: { id }, select: { createdAt: true, customer: { select: { displayName: true } }, rider: { select: { user: { select: { displayName: true } } } }, region: { select: { name: true } } } });
    const parties = [{ role: 'CUSTOMER', name: request.customer.displayName }, ...(request.rider ? [{ role: 'RIDER', name: request.rider.user.displayName }] : [])];
    const hold = await tx.anythingChatHold.findUnique({ where: { anythingOrderId: id }, select: { reason: true, createdAt: true } });
    const reports = await tx.anythingChatReport.findMany({ where: { anythingOrderId: id }, orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, messageId: true, status: true, reason: true, version: true, createdAt: true } });
    // One audit row per person and conversation each hour, without message text.
    if (!cursor && !await tx.auditLog.findFirst({ where: { actorId: actor.id, action: 'CHAT_STAFF_VIEWED', entityKind: 'AnythingOrder', entityId: id, createdAt: { gt: new Date(Date.now() - 3600000) } }, select: { id: true } })) {
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: actor.id, action: 'CHAT_STAFF_VIEWED', entityKind: 'AnythingOrder', entityId: id, detailJson: { channel: anythingChannel } } });
    }
    return { ...state, orderId: id, channel: anythingChannel, orderStatus: o.status, regionName: request.region.name, orderCreatedAt: request.createdAt, parties, hold, reports, items: page.reverse().map(row => ({ ...shown(row, actor.id), mine: false })), nextBefore: rows.length > 50 ? page[0].sequence : null };
  }
  async staffHold(tx: Tx, actor: Principal, id: string, held: boolean, reason: string) {
    await this.lock(tx, id);
    await this.staffConversation(tx, actor, id);
    if (held) await tx.anythingChatHold.upsert({ where: { anythingOrderId: id }, create: { anythingOrderId: id, heldById: actor.id, reason }, update: {} });
    else await tx.anythingChatHold.deleteMany({ where: { anythingOrderId: id } });
    await tx.auditLog.create({ data: { ...requestOrigin(), actorId: actor.id, action: held ? 'CHAT_HELD' : 'CHAT_RELEASED', entityKind: 'AnythingOrder', entityId: id, detailJson: { channel: anythingChannel, reason } } });
    return { held };
  }
  /** A message from support: both sides see it as "Tayarak support". Allowed while held, not after the request finished. */
  async staffSend(tx: Tx, actor: Principal, id: string, key: string, message: string) {
    await this.lock(tx, id);
    const { o } = await this.staffConversation(tx, actor, id);
    const existing = await tx.anythingChatMessage.findUnique({ where: { senderId_clientKey: { senderId: actor.id, clientKey: key } } });
    if (existing) {
      if (existing.anythingOrderId !== id || existing.body !== message) throw new ConflictException('Key reused');
      return { id: existing.id, sequence: existing.sequence, createdAt: existing.createdAt };
    }
    if (finished.includes(o.status)) throw new ConflictException('Conversation closed');
    await this.rate(tx, actor.id);
    const created = await tx.anythingChatMessage.create({ data: { anythingOrderId: id, senderId: actor.id, senderRole: actor.role, clientKey: key, body: message }, select: { id: true, sequence: true, createdAt: true } });
    await this.notify(tx, id, created.id, await this.recipients(tx, id));
    await tx.auditLog.create({ data: { ...requestOrigin(), actorId: actor.id, action: 'CHAT_STAFF_SENT', entityKind: 'AnythingOrder', entityId: id, detailJson: { channel: anythingChannel } } });
    return { ...created, isSandbox: false };
  }
}

@Controller('api/anything/orders/:id/chat')
export class AnythingChatController {
  constructor(private readonly chat: AnythingChatService) {}
  @Get() @Header('Cache-Control', 'no-store') history(@Req() r: AuthRequest, @Param('id') id: string, @Query('before') before?: string) { return this.chat.history(r.principal, id, before); }
  @Post() @Header('Cache-Control', 'no-store') send(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.chat.send(r.principal, id, r.headers['idempotency-key'], body); }
  @Post('photos') @Header('Cache-Control', 'no-store') sendPhoto(@Req() r: Upload, @Param('id') id: string, @Query('replyTo') replyTo?: string) { return this.chat.sendPhoto(r.principal, id, r.headers['idempotency-key'], r, replyTo); }
  @Get('photos/:messageId') @Header('Cache-Control', 'private, no-store') photo(@Req() r: AuthRequest, @Param('id') id: string, @Param('messageId') message: string) { return this.chat.photo(r.principal, id, message); }
  @Post('read') @Header('Cache-Control', 'no-store') read(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.chat.read(r.principal, id, body); }
  @Post('block') @Header('Cache-Control', 'no-store') block(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.chat.block(r.principal, id, body); }
  @Post('reports') @Header('Cache-Control', 'no-store') report(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.chat.report(r.principal, id, body); }
  @Post('reactions') @Header('Cache-Control', 'no-store') react(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.chat.react(r.principal, id, body); }
}
