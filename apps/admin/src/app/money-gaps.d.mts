export type RiderFault = {
  id: string; riderId: string; riderName: string; orderId: string | null; anythingOrderId: string | null; liveReturnCaseId: string | null;
  feePiasters: number; reason: string; requestedById: string; state: string; decisionNote: string | null;
  feeRefund: { entryId: string; amountPiasters: number; evidenceReference: string | null; answer: string | null } | null;
};
export type Refusal = { id: string; anythingOrderId: string; receiptPiasters: number; note: string; decidedById: string; customerName: string; customerPaused: boolean; reimbursement: { entryId: string; amountPiasters: number; answer: string | null } | null };
export type ChargePayment = { id: string; riderId: string; amountPiasters: number; evidenceReference: string | null; actorId: string; recordedAt: string };
export type MoneyQueue = { faultsToDecide: RiderFault[]; feeRefundsToPay: RiderFault[]; refusalsToReimburse: Refusal[]; unconfirmedChargePayments: ChargePayment[] };
export function parseMoneyQueue(raw: unknown): MoneyQueue;
export function poundsToPiasters(text: string): number | null;
export function beforeReversal(kind: string): string | null;
export function canDecideFault(fault: RiderFault, actorId: string | undefined): boolean;
export function canReimburse(refusal: Refusal, actorId: string | undefined): boolean;
export function canConfirmCharge(payment: ChargePayment, actorId: string | undefined): boolean;
