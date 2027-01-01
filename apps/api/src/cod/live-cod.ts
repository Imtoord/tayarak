import { itemsRemovable } from '../commerce/item-removal';
import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Header, Injectable, Module, NotFoundException, Param, Post, Query, Req } from '@nestjs/common';
import { CashLedgerAnswer, CashLedgerKind, Prisma, UserRole, VehicleType } from '@prisma/client';
import { createHash } from 'node:crypto';
import { putBack } from '../commerce/stock';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { riderSelf } from '../logistics/controls';
import { branchScope, currentCustomer } from '../commerce/access';
import { cancelLiveOrder, closeLiveOrder, dropStops, refuseVendorOrder, restorePickupStop } from '../commerce/orders';
import { customerMayCancelPickup, noShowOpensAt, noShowReason, pickupView } from '../commerce/pickup';
import { deliveryPhotos, orderPhotoFacts } from './order-photos';
import { settleAfterCommit } from '../referrals/engine';
import { integer, object, text } from '../validation';
import { assertLiveRegion, endedOrderStatuses, liveCodRules } from './live-config';
import { regionsSwitchedOff, switchedOff } from '../management/region-services';
import { promotionsApproved } from '../promotions/gate';
import { routableVehicle, vehicleOrder, vehiclesOnline } from '../logistics/region-vehicles';
import { canRequestCancellation, livePayable, proposalView, shopCash, shownProposal } from '../commerce/substitution-rules';
import { cairoLocal } from '../commerce/scheduled';
import { emitOrderNotice } from '../commerce/order-notices';
import { liveChatEnabled } from '../chat/chat';
import { liveReturnWindowHours } from './live-return-config';
import { commissionDue } from './commission-due';
import { accrueShopCommission, settleReturnCommission } from './shop-commission';
import { statementPeriod } from './statement-period';
import { requestOrigin } from '../request-context';

/**
 * The real cash-on-delivery lifecycle after an order is placed (roadmap F3c–F3h). Every money movement is one row in
 * the append-only CashLedgerEntry (docs/production/LEDGER.md); PostgreSQL checks the parties, the amounts and the
 * one-live-row rule. Every route answers 503 outside LIVE_COD_REGIONS. Nothing here touches a sandbox table, and the
 * ledger refuses a sandbox order.
 *
 * 1. Pickup (one tap, by the Rider): paying the shop the exact goods amount and taking the goods are recorded together.
 *    The shop is told at once. It confirms nothing, but may dispute the payment, which opens a support request.
 * 2. Delivery: the Rider records collecting the goods (one row per shop) and the delivery fee (its own row); the
 *    commission on the fee is accrued. The customer may confirm or dispute receipt.
 * 3. Cancellation and returns: a shop part not yet paid for is restocked at once; a paid part waits until the shop has
 *    given the Rider's money back (a refund row the shop confirms) and has its goods again. No refund goes to the
 *    customer: under cash on delivery the customer has paid nothing before delivery.
 * 4. Commission: finance records a Rider's payment, and that confirms it (one person is enough). Any correction is a
 *    reversal that one staff member requests and another approves. A row that only the delivery itself writes comes back
 *    the same way once the delivery is over: one asks to record the reversed row again, another approves.
 */

type Tx = Prisma.TransactionClient;
const staffRoles: UserRole[] = ['SUPPORT', 'FINANCE', 'ADMIN', 'SUPER_ADMIN'];
const moneyRoles: UserRole[] = ['FINANCE', 'ADMIN', 'SUPER_ADMIN'];
const answers: CashLedgerAnswer[] = ['CONFIRMED', 'DISPUTED'];
const piasters = (value: unknown, name: string) => { const n = integer(value, name); if (n < 1 || n > 100_000_000) throw new BadRequestException(`Invalid ${name}`); return n; };
const optionalText = (value: unknown, name: string, max: number) => value === undefined || value === null ? null : text(value, name, max);
const ledgerKey = (user: Principal, key: unknown, operation: string) => createHash('sha256').update(`${user.id}:${String(key)}:${operation}`).digest('hex');
const live = { reversedBy: null } as const;
/** Rows only a step of the delivery writes. Every other kind has its own staff step that can simply be done again. */
const deliveryKinds: CashLedgerKind[] = ['MERCHANT_GOODS_PAYMENT', 'MERCHANT_GOODS_REFUND', 'CUSTOMER_GOODS_COLLECTION', 'CUSTOMER_FEE_COLLECTION', 'RIDER_COMMISSION_ACCRUAL', 'ANYTHING_GOODS_PURCHASE', 'ANYTHING_GOODS_COLLECTION'];

/**
 * The same receipt and amount from one Rider is the same cash: a second press, or a retry with a new key after a lost
 * answer, records nothing. The caller holds the Rider's row, so two requests at once see each other. Another receipt or
 * another amount stays free: a Rider may pay in parts.
 */
export async function refuseRepeatedPayment(tx: Tx, kind: 'RIDER_COMMISSION_PAYMENT' | 'RIDER_CHARGE_PAYMENT', riderId: string, evidenceReference: string, amountPiasters: number) {
  if (await tx.cashLedgerEntry.count({ where: { kind, riderId, evidenceReference, amountPiasters, ...live } })) throw new ConflictException('This payment is already recorded with the same receipt and amount');
}

type Paid = { id: string; kind: CashLedgerKind };
async function answerPayment(tx: Tx, user: Principal, entry: Paid, answer: CashLedgerAnswer, note: string | null, idempotencyKey: string) {
  await tx.cashLedgerAcknowledgement.create({ data: { entryId: entry.id, answer, actorId: user.id, actorRole: user.role, note, idempotencyKey } });
  await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: `${entry.kind === 'RIDER_CHARGE_PAYMENT' ? 'RIDER_CHARGE_PAYMENT' : 'LIVE_COMMISSION_PAYMENT'}_${answer === 'CONFIRMED' ? 'CONFIRMED' : 'DISPUTED'}`, entityKind: 'CashLedgerEntry', entityId: entry.id } });
}
/** A Rider's payment to the platform is confirmed by whoever took the money and recorded it. A wrong one is reversed. */
export const confirmPayment = (tx: Tx, user: Principal, entry: Paid, idempotencyKey: string) => answerPayment(tx, user, entry, 'CONFIRMED', null, idempotencyKey);

const decisionOf = (requestId: string) => `live:reversal-request:${requestId}:decision`;
/** `approve` of a request is either absent (it waits) or true (decided in the same step). */
const atOnce = (value: unknown) => { if (value !== undefined && value !== true) throw new BadRequestException('approve must be true when sent'); return value === true; };

async function staffRegion(tx: Tx, user: Principal, regionId: string, roles: UserRole[] = staffRoles) {
  if (!roles.includes(user.role)) throw new ForbiddenException();
  if (user.role === 'SUPER_ADMIN') return;
  if (!await tx.regionMembership.findFirst({ where: { userId: user.id, regionId, user: { isActive: true, role: user.role } } })) throw new NotFoundException();
}

@Injectable()
export class LiveCodService {
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations) {}

  /** The Rider's own active real order, locked, with its shop parts. */
  private async riderOrder(tx: Tx, user: Principal, orderId: string) {
    const rider = await riderSelf(tx, user);
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
    // A personal ride has its own steps (rides/rides.ts); here it does not exist.
    const order = await tx.order.findFirst({ where: { id: orderId, kind: 'STORE', ride: null, isSandbox: false, dispatchAssignment: { active: true, route: { riderId: rider.id } } }, include: { vendorOrders: { include: { items: true } } } });
    if (!order) throw new NotFoundException();
    assertLiveRegion(order.regionId);
    return { rider, order };
  }
  private async riderVendorOrder(tx: Tx, user: Principal, vendorOrderId: string) {
    const child = await tx.vendorOrder.findUnique({ where: { id: vendorOrderId }, select: { orderId: true } });
    if (!child) throw new NotFoundException();
    const { rider, order } = await this.riderOrder(tx, user, child.orderId);
    return { rider, order, vendor: order.vendorOrders.find(v => v.id === vendorOrderId)! };
  }
  /** The shop's own real shop order, with its parent locked. */
  private async shopVendorOrder(tx: Tx, user: Principal, vendorOrderId: string) {
    const found = await tx.vendorOrder.findFirst({ where: { id: vendorOrderId, branch: branchScope(user), order: { isSandbox: false } }, select: { orderId: true } });
    if (!found) throw new NotFoundException();
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${found.orderId} FOR UPDATE`;
    const vendor = await tx.vendorOrder.findUniqueOrThrow({ where: { id: vendorOrderId }, include: { order: true, items: true } });
    assertLiveRegion(vendor.order.regionId);
    return vendor;
  }
  private async latest(tx: Tx, kind: CashLedgerKind, vendorOrderId: string) {
    return tx.cashLedgerEntry.findFirst({ where: { kind, vendorOrderId, ...live }, orderBy: { revision: 'desc' }, include: { acknowledgement: true } });
  }
  private async nextRevision(tx: Tx, kind: CashLedgerKind, orderId: string, vendorOrderId: string | null) {
    const last = await tx.cashLedgerEntry.findFirst({ where: { kind, orderId, vendorOrderId }, orderBy: { revision: 'desc' }, select: { revision: true } });
    return (last?.revision ?? 0) + 1;
  }

  // ---- Rider -------------------------------------------------------------------------------------------------------

  async riderOrders(user: Principal) {
    const rider = await riderSelf(this.db, user);
    const orders = await this.db.order.findMany({ where: { kind: 'STORE', ride: null, isSandbox: false, dispatchAssignment: { active: true, route: { riderId: rider.id } } }, orderBy: { createdAt: 'asc' },
      select: { id: true, status: true, version: true, regionId: true, destinationText: true, destinationLat: true, destinationLng: true, deliveryFeePiasters: true, productsTotalPiasters: true,
        vendorOrders: { select: { id: true, status: true, version: true, itemTotalPiasters: true, shopDiscountPiasters: true, branch: { select: { id: true, label: true, addressText: true, latitude: true, longitude: true, vendor: { select: { name: true } } } },
          // What to pick up: every line with what is left on it after a substitution (F10.9).
          items: { orderBy: { id: 'asc' }, select: { id: true, productNameSnapshot: true, optionsSnapshot: true, qty: true, removedQty: true, unitPricePiasters: true, replacesItemId: true } } } },
        photos: deliveryPhotos,
        cashLedgerEntries: { where: live, select: { id: true, kind: true, vendorOrderId: true, amountPiasters: true, recordedAt: true, acknowledgement: { select: { answer: true } } } } } });
    const chatOff = await regionsSwitchedOff(this.db, 'CHAT');
    // cashPiasters: what the Rider pays this shop and collects for it (the goods minus a shop-funded discount).
    return orders.map(({ photos, ...o }) => ({ ...o, vendorOrders: o.vendorOrders.map(v => ({ ...v, cashPiasters: shopCash(v) })), deliveryPhotos: orderPhotoFacts(photos), chatAvailable: liveChatEnabled() && !chatOff.has(o.regionId), toCollectPiasters: o.vendorOrders.filter(v => v.status === 'PICKED_UP').reduce((sum, v) => sum + shopCash(v), 0) + o.deliveryFeePiasters }));
  }

  async payShop(user: Principal, vendorOrderId: string, key: unknown, body: unknown) {
    const input = object(body, ['amountPiasters', 'evidenceReference']), amount = piasters(input.amountPiasters, 'amountPiasters'), evidence = optionalText(input.evidenceReference, 'evidenceReference', 120);
    const operation = `live:vendor-order:${vendorOrderId}:payment`;
    return this.mutations.run(user, key, operation, body, async tx => {
      const { rider, order, vendor } = await this.riderVendorOrder(tx, user, vendorOrderId);
      // Checked here too: an order left waiting by the old cancellation could still show a READY part.
      if (['CANCELLATION_REQUESTED', 'CANCELLED', 'DISPUTED'].includes(order.status)) throw new ConflictException('This order is being cancelled or disputed');
      if (vendor.status !== 'READY') throw new ConflictException('The shop has not marked these goods ready');
      if (amount !== shopCash(vendor)) throw new ConflictException('Pay the shop exactly the goods total of this order');
      if (await this.latest(tx, 'MERCHANT_GOODS_PAYMENT', vendorOrderId)) throw new ConflictException('This payment is already recorded');
      const row = await tx.cashLedgerEntry.create({ data: { kind: 'MERCHANT_GOODS_PAYMENT', revision: await this.nextRevision(tx, 'MERCHANT_GOODS_PAYMENT', order.id, vendorOrderId), amountPiasters: amount, riderId: rider.id, orderId: order.id, vendorOrderId, branchId: vendor.branchId,
        actorId: user.id, actorRole: user.role, evidenceReference: evidence, occurredAt: new Date(), idempotencyKey: ledgerKey(user, key, operation) } });
      const orderStatus = await this.pickedUp(tx, user, { id: vendorOrderId, orderId: order.id, branchId: vendor.branchId }, row.id);
      await emitOrderNotice(tx, order.id, 'LIVE_SHOP_PAID', `live-paid:${row.id}`, vendorOrderId);
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'LIVE_SHOP_PAID', entityKind: 'VendorOrder', entityId: vendorOrderId, detailJson: { entryId: row.id, amountPiasters: amount } } });
      return { entryId: row.id, amountPiasters: amount, status: 'PICKED_UP', orderStatus };
    });
  }

  /** The goods left the shop: its stop goes, and the order moves on once nothing is left to pick up. */
  private async pickedUp(tx: Tx, user: Principal, vendor: { id: string; orderId: string; branchId: string }, paymentEntryId: string) {
    await tx.vendorOrder.update({ where: { id: vendor.id }, data: { status: 'PICKED_UP', version: { increment: 1 } } });
    await dropStops(tx, vendor.orderId, stop => stop.kind === 'PICKUP' && (stop.vendorOrderId === vendor.id || stop.key === vendor.branchId));
    const waiting = await tx.vendorOrder.count({ where: { orderId: vendor.orderId, status: { notIn: ['PICKED_UP', 'CANCELLED', 'RETURNED'] } } });
    const status = waiting ? 'PICKING_UP' : 'OUT_FOR_DELIVERY';
    await tx.order.update({ where: { id: vendor.orderId }, data: { status, version: { increment: 1 } } });
    await emitOrderNotice(tx, vendor.orderId, 'LIVE_PICKED_UP', `live-picked-up:${paymentEntryId}`, vendor.id);
    await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'LIVE_GOODS_HANDED_OVER', entityKind: 'VendorOrder', entityId: vendor.id, detailJson: { paymentEntryId } } });
    return status;
  }

  /** The shop gives the Rider back the money for goods that will not be delivered (cancellation or return). */
  async shopRefund(user: Principal, vendorOrderId: string, key: unknown, body: unknown) {
    const input = object(body, ['evidenceReference']), evidence = optionalText(input.evidenceReference, 'evidenceReference', 120);
    const operation = `live:vendor-order:${vendorOrderId}:refund`;
    return this.mutations.run(user, key, operation, body, async tx => {
      const { rider, order, vendor } = await this.riderVendorOrder(tx, user, vendorOrderId);
      if (order.status !== 'CANCELLATION_REQUESTED' && vendor.status !== 'RETURN_REQUESTED') throw new ConflictException('Only a cancelled or returned shop part is refunded');
      const paid = await this.latest(tx, 'MERCHANT_GOODS_PAYMENT', vendorOrderId);
      if (!paid) throw new ConflictException('Nothing was paid to this shop');
      if (await this.latest(tx, 'MERCHANT_GOODS_REFUND', vendorOrderId)) throw new ConflictException('This refund is already recorded');
      const row = await tx.cashLedgerEntry.create({ data: { kind: 'MERCHANT_GOODS_REFUND', revision: await this.nextRevision(tx, 'MERCHANT_GOODS_REFUND', order.id, vendorOrderId), amountPiasters: paid.amountPiasters, riderId: rider.id, orderId: order.id, vendorOrderId, branchId: vendor.branchId,
        actorId: user.id, actorRole: user.role, evidenceReference: evidence, occurredAt: new Date(), idempotencyKey: ledgerKey(user, key, operation) } });
      await emitOrderNotice(tx, order.id, 'LIVE_SHOP_REFUND', `live-refund:${row.id}`, vendorOrderId);
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'LIVE_SHOP_REFUND_RECORDED', entityKind: 'VendorOrder', entityId: vendorOrderId, detailJson: { entryId: row.id, amountPiasters: paid.amountPiasters } } });
      return { entryId: row.id, amountPiasters: paid.amountPiasters, awaiting: 'SHOP_CONFIRMATION' };
    });
  }

  async deliver(user: Principal, orderId: string, key: unknown, body: unknown) {
    const input = object(body, ['goodsPiasters', 'feePiasters', 'evidenceReference']), evidence = optionalText(input.evidenceReference, 'evidenceReference', 120);
    const goods = integer(input.goodsPiasters, 'goodsPiasters'), fee = integer(input.feePiasters, 'feePiasters');
    const operation = `live:order:${orderId}:delivery`;
    const result = await this.mutations.run(user, key, operation, body, async tx => {
      const { rider, order } = await this.riderOrder(tx, user, orderId);
      if (order.status === 'CANCELLATION_REQUESTED' || order.status === 'DISPUTED') throw new ConflictException('This order is being cancelled or disputed');
      const open = order.vendorOrders.filter(v => !['CANCELLED', 'RETURNED'].includes(v.status));
      if (!open.length || open.some(v => v.status !== 'PICKED_UP')) throw new ConflictException('Pick up every shop part first');
      const expected = open.reduce((sum, v) => sum + shopCash(v), 0);
      // Only a shop-funded product discount reaches a real order, and it lives on the shop's part (shopCash). Anything
      // else on the order (a delivery discount, or a goods discount no shop part carries) has no cash rule yet (D12).
      if (order.deliveryDiscountPiasters > 0 || order.goodsDiscountPiasters !== order.vendorOrders.reduce((sum, v) => sum + v.shopDiscountPiasters, 0)) throw new ConflictException('A discounted real order waits for the D12 accounting rules');
      if (goods !== expected || fee !== order.deliveryFeePiasters) throw new ConflictException('Collect exactly the goods total and the delivery fee shown');
      const at = new Date(), rows: string[] = [];
      for (const v of open) {
        const row = await tx.cashLedgerEntry.create({ data: { kind: 'CUSTOMER_GOODS_COLLECTION', revision: await this.nextRevision(tx, 'CUSTOMER_GOODS_COLLECTION', order.id, v.id), amountPiasters: shopCash(v), riderId: rider.id, orderId: order.id, vendorOrderId: v.id, customerId: order.customerId,
          actorId: user.id, actorRole: user.role, evidenceReference: evidence, occurredAt: at, idempotencyKey: ledgerKey(user, key, `${operation}:goods:${v.id}`) } });
        rows.push(row.id);
        await tx.vendorOrder.update({ where: { id: v.id }, data: { status: 'DELIVERED', version: { increment: 1 } } });
        // The shop's own account with the platform; the Rider has no part in it.
        await accrueShopCommission(tx, user, v, at, ledgerKey(user, key, `${operation}:shop-commission:${v.id}`));
      }
      if (fee > 0) rows.push((await tx.cashLedgerEntry.create({ data: { kind: 'CUSTOMER_FEE_COLLECTION', revision: await this.nextRevision(tx, 'CUSTOMER_FEE_COLLECTION', order.id, null), amountPiasters: fee, riderId: rider.id, orderId: order.id, customerId: order.customerId,
        actorId: user.id, actorRole: user.role, evidenceReference: evidence, occurredAt: at, idempotencyKey: ledgerKey(user, key, `${operation}:fee`) } })).id);
      if (order.commissionPiasters > 0) rows.push((await tx.cashLedgerEntry.create({ data: { kind: 'RIDER_COMMISSION_ACCRUAL', revision: await this.nextRevision(tx, 'RIDER_COMMISSION_ACCRUAL', order.id, null), amountPiasters: order.commissionPiasters, riderId: rider.id, orderId: order.id,
        actorId: user.id, actorRole: user.role, note: `Commission at ${order.commissionBpsSnapshot ?? 0} bps of the fee, tariff version ${order.pricingRuleVersion ?? 0}`, occurredAt: at, idempotencyKey: ledgerKey(user, key, `${operation}:commission`) } })).id);
      await closeLiveOrder(tx, order.id, 'DELIVERED');
      await emitOrderNotice(tx, order.id, 'LIVE_DELIVERED', `live-delivered:${order.id}`);
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'LIVE_ORDER_DELIVERED', entityKind: 'Order', entityId: order.id, detailJson: { goodsPiasters: goods, feePiasters: fee, commissionPiasters: order.commissionPiasters, entries: rows } } });
      return { orderId: order.id, status: 'DELIVERED', goodsPiasters: goods, feePiasters: fee, commissionPiasters: order.commissionPiasters, entries: rows };
    });
    // The delivery and its cash rows have committed; the referral is decided in its own transaction and can never
    // undo them. A replay settles again, which changes nothing once decided.
    await settleAfterCommit(this.db, orderId);
    return result;
  }

  // ---- Shop --------------------------------------------------------------------------------------------------------

  /** The shop answers the Rider's payment or refund for its part. */
  async shopAnswer(user: Principal, vendorOrderId: string, key: unknown, body: unknown) {
    const input = object(body, ['entryId', 'answer', 'note']), entryId = text(input.entryId, 'entryId', 64), answer = input.answer as CashLedgerAnswer, note = optionalText(input.note, 'note', 500);
    if (!answers.includes(answer)) throw new BadRequestException('Invalid answer');
    const operation = `live:vendor-order:${vendorOrderId}:answer:${entryId}`;
    return this.mutations.run(user, key, operation, body, async tx => {
      const vendor = await this.shopVendorOrder(tx, user, vendorOrderId);
      const entry = await tx.cashLedgerEntry.findFirst({ where: { id: entryId, vendorOrderId: vendor.id, kind: { in: ['MERCHANT_GOODS_PAYMENT', 'MERCHANT_GOODS_REFUND'] }, ...live }, include: { acknowledgement: true } });
      if (!entry) throw new NotFoundException();
      if (entry.acknowledgement) throw new ConflictException('Already answered');
      await tx.cashLedgerAcknowledgement.create({ data: { entryId, answer, actorId: user.id, actorRole: user.role, note, idempotencyKey: ledgerKey(user, key, operation) } });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: answer === 'CONFIRMED' ? 'LIVE_SHOP_CONFIRMED_CASH' : 'LIVE_SHOP_DISPUTED_CASH', entityKind: 'CashLedgerEntry', entityId: entryId, detailJson: { kind: entry.kind, amountPiasters: entry.amountPiasters } } });
      // The goods may already be on the road, so a person looks at it: a support request, with the shop's own words.
      let ticketId: string | null = null;
      if (answer === 'DISPUTED') {
        const now = new Date();
        ticketId = (await tx.supportTicket.create({ data: { regionId: vendor.order.regionId, openedById: user.id, orderId: vendor.orderId, topic: 'PAYMENT', createdAt: now, lastMessageAt: now, openerReadAt: now, messages: { create: { authorId: user.id, fromStaff: false, body: note ?? (entry.kind === 'MERCHANT_GOODS_PAYMENT' ? 'المحل معترض على دفع المندوب' : 'المحل معترض على رجوع الفلوس للمندوب'), createdAt: now } } } })).id;
      }
      return { entryId, answer, ticketId };
    });
  }

  /**
   * For a payment recorded before pickup became one step (its goods still READY): the shop says it handed them over.
   * Goods already picked up answer with their state, so an older page that still sends this changes nothing.
   */
  async handover(user: Principal, vendorOrderId: string, key: unknown, body: unknown) {
    const input = object(body, ['expectedVersion']), expectedVersion = integer(input.expectedVersion, 'expectedVersion');
    return this.mutations.run(user, key, `live:vendor-order:${vendorOrderId}:handover`, body, async tx => {
      const vendor = await this.shopVendorOrder(tx, user, vendorOrderId);
      if (['CANCELLATION_REQUESTED', 'CANCELLED', 'DISPUTED'].includes(vendor.order.status)) throw new ConflictException('This order is being cancelled or disputed');
      if (vendor.status === 'PICKED_UP') return { vendorOrderId, status: 'PICKED_UP', orderStatus: vendor.order.status };
      if (vendor.version !== expectedVersion || vendor.status !== 'READY') throw new ConflictException('Invalid or stale handover');
      const paid = await this.latest(tx, 'MERCHANT_GOODS_PAYMENT', vendorOrderId);
      if (!paid || paid.acknowledgement?.answer === 'DISPUTED') throw new ConflictException('The Rider has to pay for these goods first');
      return { vendorOrderId, status: 'PICKED_UP', orderStatus: await this.pickedUp(tx, user, vendor, paid.id) };
    });
  }

  /** The shop has its goods back (and, if it was paid, has refunded the Rider): restock and close the part. */
  async returned(user: Principal, vendorOrderId: string, key: unknown, body: unknown) {
    const input = object(body, ['expectedVersion', 'note']), expectedVersion = integer(input.expectedVersion, 'expectedVersion'), note = optionalText(input.note, 'note', 500);
    return this.mutations.run(user, key, `live:vendor-order:${vendorOrderId}:returned`, body, async tx => {
      const vendor = await this.shopVendorOrder(tx, user, vendorOrderId);
      if (vendor.version !== expectedVersion || !['PENDING', 'READY', 'PICKED_UP', 'RETURN_REQUESTED', 'PREPARING', 'ACCEPTED'].includes(vendor.status)) throw new ConflictException('Invalid or stale return');
      if (vendor.order.status !== 'CANCELLATION_REQUESTED' && vendor.status !== 'RETURN_REQUESTED') throw new ConflictException('Only a cancelled or returned shop part comes back');
      const paid = await this.latest(tx, 'MERCHANT_GOODS_PAYMENT', vendorOrderId);
      if (paid) {
        const refund = await this.latest(tx, 'MERCHANT_GOODS_REFUND', vendorOrderId);
        if (!refund || refund.acknowledgement?.answer !== 'CONFIRMED') throw new ConflictException('Give the Rider the money back and confirm it first');
      }
      // A scheduled order whose goods were never taken (SCHEDULED_HOLD_STOCK=false) has nothing to put back.
      if (vendor.order.stockReserved) await putBack(tx, vendor.items.map(item => ({ productId: item.productId, qty: item.qty - item.removedQty })));
      await tx.vendorOrder.update({ where: { id: vendorOrderId }, data: { status: 'RETURNED', version: { increment: 1 } } });
      await dropStops(tx, vendor.orderId, stop => stop.vendorOrderId === vendorOrderId || stop.key === vendor.branchId);
      const left = await tx.vendorOrder.count({ where: { orderId: vendor.orderId, status: { notIn: ['CANCELLED', 'RETURNED', 'DELIVERED'] } } });
      if (!left) await closeLiveOrder(tx, vendor.orderId, 'CANCELLED');
      await emitOrderNotice(tx, vendor.orderId, 'RETURN_UPDATED', `live-returned:${vendorOrderId}`, vendorOrderId);
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'LIVE_GOODS_RETURNED', entityKind: 'VendorOrder', entityId: vendorOrderId, detailJson: { note, restockedItems: vendor.items.length, orderClosed: !left } } });
      return { vendorOrderId, status: 'RETURNED', orderClosed: !left };
    });
  }

  /** What the shop needs on its order card: the Rider's payment or refund, and whether each was answered. */
  async shopView(user: Principal, vendorOrderId: string) {
    const vendor = await this.db.vendorOrder.findFirst({ where: { id: vendorOrderId, branch: branchScope(user), order: { isSandbox: false } }, select: { id: true, status: true, version: true, itemTotalPiasters: true, shopDiscountPiasters: true, expectedReadyAt: true, readyAt: true, order: { select: { id: true, status: true, regionId: true, fulfilment: true } } } });
    if (!vendor) throw new NotFoundException();
    assertLiveRegion(vendor.order.regionId);
    // A pickup order has no Rider and no cash rows: the shop sees when it promised it, and when "no-show" opens.
    if (vendor.order.fulfilment === 'PICKUP') return { vendorOrderId, status: vendor.status, version: vendor.version, goodsPiasters: vendor.itemTotalPiasters, orderStatus: vendor.order.status, fulfilment: 'PICKUP',
      readyBy: vendor.expectedReadyAt, readyAt: vendor.readyAt, noShowFrom: noShowOpensAt(vendor), payment: null, refund: null };
    const entry = async (kind: CashLedgerKind) => { const e = await this.latest(this.db, kind, vendorOrderId); return e ? { id: e.id, amountPiasters: e.amountPiasters, evidenceReference: e.evidenceReference, recordedAt: e.recordedAt, answer: e.acknowledgement?.answer ?? null } : null; };
    // The shop's own discount (if a code it funds was used) comes off what the Rider pays it.
    return { vendorOrderId, status: vendor.status, version: vendor.version, goodsPiasters: vendor.itemTotalPiasters, shopDiscountPiasters: vendor.shopDiscountPiasters, toReceivePiasters: shopCash(vendor), orderStatus: vendor.order.status, fulfilment: 'DELIVERY', payment: await entry('MERCHANT_GOODS_PAYMENT'), refund: await entry('MERCHANT_GOODS_REFUND') };
  }

  // ---- Shop pickup («استلام من المحل», commerce/pickup.ts) ------------------------------------------------------------

  /**
   * «العميل استلم ودفع»: the shop states that the customer took the goods and paid the shop. The order ends here. This is the
   * shop's own statement, recorded as such in the audit log: the platform received nothing and writes no cash row. Only the
   * shop's commission on these goods, if it has one, is added to what the shop owes (shop-commission.ts).
   */
  async pickupCollected(user: Principal, vendorOrderId: string, key: unknown, body: unknown) {
    const input = object(body, ['expectedVersion']), expectedVersion = integer(input.expectedVersion, 'expectedVersion');
    return this.mutations.run(user, key, `live:vendor-order:${vendorOrderId}:pickup-collected`, body, async tx => {
      const vendor = await this.shopVendorOrder(tx, user, vendorOrderId);
      if (vendor.order.fulfilment !== 'PICKUP') throw new ConflictException('Only a pickup order is handed over at the shop');
      if (vendor.status === 'DELIVERED') return { vendorOrderId, status: 'DELIVERED', orderStatus: vendor.order.status };
      if (['CANCELLATION_REQUESTED', 'CANCELLED', 'DISPUTED'].includes(vendor.order.status)) throw new ConflictException('This order is being cancelled or disputed');
      if (vendor.version !== expectedVersion || vendor.status !== 'READY') throw new ConflictException('Mark the order ready first, or refresh');
      await tx.vendorOrder.update({ where: { id: vendorOrderId }, data: { status: 'DELIVERED', version: { increment: 1 } } });
      await accrueShopCommission(tx, user, vendor, new Date(), ledgerKey(user, key, `live:vendor-order:${vendorOrderId}:pickup-collected:shop-commission`));
      await closeLiveOrder(tx, vendor.orderId, 'DELIVERED');
      await emitOrderNotice(tx, vendor.orderId, 'PICKUP_COLLECTED', `pickup-collected:${vendorOrderId}`, vendorOrderId);
      // On the order, like LIVE_ORDER_DELIVERED, so the overview counts it among today's delivered orders.
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'PICKUP_COLLECTED_STATED_BY_SHOP', entityKind: 'Order', entityId: vendor.orderId,
        detailJson: { vendorOrderId, goodsPiasters: vendor.itemTotalPiasters, statement: 'The shop says the customer collected the goods and paid the shop', platformLedgerRows: 0 } } });
      return { vendorOrderId, status: 'DELIVERED', orderStatus: 'DELIVERED' };
    });
  }

  /** «العميل ما جاش»: from two hours after the goods were ready, the shop cancels; the goods go back on the shelf. */
  async pickupNoShow(user: Principal, vendorOrderId: string, key: unknown, body: unknown) {
    const input = object(body, ['expectedVersion']), expectedVersion = integer(input.expectedVersion, 'expectedVersion');
    return this.mutations.run(user, key, `live:vendor-order:${vendorOrderId}:pickup-no-show`, body, async tx => {
      const vendor = await this.shopVendorOrder(tx, user, vendorOrderId);
      if (vendor.order.fulfilment !== 'PICKUP') throw new ConflictException('Only a pickup order is cancelled for a no-show');
      if (vendor.version !== expectedVersion || vendor.status !== 'READY') throw new ConflictException('Only ready goods wait for the customer, or refresh');
      const opens = noShowOpensAt(vendor);
      if (!opens || Date.now() < opens.valueOf()) throw new ConflictException(`The customer has until ${opens?.toISOString() ?? 'two hours after ready'} to come`);
      await emitOrderNotice(tx, vendor.orderId, 'PICKUP_NO_SHOW', `pickup-no-show:${vendorOrderId}`, vendorOrderId);
      await refuseVendorOrder(tx, user, vendor.orderId, vendorOrderId, noShowReason);
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'PICKUP_NO_SHOW_CANCELLED', entityKind: 'VendorOrder', entityId: vendorOrderId, detailJson: { orderId: vendor.orderId, readyAt: vendor.readyAt, readyBy: vendor.expectedReadyAt, reason: noShowReason } } });
      const { status } = await tx.order.findUniqueOrThrow({ where: { id: vendor.orderId }, select: { status: true } });
      return { vendorOrderId, status: 'CANCELLED', orderStatus: status };
    });
  }

  // ---- Customer and staff ------------------------------------------------------------------------------------------

  /** Whether real orders are open in a region, for the apps and the portal to pick the real or the sandbox screens. */
  async regionStatus(regionId: string) {
    try { assertLiveRegion(text(regionId, 'regionId', 64)); } catch { return { regionId, liveCashOnDelivery: false, paused: false, shopPickup: false }; }
    if (await switchedOff(this.db, regionId, 'SHOP_ORDERS')) return { regionId, liveCashOnDelivery: false, paused: false, shopPickup: false };
    const row = await this.db.region.findUnique({ where: { id: regionId }, select: { livePausedAt: true } });
    // «استلام من المحل» is offered only where staff switched it on (closed by default).
    // promotionCodes: the real checkout shows its code field (shop-funded product discounts only, promotions/gate.ts).
    return { regionId, liveCashOnDelivery: true, paused: !!row?.livePausedAt, shopPickup: !await switchedOff(this.db, regionId, 'SHOP_PICKUP'), vehicles: await this.pricedVehicles(regionId), onlineVehicles: await vehiclesOnline(this.db, regionId), promotionCodes: promotionsApproved() };
  }

  /**
   * The vehicles a real delivery can be priced for here (QA 2026-12-17: the checkout offered a tuk-tuk the region has no
   * tariff for, and then only said «الخدمة دي مش مفعّلة حاليًا»): a current tariff, a vehicle policy and, with OSRM, a
   * road graph the vehicle may use. The quote still checks everything; this only keeps the choice honest.
   */
  private async pricedVehicles(regionId: string): Promise<VehicleType[]> {
    const now = new Date();
    const [tariffs, policies] = await Promise.all([
      this.db.pricingRule.findMany({ where: { regionId, effectiveFrom: { lte: now }, OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }] }, distinct: ['vehicleType'], select: { vehicleType: true } }),
      this.db.vehiclePolicy.findMany({ where: { regionId }, select: { vehicleType: true } }),
    ]);
    const routable = routableVehicle();
    return vehicleOrder.filter(v => tariffs.some(t => t.vehicleType === v) && policies.some(p => p.vehicleType === v) && routable(v));
  }

  /** Pauses or resumes new real orders in a region (an incident). Open orders continue either way. Audited. */
  async pause(user: Principal, rawRegionId: string, body: unknown) {
    const regionId = text(rawRegionId, 'regionId', 64), input = object(body, ['paused', 'reason']);
    if (typeof input.paused !== 'boolean') throw new BadRequestException('paused must be true or false');
    const reason = text(input.reason, 'reason', 500);
    return this.db.$transaction(async tx => {
      await staffRegion(tx, user, regionId, ['ADMIN', 'SUPER_ADMIN']);
      if (!await tx.user.findFirst({ where: { id: user.id, role: user.role, isActive: true } })) throw new ForbiddenException();
      const row = await tx.region.update({ where: { id: regionId }, data: input.paused ? { livePausedAt: new Date(), livePausedReason: reason } : { livePausedAt: null, livePausedReason: null }, select: { id: true, livePausedAt: true } });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: input.paused ? 'LIVE_REGION_PAUSED' : 'LIVE_REGION_RESUMED', entityKind: 'Region', entityId: regionId, detailJson: { reason } } });
      return { regionId, paused: !!row.livePausedAt };
    });
  }

  /** The customer's real orders, newest first, with what they will pay the Rider. `orderId` reads one of them, however old it is. */
  async customerOrders(user: Principal, query: unknown) {
    const { orderId } = object(query ?? {}, ['orderId']), id = orderId === undefined ? undefined : text(orderId, 'orderId', 64);
    await currentCustomer(this.db, user);
    const rows = await this.db.order.findMany({ where: { id, customerId: user.id, isSandbox: false, kind: 'STORE', ride: null }, orderBy: { createdAt: 'desc' }, take: 50,
      select: { id: true, status: true, version: true, regionId: true, createdAt: true, fulfilment: true, destinationText: true, productsTotalPiasters: true, deliveryFeePiasters: true, goodsDiscountPiasters: true, substitutionPreference: true, scheduledFor: true, dispatchAt: true, scheduleIssue: true, photos: deliveryPhotos,
        vendorOrders: { select: { id: true, status: true, version: true, itemTotalPiasters: true, shopDiscountPiasters: true, expectedReadyAt: true, readyAt: true, branch: { select: { label: true, addressText: true, latitude: true, longitude: true, vendor: { select: { name: true } } } },
          items: { orderBy: { id: 'asc' }, select: { id: true, productNameSnapshot: true, optionsSnapshot: true, qty: true, removedQty: true, unitPricePiasters: true, totalPiasters: true, replacesItemId: true, pharmacyInvoice: { select: { id: true, number: true } } } } } },
        substitutions: { orderBy: { createdAt: 'desc' }, select: proposalView }, dispatchAssignment: { select: { active: true } } } });
    const now = new Date(), chat = liveChatEnabled(), chatOff = await regionsSwitchedOff(this.db, 'CHAT');
    const returns = liveReturnWindowHours() !== null;
    // B8: the customer's answer to "did you receive the whole order?" (kept in the audit log), so the app hides the buttons.
    const answers = rows.length ? await this.db.auditLog.findMany({ where: { entityKind: 'Order', entityId: { in: rows.map(o => o.id) }, action: { in: ['LIVE_RECEIPT_CONFIRMED', 'LIVE_RECEIPT_DISPUTED'] } }, select: { entityId: true, action: true, createdAt: true } }) : [];
    const answerOf = (id: string) => answers.find(a => a.entityId === id);
    return rows.map(({ dispatchAssignment, photos, ...o }) => ({ ...o, vendorOrders: o.vendorOrders.map(v => ({ ...v, canRemoveItems: itemsRemovable(o, v) })), pickup: pickupView(o, o.vendorOrders[0]), deliveryPhotos: orderPhotoFacts(photos), receiptAnswer: answerOf(o.id) ? (answerOf(o.id)!.action === 'LIVE_RECEIPT_CONFIRMED' ? 'CONFIRMED' : 'DISPUTED') : null,
      receivedConfirmedAt: answerOf(o.id)?.action === 'LIVE_RECEIPT_CONFIRMED' ? answerOf(o.id)!.createdAt : null,
      // B9: «cancel the whole order» only before delivery; after it, returns are the path.
      // A pickup order: cancelled alone only before the shop accepts; returns go through the shop, not the app (no Rider).
      canCancel: canRequestCancellation(o.status) && customerMayCancelPickup(o), canRequestCancellation: canRequestCancellation(o.status) && customerMayCancelPickup(o), returnsOpen: returns && o.fulfilment !== 'PICKUP' && ['DELIVERED', 'DISPUTED'].includes(o.status), riderAssigned: !!dispatchAssignment?.active, chatAvailable: chat && !chatOff.has(o.regionId) && !['DELIVERED', 'CANCELLED', 'DISPUTED'].includes(o.status), scheduledLocal: cairoLocal(o.scheduledFor), substitutions: o.substitutions.map(row => shownProposal(row, now)), toPayPiasters: livePayable(o.status, o.vendorOrders.filter(v => !['CANCELLED', 'RETURNED'].includes(v.status)), o.deliveryFeePiasters) }));
  }


  /** Customer or regional staff. Unpaid shop parts are restocked now; paid ones wait for the shop's refund and return. */
  async cancel(user: Principal, orderId: string, key: unknown, body: unknown) {
    const input = object(body, ['reason']), reason = text(input.reason, 'reason', 500);
    return this.mutations.run(user, key, `live:order:${orderId}:cancel`, body, async tx => {
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
      // A parcel has its own cancellation (api/parcels/:id/cancel); it has no shop parts to restock.
      const order = await tx.order.findFirst({ where: { id: orderId, isSandbox: false, kind: 'STORE', ride: null }, include: { vendorOrders: true } });
      if (!order) throw new NotFoundException();
      if (user.role === 'CUSTOMER') { await currentCustomer(tx, user); if (order.customerId !== user.id) throw new NotFoundException(); }
      else await staffRegion(tx, user, order.regionId);
      assertLiveRegion(order.regionId);
      // A disputed order was delivered and paid for: support and returns are the path, never a cancellation.
      if (endedOrderStatuses.some(status => status === order.status)) throw new ConflictException('This order is already finished');
      return cancelLiveOrder(tx, user, order, reason);
    });
  }

  /** The customer confirms receiving the whole order, or disputes it; a dispute opens a support request. */
  async receipt(user: Principal, orderId: string, key: unknown, body: unknown) {
    const input = object(body, ['answer', 'note']), answer = input.answer as CashLedgerAnswer, note = optionalText(input.note, 'note', 2000);
    if (!answers.includes(answer)) throw new BadRequestException('Invalid answer');
    if (answer === 'DISPUTED' && !note) throw new BadRequestException('Say what went wrong');
    return this.mutations.run(user, key, `live:order:${orderId}:receipt`, body, async tx => {
      await currentCustomer(tx, user);
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
      const order = await tx.order.findFirst({ where: { id: orderId, customerId: user.id, isSandbox: false, kind: 'STORE', ride: null } });
      if (!order) throw new NotFoundException();
      if (order.status !== 'DELIVERED') throw new ConflictException('Only a delivered order is confirmed or disputed');
      if (await tx.auditLog.count({ where: { entityKind: 'Order', entityId: orderId, action: { in: ['LIVE_RECEIPT_CONFIRMED', 'LIVE_RECEIPT_DISPUTED'] } } })) throw new ConflictException('Already answered');
      let ticketId: string | null = null;
      if (answer === 'DISPUTED') {
        await tx.order.update({ where: { id: orderId }, data: { status: 'DISPUTED', version: { increment: 1 } } });
        const now = new Date();
        ticketId = (await tx.supportTicket.create({ data: { regionId: order.regionId, openedById: user.id, orderId, topic: 'ITEMS', createdAt: now, lastMessageAt: now, openerReadAt: now, messages: { create: { authorId: user.id, fromStaff: false, body: note!, createdAt: now } } } })).id;
      }
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: answer === 'CONFIRMED' ? 'LIVE_RECEIPT_CONFIRMED' : 'LIVE_RECEIPT_DISPUTED', entityKind: 'Order', entityId: orderId, detailJson: { note, ticketId } } });
      return { orderId, answer, ticketId };
    });
  }

  /** Shop parts still waiting for the shop to accept past the owner's time limit, for support to chase. */
  async overdue(user: Principal, regionId: string) {
    await staffRegion(this.db, user, regionId);
    const rules = assertLiveRegion(regionId);
    const before = new Date(Date.now() - rules.shopAcceptMinutes * 60_000);
    // A scheduled order reaches the shop at once, but the shop's answer clock starts at its dispatch start (slot minus
    // SCHEDULED_DISPATCH_LEAD_MINUTES, fixed at checkout), not when it was placed.
    return this.db.vendorOrder.findMany({ where: { status: 'PENDING', order: { regionId, isSandbox: false, status: { notIn: ['CANCELLED', 'CANCELLATION_REQUESTED'] },
      OR: [{ dispatchAt: null, createdAt: { lte: before } }, { dispatchAt: { lte: before } }] } },
      orderBy: { order: { createdAt: 'asc' } }, take: 200, select: { id: true, orderId: true, order: { select: { createdAt: true, scheduledFor: true, dispatchAt: true } }, branch: { select: { id: true, label: true, vendor: { select: { name: true } } } } } });
  }

  // ---- Commission (F3h) --------------------------------------------------------------------------------------------

  /**
   * A Rider's statement for one week or one calendar month (Africa/Cairo), with the running position from every row
   * ever recorded. `weekOf=YYYY-MM-DD` (default this week) or `monthOf=YYYY-MM` (FIN-02); never both.
   */
  async statement(user: Principal, riderId: string | null, query: unknown) {
    const input = object(query ?? {}, ['weekOf', 'monthOf']);
    const rider = riderId === null ? await riderSelf(this.db, user) : await this.db.rider.findUnique({ where: { id: riderId } });
    if (!rider) throw new NotFoundException();
    if (riderId !== null) await staffRegion(this.db, user, rider.regionId, ['FINANCE', 'ADMIN', 'SUPER_ADMIN', 'SUPPORT']);
    const { rules } = liveCodRules();
    if (!rules) throw new BadRequestException('Statements need LIVE_COD_WEEK_START');
    const period = await statementPeriod(this.db, input, rules.weekStart);
    // A shop's refund to a customer and the platform's fee refund name the Rider only for the trail; they are not the
    // Rider's cash and stay off the Rider's statement (the fault charge they follow is on it).
    const notRiders: CashLedgerKind[] = ['SHOP_CUSTOMER_REFUND', 'CUSTOMER_FEE_REFUND'];
    const rows = (await this.db.cashLedgerEntry.findMany({ where: { riderId: rider.id, recordedAt: { gte: period.start, lt: period.end }, kind: { notIn: notRiders } }, orderBy: [{ recordedAt: 'asc' }, { id: 'asc' }],
      select: { id: true, kind: true, amountPiasters: true, orderId: true, anythingOrderId: true, vendorOrderId: true, reversalOfId: true, evidenceReference: true, occurredAt: true, recordedAt: true, acknowledgement: { select: { answer: true } }, reversedBy: { select: { id: true } }, reversalOf: { select: { kind: true } } } }))
      .filter(r => !r.reversalOf || !notRiders.includes(r.reversalOf.kind)).map(({ reversalOf: _of, ...r }) => r);
    const [position] = await this.db.$queryRaw<Record<string, bigint>[]>`SELECT * FROM tayarak_cash_ledger_rider_position(${rider.id})`;
    const sum = (kind: CashLedgerKind) => rows.filter(r => r.kind === kind).reduce((s, r) => s + r.amountPiasters, 0);
    const totals = { feesCollectedPiasters: sum('CUSTOMER_FEE_COLLECTION'), commissionAccruedPiasters: sum('RIDER_COMMISSION_ACCRUAL'), commissionPaidPiasters: sum('RIDER_COMMISSION_PAYMENT'), reversalsPiasters: sum('REVERSAL') };
    const monthly = input.monthOf !== undefined;
    const due = await commissionDue(this.db, rider.id);
    // What the Rider's screens and the downloaded statement show: rows that still count (neither a reversal nor reversed).
    const counted = rows.filter(r => r.kind !== 'REVERSAL' && !r.reversedBy);
    const net = (...k: CashLedgerKind[]) => counted.filter(r => k.includes(r.kind)).reduce((s, r) => s + r.amountPiasters, 0);
    const trips = new Set(counted.filter(r => r.kind === 'CUSTOMER_FEE_COLLECTION').map(r => r.orderId ?? r.anythingOrderId)).size;
    const goodsCollected = net('CUSTOMER_GOODS_COLLECTION', 'ANYTHING_GOODS_COLLECTION'), fees = net('CUSTOMER_FEE_COLLECTION');
    const summary = { trips, goodsCollectedPiasters: goodsCollected, feesCollectedPiasters: fees, cashCollectedPiasters: goodsCollected + fees,
      goodsPaidToShopsPiasters: net('MERCHANT_GOODS_PAYMENT', 'ANYTHING_GOODS_PURCHASE'), goodsRefundedByShopsPiasters: net('MERCHANT_GOODS_REFUND'),
      commissionAccruedPiasters: net('RIDER_COMMISSION_ACCRUAL'), commissionPaidPiasters: net('RIDER_COMMISSION_PAYMENT'),
      // D4 / D19: a refused purchase the platform paid back, fault charges owed to the platform, and their payments.
      refusalsReimbursedPiasters: net('ANYTHING_REFUSAL_REIMBURSEMENT'), faultChargesPiasters: net('RIDER_FAULT_CHARGE'), chargesPaidPiasters: net('RIDER_CHARGE_PAYMENT') };
    // Staff see which undone rows they can ask to record again; nothing is offered that the server would refuse.
    const shown = riderId === null ? rows : await Promise.all(rows.map(async r => ({ ...r, canRecordAgain: !!r.reversedBy && !await this.recordAgainProblem(this.db, r) })));
    return { riderId: rider.id, currency: 'EGP', commissionDue: due, period: monthly ? 'MONTH' : 'WEEK', weekStartsOn: rules.weekStart, periodStart: period.start, periodEnd: period.end, rows: shown,
      totals, summary, ...(monthly ? {} : { week: totals }),
      position: Object.fromEntries(Object.entries(position ?? {}).map(([k, v]) => [k, Number(v)])) };
  }

  /** Finance records cash a Rider paid towards commission. Recording it confirms it: one staff member is enough (owner, 25 December 2026). */
  async commissionPayment(user: Principal, riderId: string, key: unknown, body: unknown) {
    const input = object(body, ['amountPiasters', 'evidenceReference', 'note']), amount = piasters(input.amountPiasters, 'amountPiasters');
    const evidence = text(input.evidenceReference, 'evidenceReference', 120), note = optionalText(input.note, 'note', 500);
    const operation = `live:rider:${riderId}:commission-payment`;
    return this.mutations.run(user, key, operation, body, async tx => {
      await tx.$queryRaw`SELECT id FROM "Rider" WHERE id = ${riderId} FOR UPDATE`;
      const rider = await tx.rider.findUnique({ where: { id: riderId } });
      if (!rider) throw new NotFoundException();
      await staffRegion(tx, user, rider.regionId, moneyRoles);
      assertLiveRegion(rider.regionId);
      await refuseRepeatedPayment(tx, 'RIDER_COMMISSION_PAYMENT', riderId, evidence, amount);
      const row = await tx.cashLedgerEntry.create({ data: { kind: 'RIDER_COMMISSION_PAYMENT', amountPiasters: amount, riderId, actorId: user.id, actorRole: user.role, evidenceReference: evidence, note, occurredAt: new Date(), idempotencyKey: ledgerKey(user, key, operation) } });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'LIVE_COMMISSION_PAYMENT_RECORDED', entityKind: 'Rider', entityId: riderId, detailJson: { entryId: row.id, amountPiasters: amount } } });
      await confirmPayment(tx, user, row, ledgerKey(user, key, `${operation}:confirmed`));
      return { entryId: row.id, amountPiasters: amount, answer: 'CONFIRMED' as const };
    });
  }

  /** A payment that still waits, from before one person was enough. */
  async staffAnswer(user: Principal, entryId: string, key: unknown, body: unknown) {
    const input = object(body, ['answer', 'note']), answer = input.answer as CashLedgerAnswer, note = optionalText(input.note, 'note', 500);
    if (!answers.includes(answer)) throw new BadRequestException('Invalid answer');
    const operation = `live:entry:${entryId}:staff-answer`;
    return this.mutations.run(user, key, operation, body, async tx => {
      const entry = await tx.cashLedgerEntry.findFirst({ where: { id: entryId, kind: { in: ['RIDER_COMMISSION_PAYMENT', 'RIDER_CHARGE_PAYMENT'] }, ...live }, include: { rider: true, acknowledgement: true } });
      if (!entry) throw new NotFoundException();
      await staffRegion(tx, user, entry.rider.regionId, moneyRoles);
      if (entry.acknowledgement) throw new ConflictException('Already answered');
      await answerPayment(tx, user, entry, answer, note, ledgerKey(user, key, operation));
      return { entryId, answer };
    });
  }

  /**
   * Staff ask to cancel a wrong row. With `approve: true` the same person approves it in the same step and the reversal is
   * recorded; without it the request waits in the finance queue, and any of them decides (decideReversal).
   */
  async requestReversal(user: Principal, entryId: string, key: unknown, body: unknown) {
    const input = object(body, ['reason', 'approve']), reason = text(input.reason, 'reason', 500), approve = atOnce(input.approve);
    return this.mutations.run(user, key, `live:entry:${entryId}:reversal-request`, body, async tx => {
      const entry = await tx.cashLedgerEntry.findFirst({ where: { id: entryId, kind: { not: 'REVERSAL' }, ...live }, include: { rider: true } });
      if (!entry) throw new NotFoundException();
      await staffRegion(tx, user, entry.rider.regionId, moneyRoles);
      if (await tx.cashLedgerReversalRequest.count({ where: { entryId, decidedAt: null } })) throw new ConflictException('A request for this row is already open');
      const request = await tx.cashLedgerReversalRequest.create({ data: { entryId, requestedById: user.id, reason } });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'LIVE_REVERSAL_REQUESTED', entityKind: 'CashLedgerEntry', entityId: entryId, detailJson: { requestId: request.id, reason } } });
      return approve ? this.decide(tx, user, request.id, key, true, null) : { requestId: request.id, awaiting: 'STAFF_DECISION' as const };
    });
  }

  /** Why staff cannot record a reversed row again, or null. Only the last row of its subject, and only when no step of the delivery can still write it. */
  private async recordAgainProblem(tx: Tx, e: { id: string; kind: CashLedgerKind; orderId: string | null; anythingOrderId: string | null; vendorOrderId: string | null }) {
    if (!deliveryKinds.includes(e.kind)) return 'Use the normal step for this kind: a new payment, refund or fault case';
    const last = await tx.cashLedgerEntry.findFirst({ where: { kind: e.kind, orderId: e.orderId, anythingOrderId: e.anythingOrderId, vendorOrderId: e.vendorOrderId }, orderBy: { revision: 'desc' }, select: { id: true } });
    if (last?.id !== e.id) return 'A newer row already replaced this one';
    if (!e.vendorOrderId || !['MERCHANT_GOODS_PAYMENT', 'MERCHANT_GOODS_REFUND'].includes(e.kind)) return null;
    const vendor = await tx.vendorOrder.findUniqueOrThrow({ where: { id: e.vendorOrderId }, select: { status: true, order: { select: { status: true, dispatchAssignment: { select: { active: true } } } } } });
    // The same conditions as payShop and shopRefund.
    const byRider = !!vendor.order.dispatchAssignment?.active && (e.kind === 'MERCHANT_GOODS_PAYMENT' ? vendor.status === 'READY' && !['CANCELLATION_REQUESTED', 'CANCELLED', 'DISPUTED'].includes(vendor.order.status)
      : vendor.order.status === 'CANCELLATION_REQUESTED' || vendor.status === 'RETURN_REQUESTED');
    return byRider ? 'The Rider can still record this in the app' : null;
  }

  /**
   * A row reversed by mistake, or a payment made only after its row was undone, when the delivery that writes it is over:
   * staff ask to record exactly that row again, and decide at once or in the same list as the reversals.
   * The request is kept as a CashLedgerReversalRequest on a row that is already reversed, which can mean nothing else.
   */
  async requestRecordAgain(user: Principal, entryId: string, key: unknown, body: unknown) {
    const input = object(body, ['reason', 'approve']), reason = text(input.reason, 'reason', 500), approve = atOnce(input.approve);
    return this.mutations.run(user, key, `live:entry:${entryId}:record-again`, body, async tx => {
      const entry = await tx.cashLedgerEntry.findFirst({ where: { id: entryId, kind: { not: 'REVERSAL' } }, include: { rider: true, reversedBy: { select: { id: true } } } });
      if (!entry) throw new NotFoundException();
      await staffRegion(tx, user, entry.rider.regionId, moneyRoles);
      if (!entry.reversedBy) throw new ConflictException('This row still counts; only a reversed row is recorded again');
      const problem = await this.recordAgainProblem(tx, entry);
      if (problem) throw new ConflictException(problem);
      if (await tx.cashLedgerReversalRequest.count({ where: { entryId, decidedAt: null } })) throw new ConflictException('A request for this row is already open');
      const request = await tx.cashLedgerReversalRequest.create({ data: { entryId, requestedById: user.id, reason } });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'LIVE_RECORD_AGAIN_REQUESTED', entityKind: 'CashLedgerEntry', entityId: entryId, detailJson: { requestId: request.id, reason } } });
      return approve ? this.decide(tx, user, request.id, key, true, null) : { requestId: request.id, awaiting: 'STAFF_DECISION' as const };
    });
  }

  /** Staff decide a request that waits: a reversal of a row that counts, or a reversed row recorded again (requestRecordAgain). */
  async decideReversal(user: Principal, requestId: string, key: unknown, body: unknown) {
    const input = object(body, ['approve', 'note']), note = optionalText(input.note, 'note', 500);
    if (typeof input.approve !== 'boolean') throw new BadRequestException('approve must be true or false');
    return this.mutations.run(user, key, decisionOf(requestId), body, tx => this.decide(tx, user, requestId, key, input.approve as boolean, note));
  }
  private async decide(tx: Tx, user: Principal, requestId: string, key: unknown, approve: boolean, note: string | null) {
    const operation = decisionOf(requestId);
    await tx.$queryRaw`SELECT id FROM "CashLedgerReversalRequest" WHERE id = ${requestId} FOR UPDATE`;
    const request = await tx.cashLedgerReversalRequest.findUnique({ where: { id: requestId }, include: { entry: { include: { rider: true, reversedBy: { select: { id: true } } } } } });
    if (!request) throw new NotFoundException();
    await staffRegion(tx, user, request.entry.rider.regionId, moneyRoles);
    if (request.decidedAt) throw new ConflictException('Already decided');
    const e = request.entry;
    if (e.reversedBy) return this.decideRecordAgain(tx, user, request, approve, note, ledgerKey(user, key, operation));
    let reversalId: string | null = null;
    if (approve) reversalId = (await tx.cashLedgerEntry.create({ data: { kind: 'REVERSAL', amountPiasters: e.amountPiasters, riderId: e.riderId, orderId: e.orderId, anythingOrderId: e.anythingOrderId, vendorOrderId: e.vendorOrderId, branchId: e.branchId, customerId: e.customerId, liveReturnCaseId: e.liveReturnCaseId, reversalOfId: e.id,
      actorId: user.id, actorRole: user.role, note: `${request.reason}${note ? ` — ${note}` : ''}`, occurredAt: new Date(), idempotencyKey: ledgerKey(user, key, operation) } })).id;
    // The payment never happened, so the goods never left: the part waits for the Rider again and can be paid for.
    if (approve && e.kind === 'MERCHANT_GOODS_PAYMENT' && e.orderId && e.vendorOrderId) {
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${e.orderId} FOR UPDATE`;
      const order = await tx.order.findUniqueOrThrow({ where: { id: e.orderId }, select: { status: true } });
      if (['PICKING_UP', 'OUT_FOR_DELIVERY'].includes(order.status) && (await tx.vendorOrder.updateMany({ where: { id: e.vendorOrderId, status: 'PICKED_UP' }, data: { status: 'READY', version: { increment: 1 } } })).count) {
        await tx.order.update({ where: { id: e.orderId }, data: { status: 'PICKING_UP', version: { increment: 1 } } });
        await restorePickupStop(tx, e.vendorOrderId);
      }
    }
    // The shop owes this refund again and records it on the same return; the customer is asked about the new row.
    if (approve && e.kind === 'SHOP_CUSTOMER_REFUND' && e.orderId && e.vendorOrderId) {
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${e.orderId} FOR UPDATE`;
      await settleReturnCommission(tx, user, e.vendorOrderId, ledgerKey(user, key, `${operation}:shop-commission`));
      await emitOrderNotice(tx, e.orderId, 'RETURN_UPDATED', `refund-reversed:${e.id}`, e.vendorOrderId);
    }
    await tx.cashLedgerReversalRequest.update({ where: { id: requestId }, data: { decidedById: user.id, decidedAt: new Date(), approved: approve, reversalId } });
    await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: approve ? 'LIVE_REVERSAL_APPROVED' : 'LIVE_REVERSAL_REFUSED', entityKind: 'CashLedgerEntry', entityId: e.id, detailJson: { requestId, reversalId, note } } });
    return { requestId, approved: approve, reversalId };
  }

  /**
   * An approval writes the reversed row again: same kind, parties, order, shop part, amount and receipt, and the time the
   * movement happened, so a commission's due date and a return window do not start over. PostgreSQL still allows one live
   * row per subject.
   */
  private async decideRecordAgain(tx: Tx, user: Principal, request: Prisma.CashLedgerReversalRequestGetPayload<{ include: { entry: true } }>, approved: boolean, note: string | null, idempotencyKey: string) {
    const e = request.entry;
    let recordedEntryId: string | null = null;
    if (approved) {
      if (e.orderId) await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${e.orderId} FOR UPDATE`;
      const problem = await this.recordAgainProblem(tx, e);
      if (problem) throw new ConflictException(problem);
      recordedEntryId = (await tx.cashLedgerEntry.create({ data: { kind: e.kind, revision: e.revision + 1, amountPiasters: e.amountPiasters, riderId: e.riderId, orderId: e.orderId, anythingOrderId: e.anythingOrderId, vendorOrderId: e.vendorOrderId, branchId: e.branchId, customerId: e.customerId,
        actorId: user.id, actorRole: user.role, evidenceReference: e.evidenceReference, note: `Recorded again after ${e.id} was reversed: ${request.reason}${note ? ` — ${note}` : ''}`, occurredAt: e.occurredAt, idempotencyKey } })).id;
      // The shop hears it as it heard the first row, and can answer this one.
      if (e.orderId && e.vendorOrderId && e.kind === 'MERCHANT_GOODS_PAYMENT') await emitOrderNotice(tx, e.orderId, 'LIVE_SHOP_PAID', `live-paid:${recordedEntryId}`, e.vendorOrderId);
      if (e.orderId && e.vendorOrderId && e.kind === 'MERCHANT_GOODS_REFUND') await emitOrderNotice(tx, e.orderId, 'LIVE_SHOP_REFUND', `live-refund:${recordedEntryId}`, e.vendorOrderId);
    }
    await tx.cashLedgerReversalRequest.update({ where: { id: request.id }, data: { decidedById: user.id, decidedAt: new Date(), approved } });
    await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: approved ? 'LIVE_RECORD_AGAIN_APPROVED' : 'LIVE_RECORD_AGAIN_REFUSED', entityKind: 'CashLedgerEntry', entityId: e.id, detailJson: { requestId: request.id, recordedEntryId, note } } });
    return { requestId: request.id, approved, reversalId: null, recordedEntryId };
  }

  /** Open requests to reverse a row or record it again, unconfirmed commission payments, and refunds a customer says never came, in the staff member's regions. */
  async financeQueue(user: Principal, regionId: string) {
    await staffRegion(this.db, user, regionId, moneyRoles);
    const [reversals, payments, disputed] = await Promise.all([
      this.db.cashLedgerReversalRequest.findMany({ where: { decidedAt: null, entry: { rider: { regionId } } }, orderBy: { createdAt: 'asc' }, take: 200, include: { entry: { select: { id: true, kind: true, amountPiasters: true, riderId: true, orderId: true, liveReturnCaseId: true, reversedBy: { select: { id: true } } } } } }),
      this.db.cashLedgerEntry.findMany({ where: { kind: 'RIDER_COMMISSION_PAYMENT', acknowledgement: null, ...live, rider: { regionId } }, orderBy: { recordedAt: 'asc' }, take: 200, select: { id: true, riderId: true, amountPiasters: true, evidenceReference: true, actorId: true, recordedAt: true } }),
      // These rows are not on a Rider's statement, so this is where finance finds them to reverse.
      this.db.cashLedgerEntry.findMany({ where: { kind: { in: ['SHOP_CUSTOMER_REFUND', 'CUSTOMER_FEE_REFUND'] }, acknowledgement: { answer: 'DISPUTED' }, ...live, rider: { regionId }, reversalRequests: { none: { decidedAt: null } } }, orderBy: { recordedAt: 'asc' }, take: 200, select: { id: true, kind: true, amountPiasters: true, orderId: true, anythingOrderId: true, liveReturnCaseId: true, recordedAt: true } }),
    ]);
    return { reversals: reversals.map(({ entry: { reversedBy, ...entry }, ...r }) => ({ ...r, action: reversedBy ? 'RECORD_AGAIN' : 'REVERSE', entry })), unconfirmedCommissionPayments: payments, disputedRefunds: disputed.map(({ id, ...r }) => ({ refundEntryId: id, ...r })) };
  }
}

const key = (r: AuthRequest) => r.headers['idempotency-key'];

@Controller('api/live')
class LiveCodController {
  constructor(private readonly live: LiveCodService) {}
  @Get('rider/orders') @Header('Cache-Control', 'no-store') riderOrders(@Req() r: AuthRequest) { return this.live.riderOrders(r.principal); }
  @Post('rider/vendor-orders/:id/payment') @Header('Cache-Control', 'no-store') payShop(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.live.payShop(r.principal, id, key(r), b); }
  @Post('rider/vendor-orders/:id/refund') @Header('Cache-Control', 'no-store') refund(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.live.shopRefund(r.principal, id, key(r), b); }
  @Post('rider/orders/:id/delivery') @Header('Cache-Control', 'no-store') deliver(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.live.deliver(r.principal, id, key(r), b); }
  @Get('rider/statement') @Header('Cache-Control', 'no-store') myStatement(@Req() r: AuthRequest, @Query() q: unknown) { return this.live.statement(r.principal, null, q); }

  @Get('regions/:id/status') @Header('Cache-Control', 'no-store') regionStatus(@Param('id') id: string) { return this.live.regionStatus(id); }
  @Post('regions/:id/pause') @Header('Cache-Control', 'no-store') pause(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.live.pause(r.principal, id, b); }
  @Get('customer/orders') @Header('Cache-Control', 'no-store') customerOrders(@Req() r: AuthRequest, @Query() q: unknown) { return this.live.customerOrders(r.principal, q); }
  @Get('vendor-orders/:id') @Header('Cache-Control', 'no-store') shopView(@Req() r: AuthRequest, @Param('id') id: string) { return this.live.shopView(r.principal, id); }
  @Post('vendor-orders/:id/answer') @Header('Cache-Control', 'no-store') shopAnswer(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.live.shopAnswer(r.principal, id, key(r), b); }
  @Post('vendor-orders/:id/handover') @Header('Cache-Control', 'no-store') handover(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.live.handover(r.principal, id, key(r), b); }
  @Post('vendor-orders/:id/returned') @Header('Cache-Control', 'no-store') returned(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.live.returned(r.principal, id, key(r), b); }
  @Post('vendor-orders/:id/pickup-collected') @Header('Cache-Control', 'no-store') pickupCollected(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.live.pickupCollected(r.principal, id, key(r), b); }
  @Post('vendor-orders/:id/pickup-no-show') @Header('Cache-Control', 'no-store') pickupNoShow(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.live.pickupNoShow(r.principal, id, key(r), b); }

  @Post('orders/:id/cancel') @Header('Cache-Control', 'no-store') cancel(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.live.cancel(r.principal, id, key(r), b); }
  @Post('orders/:id/receipt') @Header('Cache-Control', 'no-store') receipt(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.live.receipt(r.principal, id, key(r), b); }

  @Get('regions/:id/overdue') @Header('Cache-Control', 'no-store') overdue(@Req() r: AuthRequest, @Param('id') id: string) { return this.live.overdue(r.principal, id); }
  @Get('regions/:id/finance-queue') @Header('Cache-Control', 'no-store') queue(@Req() r: AuthRequest, @Param('id') id: string) { return this.live.financeQueue(r.principal, id); }
  @Get('riders/:id/statement') @Header('Cache-Control', 'no-store') statement(@Req() r: AuthRequest, @Param('id') id: string, @Query() q: unknown) { return this.live.statement(r.principal, id, q); }
  @Post('riders/:id/commission-payments') @Header('Cache-Control', 'no-store') payment(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.live.commissionPayment(r.principal, id, key(r), b); }
  @Post('ledger/:id/answer') @Header('Cache-Control', 'no-store') staffAnswer(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.live.staffAnswer(r.principal, id, key(r), b); }
  @Post('ledger/:id/reversal-requests') @Header('Cache-Control', 'no-store') reverse(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.live.requestReversal(r.principal, id, key(r), b); }
  @Post('ledger/:id/record-again') @Header('Cache-Control', 'no-store') recordAgain(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.live.requestRecordAgain(r.principal, id, key(r), b); }
  @Post('reversal-requests/:id/decision') @Header('Cache-Control', 'no-store') decide(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.live.decideReversal(r.principal, id, key(r), b); }
}

@Module({ controllers: [LiveCodController], providers: [LiveCodService, Mutations] })
export class LiveCodModule {}
