export type Actor = { id: string; displayName: string; role: string; mustEnroll?: boolean };
export const serviceOff: string;
export function timeLimit(ms: number): AbortSignal;
export function isLate(problem: unknown): boolean;
export class ApiError extends Error { status: number; explained: boolean; constructor(status: number, message: string, explained?: boolean); }
export class WebSession {
  constructor(fetcher?: typeof fetch);
  actor: Actor | null;
  readonly revision: number;
  readonly authenticated: boolean;
  clear(): void;
  request<T = unknown>(path: string, options?: { method?: string; body?: unknown; key?: string; public?: boolean; picture?: Blob; asPicture?: boolean }): Promise<T>;
  login(phone: string, password: string, roles: string[]): Promise<Actor | null>;
  finishLogin(code: string, roles: string[]): Promise<Actor>;
  enrolled(): Actor | null;
  renamed(displayName: string): Actor | null;
  logout(device?: () => Promise<string | null>): Promise<void>;
}
export function explain<T>(action: Promise<T>, texts: Record<number, string>): Promise<T>;
export function readAllPages(session: Pick<WebSession, 'request'>, path: string, onPage?: (rows: unknown[]) => void): Promise<unknown[]>;
export function phoneNumber(input: unknown): string;
export function egp(piasters: number): string;
export function parseEgpPiasters(input: string): number;
