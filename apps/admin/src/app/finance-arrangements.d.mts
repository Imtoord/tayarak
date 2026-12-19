import type { Tone } from './recovery.mjs';
type Row = { reconciliationHold: boolean; reconciliationHoldReason?: string | null; openClaimCount: number; goodsSettled: boolean };
export function needsReview(row: Row): boolean;
export function reviewProblem(row: Row): string;
export function arrangementState(row: Row): { label: string; tone: Tone };
