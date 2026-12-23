export function tripMeters(text: unknown): number | null;
export function tripShops(text: unknown): number | null;
type Numbers = { basePiasters: number; perStartedKmPiasters: number; extraPickupPiasters: number; minPiasters: number; commissionBps: number };
export function comparisonKey(path: string, tariff: Numbers): string;
export type Breakdown = { billedKm: number; base: number; distance: number; extraShops: number; extra: number; raw: number; minimumApplied: boolean; fee: number; commission: number; rider: number };
export function priceBreakdown(tariff: Numbers | null | undefined, meters: number, shops: number): Breakdown | null;
