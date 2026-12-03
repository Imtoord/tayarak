import type { Tone } from './recovery.mjs';
export type Payment = { id: string; orderId: string; flow: string; amountPiasters: number; version: number; createdAt: string; shop: string; paidBy: string; canConfirm: boolean; canAcknowledge: boolean; acknowledgedByPayee: boolean };
export const flows: Record<string, [string, string]>;
export function parsePayments(page: unknown): { items: Payment[]; nextBefore: string | null; simulatedProvider: boolean };
export function paymentStep(row: Payment): { label: string; tone: Tone };
export function orderCode(id: string): string;
