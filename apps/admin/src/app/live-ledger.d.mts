export const ledgerKinds: Record<string, string>;
export type LedgerRow = { id: string; kind: string; amountPiasters: number; currency: string; riderId: string; orderId: string | null; vendorOrderId: string | null; branchId: string | null; reversalOfId: string | null; actorRole: string; evidenceReference: string | null; note: string | null; occurredAt: string; recordedAt: string; answer: string | null; reversedById: string | null };
export type Ledger = { regionId: string; from: string; to: string; truncated: boolean; rows: LedgerRow[] };
export function ledgerCsv(ledger: { from: string; to: string; rows: LedgerRow[] }): string;
