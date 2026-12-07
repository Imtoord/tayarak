# Execution status

This is the one authoritative progress record. Newest first. Each entry names the branch, commit and the exact checks that ran.

The status words are the ones in FEATURE_MATRIX.md:
- "locally verified" is never "CI verified";
- nothing is production ready or deployed.

## 2026-12-06 — Waves D1–D3 implemented as separate PRs (none merged)

Every PR was pushed only after the orchestrator reviewed it and ran `db-roles` itself with a real roles database (`ROLES_ADMIN_DATABASE_URL`). Before this, that test had been skipping itself silently on local runs. The orchestrator also ran each PR's own tests and the Flutter suites it touched.

| PR | Branch (base) | Feature | Orchestrator's own run |
|---|---|---|---|
| #123 | f10-favorites-reorder (main) | Favorites and reorder | db-roles + favorites-reorder 10/10 |
| #124 | f10-reviews (main) | Reviews, reports, moderation, appeals (D11) | db-roles 2/2 |
| #125 | f11-branch-hours (main) | Weekly hours, closures | db-roles 2/2; customer 56/56, rider 16/16 |
| #126 | f13-admin-insights (main) | Period metrics, charts, audit explorer | db-roles + metrics + overview 14/14 |
| #127 | f10-promotions (main) | Coupons engine (D12 gate) | db-roles + promotions 15/15; rider 16/16 |
| #128 | f10-substitutions (main) | Missing items and substitutions | db-roles + substitutions 20/20 |
| #129 | f4-region-polygons (main) | Region boundaries (D3) | db-roles + region-boundary + live-cod 15/15; rider 16/16 |
| #130 | f12-rider-performance (#124) | Rider performance, informational | db-roles + rider-performance 9/9 |
| #131 | f10-scheduled-orders (#125) | Scheduled orders (D15) | db-roles + scheduled-orders 12/12; rider 16/16 |
| #132 | f10-referrals (#127) | Referrals and credits (D13) | 9 files, 83/83 |

**Review fix made before pushing #132:** referral settlement had run inside the delivery transaction, so a referral error would have rolled back a real delivery. It now runs after commit, with a leader-locked sweep, and a forced-failure test covers it.

**Not yet done:**
- the whole API suite on a branch that combines all of these;
- English localization (deferred until merges, because it touches every screen);
- browser and device checks;
- GitHub CI.

**Next:**
1. Merge in dependency order after owner approval: #122, #123, #124, #125, #126, #127, #128, #129, then #130, #131, #132.
2. Run the full local CI after each merge.

## 2026-12-06 — Master directive, stage A and wave D1 started

**State of `main` (3b78306):**
- Merged: F0–F9 (#91–#121).
- Last full local run on `main`: API 659/659 plus 8/8 domain tests, portal 90/90, Flutter 123 (tayarak_api) / 54 (customer) / 16 (rider), `check-migrations` OK, lint and `check_repo` OK.
- GitHub Actions has never run on these commits, because billing refuses jobs. Workflows are unchanged.
- Open PRs: Dependabot #106–#111 only.

**Stage A (`claude/stage-a-local-ci`):**
- `scripts/local-ci.sh` and `scripts/local-ci.ps1`. Both were run:
  - `.sh`: `repo` PASS, and `flutter` 12/12 steps PASS (format, analyze and test for the three Dart packages);
  - `.ps1`: `-Groups repo,api` in a worktree without `node_modules` reported FAIL for validate, build and lint, and SKIP for the database. That is correct: no dependencies were installed there.
- `.claude/agents/*.md`: seven role definitions with model and effort, as the directive asks.
- New docs: LOCAL_CI_GUIDE.md, FEATURE_MATRIX.md, MASTER_EXECUTION_PLAN.md, OWNER_DECISIONS.md (D11–D16 added), and this file.

**Wave D1, in progress on separate branches and worktrees:**
- favorites and reorder;
- weekly hours and closures;
- reviews and moderation.

**Not yet written:** the remaining directive documents (API_CONTRACTS, DATABASE_DESIGN, DESIGN_SYSTEM, the per-app specs, PERFORMANCE_REPORT, TESTING_MATRIX, BACKUP_RESTORE_RUNBOOK). Their nearest existing equivalents:
- `docs/ARCHITECTURE.md`, `docs/DOMAIN_MODEL.md`, `docs/WORKFLOWS.md`;
- runbooks under `docs/production/runbooks`;
- DEPLOYMENT_PLAN.md and SECURITY_REVIEW.md.

**Next:** review and test each D1 branch, push, and open its PR. Then wave D2.
