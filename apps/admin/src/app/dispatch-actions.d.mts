export function offerEnds(offer: { expiresAt: string }, now?: number): string | null;
export function dispatchActions(job: { state: string; offers: { state: string; expiresAt: string }[]; order: { isSandbox: boolean } }, now?: number): { openOffers: boolean; canSearch: boolean; searchLabel: string; canOffer: boolean; real: boolean };
