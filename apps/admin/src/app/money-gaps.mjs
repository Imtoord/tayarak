// Money after delivery (docs/production/LEDGER.md, "Refunds, Rider fault and refused purchases"; owner decisions D4 and
// D19): checks and labels for the finance desk, kept apart so they can be tested without React.
import { msg } from '../l10n/text.mjs';
import { parseEgpPiasters } from './web-session.mjs';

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

/** Whole piasters from pounds typed by staff ("12.5" or "١٢٫٥" → 1250); null when it is not a positive amount with at most 2 decimals. */
export function poundsToPiasters(text) {
  try { return parseEgpPiasters(String(text ?? '')); } catch { return null; }
}

const orderRows = ['MERCHANT_GOODS_PAYMENT', 'MERCHANT_GOODS_REFUND', 'CUSTOMER_GOODS_COLLECTION', 'CUSTOMER_FEE_COLLECTION', 'RIDER_COMMISSION_ACCRUAL', 'ANYTHING_GOODS_PURCHASE', 'ANYTHING_GOODS_COLLECTION'];
/** What to weigh before cancelling a row the order itself wrote, or null: once the order is over, only a new request approved by two people writes it again (live-cod.ts, deliveryKinds), and a decided fine not even that way. */
export const beforeReversal = kind => orderRows.includes(kind) ? msg('لو الطلب خلص، القيد ده مش هيتسجل تاني لوحده بعد إلغائه. راجع المبلغ والسبب. ولو اتلغى غلط، اطلب تسجيله من جديد من كشف المندوب.')
  : kind === 'RIDER_FAULT_CHARGE' ? msg('الغرامة دي مش هتتسجل تاني من هنا بعد إلغائها. راجع المبلغ والسبب قبل ما تكمّل.') : null;

/** A staff member may decide a fault only when someone else asked (the API refuses otherwise too). */
export const canDecideFault = (fault, actorId) => fault.state === 'REQUESTED' && fault.requestedById !== actorId;
/** Finance pays a refused purchase back only when a different staff member confirmed the refusal. */
export const canReimburse = (refusal, actorId) => !refusal.reimbursement && refusal.decidedById !== actorId;
/** A charge payment is confirmed by someone other than whoever recorded it. */
export const canConfirmCharge = (payment, actorId) => payment.actorId !== actorId;
