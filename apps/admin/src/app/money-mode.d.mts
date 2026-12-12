export function moneyMode(statuses: ({ liveCashOnDelivery?: unknown; paused?: unknown } | null)[]): { tone: 'live' | 'paused' | 'demo' | 'unknown'; label: string | null; count: number };
