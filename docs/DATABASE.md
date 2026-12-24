# Phase 1 database and identity operations

Phase 2 adds an additive catalog/cart/order migration. See [PHASE2.md](PHASE2.md) for approval/inventory defaults, snapshot enforcement, legacy-data validation and rollback notes. Run the same migration commands below; they apply both committed migrations. Normal startup does not enable sandbox checkout.

Use Node.js 22+ and the repository's pinned pnpm 10 (`corepack pnpm`). All commands below run from the repository root. `.env` is loaded by API startup and Prisma scripts; existing environment variables take precedence. Never commit `.env`, account passwords, bearer tokens, or customer records.

## Existing PostgreSQL service (Windows or Linux)

Connect as a PostgreSQL administrator through `psql -h 127.0.0.1 -U postgres -d postgres`. On Windows, if psql is absent from PATH, use `"C:\Program Files\PostgreSQL\18\bin\psql.exe"`. Create an application login and two databases:

```sql
CREATE ROLE tayarak_dev LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
\password tayarak_dev
CREATE DATABASE tayarak_dev OWNER tayarak_dev;
CREATE DATABASE tayarak_test OWNER tayarak_dev;
```

The `\password` prompt avoids putting a password into shell history. The application must use this dedicated login rather than the PostgreSQL administrator. Restrict PostgreSQL to loopback for local work. Copy `.env.example` to `.env` and replace the two connection passwords (URL-encode special characters). `TEST_DATABASE_URL` must point to a separate database whose name ends in `_test`.

```powershell
corepack pnpm install --frozen-lockfile
corepack pnpm db:validate
corepack pnpm db:generate
corepack pnpm db:migrate
corepack pnpm db:migrate:test
corepack pnpm build
corepack pnpm lint
corepack pnpm test
python scripts/check_repo.py
corepack pnpm dev:api
# Separate terminal:
corepack pnpm dev:admin
```

API: `http://127.0.0.1:3001/api/health` for liveness; `/api/ready` checks a migrated database table and returns 503 on failure without database details. API startup fails if the database cannot connect. Readiness does not certify future payments, routing or dispatch integrations.

On Windows, stop running project API processes before `db:generate`, `build` or `test`: the loaded Prisma engine DLL can otherwise prevent regeneration with an EPERM rename error. Stop only this project's API, then rerun the command; do not terminate unrelated Node.js processes.

## Optional Docker infrastructure

If you already run local PostgreSQL on 5432, use it or explicitly remap Docker to another free loopback port. Set a local `POSTGRES_PASSWORD` in `.env` before `docker compose up -d postgres`; use the same password in the connection URLs. Compose creates `tayarak_dev` only. Create `tayarak_test` with `docker compose exec postgres createdb -U tayarak_dev tayarak_test`. This local Docker role is the image's bootstrap administrator; deploy with separate migration and restricted runtime credentials before production. Redis is optional and unused by Phase 1.

## Connection limits

The API adds limits to `DATABASE_URL` when it connects (`apps/api/src/database/url.ts`). A value already written in the URL wins.

| Setting | Default | Meaning |
|---|---|---|
| `DB_POOL_SIZE` | Prisma's (2 × processors + 1); 10 for the dispatch worker | Connections per API process. Keep processes × size well below PostgreSQL's `max_connections`, with room for migrations, backups and an operator. With `DISPATCH_WORKER_ENABLED=true` the API refuses fewer than 6, here or as `connection_limit` in `DATABASE_URL`: each of the worker's five rounds keeps one connection for its lock and works through another, so a smaller pool can be full of rounds that wait for each other. |
| `DB_POOL_TIMEOUT_SECONDS` | 10 | How long a request waits for a free connection |
| `DB_STATEMENT_TIMEOUT_MS` | 15000 | PostgreSQL cancels a single statement after this, including a lock wait. Same as the 15 s transaction limit. |
| `DB_IDLE_TRANSACTION_TIMEOUT_MS` | 60000 | Ends a transaction left open by a crashed caller |

Values outside their range stop the API at startup. Migrations and operator scripts use their own connections and are not limited.

## Roles and table rights (deployment)

The API must not log in as the owner of its tables: an owner can drop triggers, truncate ledgers and rewrite the audit log. `deploy/db/` holds the two files a deployment applies with `psql`.

| Role | Login | What it is for |
|---|---|---|
| `tayarak_owner` | no | Owns the schema and every object in it |
| `tayarak_migrator` | yes | Runs migrations. Each of its sessions switches to `tayarak_owner` automatically |
| `tayarak_app` | yes | The API. Read, insert and update; DELETE only on the tables the code deletes from; no UPDATE on `AuditLog`, `DispatchEvent`, `MutationReceipt`; never TRUNCATE, triggers, DDL or the migration history |
| `tayarak_retention` | yes | Reserved for scheduled purges (roadmap F8); nothing yet |

Order, for a new database and after every release:

1. Once, as a PostgreSQL administrator: `psql -d <db> -f deploy/db/roles.sql`. Then set the login passwords from the secret store (`ALTER ROLE tayarak_app PASSWORD …`), never in a file.
2. Migrate as the migrator: `MIGRATION_DATABASE_URL=postgresql://tayarak_migrator:…@host/db corepack pnpm db:migrate`. `db:migrate` and `check-migrations` use `MIGRATION_DATABASE_URL` when it is set.
3. After every migration, as the migrator: `psql -d <db> -f deploy/db/grants.sql`. It is safe to repeat.
4. The API's `DATABASE_URL` uses `tayarak_app`. In staging and production the API refuses to start if its login is a superuser, owns a table, may create objects or may truncate a table.

`apps/api/test/db-roles.test.mjs` builds a fresh database this way and proves, table by table, what `tayarak_app` can and cannot do. That includes the PostgreSQL errors for DELETE, TRUNCATE, `DISABLE TRIGGER`, `DROP TRIGGER`, `CREATE` and reading the migration history. It needs `ROLES_ADMIN_DATABASE_URL`, a login that may create roles and databases, and `psql` on the path (or `PSQL`). CI provides both.

**Running the test suite with the API as `tayarak_app`.** `DB_SESSION_ROLE=tayarak_app` makes the API switch role as it connects, while the test fixtures keep their own login. The synthetic finance lab gives its temporary schema the same rights. CI does this. Locally, once, as the administrator: run `roles.sql` (it creates the roles), then `GRANT tayarak_app TO tayarak_dev`. After that, as `tayarak_dev`, run `grants.sql` on `tayarak_test` after each test migration.

## Shared request limits

`AttemptCounter` holds the request limits (sign-in, account codes, Rider locations, quotes, route geometry), so every API instance and every restart shares them (roadmap F5c).
- There is one row per limit and key, valid for a minute from its first request, by the database clock.
- The key is a SHA-256 hash, never the address, phone number or user ID itself.
- The API's login may delete rows, to purge expired ones (`deploy/db/grants.sql`).

## Database rules on orders and sandbox rows

Migrations `20261206001000` and `20261206002000` add rules that hold whatever the API or its login does:

- **Sandbox rows only in a test database.** An `Order` with `isSandbox = true`, or any row in a `Sandbox*` table, can be written only in a database whose name ends in `_test` (`tayarak_sandbox_database()`). A production database therefore cannot hold synthetic orders or synthetic money, even if a gate in the code were wrong. Every `Sandbox*` table carries the `sandbox_row_database_guard` trigger, and `db-integrity.test.mjs` fails if a new one does not.
- **Synthetic rules stay on synthetic orders.** Before this, no real shop order could ever become `DELIVERED`, because only a sandbox completion row satisfied the check. The completion rule now applies to sandbox orders only. No order, real or synthetic, can leave `DELIVERED`.
- **Order money:**
  - Goods total, delivery fee and commission are never negative, and the commission is never above the delivery fee (`Order_money_valid`).
  - The commission rate is 0–100% and the distance is never negative.
  - A shop's goods total is never negative (`VendorOrder_money_valid`).
  - Both checks are validated against existing rows when those comply, which is always true for a new database.
- **Goods total = sum of the shops' totals,** checked when the transaction commits, so an order and its shop orders are written together. Deleting shop orders is not checked: the API's login cannot delete them.

## Production cash ledger

Migration `20261206003000_production_cash_ledger` adds `CashLedgerEntry` and `CashLedgerAcknowledgement`, the append-only record of real cash on real orders. Nothing writes to them yet. The rules PostgreSQL enforces are listed in [production/LEDGER.md](production/LEDGER.md): positive whole piasters, parties by kind and matching the order, real orders only, no UPDATE/DELETE/TRUNCATE, one live row per subject, and exact reversals.

Tests that write ledger rows must roll back their transaction (`cash-ledger.test.mjs` shows how), because the rows cannot be deleted afterwards.

## Migrations, review and rollback

Before migrating an existing database, run `node apps/api/scripts/check-migrations.mjs` (`--test` for the test database). It only reads. It compares each applied migration with its committed file, because `migrate deploy` continues even when an applied file differs. If it prints STOP, back up the database and review the difference; do not deploy, reset or edit `_prisma_migrations`.

The initial migration materializes the existing proposed domain tables plus identity sessions, explicit region/branch membership grants and idempotency receipts. Its financial tables reserve relationships only: Phase 1 exposes no financial writes, checkout, quotes or dispatch. UTC instants use PostgreSQL `timestamptz(3)`; display and settlement boundaries use Africa/Cairo in later phases.

`db:migrate` uses `prisma migrate deploy`, never schema push or an automatic reset. The local app role has no CREATEDB permission and cannot create shadow databases. To develop a later migration, provision a separate disposable shadow database and explicitly configure Prisma's datasource `shadowDatabaseUrl` to use its environment variable before running `prisma migrate dev --create-only`, or generate/review a schema diff explicitly. An environment variable alone does not configure Prisma's shadow connection. Review SQL and back up data before applying schema changes.

This baseline has no safe data-preserving down migration: it creates the whole schema. To undo a deployment containing real data, restore a verified pre-migration backup into a separate database and switch the connection after review. Never drop financial or identity tables to simulate rollback. Prisma's `migrate resolve --rolled-back` changes migration metadata only; it does not undo SQL.

To reset **only a disposable test database**, verify the full target host/database first and run `node apps/api/scripts/prisma.mjs --test migrate reset --force --skip-seed`. This deletes all rows in that test target and reapplies committed migrations. Ordinary integration tests use isolated synthetic fixtures and remove only their own rows; they do not reset databases. Do not point test URLs at a production server, even if a name ends with `_test`.

## Initial operator account and grants

Phase 3 adds the third migration, `20261121000200_pricing_hybrid_dispatch`, for vehicle policies, immutable delivery quotes and dispatch jobs/offers/shared routes/assignments/events. New rider GPS/capacity and product cargo/readiness fields intentionally leave legacy data operationally ineligible until configured. See [Phase 3 setup and rollback](PHASE3.md) and [verification results](PHASE3_RESULTS.md). Apply to both separate databases using the existing deploy commands; never reset development data or edit an applied migration.

There are no default accounts or demo seed users. Use this command only for the first super administrator; make the others in the portal ([ACCOUNTS.md](ACCOUNTS.md)). Build the API, then run `corepack pnpm user:create '<E.164-phone>' '<display-name>' SUPER_ADMIN` in a terminal. It asks twice for a unique password of 15–128 characters and does not show it. A script can supply it temporarily through `TAYARAK_BOOTSTRAP_PASSWORD` instead. In PowerShell, read it without echoing:

```powershell
$credential = Get-Credential -UserName 'operator' -Message 'Enter the new Tayarak account password'
$env:TAYARAK_BOOTSTRAP_PASSWORD = $credential.GetNetworkCredential().Password
try {
  corepack pnpm user:create '<E.164-phone>' '<display-name>' SUPER_ADMIN
} finally {
  Remove-Item Env:TAYARAK_BOOTSTRAP_PASSWORD
  $credential = $null
}
```

This is a trusted local operator action, requiring database access. It creates a user and audit event transactionally and never prints passwords or tokens. Duplicate phones fail; it does not overwrite accounts. Use the same password input flow for other roles:

```text
corepack pnpm user:create <phone> <name> CUSTOMER
corepack pnpm user:create <phone> <name> ADMIN <region-id>
corepack pnpm user:create <phone> <name> MERCHANT - <branch-id>
corepack pnpm user:create <phone> <name> RIDER <region-id>
```

SUPPORT and FINANCE also require region grants, but have no operational order permissions in Phase 1. Provisioning a RIDER identity does not create an eligible Rider profile or enable dispatch. No real phone verification, account recovery, MFA or production authentication UX is implemented. The operator CLI is the only account/grant creation surface; there is no public registration or client-supplied role grant. Additional grants, role changes, disabling accounts and password resets require a trusted reviewed operator procedure until management APIs are implemented. Password reset must revoke all of that user's AuthSession records in the same transaction.

Login uses E.164 phone plus password, asynchronous salted scrypt (N=32768, r=8, p=1), and an 8-hour opaque random bearer token. Only SHA-256 token fingerprints are persisted; logout removes the session. Each request reloads the current role, active state and object grants. Send tokens using Authorization headers over HTTPS outside local development; do not put tokens in URLs or browser localStorage. Authentication responses use `Cache-Control: no-store`.

Login is limited to 10 attempts/minute per direct socket IP, including malformed input. This limiter is in-memory, suitable for a single local API instance; production requires a shared limiter, account abuse controls, TLS termination, MFA for privileged users and an explicit trusted-proxy policy. Spoofed forwarding headers do not change the IP used by the current server.

## D3e owned declaration storage (migrations30–31)

Apply current migrations before the new API binary: dispatch custody guards query the new table.30 adds immutable, nonce-owned-synthetic-only merchant declaration history and all-funding-mode identity fences;31 fixes native transaction-clock default representation without changing stored facts or checksum30. Both local DBs were migrated with zero drift. No physical ACK endpoint exists. Rollback preserves rows and guards; use forward fixes and a compatible reviewed application, never delete immutable custody history. Scope/verification: [SANDBOX_CUSTODY_STORAGE.md](SANDBOX_CUSTODY_STORAGE.md).

Migrations30/31 were first applied with CRLF bytes. Per-file `.gitattributes` exceptions retain those exact applied bytes (and allow CR-at-EOL while retaining other whitespace checks); the general LF migration rule remains for future migrations. Staged Git blobs must hash exactly like both databases, not merely like the worktree. Never rewrite an applied script to normalize formatting.
