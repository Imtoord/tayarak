/**
 * The database URL the API connects with: DATABASE_URL plus pool and timeout limits.
 *
 * - DB_POOL_SIZE (1–100): connections per API process (Prisma `connection_limit`). Unset keeps Prisma's default,
 *   twice the processor count plus one. On one small server, keep processes × size well below PostgreSQL's
 *   max_connections, leaving room for migrations, backups and an operator.
 * - DB_POOL_TIMEOUT_SECONDS (1–60, default 10): how long a request waits for a free connection before failing.
 * - DB_STATEMENT_TIMEOUT_MS (1000–600000, default 15000): PostgreSQL cancels any one statement after this, so a
 *   stuck query or lock wait cannot hold a connection forever. It matches the 15 s interactive transaction limit.
 * - DB_IDLE_TRANSACTION_TIMEOUT_MS (1000–600000, default 60000): ends a transaction left open by a crashed caller.
 *
 * A value already written in DATABASE_URL wins, so an operator can still tune one connection by hand.
 */
type Env = Record<string, string | undefined>;

function bounded(env: Env, name: string, min: number, max: number, fallback?: number): number | undefined {
  const text = env[name]?.trim();
  if (!text) return fallback;
  const value = Number(text);
  if (!/^\d+$/.test(text) || value < min || value > max) throw new Error(`${name} must be a whole number from ${min} to ${max}`);
  return value;
}

export function databaseUrl(env: Env = process.env): string {
  const url = new URL(env.DATABASE_URL ?? '');
  const pool = bounded(env, 'DB_POOL_SIZE', 1, 100);
  const wait = bounded(env, 'DB_POOL_TIMEOUT_SECONDS', 1, 60, 10)!;
  const statement = bounded(env, 'DB_STATEMENT_TIMEOUT_MS', 1000, 600_000, 15_000)!;
  const idle = bounded(env, 'DB_IDLE_TRANSACTION_TIMEOUT_MS', 1000, 600_000, 60_000)!;
  const params = url.searchParams;
  if (pool !== undefined && !params.has('connection_limit')) params.set('connection_limit', String(pool));
  if (!params.has('pool_timeout')) params.set('pool_timeout', String(wait));
  if (!params.has('options')) params.set('options', `-c statement_timeout=${statement} -c idle_in_transaction_session_timeout=${idle}`);
  return url.href;
}
