import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Header, HttpException, Injectable, NotFoundException, Param, Post, Query, Req, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { writeConflict } from '../database/conflicts';
import { PrismaService } from '../database/prisma.service';
import { AttemptLimit, AuthRequest, Principal } from '../identity/identity';
import { hoursSelect, openState } from '../commerce/hours';
import { pharmacyInvoicesOpen } from '../commerce/invoice-cart';
import { insideRegion } from '../commerce/service-area';
import { metersBetween } from '../logistics/search-radius';
import { switchedOff } from '../management/region-services';
import { ratings } from '../reviews/reviews';
import { requestOrigin } from '../request-context';
import { boolean, integer, object, text } from '../validation';
import { blockState, cairo, chatPicture, ChatPicture, liveChatEnabled, NoticeCursor, noticePage, NoticeRow, photoBody, photoData, photoFile, photoUploads, noSuchMessage, preview, reactionInput, reactionLimit, reactionsOf, replyId, rowSelect, shown, staffRoles } from './chat-common';
import { reportDecision } from './chat-reports';
import { invoicesOfMessages } from './pharmacy-invoice-view';

/**
 * Customer ↔ shop conversation before an order (owner, 18 December 2026: «يكون في شات وتقدر تبعت صور للمطاعم والمحلات
 * قبل ما يطلب»; docs/production/SHOP_CHAT.md). It began as the pharmacy conversation below and keeps its tables; every
 * shop of any kind now has it. Pharmacies keep their own switch (PHARMACY_CHAT) and their note; every other shop opens
 * with the SHOP_CHAT switch, closed by default too. Each shop's staff answer in the portal's «محادثات العملاء».
 *
 * Customer ↔ pharmacy conversation without an order (owner, 17 December 2026: «اعملها على مسؤوليتي»;
 * docs/production/PHARMACY_CHAT.md). This is a conversation only: no medicine order, price, reservation or checkout goes
 * through it, and the screens say so. Where PHARMACY_INVOICES is open too (closed by default), the pharmacy may also send
 * a priced invoice in it (kind INVOICE, pharmacy-invoices.ts); it is ordered from the cart, never from here.
 *
 * - On only with LIVE_CHAT_ENABLED=true and, per region, the PHARMACY_CHAT switch, which is closed until a super admin
 *   opens it at /rollout (staff switching CHAT off closes it too). Otherwise every call answers 503.
 * - A customer starts one conversation per pharmacy branch (a branch whose vendor category is PHARMACY). The members of
 *   that branch (MERCHANT) answer in the portal. Nobody else reads it, except staff of the region moderating a report.
 * - Text and photos both ways. Photos are cleaned JPEGs kept privately in PostgreSQL (PharmacyChatPhoto), served only
 *   to the two sides; never in the public bucket.
 * - The order chat's limits: 1,000 characters, 20 messages a minute and 40 photos an hour per person across every chat,
 *   10 reports an hour, idempotency keys, read markers, block, reports and an audit row per message (no text).
 * - A new message is a notice (PharmacyChatNotice PHARMACY_CHAT_MESSAGE) to the other side: in the app's notice list,
 *   pushed without the text (push.ts), and to the pharmacy's browsers.
 * - Messages and photos are deleted RETENTION_PHARMACY_CHAT_DAYS (default 30) after they were sent (scripts/retention.mjs).
 */
export const pharmacyChannel = 'pharmacy';
export const pharmacyChatDays = () => { const raw = process.env.RETENTION_PHARMACY_CHAT_DAYS?.trim(); const n = Number(raw || 30); return /^\d+$/.test(raw || '30') && n >= 1 && n <= 365 ? n : 30; };
/** Shown on both sides (the apps and the portal carry their own translated line). */
export const pharmacyChatNote = 'المحادثة دي للأسئلة بس، ومش طلب دوا. مفيش بيع أو حجز أو دفع من هنا.';
/** The same line where the pharmacy may send invoices (PHARMACY_INVOICES.md). */
export const pharmacyInvoiceNote = 'ابعت صورة الروشتة، والصيدلية ترد عليك بفاتورة فيها الأدوية والسعر، وتضيفها للسلة وتطلبها مع باقي طلباتك.';
const closedMessage = 'Pharmacy chat is not open in this region';
const startLimit = new AttemptLimit('pharmacy-chat:start', 20, 'Too many new conversations; wait a minute');
type Tx = Prisma.TransactionClient;
type Upload = AuthRequest & AsyncIterable<Buffer>;
const branchSelect = { id: true, label: true, regionId: true, isActive: true, addressText: true, region: { select: { isActive: true } }, vendor: { select: { name: true, category: true, isActive: true } } } as const;
type Branch = Prisma.VendorBranchGetPayload<{ select: typeof branchSelect }>;
const conversationSelect = { id: true, customerId: true, branchId: true, createdAt: true, lastMessageAt: true, branch: { select: branchSelect } } as const;
type Conversation = Prisma.PharmacyConversationGetPayload<{ select: typeof conversationSelect }>;
const pharmacy = (b: { vendor: { category: string } }) => b.vendor.category === 'PHARMACY';
const usable = (b: Branch) => b.isActive && b.vendor.isActive && b.region.isActive;
/** Shown under a conversation with a shop that is not a pharmacy (the apps and the portal carry their own translated line). */
export const shopChatNote = 'المحادثة دي للأسئلة قبل الطلب. الطلب والدفع بيتموا من التطبيق بس.';
const noteOf = (b: { vendor: { category: string } }) => pharmacy(b) ? pharmacyChatNote : shopChatNote;

/** Whether pharmacy chat is open in a region: the server setting, the closed-by-default switch, and chat itself. */
export async function pharmacyChatOpen(db: Tx | PrismaService, regionId: string) {
  return liveChatEnabled() && !await switchedOff(db, regionId, 'PHARMACY_CHAT') && !await switchedOff(db, regionId, 'CHAT');
}
/** Whether a customer may write to shops that are not pharmacies in a region: the same, with the SHOP_CHAT switch. */
export async function shopChatOpen(db: Tx | PrismaService, regionId: string) {
  return liveChatEnabled() && !await switchedOff(db, regionId, 'SHOP_CHAT') && !await switchedOff(db, regionId, 'CHAT');
}
/** The switch that opens a conversation with this shop: PHARMACY_CHAT for a pharmacy, SHOP_CHAT for any other. */
export const branchChatOpen = (db: Tx | PrismaService, b: { regionId: string; vendor: { category: string } }) => pharmacy(b) ? pharmacyChatOpen(db, b.regionId) : shopChatOpen(db, b.regionId);

@Injectable()
export class PharmacyChatService {
  constructor(private readonly db: PrismaService) {}

  private async gate(db: Tx | PrismaService, b: { regionId: string; vendor: { category: string } }) {
    if (!await branchChatOpen(db, b)) throw new ServiceUnavailableException(closedMessage);
  }
  private async current(tx: Tx, actor: Principal) {
    if (!await tx.user.findFirst({ where: { id: actor.id, isActive: true, role: actor.role }, select: { id: true } })) throw new NotFoundException();
  }
  /** The customer of the conversation or a member of its pharmacy branch, checked on every call. NotFound for anybody else. */
  private async access(tx: Tx, actor: Principal, id: string) {
    text(id, 'id', 64);
    await this.current(tx, actor);
    const c = await tx.pharmacyConversation.findUnique({ where: { id }, select: conversationSelect });
    if (!c) throw new NotFoundException();
    const customer = actor.role === 'CUSTOMER' && c.customerId === actor.id;
    const merchant = actor.role === 'MERCHANT' && !!await tx.branchMembership.findUnique({ where: { userId_branchId: { userId: actor.id, branchId: c.branchId } } });
    if (!customer && !merchant) throw new NotFoundException();
    await this.gate(tx, c.branch);
    return { c, state: await this.state(tx, c, actor.id) };
  }
  private async state(tx: Tx, c: Conversation, actorId: string) {
    const blocks = await tx.pharmacyChatBlock.findMany({ where: { conversationId: c.id, blocked: true }, select: { actorId: true } });
    const here = blocks.length ? [c.customerId, ...await this.workers(tx, c.branchId)] : null;
    const { blocked, blockedByMe } = blockState(blocks, here, actorId);
    const moderated = !!await tx.pharmacyChatReport.findFirst({ where: { conversationId: c.id, status: 'PAUSED' } });
    return { closed: blocked || moderated || !usable(c.branch), blocked, blockedByMe, moderated, held: false, isSandbox: false, kind: pharmacy(c.branch) ? 'PHARMACY' as const : 'SHOP' as const };
  }
  private lock(tx: Tx, id: string) {
    return tx.$queryRaw`SELECT id FROM "PharmacyConversation" WHERE id = ${id} FOR UPDATE`;
  }
  /** The other side of a message: the customer, or every active member of the pharmacy branch. */
  private async recipients(tx: Tx, c: { customerId: string; branchId: string }, actor: Principal) {
    return actor.role !== 'CUSTOMER' ? [c.customerId] : this.workers(tx, c.branchId);
  }
  private async workers(tx: Tx, branchId: string) {
    return (await tx.branchMembership.findMany({ where: { branchId, user: { isActive: true, role: 'MERCHANT' } }, select: { userId: true } })).map(m => m.userId);
  }
  /** Messages from the other side not yet read. A pharmacy reads as one side: any member's read marker counts. */
  private async unread(tx: Tx, actor: Principal, c: { id: string; customerId: string }) {
    const customer = actor.role === 'CUSTOMER';
    const read = await tx.pharmacyChatRead.aggregate({ where: { conversationId: c.id, actorId: customer ? c.customerId : { not: c.customerId } }, _max: { lastSequence: true } });
    return tx.pharmacyChatMessage.count({ where: { conversationId: c.id, senderRole: customer ? { not: 'CUSTOMER' } : 'CUSTOMER', sequence: { gt: read._max.lastSequence ?? 0 } } });
  }
  private async peerRead(tx: Tx, actor: Principal, c: { id: string; customerId: string }) {
    const read = await tx.pharmacyChatRead.aggregate({ where: { conversationId: c.id, actorId: actor.role === 'CUSTOMER' ? { not: c.customerId } : c.customerId }, _max: { lastSequence: true } });
    return read._max.lastSequence ?? 0;
  }
  /** 20 messages a minute per person across order chat, request chat and pharmacy chat. */
  private async rate(tx: Tx, actorId: string) {
    const since = new Date(Date.now() - 60000), where = { senderId: actorId, createdAt: { gt: since } };
    if (await tx.chatMessage.count({ where }) + await tx.anythingChatMessage.count({ where }) + await tx.pharmacyChatMessage.count({ where }) >= 20) throw new HttpException('Message rate exceeded', 429);
  }
  private message(body: unknown, key: unknown) {
    const input = object(body, ['text', 'replyTo']), message = text(input.text, 'text', 1000);
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f‪-‮⁦-⁩]/u.test(message)) throw new BadRequestException('Unsupported control characters');
    if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(key)) throw new BadRequestException('Invalid Idempotency-Key');
    return { message, key, replyToId: replyId(input.replyTo) };
  }
  private view(c: Conversation) {
    // `pharmacyName` is the shop's name for any kind of shop (older apps read it); `category` says which kind.
    return { id: c.id, branchId: c.branchId, pharmacyName: c.branch.vendor.name, branchLabel: c.branch.label, category: c.branch.vendor.category, createdAt: c.createdAt, lastMessageAt: c.lastMessageAt };
  }

  // ---- Customer: pharmacies and starting a conversation -------------------------------------------------------------

  /**
   * The pharmacy branches of a region the customer may write to, with their conversation if any, their rating, and
   * whether they are open now. `distanceMeters` is the straight line from the saved address the customer used last, when
   * it is inside this region; without one it is null and the list is by name. The address itself is never sent.
   */
  async pharmacies(actor: Principal, rawRegionId: unknown) {
    const regionId = text(rawRegionId, 'regionId', 64);
    if (actor.role !== 'CUSTOMER') throw new ForbiddenException();
    return this.db.$transaction(async tx => {
      await this.current(tx, actor);
      const region = await tx.region.findUnique({ where: { id: regionId }, select: { isActive: true } });
      if (!region) throw new NotFoundException();
      if (!region.isActive || !await pharmacyChatOpen(tx, regionId)) return { open: false, invoicesOpen: false, retentionDays: pharmacyChatDays(), items: [] };
      const branches = await tx.vendorBranch.findMany({ where: { regionId, isActive: true, vendor: { isActive: true, category: 'PHARMACY' } }, orderBy: [{ vendor: { name: 'asc' } }, { id: 'asc' }], take: 100,
        select: { id: true, label: true, addressText: true, isActive: true, latitude: true, longitude: true, ...hoursSelect, vendor: { select: { name: true } }, pharmacyConversations: { where: { customerId: actor.id }, select: { id: true } } } });
      const last = await tx.customerAddress.findFirst({ where: { customerId: actor.id }, orderBy: [{ lastUsedAt: 'desc' }, { id: 'desc' }], select: { latitude: true, longitude: true } });
      const home = last && { lat: Number(last.latitude), lng: Number(last.longitude) }, from = home && await insideRegion(tx, regionId, home.lat, home.lng) ? home : null;
      const stars = await ratings(tx, 'SHOP', branches.map(b => b.id)), now = new Date(), items = [];
      for (const b of branches) {
        const own = b.pharmacyConversations[0], state = openState(b, now);
        items.push({ branchId: b.id, pharmacyName: b.vendor.name, branchLabel: b.label, addressText: b.addressText ?? '', conversationId: own?.id ?? null, unread: own ? await this.unread(tx, actor, { id: own.id, customerId: actor.id }) : 0,
          rating: stars.get(b.id)!, openNow: state.open, nextOpensAt: state.nextOpensAt, nextClosesAt: state.nextClosesAt,
          distanceMeters: from ? Math.round(metersBetween(from, { lat: Number(b.latitude), lng: Number(b.longitude) })) : null });
      }
      if (from) items.sort((a, b) => a.distanceMeters! - b.distanceMeters!);
      return { open: true, invoicesOpen: await pharmacyInvoicesOpen(tx, regionId), retentionDays: pharmacyChatDays(), items };
    });
  }

  /** For the shop page's «اسأل المحل»: whether this customer may write to this shop now, and their conversation if any. */
  async shop(actor: Principal, rawBranchId: string) {
    const branchId = text(rawBranchId, 'branchId', 64);
    if (actor.role !== 'CUSTOMER') throw new ForbiddenException();
    return this.db.$transaction(async tx => {
      await this.current(tx, actor);
      const branch = await tx.vendorBranch.findUnique({ where: { id: branchId }, select: branchSelect });
      if (!branch || !usable(branch)) throw new NotFoundException();
      const open = await branchChatOpen(tx, branch);
      const own = open ? await tx.pharmacyConversation.findUnique({ where: { customerId_branchId: { customerId: actor.id, branchId } }, select: { id: true } }) : null;
      return { open, conversationId: own?.id ?? null, unread: own ? await this.unread(tx, actor, { id: own.id, customerId: actor.id }) : 0, retentionDays: pharmacyChatDays() };
    });
  }

  /** «كلّم الصيدلية» or «اسأل المحل»: the customer's conversation with this shop branch, made the first time. */
  async start(actor: Principal, body: unknown) {
    const branchId = text(object(body, ['branchId']).branchId, 'branchId', 64);
    if (actor.role !== 'CUSTOMER') throw new ForbiddenException();
    await startLimit.hit(this.db, actor.id);
    return this.db.$transaction(async tx => {
      await this.current(tx, actor);
      const branch = await tx.vendorBranch.findUnique({ where: { id: branchId }, select: branchSelect });
      if (!branch || !usable(branch)) throw new NotFoundException();
      await this.gate(tx, branch);
      const existing = await tx.pharmacyConversation.findUnique({ where: { customerId_branchId: { customerId: actor.id, branchId } }, select: conversationSelect });
      const c = existing ?? await tx.pharmacyConversation.create({ data: { customerId: actor.id, branchId }, select: conversationSelect });
      if (!existing) await tx.auditLog.create({ data: { ...requestOrigin(), actorId: actor.id, action: 'PHARMACY_CHAT_STARTED', entityKind: 'PharmacyConversation', entityId: c.id, detailJson: { branchId } } });
      return { ...this.view(c), created: !existing, retentionDays: pharmacyChatDays() };
    }, { isolationLevel: 'Serializable' }).catch(async e => {
      // Two taps at once: the unique pair makes the second create fail; the conversation exists, so answer with it.
      if (writeConflict(e) || (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) {
        const c = await this.db.pharmacyConversation.findUnique({ where: { customerId_branchId: { customerId: actor.id, branchId } }, select: conversationSelect });
        if (c) return { ...this.view(c), created: false, retentionDays: pharmacyChatDays() };
      }
      throw e;
    });
  }

  // ---- Both sides -------------------------------------------------------------------------------------------------

  /** The customer's pharmacy conversations, or the conversations of the merchant's pharmacy branches (with a message). */
  async list(actor: Principal, branchId?: string) {
    if (branchId !== undefined) text(branchId, 'branchId', 64);
    if (!['CUSTOMER', 'MERCHANT'].includes(actor.role)) throw new ForbiddenException();
    return this.db.$transaction(async tx => {
      await this.current(tx, actor);
      const items = await this.mine(tx, actor, branchId);
      // A merchant's pharmacy branches: the portal shows «محادثات العملاء» only to pharmacy staff, and says when it is closed.
      // Every shop's staff now, each branch with whether its switch is open.
      const branches = actor.role !== 'MERCHANT' ? [] : await Promise.all((await tx.vendorBranch.findMany({ where: { members: { some: { userId: actor.id } } }, orderBy: { id: 'asc' }, take: 50, select: { id: true, label: true, regionId: true, vendor: { select: { name: true, category: true } } } }))
        .map(async b => ({ id: b.id, label: b.label, pharmacyName: b.vendor.name, category: b.vendor.category, open: await branchChatOpen(tx, b), invoicesOpen: pharmacy(b) && await pharmacyInvoicesOpen(tx, b.regionId) })))
        // A pharmacy's staff see the screen even while it is closed (it says why); other shops only once SHOP_CHAT is open.
        .then(rows => rows.filter(b => b.category === 'PHARMACY' || b.open));
      return { items, branches, unreadTotal: items.reduce((sum, i) => sum + i.unread, 0), retentionDays: pharmacyChatDays() };
    });
  }

  /** Shared by `list` and the customer's «محادثاتي» (ChatService.mine): newest message first, at most 40. */
  async mine(tx: Tx, actor: Principal, branchId?: string) {
    if (!['CUSTOMER', 'MERCHANT'].includes(actor.role) || !liveChatEnabled()) return [];
    const where: Prisma.PharmacyConversationWhereInput = actor.role === 'CUSTOMER' ? { customerId: actor.id, ...(branchId ? { branchId } : {}) }
      : { branch: { members: { some: { userId: actor.id } }, ...(branchId ? { id: branchId } : {}) }, lastMessageAt: { not: null } };
    const rows = await tx.pharmacyConversation.findMany({ where, orderBy: [{ lastMessageAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }], take: 40,
      select: { ...conversationSelect, customer: { select: { displayName: true } } } });
    const items = [];
    for (const c of rows) {
      if (!await branchChatOpen(tx, c.branch)) continue;
      const state = await this.state(tx, c, actor.id);
      const last = await tx.pharmacyChatMessage.findFirst({ where: { conversationId: c.id }, orderBy: { sequence: 'desc' }, select: rowSelect });
      items.push({ ...this.view(c), orderId: c.id, channel: pharmacyChannel, kind: state.kind, shopName: c.branch.vendor.name, customerName: actor.role === 'MERCHANT' ? c.customer.displayName : null,
        closed: state.closed, isSandbox: false, unread: await this.unread(tx, actor, c), last: last ? { ...shown(last, actor.id), body: preview(last.body) } : null });
    }
    return items;
  }

  async history(actor: Principal, id: string, before?: string) {
    const cursor = before === undefined ? undefined : integer(Number(before), 'before', 1);
    return this.db.$transaction(async tx => {
      const { c, state } = await this.access(tx, actor, id);
      const rows = await tx.pharmacyChatMessage.findMany({ where: { conversationId: id, ...(cursor ? { sequence: { lt: cursor } } : {}) }, orderBy: { sequence: 'desc' }, take: 21, select: rowSelect });
      const page = rows.slice(0, 20), invoices = await invoicesOfMessages(tx, page.filter(row => row.kind === 'INVOICE').map(row => row.id), actor);
      const invoicesOpen = pharmacy(c.branch) && await pharmacyInvoicesOpen(tx, c.branch.regionId);
      return { ...state, ...this.view(c), invoicesOpen, items: page.reverse().map(row => ({ ...shown(row, actor.id), ...(invoices.has(row.id) ? { invoice: invoices.get(row.id) } : {}) })), unreadCount: await this.unread(tx, actor, c), peerReadSequence: await this.peerRead(tx, actor, c),
        nextBefore: rows.length > 20 ? page[0].sequence : null, retentionHours: null, retentionDays: pharmacyChatDays(), staffCanRead: false, note: invoicesOpen ? pharmacyInvoiceNote : noteOf(c.branch) };
    }, { isolationLevel: 'Serializable' });
  }

  async send(actor: Principal, id: string, rawKey: unknown, body: unknown, picture?: ChatPicture) {
    const { message, key, replyToId } = this.message(body, rawKey);
    return this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${actor.id}))`;
      text(id, 'id', 64);
      await this.lock(tx, id);
      const { c, state } = await this.access(tx, actor, id);
      const existing = await tx.pharmacyChatMessage.findUnique({ where: { senderId_clientKey: { senderId: actor.id, clientKey: key } }, include: { photo: { select: { sha256: true } } } });
      if (existing) {
        if (existing.conversationId !== id || existing.body !== message || existing.replyToId !== replyToId || existing.photo?.sha256 !== picture?.sha256) throw new ConflictException('Key reused');
        return { id: existing.id, sequence: existing.sequence, createdAt: existing.createdAt, isSandbox: false };
      }
      if (state.closed) throw new ConflictException('Conversation closed');
      if (replyToId && !await tx.pharmacyChatMessage.findFirst({ where: { id: replyToId, conversationId: id }, select: { id: true } })) throw noSuchMessage();
      await this.rate(tx, actor.id);
      const created = await this.append(tx, actor, c, { clientKey: key, body: message, replyToId, kind: 'TEXT', ...(picture ? { kind: 'PHOTO' as const, photo: { create: photoData(picture) } } : {}) });
      return { ...created, isSandbox: false };
    });
  }
  /** The conversation, locked, for a side that may write in it now. */
  async writable(tx: Tx, actor: Principal, id: string) {
    await this.lock(tx, id);
    const { c, state } = await this.access(tx, actor, id);
    if (state.closed) throw new ConflictException('Conversation closed');
    return c;
  }
  /** Stores one message and tells the other side. The caller checked the access and holds the conversation's lock. */
  async append(tx: Tx, actor: Principal, c: Conversation, data: Pick<Prisma.PharmacyChatMessageUncheckedCreateInput, 'clientKey' | 'body' | 'replyToId' | 'photo'> & { kind: 'TEXT' | 'PHOTO' | 'INVOICE' }) {
    const created = await tx.pharmacyChatMessage.create({ data: { conversationId: c.id, senderId: actor.id, senderRole: actor.role, ...data }, select: { id: true, sequence: true, createdAt: true } });
    await tx.pharmacyConversation.update({ where: { id: c.id }, data: { lastMessageAt: created.createdAt } });
    const to = (await this.recipients(tx, c, actor)).filter(r => r !== actor.id);
    if (to.length) await tx.pharmacyChatNotice.createMany({ data: to.map(recipientId => ({ conversationId: c.id, recipientId, messageId: created.id })), skipDuplicates: true });
    await tx.auditLog.create({ data: { ...requestOrigin(), actorId: actor.id, action: 'PHARMACY_CHAT_SENT', entityKind: 'PharmacyConversation', entityId: c.id, detailJson: { kind: data.kind } } });
    return created;
  }
  /** This person's reaction to one message, as in order chat. */
  async react(actor: Principal, id: string, body: unknown) {
    const { messageId, emoji } = reactionInput(body);
    await this.db.$transaction(tx => this.access(tx, actor, id));
    await reactionLimit.hit(this.db, actor.id);
    return this.db.$transaction(async tx => {
      if ((await this.access(tx, actor, id)).state.closed) throw new ConflictException('Conversation closed');
      if (!await tx.pharmacyChatMessage.findFirst({ where: { id: messageId, conversationId: id }, select: { id: true } })) throw noSuchMessage();
      await tx.pharmacyChatReaction.upsert({ where: { messageId_actorId: { messageId, actorId: actor.id } }, create: { messageId, actorId: actor.id, emoji }, update: { emoji } });
      return { messageId, reactions: reactionsOf(await tx.pharmacyChatReaction.findMany({ where: { messageId } }), actor.id) };
    });
  }
  async sendPhoto(actor: Principal, id: string, key: unknown, request: Upload, replyTo?: string) {
    await this.db.$transaction(tx => this.access(tx, actor, id));
    await photoUploads.hit(this.db, actor.id);
    return this.send(actor, id, key, { text: photoBody, replyTo }, await chatPicture(request));
  }
  async photo(actor: Principal, id: string, messageId: string) {
    text(messageId, 'messageId', 64);
    return photoFile(await this.db.$transaction(async tx => {
      await this.access(tx, actor, id);
      return tx.pharmacyChatPhoto.findFirst({ where: { messageId, message: { conversationId: id } }, select: { bytes: true } });
    }));
  }
  async read(actor: Principal, id: string, body: unknown) {
    const sequence = integer(object(body, ['sequence']).sequence, 'sequence', 1);
    return this.db.$transaction(async tx => {
      text(id, 'id', 64);
      await this.lock(tx, id);
      await this.access(tx, actor, id);
      if (!await tx.pharmacyChatMessage.findFirst({ where: { conversationId: id, sequence } })) throw new NotFoundException();
      const where = { conversationId_actorId: { conversationId: id, actorId: actor.id } };
      const current = await tx.pharmacyChatRead.findUnique({ where });
      await tx.pharmacyChatRead.upsert({ where, create: { conversationId: id, actorId: actor.id, lastSequence: sequence }, update: { lastSequence: Math.max(sequence, current?.lastSequence ?? 0) } });
      // What was read on the screen is no longer a waiting notice.
      const seen = await tx.pharmacyChatMessage.findMany({ where: { conversationId: id, sequence: { lte: sequence } }, select: { id: true } });
      await tx.pharmacyChatNotice.updateMany({ where: { conversationId: id, recipientId: actor.id, readAt: null, messageId: { in: seen.map(m => m.id) } }, data: { readAt: new Date() } });
      return { acknowledged: true };
    });
  }
  async block(actor: Principal, id: string, body: unknown) {
    const blocked = boolean(object(body, ['blocked']).blocked, 'blocked');
    return this.db.$transaction(async tx => {
      text(id, 'id', 64);
      await this.lock(tx, id);
      await this.access(tx, actor, id);
      await tx.pharmacyChatBlock.upsert({ where: { conversationId_actorId: { conversationId: id, actorId: actor.id } }, create: { conversationId: id, actorId: actor.id, blocked }, update: { blocked } });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: actor.id, action: blocked ? 'CHAT_BLOCKED' : 'CHAT_UNBLOCKED', entityKind: 'PharmacyConversation', entityId: id } });
      return { blocked };
    });
  }
  async report(actor: Principal, id: string, body: unknown) {
    const input = object(body, ['messageId', 'reason']), messageId = text(input.messageId, 'messageId', 64), reason = text(input.reason, 'reason', 500);
    return this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${actor.id}))`;
      text(id, 'id', 64);
      await this.lock(tx, id);
      await this.access(tx, actor, id);
      if (!await tx.pharmacyChatMessage.findFirst({ where: { id: messageId, conversationId: id, senderId: { not: actor.id } } })) throw new NotFoundException();
      const prior = await tx.pharmacyChatReport.findUnique({ where: { reporterId_messageId: { reporterId: actor.id, messageId } } });
      if (prior) return { id: prior.id, status: prior.status, version: prior.version };
      const hour = { reporterId: actor.id, createdAt: { gt: new Date(Date.now() - 3600000) } };
      // One limit across every chat: 10 reports an hour per person.
      if (await tx.chatReport.count({ where: hour }) + await tx.anythingChatReport.count({ where: hour }) + await tx.pharmacyChatReport.count({ where: hour }) >= 10) throw new HttpException('Report rate exceeded', 429);
      const report = await tx.pharmacyChatReport.create({ data: { conversationId: id, messageId, reporterId: actor.id, reason }, select: { id: true, status: true, version: true } });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: actor.id, action: 'CHAT_REPORTED', entityKind: 'PharmacyChatReport', entityId: report.id } });
      return report;
    });
  }

  // ---- Notices (ChatService.notifications lists them with the order notices) ---------------------------------------

  /** This person's pharmacy notices of the last 24 hours, newest first, after the cursor. */
  async notices(tx: Tx, actor: Principal, cursor: NoticeCursor | null): Promise<NoticeRow[]> {
    const rows = await tx.pharmacyChatNotice.findMany({ ...noticePage(actor.id, cursor), select: { id: true, conversationId: true, kind: true, messageId: true, readAt: true, createdAt: true } });
    return rows.map(row => ({ id: row.id, createdAt: row.createdAt, show: async () => {
      try { await this.noticeAccess(tx, actor, row.conversationId); } catch (e) { if (e instanceof NotFoundException || e instanceof ServiceUnavailableException) return null; throw e; }
      const sender = await tx.pharmacyChatMessage.findUnique({ where: { id: row.messageId }, select: { senderRole: true, ...messageCategory } });
      return { id: row.id, kind: row.kind, resourceType: 'PHARMACY_CHAT', isSandbox: false, title: pharmacyNoticeTitle(sender?.senderRole, sender?.conversation.branch.vendor.category), orderId: row.conversationId, conversationId: row.conversationId, channel: pharmacyChannel, read: !!row.readAt, createdAt: row.createdAt };
    } }));
  }
  async noticeCursor(tx: Tx, actor: Principal, id: string) {
    return tx.pharmacyChatNotice.findFirst({ where: { id, recipientId: actor.id }, select: { id: true, createdAt: true } });
  }
  /** Marks one pharmacy notice read; false when it is not this person's pharmacy notice. */
  async readNotice(tx: Tx, actor: Principal, id: string) {
    const row = await tx.pharmacyChatNotice.findFirst({ where: { id, recipientId: actor.id }, select: { conversationId: true } });
    if (!row) return false;
    await this.noticeAccess(tx, actor, row.conversationId);
    await tx.pharmacyChatNotice.updateMany({ where: { id, recipientId: actor.id, readAt: null }, data: { readAt: new Date() } });
    return true;
  }
  private async noticeAccess(tx: Tx, actor: Principal, id: string) {
    await this.access(tx, actor, id);
  }

  // ---- Staff: reports in their regions (the order chat's rules: read the reported message, pause or dismiss) ------

  private async staff(tx: Tx, actor: Principal) {
    if (!staffRoles.includes(actor.role) || !await tx.user.findFirst({ where: { id: actor.id, role: actor.role, isActive: true }, select: { id: true } })) throw new NotFoundException();
  }
  private regionScope(actor: Principal): Prisma.PharmacyConversationWhereInput {
    return actor.role === 'SUPER_ADMIN' ? {} : { branch: { region: { members: { some: { userId: actor.id } } } } };
  }
  async reports(actor: Principal, regionId: string, before?: string) {
    text(regionId, 'regionId', 64); if (before) text(before, 'before', 64);
    return this.db.$transaction(async tx => {
      await this.staff(tx, actor);
      if (actor.role !== 'SUPER_ADMIN' && !await tx.regionMembership.findUnique({ where: { userId_regionId: { userId: actor.id, regionId } } })) throw new NotFoundException();
      const rows = await tx.pharmacyChatReport.findMany({ where: { ...(before ? { id: { lt: before } } : {}), conversation: { branch: { regionId } } }, orderBy: { id: 'desc' }, take: 21,
        select: { id: true, status: true, version: true, reason: true, createdAt: true, conversation: { select: { branch: { select: { label: true, vendor: { select: { name: true } } } } } } } });
      return { items: rows.slice(0, 20).map(({ conversation, ...r }) => ({ ...r, pharmacyName: conversation.branch.vendor.name, branchLabel: conversation.branch.label, createdAtCairo: cairo.format(r.createdAt) })), nextBefore: rows.length > 20 ? rows[19].id : null };
    });
  }
  /** Reads the reported message (once audited), or decides the report: PAUSED closes the conversation, DISMISSED does not. */
  async review(actor: Principal, id: string, body?: unknown) {
    text(id, 'id', 64);
    return this.db.$transaction(async tx => {
      await this.staff(tx, actor);
      const report = await tx.pharmacyChatReport.findFirst({ where: { id, conversation: this.regionScope(actor) } });
      if (!report) throw new NotFoundException();
      await this.lock(tx, report.conversationId);
      if (body !== undefined) {
        const { status, version, reason } = reportDecision(body);
        const updated = await tx.pharmacyChatReport.updateMany({ where: { id, version }, data: { status, version: { increment: 1 } } });
        if (updated.count !== 1) throw new ConflictException('Report changed');
        await tx.auditLog.create({ data: { ...requestOrigin(), actorId: actor.id, action: `CHAT_REPORT_${status}`, entityKind: 'PharmacyChatReport', entityId: id, detailJson: { previousVersion: version, reason } } });
        return { id, status, version: version + 1 };
      }
      const message = await tx.pharmacyChatMessage.findFirst({ where: { id: report.messageId, conversationId: report.conversationId }, select: { id: true, body: true, kind: true, createdAt: true, senderRole: true } });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: actor.id, action: 'CHAT_REPORT_REVIEWED', entityKind: 'PharmacyChatReport', entityId: id } });
      return { id, status: report.status, version: report.version, reason: report.reason, message };
    });
  }
  /** The picture of a reported message, for the staff member reviewing it. */
  async reportPhoto(actor: Principal, id: string) {
    text(id, 'id', 64);
    return photoFile(await this.db.$transaction(async tx => {
      await this.staff(tx, actor);
      const report = await tx.pharmacyChatReport.findFirst({ where: { id, conversation: this.regionScope(actor) }, select: { messageId: true, conversationId: true } });
      if (!report) throw new NotFoundException();
      return tx.pharmacyChatPhoto.findFirst({ where: { messageId: report.messageId, message: { conversationId: report.conversationId } }, select: { bytes: true } });
    }));
  }
}

/** The notice and push title by who wrote; never the text, a name or a medicine. */
export function pharmacyNoticeTitle(senderRole?: string | null, category = 'PHARMACY') {
  if (category !== 'PHARMACY') return senderRole === 'CUSTOMER' ? 'رسالة جديدة من عميل' : 'رسالة جديدة من المحل';
  return senderRole === 'CUSTOMER' ? 'رسالة جديدة من عميل للصيدلية' : 'رسالة جديدة من الصيدلية';
}
/** The kind of shop a message's conversation is with, for its notice title. */
export const messageCategory = { conversation: { select: { branch: { select: { vendor: { select: { category: true } } } } } } } as const;

@Controller('api/pharmacy-chats')
export class PharmacyChatController {
  constructor(private readonly chat: PharmacyChatService) {}
  @Get('pharmacies') @Header('Cache-Control', 'no-store') pharmacies(@Req() r: AuthRequest, @Query('regionId') regionId: string) { return this.chat.pharmacies(r.principal, regionId); }
  @Get('shops/:branchId') @Header('Cache-Control', 'no-store') shop(@Req() r: AuthRequest, @Param('branchId') branchId: string) { return this.chat.shop(r.principal, branchId); }
  @Get() @Header('Cache-Control', 'no-store') list(@Req() r: AuthRequest, @Query('branchId') branchId?: string) { return this.chat.list(r.principal, branchId || undefined); }
  @Post() @Header('Cache-Control', 'no-store') start(@Req() r: AuthRequest, @Body() body: unknown) { return this.chat.start(r.principal, body); }
  // The same shape as the request chat (anything-chat.ts), so the apps' chat screen works unchanged.
  @Get(':id/chat') @Header('Cache-Control', 'no-store') history(@Req() r: AuthRequest, @Param('id') id: string, @Query('before') before?: string) { return this.chat.history(r.principal, id, before); }
  @Post(':id/chat') @Header('Cache-Control', 'no-store') send(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.chat.send(r.principal, id, r.headers['idempotency-key'], body); }
  @Post(':id/chat/photos') @Header('Cache-Control', 'no-store') sendPhoto(@Req() r: Upload, @Param('id') id: string, @Query('replyTo') replyTo?: string) { return this.chat.sendPhoto(r.principal, id, r.headers['idempotency-key'], r, replyTo); }
  @Get(':id/chat/photos/:messageId') @Header('Cache-Control', 'private, no-store') photo(@Req() r: AuthRequest, @Param('id') id: string, @Param('messageId') message: string) { return this.chat.photo(r.principal, id, message); }
  @Post(':id/chat/read') @Header('Cache-Control', 'no-store') read(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.chat.read(r.principal, id, body); }
  @Post(':id/chat/block') @Header('Cache-Control', 'no-store') block(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.chat.block(r.principal, id, body); }
  @Post(':id/chat/reports') @Header('Cache-Control', 'no-store') report(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.chat.report(r.principal, id, body); }
  @Post(':id/chat/reactions') @Header('Cache-Control', 'no-store') react(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.chat.react(r.principal, id, body); }
}

@Controller('api/pharmacy-chat-reports')
export class PharmacyChatReportsController {
  constructor(private readonly chat: PharmacyChatService) {}
  @Get() @Header('Cache-Control', 'no-store') list(@Req() r: AuthRequest, @Query('regionId') regionId: string, @Query('before') before?: string) { return this.chat.reports(r.principal, regionId, before); }
  @Get(':id') @Header('Cache-Control', 'no-store') review(@Req() r: AuthRequest, @Param('id') id: string) { return this.chat.review(r.principal, id); }
  @Get(':id/photo') @Header('Cache-Control', 'private, no-store') photo(@Req() r: AuthRequest, @Param('id') id: string) { return this.chat.reportPhoto(r.principal, id); }
  @Post(':id') @Header('Cache-Control', 'no-store') decide(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.chat.review(r.principal, id, body); }
}
