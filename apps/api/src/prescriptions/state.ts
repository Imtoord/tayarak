/**
 * How a pharmacy's invoice reaches the customer's basket (owner decision, 13 December 2026).
 *
 * The pharmacy writes the invoice in the standing thread; the system issues a short code; the customer types the
 * code and the invoice's items join the basket at the pharmacy's own prices. The invoice is never an order of its
 * own: the basket is one, the order is one, and it may hold a shop, a pharmacy and a restaurant together.
 *
 * What must always hold: a code works once, it expires, nothing reaches dispatch until the customer accepts the
 * basket, and no pharmacy line enters a basket without the prescription attached when a line needs one.
 */
export type InvoiceStatus = 'ISSUED' | 'REDEEMED' | 'EXPIRED' | 'VOID';
export type InvoiceAction = 'REDEEM' | 'EXPIRE' | 'VOID';

export class IllegalInvoice extends Error {}

export type InvoiceState = { status: InvoiceStatus; codeUsedAt: Date | null; codeExpiresAt: Date; needsPrescription: boolean; prescriptionKey: string | null };

/** The status after an action, or an error when the action is not allowed now. */
export function invoiceTransition(invoice: InvoiceState, action: InvoiceAction, now = new Date()): InvoiceStatus {
  if (invoice.status === 'REDEEMED') throw new IllegalInvoice('This code has already been used');
  if (invoice.status === 'EXPIRED') throw new IllegalInvoice('This code has expired');
  if (invoice.status === 'VOID') throw new IllegalInvoice('This invoice was cancelled by the pharmacy');
  switch (action) {
    case 'REDEEM':
      if (now >= invoice.codeExpiresAt) throw new IllegalInvoice('This code has expired');
      if (invoice.needsPrescription && !invoice.prescriptionKey) throw new IllegalInvoice('A prescription is required before these items can be added');
      return 'REDEEMED';
    case 'EXPIRE':
      return 'EXPIRED';
    case 'VOID':
      return 'VOID';
  }
}

/** Whether these items may enter a basket right now. */
export function mayJoinBasket(invoice: InvoiceState, now = new Date()): boolean {
  try { return invoiceTransition(invoice, 'REDEEM', now) === 'REDEEMED'; } catch { return false; }
}

/** Whether a line may be removed by the customer before accepting: always, and never below one line. */
export function canRemoveLine(lines: number): boolean {
  return lines > 1;
}
