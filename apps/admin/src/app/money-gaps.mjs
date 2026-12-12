// Money after delivery (docs/production/LEDGER.md, "Refunds, Rider fault and refused purchases"; owner decisions D4 and
// D19): checks and labels for the finance desk, kept apart so they can be tested without React.

/**
 * @typedef {{ id: string, riderId: string, riderName: string, orderId: string | null, anythingOrderId: string | null, liveReturnCaseId: string | null,
 *   feePiasters: number, reason: string, requestedById: string, state: string, decisionNote: string | null,
 *   feeRefund: { entryId: string, amountPiasters: number, evidenceReference: string | null, answer: string | null } | null }} RiderFault
 * @typedef {{ id: string, anythingOrderId: string, receiptPiasters: number, note: string, decidedById: string, customerName: string, customerPaused: boolean,
 *   reimbursement: { entryId: string, amountPiasters: number, answer: string | null } | null }} Refusal
 * @typedef {{ id: string, riderId: string, amountPiasters: number, evidenceReference: string | null, actorId: string, recordedAt: string }} ChargePayment
 * @typedef {{ faultsToDecide: RiderFault[], feeRefundsToPay: RiderFault[], refusalsToReimburse: Refusal[], unconfirmedChargePayments: ChargePayment[] }} MoneyQueue
 */

const bad = () => { throw new Error('Invalid money queue'); };
const piasters = value => (Number.isSafeInteger(value) && value > 0 ? value : bad());
const list = value => (Array.isArray(value) ? value : bad());

/** @param {unknown} raw @returns {MoneyQueue} */
export function parseMoneyQueue(raw) {
  const q = /** @type {any} */ (raw);
  if (!q || typeof q !== 'object') bad();
  const fault = f => ({ ...f, feePiasters: piasters(f?.feePiasters), riderName: String(f?.riderName ?? '') });
  return {
    faultsToDecide: list(q.faultsToDecide).map(fault),
    feeRefundsToPay: list(q.feeRefundsToPay).map(fault),
    refusalsToReimburse: list(q.refusalsToReimburse).map(r => ({ ...r, receiptPiasters: piasters(r?.receiptPiasters) })),
    unconfirmedChargePayments: list(q.unconfirmedChargePayments).map(p => ({ ...p, amountPiasters: piasters(p?.amountPiasters) })),
  };
}

/** Whole piasters from pounds typed by staff ("12.5" → 1250); null when it is not a positive amount with at most 2 decimals. */
export function poundsToPiasters(text) {
  const value = String(text ?? '').trim();
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(value)) return null;
  const [whole, part = ''] = value.split('.');
  const n = Number(whole) * 100 + Number(part.padEnd(2, '0'));
  return n > 0 ? n : null;
}

/** A staff member may decide a fault only when someone else asked (the API refuses otherwise too). */
export const canDecideFault = (fault, actorId) => fault.state === 'REQUESTED' && fault.requestedById !== actorId;
/** Finance pays a refused purchase back only when a different staff member confirmed the refusal. */
export const canReimburse = (refusal, actorId) => !refusal.reimbursement && refusal.decidedById !== actorId;
/** A charge payment is confirmed by someone other than whoever recorded it. */
export const canConfirmCharge = (payment, actorId) => payment.actorId !== actorId;
