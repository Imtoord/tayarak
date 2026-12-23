export const catalogColumns: [string, string][];
export function parseCsv(text: string): string[][];
export function piastersOf(value: unknown): number;
export type CatalogRow = { id?: string; name?: string; section?: string; description?: string; pricePiasters?: number; stockQuantity?: string; isAvailable?: string };
export function catalogRows(text: string): CatalogRow[];
export type RefusedRow = { line: number; problems: string[]; reasons?: { code: string; field?: string; max?: number; line?: number }[] };
export function rowProblems(refused: RefusedRow): string[];
export function catalogCsv(exported: { rows: { id: string; name: string; section: string | null; description: string | null; pricePiasters: number; stockQuantity: number; isAvailable: boolean }[] }): string;
