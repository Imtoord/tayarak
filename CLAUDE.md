# CLAUDE.md — Tayarak | طيارك

Egyptian Arabic-first, multi-vendor delivery: one customer order from any number of shops, carried by independent riders. Stack: NestJS + Prisma + PostgreSQL (`apps/api`), Next.js portal (`apps/admin`), Flutter customer and rider apps (`apps/customer`, `apps/rider`), shared Dart SDK (`packages/tayarak_api`).

## Read first

1. [docs/CURRENT_STATE.md](docs/CURRENT_STATE.md): what is on `main`, what is being built, and which older documents are history.
2. [AGENTS.md](AGENTS.md): domain rules that never change without the owner.
3. [docs/PRELAUNCH_ACCEPTANCE.md](docs/PRELAUNCH_ACCEPTANCE.md): the status of every feature. Update it in the same PR that changes a feature.
4. The document of the area you are changing. `docs/` has one per feature.

If documents disagree, the order is: the code and its tests, this file and `AGENTS.md`, `docs/CURRENT_STATE.md`, then anything else. Fix the wrong document in the same PR.

## How to work

- Start from the latest `origin/main` in your own branch and worktree (`claude/<scope>`, `codex/<scope>`). Open one small PR per milestone, targeting `main`, or the previous PR's branch when it depends on it.
- **Never merge, auto-merge or deploy.** Each merge needs the owner's approval for that PR. An earlier approval does not carry over.
- Never force-push, and never rewrite or push to another engineer's branch. The old stacked PRs are already in `main`: see [docs/PR_CLEANUP_PLAN.md](docs/PR_CLEANUP_PLAN.md).
- Run the real commands before saying something works: `corepack pnpm build`, `lint` (after `build`), `test`, `python scripts/check_repo.py`, and in each Flutter package `dart format --output=none --set-exit-if-changed lib test`, `flutter analyze`, `flutter test`. Say what you did not run.
- See the product with `corepack pnpm demo` ([docs/RUNBOOK_AR.md](docs/RUNBOOK_AR.md)). Do not run it together with the test suite.
- Report to the owner in Egyptian Arabic: what works now, branch and commit, commands and results, what is only simulated, and what blocks you.

## Database

- Migrations only go forward. Never edit an applied `migration.sql` (including its line endings; `.gitattributes` pins them), never run `prisma migrate resolve` to hide a difference, and never reset a database you did not create.
- Before migrating any existing database, run `node apps/api/scripts/check-migrations.mjs` (add `--test` for the test database). If it says STOP, stop.
- Synthetic write scenarios run only in the temporary schema that the lab creates and owns. Never adopt or drop a schema of unknown origin.

## Hard limits until the owner approves a launch

- No production deployment, hosting or domain purchase, paid API, store publication, advertising or billing change.
- No real payment, transfer, refund, SMS, push message or GPS collection. Sandbox flags stay off by default and fail closed.
- Pharmacy and prescription orders stay blocked.
- Goods money, delivery fee, platform commission, cash on delivery, returns and refunds stay separate records. Nothing may invent a payment or a refund.
- Synthetic data only. No secrets, `.env`, `.local/` or customer data in Git, logs, PRs or chat.
- Do not copy third-party code or assets without checking and recording the licence. Reference repositories stay in the ignored `.local/` folder and are only read.
