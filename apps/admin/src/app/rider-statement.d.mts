export type RiderStatementSummary = { trips: number; goodsCollectedPiasters: number; feesCollectedPiasters: number; cashCollectedPiasters: number; goodsPaidToShopsPiasters: number; goodsRefundedByShopsPiasters: number; commissionAccruedPiasters: number; commissionPaidPiasters: number; refusalsReimbursedPiasters: number; faultChargesPiasters: number; chargesPaidPiasters: number };
export type RiderStatementFile = {
  riderId: string; period: 'WEEK' | 'MONTH'; periodStart: string; periodEnd: string; summary: RiderStatementSummary;
  netCashPiasters: number; commissionOutstandingPiasters: number; chargesOutstandingPiasters: number;
  rows: { id: string; kind: string; amountPiasters: number; orderId: string | null; evidenceReference: string; recordedAt: string; reversed: boolean; answer: string | null }[];
};
export const kindLabels: Record<string, string>;
export function parseRiderStatement(value: unknown): RiderStatementFile;
export function statementLines(s: RiderStatementFile): [string, string][];
export function riderStatementCsv(s: RiderStatementFile): string;
export function riderStatementHtml(s: RiderStatementFile): string;
export function riderStatementFileName(s: { periodStart: string }, extension: 'csv' | 'html'): string;
