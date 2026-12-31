# Security review (Phase F0)

5 December 2026, `main` at `1f5e1be`. This was a read-only review of the code, the SQL migrations, the CI workflows and the client configuration. It followed the earlier review recorded in [AUDIT_2026-12.md](../AUDIT_2026-12.md), whose findings A1–A32 are fixed and not repeated here. No attack was run against a live system, no dependency source was audited, and about 30 of the 182 API route handlers (counted by `@Get`/`@Post`/`@Put`/`@Patch`/`@Delete` decorators) were spot-checked for authorization rather than all of them.

**Labels.** **CONFIRMED**: seen in the code at the cited place. **ASSUMPTION**: likely, but not proven by running it.

Priority:
- **P0**: blocks a safe launch, or puts money or data at risk on day one.
- **P1**: must be fixed before real users.
- **P2**: fix soon after launch.
- **P3**: improvement.

## Threat model in one paragraph

The valuable things are customer phone numbers, delivery addresses and coordinates, the Riders' live positions, the cash records between Rider, shop and customer, and the staff accounts that can change prices, regions, suspensions and settlements. The likely attackers are:
- outsiders guessing passwords or abusing sign-up;
- a dishonest Rider or shop trying to fake a handover or a payment;
- a curious staff member looking beyond their region;
- a compromised server or database credential.

The launch is cash on delivery, so there is no card data. The money risk is fake custody or cash records and quiet edits to the ledger.

## What is already strong (CONFIRMED)

**Accounts and sign-in**
- Passwords use scrypt (N=32768, r=8, 16-byte salt, versioned format) with a constant-time compare (`apps/api/src/identity/password.ts`).
- Login checks a dummy hash for unknown phone numbers and returns the same failure either way, so timing does not reveal which phones have accounts.
- Session tokens are 256-bit random values stored only as SHA-256 hashes (`identity/secrets.ts:5`, `identity.ts:83,90`). Each request re-checks that the account is still active.
- Changing the password or phone number, turning on two-step sign-in, or an admin disabling an account revokes the user's other sessions (`accounts.ts:76,171,208`, `administration.ts:109`).
- Staff two-step sign-in follows the TOTP standard (RFC 6238) with replay protection:
  - The secret is sealed with AES-256-GCM, bound to the user id.
  - 8 recovery codes are stored as hashes.
  - A limit of 10 wrong codes per 15 minutes is kept in the database.
  - While it is required (`IDENTITY_STAFF_MFA_REQUIRED=true`), staff who have not set up two-step can reach only first-step routes.
- Simulated SMS codes are 6 digits, stored as hashes:
  - 5 tries per code, 5 codes per phone per hour, 60 s between resends, under an advisory lock.
  - The code is returned to the caller only behind the triple test gate.
  - The answer is the same whether or not the phone has an account.

**Access control**
- Authentication is a global guard (`APP_GUARD`, `identity.ts:119`). Only health, readiness, 8 auth routes and approved product images are public.
- Region, branch, ownership and Rider-self scoping are consistent (`commerce/access.ts`, `logistics/controls.ts:19-25`). An out-of-scope record returns 404, not 403, so its existence is not revealed.
- Admin roles are tiered: a regional ADMIN cannot create FINANCE accounts. Customer phone numbers are masked in admin lists.

**API boundary**
- CORS allows an exact list of origins, plain HTTP only for localhost, and no credentials.
- `Cache-Control: no-store` is sent on every API route.
- Request bodies are validated against an allowlist of fields.
- Every write carries an idempotency key, fingerprinted, under an advisory lock and a SERIALIZABLE transaction (`management/mutations.ts:44-75`).

**Product images**
- JPEG only, at most 400 KB checked while streaming, 200–1600 px.
- Each image is decoded and rebuilt, which removes EXIF and GPS metadata.
- Images are stored in the database, or with `MEDIA_STORAGE=r2` in a public bucket under keys the API builds from the picture id, so there are no file paths to traverse. Only approved pictures reach the bucket (MEDIA.md). Uploads are rate limited, and staff review images before customers see them (`commerce/jpeg.ts`, `images.ts`).

**Sandbox safety**
- Every sandbox gate fails closed. It needs its own flag set to `true`, `NODE_ENV=test` and a database whose name ends in `_test`. The finance lab also needs a nonce-marked schema (`finance/gate.ts`, `commerce/sandbox-checkout.ts:11-18`).
- Responses state `verifiedFunds:false` and `providerRequestSent:false`.
- No secret is in Git, and startup errors do not print connection URLs (`main.ts:24-27`).

**Clients**
- The apps and the portal refuse non-HTTPS API origins outside loopback, do not follow redirects, and guard against path traversal (`packages/tayarak_api/lib/tayarak_api.dart:486-516`, `apps/admin/next.config.mjs:4`).
- Release Android builds block cleartext traffic. The debug-only network config allows loopback only.
- Tokens are never written to disk or to cookies. The apps keep them in memory, and the portal keeps them in a private JS field with `credentials:'omit'`. Classic CSRF therefore has nothing to ride on.

**Privacy**
- Only the Rider's latest position is stored, never a history. It is cleared when consent is withdrawn and after 24 hours (`controls.ts:112`, `dispatch.ts:298`).
- The customer's address is shown only to the Rider who accepted the order.

## Finding status (rechecked against the code on 2026-12-08, `main` cd60ee7)

The findings below keep their original text as evidence. This table is the current state. "Fixed" means fixed in the code and covered by a local test; nothing here is verified on a server or by GitHub CI.

| ID | State | Evidence or what is left |
|---|---|---|
| SEC-01 | Fixed | `deploy/db/roles.sql`, `grants.sql`; `test/db-roles.test.mjs` probes every grant with a real roles database |
| SEC-02 | Mitigated | Live money uses the append-only `CashLedgerEntry`. The seven old tables (`MerchantPayment`, `ReturnCase`, `RefundRecord`, `RiderSettlement`, `RiderLedgerEntry`, `DeliveryTrip`, `DeliveryStop`) have no writer and are read-only for the app login (`grants.sql` `retired`, checked by `test/db-roles.test.mjs`). Dropping them is a later forward migration |
| SEC-03 | **Open (D5)** | `SmsSender` interface, simulator and shared SMS limits exist (`identity/sms.ts`). No provider is implemented |
| SEC-04 | Owner choice | Fixed first; since 31 December 2026 the owner has staff sign in with the password alone. `IDENTITY_STAFF_MFA_REQUIRED=true` requires the code again |
| SEC-05 | Fixed | `TRUST_PROXY`, validated at startup; compose trusts one hop |
| SEC-06 | Partly fixed | Production limits are in PostgreSQL (`AttemptLimit`). Sandbox finance limits are still per process. The proxy per-address limit (Caddy) is not built |
| SEC-07 | Fixed | API headers (`http.ts`); portal `headers()` in `next.config.mjs` |
| SEC-08 | Partly fixed | Redacted JSON logs, `X-Request-Id`, safe exception filter. Every `AuditLog` row written through HTTP carries the caller's network prefix (IPv4 /24, IPv6 /48) and user agent (`request-context.ts`, `test/audit-origin.test.mjs`). No server error tracking |
| SEC-09 | Partly fixed | `scripts/retention.mjs` runs daily in compose. Every period is unset until D7. Rejected product-image bytes are not covered |
| SEC-10 | Partly fixed | `sandbox_row_database_guard` (migration `20261206001000`). Not every sandbox trigger on core tables was rechecked |
| SEC-11 | Partly fixed | Release signing from `key.properties`, never the debug key. Application IDs wait for D6 |
| SEC-12 | Fixed | Release builds fail without an HTTPS, non-local `API_BASE_URL` |
| SEC-13 | Fixed in files, never run | `.github/dependabot.yml`, `security.yml` (gitleaks, audit, OSV), Trivy in `images.yml`. Hosted CI has not run (billing) |
| SEC-14 | Fixed in code | 15-minute access token, rotating refresh token with reuse detection, session cap. Not run on a device |
| SEC-15 | Fixed | F1h |
| SEC-16 | Owner choice | `SHOP_MFA_REQUIRED` exists, off by default |
| SEC-17 | Fixed | `database/url.ts` pool, statement and idle-transaction limits |
| SEC-18 | Accepted | Memory-only portal session by design (no token in storage) |
| SEC-19 | Fixed | Leader lock in `DispatchService.leaderTick` |
| SEC-20 | **Open** | The GraphHopper key is still sent in the URL (`routing.ts`). GraphHopper is only the D2 alternative; OSRM needs no key |
| SEC-21 | Fixed | F1h |
| SEC-22 | Partly fixed | A new password also refuses invisible characters, fewer than 5 different characters, keyboard and alphabet runs, the most common long passwords and the person's own phone number (`identity/password-policy.ts`). A breached-password service is an owner decision (it sends a hash prefix outside) |
| SEC-23 | Open, accepted for the pilot | No certificate pinning in the apps |
| SEC-24 | Fixed | `env.ts` does not load `.env` in production |
| SEC-25 | Fixed | `.nvmrc` and `engines` |

## Findings

### P0

**SEC-01. The API connects to PostgreSQL as the owner of every table, so every database guard can be switched off by the application's own login.** CONFIRMED.
- No migration contains `GRANT`, `REVOKE` or `OWNER` (0 files).
- Migrations and the running API use the same `DATABASE_URL` (`.env.example`, `prisma/schema.prisma:7-10`), and `docs/DATABASE.md:12-15` makes that user the database owner.

Impact:
- An owner can `ALTER TABLE … DISABLE TRIGGER` or `DROP TRIGGER`. So the append-only and immutability triggers (audit log, dispatch events, quotes, settlement and custody evidence), the truncate guards and A12's unfinished DELETE protection on `AuditLog`/`DispatchEvent` (`migrations/20261203001000_audit_repairs/migration.sql:312-322`) only protect against honest mistakes.
- They do not protect against a stolen credential or a SQL-injection-like bug.

Fix:
- Three roles: a `NOLOGIN` owner, a migration login, and an application login.
- The application login is not the owner. It gets no TRUNCATE, no DDL, and no DELETE on evidence, ledger, audit or receipt tables.
- A separate login or job does retention deletes.
- At startup, check that `current_user` owns no table, and refuse to start otherwise.

Test: as the application role, attempting DELETE, TRUNCATE, ALTER or DISABLE TRIGGER on each protected table must fail.

**SEC-02. Production money tables have no writer and no protection.** CONFIRMED.
- `MerchantPayment`, `ReturnCase`, `RefundRecord`, `RiderSettlement`, `RiderLedgerEntry`, `DeliveryTrip` and `DeliveryStop` (`schema.prisma:503-627`) have 0 writes in `src` or `scripts`.
- They have no CHECK constraints (amount > 0, currency) and no append-only triggers.
- `Order` money columns have no CHECK. Nothing enforces that the order's goods total equals the sum of its vendor orders.

If these tables are wired up as they are, the ledger becomes editable.

Fix: when production COD flows are built (roadmap phase F3), make every money record an append-only event with CHECKs and correction-only entries, as the sandbox tables already are.

**SEC-03. Customer sign-up and password recovery cannot work outside the test database.** CONFIRMED (`accounts.ts:19-21,40`).

This is a launch blocker, not a vulnerability. The security requirements for its replacement are:
- the code is never returned in a response;
- limits per phone, per prefix, per IP, plus a global daily cap, all shared across instances (SMS-pumping fraud);
- the same answer for existing and new phones.

### P1

**SEC-04. Staff two-step sign-in depends on `NODE_ENV` being spelled exactly `production`.** CONFIRMED.
- `identity.ts:25` requires it only when `NODE_ENV==='production'` or `IDENTITY_STAFF_MFA_REQUIRED==='true'`. A deployment with `NODE_ENV` unset or `staging` lets ADMIN, SUPER_ADMIN and FINANCE sign in with a password only.
- `IDENTITY_MFA_KEY` is checked only when used (`secrets.ts:33-36`) and is not in `.env.example`.

Fix:
- Validate configuration at startup and refuse to boot.
- Require `NODE_ENV` to be one of an allowed list.
- In any non-test environment: two-step required, a valid 64-hex `IDENTITY_MFA_KEY`, a `DATABASE_URL` not ending in `_test`, HTTPS `CLIENT_ORIGINS`, and **no sandbox flag set to `true`**.

**SEC-05. Client IP address behind a proxy.** CONFIRMED.
- `trust proxy` is fixed to `loopback` (`main.ts:11`). That is correct only when the proxy runs on the same host network namespace.
- In Docker, or behind a load balancer, every request appears to come from the proxy's address. The per-IP limits (10 logins per minute, 20 account attempts per minute; `identity.ts:44,61`, `accounts.ts:26`) then become one global limit, so one attacker locks everyone out.

Fix:
- Set `TRUST_PROXY` from configuration to the exact proxy address or hop count.
- Have the proxy overwrite, not append, `X-Forwarded-For`.
- Add a test for the client-IP calculation.

**SEC-06. Rate limits live in process memory.** CONFIRMED.
- `AttemptLimit` (`identity.ts:27-39`) and the limits in `accounts.ts:26`, `controls.ts:32`, `quotes.ts:21`, `route-views.ts:11-12`, `funding-claims.ts:19` and `outgoing-observations.ts:27` are all per process.
- With N instances, each limit is N times looser, and every limit resets on restart.
- The quote and route-view limits protect a paid routing quota, if one is chosen.

Fix: keep counters in PostgreSQL, as the SMS and two-step counters already are. Add a per-IP limit at the proxy (Caddy rate-limit module or nginx `limit_req`).

**Status (roadmap F5c): fixed for production routes.**
- `AttemptLimit` now counts in the PostgreSQL table `AttemptCounter` (migration `20261207000000_shared_attempt_limits`).
- It covers sign-in by address and by phone, the account and two-step routes, Rider location updates, quotes and route geometry.
- Keys are stored as SHA-256 hashes, and expired rows are purged as the limits are used.
- `test/attempt-limits.test.mjs` proves that two instances, and a restart, share one count.

Still open:
- The sandbox finance limits (`funding-claims.ts`, `outgoing-observations.ts`) stay per process. They serve only the isolated test environment.
- There is no per-IP limit at the proxy yet.

**SEC-07. No security headers.** CONFIRMED.
- API: no `helmet`, `X-Powered-By: Express` is still sent, no HSTS. Only image routes set `nosniff` (`images.ts:113-115`).
- Portal: `next.config.mjs` has no `headers()`, so there is no CSP, no `frame-ancestors` and no Referrer-Policy.

Impact:
- The finance and admin screens can be framed (clickjacking).
- An XSS could read the in-memory bearer token unchecked.

Fix:
- Strict CSP for the portal (`default-src 'self'`, `frame-ancestors 'none'`, worker source for the self-hosted MapLibre).
- HSTS at the proxy.
- `helmet` defaults on the API.

**SEC-08. No operational logging, no correlation IDs, no error tracking.** CONFIRMED.
- The API logs only a startup failure (`main.ts:26`).
- The dispatch worker swallows every error (`dispatch.ts:43,291`).
- `AuditLog` records no IP address or user agent (`schema.prisma:629-638`).

ASSUMPTION: Nest's default handler logs unhandled Prisma errors with their message. Those messages can contain query arguments, such as phone numbers or coordinates.

Fix:
- JSON logs with field redaction (phone, coordinates, tokens, `Authorization`).
- A request ID echoed in responses.
- A global exception filter that logs code plus request ID only.
- Prisma `errorFormat: 'minimal'`.
- IP and user agent on `AUTH_*` audit rows.

**SEC-09. Retention runs only if an optional worker is on, and some personal data has no retention at all.** CONFIRMED.
- Rider GPS expiry runs inside the dispatch tick, which needs `DISPATCH_WORKER_ENABLED` (`dispatch.ts:39,298`).
- Chat expiry is only a read filter (`chat.ts:26,124`).
- `MutationReceipt` stores full response JSON forever, including addresses (`schema.prisma:712-720`).
- Expired sessions are deleted only for the user who signs in (`identity.ts:82`).
- There is no account deletion or anonymisation flow, which Google Play requires for apps with account sign-up.

Fix:
- An always-on retention job, separate from dispatch, with an advisory-lock leader.
- A deletion and anonymisation procedure that keeps financial records.
- Retention periods decided with counsel.

**SEC-10. Sandbox triggers are attached to production tables.** CONFIRMED.
- The single migration chain creates about 30 `Sandbox*` tables. It also attaches sandbox triggers to `Order`, `Rider`, `VendorOrder`, `OrderItem`, `DispatchAssignment` and `DispatchRoute`.
- Every real write will run sandbox trigger code.

Fix:
- Review each trigger's behaviour when `isSandbox=false`, with a test for each.
- In a forward migration, add `WHEN` conditions so the sandbox triggers never fire on real rows.
- Add a production guard that refuses `isSandbox=true` rows outside test.

**SEC-11. Android release signing and identity.** CONFIRMED.
- Both apps sign release builds with the debug key (`apps/*/android/app/build.gradle.kts:32-37`) and use `com.example.*` application IDs (lines 8, 19).

Anyone with the public Flutter debug key could sign an "update". Fix: an owner-held upload key loaded from an ignored `key.properties` or a CI secret, plus Play App Signing.

**SEC-12. The API address compiled into the apps defaults to loopback.** CONFIRMED.
- `API_BASE_URL` defaults to `http://127.0.0.1:3001/api/` (`tayarak_api.dart:467-470`), and the portal's `TAYARAK_API_ORIGIN` defaults to `http://127.0.0.1:3001`.

A forgotten build flag produces an app that talks to the phone itself. Fix: release builds fail when the value is missing or not HTTPS.

**SEC-13. No dependency, secret or static-analysis scanning in CI.** CONFIRMED.
- `.github/` has only `workflows/`.
- Actions are pinned by tag, not by commit SHA (`ci.yml:28-29`, `mobile.yml:17-18`).

Fix: Dependabot, CodeQL, gitleaks or secret scanning, `pnpm audit --audit-level=high`, OSV-Scanner for the pub lockfiles, and SHA-pinned actions.

### P2

**SEC-14. Sessions have a fixed 8-hour life, with no idle timeout, no cap per user and no refresh.** CONFIRMED (`identity.ts:81-82`).
- Staff: add an idle timeout.
- Apps: a short access token plus a rotated refresh token in Android Keystore-backed storage, so a Rider is not logged out mid-delivery when Android kills the app.

**Status (roadmap F5d, server part): partly fixed.** Migration `20261207001000_session_limits`.
- Staff sessions end after 30 minutes without a request.
- Each account keeps its 5 newest sessions.
- Any sign-in removes expired sessions of every account, so purging no longer depends on the dispatch worker.

**Phone apps (roadmap F5d):** the apps now get a 15-minute access token and a rotated 30-day refresh token. The refresh token is kept in Android Keystore-backed storage, and a reused refresh token ends the session. See `docs/ACCOUNTS.md`. Verified with Dart unit tests and API tests only; it has not been run on an Android device.

**SEC-15. Password hashing can be used to exhaust CPU and memory.** CONFIRMED parameters (32 MB per hash); impact is an ASSUMPTION.
- Many parallel logins from different IPs can fill the four libuv threads and stall all sign-ins.

**Status (F1h): fixed.** `password.ts` runs at most two hashes at a time, with up to 64 waiting; beyond that the caller is told to try again at once (429). `test/runtime-limits.test.mjs` checks it.

Fix: limit concurrent hashes, and add an edge rate limit.

**SEC-16. Shops are not required to use two-step sign-in.** CONFIRMED (`identity.ts:22,25`; `accounts.ts:137`).
- Shop accounts change prices, stock and handover records.

Fix: require it at least for shop owners, after the owner decides.

**SEC-17. Connection pool and statement timeouts are not set.** CONFIRMED (`prisma.service.ts`).
- SERIALIZABLE retries up to 8 times without backoff (`mutations.ts:13,65`).

Fix: `connection_limit`, `statement_timeout`, and retry with jitter.

**SEC-18. The portal logs out on reload and in each new tab.** CONFIRMED (in-memory token). This is a usability problem, not a vulnerability. If it changes, prefer an HttpOnly, Secure, SameSite=Strict cookie with a CSRF token over storing the token in `localStorage`.

**SEC-19. The dispatch tick runs in every API instance.** CONFIRMED (`dispatch.ts:43`). Correctness holds through row locks and version checks. Fix: `pg_try_advisory_lock` leader, or exactly one worker instance.

**Status (F1h): fixed.** Each worker round holds `pg_try_advisory_xact_lock`, and an instance that cannot take the lock skips the round (`DispatchService.leaderTick`). Tested with the lock held by a second connection.

### P3

**SEC-20.** The GraphHopper key goes in the URL query (`routing.ts:24`, `directions.ts:60`). Keep proxy and egress logs free of query strings, or use a self-hosted engine (no key).

**SEC-21.** The bootstrap super-admin password is read from an environment variable (`scripts/provision.mjs:14`). Read it from a hidden prompt instead.

**Status (F1h): fixed.** `provision.mjs` asks for the password twice on a terminal without showing it. The variable still works for scripts, and the script refuses to read from a pipe.

**SEC-22.** Password policy is length only, 15–128 characters (`validation.ts:20-23`). Add a breached-password list and Unicode normalisation. The customer minimum is 8 since owner decision D10 (12 December 2026), with the easy-password checks; other roles keep 15.

**SEC-23.** No certificate pinning in the apps. Acceptable for launch.

**SEC-24.** `env.ts` loads the repository-root `.env` whenever it exists, including in production. Prefer environment variables injected by the process manager, and refuse to load `.env` when `NODE_ENV=production`.

**SEC-25.** No Node version pin (`engines`, `.nvmrc`). Docs say Node 22+; local runs used Node 24.

## Money-integrity review summary

Already correct (CONFIRMED):
- Integer piasters everywhere, and BigInt basis-point arithmetic.
- Goods, delivery fee and commission are snapshotted separately on the quote and the order (`orders.ts:88`).
- Commission is floored consistently in all three places (`quotes.ts:57-59`, `pricing.mjs:30-41`, `settlement.mjs:12-18`). Rule: floor, the Rider keeps the remainder. It is duplicated, so the quote path should call the tested helper (P3).
- `SandboxSettlementLine.orderId` is unique, so an order cannot be settled twice.
- Stock decrement is optimistic, with a `stockQuantity>=qty` guard.
- Product locks are taken in a fixed order, Order → DispatchJob → Rider by id.
- All timestamps are `timestamptz`. Settlement weeks are computed in Africa/Cairo wall time, starting Saturday; that start day is owner decision 2.
- Money columns are `int4`, capped at about 21.47 M EGP per value, with aggregates cast to bigint. That is acceptable for COD.

The gaps are SEC-01, SEC-02 and SEC-10 above, plus restocking on cancellation, which exists only in the sandbox recovery path (`recovery.ts:240`).

## V4 SEC-01 check (2026-12-07, branch `claude/v4-security`)

A focused recheck of the items the V4 directive names, on `main` 26737ec, with synthetic data only.

| Area | Result | Evidence |
|---|---|---|
| Substitution request limits | **Fixed.** A shop could re-propose on a line without end: each expiry changes nothing, and each proposal notifies the customer. Now at most 5 proposals per line and 30 per shop order, plus 60 proposals a minute per shop user and 30 answers a minute per customer | `test/substitutions.test.mjs` "SEC-01: stops a shop…", which failed before the fix (the 6th proposal returned 201) and passes after it. The suite passes 19/19 |
| Order-access isolation | **Holds, no change.** For each of 23 order and shop-order read paths, an unrelated customer, a shop outside the order, an unassigned Rider and an admin of another region are all refused and receive no order data. Their own order lists do not contain the order either | New `test/order-isolation.test.mjs` (3 tests). Each path is first confirmed to answer its own party, so a wrong path cannot pass by returning 404 for everyone |
| After-commit referral settlement | **Holds, no change.** Delivery, cancellation and return commit first. The referral is then settled in its own transaction (`settleAfterCommit`) and a failure there never undoes or blocks the delivery. The leader-locked worker sweep settles what was missed, exactly once | Existing `test/referrals.test.mjs` "never lets a failed settlement block a delivery or a return…" and its concurrent-replay case |
| Account enumeration | **Holds, no change.** Login compares against a dummy hash for unknown phones and gives one message. Code requests answer the same whether or not the phone has an account. "Already has an account" and "cannot be recovered" appear only after a code sent to that phone was verified | Code reading: `identity/identity.ts` (login), `identity/accounts.ts` (`sendCode`, `recover`, sign-up) |
| Repeated cancellation and return requests | **Bounded, no change.** One open cancellation per order and one return case per shop order | `commerce/orders.ts`, `recovery/recovery.ts` |
| Location disclosure | **Holds.** The customer sees the Rider only for their own order, while it is carried, rounded to about 11 m, with no other customer's stops | TRACKING.md, `test/order-tracking.test.mjs` |
| Chat and support abuse | **Bounded, no change.** Chat allows 20 messages a minute and 10 reports an hour per user. Support allows 5 open tickets, 20 messages a minute and 500 messages per ticket | `chat/chat.ts`, `support/support.ts` |

**Not rechecked here (covered by earlier work and its tests):**
- uploads and content type (`product-images`);
- log redaction (`logger.test.mjs`);
- CORS and proxy handling (`client-origins`, `trust-proxy`);
- database roles (`db-roles.test.mjs`);
- financial immutability (`db-integrity`, `cash-ledger`, settlements).

**Residual:** the substitution caps are engineering defaults; the owner may choose different values.

## Follow-up review fixes (2026-12-12, branch `claude/p4security`)

| Finding | Fix | Evidence |
|---|---|---|
| MEDIUM: a customer could choose their phone number as an 8-character password (the check ran only on activation) | Sign-up and recovery check the phone named by the verified ticket inside the transaction (a refusal leaves the ticket usable); a password change checks the account's phone. The check refuses the full number, the local `01…`, the 10-digit national number and the last 9 digits, also with separators | `test/accounts.test.mjs` "refuses the phone number in any form…" |
| MEDIUM: guessing limits were not tightened for 8-character passwords | Sign-in and the public web deletion now share per-phone limits: 10 a minute and 50 a day (`login:phone`, `login:phone-day`, the shared PostgreSQL counters), on top of the per-address limits. Recovery or activation by code starts the daily count again. The common-password list grew from 28 to about 670 entries of 8+ characters (`identity/common-passwords.ts`), plus about 180 common words and Egyptian names that are refused when padded only with digits or symbols ("mohamed2024", "zamalek1911!"). No network call | `test/accounts.test.mjs` "limits password guesses per phone…" |
| LOW/MEDIUM: a receipt photo could be cleared while the customer could still dispute | The customer answers within 7 days of delivery (ANYTHING_ORDERS.md "Receipt answer window"); retention clears a photo only when the request is not disputed, no support request about it is open, and the receipt was confirmed or the window is over. `tayarak_retention` gained SELECT on `AnythingOrder."receiptAnswer"` and `"deliveredAt"` only | `test/anything-orders.test.mjs` (window and retention cases), `test/db-roles.test.mjs` |
| LOW: the portal end-to-end seed could write to whatever `DATABASE_URL` was set | The seed needs an explicit `E2E_DATABASE_URL` (global-setup passes the worktree's development URL), a loopback database named `…_dev` or `…_e2e`, and refuses `NODE_ENV=production` and `TAYARAK_ENVIRONMENT` staging/production | `apps/admin/e2e/seed.mjs`, docs/qa/PORTAL_E2E.md |
| LOW: activation told a right setup code apart from a wrong one when the password was too short for the role | The role's length is checked before the code, and both refusals give the same answer | `test/accounts.test.mjs` "answers activation the same…" |
| LOW: the funnel accepted any branch id | Only an active branch of an active, non-pharmacy shop in an active region (`activeBranch`), and the region must have shop orders open. PRIVACY.md now says the day's salt lives in the same database until the next day | `test/funnel.test.mjs` |

**Residual:** the 50-a-day per-phone cap also counts correct sign-ins, so someone who knows a number can block password sign-in on it for a day; the person can still recover by phone code (which resets the count), and the apps' refresh tokens are not affected. The limits are engineering defaults; the owner may choose different values.

## Not covered by this review

- Live penetration testing.
- Fuzzing.
- Dependency source review.
- Full route-by-route authorization testing of all 182 route handlers.
- Android device behaviour.
- Any real provider.

These belong in the pre-pilot security test (roadmap phase F9).
