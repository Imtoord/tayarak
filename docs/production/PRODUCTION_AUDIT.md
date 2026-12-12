# Production readiness audit (Phase F0)

**Date:** 5 December 2026.

**Code audited:** `main` at `1f5e1be` (after PR #90), in an isolated worktree on branch `claude/f0-production-audit`.

**Scope:** NestJS API, PostgreSQL and the 49 Prisma migrations, Next.js portal, Flutter customer and Rider apps, the shared Dart SDK, CI, scripts and documentation.

**Launch target:** Android, cash on delivery, one Egyptian region, minimal cost.

**Verdict: Tayarak is not ready for production, and nothing in this audit should be read as a readiness claim.** The prelaunch work is broad and well tested. It covers ordering, dispatch, custody, delivery, returns, settlements, accounts, support and accessibility. But every money-bearing step of an order runs only in the **sandbox**, which requires `NODE_ENV=test` and a `_test` database. **No real cash-on-delivery order can be placed, prepared, picked up, delivered or settled by the current code.** That is not a flag to flip. It is the main body of remaining work (roadmap phase F3).

Companion documents:
- [SECURITY_REVIEW.md](SECURITY_REVIEW.md): security and money-integrity findings in detail (SEC-xx).
- [EXTERNAL_SERVICES.md](EXTERNAL_SERVICES.md): free and open-source options and their commercial-use limits.
- [DEPLOYMENT_PLAN.md](DEPLOYMENT_PLAN.md): low-cost topology, release, backup and monitoring.
- [PRODUCTION_READINESS_MATRIX.md](PRODUCTION_READINESS_MATRIX.md): status of every area.
- [PRODUCTION_ROADMAP.md](PRODUCTION_ROADMAP.md): the phased plan, acceptance criteria and owner decisions.

## How this audit was done

1. **Branch check.** Fetched `origin`. Local `main` was stale at `16d3cd7`, while `origin/main` is at `1f5e1be`. Created a separate worktree `D:\Apps\tayarak-f0` from `origin/main`. The two existing worktrees and their branches were not touched.
2. **Documents read:** `CLAUDE.md`, `AGENTS.md`, `docs/CURRENT_STATE.md`, `docs/PRELAUNCH_ACCEPTANCE.md`, `docs/AUDIT_2026-12.md`, `docs/SECURITY.md`, `docs/EXTERNAL_SERVICES_SETUP.md`, `docs/DATABASE.md`, `docs/ARCHITECTURE.md`, `docs/COMPLETE_JOURNEY.md`, `docs/LOAD_AND_ACCESSIBILITY.md`, `docs/RUNBOOK_AR.md`, `docs/BUILD_TOOL_SECURITY.md`.
3. **Code review.** Five read-only reviews ran in parallel:
   - API authentication and authorization
   - money, database and concurrency
   - sandbox and mock inventory
   - mobile and portal clients
   - infrastructure, CI and operations

   The main claims were then re-checked by hand with `grep` and by reading the cited lines. Each finding is labelled **CONFIRMED** (seen at a cited place) or **ASSUMPTION** (likely, not proven).
4. **Tests.** Ran the existing checks with the pinned toolchain (Node 24.16.0, pnpm 10.16.1, Flutter 3.50.0 / Dart 3.14.0, the project's local PostgreSQL on port 55432). The results are below.
5. **External services.** A few licence and commercial-use facts were checked on the web on 5 December 2026. Sources are listed in EXTERNAL_SERVICES.md.

Nothing was deployed, merged, purchased or sent to an external service except public web searches. No database was reset. No migration was changed. No sandbox flag was turned on outside the test suite's own isolated setup.

## Test results (actually run, 5 December 2026)

Database check: before any migration, `node apps/api/scripts/check-migrations.mjs` and its `--test` variant both reported `matched: 49, pending: 0, lineEndings: 0, changed: 0, missingFile: 0, unfinished: 0`, which is **OK**.

| Command | Result |
|---|---|
| `corepack pnpm install --frozen-lockfile` | OK |
| `corepack pnpm build` (API + portal) | **Pass**. Portal: 25 static pages |
| `corepack pnpm lint` (`tsc --noEmit` ×2, `next typegen`) | **Pass** |
| `corepack pnpm test` (root tool tests, domain tests, API integration on PostgreSQL, portal tests) | **Fail (exit 1)**: 695 of 697 passed. 2 failures in one test file, caused by a race in the test itself (P2-12). See [API test result](#api-test-result) |
| `python scripts/check_repo.py` | **Pass** |
| `packages/tayarak_api`: `pub get --enforce-lockfile`, `dart format --set-exit-if-changed`, `flutter analyze`, `flutter test` | **Pass**: format clean, *No issues found*, **116 tests passed** |
| `apps/customer`: same four | **Pass**: **54 tests passed** |
| `apps/rider`: same four | **Pass**: **16 tests passed** |
| GitHub Actions on `main` (PR #90 merge) | **Pass** on 3 December 2026 (`CI` 9m49s, `Flutter demo checks` 2m44s), read with `gh run list` |

Not run:
- the Android build (no Android SDK on this machine)
- any device test
- the load test (`pnpm --filter @tayarak/api load`)
- `pnpm demo`
- anything against a real provider

### API test result

`corepack pnpm test` ran sequentially after build and lint. **Exit code 1: two tests failed.**

| Part | Tests | Pass | Fail |
|---|---|---|---|
| Root tool tests (`scripts/*.test.mjs`) | 8 | 8 | 0 |
| API domain (`pricing`, `settlement`) | 8 | 8 | 0 |
| API integration on PostgreSQL (`test:integration`, 30 files, 11 suites) | 596 | **594** | **2** |
| Portal (`apps/admin`) | 85 | 85 | 0 |
| `python scripts/check_repo.py` | — | PASS | — |

The two failures, both in `apps/api/test/quality.test.mjs`:

1. **"sells every last piece exactly once when many people buy together"**
   - `PUT /cart/items/:id → 409 "insufficient stock"`.
   - The test starts 20 buyers in parallel. Each adds 1 of 8 pieces to a cart, gets a quote and orders. Under some timings, early buyers finish their orders before later buyers reach the cart step, so the later buyers are correctly refused at the *cart*. The test expected every refusal to happen at the *order*.
   - Stock never went negative and no order was over-sold. **This is a race in the test, not a product defect** (CONFIRMED by reading the test and the error).
2. **"lets a shop open and close its own branch…"**
   - A follow-on failure. Test 1 sets the product's stock to 8 and restores it to 100 only on success, so after a failure the branch has nothing in stock and is not listed.

Reproduction: the file was then run alone 9 times with nothing else running, and it **failed 4 times**, always with the same cart 409. During the full run, the Flutter tests were running in parallel on the same machine. GitHub Actions passed on `main` on 3 December 2026, so CI is probably also intermittent rather than always red (ASSUMPTION). This is recorded as **P2-12**. The fix is test-only:
- fill every cart before any buyer orders, or accept a stock refusal at either step;
- restore stock in a `finally`.

## Summary of findings

There are 51 findings: 13 P0, 21 P1, 12 P2 and 5 P3. The details are in the tables below and in SECURITY_REVIEW.md.

### P0: blocks a real launch

| ID | Finding | Evidence | Label |
|---|---|---|---|
| P0-01 | **No production order creation.** `OrdersService.create` refuses unless `NODE_ENV=test`, `PHASE2_TEST_CHECKOUT=true` and a `_test` database. It always writes `isSandbox: true` | `apps/api/src/commerce/orders.ts:51-52,88` | CONFIRMED |
| P0-02 | **Shops cannot prepare a real order.** Accept, prepare and ready throw for `!isSandbox` | `orders.ts:182` | CONFIRMED |
| P0-03 | **Pickup, delivery completion, COD cash records, cancellation restock, returns and Rider commission settlement exist only as `sandbox_*` services, tables and SQL functions.** The production tables (`MerchantPayment`, `ReturnCase`, `RefundRecord`, `RiderSettlement`, `RiderLedgerEntry`, `DeliveryTrip`, `DeliveryStop`) have **0 writers** | `schema.prisma:503-627`; grep of `src` and `scripts`; `finance/gate.ts`, `settlements.ts:42-50`, `recovery.ts:54-55` | CONFIRMED |
| P0-04 | **Production money tables have no integrity protection**: no CHECK constraints, no append-only triggers, no order-total consistency | migrations grep; SEC-02 | CONFIRMED |
| P0-05 | **The application connects as the table owner.** No GRANT or REVOKE anywhere, so every append-only trigger can be disabled by the application login. The A12 DELETE gap is still open | SEC-01; `migrations/20261203001000_audit_repairs/migration.sql:312-322` | CONFIRMED |
| P0-06 | **No phone verification outside test.** Customer sign-up, recovery and phone change return 503 | `identity/accounts.ts:19-21,40` | CONFIRMED |
| P0-07 | **No real road routing configured or verified.** Mock roads are refused outside test. The GraphHopper adapter exists, but no provider is chosen and Egypt and vehicle profiles are unverified | `logistics/routing.ts:10-48`; `docs/EXTERNAL_SERVICES_SETUP.md` | CONFIRMED (code) / owner decision |
| P0-08 | **The Rider app has no device GPS**, and dispatch requires a recent position. Only a demo build sends a fixed point `(27, 31)` | `apps/rider/lib/connected_rider.dart:26,515-534`; `dispatch.ts:53,137` | CONFIRMED |
| P0-09 | **Customers cannot set a real delivery location.** Addresses use fixed synthetic coordinates, with no pin picker and no basemap | `packages/tayarak_api/lib/customer_quote.dart:66-69`; `customer_addresses.dart:213` | CONFIRMED |
| P0-10 | **Android release builds are not publishable.** They use `com.example.*` application IDs, release builds signed with the debug key, "معاينة"/"التجريبي" labels and the default Flutter icon. `API_BASE_URL` defaults to `http://127.0.0.1:3001/api/` | `apps/*/android/app/build.gradle.kts:8,19,32-37`; `AndroidManifest.xml:4`; `tayarak_api.dart:467-470` | CONFIRMED |
| P0-11 | **No deployment artifacts, backups or restore procedure**: no Dockerfile, proxy, TLS configuration or backup tooling | repository glob; `docs/DATABASE.md:45,51` | CONFIRMED |
| P0-12 | **No account deletion flow.** Google Play requires one for apps with sign-up. There is also no anonymisation that preserves financial records | grep of API and SDK | CONFIRMED (code) / ASSUMPTION (current Play wording) |
| P0-13 | **Legal prerequisites are open.** Egypt's data-protection executive regulations (November 2025) require controller licensing and a permit for transfers abroad. Pharmacy stays blocked. Terms, privacy notice, rider contractor terms, and cash-loss and return policies are not written | EXTERNAL_SERVICES.md §9; `PRELAUNCH_ACCEPTANCE.md` owner decisions | Web-verified summary / owner and counsel |

### P1: before real users

| ID | Finding | Evidence |
|---|---|---|
| P1-01 | Staff two-step sign-in is enforced only when `NODE_ENV` is exactly `production`. There is no startup validation of configuration, and the MFA key is checked lazily | SEC-04; `identity.ts:25`; `secrets.ts:33-36` |
| P1-02 | `trust proxy` is fixed to loopback, so behind Docker or a load balancer the per-IP limits become one global lockout | SEC-05; `main.ts:11` |
| P1-03 | All rate limits are held in process memory | SEC-06 |
| P1-04 | No security headers on the API or the portal; `X-Powered-By` is exposed | SEC-07 |
| P1-05 | No structured logs, request IDs or error tracking (API or mobile). The dispatch worker swallows its errors | SEC-08; `dispatch.ts:43,291` |
| P1-06 | Retention depends on the optional dispatch worker. Chat, idempotency receipts and sessions have no production purge | SEC-09 |
| P1-07 | Sandbox triggers are attached to production tables (`Order`, `Rider`, `VendorOrder`, `OrderItem`, `DispatchAssignment`, `DispatchRoute`) and about 30 sandbox tables ship to production | SEC-10 |
| P1-08 | No separate migration and runtime database credentials, and no deploy runbook that orders backup → check → migrate → smoke | DEPLOYMENT_PLAN.md |
| P1-09 | No push notifications. Riders need the app in the foreground to see offers | client review |
| P1-10 | Sessions are memory-only in the apps with a fixed 8-hour life, so a Rider is logged out when Android kills the app | SEC-14; `tayarak_api.dart:475-476` |
| P1-11 | No basemap for Riders or customers | `connected_rider.dart:861-900` |
| P1-12 | Order and dispatch notices and chat work only in the sandbox, so a real customer gets no status messages except by opening the order | `order-notices.ts:17`, `dispatch-notices.ts:17-19`, `chat.ts:20` |
| P1-13 | The support desk stays off until the owner decides retention | `support.ts:19-20` |
| P1-14 | No Android build in CI; no dependency, secret or static-analysis scanning; Actions pinned by tag | SEC-13; `mobile.yml:27-28` |
| P1-15 | No database pool or statement-timeout settings; serializable retries have no backoff | SEC-17 (raised to P1 for production) |
| P1-16 | Android SDK versions are not pinned (Flutter defaults) | `build.gradle.kts:9,22-23` |
| P1-17 | Real-device testing (Android low-memory phones, slow networks) and a person using TalkBack: not done | `PRELAUNCH_ACCEPTANCE.md` quality table |
| P1-18 | Load test on the real target server: not done | `LOAD_AND_ACCESSIBILITY.md` |
| P1-19 | The portal's API origin defaults to loopback, and the portal is bound to 127.0.0.1 with no standalone output | `next.config.mjs:2-5`; `apps/admin/package.json:8` |
| P1-20 | The Rider location permission flow, Android foreground service and Play location declaration do not exist yet (they come with P0-08) | `AndroidManifest.xml:2` (INTERNET only) |
| P1-21 | Operational owner decisions 1–8 and 10–11 in `PRELAUNCH_ACCEPTANCE.md` are unanswered: commission and prices, accounting week, cash limit, lost-goods liability, unpaid commission, region boundary, large orders, deletion, retention. Production COD (P0-03) cannot be finished without them | `PRELAUNCH_ACCEPTANCE.md` |

### P2: soon after launch

| ID | Finding |
|---|---|
| P2-01 | Password hashing can be exhausted by many parallel logins (SEC-15) |
| P2-02 | Two-step sign-in is optional for shops (SEC-16) |
| P2-03 | The portal logs out on reload and in each new tab (SEC-18) |
| P2-04 | The dispatch tick runs in every instance; add a leader lock (SEC-19) |
| P2-05 | The PostgreSQL major version differs: 16 in Compose, 18 in CI and locally |
| P2-06 | No `.nvmrc`/`engines`; no Prisma `binaryTargets` for container images |
| P2-07 | No offline cache or connectivity indicator in the apps; the 12 s timeout may be short on 3G |
| P2-08 | No explicit R8 rules or `allowBackup` setting in Android |
| P2-09 | No Playwright or axe end-to-end tests in CI for the portal (the earlier axe run was manual). Local browser journeys with axe now exist (`apps/admin/e2e`, docs/qa/PORTAL_E2E.md); CI still does not run them |
| P2-10 | `AuditLog` has no IP address or user agent |
| P2-11 | Stock is restocked only by the sandbox recovery; production cancellation must restock idempotently (part of F3) |
| P2-12 | Intermittent test `quality.test.mjs` "sells every last piece…": a race in the test, not in the product. It failed 4 of 9 local runs, and its missing cleanup also fails the next test. See [API test result](#api-test-result) |

### P3: improvements

| ID | Finding |
|---|---|
| P3-01 | Commission rounding is duplicated in `quotes.ts` instead of calling the tested `pricing.mjs` helper |
| P3-02 | Money columns are `int4` (cap about 21.47 M EGP per value); keep future totals in bigint |
| P3-03 | GraphHopper key in the URL query; bootstrap password in an environment variable; `.env` loaded in production (SEC-20, 21, 24) |
| P3-04 | `GITHUB_SETUP.md` is stale bootstrap text; Redis in Compose is unused |
| P3-05 | CI has no `concurrency` group, `timeout-minutes` or pnpm cache |

## Inventory: sandbox-only, mocked, synthetic and hardcoded

| Area | What exists today | Production replacement | Interface ready? |
|---|---|---|---|
| Order creation | Sandbox only (`orders.ts:51-52`), `isSandbox:true` | Production COD create, behind a new server gate, off by default | No |
| Shop preparation | Sandbox only (`orders.ts:182`) | Production transitions | Partly: same endpoint |
| Rider pickup and paying the shop | `sandbox-pickup-acknowledgement`, `sandbox_*` custody and funding-claim tables | Production custody events, append-only | No |
| Delivery and COD collection | `sandbox-delivery-declaration`, `-acknowledgement`, `-completion` | Production delivery events and COD cash ledger | No |
| Cancellation, return, dispute, restock | Cancellation request is production; handling is sandbox (`recovery.ts:55`) | Production recovery | No |
| Rider commission settlement | `sandboxSettlement` (`settlements.ts:43-50`) | Production weekly or monthly statements | No |
| Payment confirmation | Mock PSP HMAC (`finance/sandbox-provider.ts`), `simulated-confirmation` endpoint | **None at launch** (COD only). Real PSP stays blocked | n/a |
| Road distances | `SYNTHETIC_DEMO_NOT_ROADS` provider injected by demo scripts; mock rejected outside test | Self-hosted OSRM or GraphHopper, or GraphHopper hosted | **Yes**: `RoadProvider`, `DIRECTIONS_PROVIDER` |
| Maps | CC0 synthetic map, no tiles (Rider, portal) | Self-hosted vector tiles | No |
| Geocoding and addresses | Fixed synthetic points | Pin drop plus landmark text | No |
| Rider GPS | `SIMULATED_POSITION` fixed point | `geolocator` with foreground service while online | Server endpoint ready (`POST /api/rider/location`, consent-checked) |
| SMS / OTP | `simulatedSms()` returns the code in the response, shown on screen | `SmsSender` adapter, or staff-verified onboarding | No |
| Push | None; in-app notices are sandbox-only | FCM later; foreground polling for the pilot | No |
| Chat | Sandbox only | After retention decision | — |
| Demo data | `scripts/demo.mjs`, `owned-finance-lab.mjs`, `connected-demo.mjs`: nonce-owned schema, synthetic products "مش للبيع", demo tariff with 20% commission | None in production; tariffs entered by staff | Seeds refuse outside `ALLOW_SYNTHETIC_*` + loopback `_test` + `NODE_ENV=test` |
| Hardcoded | `com.example.*` IDs; debug signing; preview app names; default ports 3000/3001; loopback defaults for `API_BASE_URL` and `TAYARAK_API_ORIGIN`; demo coordinates around 27.0 N / 31.0 E | Build-time configuration that fails when missing | — |

Environment flags that **must never be `true` in production**: `PHASE2_TEST_CHECKOUT`, `IDENTITY_SANDBOX_SMS_ENABLED`, `CHAT_SANDBOX_ENABLED`, `FINANCE_SANDBOX_*`, `CUSTOMER_SANDBOX_*`, every `SANDBOX_*`, `ALLOW_SYNTHETIC_*`, and the Flutter `SIMULATED_POSITION`. They already fail closed in code. Phase F1 adds a startup refusal as a second layer.

## What is already production-grade (CONFIRMED, keep it)

- **Domain separation of money:** goods principal, delivery fee and commission are snapshotted separately. Integer piasters, BigInt basis points. Sandbox ledgers are append-only with CHECKs and deferred completeness triggers.
- **Concurrency:** SERIALIZABLE writes with advisory locks and idempotency receipts, fixed lock order, and stock that does not oversell. Load tests found no money or stock errors (`LOAD_AND_ACCESSIBILITY.md`).
- **Identity:** scrypt passwords, hashed opaque sessions, TOTP two-step sign-in with sealed secrets and recovery codes, revocation on sensitive changes, generic failures.
- **Authorization:** a global guard plus region, branch, ownership and Rider-self scopes, with 404 for out-of-scope records.
- **Privacy:** only the latest Rider position, cleared after 24 hours. The address is shown only to the assigned Rider. Product images are re-encoded to remove metadata.
- **Safety gates:** every sandbox path fails closed with three independent conditions.
- **Engineering hygiene:** forward-only migrations, a byte-level drift checker, pinned lockfiles, a minimal Flutter dependency set, CI on every push, Arabic RTL and accessibility tests.

## Assumptions to verify (not proven by this audit)

1. Prisma error messages printed by Nest's default handler may include personal data (SEC-08).
2. Flutter's default `targetSdk` meets the current Play requirement.
3. The `material_ui` package is the maintained official package.
4. Sandbox triggers on core tables behave correctly for `isSandbox=false` rows. They were not exercised with real rows, because none can be created.
5. Running several API instances is correct but slower, because of duplicate dispatch ticks and looser limits. It has never been run.
6. Google Play's current account-deletion and target-SDK wording.
7. The Egyptian data-protection compliance deadline and any extension.
8. Prices of the providers listed in EXTERNAL_SERVICES.md.
