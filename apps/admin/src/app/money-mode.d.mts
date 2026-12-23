export function moneyMode(statuses: ({ liveCashOnDelivery?: unknown; paused?: unknown } | null)[]): { tone: 'live' | 'paused' | 'demo' | 'unknown'; label: string | null; count: number };
export function readStatuses<R, S>(regions: R[], read: (region: R) => Promise<S>, go?: () => boolean): Promise<(S | null)[]>;
