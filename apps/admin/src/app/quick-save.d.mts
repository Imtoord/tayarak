import type { QuickKeys } from './menu.mjs';
import type { WebSession } from './web-session.mjs';
export type QuickRow = { id: string; name: string; price: string; picture: Blob; url: string; keys: QuickKeys; state: 'READY' | 'SAVING' | 'SAVED' | 'NO_PICTURE' | 'FAILED'; problem: string };
export function newKeys(newKey: () => string): QuickKeys;
export function refused(error: unknown): boolean;
export function saveQuick(session: Pick<WebSession, 'request'>, branch: string, keys: QuickKeys, body: Record<string, unknown>, picture?: Blob | null): Promise<void>;
export function saveMany<T extends Pick<QuickRow, 'id' | 'keys' | 'state'>>(rows: T[], send: (row: T) => Promise<void>, show: (id: string, change: Partial<QuickRow>) => void, newKey: () => string): Promise<unknown>;
export function starterSections(category: string | undefined): string[];
