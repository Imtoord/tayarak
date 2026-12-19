export const boardColumns: { key: 'NEW' | 'WORK' | 'READY'; statuses: string[] }[];
export function columnOf(status: string): 'NEW' | 'WORK' | 'READY' | null;
export function ageText(iso: unknown, now?: number): string;
export function readyText(iso: unknown, now?: number): string;
export function isLate(iso: unknown, now?: number): boolean;
export function columnCount(orders: { status: string }[], key: 'NEW' | 'WORK' | 'READY'): number;
export function answerText(iso: unknown, now?: number): { text: string; late: boolean } | null;
export type Rating = { average: number | null; count: number } | null | undefined;
export function ratingText(rating: Rating): string;
