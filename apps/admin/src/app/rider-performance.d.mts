export type Performance = {
  period: { from: string; to: string; days: number; timeZone: string };
  informationalOnly: true;
  completedDeliveries: number;
  offers: { received: number; accepted: number; rejected: number; expired: number; revoked: number; open: number; acceptanceRateBps: number | null; acceptanceRateReason: string | null };
  failedDeliveryRate: { value: null; reason: string };
  onTime: { eligible: number; onTime: number | null; rateBps: number | null; reason: string | null };
  deliveryDuration: { samples: number; averageSeconds: number | null; reason: string | null };
  rating: { average: number | null; count: number; scope: 'ALL_TIME' };
};
export type PerformanceRow = { key: string; label: string; value: string; args?: Record<string, string>; note: string };
export const performancePresets: readonly { days: number; label: string }[];
export function performanceQuery(days: number, now?: Date): string;
export function parsePerformance(row: unknown): Performance;
export function percentText(bps: number, locale?: string): string;
export function durationText(seconds: number): string;
export function performanceRows(row: Performance, locale?: string): PerformanceRow[];
