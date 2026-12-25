import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, GoneException, Get, Header, Injectable, Module, NotFoundException, Param, PayloadTooLargeException, Post, Query, Req, ServiceUnavailableException, StreamableFile, UnprocessableEntityException, UnsupportedMediaTypeException } from '@nestjs/common';
import { AnythingOrderStatus, CashLedgerAnswer, Prisma, UserRole } from '@prisma/client';
import { createHash } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import { AttemptLimit, AuthRequest, Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { assertOrderingOpen, currentCustomer } from '../commerce/access';
import { assertInsideRegion } from '../commerce/service-area';
import { cleanJpeg, maxImageBytes } from '../commerce/jpeg';
import { riderSelf, vehicle } from '../logistics/controls';
import { routableVehicle, vehicleOrder, vehiclesOnline } from '../logistics/region-vehicles';
import { RoadRouting } from '../logistics/routing';
import { metersBetween } from '../logistics/search-radius';
import { LogisticsModule } from '../logistics/logistics.module';
import { tariffPrice } from '../logistics/tariff-math';
import { riderReservedCash } from '../finance/rider-cash';
import { commissionDue } from '../cod/commission-due';
import { assertLiveRegion } from '../cod/live-config';
import { coordinate, integer, object, text } from '../validation';
import { requestOrigin } from '../request-context';
import { AnythingRules, assertAnythingRegion, receiptAnswerUntil, refusedGoods } from './anything-config';
import { assertSwitchedOn, regionsSwitchedOff, switchedOff } from '../management/region-services';
import { restrictedTerms } from './restricted';
import { anythingNoticeTitles } from './anything-notices';
import { anythingChatOpen } from '../chat/anything-chat';

/**
 * "اطلب أي حاجة" (order anything), docs/production/ANYTHING_ORDERS.md.
 *
 * 1. Quote: the customer writes up to 30 lines, optionally names and pins a shop, picks an address, a vehicle and the
 *    most the Rider may spend. The fee comes from the region's tariff over the road distance shop → address (or the
 *    owner's fixed distance when no shop is pinned). Nothing is promised yet (QUOTED).
 * 2. Confirm: the same fee, if the quote is still fresh and the tariff unchanged; the request is OPEN for Riders.
 * 3. A Rider of the region and vehicle accepts (first wins), within the Rider's cash limit. The Rider may give it
 *    back before buying, or ask the customer to raise the spending limit.
 * 4. Purchase: the Rider photographs the receipt and records its amount (never above the limit). The Rider's own cash
 *    went out: one ANYTHING_GOODS_PURCHASE row.
 * 5. Delivery: the Rider collects exactly the receipt amount and the fee. ANYTHING_GOODS_COLLECTION, the fee row and
 *    the commission accrual, the same kinds a real order uses. The customer may confirm or dispute.
 *
 * Cancellation: the customer stops a request until the goods are bought; after that it is a support request, as with
 * real orders (FIN-01). Staff may cancel at any open step; a request cancelled after purchase leaves the Rider's
 * purchase on the ledger for support to settle. D19 (12 December 2026): after support confirms the refusal the platform
 * pays the Rider back the receipt amount and the customer's new orders are paused (src/cod/money-gaps.ts).
 */

type Tx = Prisma.TransactionClient;
type Row = Prisma.AnythingOrderGetPayload<{ include: { rider: { include: { user: { select: { displayName: true } } } }; customer: { select: { displayName: true } }; receiptImage: { select: { bytesDeletedAt: true } }; refusal: { select: { id: true; createdAt: true; note: true } } } }>;
const staffRoles: UserRole[] = ['SUPPORT', 'ADMIN', 'SUPER_ADMIN'];
const adminRoles: UserRole[] = ['ADMIN', 'SUPER_ADMIN'];
const answers: CashLedgerAnswer[] = ['CONFIRMED', 'DISPUTED'];
const holding: AnythingOrderStatus[] = ['ACCEPTED', 'PURCHASED'];
const rideInHand = { stage: { in: ['ASSIGNED', 'ARRIVED', 'STARTED'] } } satisfies Prisma.RideWhereInput;
/** Told about one new request at a time: the nearest ones. The others find it on their list. */
const toldRiders = 50;
const include = { rider: { include: { user: { select: { displayName: true } } } }, customer: { select: { displayName: true } }, receiptImage: { select: { bytesDeletedAt: true } }, refusal: { select: { id: true, createdAt: true, note: true } } } as const;
const ledgerKey = (user: Principal, key: unknown, operation: string) => createHash('sha256').update(`${user.id}:${String(key)}:${operation}`).digest('hex');
const optionalText = (value: unknown, name: string, max: number) => value === undefined || value === null || value === '' ? null : text(value, name, max);
/** Why a step of the Rider is refused: 'This request is cancelled', 'This request is delivered'… The apps know these words. */
const notNow = (status: AnythingOrderStatus) => `This request is ${status.toLowerCase()}`;
const firstName = (name: string) => name.trim().split(/\s+/)[0];
const answerWindowOpen = (deliveredAt: Date | null, now = new Date()) => { const until = receiptAnswerUntil(deliveredAt); return !!until && now < until; };


interface Item { text: string; qty: number }
function items(value: unknown): Item[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 30) throw new BadRequestException('Write 1 to 30 lines');
  return value.map((line, i) => { const v = object(line, ['text', 'qty']); return { text: text(v.text, `items[${i}].text`, 200), qty: v.qty === undefined ? 1 : integer(v.qty, `items[${i}].qty`, 1) }; })
    .map(line => { if (line.qty > 99) throw new BadRequestException('Invalid qty'); return line; });
}
function money(value: unknown, name: string, min = 1, max = 100_000_000) {
  const n = integer(value, name);
  if (n < min || n > max) throw new BadRequestException(`Invalid ${name}`);
  return n;
}
/** Straight-line meters from a Rider to where the request starts, for lists and notices only (never for money). */
function crowMeters(rider: { latitude: Prisma.Decimal | null; longitude: Prisma.Decimal | null }, o: Pick<Row, 'storeLat' | 'storeLng' | 'destinationLat' | 'destinationLng'>) {
  if (rider.latitude === null || rider.longitude === null) return null;
  const start = o.storeLat === null ? { lat: Number(o.destinationLat), lng: Number(o.destinationLng) } : { lat: Number(o.storeLat), lng: Number(o.storeLng!) };
  return Math.round(metersBetween({ lat: Number(rider.latitude), lng: Number(rider.longitude) }, start));
}
async function readPicture(request: AsyncIterable<Buffer> & { headers: Record<string, string | string[] | undefined> }): Promise<Buffer> {
  if (request.headers['content-type'] !== 'image/jpeg') throw new UnsupportedMediaTypeException('Send one JPEG picture');
  const chunks: Buffer[] = []; let size = 0;
  for await (const chunk of request) { size += chunk.length; if (size > maxImageBytes) throw new PayloadTooLargeException('The picture is too large'); chunks.push(chunk); }
  return Buffer.concat(chunks);
}
async function staffRegion(tx: Tx, user: Principal, regionId: string, roles: UserRole[] = staffRoles) {
  if (!roles.includes(user.role)) throw new ForbiddenException();
  if (user.role === 'SUPER_ADMIN') return;
  if (!await tx.regionMembership.findFirst({ where: { userId: user.id, regionId, user: { isActive: true, role: user.role } } })) throw new NotFoundException();
}
const live = (o: { quoteExpiresAt: Date; status: AnythingOrderStatus }) => o.status !== 'QUOTED' || o.quoteExpiresAt > new Date();

/** The customer and the Rider read why a refused request ended, never support's note about it (older rows carry the note). */
function cancelReason(o: Row, audience: Audience) {
  if (!o.cancelReason?.startsWith(refusedGoods)) return o.cancelReason;
  return audience === 'staff' && o.refusal ? `${refusedGoods}: ${o.refusal.note}` : refusedGoods;
}
type Audience = 'customer' | 'rider' | 'staff';
/** What each party sees. The Rider sees earnings; the customer sees the Rider's first name only. `chatOn`: the region's chat switch (AnythingOrdersService.seen). */
function view(o: Row, audience: Audience, chatOn = false) {
  const lines = o.items as unknown as Item[];
  return {
    id: o.id, code: o.id.slice(-6).toUpperCase(), status: o.status, version: o.version, regionId: o.regionId,
    items: lines.map((line, index) => ({ ...line, unavailable: o.unavailableItems.includes(index) })),
    storeName: o.storeName, storeLat: o.storeLat === null ? null : Number(o.storeLat), storeLng: o.storeLng === null ? null : Number(o.storeLng), notes: o.notes,
    destinationText: o.destinationText, destinationLat: Number(o.destinationLat), destinationLng: Number(o.destinationLng),
    vehicleType: o.vehicleType, routeMeters: o.routeMeters, feePiasters: o.feePiasters, maxGoodsPiasters: o.maxGoodsPiasters,
    maxToPayPiasters: o.maxGoodsPiasters + o.feePiasters,
    requestedGoodsPiasters: o.requestedGoodsPiasters, requestedNote: o.requestedNote,
    receiptPiasters: o.receiptPiasters, hasReceiptImage: !!o.receiptImageId,
    // When the retention job cleared the photo (RETENTION_ANYTHING_RECEIPTS_DAYS); the amount and the ledger stay.
    receiptImageDeletedAt: o.receiptImage?.bytesDeletedAt ?? null,
    toPayPiasters: o.receiptPiasters === null ? null : o.receiptPiasters + o.feePiasters,
    quoteExpiresAt: o.quoteExpiresAt, createdAt: o.createdAt, confirmedAt: o.confirmedAt, acceptedAt: o.acceptedAt, purchasedAt: o.purchasedAt, deliveredAt: o.deliveredAt,
    cancelledAt: o.cancelledAt, cancelReason: cancelReason(o, audience), cancelledBy: o.cancelledBy, receiptAnswer: o.receiptAnswer,
    // The last moment the customer may confirm or dispute the receipt (receiptAnswerDays after delivery).
    receiptAnswerUntil: receiptAnswerUntil(o.deliveredAt),
    // The customer ↔ Rider conversation (docs/production/CHAT.md): open from acceptance until a day after the end.
    canChat: chatOn && audience !== 'staff' && anythingChatOpen(o),
    // D19: support confirmed the customer refused the bought goods (money-gaps.ts); the Rider is paid back by finance.
    refusedAt: o.refusal?.createdAt ?? null,
    ...(audience === 'staff' ? { canConfirmRefusal: !o.refusal && o.receiptPiasters !== null && (o.status === 'PURCHASED' || (o.status === 'CANCELLED' && o.purchasedAt !== null)) } : {}),
    rider: o.rider ? { name: audience === 'customer' ? firstName(o.rider.user.displayName) : o.rider.user.displayName, vehicleType: o.rider.vehicleType, ...(audience === 'staff' ? { id: o.rider.id } : {}) } : null,
    ...(audience === 'customer' ? {
      canCancel: ['QUOTED', 'OPEN', 'ACCEPTED'].includes(o.status), needsSupportToCancel: o.status === 'PURCHASED',
      canAnswerBudget: o.status === 'ACCEPTED' && o.requestedGoodsPiasters !== null, canAnswerReceipt: o.status === 'DELIVERED' && !o.receiptAnswer && answerWindowOpen(o.deliveredAt),
    } : { customerName: audience === 'rider' ? firstName(o.customer.displayName) : o.customer.displayName, commissionPiasters: o.commissionPiasters, earningsPiasters: o.feePiasters - o.commissionPiasters }),
  };
}

@Injectable()
export class AnythingOrdersService {
  private readonly quotes = new AttemptLimit('anything:quote', 10, 'Quote rate limit; retry later', 429);
  private readonly uploads = new AttemptLimit('anything:receipt', 20, 'Too many pictures; try again later', 429, 3600);
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations, private readonly routing: RoadRouting) {}

  // ---- Shared ------------------------------------------------------------------------------------------------------

  /** A party's view, with the chat closed while staff keep it off in the request's region (REGION_ROLLOUT.md). */
  private async seen(db: Tx | PrismaService, o: Row, audience: 'customer' | 'rider') {
    return view(o, audience, !await switchedOff(db, o.regionId, 'CHAT'));
  }
  private async locked(tx: Tx, id: string) {
    await tx.$queryRaw`SELECT id FROM "AnythingOrder" WHERE id = ${id} FOR UPDATE`;
    const row = await tx.anythingOrder.findUnique({ where: { id }, include });
    if (!row) throw new NotFoundException();
    return row;
  }
  private async customerOrder(tx: Tx, user: Principal, id: string) {
    await currentCustomer(tx, user);
    const row = await this.locked(tx, id);
    if (row.customerId !== user.id || !live(row)) throw new NotFoundException();
    return row;
  }
  private async riderOrder(tx: Tx, user: Principal, id: string, status: AnythingOrderStatus[]) {
    const rider = await riderSelf(tx, user);
    const row = await this.locked(tx, id);
    if (row.riderId !== rider.id) throw new NotFoundException();
    if (!status.includes(row.status)) throw new ConflictException(notNow(row.status));
    return { rider, row };
  }
  private event(tx: Tx, user: Principal, orderId: string, kind: string, detail?: Prisma.InputJsonObject) {
    return tx.anythingOrderEvent.create({ data: { anythingOrderId: orderId, kind, actorId: user.id, actorRole: user.role, ...(detail ? { detail } : {}) } });
  }
  private audit(tx: Tx, user: Principal, action: string, orderId: string, detail: Prisma.InputJsonObject) {
    return tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action, entityKind: 'AnythingOrder', entityId: orderId, detailJson: detail } });
  }
  /** Notices for the customer and/or the Rider holding the request; pushed by the dispatch worker. */
  private async notify(tx: Tx, row: { id: string; customerId: string; riderId: string | null }, kind: keyof typeof anythingNoticeTitles, event: string, to: ('customer' | 'rider')[]) {
    const ids: string[] = [];
    if (to.includes('customer')) ids.push(row.customerId);
    if (to.includes('rider') && row.riderId) { const r = await tx.rider.findUnique({ where: { id: row.riderId }, select: { userId: true } }); if (r) ids.push(r.userId); }
    if (ids.length) await tx.anythingOrderNotice.createMany({ data: ids.map(recipientId => ({ anythingOrderId: row.id, recipientId, kind, messageId: `${event}:${recipientId}` })), skipDuplicates: true });
  }
  private async currentTariff(tx: Tx, regionId: string, kind: Prisma.PricingRuleWhereInput['vehicleType']) {
    const now = new Date();
    return tx.pricingRule.findFirst({ where: { regionId, vehicleType: kind, effectiveFrom: { lte: now }, OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }] }, orderBy: { version: 'desc' } });
  }
  /** A Rider who may hold one more request: active, online, same region and vehicle, nothing overdue, cash room left. */
  private async eligible(tx: Tx, rider: { id: string; status: string; online: boolean; regionId: string; vehicleType: string; cashLimitPiasters: number | null }, row: Row) {
    if (rider.status !== 'ACTIVE' || !rider.online) throw new ConflictException('Go online to take requests');
    if (rider.regionId !== row.regionId || rider.vehicleType !== row.vehicleType) throw new ConflictException('This request needs another region or vehicle');
    if (await tx.anythingOrder.count({ where: { riderId: rider.id, status: { in: holding } } })) throw new ConflictException('Finish your current order-anything request first');
    // The other way round is in rides.ts: a ride is offered only to a Rider who carries nothing.
    if (await tx.ride.count({ where: { riderId: rider.id, ...rideInHand } })) throw new ConflictException('Finish the ride you are on first');
    if ((await commissionDue(tx, rider.id)).overdue) throw new ConflictException('Commission overdue');
    const policy = await tx.vehiclePolicy.findUnique({ where: { regionId_vehicleType: { regionId: row.regionId, vehicleType: row.vehicleType } } });
    if (!policy) throw new ServiceUnavailableException('Vehicle policy required');
    if (row.maxGoodsPiasters > await this.cashRoom(tx, rider, policy)) throw new ConflictException('Cash exposure limit');
  }
  /** How much more of their own cash a Rider may put into goods: the lower of the two limits, less what their orders hold. */
  private async cashRoom(tx: Tx, rider: { id: string; cashLimitPiasters: number | null }, policy: { maxCashPiasters: number }) {
    const route = await tx.dispatchRoute.findUnique({ where: { riderId: rider.id }, select: { assignments: { where: { active: true }, select: { order: { select: { id: true, productsTotalPiasters: true, vendorOrders: { select: { status: true, itemTotalPiasters: true } } } } } } } });
    const reserved = await riderReservedCash(tx, rider.id, route?.assignments.map(a => a.order) ?? []);
    return Math.min(policy.maxCashPiasters, rider.cashLimitPiasters ?? policy.maxCashPiasters) - reserved;
  }
  /** Tells the Riders who could take a request that opened, nearest first: like any other offer. The same rules as {@link eligible}. */
  private async offer(tx: Tx, row: Row) {
    const policy = await tx.vehiclePolicy.findUnique({ where: { regionId_vehicleType: { regionId: row.regionId, vehicleType: row.vehicleType } }, select: { locationMaxAgeSeconds: true, maxCashPiasters: true } });
    if (!policy) return;
    const riders = await tx.rider.findMany({ where: { regionId: row.regionId, vehicleType: row.vehicleType, status: 'ACTIVE', online: true, locationConsentAt: { not: null }, latitude: { not: null }, longitude: { not: null }, locationAt: { gte: new Date(Date.now() - policy.locationMaxAgeSeconds * 1000) },
      id: { notIn: await this.refusers(tx, row.id) }, user: { isActive: true, role: 'RIDER' }, anythingOrders: { none: { status: { in: holding } } }, rides: { none: rideInHand } }, select: { id: true, userId: true, cashLimitPiasters: true, latitude: true, longitude: true } });
    const near: typeof riders = [];
    for (const r of riders.map(r => ({ r, meters: crowMeters(r, row) ?? 0 })).sort((a, b) => a.meters - b.meters).map(x => x.r)) {
      if (near.length === toldRiders) break;
      if (row.maxGoodsPiasters > Math.min(policy.maxCashPiasters, r.cashLimitPiasters ?? policy.maxCashPiasters)) continue;
      if (await this.canPay(tx, r, policy, row.maxGoodsPiasters)) near.push(r);
    }
    if (near.length) await tx.anythingOrderNotice.createMany({ data: near.map(r => ({ anythingOrderId: row.id, recipientId: r.userId, kind: 'ANYTHING_OFFER', messageId: `offer:${row.id}:${row.version}:${r.userId}` })), skipDuplicates: true });
  }
  /** Nothing overdue and cash room for the goods. A Rider whose money needs a review first cannot take it either, and that is not the customer's problem. */
  private async canPay(tx: Tx, rider: { id: string; cashLimitPiasters: number | null }, policy: { maxCashPiasters: number }, goodsPiasters: number) {
    try { return !(await commissionDue(tx, rider.id)).overdue && goodsPiasters <= await this.cashRoom(tx, rider, policy); }
    catch (error) { if (error instanceof ConflictException) return false; throw error; }
  }
  /** The request is no longer open: a notice about it that did not ring yet stays quiet. */
  private closeOffer(tx: Tx, id: string) {
    return tx.anythingOrderNotice.updateMany({ where: { anythingOrderId: id, kind: 'ANYTHING_OFFER', readAt: null }, data: { readAt: new Date() } });
  }
  /** The Riders who said no to a request or gave it back: it is not offered to them again. */
  private async refusers(tx: Tx, id: string) {
    const actors = await tx.anythingOrderEvent.findMany({ where: { anythingOrderId: id, kind: { in: ['DECLINED', 'RELEASED'] } }, distinct: ['actorId'], select: { actorId: true } });
    return (await tx.rider.findMany({ where: { userId: { in: actors.map(a => a.actorId) } }, select: { id: true } })).map(r => r.id);
  }

  // ---- Customer ----------------------------------------------------------------------------------------------------

  /** Whether order-anything is open in a region, for the app to show the screen or the shop list. */
  async regionStatus(rawRegionId: string) {
    const regionId = text(rawRegionId, 'regionId', 64);
    let rules: AnythingRules;
    const closed = { regionId, available: false, paused: false, maxGoodsPiasters: null, pinRequired: true, vehicles: [], onlineVehicles: [] };
    try { rules = assertAnythingRegion(regionId); } catch { return closed; }
    if (await switchedOff(this.db, regionId, 'ANYTHING_ORDERS')) return closed;
    const region = await this.db.region.findUnique({ where: { id: regionId }, select: { livePausedAt: true, isActive: true } });
    const now = new Date();
    const policies = await this.db.vehiclePolicy.findMany({ where: { regionId }, select: { vehicleType: true, maxCashPiasters: true } });
    const tariffs = await this.db.pricingRule.findMany({ where: { regionId, effectiveFrom: { lte: now }, OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }] }, select: { vehicleType: true } });
    const priced = new Set(tariffs.map(t => t.vehicleType));
    const routable = routableVehicle();
    const vehicles = policies.filter(p => priced.has(p.vehicleType) && routable(p.vehicleType)).sort((a, b) => vehicleOrder.indexOf(a.vehicleType) - vehicleOrder.indexOf(b.vehicleType)).map(p => ({ vehicleType: p.vehicleType, maxGoodsPiasters: Math.min(p.maxCashPiasters, rules.maxGoodsPiasters) }));
    return { regionId, available: !!region?.isActive && vehicles.length > 0, paused: !!region?.livePausedAt, maxGoodsPiasters: rules.maxGoodsPiasters, pinRequired: rules.unpinnedMeters === null, vehicles, onlineVehicles: await vehiclesOnline(this.db, regionId) };
  }

  async quote(user: Principal, key: unknown, body: unknown) {
    await currentCustomer(this.db, user);
    const input = object(body, ['regionId', 'items', 'storeName', 'storeLat', 'storeLng', 'notes', 'destinationText', 'destinationLat', 'destinationLng', 'vehicleType', 'maxGoodsPiasters', 'locationConsent']);
    if (input.locationConsent !== true) throw new ConflictException('Customer location consent required');
    const regionId = text(input.regionId, 'regionId', 64), lines = items(input.items), kind = vehicle(input.vehicleType);
    const storeName = optionalText(input.storeName, 'storeName', 120), notes = optionalText(input.notes, 'notes', 500);
    const destination = { text: text(input.destinationText, 'destinationText', 500), lat: coordinate(input.destinationLat, 'destinationLat', 90), lng: coordinate(input.destinationLng, 'destinationLng', 180) };
    if ((input.storeLat === undefined || input.storeLat === null) !== (input.storeLng === undefined || input.storeLng === null)) throw new BadRequestException('Give both storeLat and storeLng, or neither');
    const store = input.storeLat === undefined || input.storeLat === null ? null : { lat: coordinate(input.storeLat, 'storeLat', 90), lng: coordinate(input.storeLng, 'storeLng', 180) };
    const terms = restrictedTerms([...lines.map(l => l.text), storeName ?? '', notes ?? '']);
    if (terms.length) throw new UnprocessableEntityException({ statusCode: 422, message: 'This request names goods Tayarak does not buy', terms });
    const rules = assertAnythingRegion(regionId);
    await assertSwitchedOn(this.db, regionId, 'ANYTHING_ORDERS', 'Order anything is not open in this region');
    const maxGoods = money(input.maxGoodsPiasters, 'maxGoodsPiasters', 100, rules.maxGoodsPiasters);
    if (!store && rules.unpinnedMeters === null) throw new BadRequestException('Pin the shop on the map');
    const replay = await this.mutations.replay(user, key, 'anything:quote', body);
    if (replay) return replay;
    await this.quotes.hit(this.db, user.id);
    const region = await this.db.region.findUnique({ where: { id: regionId }, select: { isActive: true, livePausedAt: true } });
    if (!region?.isActive) throw new NotFoundException();
    if (region.livePausedAt) throw new ServiceUnavailableException('New orders are paused in this region');
    await assertInsideRegion(this.db, regionId, destination.lat, destination.lng);
    if (store) await assertInsideRegion(this.db, regionId, store.lat, store.lng);
    const policy = await this.db.vehiclePolicy.findUnique({ where: { regionId_vehicleType: { regionId, vehicleType: kind } } });
    const tariff = await this.currentTariff(this.db, regionId, kind);
    if (!policy || !tariff) throw new ServiceUnavailableException('Vehicle policy and approved tariff required');
    if (maxGoods > policy.maxCashPiasters) throw new ConflictException('Cash-exposure limit exceeded for this vehicle');
    let meters: number, provider: string;
    if (store) { const road = await this.routing.matrix([store, destination], kind); meters = road.meters[0][1]; provider = road.provider; }
    else { meters = rules.unpinnedMeters!; provider = 'UNPINNED_FIXED_DISTANCE'; }
    const { fee, commission } = tariffPrice(tariff, meters, 1);
    if (fee + maxGoods > rules.live.maxOrderPiasters) throw new ConflictException('The spending limit and the fee exceed the most one order may cost');
    const expires = new Date(Date.now() + policy.quoteTtlSeconds * 1000);
    return this.mutations.run(user, key, 'anything:quote', body, async tx => {
      await currentCustomer(tx, user);
      const row = await tx.anythingOrder.create({ data: { customerId: user.id, regionId, items: lines as unknown as Prisma.InputJsonArray, storeName, storeLat: store?.lat ?? null, storeLng: store?.lng ?? null, notes,
        destinationText: destination.text, destinationLat: destination.lat, destinationLng: destination.lng, vehicleType: kind, routeMeters: meters, routeProvider: provider,
        feePiasters: fee, commissionBps: tariff.commissionBps, commissionPiasters: commission, tariffId: tariff.id, tariffVersion: tariff.version, policyVersion: policy.version,
        maxGoodsPiasters: maxGoods, quoteExpiresAt: expires }, include });
      await this.event(tx, user, row.id, 'QUOTED', { feePiasters: fee, routeMeters: meters, provider });
      return this.seen(tx, row, 'customer');
    });
  }

  async confirm(user: Principal, id: string, key: unknown, body: unknown) {
    const input = object(body, ['expectedVersion', 'restrictedConsent']), expectedVersion = integer(input.expectedVersion, 'expectedVersion');
    if (input.restrictedConsent !== true) throw new BadRequestException('Confirm the request has no forbidden goods');
    return this.mutations.run(user, key, `anything:${id}:confirm`, body, async tx => {
      const row = await this.customerOrder(tx, user, id);
      if (row.status !== 'QUOTED' || row.version !== expectedVersion) throw new ConflictException('Invalid or stale request');
      if (row.quoteExpiresAt <= new Date()) throw new ConflictException('The price expired; quote again');
      const rules = assertAnythingRegion(row.regionId);
      await assertOrderingOpen(tx, user.id);
      await assertSwitchedOn(tx, row.regionId, 'ANYTHING_ORDERS', 'Order anything is not open in this region');
      const region = await tx.region.findUniqueOrThrow({ where: { id: row.regionId }, select: { livePausedAt: true } });
      if (region.livePausedAt) throw new ServiceUnavailableException('New orders are paused in this region');
      const policy = await tx.vehiclePolicy.findUnique({ where: { regionId_vehicleType: { regionId: row.regionId, vehicleType: row.vehicleType } } });
      const tariff = await this.currentTariff(tx, row.regionId, row.vehicleType);
      if (policy?.version !== row.policyVersion || tariff?.id !== row.tariffId || tariff.version !== row.tariffVersion) throw new ConflictException('The price changed; quote again');
      if (row.maxGoodsPiasters > rules.maxGoodsPiasters || row.maxGoodsPiasters + row.feePiasters > rules.live.maxOrderPiasters) throw new ConflictException('The spending limit is above what is allowed now');
      const open = await tx.anythingOrder.count({ where: { customerId: user.id, status: { in: ['OPEN', 'ACCEPTED', 'PURCHASED'] } } });
      if (open >= rules.live.maxOpenOrders) throw new ConflictException('Too many open requests');
      const now = new Date();
      const updated = await tx.anythingOrder.update({ where: { id }, data: { status: 'OPEN', confirmedAt: now, restrictedConsentAt: now, version: { increment: 1 } }, include });
      await this.event(tx, user, id, 'CONFIRMED');
      await this.audit(tx, user, 'ANYTHING_ORDER_CONFIRMED', id, { feePiasters: row.feePiasters, maxGoodsPiasters: row.maxGoodsPiasters });
      await this.offer(tx, updated);
      return this.seen(tx, updated, 'customer');
    });
  }

  async customerOrders(user: Principal) {
    await currentCustomer(this.db, user);
    const rows = await this.db.anythingOrder.findMany({ where: { customerId: user.id, NOT: { status: 'QUOTED', quoteExpiresAt: { lte: new Date() } } }, orderBy: { createdAt: 'desc' }, take: 50, include });
    const chatOff = await regionsSwitchedOff(this.db, 'CHAT');
    return rows.map(o => view(o, 'customer', !chatOff.has(o.regionId)));
  }

  /** The customer, the Rider holding it (or any eligible Rider while it is OPEN), or regional staff. */
  async detail(user: Principal, id: string) {
    const row = await this.db.anythingOrder.findUnique({ where: { id }, include });
    if (!row) throw new NotFoundException();
    if (user.role === 'CUSTOMER') { await currentCustomer(this.db, user); if (row.customerId !== user.id || !live(row)) throw new NotFoundException(); return this.seen(this.db, row, 'customer'); }
    if (user.role === 'RIDER') {
      const rider = await riderSelf(this.db, user);
      if (row.riderId !== rider.id && !(row.status === 'OPEN' && row.regionId === rider.regionId && row.vehicleType === rider.vehicleType)) throw new NotFoundException();
      return this.seen(this.db, row, 'rider');
    }
    await staffRegion(this.db, user, row.regionId);
    return { ...view(row, 'staff'), events: await this.db.anythingOrderEvent.findMany({ where: { anythingOrderId: id }, orderBy: { createdAt: 'asc' }, select: { kind: true, actorRole: true, detail: true, createdAt: true } }) };
  }

  async receiptImage(user: Principal, id: string) {
    const row = await this.db.anythingOrder.findUnique({ where: { id }, select: { customerId: true, riderId: true, regionId: true, receiptImageId: true, status: true, quoteExpiresAt: true } });
    if (!row) throw new NotFoundException();
    let imageId = row.receiptImageId;
    if (user.role === 'CUSTOMER') { await currentCustomer(this.db, user); if (row.customerId !== user.id) throw new NotFoundException(); }
    else if (user.role === 'RIDER') {
      const rider = await riderSelf(this.db, user);
      if (row.riderId !== rider.id) throw new NotFoundException();
      imageId ??= (await this.db.anythingReceiptImage.findFirst({ where: { anythingOrderId: id, uploadedById: user.id }, orderBy: { uploadedAt: 'desc' }, select: { id: true } }))?.id ?? null;
    } else await staffRegion(this.db, user, row.regionId);
    if (!imageId) throw new NotFoundException();
    const image = await this.db.anythingReceiptImage.findUniqueOrThrow({ where: { id: imageId }, select: { bytes: true } });
    // Cleared by the retention job once the request had long finished: the amount and the ledger stay, the picture does not.
    if (!image.bytes) throw new GoneException('This photo was deleted when its keeping period ended');
    return new StreamableFile(Buffer.from(image.bytes), { type: 'image/jpeg' });
  }

  /** Customer until the goods are bought (after that: a support request), or regional staff at any open step. */
  async cancel(user: Principal, id: string, key: unknown, body: unknown) {
    const input = object(body, ['reason']), reason = text(input.reason, 'reason', 500);
    return this.mutations.run(user, key, `anything:${id}:cancel`, body, async tx => {
      const row = user.role === 'CUSTOMER' ? await this.customerOrder(tx, user, id) : await this.locked(tx, id);
      if (user.role !== 'CUSTOMER') await staffRegion(tx, user, row.regionId);
      if (!['QUOTED', 'OPEN', 'ACCEPTED', 'PURCHASED'].includes(row.status)) throw new ConflictException('This request is already finished');
      if (user.role === 'CUSTOMER' && row.status === 'PURCHASED') {
        const now = new Date(), marker = `Order anything ${row.id}`;
        const open = await tx.supportTicket.findFirst({ where: { openedById: user.id, topic: 'DELIVERY', status: { not: 'RESOLVED' }, messages: { some: { body: { startsWith: marker } } } }, select: { id: true } });
        const supportTicketId = open?.id ?? (await tx.supportTicket.create({ data: { regionId: row.regionId, openedById: user.id, topic: 'DELIVERY', createdAt: now, lastMessageAt: now, openerReadAt: now, messages: { create: { authorId: user.id, fromStaff: false, body: `${marker}: cancellation requested after purchase: ${reason}` } } }, select: { id: true } })).id;
        await this.event(tx, user, id, 'CANCELLATION_AFTER_PURCHASE_REQUESTED', { reason, supportTicketId });
        return { id, status: row.status, needsSupport: true, supportTicketId };
      }
      const updated = await tx.anythingOrder.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: reason, cancelledBy: user.role === 'CUSTOMER' ? 'CUSTOMER' : 'STAFF', requestedGoodsPiasters: null, requestedNote: null, version: { increment: 1 } }, include });
      await this.event(tx, user, id, 'CANCELLED', { reason, from: row.status });
      await this.closeOffer(tx, id);
      // After a purchase the Rider holds the goods: support reviews and confirms a refusal (D19, money-gaps.ts), which pays
      // the Rider back and pauses the customer's new orders. Cancelling alone moves no money.
      await this.audit(tx, user, 'ANYTHING_ORDER_CANCELLED', id, { reason, from: row.status, riderHoldsBoughtGoods: row.status === 'PURCHASED' });
      if (row.status !== 'QUOTED') await this.notify(tx, row, 'ANYTHING_CANCELLED', `cancel:${id}`, user.role === 'CUSTOMER' ? ['rider'] : ['customer', 'rider']);
      return { id, status: updated.status, needsSupport: false };
    });
  }

  /** The customer answers the Rider's request to spend more. */
  async answerBudget(user: Principal, id: string, key: unknown, body: unknown) {
    const input = object(body, ['approve']);
    if (typeof input.approve !== 'boolean') throw new BadRequestException('approve must be true or false');
    return this.mutations.run(user, key, `anything:${id}:budget-answer`, body, async tx => {
      const row = await this.customerOrder(tx, user, id);
      if (row.status !== 'ACCEPTED' || row.requestedGoodsPiasters === null) throw new ConflictException('Nothing to answer');
      const requested = row.requestedGoodsPiasters;
      if (input.approve) {
        const rules = assertAnythingRegion(row.regionId);
        if (requested > rules.maxGoodsPiasters || requested + row.feePiasters > rules.live.maxOrderPiasters) throw new ConflictException('That amount is above what one request may cost');
        const rider = await tx.rider.findUniqueOrThrow({ where: { id: row.riderId! } });
        const policy = await tx.vehiclePolicy.findUniqueOrThrow({ where: { regionId_vehicleType: { regionId: row.regionId, vehicleType: row.vehicleType } } });
        const route = await tx.dispatchRoute.findUnique({ where: { riderId: rider.id }, select: { assignments: { where: { active: true }, select: { order: { select: { id: true, productsTotalPiasters: true, vendorOrders: { select: { status: true, itemTotalPiasters: true } } } } } } } });
        const reserved = await riderReservedCash(tx, rider.id, route?.assignments.map(a => a.order) ?? []);
        if (reserved - row.maxGoodsPiasters + requested > Math.min(policy.maxCashPiasters, rider.cashLimitPiasters ?? policy.maxCashPiasters)) throw new ConflictException('The Rider cannot carry that much cash');
      }
      const updated = await tx.anythingOrder.update({ where: { id }, data: { ...(input.approve ? { maxGoodsPiasters: requested } : {}), requestedGoodsPiasters: null, requestedNote: null, version: { increment: 1 } }, include });
      await this.event(tx, user, id, input.approve ? 'BUDGET_APPROVED' : 'BUDGET_REFUSED', { requestedGoodsPiasters: requested });
      await this.notify(tx, row, 'ANYTHING_BUDGET_ANSWERED', `budget-answer:${id}:${row.version}`, ['rider']);
      return this.seen(tx, updated, 'customer');
    });
  }

  /** The customer confirms receiving the goods, or disputes them; a dispute opens a support request. */
  async receipt(user: Principal, id: string, key: unknown, body: unknown) {
    const input = object(body, ['answer', 'note']), answer = input.answer as CashLedgerAnswer, note = optionalText(input.note, 'note', 2000);
    if (!answers.includes(answer)) throw new BadRequestException('Invalid answer');
    if (answer === 'DISPUTED' && !note) throw new BadRequestException('Say what went wrong');
    return this.mutations.run(user, key, `anything:${id}:receipt`, body, async tx => {
      const row = await this.customerOrder(tx, user, id);
      if (row.status !== 'DELIVERED' || row.receiptAnswer) throw new ConflictException('Only a delivered request is confirmed or disputed, once');
      // After the window the receipt counts as accepted; the photo may then be cleared by retention.
      if (!answerWindowOpen(row.deliveredAt)) throw new ConflictException('The time to confirm or dispute this delivery has passed; contact support');
      let ticketId: string | null = null;
      if (answer === 'DISPUTED') {
        const now = new Date();
        ticketId = (await tx.supportTicket.create({ data: { regionId: row.regionId, openedById: user.id, topic: 'ITEMS', createdAt: now, lastMessageAt: now, openerReadAt: now, messages: { create: { authorId: user.id, fromStaff: false, body: `Order anything ${row.id}: ${note}`, createdAt: now } } } })).id;
      }
      await tx.anythingOrder.update({ where: { id }, data: { receiptAnswer: answer, ...(answer === 'DISPUTED' ? { status: 'DISPUTED' } : {}), version: { increment: 1 } } });
      await this.event(tx, user, id, answer === 'CONFIRMED' ? 'RECEIPT_CONFIRMED' : 'RECEIPT_DISPUTED', { note, ticketId });
      return { id, answer, ticketId };
    });
  }

  // ---- Rider -------------------------------------------------------------------------------------------------------

  /**
   * The requests offered to the Rider now, nearest first, and the Rider's own. Only what they could accept: nothing
   * while they hold a request or a ride or are behind on commission, none above the cash they may still carry, and none
   * they said no to or gave back.
   */
  async riderBoard(user: Principal) {
    const rider = await riderSelf(this.db, user);
    const mine = await this.db.anythingOrder.findMany({ where: { riderId: rider.id, status: { in: holding } }, orderBy: { acceptedAt: 'asc' }, include });
    let open: Row[] = [], reason: string | null = null;
    let closed = false;
    try { assertAnythingRegion(rider.regionId); } catch { closed = true; }
    if (closed) reason = 'CLOSED';
    else if (rider.status !== 'ACTIVE' || !rider.online) reason = 'OFFLINE';
    else if (!mine.length) open = await this.offered(rider);
    const chatOff = await regionsSwitchedOff(this.db, 'CHAT');
    return {
      reason,
      mine: mine.map(o => view(o, 'rider', !chatOff.has(o.regionId))),
      open: open.map(o => ({ ...view(o, 'rider'), distanceMeters: crowMeters(rider, o) })).sort((a, b) => (a.distanceMeters ?? 0) - (b.distanceMeters ?? 0)),
    };
  }

  private async offered(rider: { id: string; userId: string; regionId: string; vehicleType: Row['vehicleType']; cashLimitPiasters: number | null }) {
    const where = { regionId: rider.regionId, vehicleType: rider.vehicleType, status: 'OPEN', events: { none: { actorId: rider.userId, kind: { in: ['DECLINED', 'RELEASED'] } } } } satisfies Prisma.AnythingOrderWhereInput;
    if (!await this.db.anythingOrder.count({ where }) || await this.db.ride.count({ where: { riderId: rider.id, ...rideInHand } })) return [];
    const policy = await this.db.vehiclePolicy.findUnique({ where: { regionId_vehicleType: { regionId: rider.regionId, vehicleType: rider.vehicleType } } });
    if (!policy || (await commissionDue(this.db, rider.id)).overdue) return [];
    const room = await this.cashRoom(this.db, rider, policy);
    // What is above their cash room takes no place among the thirty.
    return this.db.anythingOrder.findMany({ where: { ...where, maxGoodsPiasters: { lte: room } }, orderBy: { confirmedAt: 'asc' }, take: 30, include });
  }

  /** «مش هقدر»: the request leaves this Rider's list and stays open for the others. Saying it again changes nothing. */
  async decline(user: Principal, id: string, key: unknown, body: unknown) {
    object(body, []);
    return this.mutations.run(user, key, `anything:${id}:decline`, body, async tx => {
      const rider = await riderSelf(tx, user), row = await this.locked(tx, id);
      if (row.regionId !== rider.regionId || row.vehicleType !== rider.vehicleType || row.status === 'QUOTED') throw new NotFoundException();
      if (row.riderId === rider.id && holding.includes(row.status)) throw new ConflictException('This request is already yours; give it back instead');
      // Someone else has it or it ended: gone from the list either way.
      if (row.status === 'OPEN' && !await tx.anythingOrderEvent.count({ where: { anythingOrderId: id, actorId: user.id, kind: 'DECLINED' } })) await this.event(tx, user, id, 'DECLINED', { riderId: rider.id });
      await tx.anythingOrderNotice.updateMany({ where: { anythingOrderId: id, recipientId: user.id, kind: 'ANYTHING_OFFER', readAt: null }, data: { readAt: new Date() } });
      return { id, declined: true };
    });
  }

  async accept(user: Principal, id: string, key: unknown, body: unknown) {
    const input = object(body, ['expectedVersion']), expectedVersion = integer(input.expectedVersion, 'expectedVersion');
    return this.mutations.run(user, key, `anything:${id}:accept`, body, async tx => {
      const rider = await riderSelf(tx, user);
      await tx.$queryRaw`SELECT id FROM "Rider" WHERE id = ${rider.id} FOR UPDATE`;
      const row = await this.locked(tx, id);
      // Pressed again after the first answer was lost: the request is already this Rider's, so the answer is the same.
      if (row.riderId === rider.id && holding.includes(row.status)) return this.seen(tx, row, 'rider');
      if (row.status !== 'OPEN' || row.version !== expectedVersion) throw new ConflictException('Another Rider took this request, or it changed');
      assertAnythingRegion(row.regionId);
      await this.eligible(tx, rider, row);
      const updated = await tx.anythingOrder.update({ where: { id }, data: { status: 'ACCEPTED', riderId: rider.id, acceptedAt: new Date(), version: { increment: 1 } }, include });
      await this.event(tx, user, id, 'ACCEPTED', { riderId: rider.id });
      await this.closeOffer(tx, id);
      await this.notify(tx, updated, 'ANYTHING_ACCEPTED', `accept:${id}:${updated.version}`, ['customer']);
      return this.seen(tx, updated, 'rider');
    });
  }

  /** The Rider gives the request back before buying; it is OPEN again for others. */
  async release(user: Principal, id: string, key: unknown, body: unknown) {
    const input = object(body, ['reason']), reason = text(input.reason, 'reason', 500);
    return this.mutations.run(user, key, `anything:${id}:release`, body, async tx => {
      const { row } = await this.riderOrder(tx, user, id, ['ACCEPTED']);
      const updated = await tx.anythingOrder.update({ where: { id }, data: { status: 'OPEN', riderId: null, acceptedAt: null, requestedGoodsPiasters: null, requestedNote: null, version: { increment: 1 } }, include });
      await this.event(tx, user, id, 'RELEASED', { reason });
      await this.offer(tx, updated);
      await this.notify(tx, row, 'ANYTHING_RELEASED', `release:${id}:${row.version}`, ['customer']);
      return this.seen(tx, updated, 'rider');
    });
  }

  async requestBudget(user: Principal, id: string, key: unknown, body: unknown) {
    const input = object(body, ['amountPiasters', 'note']), note = optionalText(input.note, 'note', 300);
    return this.mutations.run(user, key, `anything:${id}:budget-request`, body, async tx => {
      const { row } = await this.riderOrder(tx, user, id, ['ACCEPTED']);
      const rules = assertAnythingRegion(row.regionId);
      const amount = money(input.amountPiasters, 'amountPiasters', row.maxGoodsPiasters + 1, rules.maxGoodsPiasters);
      if (row.requestedGoodsPiasters !== null) throw new ConflictException('Wait for the customer to answer');
      const updated = await tx.anythingOrder.update({ where: { id }, data: { requestedGoodsPiasters: amount, requestedNote: note, version: { increment: 1 } }, include });
      await this.event(tx, user, id, 'BUDGET_REQUESTED', { amountPiasters: amount, note });
      await this.notify(tx, row, 'ANYTHING_BUDGET_REQUEST', `budget:${id}:${row.version}`, ['customer']);
      return this.seen(tx, updated, 'rider');
    });
  }

  async uploadReceipt(user: Principal, id: string, key: unknown, request: Parameters<typeof readPicture>[0]) {
    const rider = await riderSelf(this.db, user);
    const owned = await this.db.anythingOrder.findFirst({ where: { id, riderId: rider.id }, select: { status: true } });
    if (!owned) throw new NotFoundException();
    // The same words as every other step: a Rider in the shop must read that the customer cancelled, not "not found".
    if (owned.status !== 'ACCEPTED') throw new ConflictException(notNow(owned.status));
    await this.uploads.hit(this.db, user.id);
    const picture = cleanJpeg(await readPicture(request)), sha256 = createHash('sha256').update(picture.bytes).digest('hex');
    return this.mutations.run(user, key, `anything:${id}:receipt-image`, { sha256 }, async tx => {
      await this.riderOrder(tx, user, id, ['ACCEPTED']);
      if (await tx.anythingReceiptImage.count({ where: { anythingOrderId: id } }) >= 10) throw new ConflictException('Too many pictures for one request');
      const image = await tx.anythingReceiptImage.create({ data: { anythingOrderId: id, bytes: new Uint8Array(picture.bytes), width: picture.width, height: picture.height, sha256, uploadedById: user.id }, select: { id: true, width: true, height: true } });
      await this.event(tx, user, id, 'RECEIPT_PHOTO', { imageId: image.id });
      return { imageId: image.id, width: image.width, height: image.height };
    });
  }

  /** The Rider bought the goods: the receipt amount (never above the limit) and its photo. Cash left the Rider. */
  async purchase(user: Principal, id: string, key: unknown, body: unknown) {
    const input = object(body, ['receiptPiasters', 'imageId', 'unavailableItems']);
    const receipt = money(input.receiptPiasters, 'receiptPiasters'), imageId = text(input.imageId, 'imageId', 64);
    const missing = input.unavailableItems === undefined ? [] : input.unavailableItems;
    if (!Array.isArray(missing) || missing.length > 30) throw new BadRequestException('Invalid unavailableItems');
    const unavailable = [...new Set(missing.map((v, i) => integer(v, `unavailableItems[${i}]`)))].sort((a, b) => a - b);
    const operation = `anything:${id}:purchase`;
    return this.mutations.run(user, key, operation, body, async tx => {
      const { rider, row } = await this.riderOrder(tx, user, id, ['ACCEPTED']);
      assertLiveRegion(row.regionId);
      const lines = row.items as unknown as Item[];
      if (unavailable.some(i => i >= lines.length) || unavailable.length >= lines.length) throw new BadRequestException('Mark only the lines you could not find; if nothing was found, give the request back');
      if (receipt > row.maxGoodsPiasters) throw new ConflictException('The receipt is above the customer\'s limit; ask the customer first');
      if (!await tx.anythingReceiptImage.count({ where: { id: imageId, anythingOrderId: id, uploadedById: user.id } })) throw new NotFoundException('Receipt photo not found');
      const at = new Date();
      const entry = await tx.cashLedgerEntry.create({ data: { kind: 'ANYTHING_GOODS_PURCHASE', amountPiasters: receipt, riderId: rider.id, anythingOrderId: id, actorId: user.id, actorRole: user.role, evidenceReference: `receipt-photo:${imageId}`, occurredAt: at, idempotencyKey: ledgerKey(user, key, operation) } });
      const updated = await tx.anythingOrder.update({ where: { id }, data: { status: 'PURCHASED', receiptPiasters: receipt, receiptImageId: imageId, unavailableItems: unavailable, purchasedAt: at, requestedGoodsPiasters: null, requestedNote: null, version: { increment: 1 } }, include });
      await this.event(tx, user, id, 'PURCHASED', { receiptPiasters: receipt, imageId, unavailableItems: unavailable, entryId: entry.id });
      await this.audit(tx, user, 'ANYTHING_GOODS_PURCHASED', id, { receiptPiasters: receipt, entryId: entry.id });
      await this.notify(tx, row, 'ANYTHING_PURCHASED', `purchase:${id}`, ['customer']);
      return this.seen(tx, updated, 'rider');
    });
  }

  async deliver(user: Principal, id: string, key: unknown, body: unknown) {
    const input = object(body, ['goodsPiasters', 'feePiasters']), goods = integer(input.goodsPiasters, 'goodsPiasters'), fee = integer(input.feePiasters, 'feePiasters');
    const operation = `anything:${id}:delivery`;
    return this.mutations.run(user, key, operation, body, async tx => {
      const { rider, row } = await this.riderOrder(tx, user, id, ['PURCHASED']);
      assertLiveRegion(row.regionId);
      if (goods !== row.receiptPiasters || fee !== row.feePiasters) throw new ConflictException('Collect exactly the receipt amount and the delivery fee shown');
      const at = new Date(), entries: string[] = [];
      entries.push((await tx.cashLedgerEntry.create({ data: { kind: 'ANYTHING_GOODS_COLLECTION', amountPiasters: goods, riderId: rider.id, anythingOrderId: id, customerId: row.customerId, actorId: user.id, actorRole: user.role, occurredAt: at, idempotencyKey: ledgerKey(user, key, `${operation}:goods`) } })).id);
      if (fee > 0) entries.push((await tx.cashLedgerEntry.create({ data: { kind: 'CUSTOMER_FEE_COLLECTION', amountPiasters: fee, riderId: rider.id, anythingOrderId: id, customerId: row.customerId, actorId: user.id, actorRole: user.role, occurredAt: at, idempotencyKey: ledgerKey(user, key, `${operation}:fee`) } })).id);
      if (row.commissionPiasters > 0) entries.push((await tx.cashLedgerEntry.create({ data: { kind: 'RIDER_COMMISSION_ACCRUAL', amountPiasters: row.commissionPiasters, riderId: rider.id, anythingOrderId: id, actorId: user.id, actorRole: user.role,
        note: `Commission at ${row.commissionBps} bps of the fee, tariff version ${row.tariffVersion}`, occurredAt: at, idempotencyKey: ledgerKey(user, key, `${operation}:commission`) } })).id);
      const updated = await tx.anythingOrder.update({ where: { id }, data: { status: 'DELIVERED', deliveredAt: at, version: { increment: 1 } }, include });
      await this.event(tx, user, id, 'DELIVERED', { goodsPiasters: goods, feePiasters: fee, entries });
      await this.audit(tx, user, 'ANYTHING_ORDER_DELIVERED', id, { goodsPiasters: goods, feePiasters: fee, commissionPiasters: row.commissionPiasters, entries });
      await this.notify(tx, row, 'ANYTHING_DELIVERED', `deliver:${id}`, ['customer']);
      return { ...await this.seen(tx, updated, 'rider'), entries };
    });
  }

  /** The Rider refuses forbidden goods before buying: the request ends and staff see why. */
  async report(user: Principal, id: string, key: unknown, body: unknown) {
    const input = object(body, ['reason']), reason = text(input.reason, 'reason', 500);
    return this.mutations.run(user, key, `anything:${id}:report`, body, async tx => {
      const { row } = await this.riderOrder(tx, user, id, ['ACCEPTED']);
      await tx.anythingOrder.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledBy: 'RESTRICTED', cancelReason: reason, requestedGoodsPiasters: null, requestedNote: null, version: { increment: 1 } } });
      await this.event(tx, user, id, 'REPORTED_RESTRICTED', { reason });
      await this.audit(tx, user, 'ANYTHING_ORDER_REPORTED', id, { reason });
      await this.notify(tx, row, 'ANYTHING_CANCELLED', `report:${id}`, ['customer']);
      return { id, status: 'CANCELLED' };
    });
  }

  // ---- Staff -------------------------------------------------------------------------------------------------------

  async regionOrders(user: Principal, rawRegionId: string, query: unknown) {
    const regionId = text(rawRegionId, 'regionId', 64), input = object(query ?? {}, ['status']);
    await staffRegion(this.db, user, regionId);
    const status = input.status === undefined ? undefined : String(input.status) as AnythingOrderStatus;
    if (status && !Object.values(AnythingOrderStatus).includes(status)) throw new BadRequestException('Invalid status');
    const rows = await this.db.anythingOrder.findMany({ where: { regionId, ...(status ? { status } : { NOT: { status: 'QUOTED' } }) }, orderBy: { createdAt: 'desc' }, take: 100, include });
    return rows.map(o => view(o, 'staff'));
  }

  /** Staff give an OPEN request to a named Rider, with the same checks as accepting. */
  async assign(user: Principal, id: string, key: unknown, body: unknown) {
    const input = object(body, ['riderId', 'reason', 'expectedVersion']), riderId = text(input.riderId, 'riderId', 64), reason = text(input.reason, 'reason', 500), expectedVersion = integer(input.expectedVersion, 'expectedVersion');
    return this.mutations.run(user, key, `anything:${id}:assign`, body, async tx => {
      const row = await this.locked(tx, id);
      await staffRegion(tx, user, row.regionId, adminRoles);
      if (row.status !== 'OPEN' || row.version !== expectedVersion) throw new ConflictException('Invalid or stale request');
      const rider = await tx.rider.findUnique({ where: { id: riderId }, include: { user: { select: { isActive: true, role: true } } } });
      if (!rider || !rider.user.isActive || rider.user.role !== 'RIDER') throw new NotFoundException();
      await tx.$queryRaw`SELECT id FROM "Rider" WHERE id = ${rider.id} FOR UPDATE`;
      assertAnythingRegion(row.regionId);
      await this.eligible(tx, rider, row);
      const updated = await tx.anythingOrder.update({ where: { id }, data: { status: 'ACCEPTED', riderId, acceptedAt: new Date(), version: { increment: 1 } }, include });
      await this.event(tx, user, id, 'ASSIGNED', { riderId, reason });
      await this.closeOffer(tx, id);
      await this.audit(tx, user, 'ANYTHING_ORDER_ASSIGNED', id, { riderId, reason });
      await this.notify(tx, updated, 'ANYTHING_ACCEPTED', `accept:${id}:${updated.version}`, ['customer']);
      await this.notify(tx, updated, 'ANYTHING_ASSIGNED', `assign:${id}:${updated.version}`, ['rider']);
      return view(updated, 'staff');
    });
  }
}

const key = (r: AuthRequest) => r.headers['idempotency-key'];

@Controller('api/anything')
class AnythingOrdersController {
  constructor(private readonly s: AnythingOrdersService) {}
  @Get('regions/:id/status') @Header('Cache-Control', 'no-store') status(@Param('id') id: string) { return this.s.regionStatus(id); }
  @Post('quotes') @Header('Cache-Control', 'no-store') quote(@Req() r: AuthRequest, @Body() b: unknown) { return this.s.quote(r.principal, key(r), b); }
  @Get('orders') @Header('Cache-Control', 'no-store') list(@Req() r: AuthRequest) { return this.s.customerOrders(r.principal); }
  @Get('orders/:id') @Header('Cache-Control', 'no-store') detail(@Req() r: AuthRequest, @Param('id') id: string) { return this.s.detail(r.principal, id); }
  @Get('orders/:id/receipt-image') @Header('Cache-Control', 'no-store') image(@Req() r: AuthRequest, @Param('id') id: string) { return this.s.receiptImage(r.principal, id); }
  @Post('orders/:id/confirm') @Header('Cache-Control', 'no-store') confirm(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.s.confirm(r.principal, id, key(r), b); }
  @Post('orders/:id/cancel') @Header('Cache-Control', 'no-store') cancel(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.s.cancel(r.principal, id, key(r), b); }
  @Post('orders/:id/budget') @Header('Cache-Control', 'no-store') budget(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.s.answerBudget(r.principal, id, key(r), b); }
  @Post('orders/:id/receipt') @Header('Cache-Control', 'no-store') receipt(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.s.receipt(r.principal, id, key(r), b); }
  @Post('orders/:id/assign') @Header('Cache-Control', 'no-store') assign(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.s.assign(r.principal, id, key(r), b); }

  @Get('rider/board') @Header('Cache-Control', 'no-store') board(@Req() r: AuthRequest) { return this.s.riderBoard(r.principal); }
  @Post('rider/orders/:id/accept') @Header('Cache-Control', 'no-store') accept(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.s.accept(r.principal, id, key(r), b); }
  @Post('rider/orders/:id/decline') @Header('Cache-Control', 'no-store') decline(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.s.decline(r.principal, id, key(r), b); }
  @Post('rider/orders/:id/release') @Header('Cache-Control', 'no-store') release(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.s.release(r.principal, id, key(r), b); }
  @Post('rider/orders/:id/budget-request') @Header('Cache-Control', 'no-store') ask(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.s.requestBudget(r.principal, id, key(r), b); }
  @Post('rider/orders/:id/receipt-image') @Header('Cache-Control', 'no-store') upload(@Req() r: AuthRequest & AsyncIterable<Buffer>, @Param('id') id: string) { return this.s.uploadReceipt(r.principal, id, key(r), r); }
  @Post('rider/orders/:id/purchase') @Header('Cache-Control', 'no-store') purchase(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.s.purchase(r.principal, id, key(r), b); }
  @Post('rider/orders/:id/delivery') @Header('Cache-Control', 'no-store') deliver(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.s.deliver(r.principal, id, key(r), b); }
  @Post('rider/orders/:id/report') @Header('Cache-Control', 'no-store') report(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.s.report(r.principal, id, key(r), b); }

  @Get('regions/:id/orders') @Header('Cache-Control', 'no-store') region(@Req() r: AuthRequest, @Param('id') id: string, @Query() q: unknown) { return this.s.regionOrders(r.principal, id, q); }
}

@Module({ imports: [LogisticsModule], controllers: [AnythingOrdersController], providers: [AnythingOrdersService, Mutations] })
export class AnythingOrdersModule {}
