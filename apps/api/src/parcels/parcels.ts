import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, GoneException, Get, Header, HttpException, Injectable, Module, NotFoundException, Param, Post, Query, Req, ServiceUnavailableException, StreamableFile } from '@nestjs/common';
import { ParcelFeePayer, ParcelSize, Prisma, UserRole } from '@prisma/client';
import { createHash, randomInt } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import { AttemptLimit, AuthRequest, Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { assertOrderingOpen, currentCustomer } from '../commerce/access';
import { cleanJpeg } from '../commerce/jpeg';
import { readPicture } from '../media/upload';
import { assertInsideRegion } from '../commerce/service-area';
import { askSupportToCancel, closeLiveOrder } from '../commerce/orders';
import { emitOrderNotice } from '../commerce/order-notices';
import { assertLiveRegion, endedOrderStatuses } from '../cod/live-config';
import { assertSwitchedOn, regionsSwitchedOff, switchedOff, withRegionChat } from '../management/region-services';
import { liveChatEnabled } from '../chat/chat';
import { riderSelf, vehicle } from '../logistics/controls';
import { LogisticsModule } from '../logistics/logistics.module';
import { routableVehicle, vehicleOrder, vehiclesOnline } from '../logistics/region-vehicles';
import { RoadRouting, roadPlan, Stop } from '../logistics/routing';
import { tariffPrice } from '../logistics/tariff-math';
import { coordinate, integer, object, phone, text } from '../validation';
import { requestOrigin } from '../request-context';
import { assertParcelRegion, isParcelRegion, ParcelClaim, parcelCargoClass, parcelCodeTries, parcelPolicy, ParcelRefusal, parcelSizes, parcelWeightCap } from './parcel-config';

/**
 * Parcel delivery (docs/production/PARCELS.md): a customer sends a package from a pickup address to a recipient.
 *
 * A parcel is an Order of kind PARCEL with no shop orders and no goods: the only money is the delivery fee, which the
 * Rider collects in cash from the sender at pickup or from the recipient at the door (the sender chooses). It is one
 * CUSTOMER_FEE_COLLECTION row in the cash ledger, and the platform's commission on it is one RIDER_COMMISSION_ACCRUAL
 * row when the job ends, exactly as for a store order. No goods principal, no shop and no refund exist here.
 *
 * Steps: placed (dispatch looks for a Rider) → picked up → delivered with the four-digit code the sender shared with
 * the recipient. If nobody takes the parcel, the Rider brings it back to the sender, who gives the same code and pays
 * for the trip back. Before pickup the sender may cancel freely, and the Rider may refuse a parcel that breaks the
 * sending rules; after pickup a cancellation is a support request (as FIN-01).
 */

/** The sending rules as the apps show them (parcel-config.ts, owner decision D17). */
const publicPolicy = {
  version: parcelPolicy.version, maxValuePiasters: parcelPolicy.maxValuePiasters, maxWeightGrams: parcelPolicy.maxWeightGrams,
  twoWheelMaxWeightGrams: parcelPolicy.twoWheelMaxWeightGrams, claimHours: parcelPolicy.claimHours, returnFee: parcelPolicy.returnFee,
  prohibited: [...parcelPolicy.prohibited],
};
/** The trip back costs what the trip there cost (owner decision D17), and the platform takes the same commission on it. */
const returnFeeOf = (o: { deliveryFeePiasters: number }) => o.deliveryFeePiasters;
const returnCommissionOf = (o: { commissionPiasters: number }) => o.commissionPiasters;
/** Until when the sender may report a damaged, incomplete or missing parcel; null once that window has closed. */
export const claimUntil = (p:{ deliveredAt: Date | null; returnedAt: Date | null }, now = Date.now()) => {
  const finished = p.deliveredAt ?? p.returnedAt;
  if (!finished) return null;
  const until = new Date(finished.valueOf() + parcelPolicy.claimHours * 3600_000);
  return until.valueOf() > now ? until : null;
};
const oneOf = <T extends string>(value: unknown, allowed: readonly T[], name: string): T => {
  if (!allowed.includes(value as T)) throw new BadRequestException(`Invalid ${name}`);
  return value as T;
};

type Tx = Prisma.TransactionClient;
const staffRoles: UserRole[] = ['SUPPORT', 'ADMIN', 'SUPER_ADMIN'];
const ledgerKey = (user: Principal, key: unknown, operation: string) => createHash('sha256').update(`${user.id}:${String(key)}:${operation}`).digest('hex');
const optional = (value: unknown, name: string, max: number) => value === undefined || value === null || value === '' ? null : text(value, name, max);
const sizeOf = (value: unknown): ParcelSize => { if (!Object.values(ParcelSize).includes(value as ParcelSize)) throw new BadRequestException('Invalid size'); return value as ParcelSize; };
const payerOf = (value: unknown): ParcelFeePayer => { if (!Object.values(ParcelFeePayer).includes(value as ParcelFeePayer)) throw new BadRequestException('Invalid feePayer'); return value as ParcelFeePayer; };
const pickupKey = (orderId: string) => `${orderId}:pickup`;
/** Straight-line metres between two points: only to refuse a pickup and drop-off at the same place. */
const metres = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const r = Math.PI / 180, x = (b.lng - a.lng) * r * Math.cos((a.lat + b.lat) / 2 * r), y = (b.lat - a.lat) * r;
  return Math.hypot(x, y) * 6_371_000;
};

/**
 * Parcel photos: the Rider's of the parcel as it is picked up, handed over or brought back, and the sender's with a
 * damage report. Optional evidence for support; private (PostgreSQL only, never the public bucket) and never changed.
 */
export type ParcelPhotoStage = 'PICKUP' | 'HANDOVER' | 'RETURN' | 'CLAIM';
export const parcelPhotosPerStage = 3;
const riderPhotoStage: Partial<Record<ParcelStage, ParcelPhotoStage>> = { RIDER_ASSIGNED: 'PICKUP', PICKED_UP: 'HANDOVER', RETURNING: 'RETURN' };
type PhotoFacts = { photos: { id: string; stage: string; uploadedAt: Date; bytesDeletedAt: Date | null }[] };
/** `deletedAt`: when the retention job cleared the picture (RETENTION_PARCEL_PHOTOS_DAYS); the apps then say so. */
const photosOf = (p: PhotoFacts, stages?: readonly string[]) => p.photos.filter(f => !stages || stages.includes(f.stage)).map(f => ({ id: f.id, stage: f.stage as ParcelPhotoStage, uploadedAt: f.uploadedAt, deletedAt: f.bytesDeletedAt }));

export type ParcelStage = 'AWAITING_RIDER' | 'RIDER_ASSIGNED' | 'PICKED_UP' | 'DELIVERED' | 'RETURNING' | 'RETURNED' | 'CANCELLED';
type StageFacts = { status: string; parcel: { pickedUpAt: Date | null; deliveredAt: Date | null; returnStartedAt: Date | null; returnedAt: Date | null } | null; dispatchAssignment: { active: boolean } | null };
export function parcelStage(o: StageFacts): ParcelStage {
  const p = o.parcel;
  if (p?.returnedAt) return 'RETURNED';
  if (p?.deliveredAt || o.status === 'DELIVERED') return 'DELIVERED';
  if (o.status === 'CANCELLED') return 'CANCELLED';
  if (p?.returnStartedAt) return 'RETURNING';
  if (p?.pickedUpAt) return 'PICKED_UP';
  return o.dispatchAssignment?.active ? 'RIDER_ASSIGNED' : 'AWAITING_RIDER';
}

const parcelSelect = {
  id: true, status: true, version: true, regionId: true, createdAt: true, customerId: true, destinationText: true, destinationLat: true, destinationLng: true,
  deliveryFeePiasters: true, commissionPiasters: true, chosenVehicleType: true, routeMeters: true, deliveryBy: true,
  parcel: { include: { photos: { select: { id: true, stage: true, uploadedAt: true, bytesDeletedAt: true }, orderBy: [{ uploadedAt: 'asc' }, { id: 'asc' }] } } },
  dispatchAssignment: { select: { active: true, route: { select: { riderId: true, rider: { select: { user: { select: { displayName: true } } } } } } } },
  cashLedgerEntries: { where: { reversedBy: null }, select: { kind: true, amountPiasters: true, recordedAt: true } },
} satisfies Prisma.OrderSelect;
type ParcelRow = Prisma.OrderGetPayload<{ select: typeof parcelSelect }>;

/** What the sender sees: everything about their parcel, including the code to share with the recipient. */
function senderView(o: ParcelRow) {
  const p = o.parcel!, stage = parcelStage(o);
  const feeCollected = o.cashLedgerEntries.some(e => e.kind === 'CUSTOMER_FEE_COLLECTION');
  return {
    id: o.id, kind: 'PARCEL' as const, stage, status: o.status, version: o.version, regionId: o.regionId, createdAt: o.createdAt,
    pickup: { text: p.pickupText, lat: Number(p.pickupLat), lng: Number(p.pickupLng), note: p.pickupNote },
    dropoff: { text: o.destinationText, lat: Number(o.destinationLat), lng: Number(o.destinationLng) },
    recipient: { name: p.recipientName, phone: p.recipientPhone },
    description: p.description, size: p.size, vehicleType: o.chosenVehicleType, routeMeters: o.routeMeters, deliveryBy: o.deliveryBy,
    currency: 'EGP', deliveryFeePiasters: o.deliveryFeePiasters, returnFeePiasters: returnFeeOf(o), feePayer: p.feePayer, feeCollected, paymentMethod: 'CASH_ON_DELIVERY' as const,
    handoverCode: ['DELIVERED', 'RETURNED', 'CANCELLED'].includes(stage) ? null : p.handoverCode, codeLocked: !!p.codeLockedAt,
    riderName: o.dispatchAssignment?.active ? o.dispatchAssignment.route.rider.user.displayName : null,
    pickedUpAt: p.pickedUpAt, deliveredAt: p.deliveredAt, returnStartedAt: p.returnStartedAt, returnReason: p.returnReason, returnedAt: p.returnedAt,
    refusedReason: p.refusedReason, policyVersion: p.policyVersion, claimUntil: claimUntil(p), photos: photosOf(p),
    canCancel: ['AWAITING_RIDER', 'RIDER_ASSIGNED'].includes(stage),
    chatAvailable: liveChatEnabled() && ['RIDER_ASSIGNED', 'PICKED_UP', 'RETURNING'].includes(stage),
  };
}

@Injectable()
export class ParcelService {
  private readonly quoteAttempts = new AttemptLimit('parcel:quote', 10, 'Too many parcel price requests; retry later');
  /** On top of the lock after five wrong tries: at most ten tries a minute per Rider and parcel. */
  private readonly codeTries = new AttemptLimit('parcel:code', 10, 'Too many tries; wait a minute');
  private readonly photoUploads = new AttemptLimit('parcel:photo', 20, 'Too many pictures; try again later', 429, 3600);
  constructor(private readonly db: PrismaService, private readonly routing: RoadRouting, private readonly mutations: Mutations) {}

  private async paused(db: Tx, regionId: string) {
    if ((await db.region.findUnique({ where: { id: regionId }, select: { livePausedAt: true } }))?.livePausedAt) throw new ServiceUnavailableException('New real orders are paused in this region');
  }
  private async staffRegion(tx: Tx, user: Principal, regionId: string) {
    if (!staffRoles.includes(user.role)) throw new ForbiddenException();
    if (user.role === 'SUPER_ADMIN') return;
    if (!await tx.regionMembership.findFirst({ where: { userId: user.id, regionId, user: { isActive: true, role: user.role } } })) throw new NotFoundException();
  }
  /** The vehicles a parcel may travel on in a region: a policy that carries general cargo and a tariff in force. */
  private async vehicles(regionId: string) {
    const now = new Date();
    const policies = await this.db.vehiclePolicy.findMany({ where: { regionId, cargoClasses: { has: parcelCargoClass } }, orderBy: { vehicleType: 'asc' } });
    const out = [];
    for (const p of policies) {
      const tariff = await this.db.pricingRule.findFirst({ where: { regionId, vehicleType: p.vehicleType, effectiveFrom: { lte: now }, OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }] }, orderBy: { version: 'desc' }, select: { id: true } });
      if (tariff) out.push({ vehicleType: p.vehicleType, sizes: (Object.keys(parcelSizes) as ParcelSize[]).filter(s => parcelSizes[s].weightGrams <= Math.min(p.maxWeightGrams, parcelWeightCap(p.vehicleType)) && parcelSizes[s].volumeCm3 <= p.maxVolumeCm3) });
    }
    const routable = routableVehicle();
    return out.filter(v => v.sizes.length && routable(v.vehicleType)).sort((a, b) => vehicleOrder.indexOf(a.vehicleType) - vehicleOrder.indexOf(b.vehicleType));
  }

  // ---- Customer (sender) -------------------------------------------------------------------------------------------

  /** Whether the app may open the parcel screens in a region, and what to offer there. */
  async availability(user: Principal, query: unknown) {
    await currentCustomer(this.db, user);
    const regionId = text(object(query ?? {}, ['regionId']).regionId, 'regionId', 64);
    const closed = { regionId, available: false, paused: false, vehicles: [], onlineVehicles: [], sizes: parcelSizes, policy: publicPolicy };
    if (!isParcelRegion(regionId)) return closed;
    try { assertParcelRegion(regionId); } catch { return closed; }
    if (await switchedOff(this.db, regionId, 'PARCELS')) return closed;
    const region = await this.db.region.findUnique({ where: { id: regionId }, select: { isActive: true, livePausedAt: true } });
    if (!region?.isActive) return closed;
    const vehicles = await this.vehicles(regionId);
    return { regionId, available: vehicles.length > 0 && !region.livePausedAt, paused: !!region.livePausedAt, vehicles, onlineVehicles: await vehiclesOnline(this.db, regionId), sizes: parcelSizes, policy: publicPolicy };
  }

  async quote(user: Principal, key: unknown, body: unknown) {
    await currentCustomer(this.db, user);
    const input = object(body, ['regionId', 'vehicleType', 'size', 'pickupText', 'pickupLat', 'pickupLng', 'dropoffText', 'dropoffLat', 'dropoffLng', 'locationConsent']);
    if (input.locationConsent !== true) throw new ConflictException('Customer location consent required');
    const regionId = text(input.regionId, 'regionId', 64), kind = vehicle(input.vehicleType), size = sizeOf(input.size);
    const pickup = { text: text(input.pickupText, 'pickupText', 500), lat: coordinate(input.pickupLat, 'pickupLat', 90), lng: coordinate(input.pickupLng, 'pickupLng', 180) };
    const destination = { destinationText: text(input.dropoffText, 'dropoffText', 500), lat: coordinate(input.dropoffLat, 'dropoffLat', 90), lng: coordinate(input.dropoffLng, 'dropoffLng', 180) };
    if (metres(pickup, destination) < 50) throw new BadRequestException('Pickup and drop-off are the same place');
    const replay = await this.mutations.replay(user, key, 'parcel:quote', body); if (replay) return replay;
    const rules = assertParcelRegion(regionId);
    await assertSwitchedOn(this.db, regionId, 'PARCELS', 'Parcel delivery is not open in this region');
    await this.paused(this.db, regionId);
    await this.quoteAttempts.hit(this.db, user.id);
    await assertInsideRegion(this.db, regionId, pickup.lat, pickup.lng);
    await assertInsideRegion(this.db, regionId, destination.lat, destination.lng);
    const now = Date.now();
    const policy = await this.db.vehiclePolicy.findUnique({ where: { regionId_vehicleType: { regionId, vehicleType: kind } } });
    const tariff = await this.db.pricingRule.findFirst({ where: { regionId, vehicleType: kind, effectiveFrom: { lte: new Date(now) }, OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: new Date(now) } }] }, orderBy: { version: 'desc' } });
    if (!policy || !tariff) throw new ServiceUnavailableException('Vehicle policy and approved tariff required');
    if (!policy.cargoClasses.includes(parcelCargoClass)) throw new ConflictException('This vehicle does not carry parcels here');
    const { weightGrams, volumeCm3 } = parcelSizes[size];
    if (weightGrams > Math.min(policy.maxWeightGrams, parcelWeightCap(kind)) || volumeCm3 > policy.maxVolumeCm3) throw new ConflictException('This parcel is too big for this vehicle');
    const deadline = now + policy.maxDeliverySeconds * 1000;
    const stops: Stop[] = [
      { key: 'pickup', orderId: 'quote', kind: 'PICKUP', lat: pickup.lat, lng: pickup.lng, weightGrams, volumeCm3, readyAt: now, deadline },
      { key: 'destination', orderId: 'quote', kind: 'DROPOFF', lat: destination.lat, lng: destination.lng, weightGrams, volumeCm3, readyAt: now, deadline },
    ];
    const plan = await roadPlan(this.routing, stops, kind, policy, now);
    if (plan.road.isMock) throw new ServiceUnavailableException('Real road routing is required to price a parcel');
    const { fee, commission } = tariffPrice(tariff, plan.meters, 1);
    // A failed delivery doubles the cash the Rider takes (the trip back), and that too stays within the limit.
    if (fee + returnFeeOf({ deliveryFeePiasters: fee }) > rules.maxOrderPiasters) throw new ConflictException('This delivery is above the cash-on-delivery limit');
    const fingerprint = createHash('sha256').update(JSON.stringify({ customer: user.id, regionId, kind, size, pickup, destination })).digest('hex');
    const expiresAt = new Date(now + Math.min(policy.quoteTtlSeconds, policy.routeMaxAgeSeconds) * 1000);
    return this.mutations.run(user, key, 'parcel:quote', body, async tx => {
      await currentCustomer(tx, user);
      const current = await tx.vehiclePolicy.findUnique({ where: { id: policy.id }, select: { version: true } });
      if (current?.version !== policy.version || expiresAt.valueOf() <= Date.now()) throw new ConflictException('Price inputs changed; ask again');
      const quote = await tx.deliveryQuote.create({ data: { kind: 'PARCEL', customerId: user.id, cartId: null, cartVersion: null, regionId, vehicleType: kind, fingerprint, tariffId: tariff.id, tariffVersion: tariff.version, policyVersion: policy.version,
        routeMeters: plan.meters, routeSeconds: plan.seconds, feePiasters: fee, commissionBps: tariff.commissionBps, commissionPiasters: commission, productsPiasters: 0,
        snapshot: JSON.parse(JSON.stringify({ kind: 'PARCEL', pickup, destination, size, weightGrams, volumeCm3, cargoClass: parcelCargoClass, plan, consentAt: now, deliveryBy: deadline, tariff })),
        provider: plan.road.provider, profile: plan.road.profile, isMock: plan.road.isMock, expiresAt } });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'PARCEL_QUOTE_CREATED', entityKind: 'DeliveryQuote', entityId: quote.id, detailJson: { vehicleType: kind, size, provider: quote.provider } } });
      return { id: quote.id, expiresAt, regionId, vehicleType: kind, size, currency: 'EGP', deliveryFeePiasters: fee, returnFeePiasters: returnFeeOf({ deliveryFeePiasters: fee }), routeMeters: plan.meters, routeSeconds: plan.seconds, paymentMethod: 'CASH_ON_DELIVERY' };
    }, { ownRows: true });
  }

  async create(user: Principal, key: unknown, body: unknown) {
    await currentCustomer(this.db, user);
    const input = object(body, ['quoteId', 'recipientName', 'recipientPhone', 'description', 'feePayer', 'noProhibitedItems', 'pickupNote', 'policyVersion']);
    if (input.noProhibitedItems !== true) throw new ConflictException('Confirm the parcel holds no prohibited item');
    // The sender accepts the rules the app showed; if they changed since, the app must show the new ones first.
    if (input.policyVersion !== parcelPolicy.version) throw new ConflictException('The sending rules changed; read them again');
    if (typeof input.quoteId !== 'string' || !/^[a-z0-9]{20,40}$/.test(input.quoteId)) throw new BadRequestException('Invalid quoteId');
    const quoteId = input.quoteId, recipientName = text(input.recipientName, 'recipientName', 80), recipientPhone = phone(input.recipientPhone);
    const description = text(input.description, 'description', 200), feePayer = payerOf(input.feePayer), pickupNote = optional(input.pickupNote, 'pickupNote', 300);
    const replay = await this.mutations.replay(user, key, 'parcel:create', body); if (replay) return replay;
    const quote = await this.db.deliveryQuote.findFirst({ where: { id: quoteId, customerId: user.id, kind: 'PARCEL' } });
    if (!quote) throw new NotFoundException();
    const rules = assertParcelRegion(quote.regionId);
    await assertOrderingOpen(this.db, user.id);
    const open = await this.db.order.count({ where: { customerId: user.id, isSandbox: false, ride: null, status: { notIn: endedOrderStatuses } } });
    if (open >= rules.maxOpenOrders) throw new ConflictException('Finish your open orders first');
    const result = await this.mutations.run(user, key, 'parcel:create', body, async tx => {
      await currentCustomer(tx, user);
      assertParcelRegion(quote.regionId);
      await assertSwitchedOn(tx, quote.regionId, 'PARCELS', 'Parcel delivery is not open in this region');
      await this.paused(tx, quote.regionId);
      await tx.$queryRaw`SELECT id FROM "DeliveryQuote" WHERE id = ${quote.id} FOR UPDATE`;
      const q = await tx.deliveryQuote.findUniqueOrThrow({ where: { id: quote.id } });
      const policy = await tx.vehiclePolicy.findUnique({ where: { regionId_vehicleType: { regionId: q.regionId, vehicleType: q.vehicleType } } });
      if (q.isMock) throw new ConflictException('A real delivery price is required; ask again');
      if (q.expiresAt <= new Date() || policy?.version !== q.policyVersion || await tx.order.count({ where: { quoteId: q.id } })) throw new ConflictException('Price expired or already used; ask again');
      const snap = q.snapshot as unknown as { pickup: { text: string; lat: number; lng: number }; destination: { destinationText: string; lat: number; lng: number }; size: ParcelSize; weightGrams: number; volumeCm3: number; cargoClass: string; consentAt: number; deliveryBy: number };
      const idempotencyKey = createHash('sha256').update(`${user.id}:${key}`).digest('hex');
      const order = await tx.order.create({ data: {
        kind: 'PARCEL', customerId: user.id, regionId: q.regionId, status: 'CONFIRMED', isSandbox: false, productsTotalPiasters: 0, idempotencyKey,
        destinationText: snap.destination.destinationText, destinationLat: snap.destination.lat, destinationLng: snap.destination.lng,
        quoteId: q.id, deliveryBy: new Date(snap.deliveryBy), locationConsentAt: new Date(snap.consentAt), chosenVehicleType: q.vehicleType, routeMeters: q.routeMeters,
        pricingRuleVersion: q.tariffVersion, deliveryFeePiasters: q.feePiasters, commissionBpsSnapshot: q.commissionBps, commissionPiasters: q.commissionPiasters,
        parcel: { create: { pickupText: snap.pickup.text, pickupLat: snap.pickup.lat, pickupLng: snap.pickup.lng, pickupNote, recipientName, recipientPhone, description,
          size: snap.size, weightGrams: snap.weightGrams, volumeCm3: snap.volumeCm3, cargoClass: snap.cargoClass, feePayer, declaredAt: new Date(), policyVersion: parcelPolicy.version, handoverCode: String(randomInt(0, 10_000)).padStart(4, '0') } },
      }, select: { id: true } });
      const job = await tx.dispatchJob.create({ data: { orderId: order.id, regionId: q.regionId, reason: 'Parcel queued for dispatch' } });
      await tx.dispatchEvent.create({ data: { jobId: job.id, actorId: user.id, action: 'ORDER_QUEUED', detail: { orderId: order.id, kind: 'PARCEL' } } });
      await emitOrderNotice(tx, order.id, 'ORDER_CREATED', `created:${order.id}`);
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'PARCEL_CREATED', entityKind: 'Order', entityId: order.id, detailJson: { quoteId: q.id, size: snap.size, feePayer, deliveryFeePiasters: q.feePiasters, policyVersion: parcelPolicy.version } } });
      return senderView(await tx.order.findUniqueOrThrow({ where: { id: order.id }, select: parcelSelect }));
    });
    await currentCustomer(this.db, user);
    return result;
  }

  async list(user: Principal) {
    await currentCustomer(this.db, user);
    const rows = await this.db.order.findMany({ where: { customerId: user.id, kind: 'PARCEL' }, orderBy: { createdAt: 'desc' }, take: 50, select: parcelSelect });
    const chatOff = await regionsSwitchedOff(this.db, 'CHAT');
    return rows.map(row => { const view = senderView(row); return chatOff.has(row.regionId) ? { ...view, chatAvailable: false } : view; });
  }

  async read(user: Principal, id: string) {
    await currentCustomer(this.db, user);
    const row = await this.db.order.findFirst({ where: { id, customerId: user.id, kind: 'PARCEL' }, select: parcelSelect });
    if (!row) throw new NotFoundException();
    return withRegionChat(this.db, row.regionId, senderView(row));
  }

  /** The sender (or regional support) cancels before pickup. After pickup the sender's request becomes a support case. */
  async cancel(user: Principal, id: string, key: unknown, body: unknown) {
    const reason = text(object(body, ['reason']).reason, 'reason', 500);
    return this.mutations.run(user, key, `parcel:${id}:cancel`, body, async tx => {
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${id} FOR UPDATE`;
      const order = await tx.order.findFirst({ where: { id, kind: 'PARCEL' }, select: parcelSelect });
      if (!order) throw new NotFoundException();
      if (user.role === 'CUSTOMER') { await currentCustomer(tx, user); if (order.customerId !== user.id) throw new NotFoundException(); }
      else await this.staffRegion(tx, user, order.regionId);
      assertLiveRegion(order.regionId);
      const stage = parcelStage(order);
      if (['DELIVERED', 'RETURNED', 'CANCELLED'].includes(stage)) throw new ConflictException('This parcel is already finished');
      if (stage === 'PICKED_UP' || stage === 'RETURNING') {
        if (user.role !== 'CUSTOMER') throw new ConflictException('The Rider has the parcel: it comes back through the return step');
        const supportTicketId = await askSupportToCancel(tx, user, order, `Parcel cancellation requested after pickup: ${reason}`);
        await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'PARCEL_CANCELLATION_AFTER_PICKUP_REQUESTED', entityKind: 'Order', entityId: id, detailJson: { reason, supportTicketId } } });
        return { orderId: id, stage, needsSupport: true, supportTicketId };
      }
      // Told first: closing ends the assignment, and the Rider on the way would not hear about it.
      await emitOrderNotice(tx, id, 'ORDER_CANCELLATION', `parcel-cancel:${id}`);
      await closeLiveOrder(tx, id, 'CANCELLED');
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'PARCEL_CANCELLED', entityKind: 'Order', entityId: id, detailJson: { reason, stageBefore: stage } } });
      return { orderId: id, stage: 'CANCELLED' as ParcelStage, needsSupport: false, supportTicketId: null };
    });
  }

  // ---- Rider -------------------------------------------------------------------------------------------------------

  /** The Rider's own active parcel, locked. Any other parcel, or one no longer assigned to them, is not found. */
  private async riderParcel(tx: Tx, user: Principal, orderId: string, lock = true) {
    const rider = await riderSelf(tx, user);
    if (lock) await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
    const order = await tx.order.findFirst({ where: { id: orderId, kind: 'PARCEL', isSandbox: false, dispatchAssignment: { active: true, route: { riderId: rider.id } } }, select: { ...parcelSelect, customer: { select: { displayName: true, phone: true } } } });
    if (!order) throw new NotFoundException();
    assertLiveRegion(order.regionId);
    return { rider, order, parcel: order.parcel! };
  }
  /** Moves this parcel's stops on the Rider's route: drops the pickup once done, or sends the drop-off back to the sender. */
  private async reroute(tx: Tx, orderId: string, change: { dropPickup?: boolean; returnTo?: { lat: number; lng: number } }) {
    const assignment = await tx.dispatchAssignment.findUnique({ where: { orderId }, include: { route: true } });
    if (!assignment?.active) return;
    const plan = assignment.route.plan as unknown as { stops?: Stop[] } & Record<string, unknown>;
    if (!Array.isArray(plan?.stops)) return;
    let stops = plan.stops;
    if (change.dropPickup) stops = stops.filter(s => !(s.orderId === orderId && s.kind === 'PICKUP'));
    if (change.returnTo) stops = stops.map(s => s.orderId === orderId && s.kind === 'DROPOFF' ? { ...s, lat: change.returnTo!.lat, lng: change.returnTo!.lng } : s);
    await tx.dispatchRoute.update({ where: { id: assignment.routeId }, data: { plan: JSON.parse(JSON.stringify({ ...plan, stops })), version: { increment: 1 } } });
  }
  private async nextRevision(tx: Tx, kind: 'CUSTOMER_FEE_COLLECTION' | 'RIDER_COMMISSION_ACCRUAL', orderId: string) {
    const last = await tx.cashLedgerEntry.findFirst({ where: { kind, orderId, vendorOrderId: null }, orderBy: { revision: 'desc' }, select: { revision: true } });
    return (last?.revision ?? 0) + 1;
  }
  private async collectFee(tx: Tx, user: Principal, key: unknown, operation: string, riderId: string, order: { id: string; customerId: string; deliveryFeePiasters: number }, note: string) {
    if (order.deliveryFeePiasters <= 0) return null;
    return (await tx.cashLedgerEntry.create({ data: { kind: 'CUSTOMER_FEE_COLLECTION', revision: await this.nextRevision(tx, 'CUSTOMER_FEE_COLLECTION', order.id), amountPiasters: order.deliveryFeePiasters, riderId, orderId: order.id, customerId: order.customerId,
      actorId: user.id, actorRole: user.role, note, occurredAt: new Date(), idempotencyKey: ledgerKey(user, key, `${operation}:fee`) } })).id;
  }
  private async accrueCommission(tx: Tx, user: Principal, key: unknown, operation: string, riderId: string, order: { id: string; commissionPiasters: number }) {
    if (order.commissionPiasters <= 0) return null;
    const o = await tx.order.findUniqueOrThrow({ where: { id: order.id }, select: { commissionBpsSnapshot: true, pricingRuleVersion: true } });
    return (await tx.cashLedgerEntry.create({ data: { kind: 'RIDER_COMMISSION_ACCRUAL', revision: await this.nextRevision(tx, 'RIDER_COMMISSION_ACCRUAL', order.id), amountPiasters: order.commissionPiasters, riderId, orderId: order.id,
      actorId: user.id, actorRole: user.role, note: `Parcel commission at ${o.commissionBpsSnapshot ?? 0} bps of the fee, tariff version ${o.pricingRuleVersion ?? 0}`, occurredAt: new Date(), idempotencyKey: ledgerKey(user, key, `${operation}:commission`) } })).id;
  }
  /**
   * Checks the four-digit code before the step's transaction, so that a wrong try is counted even though the step
   * fails. Five wrong tries lock the code until support unlocks it. Only the assigned Rider can try. One statement
   * compares and counts under the row's lock, so tries sent together are counted one by one.
   */
  private async checkCode(user: Principal, orderId: string, code: unknown, stage: ParcelStage) {
    if (typeof code !== 'string' || !/^\d{4}$/.test(code)) throw new BadRequestException('The code is four digits');
    const { order } = await this.riderParcel(this.db, user, orderId, false);
    // A try out of order (delivering before pickup, or coming back before a failed delivery) is refused uncounted.
    if (parcelStage(order) !== stage) throw new ConflictException(stage === 'PICKED_UP' ? 'This parcel is not out for delivery' : 'This parcel is not coming back');
    await this.codeTries.hit(this.db, `${user.id}:${orderId}`);
    const [tried] = await this.db.$queryRaw<{ right: boolean; tries: number }[]>`
      UPDATE "ParcelDetail" SET
        "codeAttempts" = "codeAttempts" + CASE WHEN "handoverCode" = ${code} THEN 0 ELSE 1 END,
        "codeLockedAt" = CASE WHEN "handoverCode" <> ${code} AND "codeAttempts" + 1 >= ${parcelCodeTries}::int THEN clock_timestamp() END
      WHERE "orderId" = ${orderId} AND "codeLockedAt" IS NULL AND "codeAttempts" < ${parcelCodeTries}::int
      RETURNING "handoverCode" = ${code} AS "right", "codeAttempts" AS "tries"`;
    if (!tried) throw new HttpException({ statusCode: 423, message: 'Code locked after too many wrong tries; support can unlock it', attemptsLeft: 0 }, 423);
    if (tried.right) return;
    const tries = tried.tries;
    await this.db.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: tries >= parcelCodeTries ? 'PARCEL_CODE_LOCKED' : 'PARCEL_CODE_WRONG', entityKind: 'Order', entityId: orderId, detailJson: { tries } } });
    throw new HttpException({ statusCode: 422, message: 'Wrong code', attemptsLeft: Math.max(0, parcelCodeTries - tries) }, 422);
  }

  /** What the Rider needs to carry each of their parcels: both addresses, both people to call, and the cash to take. */
  async riderParcels(user: Principal) {
    const rider = await riderSelf(this.db, user);
    const rows = await this.db.order.findMany({ where: { kind: 'PARCEL', isSandbox: false, dispatchAssignment: { active: true, route: { riderId: rider.id } } }, orderBy: { createdAt: 'asc' }, select: { ...parcelSelect, customer: { select: { displayName: true, phone: true } } } });
    const chatOff = await regionsSwitchedOff(this.db, 'CHAT');
    return rows.map(o => {
      const p = o.parcel!, stage = parcelStage(o), feeCollected = o.cashLedgerEntries.some(e => e.kind === 'CUSTOMER_FEE_COLLECTION');
      return { id: o.id, kind: 'PARCEL' as const, stage, version: o.version, currency: 'EGP',
        pickup: { text: p.pickupText, lat: Number(p.pickupLat), lng: Number(p.pickupLng), note: p.pickupNote },
        dropoff: { text: o.destinationText, lat: Number(o.destinationLat), lng: Number(o.destinationLng) },
        sender: { name: o.customer.displayName, phone: o.customer.phone }, recipient: { name: p.recipientName, phone: p.recipientPhone },
        description: p.description, size: p.size, feePayer: p.feePayer, deliveryFeePiasters: o.deliveryFeePiasters, feeCollected,
        collectAtPickupPiasters: p.feePayer === 'SENDER' && !feeCollected ? o.deliveryFeePiasters : 0,
        collectAtDropoffPiasters: p.feePayer === 'RECIPIENT' && !feeCollected && !p.returnStartedAt ? o.deliveryFeePiasters : 0,
        collectAtReturnPiasters: stage === 'RETURNING' ? this.returnCash(o, feeCollected) : 0,
        earningsPiasters: o.deliveryFeePiasters - o.commissionPiasters, codeLocked: !!p.codeLockedAt, returnReason: p.returnReason, chatAvailable: liveChatEnabled() && !chatOff.has(o.regionId),
        photoStage: riderPhotoStage[stage] ?? null, photos: photosOf(p, ['PICKUP', 'HANDOVER', 'RETURN']) };
    });
  }

  async pickup(user: Principal, id: string, key: unknown, body: unknown) {
    const input = object(body, ['feePiasters']);
    const operation = `parcel:${id}:pickup`;
    return this.mutations.run(user, key, operation, body, async tx => {
      const { rider, order, parcel } = await this.riderParcel(tx, user, id);
      if (parcelStage(order) !== 'RIDER_ASSIGNED') throw new ConflictException('This parcel is not waiting for pickup');
      let feeEntry: string | null = null;
      if (parcel.feePayer === 'SENDER') {
        if (input.feePiasters === undefined || integer(input.feePiasters, 'feePiasters') !== order.deliveryFeePiasters) throw new ConflictException('Collect exactly the delivery fee shown from the sender');
        feeEntry = await this.collectFee(tx, user, key, operation, rider.id, order, 'Parcel fee paid by the sender at pickup');
      } else if (input.feePiasters !== undefined && input.feePiasters !== 0) throw new ConflictException('The recipient pays this fee at the door');
      await tx.parcelDetail.update({ where: { orderId: id }, data: { pickedUpAt: new Date() } });
      await tx.order.update({ where: { id }, data: { status: 'OUT_FOR_DELIVERY', version: { increment: 1 } } });
      await this.reroute(tx, id, { dropPickup: true });
      await emitOrderNotice(tx, id, 'PARCEL_PICKED_UP', `parcel-picked-up:${id}`);
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'PARCEL_PICKED_UP', entityKind: 'Order', entityId: id, detailJson: { feeEntry } } });
      return { orderId: id, stage: 'PICKED_UP' as ParcelStage, feeEntry };
    });
  }

  async deliver(user: Principal, id: string, key: unknown, body: unknown) {
    const input = object(body, ['code', 'feePiasters']);
    const operation = `parcel:${id}:deliver`;
    const replay = await this.mutations.replay(user, key, operation, body); if (replay) return replay;
    await this.checkCode(user, id, input.code, 'PICKED_UP');
    return this.mutations.run(user, key, operation, body, async tx => {
      const { rider, order, parcel } = await this.riderParcel(tx, user, id);
      if (parcelStage(order) !== 'PICKED_UP') throw new ConflictException('This parcel is not out for delivery');
      if (parcel.codeLockedAt || parcel.handoverCode !== input.code) throw new ConflictException('Code changed or locked; try again');
      const entries: string[] = [];
      if (parcel.feePayer === 'RECIPIENT') {
        if (input.feePiasters === undefined || integer(input.feePiasters, 'feePiasters') !== order.deliveryFeePiasters) throw new ConflictException('Collect exactly the delivery fee shown from the recipient');
        const fee = await this.collectFee(tx, user, key, operation, rider.id, order, 'Parcel fee paid by the recipient at the door'); if (fee) entries.push(fee);
      } else if (input.feePiasters !== undefined && input.feePiasters !== 0) throw new ConflictException('The sender already paid this fee');
      const commission = await this.accrueCommission(tx, user, key, operation, rider.id, order); if (commission) entries.push(commission);
      await tx.parcelDetail.update({ where: { orderId: id }, data: { deliveredAt: new Date() } });
      await closeLiveOrder(tx, id, 'DELIVERED');
      await emitOrderNotice(tx, id, 'PARCEL_DELIVERED', `parcel-delivered:${id}`);
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'PARCEL_DELIVERED', entityKind: 'Order', entityId: id, detailJson: { entries, feePayer: parcel.feePayer } } });
      return { orderId: id, stage: 'DELIVERED' as ParcelStage, entries };
    });
  }

  /** Nobody took the parcel at the door: the Rider brings it back to the sender. */
  async failed(user: Principal, id: string, key: unknown, body: unknown) {
    const reason = text(object(body, ['reason']).reason, 'reason', 500);
    return this.mutations.run(user, key, `parcel:${id}:failed`, body, async tx => {
      const { order, parcel } = await this.riderParcel(tx, user, id);
      if (parcelStage(order) !== 'PICKED_UP') throw new ConflictException('Only a parcel out for delivery can come back');
      await tx.parcelDetail.update({ where: { orderId: id }, data: { returnStartedAt: new Date(), returnReason: reason } });
      await tx.order.update({ where: { id }, data: { version: { increment: 1 } } });
      await this.reroute(tx, id, { returnTo: { lat: Number(parcel.pickupLat), lng: Number(parcel.pickupLng) } });
      await emitOrderNotice(tx, id, 'PARCEL_RETURNING', `parcel-returning:${id}`);
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'PARCEL_RETURN_STARTED', entityKind: 'Order', entityId: id, detailJson: { reason } } });
      return { orderId: id, stage: 'RETURNING' as ParcelStage };
    });
  }

  /** Cash the sender hands over when the parcel comes back: the trip back, plus the trip there if the recipient was to pay it. */
  private returnCash(o: { deliveryFeePiasters: number }, feeCollected: boolean) {
    return returnFeeOf(o) + (feeCollected ? 0 : o.deliveryFeePiasters);
  }

  /**
   * The sender has the parcel back, gave the Rider the same code and paid for the trip back (owner decision D17, as
   * Uber charges the sender for a return). The order keeps one live fee row: when the sender already paid at pickup,
   * that row is reversed and recorded again with both trips, so the ledger, the Rider's statement and the reports
   * count each pound once. The commission on both trips accrues in one row.
   */
  async returned(user: Principal, id: string, key: unknown, body: unknown) {
    const input = object(body, ['code', 'feePiasters']);
    const operation = `parcel:${id}:returned`;
    const replay = await this.mutations.replay(user, key, operation, body); if (replay) return replay;
    await this.checkCode(user, id, input.code, 'RETURNING');
    return this.mutations.run(user, key, operation, body, async tx => {
      const { rider, order, parcel } = await this.riderParcel(tx, user, id);
      if (parcelStage(order) !== 'RETURNING') throw new ConflictException('This parcel is not coming back');
      if (parcel.codeLockedAt || parcel.handoverCode !== input.code) throw new ConflictException('Code changed or locked; try again');
      const earlier = await tx.cashLedgerEntry.findFirst({ where: { kind: 'CUSTOMER_FEE_COLLECTION', orderId: id, reversedBy: null } });
      const cash = this.returnCash(order, !!earlier);
      if (input.feePiasters === undefined || integer(input.feePiasters, 'feePiasters') !== cash) throw new ConflictException('Collect exactly the return fee shown from the sender');
      const entries: string[] = [];
      const total = order.deliveryFeePiasters + returnFeeOf(order);
      if (earlier) {
        entries.push((await tx.cashLedgerEntry.create({ data: { kind: 'REVERSAL', amountPiasters: earlier.amountPiasters, riderId: earlier.riderId, orderId: id, customerId: earlier.customerId, reversalOfId: earlier.id,
          actorId: user.id, actorRole: user.role, note: 'Parcel came back: the fee paid at pickup is recorded again with the return fee', occurredAt: new Date(), idempotencyKey: ledgerKey(user, key, `${operation}:reversal`) } })).id);
      }
      entries.push((await tx.cashLedgerEntry.create({ data: { kind: 'CUSTOMER_FEE_COLLECTION', revision: await this.nextRevision(tx, 'CUSTOMER_FEE_COLLECTION', id), amountPiasters: total, riderId: rider.id, orderId: id, customerId: order.customerId,
        actorId: user.id, actorRole: user.role, occurredAt: new Date(), idempotencyKey: ledgerKey(user, key, `${operation}:fee`),
        note: earlier ? `Parcel fee ${order.deliveryFeePiasters} paid by the sender at pickup and return fee ${returnFeeOf(order)} paid by the sender at return`
          : `Parcel fee ${order.deliveryFeePiasters} and return fee ${returnFeeOf(order)} paid by the sender at return (the recipient did not take it)` } })).id);
      const commission = await this.accrueCommission(tx, user, key, operation, rider.id, { id, commissionPiasters: order.commissionPiasters + returnCommissionOf(order) });
      if (commission) entries.push(commission);
      await tx.parcelDetail.update({ where: { orderId: id }, data: { returnedAt: new Date() } });
      await closeLiveOrder(tx, id, 'CANCELLED');
      await emitOrderNotice(tx, id, 'PARCEL_RETURNED', `parcel-returned:${id}`);
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'PARCEL_RETURNED', entityKind: 'Order', entityId: id, detailJson: { entries, collectedPiasters: cash, totalFeePiasters: total } } });
      return { orderId: id, stage: 'RETURNED' as ParcelStage, entries };
    });
  }

  /**
   * The Rider refuses the parcel at pickup because it breaks the sending rules (a prohibited item, not sealed, bigger
   * than the size chosen) or the sender is not there. The parcel is cancelled at no cost and the sender sees why.
   */
  async refuse(user: Principal, id: string, key: unknown, body: unknown) {
    const input = object(body, ['reason', 'note']);
    const reason: ParcelRefusal = oneOf(input.reason, parcelPolicy.refusals, 'reason'), note = optional(input.note, 'note', 300);
    return this.mutations.run(user, key, `parcel:${id}:refuse`, body, async tx => {
      const { order } = await this.riderParcel(tx, user, id);
      if (parcelStage(order) !== 'RIDER_ASSIGNED') throw new ConflictException('A parcel can be refused only before pickup');
      await tx.parcelDetail.update({ where: { orderId: id }, data: { refusedReason: reason } });
      await closeLiveOrder(tx, id, 'CANCELLED');
      await emitOrderNotice(tx, id, 'ORDER_CANCELLATION', `parcel-refused:${id}`);
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'PARCEL_REFUSED_AT_PICKUP', entityKind: 'Order', entityId: id, detailJson: { reason, note } } });
      return { orderId: id, stage: 'CANCELLED' as ParcelStage, refusedReason: reason };
    });
  }

  /**
   * The sender reports a damaged, incomplete or missing parcel within the claim window after it was delivered or
   * brought back. It opens (or adds to) one support case; support decides. Goods are not insured: what the platform
   * gives back is at most the delivery fee (PARCELS.md, D17).
   */
  async claim(user: Principal, id: string, key: unknown, body: unknown) {
    const input = object(body, ['problem', 'details']);
    const problem: ParcelClaim = oneOf(input.problem, parcelPolicy.claims, 'problem'), details = text(input.details, 'details', 1000);
    return this.mutations.run(user, key, `parcel:${id}:claim`, body, async tx => {
      await currentCustomer(tx, user);
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${id} FOR UPDATE`;
      const order = await tx.order.findFirst({ where: { id, kind: 'PARCEL', customerId: user.id }, select: { regionId: true, parcel: { select: { deliveredAt: true, returnedAt: true } } } });
      if (!order) throw new NotFoundException();
      if (!order.parcel!.deliveredAt && !order.parcel!.returnedAt) throw new ConflictException('Report a problem once the parcel was delivered or brought back');
      if (!claimUntil(order.parcel!)) throw new ConflictException(`Problems are reported within ${parcelPolicy.claimHours} hours`);
      const photos = await tx.parcelPhoto.count({ where: { orderId: id, stage: 'CLAIM' } });
      const now = new Date(), message = `Parcel claim (${problem}): ${details}${photos ? ` [${photos} photo(s) on the parcel]` : ''}`;
      const open = await tx.supportTicket.findFirst({ where: { orderId: id, openedById: user.id, topic: 'ITEMS', status: { not: 'RESOLVED' } }, select: { id: true } });
      const ticket = open
        ? (await tx.supportMessage.create({ data: { ticketId: open.id, authorId: user.id, fromStaff: false, body: message } }), await tx.supportTicket.update({ where: { id: open.id }, data: { lastMessageAt: now, openerReadAt: now, status: 'OPEN', version: { increment: 1 } }, select: { id: true } }))
        : await tx.supportTicket.create({ data: { regionId: order.regionId, openedById: user.id, orderId: id, topic: 'ITEMS', createdAt: now, lastMessageAt: now, openerReadAt: now, messages: { create: { authorId: user.id, fromStaff: false, body: message } } }, select: { id: true } });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'PARCEL_CLAIM_OPENED', entityKind: 'Order', entityId: id, detailJson: { problem, supportTicketId: ticket.id, photos } } });
      return { orderId: id, problem, supportTicketId: ticket.id, photos };
    });
  }

  // ---- Photos ------------------------------------------------------------------------------------------------------

  private async addPhoto(tx: Tx, user: Principal, id: string, stage: ParcelPhotoStage, picture: { bytes: Buffer; width: number; height: number }, sha256: string) {
    if (await tx.parcelPhoto.count({ where: { orderId: id, stage } }) >= parcelPhotosPerStage) throw new ConflictException(`At most ${parcelPhotosPerStage} photos at this step`);
    const photo = await tx.parcelPhoto.create({ data: { orderId: id, stage, bytes: new Uint8Array(picture.bytes), width: picture.width, height: picture.height, sha256, uploadedById: user.id }, select: { id: true, width: true, height: true, uploadedAt: true } });
    await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'PARCEL_PHOTO_ADDED', entityKind: 'Order', entityId: id, detailJson: { photoId: photo.id, stage } } });
    return { photoId: photo.id, stage, width: photo.width, height: photo.height, uploadedAt: photo.uploadedAt };
  }

  /** The assigned Rider photographs the parcel at the step it is at: pickup, handover, or back at the sender. */
  async riderPhoto(user: Principal, id: string, key: unknown, request: Parameters<typeof readPicture>[0]) {
    const { order } = await this.riderParcel(this.db, user, id, false);
    const stage = riderPhotoStage[parcelStage(order)];
    if (!stage) throw new ConflictException('Photos are taken at pickup, at the handover or when the parcel comes back');
    await this.photoUploads.hit(this.db, user.id);
    const picture = cleanJpeg(await readPicture(request)), sha256 = createHash('sha256').update(picture.bytes).digest('hex');
    return this.mutations.run(user, key, `parcel:${id}:photo`, { sha256 }, async tx => {
      const { order: locked } = await this.riderParcel(tx, user, id);
      if (riderPhotoStage[parcelStage(locked)] !== stage) throw new ConflictException('The parcel moved to another step; take the photo again');
      return this.addPhoto(tx, user, id, stage, picture, sha256);
    });
  }

  /** The sender adds a photo of the problem, within the same window as the report itself. */
  async claimPhoto(user: Principal, id: string, key: unknown, request: Parameters<typeof readPicture>[0]) {
    await currentCustomer(this.db, user);
    const window = async (db: Tx) => {
      const order = await db.order.findFirst({ where: { id, kind: 'PARCEL', customerId: user.id }, select: { parcel: { select: { deliveredAt: true, returnedAt: true } } } });
      if (!order) throw new NotFoundException();
      if (!claimUntil(order.parcel!)) throw new ConflictException(`Photos of a problem are added within ${parcelPolicy.claimHours} hours of the delivery or return`);
    };
    await window(this.db);
    await this.photoUploads.hit(this.db, user.id);
    const picture = cleanJpeg(await readPicture(request)), sha256 = createHash('sha256').update(picture.bytes).digest('hex');
    return this.mutations.run(user, key, `parcel:${id}:claim-photo`, { sha256 }, async tx => {
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${id} FOR UPDATE`;
      await window(tx);
      return this.addPhoto(tx, user, id, 'CLAIM', picture, sha256);
    });
  }

  /** One photo, to the sender, to the Rider carrying the parcel (not the sender's claim photos), or to regional staff. */
  async photo(user: Principal, id: string, photoId: string) {
    const order = await this.db.order.findFirst({ where: { id, kind: 'PARCEL' }, select: { customerId: true, regionId: true, dispatchAssignment: { select: { active: true, route: { select: { riderId: true } } } } } });
    if (!order) throw new NotFoundException();
    let stages: string[] | undefined;
    if (user.role === 'CUSTOMER') { await currentCustomer(this.db, user); if (order.customerId !== user.id) throw new NotFoundException(); }
    else if (user.role === 'RIDER') {
      const rider = await riderSelf(this.db, user);
      if (!order.dispatchAssignment?.active || order.dispatchAssignment.route.riderId !== rider.id) throw new NotFoundException();
      stages = ['PICKUP', 'HANDOVER', 'RETURN'];
    } else await this.staffRegion(this.db, user, order.regionId);
    const photo = await this.db.parcelPhoto.findFirst({ where: { id: photoId, orderId: id, ...(stages ? { stage: { in: stages } } : {}) }, select: { bytes: true } });
    if (!photo) throw new NotFoundException();
    // Cleared by the retention job once the parcel had long finished: the row stays, the picture does not.
    if (!photo.bytes) throw new GoneException('This photo was deleted when its keeping period ended');
    return new StreamableFile(Buffer.from(photo.bytes), { type: 'image/jpeg' });
  }

  // ---- Staff -------------------------------------------------------------------------------------------------------

  async staffList(user: Principal, query: unknown) {
    const input = object(query ?? {}, ['regionId']), regionId = text(input.regionId, 'regionId', 64);
    await this.staffRegion(this.db, user, regionId);
    const rows = await this.db.order.findMany({ where: { kind: 'PARCEL', regionId }, orderBy: { createdAt: 'desc' }, take: 100, select: { ...parcelSelect, customer: { select: { displayName: true } } } });
    return rows.map(o => {
      const p = o.parcel!;
      // What the ledger holds now (live rows only): a return adds the trip back to both the cash and the commission.
      const live = (kind: string) => o.cashLedgerEntries.filter(e => e.kind === kind).reduce((s, e) => s + e.amountPiasters, 0);
      return { collectedPiasters: live('CUSTOMER_FEE_COLLECTION'), commissionAccruedPiasters: live('RIDER_COMMISSION_ACCRUAL'), returnFeePiasters: returnFeeOf(o), id: o.id, stage: parcelStage(o), status: o.status, createdAt: o.createdAt, sender: o.customer.displayName, pickupText: p.pickupText, dropoffText: o.destinationText,
        size: p.size, feePayer: p.feePayer, deliveryFeePiasters: o.deliveryFeePiasters, commissionPiasters: o.commissionPiasters, feeCollected: o.cashLedgerEntries.some(e => e.kind === 'CUSTOMER_FEE_COLLECTION'),
        riderName: o.dispatchAssignment?.active ? o.dispatchAssignment.route.rider.user.displayName : null, codeLocked: !!p.codeLockedAt, codeAttempts: p.codeAttempts, returnReason: p.returnReason, refusedReason: p.refusedReason, photos: photosOf(p) };
    });
  }

  /** Support unlocks a code locked by wrong tries, after checking with the sender. Audited with the reason. */
  async unlockCode(user: Principal, id: string, key: unknown, body: unknown) {
    const reason = text(object(body, ['reason']).reason, 'reason', 500);
    return this.mutations.run(user, key, `parcel:${id}:unlock`, body, async tx => {
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${id} FOR UPDATE`;
      const order = await tx.order.findFirst({ where: { id, kind: 'PARCEL' }, select: { regionId: true, parcel: { select: { codeLockedAt: true, codeAttempts: true } } } });
      if (!order) throw new NotFoundException();
      await this.staffRegion(tx, user, order.regionId);
      if (!order.parcel!.codeLockedAt && !order.parcel!.codeAttempts) throw new ConflictException('The code is not locked');
      await tx.parcelDetail.update({ where: { orderId: id }, data: { codeAttempts: 0, codeLockedAt: null } });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'PARCEL_CODE_UNLOCKED', entityKind: 'Order', entityId: id, detailJson: { reason, triesBefore: order.parcel!.codeAttempts } } });
      return { orderId: id, codeLocked: false };
    });
  }
}

const key = (r: AuthRequest) => r.headers['idempotency-key'];
const id = (value: string) => text(value, 'id', 64);

@Controller('api/parcels')
class ParcelController {
  constructor(private readonly parcels: ParcelService) {}
  @Get('availability') @Header('Cache-Control', 'no-store') availability(@Req() r: AuthRequest, @Query() q: unknown) { return this.parcels.availability(r.principal, q); }
  @Post('quotes') @Header('Cache-Control', 'no-store') quote(@Req() r: AuthRequest, @Body() b: unknown) { return this.parcels.quote(r.principal, key(r), b); }
  @Get('rider') @Header('Cache-Control', 'no-store') riderParcels(@Req() r: AuthRequest) { return this.parcels.riderParcels(r.principal); }
  @Post('rider/:id/pickup') @Header('Cache-Control', 'no-store') pickup(@Req() r: AuthRequest, @Param('id') v: string, @Body() b: unknown) { return this.parcels.pickup(r.principal, id(v), key(r), b); }
  @Post('rider/:id/delivery') @Header('Cache-Control', 'no-store') deliver(@Req() r: AuthRequest, @Param('id') v: string, @Body() b: unknown) { return this.parcels.deliver(r.principal, id(v), key(r), b); }
  @Post('rider/:id/failed') @Header('Cache-Control', 'no-store') failed(@Req() r: AuthRequest, @Param('id') v: string, @Body() b: unknown) { return this.parcels.failed(r.principal, id(v), key(r), b); }
  @Post('rider/:id/returned') @Header('Cache-Control', 'no-store') returned(@Req() r: AuthRequest, @Param('id') v: string, @Body() b: unknown) { return this.parcels.returned(r.principal, id(v), key(r), b); }
  @Post('rider/:id/refuse') @Header('Cache-Control', 'no-store') refuse(@Req() r: AuthRequest, @Param('id') v: string, @Body() b: unknown) { return this.parcels.refuse(r.principal, id(v), key(r), b); }
  @Post('rider/:id/photos') @Header('Cache-Control', 'no-store') riderPhoto(@Req() r: AuthRequest & AsyncIterable<Buffer>, @Param('id') v: string) { return this.parcels.riderPhoto(r.principal, id(v), key(r), r); }
  @Post(':id/photos') @Header('Cache-Control', 'no-store') claimPhoto(@Req() r: AuthRequest & AsyncIterable<Buffer>, @Param('id') v: string) { return this.parcels.claimPhoto(r.principal, id(v), key(r), r); }
  @Get(':id/photos/:photoId') @Header('Cache-Control', 'private, no-store') photo(@Req() r: AuthRequest, @Param('id') v: string, @Param('photoId') p: string) { return this.parcels.photo(r.principal, id(v), id(p)); }
  @Post(':id/claim') @Header('Cache-Control', 'no-store') claim(@Req() r: AuthRequest, @Param('id') v: string, @Body() b: unknown) { return this.parcels.claim(r.principal, id(v), key(r), b); }
  @Get('staff') @Header('Cache-Control', 'no-store') staff(@Req() r: AuthRequest, @Query() q: unknown) { return this.parcels.staffList(r.principal, q); }
  @Post(':id/unlock-code') @Header('Cache-Control', 'no-store') unlock(@Req() r: AuthRequest, @Param('id') v: string, @Body() b: unknown) { return this.parcels.unlockCode(r.principal, id(v), key(r), b); }
  @Get() @Header('Cache-Control', 'no-store') list(@Req() r: AuthRequest) { return this.parcels.list(r.principal); }
  @Post() @Header('Cache-Control', 'no-store') create(@Req() r: AuthRequest, @Body() b: unknown) { return this.parcels.create(r.principal, key(r), b); }
  @Get(':id') @Header('Cache-Control', 'no-store') read(@Req() r: AuthRequest, @Param('id') v: string) { return this.parcels.read(r.principal, id(v)); }
  @Post(':id/cancel') @Header('Cache-Control', 'no-store') cancel(@Req() r: AuthRequest, @Param('id') v: string, @Body() b: unknown) { return this.parcels.cancel(r.principal, id(v), key(r), b); }
}

@Module({ imports: [LogisticsModule], controllers: [ParcelController], providers: [ParcelService, Mutations] })
export class ParcelModule {}
