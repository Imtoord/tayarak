export type FunnelStepId = 'shopViewed' | 'cartAdded' | 'checkoutOpened' | 'orderPlaced' | 'orderDelivered';
export type FunnelStep = { step: FunnelStepId; count: number; conversionBps: number | null; aboveEarlier: boolean };
export type Funnel = {
  period: { from: string; to: string; days: number }; previousPeriod: { from: string; to: string; days: number };
  steps: FunnelStep[]; previousSteps: FunnelStep[]; overallBps: { current: number | null; previous: number | null };
  series: ({ date: string } & Record<FunnelStepId, number>)[];
};
export const funnelInfo: Record<FunnelStepId, { label: string; definition: string }>;
export const funnelOrder: FunnelStepId[];
export function parseFunnel(body: unknown): Funnel;
export function formatBps(value: number | null): string;
export function barWidths(list: FunnelStep[]): number[];
