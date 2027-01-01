# Settings registry (services and environment)

Every setting the code reads, where it is read, and whether `.env.example` lists it. Built from the code on 2026-12-07 (V4 directive, section 15). `scripts/check_repo.py` fails when the code reads a setting that this page does not name, so the list cannot fall behind.

- **Where values live:**
  - **Server settings** go in the server's environment, never in Git.
  - **Browser and app settings** (`NEXT_PUBLIC_…`, Dart `--dart-define`) are built into what users download. They are readable by anyone and must never hold a secret.
- **Defaults are safe:** every business feature and sandbox flag is off unless set. Owner decisions (D1–D16 in OWNER_DECISIONS.md) have no default.
- **Per-region switches are not settings:** the region settings (`LIVE_COD_REGIONS`, `ANYTHING_ORDERS_REGIONS`, `PARCEL_REGIONS`, `LIVE_RIDE_REGIONS`) and `LIVE_CHAT_ENABLED` stay the outer gate. Inside them a super admin can switch a service off (and back on) for one region from the portal `/rollout`; that switch lives in the database (`RegionServiceSwitch`), takes effect within 5 seconds without a restart, and can never open what a setting keeps closed (production/REGION_ROLLOUT.md).
- **Services:** the service choices, their costs and their alternatives are in `docs/production/EXTERNAL_SERVICES.md`; the maps and routing setup is in MAPS.md and ROUTING.md.
- The "What it does" text comes from the comment above each setting in `.env.example`, or is written here for settings that file does not list.

## API (server)

| Setting | Read in | In `.env.example` | What it does |
|---|---|---|---|
| `ADMIN_ORIGIN` | `apps/api/src/config.ts` | yes | Older name for `CLIENT_ORIGINS` (the browser origins the API accepts), read only when `CLIENT_ORIGINS` is unset. |
| `API_HOST` | `apps/api/src/config.ts` | yes | Address the API listens on (default loopback). |
| `API_PORT` | `apps/api/src/config.ts` | yes | Port the API listens on. |
| `CHAT_SANDBOX_ENABLED` | `apps/api/src/chat/chat.ts`, `apps/api/src/commerce/order-notices.ts` +1 | yes | Only isolated test database messaging; production always blocked. |
| `CLIENT_ERROR_RETENTION_DAYS` | `apps/api/src/telemetry/client-errors.ts` | yes | Days to keep app crash reports (default 30). |
| `CLIENT_ORIGINS` | `apps/api/src/config.ts` | yes | Exact development web origins. Staging and production must set CLIENT_ORIGINS, and only https:// origins. |
| `CUSTOMER_SANDBOX_CHECKOUT_ENABLED` | `apps/api/src/commerce/sandbox-checkout.ts` | yes | Additional synthetic checkout consent only, requires nonce-owned finance lab. Does not enable real checkout, verified payment or provider sending. |
| `CUSTOMER_SANDBOX_JOURNEY_ENABLED` | `apps/api/src/logistics/sandbox-journey-gate.ts` | yes | Customer preview journey only; _test/NODE_ENV=test +disabled live roads required. Needs an explicitly injected synthetic road provider; never enables checkout. |
| `CUSTOMER_STAFF_ONBOARDING` | `apps/api/src/identity/administration.ts` | yes | Onboarding for a customer without an email (roadmap F5b, owner decision D5): administrators create customer accounts with a one-time setup code after checking the phone number themselves. |
| `DATABASE_URL` | `apps/api/src/chat/chat.ts`, `apps/api/src/commerce/order-notices.ts` +15 | yes | PostgreSQL connection for the API, using the least-privilege runtime role. A secret. |
| `DB_IDLE_TRANSACTION_TIMEOUT_MS` | `apps/api/src/database/url.ts` | yes | PostgreSQL ends a transaction left idle longer than this (database/url.ts sets its bounds). |
| `DB_POOL_SIZE` | `apps/api/src/database/url.ts` | yes | Database limits added to DATABASE_URL (a value already in the URL wins). Connections per API process (unset: Prisma default, 2 x CPUs + 1; the dispatch worker gets 10 and refuses fewer than 6), seconds to wait for one, and PostgreSQL limits per statement and per idle open transaction. |
| `DB_POOL_TIMEOUT_SECONDS` | `apps/api/src/database/url.ts` | yes | How long a request waits for a free database connection. |
| `DB_SESSION_ROLE` | `apps/api/src/database/url.ts` | yes | Tests only: the API switches to this role as it connects, e.g. tayarak_app, while fixtures keep their login. |
| `DB_STATEMENT_TIMEOUT_MS` | `apps/api/src/database/url.ts` | yes | PostgreSQL cancels any one statement after this (1000–600000, default 15000). |
| `DISPATCH_WORKER_ENABLED` | `apps/api/src/logistics/dispatch.ts` | yes | Explicit background worker; tests use the scoped tick endpoint deterministically. |
| `FINANCE_SANDBOX_ENABLED` | `apps/api/src/finance/gate.ts` | yes | Read-only sandbox goods/ledger views, test environment and _test DB only. |
| `FINANCE_SANDBOX_MOCK_HMAC_KEY` | `apps/api/src/finance/funding-claims.ts`, `apps/api/src/finance/sandbox-outgoing-provider.ts` +1 | yes | Supply an ephemeral random32-byte key as64 lowercase hex characters in isolated tests. Never reuse a real provider secret; never put actual keys here or in chat/logs. |
| `FINANCE_SANDBOX_MOCK_PROVIDER_ENABLED` | `apps/api/src/finance/funding-claims.ts`, `apps/api/src/finance/sandbox-outgoing-provider.ts` +1 | yes | Synthetic signed evidence only; no real PSP integration or public webhook. |
| `FINANCE_SANDBOX_OUTGOING_ENABLED` | `apps/api/src/finance/sandbox-outgoing-provider.ts` | yes | Isolated mock outgoing attempts/observation capture; no bank/provider request. |
| `FINANCE_SANDBOX_WRITES_ENABLED` | `apps/api/src/finance/custody-declarations.ts`, `apps/api/src/finance/custody-history.ts` +9 | yes | Sandbox intent/consent proposals only; never enables bank/provider transfers. |
| `GRAPHHOPPER_API_KEY` | `apps/api/src/logistics/directions.ts`, `apps/api/src/logistics/routing.ts` | yes | Preview routing is unavailable unless an operator explicitly selects graphhopper, supplies a managed API key and configures individually reviewed legal profiles. |
| `GRAPHHOPPER_MATRIX_BLOCK` | `apps/api/src/logistics/routing.ts` | yes | Points per GraphHopper matrix request (only with `ROUTES_PROVIDER=graphhopper`). |
| `GRAPHHOPPER_ROUTE_BLOCK` | `apps/api/src/logistics/directions.ts` | yes | Points per GraphHopper route request (only with `ROUTES_PROVIDER=graphhopper`). |
| `GRAPHHOPPER_VERIFIED_PROFILES` | `apps/api/src/logistics/directions.ts`, `apps/api/src/logistics/routing.ts` | yes | JSON vehicle → GraphHopper profile that was checked; an unlisted vehicle gets no route. |
| `IDENTITY_MFA_KEY` | `apps/api/src/config.ts`, `apps/api/src/identity/secrets.ts` | yes | Two-step sign-in. A random 32-byte key as 64 lowercase hex characters encrypts the authenticator secrets. Keep it outside the database; losing it means every staff member must enrol again. |
| `IDENTITY_STAFF_MFA_REQUIRED` | `apps/api/src/config.ts` | yes | Off by default in every environment: SUPPORT, FINANCE, ADMIN and SUPER_ADMIN sign in with the phone number and the password alone (owner, 31 December 2026). `true` asks all of them for an authenticator code too. Any value but true or false is refused at startup. |
| `LIVE_COD_MAX_OPEN_ORDERS` | `apps/api/src/cod/live-config.ts` | yes | Owner decision D4: open real orders allowed per customer. No default; real orders stay off until set. |
| `LIVE_COD_MAX_ORDER_PIASTERS` | `apps/api/src/cod/live-config.ts` | yes | Owner decision D4: the largest real cash-on-delivery order, in piasters. No default. |
| `LIVE_COD_REGIONS` | `apps/api/src/cod/live-config.ts` | yes | Real cash-on-delivery orders (docs/production/LIVE_COD.md). Empty = none anywhere. The money rules below have no defaults: while a region is listed, all four must be set or real orders answer 503 (and staging/production refuse to start). |
| `LIVE_COD_SHOP_ACCEPT_MINUTES` | `apps/api/src/cod/live-config.ts` | yes | Owner decision D4: minutes a shop has to answer before the order shows as overdue. No default. |
| `LIVE_COD_WEEK_START` | `apps/api/src/cod/live-config.ts` | yes | Owner decision D4: first day of the commission week, 0 (Sunday) to 6 (Saturday), Cairo time. No default. |
| `LIVE_RIDE_PICKUP_WAIT_MINUTES` | `apps/api/src/rides/ride-config.ts` | yes | Owner decision D18: minutes (1-60) a Rider waits at a ride's pickup point before they may close it as a no-show. No default: unset means a Rider cannot, and only the customer or staff cancel. An invalid value stops the API. |
| `LIVE_RIDE_SEARCH_MINUTES` | `apps/api/src/rides/ride-config.ts` | yes | Owner decision D18: minutes (1-120) a ride may search for a Rider before the system cancels it. No default: unset means it keeps searching and staff are asked to step in. An invalid value stops the API. |
| `LIVE_RIDE_REGIONS` | `apps/api/src/rides/ride-config.ts` | yes | Personal rides, مشوار شخصي (docs/production/PERSONAL_RIDE.md). Empty = none anywhere. Each region listed must also be in `LIVE_COD_REGIONS` (staging/production refuse to start otherwise) and needs a ride tariff per vehicle, set in the portal. Passenger transport needs counsel's licensing review first. |
| `MEDIA_STORAGE` | `apps/api/src/media/media-config.ts` | yes | Where approved product pictures live (docs/production/MEDIA.md): `db` (default) keeps them in PostgreSQL; `r2` copies them to the R2 bucket below and serves them from its public address. Waiting and private pictures (receipt and parcel photos, Rider photos) never leave the database, in either mode. |
| `PARCEL_REGIONS` | `apps/api/src/parcels/parcel-config.ts` | yes | Parcel delivery (docs/production/PARCELS.md). Empty = none anywhere: the customer app keeps the "not available yet" sheet and new-parcel routes answer 503. Each region must also be in `LIVE_COD_REGIONS` (startup refuses otherwise). Removing a region stops new parcels only; open ones finish. |
| `LOGISTICS_DISPATCH_ENABLED` | `apps/api/src/logistics/dispatch.ts` | yes | Apps: --dart-define=MAP_PROVIDER=protomaps (tiles come from API_BASE_URL), or --dart-define=MAP_TILE_URL=... |
| `LOG_LEVEL` | `apps/api/src/config.ts` | yes | Logs are JSON lines on stdout (warnings and errors on stderr), masked for phones, places, tokens and URLs. error, warn, log (default) or debug. debug adds health checks and skipped dispatch candidates. |
| `MAP_TILES_DAILY_LIMIT` | `apps/api/src/maps/map-config.ts` | yes | Outside tile requests allowed per 24 hours across all API instances (cached tiles do not count). |
| `OSRM_AREA_BBOX` | `deploy/routing/source.sh` | **no** | Map build only (`osrm-source`): `minLon,minLat,maxLon,maxLat` builds the graphs for that box; empty builds all of Egypt (ROUTING.md). Not read by the API. |
| `OSRM_ENDPOINTS` | `apps/api/src/logistics/osrm.ts` | yes | With ROUTES_PROVIDER=osrm (docs/production/ROUTING.md): |
| `OSRM_MATRIX_BLOCK` | `apps/api/src/logistics/osrm.ts` | yes | Points per OSRM table request, 2–100 (default 50); keep it within the server's --max-table-size. |
| `OSRM_SHARED_GRAPH_APPROVED` | `apps/api/src/logistics/osrm.ts` | yes | Vehicles allowed on another vehicle's graph (owner decision D2). Empty refuses them. |
| `PHASE2_TEST_CHECKOUT` | `apps/api/src/commerce/orders.ts`, `apps/api/src/commerce/sandbox-checkout.ts` | **no** | Test only: lets the isolated test database run the sandbox checkout. Refused outside `NODE_ENV=test`. |
| `PLACES_FILE` | `apps/api/src/maps/place-index.ts` | yes | The names of streets and places for «على فين؟», made by `scripts/map_places.py` from open map data (docs/production/PLACES.md). Empty or not readable means only the shops are found by name. |
| `PROMOTIONS_ACCOUNTING_APPROVED` | `apps/api/src/promotions/gate.ts` | yes | Promotions on real orders (owner decision D12, docs/production/PROMOTIONS.md). No default: unset means real orders refuse promotion codes; sandbox and test orders still redeem them. `true` lets real orders take shop-funded product discounts only (the shop is paid, and the Rider collects, the goods minus the discount). Staging and production refuse true until the accountant approves. |
| `PROTOMAPS_API_KEY` | `apps/api/src/maps/map-config.ts` | yes | Basemap (docs/production/MAPS.md). Protomaps vector tiles go through the API (/api/map/*), so the key stays on the server: never put it in a NEXT_PUBLIC_ variable or a Flutter --dart-define. Empty means no Protomaps tiles. The hosted Protomaps API is free for non-commercial use only; commercial use needs the owner's sponsorship decision. |
| `PROTOMAPS_TEST_ORIGIN` | `apps/api/src/maps/map-config.ts` | **no** | Test only: a local stand-in for Protomaps in `test/map-tiles.test.mjs`. Refused outside `NODE_ENV=test`. |
| `R2_ACCESS_KEY_ID` | `apps/api/src/media/media-config.ts` | yes | Access key ID of an R2 API token limited to the picture bucket (Object Read & Write). Needed with `MEDIA_STORAGE=r2`. |
| `R2_BUCKET` | `apps/api/src/media/media-config.ts` | yes | Name of the public picture bucket. Needed with `MEDIA_STORAGE=r2`. |
| `R2_ENDPOINT` | `apps/api/src/media/media-config.ts` | yes | The account's S3 address, `https://<account id>.r2.cloudflarestorage.com`, without the bucket. Needed with `MEDIA_STORAGE=r2`. |
| `R2_PUBLIC_URL` | `apps/api/src/media/media-config.ts` | yes | Public https address of the bucket that apps and the portal load pictures from: `r2.dev` for staging, a custom domain before launch (r2.dev is rate limited). Needed with `MEDIA_STORAGE=r2`. |
| `R2_SECRET_ACCESS_KEY` | `apps/api/src/media/media-config.ts` | yes | Secret of that token. A secret: typed on the server only (docs/production/runbooks/media.md), never in chat, Git or a client build. |
| `REFERRAL_ATTACH_DAYS` | `apps/api/src/referrals/gate.ts` | yes | Owner decision D13: days after sign-up a referral code may still be attached. |
| `REFERRAL_BURST_PER_DAY` | `apps/api/src/referrals/gate.ts` | yes | Owner decision D13: referrals one code may collect per day before it is held for review. |
| `REFERRAL_REWARDS_APPROVED` | `apps/api/src/referrals/gate.ts` | yes | Referrals (owner decision D13, docs/production/REFERRALS.md). No defaults. Unset REFERRAL_REWARDS_APPROVED: codes and attribution work but no credit is granted (a WOULD_QUALIFY event is recorded); staging and production refuse true for now. Customers can attach a friend's code only while both anti-abuse settings are set. |
| `REVIEW_WINDOW_DAYS` | `apps/api/src/reviews/review-config.ts` | yes | Ratings and reviews (roadmap F10.5). The window after delivery in which a customer may rate is an owner decision: a whole number of days, 1 to 365. Unset (the default) keeps reviews closed: writes answer 409 "Reviews are not open". |
| `ROUTES_PROVIDER` | `apps/api/src/config.ts`, `apps/api/src/finance/custody-history.ts` +9 | yes | Integrate a real routing provider before enabling public quotes |
| `ROUTE_GEOMETRY_ENABLED` | `apps/api/src/logistics/directions.ts`, `apps/api/src/logistics/osrm.ts` +1 | yes | Ordered map geometry is independent of billing/checkout; disabled by default. |
| `SANDBOX_CUSTODY_DECLARATIONS_ENABLED` | `apps/api/src/finance/custody-declarations.ts`, `apps/api/src/finance/custody-history.ts` | yes | Owned synthetic merchant statement facade only; no Rider pickup acknowledgement. |
| `SANDBOX_CUSTODY_HISTORY_ENABLED` | `apps/api/src/finance/custody-history.ts` | yes | Owned synthetic scoped Rider/Merchant history only; no action. |
| `SANDBOX_DELIVERY_COMPLETION_ENABLED` | `apps/api/src/finance/delivery-completion.ts`, `apps/api/src/finance/delivery-targets.ts` | yes | Independent, owned synthetic operational completion; no physical/money proof. |
| `SANDBOX_DELIVERY_COMPLETION_WRITES_ENABLED` | `apps/api/src/finance/delivery-completion.ts`, `apps/api/src/finance/delivery-targets.ts` | yes | Sandbox only: allows writing synthetic delivery completions. Off by default. |
| `SANDBOX_DELIVERY_STATEMENTS_ENABLED` | `apps/api/src/finance/delivery-statements.ts` | yes | Owned synthetic independent delivery statements only; no completion or money. |
| `SANDBOX_DELIVERY_STATEMENTS_WRITES_ENABLED` | `apps/api/src/finance/delivery-completion.ts`, `apps/api/src/finance/delivery-statements.ts` +1 | yes | Sandbox only: allows writing synthetic delivery statements. Off by default. |
| `SANDBOX_PICKUP_ACKNOWLEDGEMENTS_ENABLED` | `apps/api/src/finance/custody-history.ts`, `apps/api/src/finance/pickup-acknowledgements.ts` | yes | Requires owned history, explicit writes and disabled live routing; synthetic only. |
| `SANDBOX_PICKUP_READS_ENABLED` | `apps/api/src/finance/pickup-reads.ts` | yes | Read-only canonical pickup projection; no custody action enabled. |
| `SANDBOX_RECOVERY_ENABLED` | `apps/api/src/recovery/recovery.ts` | yes | Owned synthetic cancellation release and returned-goods custody only. Records who holds the goods; never refunds, charges or assigns financial loss. |
| `SANDBOX_RECOVERY_WRITES_ENABLED` | `apps/api/src/recovery/recovery.ts` | yes | Sandbox only: allows writing synthetic cancellations and returns. Off by default. |
| `SANDBOX_SETTLEMENTS_ENABLED` | `apps/api/src/settlements/settlements.ts` | yes | Synthetic Rider commission statements; owned sandbox schema only. |
| `SANDBOX_SETTLEMENTS_WRITES_ENABLED` | `apps/api/src/settlements/settlements.ts` | yes | Sandbox only: allows closing synthetic settlements. Off by default. |
| `SCHEDULED_DISPATCH_LEAD_MINUTES` | `apps/api/src/commerce/scheduled-config.ts` | yes | Owner decision D15: minutes before a scheduled slot that dispatch starts. |
| `SCHEDULED_HOLD_STOCK` | `apps/api/src/commerce/scheduled-config.ts` | yes | Owner decision D15: whether stock is held from checkout until the slot. |
| `SCHEDULED_MAX_DAYS_AHEAD` | `apps/api/src/commerce/scheduled-config.ts` | yes | Owner decision D15: how many days ahead a customer may schedule. |
| `SCHEDULED_SLOT_CAPACITY` | `apps/api/src/commerce/scheduled-config.ts` | yes | Owner decision D15: orders allowed per slot. |
| `SCHEDULED_SLOT_MINUTES` | `apps/api/src/commerce/scheduled-config.ts` | yes | Scheduled orders (docs/production/SCHEDULED_ORDERS.md, owner decision D15). All five or none; none = off. |
| `SHOP_MFA_REQUIRED` | `apps/api/src/config.ts`, `apps/api/src/identity/identity.ts` | yes | Require two-step sign-in for shop accounts too (roadmap F5f, SEC-16). Needs IDENTITY_MFA_KEY. |
| `SUPPORT_REPLY_MINUTES` | `apps/api/src/support/support.ts` | no | Minutes a help request may wait for staff before the desk marks it late (1–1440, default 60). Display only. |
| `SUPPORT_DESK_ENABLED` | `apps/api/src/support/support.ts` | yes | Help requests with replies. Off until the owner approves how long they are kept. |
| `LIVE_RETURN_WINDOW_HOURS` | `apps/api/src/cod/live-return-config.ts` | yes | Hours after delivery in which a customer may ask to return products of a real order (1–720). Owner decision, no default: unset keeps returns to support only. |
| `LIVE_COD_COMMISSION_DUE_DAYS` | `apps/api/src/cod/commission-due.ts` | yes | Days a Rider has to pay commission (1–60). Owner decision D4, no default: unset means nothing is ever overdue. When set, a Rider with older unpaid commission gets no new offers. |
| `ANYTHING_ORDERS_REGIONS` | `apps/api/src/anything/anything-config.ts` | yes | Comma-separated region IDs where "اطلب أي حاجة" (order anything) is open. Empty (default): closed everywhere, every route answers 503 and the app keeps the shop list. Each region must also be in `LIVE_COD_REGIONS`, or startup refuses. Owner decision D19. |
| `ANYTHING_MAX_GOODS_PIASTERS` | `apps/api/src/anything/anything-config.ts` | yes | The most a Rider may spend on one order-anything request (100–100000000 piasters). Owner decision D19, no default; required while `ANYTHING_ORDERS_REGIONS` is set. |
| `ANYTHING_UNPINNED_ROUTE_METERS` | `apps/api/src/anything/anything-config.ts` | yes | Distance priced when the customer names no shop on the map (100–50000 m). Owner decision D19, no default: unset means the customer must pin the shop. |
| `PUSH_PROVIDER` | `apps/api/src/notifications/push-config.ts` | yes | Push for real-order notices (D9): unset or `disabled` sends nothing; `fcm` uses Firebase Cloud Messaging; `fake` is for tests only. |
| `FCM_PROJECT_ID` | `apps/api/src/notifications/push-config.ts` | when `PUSH_PROVIDER=fcm` | The Firebase project id. |
| `WEB_PUSH_PRIVATE_KEY` | `apps/api/src/notifications/web-push.ts` | **secret**, no | Browser push for the shops' portal: a P-256 private key, 32 bytes in base64url. Unset: off. See production/PUSH.md. |
| `WEB_PUSH_SUBJECT` | same | with the key | An https or mailto address for the push services. |
| `WEB_PUSH_TEST_ORIGIN` | same | tests only | Refused unless `NODE_ENV=test`. |
| `FCM_CREDENTIALS_FILE` | `apps/api/src/notifications/push-config.ts` | when `PUSH_PROVIDER=fcm` | Path of the service-account key file on the server (a secret file, never in Git or env text). |
| `FCM_TEST_ORIGIN` | `apps/api/src/notifications/push-config.ts` | test only | Local stand-in for FCM in tests; refused outside `NODE_ENV=test`. |
| `TAYARAK_VERSION` | `apps/api/src/management/service-health.ts`, `deploy/compose.prod.yml` | no | The image tag of the deployment; shown on `/health`. |
| `LIVE_CHAT_ENABLED` | `apps/api/src/chat/chat.ts` | yes | `true` opens order chat on real orders (customer ↔ Rider, customer ↔ shop) and the customer ↔ Rider chat of order-anything requests in regions open for them. Off until the owner decides chat retention (D7, `RETENTION_CHAT_DAYS`). |
| `CLINICS_ENABLED` | `apps/api/src/management/region-services.ts` | yes | `true` lets a clinic of an open region take patients ([CLINICS.md](production/CLINICS.md)). Off until set; the switch `CLINICS` of the region is needed as well. |
| `PHARMACY_INVOICES_ENABLED` | `apps/api/src/commerce/invoice-cart.ts` | yes | `true` lets a pharmacy answer a prescription with an invoice the customer orders ([PHARMACY_INVOICES.md](production/PHARMACY_INVOICES.md)), where the region switches allow it. Off unless set; not for real people before the legal and pharmacist review |
| `CHAT_STAFF_INBOX_ENABLED` | `apps/api/src/chat/chat.ts` | yes | `true` opens the portal's chat inbox: support and admins read every order chat of their regions (a super admin: all), pause one and write as Tayarak support. Every view is audited without message text. Off by default; the apps tell users that staff may review chats. |
| `TRUST_PROXY` | `apps/api/src/config.ts` | yes | Which proxies may name the caller through X-Forwarded-For; the sign-in limits count that address. loopback (default): a proxy on this machine. Otherwise a hop count 1-5, or exact proxy addresses or ranges, e.g. 172.30.0.2 or 172.30.0.0/24. true, * and catch-all ranges are refused at startup. |

## API scripts (run by an operator or in tests)

| Setting | Read in | In `.env.example` | What it does |
|---|---|---|---|
| `ALLOW_SYNTHETIC_CHAT_PURGE` | `apps/api/scripts/purge-sandbox-chat.mjs` | yes | Operator CLI only; named expired synthetic order, dry run unless --apply. |
| `ALLOW_SYNTHETIC_DEMO` | `apps/api/scripts/connected-demo.mjs`, `apps/api/scripts/recover-connected-demo.mjs` | **no** | Must be `true` to run the synthetic connected demo script against a local database. |
| `ALLOW_SYNTHETIC_FINANCE_LAB` | `apps/api/scripts/owned-finance-lab.mjs` | yes | Explicit operator CLI only: fresh nonce-owned schema in separate LOCAL _test. Consent/unverified claims only; proof, sending and real money remain disabled. |
| `DEMO_API_PORT` | `apps/api/scripts/connected-demo.mjs` | **no** | Port of the synthetic connected demo API (script only). |
| `FINANCE_LAB_PORT` | `apps/api/scripts/owned-finance-lab.mjs` | yes | Port of the synthetic finance lab (script only). |
| `MIGRATION_DATABASE_URL` | `apps/api/scripts/check-migrations.mjs`, `apps/api/scripts/prisma.mjs` | yes | Deployment: migrations log in as tayarak_migrator; DATABASE_URL above is then tayarak_app (deploy/db, DATABASE.md). |
| `EMAIL_PROVIDER`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `EMAIL_FROM`, `EMAIL_DAILY_LIMIT` | `apps/api/src/identity/email-config.ts` | **no** (`deploy/.env.prod.example`) | Every account code goes by email (no SMS, D5): sign-up and recovery for customers and Riders, and a phone account's recovery and phone-change codes to the email on the account (ACCOUNTS.md). Unset or `disabled`: nothing is sent and those routes answer 503. |
| `GOOGLE_CLIENT_ID` | `apps/api/src/identity/google-config.ts` | **no** (`deploy/.env.prod.example`) | The web client ID of the Google Cloud project (public): turns on «كمّل بحساب Google» in both apps (docs/production/GOOGLE_SIGN_IN.md). Unset: off, the button is hidden and the route answers 503. |
| `GOOGLE_TEST_KEYS_URL` | `apps/api/src/identity/google.ts` | **no** | Tests only (`NODE_ENV=test`): a local stand-in for Google's public keys. Refused anywhere else. |
| `RETENTION_RIDER_LOCATION_HOURS`, `RETENTION_CHAT_DAYS`, `RETENTION_SUPPORT_DAYS`, `RETENTION_RECEIPTS_DAYS`, `RETENTION_CHALLENGES_DAYS`, `RETENTION_JOIN_REQUESTS_DAYS` | `apps/api/scripts/retention.mjs` | **no** (`deploy/.env.prod.example`) | Retention periods of the daily purge (docs/production/PRIVACY.md, owner decision D7). No defaults: unset deletes nothing in that category and the run says so. |
| `RETENTION_ANYTHING_RECEIPTS_DAYS` | `apps/api/scripts/retention.mjs` | **no** (`deploy/.env.prod.example`) | Days after an "order anything" request was delivered or cancelled before its receipt photos lose their picture (1–3650; owner decision D7/D19: 90). The row (who, when, size, SHA-256), the receipt amount, the ledger, history and audit stay; disputed requests keep their photos. Unset: nothing cleared. |
| `RETENTION_ORDER_PHOTOS_DAYS` | `apps/api/scripts/retention.mjs` | **no** (`deploy/.env.prod.example`) | Days after a shop order finished before its delivery and return photos lose their picture (1–3650; the privacy page says 90). Never while a return or a support request on the order is open. Unset: nothing cleared. |
| `RETENTION_PARCEL_PHOTOS_DAYS` | `apps/api/scripts/retention.mjs` | **no** (`deploy/.env.prod.example`) | Days after a parcel was delivered or cancelled (returned) before its photos lose their picture (1–3650). Never inside the sender's 72-hour report window, never while a support request on the parcel is open. The row, the order and the ledger stay. Unset: nothing cleared. |
| `RETENTION_PHARMACY_CHAT_DAYS` | `apps/api/scripts/retention.mjs`, `apps/api/src/chat/pharmacy-chat.ts` (the number the apps show) | **no** (`deploy/.env.prod.example`) | Days after a pharmacy chat message was sent before it and its photo are deleted (1–365). **Default 30** when unset (owner, 17 December 2026; docs/production/PHARMACY_CHAT.md). The conversation row and reports stay. |
| `RETENTION_PHARMACY_INVOICE_DAYS` | `apps/api/scripts/retention.mjs` | **no** (`deploy/.env.prod.example`) | Days after a pharmacy invoice was ordered or cancelled before its medicines and note are deleted. **No default**: unset deletes nothing (production/PHARMACY_INVOICES.md). |
| `RETENTION_CLINIC_DAYS` | `apps/api/scripts/retention.mjs` | **no** (`deploy/.env.prod.example`) | Days after a clinic patient's last visit before their name, phones, age and sex are erased. The visits and their prices stay ([CLINICS.md](production/CLINICS.md)). Off when unset. |
| `TAYARAK_BOOTSTRAP_PASSWORD` | `apps/api/scripts/provision.mjs` | **no** | Given once, by a trusted operator, when creating the first SUPER_ADMIN with `user:create`. Never stored in a file. |
| `TEST_DATABASE_URL` | `apps/api/scripts/check-migrations.mjs`, `apps/api/scripts/connected-demo.mjs` +5 | yes | The isolated test database used by tests and migration checks. Its name must end in `_test`. |

## Backup container (`deploy/backup/backup.sh`, set in `deploy/compose.prod.yml`)

| Setting | Read in | In `.env.example` | What it does |
|---|---|---|---|
| `BACKUP_INTERVAL_HOURS` | `deploy/backup/backup.sh`, `apps/api/src/management/service-health.ts` | **no** | Hours between base backups (default 24). |
| `BACKUP_KEEP` | `deploy/backup/backup.sh` | **no** | How many base backups to keep (default 7). |
| `BACKUP_STATUS_DATABASE` | `deploy/backup/backup.sh` | **no** | The database the backup login inserts its results into (`"BackupRun"`, INSERT only; default `tayarak`). The staff page `/backups` reads them (F13.14). |

## Admin portal (Next.js)

`NEXT_PUBLIC_…` values are built into the browser code.

| Setting | Read in | In `.env.example` | What it does |
|---|---|---|---|
| `NEXT_OUTPUT_STANDALONE` | `apps/admin/next.config.mjs` | **no** | Builds the portal as a standalone Node server (used by the production image). |
| `NEXT_PUBLIC_MAP_PROVIDER` | `apps/admin/src/app/basemap.mjs` | yes | Portal build: protomaps, or leave empty and set NEXT_PUBLIC_MAP_TILE_URL for an own raster tile server. |
| `NEXT_PUBLIC_MAP_TILE_URL` | `apps/admin/src/security-headers.mjs` | **no** | The owner's own raster tile server for the portal map (`https://…/{z}/{x}/{y}.png`). Readable by browsers; never a secret. |
| `NEXT_PUBLIC_MEDIA_ORIGIN` | `apps/admin/src/security-headers.mjs` | yes | Portal build: the same address as `R2_PUBLIC_URL` (a bare https origin), allowed in the portal's Content-Security-Policy for pictures only. Readable by browsers; not a secret. |
| `TAYARAK_API_ORIGIN` | `apps/admin/next.config.mjs` | **no** | Where the portal forwards `/api` requests (server side). |

## Apps (Flutter `--dart-define`)

Fixed when the app is built, and readable by anyone who has the app.

| Setting | Read in | In `.env.example` | What it does |
|---|---|---|---|
| `ALLOW_LOCAL_API` | `packages/tayarak_api/lib/tayarak_api.dart` | **no** | Dart define: lets a debug build talk to an `http://` API on this computer. Never in a release build. |
| `ALLOW_OPEN_IN_MAPS` | `apps/rider/lib/connected_rider.dart` | **no** | Dart define: shows «وجّهني» on the Rider's trip card, which opens the next stop in the phone's maps app. |
| `API_BASE_URL` | `packages/tayarak_api/lib/basemap.dart` | **no** | Dart define: the API the apps talk to (default `http://127.0.0.1:3001/api/`). |
| `APP_VERSION` | `apps/customer/lib/main.dart`, `apps/rider/lib/main.dart` | **no** | Dart define: the version shown in the apps and sent with crash reports. |
| `CAPTURE_DIR` | `apps/customer/test/tour.dart`, `apps/rider/test/tour.dart`, `packages/tayarak_api/test/tour.dart` | **no** | Test define only: the screen tour writes one picture per screen into this folder (UI_SCREEN_INVENTORY.md). Never in an app build. |
| `CRASH_REPORTS` | `packages/tayarak_api/lib/crash_reports.dart` | **no** | Dart define: `true` sends scrubbed crash reports to the API (`/api/client-errors`). |
| `FIREBASE_API_KEY` | `packages/tayarak_api/lib/push.dart` | **no** | Dart define: with the three below, turns on push for this build (PUSH.md). From the app's `google-services.json` through `scripts/firebase-defines.mjs`. |
| `FIREBASE_APP_ID` | `packages/tayarak_api/lib/push.dart` | **no** | Dart define: the Firebase Android app ID of this app (`com.tayarak.customer` or `com.tayarak.rider`). |
| `FIREBASE_PROJECT_ID` | `packages/tayarak_api/lib/push.dart` | **no** | Dart define: the Firebase project ID (the same as the server's `FCM_PROJECT_ID`). |
| `FIREBASE_SENDER_ID` | `packages/tayarak_api/lib/push.dart` | **no** | Dart define: the Firebase project number. |
| `LEGAL_BASE_URL` | `apps/customer/lib/legal_links.dart`, `apps/rider/lib/legal_links.dart` | **no** | Dart define: where the terms and privacy pages are opened from. |
| `MAP_PROVIDER` | `packages/tayarak_api/lib/basemap.dart` | **no** | Dart define: `protomaps` draws the Protomaps basemap through the API (MAPS.md). |
| `MAP_TILE_URL` | `packages/tayarak_api/lib/basemap.dart` | **no** | Dart define: the owner's own raster tile server (`https://…`), used when `MAP_PROVIDER` is not set. |
| `GOOGLE_PREVIEW` | `packages/tayarak_api/lib/google_account.dart` | **no** | Dart define for a web build on this computer only: shows the Google button to look at the page; pressing it says that it needs an Android phone. It does nothing in the Android apps. |
| `SIMULATED_POSITION` | `apps/rider/lib/connected_rider.dart` | **no** | Dart define: offline demo build only; the Rider app sends a fixed synthetic position instead of GPS. |
| `DEMO_MAP_ORIGIN` | `apps/api/scripts/owned-finance-lab.mjs`, `packages/tayarak_api/lib/customer_quote.dart` | **no** | Local demo videos only: `lat,lng` that every synthetic lab and app point is moved to (default `27,31`). Lab setting and Dart define. |
| `DEMO_OSRM_URL` | `apps/api/scripts/owned-finance-lab.mjs` | **no** | Local demo videos only: an OSRM server that draws the road line in the lab. Times, prices and dispatch stay synthetic and marked mock; `ROUTES_PROVIDER` stays `disabled`. |
| `DEMO_EXTERNAL_POSITION` | `apps/rider/lib/connected_rider.dart` | **no** | Dart define, local demo videos only: the Rider app stops sending its fixed synthetic position so a local script can move the synthetic Rider. |

## Listed in `.env.example` but not read by any code

| Setting | Why it is listed |
|---|---|
| `REDIS_URL` | `docker-compose.yml` starts Redis for local use, but no code uses it yet. Not needed for the demo. |
| `PAYMENT_PROVIDER_SECRET` | A commented placeholder. No payment provider is integrated, and none may be without owner approval. |

## Test-only settings

`PHASE2_TEST_CHECKOUT` and `PROTOMAPS_TEST_ORIGIN` are refused or ignored unless `NODE_ENV=test` and an isolated test database are in use. They are not in `.env.example` on purpose.
