export const boardColumns: { key: 'NEW' | 'WORK' | 'READY'; statuses: string[] }[];
export function columnOf(status: string): 'NEW' | 'WORK' | 'READY' | null;
export function ageText(iso: unknown, now?: number): string;
export function readyText(iso: unknown, now?: number): string;
export function isLate(iso: unknown, now?: number): boolean;
export function columnCount(orders: { status: string }[], key: 'NEW' | 'WORK' | 'READY'): number;
