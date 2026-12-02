export type Actor = { id: string; displayName: string; role: string };
export class ApiError extends Error { status: number; constructor(status: number, message: string); }
export class WebSession {
  constructor(fetcher?: typeof fetch);
  actor: Actor | null;
  readonly revision: number;
  readonly authenticated: boolean;
  clear(): void;
  request<T = unknown>(path: string, options?: { method?: string; body?: unknown; key?: string; public?: boolean }): Promise<T>;
  login(phone: string, password: string, roles: string[]): Promise<Actor>;
  logout(): Promise<void>;
}
export function egp(piasters: number): string;
export function parseEgpPiasters(input: string): number;
