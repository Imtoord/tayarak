# Current state (resume checkpoint)

Updated 7 December 2026, at `main` 65074ad plus the branch that adds this file. This is the checkpoint section 7 of the V4 directive (`docs/CLAUDE_MASTER_PROMPT.md`) asks for. The authoritative running log, with each slice's exact checks, is [production/EXECUTION_STATUS.md](production/EXECUTION_STATUS.md). Feature status words are in [production/FEATURE_MATRIX.md](production/FEATURE_MATRIX.md).

Nothing is deployed. No real payment, SMS, push, GPS collection or real order has happened. Every check below used synthetic data on the development PC.

## Where things stand

- **Branch:** `main`. No uncommitted work in the worktree `D:/Apps/tayarak-maps`.
- **Owner's own checkout:** `D:/Apps/tayarak` is untouched, apart from its ignored `.env`, which holds the Protomaps key.
- **Merged in this period (7 December 2026):** all of these were merged with the owner's approval. From #141 on, the owner's standing instruction was to merge each slice after its full local CI passed.

| PR | What |
|---|---|
| #133, #134 | Execution record after F10; English in both apps |
| #135 | Protomaps basemap through the API (MAP-01); the key stays on the server |
| #136 | The customer follows the Rider carrying their order (TRACK-01) |
| #137 | Security recheck (SEC-01): substitution request caps and an order-isolation test |
| #138 | Cancellation after pickup goes to support (FIN-01); monthly Rider statement (FIN-02) |
| #139 | Opening a favorite goes to its shop |
| #140 | No silent car graph for motorcycles and tuk-tuks (LOG-01) |
| #141 | Rider app: GPS loss and stale position are shown |
| #142 | Merchant sales report with a CSV that cannot run formulas |
| #143 | Settings registry (`docs/SERVICES_AND_ENV.md`), kept complete by the repo check |
| #144 | Live arrival time from the Rider's position (ETA-01) |

- **Last passing checks (on #144):**
  - command: `bash scripts/local-ci.sh --skip-install api portal flutter repo`, with `ROLES_ADMIN_DATABASE_URL` set so the database-roles probe runs;
  - every step PASS;
  - API 789/789 integration tests, plus 8/8 and 19/19 domain tests;
  - portal 144/144;
  - Flutter 192 (shared package), 66 (customer), 26 (Rider), with format and analyze;
  - build, lint, migration checks and repo checks.
- **Current failure:** none known. One flaky test was found and fixed in #138 (`scheduled-orders.test.mjs`).
- **GitHub CI:** has not run on this repository (billing). "Locally verified" is never "CI verified".

## Verified, reported, inferred, unavailable

| Area | Status | Evidence |
|---|---|---|
| Protomaps basemap | **Verified locally**, with the real key: a real Cairo tile through the local API; portal and Flutter web screenshots in Arabic and English | production/MAPS.md; `.local/qa/maps/` (ignored) |
| Customer tracking, live ETA | **Verified locally** with synthetic positions and a stand-in road provider | production/TRACKING.md, `test/order-tracking.test.mjs` |
| Security items named by V4 | **Verified locally**: order isolation, substitution caps, referral settlement after commit, account enumeration | production/SECURITY_REVIEW.md, "V4 SEC-01 check" |
| Money: stage-by-stage cancellation, weekly and monthly | **Verified locally** | production/LIVE_COD.md, `test/live-cod.test.mjs` |
| Real OSRM engine (LOG-01) | **Unavailable.** No Docker (ENV-01). Only protocol stand-ins were tested | qa/ENVIRONMENT_REPORT.md |
| Android build | **Verified locally** after a fix (#147): debug APKs and unsigned release bundles of both apps | production/ANDROID_RELEASE.md |
| Phone or emulator run | **The emulator works.** Checked on 2026-12-08: `emulator -accel-check` reports WHPX installed and usable, and AVD `Medium_Phone` exists. The demo videos of 2026-12-07 were recorded on it. The earlier note "virtualisation is off" was wrong. No phase 8 check has run on it yet. No phone | qa/ENVIRONMENT_REPORT.md |
| Real GPS on a device | **Unavailable**, and not allowed in development | — |
| Hosted Protomaps for commercial use | **Owner decision.** The free tier is non-commercial | production/MAPS.md |
| Motorcycle and tuk-tuk routing | **Owner decision D2.** Refused until `OSRM_SHARED_GRAPH_APPROVED` lists them | production/ROUTING.md |
| Overdue commission | **Owner decision D4.** Not built | production/LIVE_COD.md |
| UI/brand review (phase 8) | **Five slices done:**
- **Apps:** 26 screens in Arabic and English, with pictures and automated checks.
- **Portal:** 26 pages plus sign-in, with pictures and page checks.
- **Fixes:** 9 problems fixed, including UI-07: times sent by the server are now written in the app's language. The launcher icon is still Flutter's default: the owner must supply the logo | UI_SCREEN_INVENTORY.md |

## Pending owner decisions

[production/OWNER_DECISIONS.md](production/OWNER_DECISIONS.md), D1–D16. The ones this period touched:
- **D2:** routing. Approve OSRM, and decide whether motorcycles and tuk-tuks may use the car graph.
- **D4:** money rules, including when commission falls due.
- **D9:** push notifications.
- **D16:** tax invoices.

Also:
- **Protomaps commercial terms:** sponsor Protomaps or self-host the tiles.
- **Rotate the Protomaps key.** It was shared in chat.
- **Docker Desktop:** whether it may be installed (licence) on this PC, or another Linux machine used, for the real OSRM build.

## Next three tasks

1. **LOG-01:** build and run the real OSRM graph (Egypt extract) once Docker or a Linux machine is approved. Then run `apps/api/scripts/verify-routes.mjs` against real trips (production/ROUTING.md).
2. **Phase 8, remaining:**
   - put the shared-package screens in the tour;
   - portal screenshots;
   - TalkBack on a phone, once one is available.

   See UI_SCREEN_INVENTORY.md, "Not covered yet".
3. A phone or emulator run of both apps. The phase 2 cross-feature test (scheduled order, then substitution, then cancellation) was added after this checkpoint: `test/cross-feature.test.mjs`.

## Exact commands to resume

```bash
# Database (stopped after a reboot)
D:/tayarak-toolchain/pgsql/bin/pg_ctl.exe start -D D:/tayarak-toolchain/pgdata -l D:/tayarak-toolchain/pg.log -w -o "-p 55432"

# A new slice
cd D:/Apps/tayarak-maps && git fetch origin && git switch -c claude/<slice> origin/main

# Pinned Flutter for every Flutter command
export PATH=/d/tayarak-toolchain/flutter/bin:$PATH FLUTTER_ROOT='D:\tayarak-toolchain\flutter' PUB_CACHE='D:\tayarak-toolchain\pub-cache' CI=true

# Full local CI (ROLES_ADMIN_DATABASE_URL from D:/tayarak-toolchain/secrets/pg_admin, URL-encoded; never printed)
PATH=/d/tayarak-toolchain/pgsql/bin:$PATH bash scripts/local-ci.sh --skip-install api portal flutter repo
```

## Where to look

| Need | Document |
|---|---|
| Feature status | [production/FEATURE_MATRIX.md](production/FEATURE_MATRIX.md) (older: [PRELAUNCH_ACCEPTANCE.md](PRELAUNCH_ACCEPTANCE.md)) |
| Known defects | [AUDIT_2026-12.md](AUDIT_2026-12.md) |
| Run the demo | [RUNBOOK_AR.md](RUNBOOK_AR.md) |
| Databases and accounts | [DATABASE.md](DATABASE.md) |
| Open owner decisions | [production/OWNER_DECISIONS.md](production/OWNER_DECISIONS.md) |
| Every setting | [SERVICES_AND_ENV.md](SERVICES_AND_ENV.md) |
| Running log with exact checks | [production/EXECUTION_STATUS.md](production/EXECUTION_STATUS.md) |
| Old pull requests | [PR_CLEANUP_PLAN.md](PR_CLEANUP_PLAN.md) |
| Production readiness: audit, roadmap, security, deployment, services, matrix | [production/PRODUCTION_AUDIT.md](production/PRODUCTION_AUDIT.md) |

## History, not instructions

These stay as evidence. Their branch names, "current work" sections and merge orders no longer apply: everything in `docs/archive/`, `PLANS.md`, `PROMPTS.md`, `MASTER_EXECUTION_PLAN.md`, `DELIVERY_LIFECYCLE_MILESTONE.md`, `DELIVERY_STACK_REVIEW.md` and the `PHASE*_RESULTS.md` files.
