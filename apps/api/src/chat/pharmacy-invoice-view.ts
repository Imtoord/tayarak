import { Prisma } from '@prisma/client';
import { Principal } from '../identity/identity';
import { cairo } from './chat-common';

/** How a pharmacy invoice is shown to its customer and its pharmacy (docs/production/PHARMACY_INVOICES.md). The callers
 * decide who may read it; apart from the file of its service so the conversation can show it without a circular import. */
export const invoiceInclude = {
  lines: { orderBy: { position: 'asc' } },
  branch: { select: { id: true, label: true, regionId: true, vendor: { select: { name: true } } } },
  customer: { select: { displayName: true } },
  replaces: { select: { number: true } }, replacedBy: { select: { number: true } },
  orderItem: { select: { qty: true, removedQty: true, vendorOrder: { select: { id: true, orderId: true, status: true } } } },
} satisfies Prisma.PharmacyInvoiceInclude;
type Invoice = Prisma.PharmacyInvoiceGetPayload<{ include: typeof invoiceInclude }>;
export type InvoiceState = 'WAITING' | 'PREPARING' | 'ON_THE_WAY' | 'DELIVERED' | 'CANCELLED';
/** Where it is now: its own status, then its order line's. */
function stateOf({ status, orderItem }: Pick<Invoice, 'status' | 'orderItem'>): InvoiceState {
  if (status === 'SENT') return 'WAITING';
  if (status === 'CANCELLED' || !orderItem || orderItem.removedQty >= orderItem.qty) return 'CANCELLED';
  const part = orderItem.vendorOrder.status;
  return part === 'CANCELLED' || part === 'RETURNED' ? 'CANCELLED' : part === 'DELIVERED' ? 'DELIVERED' : part === 'PICKED_UP' ? 'ON_THE_WAY' : 'PREPARING';
}
export function invoiceView(row: Invoice, actor: Principal) {
  const customer = actor.role === 'CUSTOMER';
  return { id: row.id, number: row.number, conversationId: row.conversationId, branchId: row.branchId, branchLabel: row.branch.label, pharmacyName: row.branch.vendor.name, state: stateOf(row), wasOrdered: row.status === 'ORDERED', version: row.version,
    totalPiasters: row.totalPiasters, note: row.note, detailsDeleted: row.detailsDeletedAt !== null, createdAt: row.createdAt, createdAtCairo: cairo.format(row.createdAt),
    replacesNumber: row.replaces?.number ?? null, replacedByNumber: row.replacedBy?.number ?? null, orderId: row.orderItem?.vendorOrder.orderId ?? null, vendorOrderId: row.orderItem?.vendorOrder.id ?? null,
    // The pharmacy is told who the customer is by name, as in the conversation; never that the invoice waits in a cart.
    // The region is for a customer whose cart is still empty: the cart is made in the pharmacy's own.
    ...(customer ? { inCart: row.cartId !== null, regionId: row.branch.regionId } : { customerName: row.customer.displayName }),
    lines: row.lines.map(l => ({ name: l.name, qty: l.qty, unitPricePiasters: l.unitPricePiasters, totalPiasters: l.qty * l.unitPricePiasters, substitute: l.substitute, unavailable: l.unavailable })) };
}

/** The invoices that chat messages brought, by message id. */
export async function invoicesOfMessages(tx: Prisma.TransactionClient, messageIds: string[], actor: Principal) {
  if (!messageIds.length) return new Map<string, ReturnType<typeof invoiceView>>();
  const rows = await tx.pharmacyInvoice.findMany({ where: { messageId: { in: messageIds } }, include: invoiceInclude });
  return new Map(rows.map(row => [row.messageId!, invoiceView(row, actor)]));
}
