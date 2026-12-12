export type SalesRow = { orders: number; units: number; goodsPiasters: number };
export type SalesReport = {
  from: string; to: string; mode: 'LIVE' | 'SANDBOX'; totals: SalesRow;
  branches: (SalesRow & { branchId: string; branch: string })[];
  days: (SalesRow & { day: string })[];
  products: (SalesRow & { productId: string | null; name: string; branchId: string })[];
  productsTruncated: boolean;
};
export function csvCell(value: unknown): string;
export function pounds(piasters: number): string;
export function csv(rows: unknown[][]): string;
export function parseSalesReport(value: unknown): SalesReport;
export function salesCsv(report: SalesReport, translate?: (text: string, args?: Record<string, string | number | null | undefined>) => string): string;
