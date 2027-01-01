import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, HttpException, Injectable, Module, NotFoundException, Param, Patch, Post, Query, Req, ServiceUnavailableException } from '@nestjs/common';
import { Prisma, SupportStatus, SupportTopic } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, Principal } from '../identity/identity';
import { endedOrderStatuses, isLiveRegion } from '../cod/live-config';
import { deliveryPhotos, orderPhotoFacts } from '../cod/order-photos';
import { Mutations } from '../management/mutations';
import { boolean, integer, latinDigits, object, searchedPhone, text } from '../validation';
import { requestOrigin } from '../request-context';
import { workplaces } from '../commerce/access';
import { shopPlace } from '../commerce/shop-place';
import { billedView } from '../commerce/substitution-rules';

type Db = Prisma.TransactionClient;
const pageSize = 20, staffRoles = ['SUPPORT', 'ADMIN', 'SUPER_ADMIN'], openerRoles = ['CUSTOMER', 'MERCHANT', 'RIDER'];
const isDesk = (user: Principal) => staffRoles.includes(user.role);
const code = (id: string) => id.slice(-6).toUpperCase();
/** A shop order, a parcel or a personal ride: they share the Order row, but not what to tell the caller. */
const kindOf = (row: { kind: string; ride: object | null }) => row.ride ? 'RIDE' : row.kind;
/** SUPPORT_REPLY_MINUTES (1–1440, default 60): how long a request may wait for staff before the desk marks it late. */
export const replyMinutes = () => { const n = Number(process.env.SUPPORT_REPLY_MINUTES?.trim() || 60); return Number.isInteger(n) && n >= 1 && n <= 1440 ? n : 60; };
const summary = { id: true, regionId: true, orderId: true, topic: true, status: true, version: true, createdAt: true, lastMessageAt: true, openerReadAt: true, openedById: true, openedBy: { select: { displayName: true, role: true, _count: { select: { clinicMemberships: true } } } }, assignedTo: { select: { id: true, displayName: true } },
  messages: { where: { internal: false }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 1, select: { body: true, fromStaff: true, createdAt: true } } } satisfies Prisma.SupportTicketSelect;
type Row = Prisma.SupportTicketGetPayload<{ select: typeof summary }>;

@Injectable()
export class SupportService {
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations) {}
  /** Off until the owner approves how long conversations are kept. The offline demo turns it on. */
  private gate() { if (process.env.SUPPORT_DESK_ENABLED !== 'true') throw new ServiceUnavailableException('The support desk is not enabled'); }
  private regions(user: Principal): Prisma.RegionWhereInput { return user.role === 'SUPER_ADMIN' ? {} : { members: { some: { userId: user.id } } }; }
  private async deskRegion(db: Db, user: Principal, raw: unknown) {
    if (!isDesk(user)) throw new ForbiddenException();
    const id = text(raw, 'regionId', 64);
    if (!await db.region.findFirst({ where: { id, ...this.regions(user) }, select: { id: true } })) throw new NotFoundException();
    return id;
  }
  /** The person who asked, or staff of that region. Nobody else learns that the request exists. */
  private scope(user: Principal): Prisma.SupportTicketWhereInput { return isDesk(user) ? { region: this.regions(user) } : openerRoles.includes(user.role) ? { openedById: user.id } : { id: '' }; }
  private view(user: Principal, row: Row) {
    // The desk sees how long a request has waited for staff since its last word from the person (SLA, Phase 6).
    function waiting(r: Row) {
      const last = r.messages[0];
      if (r.status === 'RESOLVED' || !last || last.fromStaff) return { waitingSince: null, waitingMinutes: null, late: false };
      const minutes = Math.floor((Date.now() - last.createdAt.valueOf()) / 60_000);
      return { waitingSince: last.createdAt, waitingMinutes: minutes, late: minutes > replyMinutes() };
    }
    const last = row.messages[0], desk = isDesk(user);
    return { id: row.id, code: code(row.id), topic: row.topic, status: row.status, version: row.version, orderId: user.role === 'MERCHANT' ? null : row.orderId, orderCode: row.orderId && code(row.orderId), createdAt: row.createdAt, lastMessageAt: row.lastMessageAt, preview: last?.body.slice(0, 120) ?? '', lastFromStaff: last?.fromStaff ?? false,
      ...(desk ? { openedBy: row.openedBy.displayName, openerRole: row.openedBy.role, openerClinic: row.openedBy._count.clinicMemberships > 0, regionId: row.regionId, assignedTo: row.assignedTo?.displayName ?? null, mine: row.assignedTo?.id === user.id, ...waiting(row) } : { unread: !!last?.fromStaff && (!row.openerReadAt || row.openerReadAt < last.createdAt) }) };
  }
  private async orderFor(db: Db, user: Principal, id: string) {
    // A shop knows only its own part of the order, so it names that part.
    const mine: Prisma.OrderWhereInput = user.role === 'CUSTOMER' ? { id, customerId: user.id } : user.role === 'MERCHANT' ? { vendorOrders: { some: { id, branch: { members: { some: { userId: user.id } } } } } } : { id, dispatchAssignment: { route: { rider: { userId: user.id } } } };
    const order = await db.order.findFirst({ where: mine, select: { id: true, regionId: true } });
    if (!order) throw new NotFoundException();
    return order;
  }
  private async homeRegion(db: Db, user: Principal, raw: unknown) {
    const where: Prisma.RegionWhereInput = user.role === 'CUSTOMER' ? { isActive: true } : user.role === 'MERCHANT' ? workplaces(user.id) : { riders: { some: { userId: user.id } } };
    const rows = await db.region.findMany({ where: { AND: [raw === undefined ? {} : { id: text(raw, 'regionId', 64) }, where] }, select: { id: true }, take: 2 });
    if (!rows.length) throw new NotFoundException();
    if (rows.length > 1) throw new BadRequestException('Choose a region');
    return rows[0].id;
  }
  async open(user: Principal, key: unknown, body: unknown) {
    this.gate(); if (!openerRoles.includes(user.role)) throw new ForbiddenException();
    const input = object(body, ['topic', 'message', 'orderId', 'regionId']), message = text(input.message, 'message', 2000), topic = input.topic as SupportTopic;
    if (!Object.values(SupportTopic).includes(topic)) throw new BadRequestException('Invalid topic');
    if (input.orderId !== undefined && input.regionId !== undefined) throw new BadRequestException('The order already has a region');
    return this.mutations.run(user, key, 'support:open', body, async tx => {
      const order = input.orderId === undefined ? null : await this.orderFor(tx, user, text(input.orderId, 'orderId', 64)), regionId = order?.regionId ?? await this.homeRegion(tx, user, input.regionId);
      if (await tx.supportTicket.count({ where: { openedById: user.id, status: { not: 'RESOLVED' } } }) >= 5) throw new ConflictException('Finish an open request first');
      const now = new Date(), row = await tx.supportTicket.create({ data: { regionId, openedById: user.id, orderId: order?.id, topic, createdAt: now, lastMessageAt: now, openerReadAt: now, messages: { create: { authorId: user.id, fromStaff: false, body: message, createdAt: now } } }, select: summary });
      return this.view(user, row);
    });
  }
  async mine(user: Principal, query: unknown) {
    this.gate(); if (!openerRoles.includes(user.role)) throw new ForbiddenException();
    return this.page(user, { openedById: user.id }, object(query, ['before']).before, 'desc');
  }
  async desk(user: Principal, query: unknown) {
    this.gate();
    const input = object(query, ['regionId', 'view', 'before']), regionId = await this.deskRegion(this.db, user, input.regionId), view = input.view ?? 'OPEN';
    const where: Prisma.SupportTicketWhereInput | undefined = { OPEN: { status: 'OPEN' as const }, MINE: { assignedToId: user.id, status: { not: 'RESOLVED' as const } }, WAITING: { status: 'WAITING' as const }, RESOLVED: { status: 'RESOLVED' as const } }[String(view)];
    if (!where) throw new BadRequestException('Invalid view');
    // Who has waited longest comes first; finished requests show the newest first.
    const page = await this.page(user, { regionId, ...where }, input.before, view === 'RESOLVED' ? 'desc' : 'asc');
    return { ...page, openCount: await this.db.supportTicket.count({ where: { regionId, status: 'OPEN' } }) };
  }
  private async page(user: Principal, where: Prisma.SupportTicketWhereInput, rawBefore: unknown, order: 'asc' | 'desc') {
    // The place in the list, not the request: a new message moves a request, and everybody after it would be skipped.
    const place = rawBefore === undefined ? null : /^(\d{13})_([A-Za-z0-9_-]{1,64})$/.exec(String(rawBefore)), op = order === 'asc' ? 'gt' : 'lt';
    if (rawBefore !== undefined && !place) throw new BadRequestException('Invalid before');
    const cursor = place && { id: place[2], lastMessageAt: new Date(Number(place[1])) };
    const rows = await this.db.supportTicket.findMany({ where: { AND: [where, this.scope(user), cursor ? { OR: [{ lastMessageAt: { [op]: cursor.lastMessageAt } }, { lastMessageAt: cursor.lastMessageAt, id: { [op]: cursor.id } }] } : {}] }, orderBy: [{ lastMessageAt: order }, { id: order }], take: pageSize + 1, select: summary });
    return { items: rows.slice(0, pageSize).map(row => this.view(user, row)), nextBefore: rows.length > pageSize ? `${rows[pageSize - 1].lastMessageAt.valueOf()}_${rows[pageSize - 1].id}` : null };
  }
  async read(user: Principal, rawId: string) {
    this.gate();
    const id = text(rawId, 'ticketId', 64), row = await this.db.supportTicket.findFirst({ where: { AND: [{ id }, this.scope(user)] }, select: summary });
    if (!row) throw new NotFoundException();
    const desk = isDesk(user), messages = await this.db.supportMessage.findMany({ where: { ticketId: id, ...(desk ? {} : { internal: false }) }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 500, select: { id: true, body: true, fromStaff: true, internal: true, authorId: true, createdAt: true, author: { select: { displayName: true } } } });
    if (!desk) await this.db.supportTicket.updateMany({ where: { id, openedById: user.id }, data: { openerReadAt: messages.at(-1)?.createdAt ?? new Date() } }); // Read means shown, so a reply that arrives now stays new.
    // People see "support", not the name of the colleague who answered.
    return { ...this.view(user, row), messages: messages.map(message => ({ id: message.id, body: message.body, fromStaff: message.fromStaff, mine: message.authorId === user.id, createdAt: message.createdAt, ...(desk ? { internal: message.internal, author: message.author.displayName } : {}) })) };
  }
  async reply(user: Principal, rawId: string, key: unknown, body: unknown) {
    this.gate();
    const id = text(rawId, 'ticketId', 64), desk = isDesk(user), input = object(body, desk ? ['message', 'internal'] : ['message']), message = text(input.message, 'message', 2000), internal = input.internal === undefined ? false : boolean(input.internal, 'internal');
    if (!await this.db.supportTicket.findFirst({ where: { AND: [{ id }, this.scope(user)] }, select: { id: true } })) throw new NotFoundException();
    return this.mutations.run(user, key, `support:${id}:reply`, body, async tx => {
      await tx.$queryRaw`SELECT id FROM "SupportTicket" WHERE id=${id} FOR UPDATE`;
      const row = await tx.supportTicket.findFirst({ where: { AND: [{ id }, this.scope(user)] }, select: { status: true, assignedToId: true, createdAt: true, lastMessageAt: true } });
      if (!row) throw new NotFoundException();
      if (await tx.supportMessage.count({ where: { authorId: user.id, createdAt: { gt: new Date(Date.now() - 60_000) } } }) >= 20) throw new HttpException('Too many messages', 429);
      if (await tx.supportMessage.count({ where: { ticketId: id } }) >= 500) throw new ConflictException('Open a new request');
      if (!desk && row.status === 'RESOLVED' && row.lastMessageAt.valueOf() < Date.now() - 7 * 86400_000) throw new ConflictException('Open a new request');
      const now = new Date(), saved = await tx.supportMessage.create({ data: { ticketId: id, authorId: user.id, fromStaff: desk, internal, body: message, createdAt: now }, select: { id: true } });
      if (!internal) await tx.supportTicket.update({ where: { id }, data: { lastMessageAt: now, status: desk ? 'WAITING' : 'OPEN', version: { increment: 1 }, ...(desk ? { assignedToId: row.assignedToId ?? user.id } : { openerReadAt: now }) } });
      return { id: saved.id, ticketId: id };
    });
  }
  async change(user: Principal, rawId: string, key: unknown, body: unknown) {
    this.gate();
    const id = text(rawId, 'ticketId', 64), desk = isDesk(user), input = object(body, desk ? ['expectedVersion', 'status', 'assign'] : ['expectedVersion', 'status']), version = integer(input.expectedVersion, 'expectedVersion'), status = input.status as SupportStatus | undefined;
    if (status !== undefined && !(desk ? ['OPEN', 'RESOLVED'] : ['RESOLVED']).includes(status)) throw new BadRequestException('Invalid status');
    if (input.assign !== undefined && !['ME', 'NOBODY'].includes(String(input.assign))) throw new BadRequestException('Invalid assign');
    if (status === undefined && input.assign === undefined) throw new BadRequestException('No changes');
    return this.mutations.run(user, key, `support:${id}:change`, body, async tx => {
      const changed = await tx.supportTicket.updateMany({ where: { AND: [{ id, version }, this.scope(user)] }, data: { version: { increment: 1 }, ...(status ? { status } : {}), ...(input.assign ? { assignedToId: input.assign === 'ME' ? user.id : null } : {}) } });
      if (!changed.count) { if (await tx.supportTicket.findFirst({ where: { AND: [{ id }, this.scope(user)] }, select: { id: true } })) throw new ConflictException('Request changed; refresh'); throw new NotFoundException(); }
      if (desk) await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: status === 'RESOLVED' ? 'SUPPORT_RESOLVED' : 'SUPPORT_CHANGED', entityKind: 'SupportTicket', entityId: id } });
      return this.view(user, await tx.supportTicket.findUniqueOrThrow({ where: { id }, select: summary }));
    });
  }

  /** Found by the short number people read out, or by the exact phone of the caller. */
  async findOrders(user: Principal, query: unknown) {
    this.gate();
    const input = object(query, ['regionId', 'search']), regionId = await this.deskRegion(this.db, user, input.regionId), search = latinDigits(text(input.search, 'search', 40)).replace(/[\s#-]/g, '');
    const phone = searchedPhone(search, 10);
    let where: Prisma.OrderWhereInput;
    if (phone) where = { customer: { phone } };
    else if (/^[A-Za-z0-9]{6}$/.test(search)) where = { id: { in: (await this.db.$queryRaw<{ id: string }[]>`SELECT id FROM "Order" WHERE upper(right(id,6))=${search.toUpperCase()} AND "regionId"=${regionId} LIMIT 20`).map(row => row.id) } };
    else throw new BadRequestException('Use the 6-character order number or the full phone');
    await this.db.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'SUPPORT_ORDER_SEARCHED', entityKind: 'Region', entityId: regionId } });
    const rows = await this.db.order.findMany({ where: { AND: [{ regionId, status: { not: 'DRAFT' } }, where] }, orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, kind: true, ride: { select: { orderId: true } }, status: true, createdAt: true, customer: { select: { displayName: true } }, vendorOrders: { select: { id: true } } } });
    return { items: rows.map(row => ({ id: row.id, code: code(row.id), kind: kindOf(row), status: row.status, createdAt: row.createdAt, customerName: row.customer.displayName, shopCount: row.vendorOrders.length })) };
  }
  /** Enough to answer "where is my order?". No phone, address, position or payment evidence, and each look is recorded. */
  async order(user: Principal, rawId: string) {
    this.gate(); if (!isDesk(user)) throw new ForbiddenException();
    const id = text(rawId, 'orderId', 64), row = await this.db.order.findFirst({ where: { AND: [{ id }, { region: this.regions(user) }] }, select: { id: true, status: true, isSandbox: true, kind: true, fulfilment: true, regionId: true, createdAt: true, deliveryBy: true, ride: { select: { acceptedAt: true, rider: { select: { user: { select: { displayName: true } } } } } }, chosenVehicleType: true, productsTotalPiasters: true, deliveryFeePiasters: true, customer: { select: { displayName: true } },
      vendorOrders: { orderBy: { id: 'asc' }, select: { id: true, status: true, itemTotalPiasters: true, expectedReadyAt: true, branch: { select: { label: true, vendor: { select: { name: true } } } }, items: { select: { productNameSnapshot: true, qty: true, removedQty: true } } } },
      dispatchJob: { select: { state: true } }, dispatchAssignment: { select: { active: true, acceptedAt: true, route: { select: { rider: { select: { user: { select: { displayName: true } } } } } } } }, deliveryCompletion: { select: { occurredAt: true } },
      photos: deliveryPhotos, cancellations: { orderBy: { createdAt: 'desc' }, take: 1, select: { status: true, createdAt: true } }, supportTickets: { orderBy: { lastMessageAt: 'desc' }, take: 5, select: { id: true, status: true, topic: true } } } });
    if (!row) throw new NotFoundException();
    await this.db.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'SUPPORT_ORDER_VIEWED', entityKind: 'Order', entityId: id } });
    // Staff cancel a real shop order with api/live/orders/:id/cancel, also after a pickup (FIN-01).
    const canCancelLive = !row.isSandbox && row.kind === 'STORE' && !row.ride && isLiveRegion(row.regionId) && !endedOrderStatuses.some(status => status === row.status);
    // A ride names its Rider itself: its assignment stays behind when that Rider gives the ride back (rides.ts release).
    const taken = row.ride ?? (row.dispatchAssignment && { rider: row.dispatchAssignment.route.rider, acceptedAt: row.dispatchAssignment.acceptedAt });
    // A line keeps its first quantity as history; what the customer still gets is what was not taken off (item-removal.ts).
    const lines = (items: typeof row.vendorOrders[number]['items'], left: (item: typeof items[number]) => number) => items.filter(item => left(item) > 0).map(item => `${item.productNameSnapshot} × ${left(item)}`);
    const { goodsPiasters, isBilled } = billedView(row.status, row.vendorOrders);
    return { id, code: code(id), kind: kindOf(row), goodsPiasters, fulfilment: row.fulfilment, status: row.status, canCancelLive, createdAt: row.createdAt, deliveryBy: row.deliveryBy, deliveredAt: row.deliveryCompletion?.occurredAt ?? null, vehicleType: row.chosenVehicleType, productsTotalPiasters: row.productsTotalPiasters, deliveryFeePiasters: row.deliveryFeePiasters, customerName: row.customer.displayName,
      riderName: taken?.rider?.user.displayName ?? null, acceptedAt: taken?.acceptedAt ?? null, dispatchState: row.dispatchJob?.state ?? null, cancellation: row.cancellations[0] ?? null, deliveryPhotos: orderPhotoFacts(row.photos), tickets: row.supportTickets.map(ticket => ({ ...ticket, code: code(ticket.id) })),
      shops: row.vendorOrders.map(shop => ({ id: shop.id, name: shopPlace(shop.branch), status: shop.status, billed: isBilled(shop), itemTotalPiasters: shop.itemTotalPiasters, readyAt: shop.expectedReadyAt, items: lines(shop.items, item => item.qty - item.removedQty), removed: lines(shop.items, item => item.removedQty) })) };
  }
}

@Controller('api/support')
class SupportController {
  constructor(private readonly support: SupportService) {}
  @Post('tickets') open(@Req() r: AuthRequest, @Body() b: unknown) { return this.support.open(r.principal, r.headers['idempotency-key'], b); }
  @Get('tickets') mine(@Req() r: AuthRequest, @Query() q: unknown) { return this.support.mine(r.principal, q); }
  @Get('tickets/:id') read(@Req() r: AuthRequest, @Param('id') id: string) { return this.support.read(r.principal, id); }
  @Post('tickets/:id/messages') reply(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.support.reply(r.principal, id, r.headers['idempotency-key'], b); }
  @Patch('tickets/:id') change(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.support.change(r.principal, id, r.headers['idempotency-key'], b); }
  @Get('desk') desk(@Req() r: AuthRequest, @Query() q: unknown) { return this.support.desk(r.principal, q); }
  @Get('orders') findOrders(@Req() r: AuthRequest, @Query() q: unknown) { return this.support.findOrders(r.principal, q); }
  @Get('orders/:id') order(@Req() r: AuthRequest, @Param('id') id: string) { return this.support.order(r.principal, id); }
}
@Module({ controllers: [SupportController], providers: [SupportService, Mutations] })
export class SupportModule {}
