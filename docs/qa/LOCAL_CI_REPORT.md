# Local CI report

GitHub Actions does not run on this repository (billing), so every merge is checked with the local runner on the exact commit that is merged. A local pass is evidence, not GitHub CI.

Command: `bash scripts/local-ci.sh --skip-install --strict api portal flutter repo`, with `ROLES_ADMIN_DATABASE_URL` set so `test/db-roles.test.mjs` really probes every grant. `--strict` fails on any mandatory step that could not run (exit 3) and lists the release gates it never runs.

| Date | Commit | PR | API (portal included) | Flutter shared / customer / Rider | Other steps | BLOCKED |
|---|---|---|---|---|---|---|
| 2026-12-08 | 9d4d9ae | #153 | 791/791 | 217 / 91 / 32 | build, lint, migrations, repo: PASS | Android bundle, images, gitleaks/OSV/Trivy |
| 2026-12-08 | 3782e15 | #154 | 802/802 | 221 / 91 / 32 | PASS | same |
| 2026-12-09 | e2af596 | #155 | 813/813 | 223 / 92 / 32 | PASS | same |
| 2026-12-09 | 5945392 | #156 | 818/818 | 227 / 92 / 32 | PASS | same |

Runs that failed and why (each fixed before merging):
- #152 first run: one test failed with "too many database connections", caused by another test run on the same local PostgreSQL at the same time. Rerun alone: PASS.
- #154 first run: 5 failures. Search answered 500 because a generated migration dropped `Product.searchName`; a chat expectation had to follow the new real-order rule. Fixed, rerun: PASS.

- #156: a run was stopped part-way to add more commits; it left a lab marker and schema behind, so the next run failed the owned delivery scenario at once. Both removed (they belonged to the stopped run); rerun: PASS.

Raw logs are in each worktree's ignored `.local/ci-logs/`.
