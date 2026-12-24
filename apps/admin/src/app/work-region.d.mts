import type { WebSession } from './web-session.mjs';
export type WorkRegion = { id: string; name: string };
export function workRegion(session: WebSession): { region: string; regions: WorkRegion[] | null };
export function keepWorkRegion(session: WebSession, changes: { region?: string; regions?: WorkRegion[] }): void;
export function openingRegion(session: WebSession, regions: WorkRegion[]): string;
