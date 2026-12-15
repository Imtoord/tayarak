export const pickupReadyMinutes: number[];
export function isPickup(order: { fulfilment?: string | null } | null | undefined): boolean;
export function pickupClock(iso: unknown): string;
export function pickupLine(order: { fulfilment?: string | null; status: string; expectedReadyAt?: string | null }): string;
export function noShowOpen(noShowFrom: string | null | undefined, now?: number): boolean;
