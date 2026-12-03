# Current state

Updated 4 December 2026. This file replaces the older execution trackers. Update it when a milestone PR opens or merges.

## On `main`

PR #80 merged the whole earlier stack (#30–#79), and PRs #81–#89 merged the prelaunch milestones below, all with approval. `main` was at `ec03823` after #89. It contains the ordering, dispatch, custody, delivery, returns, dispute, finance and settlement simulations, the Arabic portal, and the customer and Rider apps. It runs offline with synthetic data through `corepack pnpm demo`. Nothing is deployed, and no real payment, message or location service is connected.

## Merged prelaunch milestones

| Milestone | PR | Contents |
|---|---|---|
| E0 | #81 | One set of instructions, audit of the merged code, migration checker, PR cleanup plan |
| E1 | #82, #83 | Fixes for the audit findings |
| E2 | #84 | Customer sign-up, simulated phone codes, password recovery, account administration, two-step sign-in |
| E3 | #85 | Product pictures |
| E4 | #86 | A complete order from the screens alone, and the missing screens of each role |
| E5 | #87 | Support desk for customers, Riders and shops |
| E6 | #88 | Saved addresses, and search for shops and products |
| E7 | #89 | Load, concurrency, accessibility and final acceptance run |

No milestone is in progress. What remains are the open owner decisions and the launch work listed in [PRELAUNCH_ACCEPTANCE.md](PRELAUNCH_ACCEPTANCE.md). The old pull requests #31–#79 are still open although their commits are in `main`.

When pull requests are stacked, merge them in order with a merge commit, after approval. Change the base of the next one to `main` with `gh pr edit <number> --base main` first; otherwise it only merges into the older branch. Wait for the checks on `main` between merges. Migrations only go forward.

## Where to look

| Need | Document |
|---|---|
| Feature status | [PRELAUNCH_ACCEPTANCE.md](PRELAUNCH_ACCEPTANCE.md) |
| Known defects | [AUDIT_2026-12.md](AUDIT_2026-12.md) |
| Run the demo | [RUNBOOK_AR.md](RUNBOOK_AR.md) |
| Databases and accounts | [DATABASE.md](DATABASE.md) |
| Open owner decisions | [PRELAUNCH_ACCEPTANCE.md](PRELAUNCH_ACCEPTANCE.md), last section |
| Old pull requests | [PR_CLEANUP_PLAN.md](PR_CLEANUP_PLAN.md) |

## History, not instructions

These stay as evidence. Their branch names, "current work" sections and merge orders no longer apply: everything in `docs/archive/`, `PLANS.md`, `PROMPTS.md`, `MASTER_EXECUTION_PLAN.md`, `DELIVERY_LIFECYCLE_MILESTONE.md`, `DELIVERY_STACK_REVIEW.md` and the `PHASE*_RESULTS.md` files.
