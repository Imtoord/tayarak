import type { WebSession } from './web-session.mjs';
export function pushSupported(scope?: unknown): boolean;
export function needsHomeScreen(scope?: unknown): boolean;
export function browserToken(scope?: unknown): Promise<string | null>;
export function connectBrowser(session: WebSession, scope?: unknown): Promise<boolean>;
