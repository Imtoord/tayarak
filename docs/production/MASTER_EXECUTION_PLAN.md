# Master execution plan

This plan covers the work the master engineering directive asks for that is **not on `main` yet**. FEATURE_MATRIX.md has the status of each feature. EXECUTION_STATUS.md is the one record of what happened.

## Rules for every slice

1. One focused branch from `main` per slice, with its own forward-only migration. The timestamps are reserved below so that migration order never conflicts.
2. Do the steps in order:
   - inspect;
   - implement (API, DB, apps, portal);
   - test locally;
   - review security and money;
   - fix;
   - commit;
   - update FEATURE_MATRIX.md and EXECUTION_STATUS.md.
3. Push the branch and open a PR. **Merging needs the owner's explicit approval**, and production approval needs a GitHub CI run.
4. A value that needs a business decision is read from a setting with no default. The feature stays off until the owner sets it (OWNER_DECISIONS.md).

## Waves and dependencies

| Wave | Slice | Branch | Migration | Depends on | Decision |
|---|---|---|---|---|---|
| A | Local CI scripts, agent definitions, this plan, the matrix, owner decisions | `claude/stage-a-local-ci` | — | — | — |
| D1 | Favorites and reorder | `claude/f10-favorites-reorder` | `20261208000000_favorites` | cart, catalog | — |
| D1 | Weekly hours, holidays, temporary closures | `claude/f11-branch-hours` | `20261208001000_branch_hours` | branches, cart, live COD | — |
| D1 | Ratings, reviews, reports, moderation, appeals | `claude/f10-reviews` | `20261208002000_reviews` | delivered orders, dispatch | D11 |
| D2 | Product substitutions: customer preference, shop proposal, customer approval, totals | `claude/f10-substitutions` | `20261208003000_substitutions` | live COD vendor orders | D14 |
| D2 | Coupons and promotions: definitions, eligibility, atomic redemption, funding source | `claude/f10-promotions` | `20261208004000_promotions` | checkout snapshot, ledger | D12 |
| D2 | Scheduled orders: slots, capacity, scheduled dispatch | `claude/f10-scheduled-orders` | `20261208005000_scheduled_orders` | branch hours | D15 |
| D3 | Referrals and loyalty credits | `claude/f10-referrals` | `20261208006000_referrals` | promotions | D13 |
| D3 | Region polygons and point-in-region serviceability | `claude/f4-region-polygons` | `20261208007000_region_polygons` | regions | D3 |
| D3 | Admin: metric catalogue, charts, period comparison, audit-log explorer | `claude/f13-admin-insights` | — or read indexes | overview | — |
| D3 | Rider performance indicators | `claude/f12-rider-performance` | — | reviews | — |
| D4 | English LTR localization in both apps | `claude/f6-localization` | — | — | — |
| E | Full local regression on an integration branch; then CI on `main` once billing works | `claude/integration-check` | — | all | billing |

Waves run in order. Slices inside a wave run in parallel (at most three at once). Each slice has its own worktree and local databases (`tayarak_<short>_dev/_test`).

## Out of scope until the owner acts

- **Purchases, servers, deployment, store publishing, real SMS, FCM, real orders:** owner decisions D1–D9.
- **Android bundle build and Docker image builds:** need license acceptance by the owner (LOCAL_CI_GUIDE.md).
- **Brand icons and splash artwork:** BRAND.md forbids inventing a logo.
- **Electronic tax invoices:** D16.
