# Phase 1 verification — 2026-11-20

Implemented locally in `codex/phase-1-database-identity` from starter commit `7204d39`. This report covers Phase 1 only; no public checkout, payment/refund operations, routing, dispatch or mobile applications are enabled. The shared ChatGPT link did not expose conversation content through the available reader; repository instructions and specifications supplied the implementation scope.

## Completed work

1. Read the repository instructions, plans, prompts and product/domain/security specifications; checked the unchanged starter first. Its integrity checks and all 8 existing domain tests passed.
2. Installed the pinned pnpm 10.16.1 dependencies and recorded a lockfile. Moved Prisma Client into runtime dependencies and pinned both Prisma packages to 6.19.3. Restricted allowed dependency install scripts to the three Prisma packages. Root scripts use Corepack explicitly so a different pnpm on PATH cannot silently run workspace commands.
3. Validated Prisma, generated and inspected the initial PostgreSQL migration, wrapped it in an explicit transaction, and applied it to development and test databases. Preserved the starter domain relationships with no vendor-count cap. Added credentials, active-account flags, sessions, explicit region/branch grants and mutation receipts. Timestamp columns use timezone-aware instants.
4. Added Prisma lifecycle handling and separate process liveness and database readiness. Implemented password authentication with expiring/revocable opaque sessions, current-role checks and input/rate-limit controls. No login-by-phone shortcut, public role selection, hard-coded credentials or default accounts.
5. Added scoped region/vendor/branch management and read-only master/vendor order APIs. Management writes have validated input, audit reasons and serializable idempotent transactions. Merchants cannot read the customer master order or another branch's suborder. Regional admins cannot access another region or modify global vendor identity shared across regions.
6. Added database/HTTP tests, operator provisioning, migration/rollback/startup documentation, API contracts and PostgreSQL-backed CI configuration. Updated the phase status without advancing into later-phase behavior. During the pre-PR review, made admin lint generate Next route types before TypeScript checking so it also works before a production build on a fresh checkout.

## Local environment

- Windows, Node.js 24.18.0, npm 11.16.0, Corepack pnpm 10.16.1.
- PostgreSQL 18.7, existing service on loopback port 5432.
- Dedicated `tayarak_dev` application login: NOSUPERUSER, NOCREATEDB, NOCREATEROLE; separate owned databases `tayarak_dev` and `tayarak_test`.
- Local connection passwords are generated and stored in ignored `.env`; the administrative PostgreSQL password is not stored in project files. No operator/customer/vendor accounts are seeded in the development database.

## Commands actually run and outcomes

| Command | Result |
|---|---|
| `python scripts/check_repo.py` (before implementation) | Passed both starter integrity checks |
| `node --test apps/api/src/domain/pricing.test.mjs apps/api/src/domain/settlement.test.mjs` (before implementation) | 8 passed |
| `corepack pnpm install --frozen-lockfile --network-concurrency=24 --reporter=append-only` | Passed using pnpm 10.16.1 |
| `corepack pnpm db:validate` | Valid Prisma schema |
| `node apps/api/scripts/prisma.mjs migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script` | Generated baseline SQL; then inspected and wrapped in BEGIN/COMMIT |
| `corepack pnpm db:generate` | Prisma Client generated |
| `corepack pnpm db:migrate` | Initial migration applied to development DB |
| `corepack pnpm build` | API and Next.js production builds passed |
| `corepack pnpm lint` | API and admin TypeScript checks passed (`tsc --noEmit`; admin generates Next route types first) |
| `corepack pnpm test` | 8 domain + 15 PostgreSQL/HTTP tests passed; 0 failures, 0 skips; test migration applied automatically |
| `git diff --check` | Passed; Git emitted Windows LF/CRLF notices only |
| `node apps/api/scripts/prisma.mjs migrate status` and the `--test` variant | Both database schemas up to date |
| `node apps/api/scripts/prisma.mjs migrate diff --from-schema-datasource prisma/schema.prisma --to-schema-datamodel prisma/schema.prisma --exit-code` and the `--test` variant | No difference detected in either database |
| Production entry point `node apps/api/dist/main.js` and HTTP probes | Liveness 200, database readiness 200, anonymous vendor access 401 |

Integration coverage includes 1/4/30 distinct vendors per persisted master order; item snapshots; duplicate-key/duplicate-branch atomic failure; foreign-key enforcement; operator account provisioning and real password login; token hashes, logout, expiry and inactive users; current role/grant changes; customer, merchant and region isolation; readiness failure; login limits; validation, idempotency conflicts, concurrent duplicate vendor creation and exactly one committed audit event.

Initial installation attempts did encounter environmental issues: PATH selected pnpm 11.25.0, which rejected unapproved Prisma install scripts; switching to pinned pnpm initially required noninteractive CI mode for rebuilding its modules directory. An unfrozen install was slow resolving registry metadata. The final locked pnpm 10 install succeeded after those issues were corrected. No initial failed command is being counted as a pass. A temporary isolated cluster was stopped after the existing PostgreSQL service became available; the final implementation uses the existing service.

The pre-PR rebuild also encountered a Windows EPERM engine-DLL rename because the production-entry-point smoke test was still running. Stopped only that smoke-test API process before regenerating Prisma and rerunning verification; the Windows startup guide now documents this requirement. The review found no remaining Phase 1 authorization or schema-drift blocker. The staged patch was checked for the actual ignored local credentials, private keys, GitHub token patterns and accidental local/generated runtime files before commit.

## Remaining limits and next work

- Authentication is a secure development foundation, not a finished production identity product: phone verification, recovery, privileged MFA, password/role-management APIs and authentication UI are still pending. The limiter is process-local; distributed deployment needs shared abuse controls. Trusted operators currently provision/grant accounts; password resets must revoke sessions transactionally.
- The Next.js admin remains a static shell. Vendor management is implemented in the API; no working management UI is claimed. Customer/rider Flutter apps remain unimplemented.
- Financial tables retain the proposed baseline, but financial state transitions, immutable ledger enforcement, funding/reconciliation, cancellation/refund workflows, checkout-region consistency, route limits and dispatch concurrency remain later-phase work. No enabled API can perform those operations.
- This report records local build/tests. Docker, browser UI flows and production deployment were not run. Hosted GitHub Actions results are reported separately on the pull request; local results alone do not certify hosted CI.
- The initial schema cannot be rolled back while preserving its rows by dropping tables. Use verified backup/restore for real data; destructive resets are restricted to a deliberately disposable test database. See `DATABASE.md`.

## Start locally from CMD

```cmd
cd /d "E:\طيارك\tayarak"
corepack pnpm dev:api
```

In a separate CMD:

```cmd
cd /d "E:\طيارك\tayarak"
corepack pnpm dev:admin
```

API liveness: `http://127.0.0.1:3001/api/health`; readiness: `http://127.0.0.1:3001/api/ready`; static admin: `http://localhost:3000`. Use the operator provisioning instructions in `DATABASE.md` to create the first actual account; there are no default credentials.
