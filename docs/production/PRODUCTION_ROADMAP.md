# Production roadmap

Phase F0, 5 December 2026. This plan follows [PRODUCTION_AUDIT.md](PRODUCTION_AUDIT.md), where the P0-xx and P1-xx IDs are defined. It **keeps the current architecture**: one NestJS modular monolith, PostgreSQL and Prisma, the Next.js portal, and two Flutter apps sharing one Dart SDK. It reuses the sandbox state machines instead of rewriting them.

Every phase is a series of small PRs targeting `main`. Each must carry:
- tests;
- updated documents (`PRELAUNCH_ACCEPTANCE.md` and the feature's own doc);
- the real command results.

Each PR needs the owner's approval to merge. **Nothing here deploys, buys, or enables real money.** Real checkout stays off behind a new, default-off server gate until the owner approves a launch.

## Phase order and dependencies

```
F0 audit (this) ──► F1 runtime hardening ──► F2 database roles & integrity ──┐
                         │                                                  │
                         ├──► F7 deploy artifacts & staging (needs F1) ─────┤
                         │                                                  ▼
 owner decisions ──────► F3 production COD lifecycle (needs F2) ──► F8 privacy & retention
 (prices, cash,          F4 location, routing & maps (independent of F3, needed by F3e)
  region, retention)     F5 identity for real users (needs F1)
                         F6 Android release readiness (needs F4 for GPS, F5 for sessions)
                                         │
                                         ▼
                         F9 pilot readiness: staging soak, device QA, security test,
                            Play closed test, go/no-go  ──► owner approves launch
```

F1, F2 and F7 need **no owner decision** and can start immediately. F4 and F5 can start their provider-neutral parts at once. F3 needs owner decisions 1–8 before its money rules are finalised, but its data model and state machines can be built against the documented domain rules.

---

## F1 — Runtime hardening (next phase)

**Goal:** the API and portal refuse unsafe configuration, behave correctly behind a proxy, emit safe logs, and send security headers. No product behaviour change.

| # | Change | Fixes |
|---|---|---|
| F1a | `apps/api/src/config.ts`: one typed, validated configuration read at startup, before Nest starts. When `NODE_ENV` is not `test`, **refuse to boot** if:<br>• `NODE_ENV` is not in {`development`,`test`,`staging`,`production`}<br>• any sandbox flag is `true`<br>• the database name ends in `_test`<br>• `IDENTITY_MFA_KEY` is missing or malformed while staff two-step is required<br>• `CLIENT_ORIGINS` is not HTTPS in staging or production<br>Staff two-step becomes **required by default**, with an explicit opt-out allowed only in `development` and `test`. Do not load `.env` when `NODE_ENV=production`. Add `IDENTITY_MFA_KEY`, `IDENTITY_STAFF_MFA_REQUIRED`, `SUPPORT_DESK_ENABLED` and `TRUST_PROXY` to `.env.example` | P1-01, SEC-04, SEC-24 |
| F1b | `TRUST_PROXY` setting: `loopback` by default, otherwise exact addresses or hop count; validated | P1-02, SEC-05 |
| F1c | API security headers with `helmet` (or equivalent hand-written headers, to keep dependencies small) and `x-powered-by` disabled. Portal `headers()` with a strict CSP, `frame-ancestors 'none'`, Referrer-Policy and Permissions-Policy | P1-04, SEC-07 |
| F1d | Structured JSON logger with redaction (phone, coordinates, `Authorization`, tokens, codes). Request ID middleware with an `X-Request-Id` response header. Global exception filter that logs only code, route and request ID. Prisma `errorFormat:'minimal'`. Dispatch worker catch blocks log a redacted error and the job ID | P1-05, SEC-08 |
| F1e | Prisma pool and timeout settings (`connection_limit`, `pool_timeout`, `statement_timeout`) and jittered backoff on serializable retries | P1-15, SEC-17 |
| F1f | `.nvmrc` (22) and `engines`. Release builds of both apps and the portal **fail** without an HTTPS API origin | P2-06, P0-10 (part), P1-19, SEC-12 |
| F1g | Make `quality.test.mjs` "sells every last piece…" deterministic: fill every cart before any buyer orders, or accept a stock refusal at either step. Restore stock in a `finally` so a failure cannot break the next test | P2-12 |

**Acceptance criteria**
- With `NODE_ENV=production` and any sandbox flag `true`, the API exits non-zero with a message that names the flag but not its value.
- With `NODE_ENV=production` and no `IDENTITY_MFA_KEY`, it exits non-zero.
- The default `corepack pnpm demo` and the full test suite still pass. `quality.test.mjs` passes 20 runs in a row (F1g).
- Responses carry `X-Request-Id`, `X-Content-Type-Options`, `Referrer-Policy` and no `X-Powered-By`. The portal sends a CSP that the axe and Chrome checks pass with.
- Behind a test proxy with `TRUST_PROXY=1`, two clients with different `X-Forwarded-For` values have separate login limits.
- A forced Prisma error logs no phone number or coordinate (test captures stdout).

**Tests:** unit tests for configuration validation (table-driven, one case per rule), an HTTP test for headers and request ID, a trust-proxy test, a log-redaction test, a portal header test, and a Flutter test that the release-mode base URL guard fires.

**Owner decisions:** none.

---

## F2 — Database roles and integrity

**Goal:** a compromised or buggy application login cannot rewrite evidence, and sandbox machinery cannot touch real rows.

| # | Change | Fixes |
|---|---|---|
| F2a | `deploy/db/roles.sql`, run by a database administrator, not by Prisma: `tayarak_owner` (NOLOGIN, owns the schema), `tayarak_migrator` (member of owner), `tayarak_app` (not owner), `tayarak_retention`. `REVOKE ALL … FROM PUBLIC`. The app gets SELECT, INSERT and UPDATE on operational tables and **no** DELETE on `AuditLog`, `DispatchEvent`, `MutationReceipt`, `OrderItem`, quotes and every ledger or evidence table. No TRUNCATE. No CREATE. `ALTER DEFAULT PRIVILEGES` for future tables | P0-05, SEC-01, A12 |
| F2b | Startup check: refuse to run if `current_user` owns any table in the schema (non-test) | SEC-01 |
| F2c | Forward migration: sandbox triggers on core tables get `WHEN (NEW."isSandbox")` (or an equivalent guard in the function). Production guard: a row with `isSandbox=true` cannot be inserted unless a session setting that only the test harness sets is present. **Never edit an applied migration** | P1-07, SEC-10 |
| F2d | CHECK constraints on `Order` money columns (≥ 0) and a deferred trigger making `Order.productsTotalPiasters` equal the sum of its vendor orders | P0-04 (part) |
| F2e | Separate `MIGRATION_DATABASE_URL` used by `db:migrate` scripts. The runtime uses `DATABASE_URL`. Document both in `DATABASE.md` | P1-08 |

**Acceptance criteria**
- In CI, a fresh database gets `roles.sql`, then migrations as the migrator, then the full test suite **as `tayarak_app`**. All suites pass.
- A dedicated test proves that `tayarak_app` gets `permission denied` for DELETE, TRUNCATE, `ALTER TABLE … DISABLE TRIGGER` and `DROP TRIGGER` on every protected table.
- `check-migrations` still reports OK on both local databases.

**Tests:** a role-denial test matrix, a trigger-scoping test (a real-row insert does not hit sandbox logic; a sandbox row still behaves exactly as today), and an order-total constraint test.

**Owner decisions:** none. Retention-role schedules come in F8.

**Risk:** changing triggers on core tables. Mitigation: forward-only migration, the full existing sandbox suite as the regression net, and a backup before applying it anywhere outside test.

---

## F3 — Production cash-on-delivery lifecycle (largest phase)

**Goal:** a real COD order can go from cart to settled commission with **production** tables. The existing sandbox state machines and their tests are the specification.

**Gate:** a new server gate (for example `LIVE_COD_REGIONS`, an allowlist of region IDs, empty by default) plus F1's startup validation. With the gate empty, behaviour is identical to today.

| # | Slice | Notes |
|---|---|---|
| F3a | **Production ledger design (document + migration, no writers yet).** Append-only event tables for:<br>• merchant payment at pickup (Rider → shop, goods principal)<br>• customer COD collection (customer → Rider: goods + delivery fee, as separate lines)<br>• Rider commission accrual<br>• Rider commission payment<br>• corrections<br>Each row: integer piasters > 0, `currency='EGP'`, actor, evidence, `idempotencyKey`. UPDATE, DELETE and TRUNCATE are blocked; correction-only entries. Reuse the shape of the sandbox tables. Decide whether to adopt or retire the unused placeholder tables (`MerchantPayment`, `RiderLedgerEntry`, …) | Accountant review recommended |
| F3b | **Order creation** for allowlisted regions: `isSandbox:false`, bound to a non-mock quote, idempotent, the same SERIALIZABLE stock logic. Customer cash limit and Rider cash capacity checks (owner decision 6) | Depends on F4 for real quotes |
| F3c | **Shop transitions** for real orders: accept, prepare, ready, and refuse/unavailable, with the timeout escalation already in the product rules | |
| F3d | **Dispatch** on real orders: `LOGISTICS_DISPATCH_ENABLED`, the worker as a single instance with a leader lock (P2-04) | Needs F4 GPS |
| F3e | **Pickup custody:** Rider pays the shop (amount, reference), the shop confirms, and goods are handed over. Two separate statements, as in the sandbox | |
| F3f | **Delivery and COD collection:** the Rider declares delivery, the customer confirms or a timeout and support rule applies (owner decision), and the cash collected is recorded as separate goods and fee lines | |
| F3g | **Cancellation, return, restock and dispute** for real orders: idempotent restock, return to shop, dispute records. **No automatic refund** (COD: nothing was charged before delivery) | P2-11 |
| F3h | **Commission statements:** weekly or monthly per Rider in Africa/Cairo time (owner decision 2), payment recording, dispute, two-person adjustment. Reuses the settlement SQL patterns | Owner decision 5 for non-payment |
| F3i | **Portal and app screens** switch from sandbox endpoints to production endpoints by region. The sandbox remains for the demo and the tests | |

**Acceptance criteria**
- An end-to-end test on a fresh database with `LIVE_COD_REGIONS=<test region>`: order → shop → dispatch → pickup with payment to the shop → delivery with COD → statement closed → commission paid. Every money row is in production tables. The totals reconcile:
  - goods paid to the shop = goods collected from the customer;
  - fee collected = Rider share + commission.
- The same flows with 1, 4 and 30 shops, and with cancellation at each stage.
- Concurrency tests: double tap, two Riders, and cancellation during pickup.
- With the gate empty, the existing test suite is unchanged and real-order endpoints return 503.
- No sandbox table is written by a real order, and no production ledger table is written by a sandbox order.

**Tests:** domain tests for every transition, the reconciliation invariants as property-style tests, the concurrency tests above, role-denial tests on the new tables (F2), and Flutter and portal flow tests.

**Owner decisions (blocking money rules):**
- commission and fees per vehicle (1);
- week start (2);
- lost-goods liability (4);
- unpaid commission (5);
- cash limit (6);
- region boundary (7);
- large orders (8);
- the customer delivery-confirmation rule.

---

## F4 — Location, routing and maps

| # | Change | Notes |
|---|---|---|
| F4a | `RoadProvider` adapter for a **self-hosted OSRM or GraphHopper OSS** (the interface exists). Docker service definition. Egypt extract download script with checksum. Profile per vehicle (BICYCLE, MOTORCYCLE, TUKTUK, CAR) | Recommendation in EXTERNAL_SERVICES §2 |
| F4b | Verification harness: a list of real origin and destination pairs in the launch region, with expected road distances measured on the ground or checked by staff. Pass threshold agreed with the owner | Owner provides or approves the pairs |
| F4c | Rider app: `geolocator` (MIT, Assumption), location only while online, Android foreground service with a visible notification, `ACCESS_FINE_LOCATION`, prominent disclosure screen, consent recorded with the existing endpoint. **No background location while offline** | Play location declaration |
| F4d | Customer app: pin-drop on a map plus landmark text, saved addresses with real coordinates | |
| F4e | Basemap: self-hosted vector tiles for the region (PMTiles), with OSM attribution in both apps and the portal | |
| F4f | Navigation: "open in maps" deep link from the Rider's next stop | Owner privacy decision |

**Acceptance:**
- Quotes use real roads for every vehicle class with the verification pass rate met.
- A Rider on a real Android phone appears to dispatch only while online.
- Location stops when offline, and the stored position is cleared after 24 h.

**Owner decisions:** the routing option and server size, the launch region boundary (7), the navigation deep link.

---

## F5 — Identity for real users

| # | Change |
|---|---|
| F5a | `SmsSender` interface with a disabled default and the existing simulator. SMS-pumping protection: per phone, per prefix, per IP, global daily cap, all in PostgreSQL |
| F5b | Pilot onboarding without SMS (owner decision): support creates customer accounts with setup codes, as already done for Riders and shops, or phone verification by the Rider at first delivery |
| F5c | Shared rate limits: move `AttemptLimit` counters to PostgreSQL (P1-03) |
| F5d | App sessions: short access token plus rotating refresh token in Android Keystore-backed storage. Staff idle timeout. Per-user session cap. Expired-session purge (P1-10, SEC-14) |
| F5e | Account deletion in the app and from a web page. Anonymises personal fields and keeps financial and audit records with pseudonymous IDs, retention per F8 (P0-12) |
| F5f | Optional: required two-step sign-in for shop owners (SEC-16), customer password minimum (decision 9) |

**Acceptance:**
- No code ever appears in a response outside test.
- Limits hold across two API instances in a test.
- A Rider stays signed in across an app restart.
- A deleted customer can no longer sign in, and their orders show an anonymised name while the money totals are unchanged.

**Owner decisions:** SMS or no SMS for the pilot, and the provider; deletion rules (10); password minimum (9).

---

## F6 — Android release readiness

| # | Change |
|---|---|
| F6a | Final application IDs and Kotlin package move (owner decision: the IDs) |
| F6b | Release signing from an ignored `key.properties` or CI secrets. The owner generates and keeps the upload key. Play App Signing |
| F6c | App names without "معاينة/تجريبي", adaptive icons and splash screens, `versionCode` policy, explicit `compileSdk`/`targetSdk`/`minSdk`, `allowBackup=false`, R8 rules |
| F6d | CI job: `flutter build appbundle --release` (unsigned in pull requests; signed only in an owner-approved workflow) |
| F6e | Crash reporting with PII scrubbing (GlitchTip or Crashlytics) |
| F6f | Foreground polling for Rider offers while online. FCM in a later slice (P1-09) |
| F6g | Privacy policy URL, data-safety answers, in-app links to terms, support contact |

**Acceptance:**
- Signed AAB builds in CI.
- Installs on at least three real Android devices (one low-memory, Android 8–15 range; the owner chooses).
- A full order completes on devices against staging.
- A person using TalkBack completes the main customer flow.

---

## F7 — Deployment artifacts and staging

See [DEPLOYMENT_PLAN.md](DEPLOYMENT_PLAN.md).
- Dockerfiles, `.dockerignore`, `compose.prod.yml`, Caddyfile.
- Backup service (pgBackRest or WAL-G) and restore runbook.
- Uptime Kuma, GlitchTip, log rotation.
- CI security scanning (Dependabot, CodeQL, gitleaks, `pnpm audit`, OSV-Scanner) and SHA-pinned actions.
- A **local** staging rehearsal with Docker on a developer machine. A real staging server needs the owner's hosting decision.

**Acceptance:**
- `docker compose -f deploy/compose.prod.yml up` on a clean machine gives working HTTPS against a local CA.
- The API runs as `tayarak_app`.
- A backup and restore drill succeeds and is timed.
- Image vulnerability scan with no critical findings.

**Owner decisions:** hosting provider and country, domain, budget, off-site backup account, RPO and RTO.

---

## F8 — Privacy, retention and legal

- Retention job (single leader): Rider GPS, sessions, challenges, idempotency receipts older than N days, chat, support conversations.
- Data map: which personal data, where, how long, who can see it.
- Arabic privacy notice, terms for customers, contractor terms for Riders, shop terms.
- Cash-loss and return policies.
- Egyptian data-protection licence and cross-border permits as counsel advises.
- Pharmacy stays blocked.

**Owner and counsel decisions:** 10, 11, the retention periods, the hosting country, and the texts.

---

## F9 — Pilot readiness (go/no-go)

1. Staging soak of 72 hours with synthetic Riders and orders against production-mode configuration.
2. Load test on the actual server size.
3. Security test against staging: authentication, authorization of every route, rate limits, headers, a dependency scan. Optionally an external reviewer.
4. Device QA matrix and TalkBack test.
5. Play closed test: 12 testers for 14 days on a personal account.
6. Runbooks rehearsed: deploy, roll back, restore, revoke sessions, disable a region.
7. A pilot plan with a limited number of shops and Riders, and a daily reconciliation by finance.
8. **Owner go/no-go.** Only after explicit approval: production deployment and `LIVE_COD_REGIONS` set for the pilot region.

---

## Owner decisions needed, in the order they block work

| # | Decision | Blocks |
|---|---|---|
| D1 | Hosting provider, country (data-protection law) and monthly budget | F7 staging server, F8 |
| D2 | Routing: self-hosted engine (recommended) or hosted API | F4, F3b |
| D3 | Launch region and its exact boundary | F4b, F3 |
| D4 | Commission and delivery prices per vehicle; cash limit; lost-goods and unpaid-commission rules; accounting week start | F3 money rules |
| D5 | Customer onboarding for the pilot: SMS provider or staff-verified accounts | F5 |
| D6 | Final Android application IDs; who holds the upload key; Play account type (personal or organisation) | F6 |
| D7 | Retention periods (GPS, chat, support, receipts, logs) and account-deletion rules | F8, F5e |
| D8 | Counsel: data-protection licence, transfer permits, terms and policies | F9 launch |
| D9 | Push notifications: FCM now or after the pilot | F6f |
| D10 | Customer password minimum (currently 15) | F5f |
| D12 | Promotions (owner and accountant): who funds each discount (platform or shop); how it is booked against goods principal, delivery fee and commission; stacking; partial refunds | Real orders using codes (F10.6, PROMOTIONS.md) |

## Exact next phase

**F1 — Runtime hardening, slice F1a first** (startup configuration validation with MFA fail-closed and sandbox-flag refusal).
- It needs no owner decision.
- It changes no product behaviour.
- It adds a second safety layer around all sandbox flags before any production code path is written.
- Its tests are deterministic.

Branch: `claude/f1a-startup-config`, one PR to `main`, followed by F1b–F1f as separate small PRs.
