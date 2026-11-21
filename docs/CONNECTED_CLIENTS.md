# Connected clients — B1

Review increment based on A2 (`cb74fe2`), ultimately main `16c3538`. This implements authenticated journeys over existing guarded APIs. It does not complete Slice B: chat, push, checkout/quote selection, address management, physical pickup/delivery and real-device GPS remain separate increments.

## Implemented

- Customer: memory-only role-checked login/logout; configured regions, paginated branches/products, versioned multi-vendor cart with integer totals and explicit changed-price approval; real order history/detail and whole-order cancellation even after delivery. Cancellation is never displayed as an actual refund. Checkout stays disabled.
- Rider: separate connected account screen, current offers and explicit acceptance/rejection, countdown, authoritative accepted stops/directions, fit bounds, stale/frozen/unavailable states; refresh or opt-in 15-second foreground polling with failure backoff. Stop-sharing revokes server consent and availability. No device GPS is collected and this screen cannot silently activate tracking.
- Merchant `/merchant`: branch-scoped incoming suborders, pagination and versioned/idempotent preparation transitions. Cancellation blocks preparation. Principal is not labelled as paid.
- Admin `/operations`: authorized region selector, scoped rider list and accepted route display. Manual refresh, no automatic assignment or financial action. The existing list API returns at most 100 riders; whole-region paging/dispatch management remains outstanding.
- Shared Dart API models/client and web session module use memory-only bearer tokens, server roles, safe errors, no redirects or persisted browser/mobile credentials. Late responses after logout are discarded. Restart/reload requires login; offline logout clears local state immediately while server expiry applies if revocation cannot connect. No phone verification/recovery/MFA claim.
- Fixed-origin Next API proxy and strict API CORS allowlist. Android Internet permission plus **debug-only**, loopback-only HTTP exceptions; no release cleartext exemption.

Maps render only provided markers and geometry, with no invented fallback line. Mock geometry has a visible synthetic label. Basemap provider is unconfigured; the neutral background is deliberately labelled. Real coverage/keys and device permissions remain unverified.

## Run

Keep normal backend flags at their fail-closed defaults. After local isolated database setup:

```powershell
corepack pnpm install --frozen-lockfile
corepack pnpm build
corepack pnpm dev:api
corepack pnpm dev:admin
# separate terminals, in each app directory:
flutter pub get --enforce-lockfile
flutter run -d chrome --web-port 3100 --dart-define=API_BASE_URL=http://127.0.0.1:3001/api/
# rider uses --web-port 3101
```

`TAYARAK_API_ORIGIN` is a server-only, exact HTTPS (or local development loopback) origin; defaults to `http://127.0.0.1:3001`. `CLIENT_ORIGINS` is an exact comma-separated allowlist, with at most ten origins; no wildcard, credentials, paths, query strings or cookies. Android emulator API host is `10.0.2.2`; set the Dart define accordingly. A physical phone requires an approved HTTPS endpoint; do not weaken release network security. Development package IDs/icons and signing remain unreviewed for distribution.

### Isolated connected simulation

No real credentials are necessary. Explicitly run this script **instead of** the normal API, after API build/migrations. It refuses any remote/shared/non-`_test` database or a previous uncleaned marker:

```powershell
$env:ALLOW_SYNTHETIC_DEMO='true'
node apps/api/scripts/connected-demo.mjs
# another terminal, when finished:
node apps/api/scripts/stop-connected-demo.mjs
```

Uses only `TEST_DATABASE_URL`, loopback binding, explicitly synthetic routing providers, synthetic identities/coordinates/shops/policy and sandbox orders. It disables external routing credentials and dispatch workers. Random, one-run local logins are in ignored `.local/connected-demo.json`; never copy that file into Git, screenshots or PRs. Fixture movement on the server is synthetic and stops if consent is revoked. Offers expire after five minutes; an expired offer cannot be accepted. This fixture does not create real purchases or send push/SMS.

The stop script verifies the matching run and waits for cleanup. The status/stop control handlers exist only in the explicitly invoked simulation process, before Nest initializes its fallback handlers; they are absent from the normal API. If the process is forcibly killed, stop it first, retain the marker and run `ALLOW_SYNTHETIC_DEMO=true node apps/api/scripts/recover-connected-demo.mjs` (PowerShell: set the env variable separately). Recovery verifies exact owned fixture IDs, sandbox orders, no finance/cross-region sharing, then deletes only that run's fixtures. It never resets a database. Do not run integration tests concurrently with this simulation. Stop it before Prisma regeneration on Windows to avoid a locked query-engine DLL.

## Evidence and limits

Rendered browser checks on customer/rider web and admin/merchant: login, configured catalogue, product addition and 1.01 EGP authoritative cart, merchant-only bakery suborder and successful sandbox acceptance, expired rider offer, accepted three-stop route. Customer whole-order cancellation propagated after refresh to both admin and rider frozen states and disabled merchant preparation. Captures in `docs/captures/connected-*.jpg`. Offer acceptance itself is covered by backend integration and Flutter widget tests; the manual session's offer expired before acceptance. No emulator/device, actual GPS, public tiles, real GraphHopper, payment or push test was run.

No schema change. Existing cart/detail responses add safe branch labels (and cart vendor name), without exposing sibling orders. Rollback: revert this increment; there is no data migration to reverse. Stop/clean the isolated demo before rollback.

Validation: frozen pnpm/Flutter locks, API schema/migrations, workspace build/lint/test, repository/diff checks and production dependency audit; shared Dart tests, both apps' analyze/tests/web builds. Exact final counts and CI links are recorded with the PR. Browser captures contain only synthetic records.

B2a adds the persisted sandbox chat API; [B2b interfaces](CHAT_CLIENTS.md) connect the three participant clients. Remaining B2 work: reports/blocking/moderation and privacy-safe durable notifications. No attachments, real messaging or pharmacy medical chat until protected retention policy is approved.
