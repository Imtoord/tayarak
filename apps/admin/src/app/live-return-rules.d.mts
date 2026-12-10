export type LiveReturnLine = { orderItemId: string; qty: number; name: string; unitPricePiasters: number };
export type LiveReturnEvent = { version: number; kind: string; state: string; note: string | null; actorRole: string; occurredAt: string };
export type LiveReturn = { id: string; orderId: string; vendorOrderId: string; shop: string; reason: string; note: string | null; goodsPiasters: number; state: string; version: number; lines: LiveReturnLine[]; events: LiveReturnEvent[]; refundDecision: string };
export function liveReturnState(state: string): string;
export function liveReturnReason(reason: string): string;
