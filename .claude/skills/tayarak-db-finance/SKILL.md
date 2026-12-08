---
name: tayarak-db-finance
description: Use for Tayarak Prisma schema or migration changes, PostgreSQL grants and triggers, ledger or settlement logic, money arithmetic, or synthetic accounting tests.
---

# Tayarak database and money

## Migrations
- Forward only. Never edit an applied migration (`apps/api/prisma/migrations/*`). Run `node apps/api/scripts/check-migrations.mjs` and `--test` before any migrate; STOP on a mismatch.
- New table: grants in `deploy/db/grants.sql` (tayarak_app gets no DELETE on evidence/ledger tables, no TRUNCATE), truncate guard, and a row in `test/db-roles.test.mjs` expectations when it matters.
- Two migrations that `CREATE OR REPLACE` the same trigger function silently drop each other's change: read the latest definition first (see `20261208005500_quoted_order_guard_merge`).
- Locally: migrate as `tayarak_dev`, never as postgres (owner tests break).

## Money invariants (AGENTS.md, docs/production/LEDGER.md, LIVE_COD.md)
- Integer piasters, integer meters, commission in basis points. No floats.
- Goods principal, delivery fee, commission, Rider earnings, refunds and returns are separate lines. GMV is not revenue.
- `CashLedgerEntry` is append-only; corrections are new rows; reversals need a second person.
- Timestamps UTC; business days and statement weeks/months in Africa/Cairo.
- Never book money as received without a recorded confirmation. No real payments.
- Pricing/commission policy is snapshotted on the order; new versions apply to new orders only.

## Tests
Use `test/recovery-fixture.mjs` patterns and a real `_test` database. Cover replay, concurrency (two confirmations at once), and the reversed-row case.
