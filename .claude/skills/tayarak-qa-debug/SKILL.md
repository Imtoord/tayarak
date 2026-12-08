---
name: tayarak-qa-debug
description: Use when reproducing a Tayarak bug, writing regression tests, running the local test suites, or measuring performance.
---

# Tayarak QA and debugging

1. Reproduce on the local synthetic databases of your worktree (`DATABASE_URL`/`TEST_DATABASE_URL` in its `.env`; the test DB name ends in `_test`).
2. Write the failing test first: API `apps/api/test/*.test.mjs` (real PostgreSQL), portal `apps/admin/test/*.test.mjs`, Flutter `test/*_test.dart`.
3. Fix the cause; never delete or loosen an assertion.
4. Run the file, then `bash scripts/local-ci.sh --skip-install --strict` before merging.

Notes:
- `quality.test.mjs` and `scheduled-orders.test.mjs` had races before; make tests deterministic instead of retrying.
- Logs of each CI step: `.local/ci-logs/<step>.log`.
- Load: `corepack pnpm --filter @tayarak/api load` (bounded, synthetic); report hardware and p50/p95/p99, never a user count you did not measure.
- Screen tour pictures: `flutter test test/tour_test.dart --dart-define=CAPTURE_DIR=<dir>`.
- Record exact commands and counts in `docs/production/EXECUTION_STATUS.md`. Locally verified is never "CI verified".
