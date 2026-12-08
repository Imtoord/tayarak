---
name: tayarak-documentation
description: Use when updating Tayarak status records, feature matrix, owner decisions, release gates or handoff notes after a change.
---

# Tayarak documentation

Canonical records (do not create competing copies):
- `docs/CURRENT_STATE.md` — resume checkpoint.
- `docs/production/EXECUTION_STATUS.md` — running log, newest first: branch, commit, what changed, exact checks and counts, what was not done.
- `docs/production/FEATURE_MATRIX.md` — status words Missing / Partial / Branch / Merged-L / Gated. Never raise a status without its evidence.
- `docs/production/OWNER_DECISIONS.md` (D1–D16) and `GO_NO_GO.md`. Engineers never fill in an owner decision.
- `docs/SERVICES_AND_ENV.md` — every setting (checked by `scripts/check_repo.py`).
- `docs/qa/PROGRESS.json` — machine-readable task state.

Style: plain English, short sentences, exact file paths and commands, dates as YYYY-MM-DD. Separate verified, reported, inferred and unavailable. Reports to the owner are in Egyptian Arabic.
