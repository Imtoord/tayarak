/**
 * The database URL the API connects with: DATABASE_URL plus pool and timeout limits.
 *
 * - DB_POOL_SIZE (1–100): connections per API process (Prisma `connection_limit`). Unset keeps Prisma's default,
 *   twice the processor count plus one. On one small server, keep processes × size well below PostgreSQL's
 *   max_connections, leaving room for migrations, backups and an operator. The dispatch worker
 *   (DISPATCH_WORKER_ENABLED=true) needs at least one more than its rounds, and gets twice as many when it is unset.
 * - DB_POOL_TIMEOUT_SECONDS (1–60, default 10): how long a request waits for a free connection before failing.
 * - DB_STATEMENT_TIMEOUT_MS (1000–600000, default 15000): PostgreSQL cancels any one statement after this, so a
 *   stuck query or lock wait cannot hold a connection forever. It matches the 15 s interactive transaction limit.
 * - DB_IDLE_TRANSACTION_TIMEOUT_MS (1000–600000, default 60000): ends a transaction left open by a crashed caller.
 *
 * - DB_SESSION_ROLE: a PostgreSQL role the API switches to as it connects (`-c role=…`). For running the test
 *   suite with the app as tayarak_app while the test fixtures keep the owner login. A deployment logs in as
 *   tayarak_app directly instead.
 *
 * A value already written in DATABASE_URL wins, so an operator can still tune one connection by hand; the least the
 * worker needs holds for it too. If the URL has its own `options`, none of the statement, idle or role settings are added.
 */
type Env = Record<string, string | undefined>;

/**
 * The worker's rounds: search, ring and push (logistics/dispatch.ts), search and ring of the rides (rides/rides.ts). Each
 * keeps one connection for its advisory lock as long as it runs and does its work through another. With a pool of this
 * size or less, rounds that overlap hold every connection and wait for each other: nobody is offered an order meanwhile.
 */
export const workerRounds = 5;

function bounded(env: Env, name: string, min: number, max: number, fallback?: number): number | undefined {
  const text = env[name]?.trim();
  if (!text) return fallback;
  const value = Number(text);
  if (!/^\d+$/.test(text) || value < min || value > max) throw new Error(`${name} must be a whole number from ${min} to ${max}`);
  return value;
}

export function databaseUrl(env: Env = process.env): string {
  const url = new URL(env.DATABASE_URL ?? '');
  const worker = env.DISPATCH_WORKER_ENABLED === 'true';
  const pool = bounded(env, 'DB_POOL_SIZE', worker ? workerRounds + 1 : 1, 100, worker ? workerRounds * 2 : undefined);
  const wait = bounded(env, 'DB_POOL_TIMEOUT_SECONDS', 1, 60, 10)!;
  const statement = bounded(env, 'DB_STATEMENT_TIMEOUT_MS', 1000, 600_000, 15_000)!;
  const idle = bounded(env, 'DB_IDLE_TRANSACTION_TIMEOUT_MS', 1000, 600_000, 60_000)!;
  const params = url.searchParams;
  if (pool !== undefined && !params.has('connection_limit')) params.set('connection_limit', String(pool));
  if (worker && !(Number(params.get('connection_limit')) > workerRounds)) throw new Error(`connection_limit in DATABASE_URL must be at least ${workerRounds + 1} for the dispatch worker`);
  if (!params.has('pool_timeout')) params.set('pool_timeout', String(wait));
  const role = env.DB_SESSION_ROLE?.trim();
  if (role && !/^[a-z_][a-z0-9_]{0,62}$/.test(role)) throw new Error('DB_SESSION_ROLE must be a lowercase PostgreSQL role name');
  if (!params.has('options')) params.set('options', `-c statement_timeout=${statement} -c idle_in_transaction_session_timeout=${idle}${role ? ` -c role=${role}` : ''}`);
  return url.href;
}
