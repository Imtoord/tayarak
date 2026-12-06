# Execution status

This is the one authoritative progress record. Newest first. Each entry names the branch, commit and the exact checks that ran.

The status words are the ones in FEATURE_MATRIX.md:
- "locally verified" is never "CI verified";
- nothing is production ready or deployed.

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
