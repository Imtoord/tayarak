# Execution status

This is the one authoritative progress record. Newest first. Each entry names the branch, commit and the exact checks that ran.

The status words are the ones in FEATURE_MATRIX.md:
- "locally verified" is never "CI verified";
- nothing is production ready or deployed.

## 2026-12-07 — Security recheck (V4 SEC-01), branch `claude/v4-security`

**Before this:** the owner approved merging #135 (maps) and #136 (tracking); `main` = 26737ec. This branch starts there.

**What changed:**
- **Fix:** substitution proposals are capped at 5 per line and 30 per shop order.
  - Before, a shop could re-propose on a line without end, because an expired proposal changes nothing and every proposal notifies the customer.
  - Also new: rate limits of 60 proposals a minute per shop user and 30 answers a minute per customer.
  - Documented in `SUBSTITUTIONS.md`.
- **New test:** `test/order-isolation.test.mjs`. It covers 23 order read paths against 4 kinds of outsider (an unrelated customer, a shop outside the order, an unassigned Rider, an admin of another region), plus their order lists.
- **Docs:** a "V4 SEC-01 check" section in `SECURITY_REVIEW.md` with each area, its result and evidence. Areas that held: isolation, after-commit referral settlement, account enumeration, repeated cancellations and returns, location disclosure, chat and support abuse.

**Checks that ran:**
- The new substitution test failed first (the 6th proposal got 201) and passed after the fix.
- Full local CI (`scripts/local-ci.sh --skip-install api portal flutter repo`, with the db-roles probe), every step PASS:
  - API 781/781 (777 before, plus 1 substitution test and 3 isolation tests), and 8/8 + 19/19 domain tests;
  - portal 140/140;
  - Flutter 189 (tayarak_api), 65 (customer), 20 (rider), with format and analyze;
  - build, lint, migrations and repo checks.

**Not done:** the other V4 phases. OSRM is still blocked (ENV-01). The substitution caps are engineering defaults the owner may change.

## 2026-12-07 — Customer follows the Rider (TRACK-01), branch `claude/v4-tracking` (stacked on PR #135)

**Before this:** the owner approved pushing `claude/v4-maps` and opening PR #135, and asked to keep going. This branch builds on it because the tracking map uses the same basemap.

**What changed:**
- API `apps/api/src/logistics/order-tracking.ts`: `GET /api/orders/:id/tracking`.
  - Only the order's own active customer can read it; others get 404, and staff, merchants and Riders get 403.
  - Rate limit: 30 requests a minute per customer.
  - States: `WAITING_FOR_RIDER`, `ON_THE_WAY`, `LOCATION_STALE`, `PAUSED`, `ENDED`.
  - The Rider's position is returned only while fresh and only during the carrying stages. It is rounded to about 11 m.
  - Only this order's own pickups and door are returned, plus a count of other stops before it. No route line, no Rider identity.
  - The planned arrival is labelled an estimate from the route plan.
- Apps: `packages/tayarak_api/lib/tracking_screen.dart`, opened from the order screen ("تابع المندوب") while the order is confirmed, picking up or out for delivery.
  - Polls every 15 s, and stops when the order ends, the session changes, the screen closes or the server refuses.
  - Map markers when the build has a basemap, and always a text timeline.
  - Arabic and English.
- Docs: new `docs/production/TRACKING.md`; new FEATURE_MATRIX row F4.5b.

**Checks that ran:**
- Full local CI (`scripts/local-ci.sh --skip-install api portal flutter repo`, with the db-roles probe).
  - API: 777/777 integration tests (772 before plus 5 new in `test/order-tracking.test.mjs`), plus 8/8 and 19/19 domain tests.
  - Portal: 140/140.
  - Flutter tayarak_api: 189 (181 plus 8 new in `test/tracking_test.dart`).
  - Flutter rider: 20.
  - Format and analyze, build, lint, migrations and repo checks.
- One failure in that run: the customer test `order detail must not revive private cached rows…` failed because the new tracking entry pushed the order total below its 600-pixel test screen.
  - Fix: the test now uses a taller screen.
  - After the fix, customer: 65/65 with format and analyze. The whole run was not repeated for this one test change.

**Not done:** no route line for the customer (needs OSRM, ENV-01); no live ETA recalculation (ETA-01); no phone or emulator check; all positions synthetic.

## 2026-12-07 — Protomaps basemap through the API (MAP-01), branch `claude/v4-maps`

**Before this:** the owner approved merging #134 (English in the apps) and #133 (this log's previous entry). Both were merged; `main` = 2806066. This branch starts there.

**What changed:**
- API `apps/api/src/maps/map-tiles.ts`: `/api/map/tiles`, `/api/map/glyphs`, `/api/map/sprites`. The Protomaps key (`PROTOMAPS_API_KEY`) stays on the server; zoom 0–15, Egypt only from zoom 6, per-address and daily limits, memory cache, shared in-flight requests, startup checks that never print the key.
- Portal: `basemap.mjs` builds the MapLibre style from `@protomaps/basemaps` 5.7.2 with Arabic labels when built with `NEXT_PUBLIC_MAP_PROVIDER=protomaps`; the raster server stays the fallback.
- Apps: the basemap moved to `packages/tayarak_api/lib/basemap.dart` (both apps re-export it). `--dart-define=MAP_PROVIDER=protomaps` draws vector tiles with `vector_map_tiles` 9.0.0-beta.13; labels follow the app language; latlong2 0.9.1 → 0.10.1 (required by vector_map_tiles).
- Docs: MAPS.md (how, limits, key exposure, terms, licences), `.env.example`, FEATURE_MATRIX, `docs/qa/ENVIRONMENT_REPORT.md`, and the V4 directive copied to `docs/CLAUDE_MASTER_PROMPT.md`.

**Checks that ran:**
- `test/map-tiles.test.mjs` 8/8 against a local stand-in for Protomaps (first run found simultaneous requests each going out; fixed).
- Portal `test/basemap.test.mjs` 5/5; Flutter `test/basemap_test.dart` 6/6 (the first run found two style expressions and a one-line attribution the Flutter renderer could not handle; fixed).
- Live, with the real key, synthetic points only: a real Cairo tile through the local API (second request from cache), and headless Edge screenshots of the portal style and of a Flutter web preview in Arabic and English (`.local/qa/maps/`, ignored).
- Full local CI (`scripts/local-ci.sh --skip-install api portal flutter repo`, with the db-roles probe), every step PASS: API 772/772 integration tests (764 before plus 8 new) and 8/8 + 19/19 domain tests; portal 140/140; Flutter 181 (tayarak_api), 65 (customer), 20 (rider) with format and analyze; build, lint, check-migrations, migrate, repo checks. The first full run had found a circular import (config.ts → map-tiles → identity → config) that broke loading in one test file; the settings checks moved to the Nest-free `map-config.ts`.

**Not done or blocked:** no phone or emulator check; OSRM graph build blocked (no Docker, ENV-01); commercial use of the hosted Protomaps API needs an owner decision; the rest of the V4 directive is not started.

## 2026-12-07 — PRs #122–#132 merged to `main` (1669bc2) with owner approval

**How it was merged:**
- First rehearsed locally: all eleven branches merged in order on one branch, then the full local CI run on that result.
- Each PR branch then got `main` merged in, with conflict resolutions taken from the tested rehearsal, and was merged with a merge commit.
- The tree of `main` at 1669bc2 is byte-identical to the tested rehearsal tree.

**Full local CI on that tree (`scripts/local-ci.sh --skip-install api portal flutter repo`), every step PASS:**
- API: 764/764 integration tests, plus 8/8 and 19/19 domain tests;
- portal: 135/135;
- Flutter: 157 (tayarak_api), 61 (customer), 16 (rider), with format and analyze;
- also passed: build, lint, `check-migrations`, migrate (dev and test), repo checks;
- `db-roles` ran for real, with a roles database.

**Defects the combined run found and fixed before merging:**
1. The scheduled-orders migration rewrote `protect_quoted_order()` from the pre-F10 version. That froze the goods total again, so every substitution answered 500. New forward migration `20261208005500_quoted_order_guard_merge` (in #131) keeps both rules. No applied migration was edited.
2. Favorites called `available()` without the branch hours it needs since F11, so the endpoint answered 500. Fixed in #125.
3. A portal label in #129 was saved in Windows-1256, and `next build` refused the file. It is now UTF-8.
4. A metrics test in #126 failed on Windows checkouts that use CRLF line endings.
5. A customer checkout test had to scroll to the consent box, because the coupon field and the missing-item choice together made the page longer.

**Still not done:**
- GitHub CI (billing);
- browser and device checks;
- English localization (F6.5);
- owner decisions D3 and D11–D15, which keep their features off.

## 2026-12-06 — Waves D1–D3 implemented as separate PRs (merged 2026-12-07, see above)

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
