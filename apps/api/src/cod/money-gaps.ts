import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Header, Injectable, Module, NotFoundException, Param, Post, Req } from '@nestjs/common';
import { CashLedgerAnswer, Prisma, UserRole } from '@prisma/client';
import { createHash } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, Principal } from '../identity/identity';
import { refusedGoods } from '../anything/anything-config';
import { Mutations } from '../management/mutations';
import { emitOrderNotice } from '../commerce/order-notices';
import { integer, object, text } from '../validation';
import { requestOrigin } from '../request-context';
import { refuseRepeatedPayment } from './live-cod';

/**
 * Money after delivery that the first ledger writers left open (docs/production/LEDGER.md, "Refunds, Rider fault and
 * refused purchases"; owner decisions D4 and D19, 12 December 2026). PostgreSQL checks every rule here again
 * (migration 20261212900200_money_gaps); the API gives the clear answer first.
 *
 * 1. Rider at fault (D4: the delivery fee is kept unless the Rider was at fault). Support or finance asks, with a reason;
 *    a different finance staff member decides. Only an approval writes RIDER_FAULT_CHARGE: the fee the Rider collected
 *    is now owed to the platform (no cash moves). Finance then pays the customer back the fee and records it
 *    (CUSTOMER_FEE_REFUND, with evidence); the customer confirms. The Rider pays charges with RIDER_CHARGE_PAYMENT,
 *    confirmed by a second staff member like a commission payment. Commission is untouched: correcting it is the usual
 *    two-person reversal.
 * 2. A refused order-anything purchase (D19): support confirms the refusal after reviewing it (AnythingRefusal); the
 *    request is cancelled and the customer's new orders are paused, audited; staff lift the pause with a reason. A
 *    different finance staff member then pays the Rider back the receipt amount (ANYTHING_REFUSAL_REIMBURSEMENT); the
 *    Rider confirms.
 * 3. The person who received money (customer or Rider) confirms or disputes it; staff may answer for them only with
 *    written evidence. Nothing is ever confirmed automatically, and no payment provider is involved.
 */
type Tx = Prisma.TransactionClient;
const askers: UserRole[] = ['SUPPORT', 'FINANCE', 'ADMIN', 'SUPER_ADMIN'];
const moneyRoles: UserRole[] = ['FINANCE', 'ADMIN', 'SUPER_ADMIN'];
const supportRoles: UserRole[] = ['SUPPORT', 'ADMIN', 'SUPER_ADMIN'];
const answers: CashLedgerAnswer[] = ['CONFIRMED', 'DISPUTED'];
const receivedKinds = ['SHOP_CUSTOMER_REFUND', 'CUSTOMER_FEE_REFUND', 'ANYTHING_REFUSAL_REIMBURSEMENT'] as const;
const ledgerKey = (user: Principal, key: unknown, operation: string) => createHash('sha256').update(`${user.id}:${String(key)}:${operation}`).digest('hex');
const optionalText = (value: unknown, name: string, max: number) => value === undefined || value === null || value === '' ? null : text(value, name, max);
const id64 = (value: unknown, name: string) => text(value, name, 64);
const live = { reversedBy: null } as const;

async function staffRegion(tx: Tx, user: Principal, regionId: string, roles: UserRole[]) {
  if (!roles.includes(user.role)) throw new ForbiddenException();
  if (!await tx.user.findFirst({ where: { id: user.id, role: user.role, isActive: true } })) throw new ForbiddenException();
  if (user.role === 'SUPER_ADMIN') return;
  if (!await tx.regionMembership.findFirst({ where: { userId: user.id, regionId } })) throw new NotFoundException();
}
const audit = (tx: Tx, user: Principal, action: string, entityKind: string, entityId: string, detail: Prisma.InputJsonObject) =>
  tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action, entityKind, entityId, detailJson: detail } });

const faultView = {
  id: true, regionId: true, riderId: true, orderId: true, anythingOrderId: true, liveReturnCaseId: true, supportTicketId: true, feePiasters: true, reason: true,
  requestedById: true, createdAt: true, decidedById: true, decidedAt: true, approved: true, decisionNote: true, chargeEntryId: true,
  rider: { select: { user: { select: { displayName: true } } } },
} satisfies Prisma.RiderFaultCaseSelect;

@Injectable()
export class MoneyGapService {
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations) {}

  /** The live fee collection of a delivery (an order or a request): the fee and the Rider a fault is about. */
  private async feeOf(tx: Tx, subject: { orderId: string | null; anythingOrderId: string | null }) {
    return tx.cashLedgerEntry.findFirst({ where: { kind: 'CUSTOMER_FEE_COLLECTION', orderId: subject.orderId, anythingOrderId: subject.anythingOrderId, ...live } });
  }
  private async revision(tx: Tx, kind: 'RIDER_FAULT_CHARGE' | 'CUSTOMER_FEE_REFUND' | 'ANYTHING_REFUSAL_REIMBURSEMENT', subject: { orderId: string | null; anythingOrderId: string | null }) {
    const rows = await tx.cashLedgerEntry.findMany({ where: { kind, orderId: subject.orderId, anythingOrderId: subject.anythingOrderId }, select: { reversedBy: { select: { id: true } } } });
    if (rows.some(r => !r.reversedBy)) throw new ConflictException('Already recorded');
    return rows.length + 1;
  }
  /** Fee refund and charge rows of one fault case, for the screens. */
  private async faultMoney(tx: Tx | PrismaService, row: { orderId: string | null; anythingOrderId: string | null; chargeEntryId: string | null }) {
    if (!row.chargeEntryId) return { feeRefund: null };
    const refund = await tx.cashLedgerEntry.findFirst({ where: { kind: 'CUSTOMER_FEE_REFUND', orderId: row.orderId, anythingOrderId: row.anythingOrderId, ...live },
      select: { id: true, amountPiasters: true, evidenceReference: true, recordedAt: true, acknowledgement: { select: { answer: true, actorRole: true } } } });
    return { feeRefund: refund ? { entryId: refund.id, amountPiasters: refund.amountPiasters, evidenceReference: refund.evidenceReference, recordedAt: refund.recordedAt, answer: refund.acknowledgement?.answer ?? null } : null };
  }
  private async shownFault(tx: Tx | PrismaService, id: string) {
    const row = await tx.riderFaultCase.findUniqueOrThrow({ where: { id }, select: faultView });
    const { rider, ...rest } = row;
    const state = !row.decidedAt ? 'REQUESTED' : row.approved ? 'APPROVED' : 'REFUSED';
    return { ...rest, riderName: rider.user.displayName, state, ...await this.faultMoney(tx, row) };
  }

  // ---- 1. Rider at fault -------------------------------------------------------------------------------------------

  /** Support or finance say the Rider was at fault on one delivery, with a reason. Nothing is charged yet. */
  async askFault(user: Principal, key: unknown, body: unknown) {
    const input = object(body, ['orderId', 'anythingOrderId', 'liveReturnCaseId', 'supportTicketId', 'reason']);
    const orderId = input.orderId === undefined || input.orderId === null ? null : id64(input.orderId, 'orderId');
    const anythingOrderId = input.anythingOrderId === undefined || input.anythingOrderId === null ? null : id64(input.anythingOrderId, 'anythingOrderId');
    if ((orderId === null) === (anythingOrderId === null)) throw new BadRequestException('Name one order or one request');
    const liveReturnCaseId = input.liveReturnCaseId === undefined || input.liveReturnCaseId === null ? null : id64(input.liveReturnCaseId, 'liveReturnCaseId');
    const supportTicketId = input.supportTicketId === undefined || input.supportTicketId === null ? null : id64(input.supportTicketId, 'supportTicketId');
    const reason = text(input.reason, 'reason', 1000);
    if (liveReturnCaseId && !orderId) throw new BadRequestException('A return belongs to an order');
    return this.mutations.run(user, key, `live:fault:${orderId ?? anythingOrderId}:ask`, body, async tx => {
      const subject = orderId ? await tx.order.findFirst({ where: { id: orderId, isSandbox: false }, select: { regionId: true } }) : await tx.anythingOrder.findUnique({ where: { id: anythingOrderId! }, select: { regionId: true } });
      if (!subject) throw new NotFoundException();
      await staffRegion(tx, user, subject.regionId, askers);
      if (orderId) await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`; else await tx.$queryRaw`SELECT id FROM "AnythingOrder" WHERE id = ${anythingOrderId} FOR UPDATE`;
      if (liveReturnCaseId && !await tx.liveReturnCase.findFirst({ where: { id: liveReturnCaseId, orderId: orderId! } })) throw new NotFoundException();
      if (supportTicketId && !await tx.supportTicket.findFirst({ where: { id: supportTicketId, regionId: subject.regionId } })) throw new NotFoundException();
      const fee = await this.feeOf(tx, { orderId, anythingOrderId });
      if (!fee) throw new ConflictException('No delivery fee was collected on this delivery');
      if (await tx.cashLedgerEntry.count({ where: { kind: 'RIDER_FAULT_CHARGE', orderId, anythingOrderId, ...live } })) throw new ConflictException('The Rider was already charged for this delivery');
      if (await tx.riderFaultCase.count({ where: { orderId, anythingOrderId, decidedAt: null } })) throw new ConflictException('A fault case for this delivery is already open');
      const row = await tx.riderFaultCase.create({ data: { regionId: subject.regionId, riderId: fee.riderId, orderId, anythingOrderId, liveReturnCaseId, supportTicketId, feePiasters: fee.amountPiasters, reason, requestedById: user.id } });
      await audit(tx, user, 'RIDER_FAULT_REQUESTED', 'RiderFaultCase', row.id, { orderId, anythingOrderId, liveReturnCaseId, supportTicketId, riderId: fee.riderId, feePiasters: fee.amountPiasters, reason });
      return this.shownFault(tx, row.id);
    });
  }

  /** A second staff member (finance) decides. An approval charges the Rider the fee; a refusal changes no money. */
  async decideFault(user: Principal, rawId: string, key: unknown, body: unknown) {
    const id = id64(rawId, 'faultId'), input = object(body, ['approve', 'note']);
    if (typeof input.approve !== 'boolean') throw new BadRequestException('approve must be true or false');
    const note = text(input.note, 'note', 1000), operation = `live:fault:${id}:decision`;
    return this.mutations.run(user, key, operation, body, async tx => {
      await tx.$queryRaw`SELECT id FROM "RiderFaultCase" WHERE id = ${id} FOR UPDATE`;
      const row = await tx.riderFaultCase.findUnique({ where: { id } });
      if (!row) throw new NotFoundException();
      await staffRegion(tx, user, row.regionId, moneyRoles);
      if (row.decidedAt) throw new ConflictException('Already decided');
      if (row.requestedById === user.id) throw new ForbiddenException('A second staff member decides');
      let chargeEntryId: string | null = null;
      if (input.approve) {
        const fee = await this.feeOf(tx, row);
        if (!fee || fee.riderId !== row.riderId || fee.amountPiasters !== row.feePiasters) throw new ConflictException('The fee collection changed; ask again');
        const subject = { orderId: row.orderId, anythingOrderId: row.anythingOrderId };
        chargeEntryId = (await tx.cashLedgerEntry.create({ data: { kind: 'RIDER_FAULT_CHARGE', revision: await this.revision(tx, 'RIDER_FAULT_CHARGE', subject), amountPiasters: row.feePiasters, riderId: row.riderId, ...subject,
          actorId: user.id, actorRole: user.role, evidenceReference: `fault:${row.id}`, note: `${row.reason} — ${note}`, occurredAt: new Date(), idempotencyKey: ledgerKey(user, key, operation) } })).id;
      }
      await tx.riderFaultCase.update({ where: { id }, data: { decidedById: user.id, decidedAt: new Date(), approved: input.approve as boolean, decisionNote: note, chargeEntryId } });
      await audit(tx, user, input.approve ? 'RIDER_FAULT_APPROVED' : 'RIDER_FAULT_REFUSED', 'RiderFaultCase', id, { chargeEntryId, note });
      if (row.orderId) await emitOrderNotice(tx, row.orderId, 'RETURN_UPDATED', `rider-fault:${id}:decision`);
      return this.shownFault(tx, id);
    });
  }

  /** Finance paid the customer the fee back (cash, with a reference). Only after an approved fault; the customer confirms. */
  async feeRefund(user: Principal, rawId: string, key: unknown, body: unknown) {
    const id = id64(rawId, 'faultId'), input = object(body, ['evidenceReference', 'note']);
    const evidence = text(input.evidenceReference, 'evidenceReference', 120), note = optionalText(input.note, 'note', 500), operation = `live:fault:${id}:fee-refund`;
    return this.mutations.run(user, key, operation, body, async tx => {
      await tx.$queryRaw`SELECT id FROM "RiderFaultCase" WHERE id = ${id} FOR UPDATE`;
      const row = await tx.riderFaultCase.findUnique({ where: { id }, include: { chargeEntry: { select: { reversedBy: { select: { id: true } } } } } });
      if (!row) throw new NotFoundException();
      await staffRegion(tx, user, row.regionId, moneyRoles);
      if (!row.approved || !row.chargeEntry || row.chargeEntry.reversedBy) throw new ConflictException('The fee goes back only after an approved Rider fault');
      const subject = { orderId: row.orderId, anythingOrderId: row.anythingOrderId };
      const customer = row.orderId ? (await tx.order.findUniqueOrThrow({ where: { id: row.orderId }, select: { customerId: true } })).customerId : (await tx.anythingOrder.findUniqueOrThrow({ where: { id: row.anythingOrderId! }, select: { customerId: true } })).customerId;
      const entry = await tx.cashLedgerEntry.create({ data: { kind: 'CUSTOMER_FEE_REFUND', revision: await this.revision(tx, 'CUSTOMER_FEE_REFUND', subject), amountPiasters: row.feePiasters, riderId: row.riderId, ...subject, customerId: customer,
        actorId: user.id, actorRole: user.role, evidenceReference: evidence, note, occurredAt: new Date(), idempotencyKey: ledgerKey(user, key, operation) } });
      await audit(tx, user, 'CUSTOMER_FEE_REFUND_RECORDED', 'RiderFaultCase', id, { entryId: entry.id, amountPiasters: row.feePiasters });
      if (row.orderId) await emitOrderNotice(tx, row.orderId, 'RETURN_UPDATED', `rider-fault:${id}:fee-refund:${entry.id}`);
      return this.shownFault(tx, id);
    });
  }

  /** Open fault cases of a region and those decided in the last 30 days. */
  async regionFaults(user: Principal, rawRegionId: string) {
    const regionId = id64(rawRegionId, 'regionId');
    await staffRegion(this.db, user, regionId, askers);
    const rows = await this.db.riderFaultCase.findMany({ where: { regionId, OR: [{ decidedAt: null }, { decidedAt: { gt: new Date(Date.now() - 30 * 86_400_000) } }] }, orderBy: { createdAt: 'desc' }, take: 200, select: { id: true } });
    return Promise.all(rows.map(row => this.shownFault(this.db, row.id)));
  }

  /** The customer's view: fee refunds owed to them after a Rider fault, and whether they confirmed them. */
  async customerRefunds(user: Principal) {
    if (user.role !== 'CUSTOMER') throw new ForbiddenException();
    const rows = await this.db.cashLedgerEntry.findMany({ where: { customerId: user.id, kind: { in: ['SHOP_CUSTOMER_REFUND', 'CUSTOMER_FEE_REFUND'] }, ...live }, orderBy: { recordedAt: 'desc' }, take: 100,
      select: { id: true, kind: true, amountPiasters: true, orderId: true, anythingOrderId: true, vendorOrderId: true, liveReturnCaseId: true, evidenceReference: true, recordedAt: true, acknowledgement: { select: { answer: true, recordedAt: true } } } });
    return rows.map(({ acknowledgement, ...r }) => ({ ...r, answer: acknowledgement?.answer ?? null, answeredAt: acknowledgement?.recordedAt ?? null }));
  }

  /** Finance records cash a Rider paid towards fault charges; a second staff member confirms it (`/live/ledger/:id/answer`). */
  async chargePayment(user: Principal, rawRiderId: string, key: unknown, body: unknown) {
    const riderId = id64(rawRiderId, 'riderId'), input = object(body, ['amountPiasters', 'evidenceReference', 'note']);
    const amount = integer(input.amountPiasters, 'amountPiasters', 1), evidence = text(input.evidenceReference, 'evidenceReference', 120), note = optionalText(input.note, 'note', 500);
    if (amount > 100_000_000) throw new BadRequestException('Invalid amountPiasters');
    const operation = `live:rider:${riderId}:charge-payment`;
    return this.mutations.run(user, key, operation, body, async tx => {
      await tx.$queryRaw`SELECT id FROM "Rider" WHERE id = ${riderId} FOR UPDATE`;
      const rider = await tx.rider.findUnique({ where: { id: riderId } });
      if (!rider) throw new NotFoundException();
      await staffRegion(tx, user, rider.regionId, moneyRoles);
      await refuseRepeatedPayment(tx, 'RIDER_CHARGE_PAYMENT', riderId, evidence, amount);
      const [position] = await tx.$queryRaw<{ owed: bigint }[]>`SELECT charges_outstanding_piasters AS owed FROM tayarak_cash_ledger_rider_position(${riderId})`;
      if (amount > Number(position?.owed ?? 0)) throw new ConflictException('More than the Rider owes in fault charges');
      const row = await tx.cashLedgerEntry.create({ data: { kind: 'RIDER_CHARGE_PAYMENT', amountPiasters: amount, riderId, actorId: user.id, actorRole: user.role, evidenceReference: evidence, note, occurredAt: new Date(), idempotencyKey: ledgerKey(user, key, operation) } });
      await audit(tx, user, 'RIDER_CHARGE_PAYMENT_RECORDED', 'Rider', riderId, { entryId: row.id, amountPiasters: amount });
      return { entryId: row.id, amountPiasters: amount, awaiting: 'SECOND_STAFF_CONFIRMATION' };
    });
  }

  // ---- 3. The receiver answers ----------------------------------------------------------------------------------------

  /**
   * The customer confirms or disputes a refund paid to them; the Rider a reimbursement paid to them. Staff of the region
   * may answer for them only with written evidence in `note`. One answer per row, never by whoever recorded it.
   */
  async receiverAnswer(user: Principal, rawEntryId: string, key: unknown, body: unknown) {
    const entryId = id64(rawEntryId, 'entryId'), input = object(body, ['answer', 'note']), answer = input.answer as CashLedgerAnswer, note = optionalText(input.note, 'note', 500);
    if (!answers.includes(answer)) throw new BadRequestException('Invalid answer');
    const operation = `live:entry:${entryId}:receiver-answer`;
    return this.mutations.run(user, key, operation, body, async tx => {
      const entry = await tx.cashLedgerEntry.findFirst({ where: { id: entryId, kind: { in: [...receivedKinds] }, ...live }, include: { rider: { select: { userId: true, regionId: true } }, acknowledgement: true } });
      if (!entry) throw new NotFoundException();
      const receiver = entry.kind === 'ANYTHING_REFUSAL_REIMBURSEMENT' ? entry.rider.userId : entry.customerId;
      if (user.id !== receiver) {
        if (!askers.includes(user.role)) throw new NotFoundException();
        await staffRegion(tx, user, entry.rider.regionId, askers);
        if (!note) throw new BadRequestException('Write the evidence: how the receiver confirmed it');
      }
      if (entry.acknowledgement) throw new ConflictException('Already answered');
      if (entry.actorId === user.id) throw new ForbiddenException('Whoever recorded the payment does not answer it');
      await tx.cashLedgerAcknowledgement.create({ data: { entryId, answer, actorId: user.id, actorRole: user.role, note, idempotencyKey: ledgerKey(user, key, operation) } });
      await audit(tx, user, answer === 'CONFIRMED' ? 'LIVE_MONEY_RECEIPT_CONFIRMED' : 'LIVE_MONEY_RECEIPT_DISPUTED', 'CashLedgerEntry', entryId, { kind: entry.kind, onBehalf: user.id !== receiver, note });
      if (entry.orderId) await emitOrderNotice(tx, entry.orderId, 'RETURN_UPDATED', `money-answer:${entryId}`, entry.vendorOrderId ?? undefined);
      return { entryId, kind: entry.kind, answer };
    });
  }

  // ---- 2. Refused order-anything purchases (D19) ---------------------------------------------------------------------

  /**
   * Support confirms, after reviewing it, that the customer refused goods the Rider bought. The request is cancelled (if
   * it was still open) and the customer's new orders are paused. Written once per request.
   */
  async confirmRefusal(user: Principal, rawId: string, key: unknown, body: unknown) {
    const id = id64(rawId, 'anythingOrderId'), input = object(body, ['note', 'supportTicketId']);
    const note = text(input.note, 'note', 1000), supportTicketId = input.supportTicketId === undefined || input.supportTicketId === null ? null : id64(input.supportTicketId, 'supportTicketId');
    return this.mutations.run(user, key, `anything:${id}:refusal`, body, async tx => {
      await tx.$queryRaw`SELECT id FROM "AnythingOrder" WHERE id = ${id} FOR UPDATE`;
      const row = await tx.anythingOrder.findUnique({ where: { id } });
      if (!row) throw new NotFoundException();
      await staffRegion(tx, user, row.regionId, supportRoles);
      if (supportTicketId && !await tx.supportTicket.findFirst({ where: { id: supportTicketId, regionId: row.regionId } })) throw new NotFoundException();
      if (await tx.anythingRefusal.count({ where: { anythingOrderId: id } })) throw new ConflictException('The refusal is already confirmed');
      if (!['PURCHASED', 'CANCELLED'].includes(row.status) || !row.riderId || row.receiptPiasters === null) throw new ConflictException('Only goods the Rider bought and the customer did not take can be refused');
      if (!await tx.cashLedgerEntry.count({ where: { kind: 'ANYTHING_GOODS_PURCHASE', anythingOrderId: id, ...live } })) throw new ConflictException('The Rider\'s purchase is not on the ledger');
      if (await tx.cashLedgerEntry.count({ where: { kind: 'ANYTHING_GOODS_COLLECTION', anythingOrderId: id, ...live } })) throw new ConflictException('The customer paid for these goods');
      const refusal = await tx.anythingRefusal.create({ data: { anythingOrderId: id, supportTicketId, receiptPiasters: row.receiptPiasters, note, decidedById: user.id, decidedRole: user.role } });
      if (row.status === 'PURCHASED') {
        await tx.anythingOrder.update({ where: { id }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: refusedGoods, cancelledBy: 'STAFF', requestedGoodsPiasters: null, requestedNote: null, version: { increment: 1 } } });
        const ids = [row.customerId, (await tx.rider.findUniqueOrThrow({ where: { id: row.riderId }, select: { userId: true } })).userId];
        await tx.anythingOrderNotice.createMany({ data: ids.map(recipientId => ({ anythingOrderId: id, recipientId, kind: 'ANYTHING_CANCELLED', messageId: `refusal:${id}:${recipientId}` })), skipDuplicates: true });
      }
      await tx.anythingOrderEvent.create({ data: { anythingOrderId: id, kind: 'REFUSAL_CONFIRMED', actorId: user.id, actorRole: user.role, detail: { refusalId: refusal.id, supportTicketId, from: row.status } } });
      await audit(tx, user, 'ANYTHING_REFUSAL_CONFIRMED', 'AnythingOrder', id, { refusalId: refusal.id, supportTicketId, receiptPiasters: row.receiptPiasters, note });
      const customer = await tx.user.findUniqueOrThrow({ where: { id: row.customerId }, select: { orderingPausedAt: true } });
      if (!customer.orderingPausedAt) {
        await tx.user.update({ where: { id: row.customerId }, data: { orderingPausedAt: new Date(), orderingPausedReason: `Refused order-anything purchase ${id}`, orderingPausedRegionId: row.regionId } });
        await audit(tx, user, 'CUSTOMER_ORDERING_PAUSED', 'User', row.customerId, { anythingOrderId: id, refusalId: refusal.id });
      }
      return { refusalId: refusal.id, anythingOrderId: id, status: 'CANCELLED', receiptPiasters: row.receiptPiasters, customerPaused: true, awaiting: 'FINANCE_REIMBURSEMENT' };
    });
  }

  /** Finance pays the Rider back the receipt amount of a confirmed refusal; never the staff member who confirmed it. */
  async reimburse(user: Principal, rawId: string, key: unknown, body: unknown) {
    const id = id64(rawId, 'anythingOrderId'), input = object(body, ['evidenceReference', 'note']);
    const evidence = text(input.evidenceReference, 'evidenceReference', 120), note = optionalText(input.note, 'note', 500), operation = `anything:${id}:reimbursement`;
    return this.mutations.run(user, key, operation, body, async tx => {
      await tx.$queryRaw`SELECT id FROM "AnythingOrder" WHERE id = ${id} FOR UPDATE`;
      const row = await tx.anythingOrder.findUnique({ where: { id }, include: { refusal: true } });
      if (!row) throw new NotFoundException();
      await staffRegion(tx, user, row.regionId, moneyRoles);
      if (!row.refusal) throw new ConflictException('Support has not confirmed a refusal for this request');
      if (row.refusal.decidedById === user.id) throw new ForbiddenException('A second staff member pays the Rider back');
      const subject = { orderId: null, anythingOrderId: id };
      const entry = await tx.cashLedgerEntry.create({ data: { kind: 'ANYTHING_REFUSAL_REIMBURSEMENT', revision: await this.revision(tx, 'ANYTHING_REFUSAL_REIMBURSEMENT', subject), amountPiasters: row.refusal.receiptPiasters, riderId: row.riderId!, anythingOrderId: id,
        actorId: user.id, actorRole: user.role, evidenceReference: evidence, note: note ?? `refusal:${row.refusal.id}`, occurredAt: new Date(), idempotencyKey: ledgerKey(user, key, operation) } });
      await audit(tx, user, 'ANYTHING_REFUSAL_REIMBURSED', 'AnythingOrder', id, { entryId: entry.id, refusalId: row.refusal.id, amountPiasters: entry.amountPiasters });
      return { entryId: entry.id, anythingOrderId: id, amountPiasters: entry.amountPiasters, awaiting: 'RIDER_CONFIRMATION' };
    });
  }

  /** Refusals of a region, with whether the Rider was paid back and answered. */
  async regionRefusals(user: Principal, rawRegionId: string) {
    const regionId = id64(rawRegionId, 'regionId');
    await staffRegion(this.db, user, regionId, askers);
    const rows = await this.db.anythingRefusal.findMany({ where: { anythingOrder: { regionId } }, orderBy: { createdAt: 'desc' }, take: 200,
      select: { id: true, anythingOrderId: true, supportTicketId: true, receiptPiasters: true, note: true, decidedById: true, createdAt: true, anythingOrder: { select: { riderId: true, customerId: true, customer: { select: { displayName: true, orderingPausedAt: true } } } } } });
    const paid = await this.db.cashLedgerEntry.findMany({ where: { kind: 'ANYTHING_REFUSAL_REIMBURSEMENT', anythingOrderId: { in: rows.map(r => r.anythingOrderId) }, ...live },
      select: { id: true, anythingOrderId: true, amountPiasters: true, recordedAt: true, acknowledgement: { select: { answer: true } } } });
    return rows.map(({ anythingOrder, ...r }) => {
      const p = paid.find(x => x.anythingOrderId === r.anythingOrderId);
      return { ...r, riderId: anythingOrder.riderId, customerId: anythingOrder.customerId, customerName: anythingOrder.customer.displayName, customerPaused: !!anythingOrder.customer.orderingPausedAt,
        reimbursement: p ? { entryId: p.id, amountPiasters: p.amountPiasters, recordedAt: p.recordedAt, answer: p.acknowledgement?.answer ?? null } : null };
    });
  }

  /** Paused customers whose pause came from a region the staff member works in. */
  async pausedCustomers(user: Principal, rawRegionId: string) {
    const regionId = id64(rawRegionId, 'regionId');
    await staffRegion(this.db, user, regionId, supportRoles);
    return this.db.user.findMany({ where: { role: 'CUSTOMER', orderingPausedAt: { not: null }, orderingPausedRegionId: regionId }, orderBy: { orderingPausedAt: 'desc' }, take: 200,
      select: { id: true, displayName: true, orderingPausedAt: true, orderingPausedReason: true } });
  }

  /** Staff lift a customer's pause, with a reason (audited). */
  async unpause(user: Principal, rawUserId: string, key: unknown, body: unknown) {
    const customerId = id64(rawUserId, 'userId'), input = object(body, ['reason']), reason = text(input.reason, 'reason', 500);
    return this.mutations.run(user, key, `customer:${customerId}:unpause`, body, async tx => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${customerId} FOR UPDATE`;
      const row = await tx.user.findFirst({ where: { id: customerId, role: 'CUSTOMER' }, select: { orderingPausedAt: true, orderingPausedReason: true, orderingPausedRegionId: true } });
      if (!row) throw new NotFoundException();
      if (!row.orderingPausedAt) throw new ConflictException('This account is not paused');
      if (user.role !== 'SUPER_ADMIN' && !row.orderingPausedRegionId) throw new ForbiddenException();
      await staffRegion(tx, user, row.orderingPausedRegionId ?? '', supportRoles);
      await tx.user.update({ where: { id: customerId }, data: { orderingPausedAt: null, orderingPausedReason: null, orderingPausedRegionId: null } });
      await audit(tx, user, 'CUSTOMER_ORDERING_UNPAUSED', 'User', customerId, { reason, pausedAt: row.orderingPausedAt.toISOString(), pausedFor: row.orderingPausedReason });
      return { userId: customerId, paused: false };
    });
  }

  /** Work waiting for finance in a region: fault decisions, fee refunds and reimbursements to pay, charge payments to confirm. */
  async queue(user: Principal, rawRegionId: string) {
    const regionId = id64(rawRegionId, 'regionId');
    await staffRegion(this.db, user, regionId, moneyRoles);
    const [faults, feeRefunds, refusals, charges] = await Promise.all([
      this.db.riderFaultCase.findMany({ where: { regionId, decidedAt: null }, orderBy: { createdAt: 'asc' }, take: 200, select: { id: true } }),
      this.db.riderFaultCase.findMany({ where: { regionId, approved: true, chargeEntry: { reversedBy: null } }, orderBy: { decidedAt: 'asc' }, take: 200, select: { id: true, orderId: true, anythingOrderId: true } }),
      this.db.anythingRefusal.findMany({ where: { anythingOrder: { regionId, cashLedgerEntries: { none: { kind: 'ANYTHING_REFUSAL_REIMBURSEMENT', reversedBy: null } } } }, orderBy: { createdAt: 'asc' }, take: 200, select: { id: true } }),
      this.db.cashLedgerEntry.findMany({ where: { kind: 'RIDER_CHARGE_PAYMENT', acknowledgement: null, ...live, rider: { regionId } }, orderBy: { recordedAt: 'asc' }, take: 200, select: { id: true, riderId: true, amountPiasters: true, evidenceReference: true, actorId: true, recordedAt: true } }),
    ]);
    const unpaid = [];
    for (const f of feeRefunds) if (!await this.db.cashLedgerEntry.count({ where: { kind: 'CUSTOMER_FEE_REFUND', orderId: f.orderId, anythingOrderId: f.anythingOrderId, ...live } })) unpaid.push(f.id);
    const all = await this.regionRefusals(user, regionId);
    return {
      faultsToDecide: await Promise.all(faults.map(f => this.shownFault(this.db, f.id))),
      feeRefundsToPay: await Promise.all(unpaid.map(id => this.shownFault(this.db, id))),
      refusalsToReimburse: all.filter(r => refusals.some(x => x.id === r.id)),
      unconfirmedChargePayments: charges,
    };
  }
}

const key = (r: AuthRequest) => r.headers['idempotency-key'];

@Controller('api')
class MoneyGapController {
  constructor(private readonly s: MoneyGapService) {}
  @Post('live/rider-faults') @Header('Cache-Control', 'no-store') ask(@Req() r: AuthRequest, @Body() b: unknown) { return this.s.askFault(r.principal, key(r), b); }
  @Post('live/rider-faults/:id/decision') @Header('Cache-Control', 'no-store') decide(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.s.decideFault(r.principal, id, key(r), b); }
  @Post('live/rider-faults/:id/fee-refund') @Header('Cache-Control', 'no-store') feeRefund(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.s.feeRefund(r.principal, id, key(r), b); }
  @Get('live/regions/:id/rider-faults') @Header('Cache-Control', 'no-store') faults(@Req() r: AuthRequest, @Param('id') id: string) { return this.s.regionFaults(r.principal, id); }
  @Get('live/regions/:id/money-queue') @Header('Cache-Control', 'no-store') queue(@Req() r: AuthRequest, @Param('id') id: string) { return this.s.queue(r.principal, id); }
  @Get('live/customer/refunds') @Header('Cache-Control', 'no-store') refunds(@Req() r: AuthRequest) { return this.s.customerRefunds(r.principal); }
  @Post('live/riders/:id/charge-payments') @Header('Cache-Control', 'no-store') chargePayment(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.s.chargePayment(r.principal, id, key(r), b); }
  @Post('live/ledger/:id/receiver-answer') @Header('Cache-Control', 'no-store') answer(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.s.receiverAnswer(r.principal, id, key(r), b); }
  @Post('anything/orders/:id/refusal') @Header('Cache-Control', 'no-store') refusal(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.s.confirmRefusal(r.principal, id, key(r), b); }
  @Post('anything/orders/:id/reimbursement') @Header('Cache-Control', 'no-store') reimburse(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.s.reimburse(r.principal, id, key(r), b); }
  @Get('anything/regions/:id/refusals') @Header('Cache-Control', 'no-store') refusals(@Req() r: AuthRequest, @Param('id') id: string) { return this.s.regionRefusals(r.principal, id); }
  @Get('live/regions/:id/paused-customers') @Header('Cache-Control', 'no-store') paused(@Req() r: AuthRequest, @Param('id') id: string) { return this.s.pausedCustomers(r.principal, id); }
  @Post('live/customers/:id/unpause') @Header('Cache-Control', 'no-store') unpause(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.s.unpause(r.principal, id, key(r), b); }
}

@Module({ controllers: [MoneyGapController], providers: [MoneyGapService, Mutations] })
export class MoneyGapModule {}
