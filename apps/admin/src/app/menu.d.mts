type Row = { name: string; section?: string | null; isAvailable: boolean; stockQuantity: number; version: number };
export function menuSections(rows: { section?: string | null }[] | null | undefined): { name: string; count: number }[];
export function inSection(row: { section?: string | null }, section: string | null): boolean;
export function matching<T extends { name: string }>(rows: T[] | null | undefined, find: string): T[];
export function availabilityChange(product: Pick<Row, 'version'>, available: boolean): { isAvailable: boolean; expectedVersion: number; reason: string };
export function availabilityWord(product: Pick<Row, 'isAvailable' | 'stockQuantity'>): string;
export function offerPercent(was: number, now: number): number;
export type QuickKeys = { product: string; picture: string; id?: string };
export function keysAfterChange(keys: QuickKeys | null, field: string, newKey: () => string): QuickKeys | null;
