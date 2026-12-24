import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Principal } from '../identity/identity';

/** Shared rules of F10.9 substitutions, used by the shop's preparation (orders.ts) without a circular import. */
type Tx = Prisma.TransactionClient;
export const proposalView = {
  id: true, orderId: true, vendorOrderId: true, orderItemId: true, kind: true, status: true, version: true, preference: true,
  oldNameSnapshot: true, oldUnitPricePiasters: true, oldQty: true, oldLineTotalPiasters: true, keptQty: true,
  replacementProductId: true, newNameSnapshot: true, newUnitPricePiasters: true, replacementQty: true, newLineTotalPiasters: true, differencePiasters: true,
  reason: true, expiresAt: true, decidedAt: true, createdAt: true,
  events: { orderBy: { createdAt: 'asc' as const }, select: { action: true, actorRole: true, createdAt: true } },
} satisfies Prisma.SubstitutionProposalSelect;
export type ProposalRow = Prisma.SubstitutionProposalGetPayload<{ select: typeof proposalView }>;
/** A pending proposal past its window reads as EXPIRED everywhere, even before a write records it. */
export function shownProposal(row: ProposalRow, now = new Date()) {
  const expired = row.status === 'PENDING' && row.expiresAt !== null && row.expiresAt <= now;
  return { ...row, status: expired ? 'EXPIRED' : row.status, needsCustomer: !expired && row.status === 'PENDING', canReject: !expired && row.status === 'PENDING' && row.kind === 'REPLACE' };
}

/** Records the expiry of the pending proposals of one shop order whose window has passed. */
export async function expireDueSubstitutions(tx: Tx, vendorOrderId: string, now = new Date()) {
  const due = await tx.substitutionProposal.findMany({ where: { vendorOrderId, status: 'PENDING', expiresAt: { lte: now } }, select: { id: true, version: true } });
  for (const row of due) {
    const changed = await tx.substitutionProposal.updateMany({ where: { id: row.id, status: 'PENDING', version: row.version }, data: { status: 'EXPIRED', decidedAt: now, version: { increment: 1 } } });
    if (changed.count === 1) await tx.substitutionEvent.create({ data: { proposalId: row.id, action: 'EXPIRED' } });
  }
}

/** When a shop order ends (refused, cancelled), its open proposals close with it. */
export async function closeOpenSubstitutions(tx: Tx, user: Principal, vendorOrderId: string) {
  const open = await tx.substitutionProposal.findMany({ where: { vendorOrderId, status: 'PENDING' }, select: { id: true, version: true } });
  for (const row of open) {
    const changed = await tx.substitutionProposal.updateMany({ where: { id: row.id, status: 'PENDING', version: row.version }, data: { status: 'CANCELLED', decidedAt: new Date(), decidedById: user.id, version: { increment: 1 } } });
    if (changed.count === 1) await tx.substitutionEvent.create({ data: { proposalId: row.id, action: 'CANCELLED', actorId: user.id, actorRole: user.role } });
  }
}

/** Whether a shop part's order is being cancelled: a sandbox order has a request row, a real one only its status. */
export function cancelling(order: { status: string }, openRequests: number) {
  return openRequests > 0 || order.status === 'CANCELLATION_REQUESTED';
}

/**
 * B9 (1.0.0 QA): whether the customer may still ask to cancel the whole order. Never after delivery (returns are the
 * path then), never once cancelled or while a cancellation is open. The apps read it as `canRequestCancellation`.
 */
export function canRequestCancellation(status: string, openCancellation = false) {
  return !openCancellation && !['DELIVERED', 'DISPUTED', 'CANCELLED', 'CANCELLATION_REQUESTED'].includes(status);
}

/**
 * The shop parts an order comes to: one that refused its part, or took its goods back, is out of it. A wholly cancelled
 * order keeps them all, because it shows what it was for.
 */
export const billedShops = <T extends { status: string }>(orderStatus: string, shops: readonly T[]): T[] =>
  ['CANCELLED', 'CANCELLATION_REQUESTED'].includes(orderStatus) ? [...shops] : shops.filter(v => !['CANCELLED', 'RETURNED'].includes(v.status));

/** Those parts for a reader: each shop with `billed`, and the goods they add up to. `productsTotalPiasters` counts the shops that are out as well. */
export function billedView<T extends { status: string; itemTotalPiasters: number }>(orderStatus: string, shops: readonly T[]) {
  const billed = new Set(billedShops(orderStatus, shops));
  return { goodsPiasters: [...billed].reduce((sum, v) => sum + v.itemTotalPiasters, 0), isBilled: (shop: T) => billed.has(shop) };
}

/**
 * B6: what the customer still pays the Rider for a real order: open shop parts plus the delivery fee. A cancelled
 * order, one being cancelled, or one with no shop part left to bring, owes nothing (the fee is only due with a delivery).
 */
export function livePayable(status: string, open: { itemTotalPiasters: number; shopDiscountPiasters?: number }[], deliveryFeePiasters: number | null) {
  if (status === 'CANCELLED' || status === 'CANCELLATION_REQUESTED' || !open.length) return 0;
  return open.reduce((sum, v) => sum + shopCash(v), 0) + (deliveryFeePiasters ?? 0);
}

/**
 * The cash of one shop part of a real order: its goods minus the product discount the shop itself funds
 * (VendorOrder.shopDiscountPiasters, docs/production/PROMOTIONS.md). The Rider pays the shop this at pickup and
 * collects it from the customer; the database keeps the discount between 0 and the goods total.
 */
export const shopCash = (v: { itemTotalPiasters: number; shopDiscountPiasters?: number }) => v.itemTotalPiasters - (v.shopDiscountPiasters ?? 0);

/** Blocks READY while a proposal waits for the customer. */
export async function assertNoPendingSubstitution(tx: Tx, vendorOrderId: string) {
  await expireDueSubstitutions(tx, vendorOrderId);
  if (await tx.substitutionProposal.count({ where: { vendorOrderId, status: 'PENDING' } })) throw new ConflictException('A product change is waiting for the customer; it must be answered first');
}

