import type { Tone } from './recovery.mjs';
type Figures = { paidPiasters: number; refundedPiasters: number; refundedToCustomersPiasters: number; netPiasters: number; unanswered: number; disputed: number };
export function liveStatementTotals(branches: Figures[]): Figures;
export function statementMove(row: { kind: string; answer: string | null; reversed: boolean }): { label: string; state: { label: string; tone: Tone } | null };
