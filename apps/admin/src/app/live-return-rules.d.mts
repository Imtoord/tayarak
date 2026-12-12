export type LiveReturnLine = { orderItemId: string; qty: number; name: string; unitPricePiasters: number };
export type LiveReturnEvent = { version: number; kind: string; state: string; note: string | null; actorRole: string; occurredAt: string };
export type LiveReturn = { id: string; orderId: string; vendorOrderId: string; shop: string; reason: string; note: string | null; goodsPiasters: number; state: string; version: number; lines: LiveReturnLine[]; events: LiveReturnEvent[]; refundPolicy: string; refundState: string; refund: LiveReturnRefund | null; riderFault: { id: string; feePiasters: number; state: string } | null };
export type LiveReturnRefund = { entryId: string; amountPiasters: number; evidenceReference: string | null; recordedAt: string; answer: string | null; answeredBy: string | null; answeredAt: string | null };
export function liveReturnRefundState(state: string): string;
export function riderFaultState(state: string): string;
export function liveReturnState(state: string): string;
export function liveReturnReason(reason: string): string;
