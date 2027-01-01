# HTTP API contracts — Phases 1–3

Slice A2 adds [authorized route/geometry reads](ROUTE_GEOMETRY.md), disabled-by-default GraphHopper ordered geometry and privacy fences for stale/closed assignments. No schema or checkout/financial change.

Phase 3 backend quote, tariff/policy, rider consent/capacity, hybrid offers and shared-route APIs are specified in [PHASE3.md](PHASE3.md). GraphHopper integration is adapter/protocol tested with mocks, not verified live. Default routing/dispatch remain disabled and live ordering remains 503; no Phase 4 money operation is enabled.

Phase 2 catalog/cart/order/cancellation endpoints and DTOs are documented in [PHASE2.md](PHASE2.md). Sizes and add-ons (F11.2c: `GET/PUT /api/products/:id/options`, `optionGroups` on product reads, `optionIds` on `PUT /api/cart/items/:productId`, `options`/`optionsProblem` on cart lines, `optionsSnapshot` on order lines) are documented in [production/VARIANTS.md](production/VARIANTS.md). Live checkout remains 503 until Phase 3 validated quotes; sandbox order creation is restricted to explicit test mode and a dedicated test database. Order reads now include `version`, `isSandbox`, cancellation summaries and `deliveryQuote: null` / `finalCheckoutAvailable: false`; an unquoted default zero fee is not presented as a delivery price. Vendor-order reads include `version` for optimistic preparation updates.

Paginated discovery is implemented as `GET /api/orders` (owning customers / region-authorized admins) and `GET /api/vendor-orders` (branch-assigned merchants / region-authorized admins), with default `limit=20` (max 100), status filtering and newest-first timestamp/ID cursors. Responses are `{ items, pageInfo: { limit, hasMore, nextCursor } }`. Master history returns safe summaries; incoming vendor orders return only the permitted branch's item snapshots and operational parent status/cancellation flag. No customer contact/destination or sibling vendor data is expanded. See `PHASE2.md` for exact response fields, role rules and cursor behavior. Live checkout remains disabled.

## Implemented
- `GET /api/health` -> `{ "status":"ok", "service":"tayarak-api" }` (process liveness only)
- `GET /api/ready` -> `{ "status":"ready", "database":"up" }`; public; 503 if a migrated DB table is unavailable.
- `POST /api/auth/login` -> 200 `{ accessToken, tokenType: "Bearer", expiresAt }`; public, body `{ phone, password }`; E.164 phone and 8–128 character password (a new password: 8 for customers and Riders, 15 for every other role). 401 uses the same response for unknown phone, incorrect password or inactive account. 10 attempts/minute per direct IP, then 429. Optional `role` (`CUSTOMER` or `RIDER`) says which app asks and `keepSignedIn` asks for a refresh token; other unexpected fields return 400. The 401 carries its own message when the password is right for an account on the other side: `This account belongs to the other app` (this side has none on the number) or `This password opens your account in the other app` (it has one). A phone sent as `+20010…` is read as `+2010…` on every route, and in the staff searches.
- `GET /api/auth/google/options` -> `{ enabled, clientId }`; public. `POST /api/auth/google` body `{ idToken, role, keepSignedIn? }` -> 200 `{ next: "SIGNED_IN", accessToken, … }`, `{ next: "SIGN_UP", ticket, expiresAt, email, name }` (the ticket goes to `/api/auth/customer/sign-up` or `/api/auth/rider/sign-up`, where `password` may then be left out) or `{ next: "EMAIL_CODE", email }`: then `POST /api/auth/google/code` body `{ idToken, role }` -> the same as the other email codes, and `POST /api/auth/google/verify` body `{ challengeId, code, keepSignedIn? }` -> `SIGNED_IN` or `SIGN_UP` as above. 401 token refused, 403 closed account, 409 shop or staff address, 503 off. docs/production/GOOGLE_SIGN_IN.md.
- `POST /api/auth/email/recovery` body `{ ticket, password, role }` -> 204; with `signIn: true` -> 200, a session and the account's `phone`.
- `POST /api/auth/password`, `/api/auth/phone/code` and `/api/auth/account/deletion` take `googleToken` instead of the current password from an account that Google opens.
- `GET /api/auth/me` -> `{ id, phone, displayName, role }`; current authenticated identity only.
- `POST /api/auth/logout` -> 204; revokes current session.
- `GET /api/regions` -> array of region summaries, up to 1000. Customers see active service regions; staff see explicit region grants, merchants see regions of their granted branches; SUPER_ADMIN sees all. No phone/GPS/customer data.
- `POST /api/regions` -> 201; SUPER_ADMIN only; body `{ name, slug, reason }`; slug is lowercase letters/digits separated by hyphens.
- `GET /api/vendors?regionId=...&cursor=...` -> array of vendors and authorized branches; ADMIN sees granted regions, MERCHANT sees assigned branches, SUPER_ADMIN sees all. Each branch carries `openNow` (its switch, its hours and its closures together) and `nextOpensAt`. Other roles receive 403. Sorted by ascending ID; up to 50 vendors; use the final ID as the next cursor. A filter never widens authorization.
- `POST /api/vendors` -> 201; ADMIN for a granted region or SUPER_ADMIN; body example below. Creates a vendor plus its initial branch transactionally. Region admins do not modify a shared vendor's global name/category/active state.
- `POST /api/vendors/:id/branches` -> 201; body `{ branch, reason }` with branch shape below. Region admins need both an already accessible vendor and a grant for the destination region; SUPER_ADMIN can attach across regions.
- `GET /api/branches/:id` -> branch fields; ADMIN granted region, MERCHANT explicitly assigned branch, or SUPER_ADMIN.
- `PATCH /api/branches/:id` -> updated branch; ADMIN granted region or SUPER_ADMIN. Body contains one or more of `{ label, addressText, isActive, latitude + longitude }` plus required `reason`. Does not accept vendor/region reassignment or grants. `latitude` and `longitude` go together; 409 outside the region's boundary.
- `PATCH /api/branches/:id/place` -> `{ latitude, longitude }` put by the shop itself; MERCHANT explicitly assigned to the branch. Requires `Idempotency-Key`. 409 outside the region's boundary, and while the branch has open orders. Audited as `BRANCH_PLACE_SET` with the old and the new place.
- `GET /api/regions/:id/covers?lat&lng` -> `{ inside }`; staff of the region, and a MERCHANT with a branch in it. 60 requests a minute.
- `GET /api/orders/:id` -> master summary and all vendor suborder/item snapshots. CUSTOMER owns the master order; ADMIN needs the order's region grant; SUPER_ADMIN has global access. All other roles, including MERCHANT, receive 403. Does not expose customer identity, exact location, token hashes or internal idempotency keys.
- Parcel delivery (`/api/parcels/...`): availability (with the sending rules), quote, place (with the accepted rules' `policyVersion`), list, read, cancel, report a problem within 72 hours with optional photos; the Rider's optional photo at each step, pickup, refusal before pickup, delivery with the four-digit code, failed delivery and return with the return fee; staff list and code unlock. Off unless `PARCEL_REGIONS` names the region. Paths, roles and errors (422 wrong code with `attemptsLeft`, 423 locked code) are in [production/PARCELS.md](production/PARCELS.md).
- `GET /api/vendor-orders/:id` -> branch suborder/item snapshots. MERCHANT needs that branch grant; ADMIN needs that branch's region; SUPER_ADMIN has global access. No parent master order, customer information, other branch information or financial transfers are included.
- **1.0.0 QA additions (12 December 2026).** `GET /api/live/customer/orders` items carry `canCancel` and `canRequestCancellation` (false once delivered, disputed, cancelled or being cancelled), `receiptAnswer` (`CONFIRMED` / `DISPUTED` / `null`) and `receivedConfirmedAt` (ISO time of the "I received my whole order" confirmation, else `null`); `toPayPiasters` is 0 for a cancelled order (also on `GET /api/orders/:id/substitutions`). `GET /api/orders` items and `GET /api/orders/:id` carry `canRequestCancellation`; `POST /api/orders/:id/cancellation-requests` answers 409 for a delivered or disputed real order (returns are the path). `POST /api/admin/dispatch/orders/:id/match` on a job waiting for staff (`ADMIN`, no open offer) restarts its automatic search (event `DISPATCH_RESTARTED` with the required `reason`; 409 while an offer is open); real and sandbox orders alike. `GET /api/admin/regions/:id/overview` `deliveredToday` counts real deliveries too. Funnel steps carry `aboveEarlier` and conversions never exceed 10000 bps. Details: production/LIVE_COD.md, DISPATCH_NOTIFICATIONS.md, production/METRICS.md.

```json
{
  "name": "<vendor name>",
  "category": "GROCERY",
  "branch": {
    "regionId": "<region id>",
    "label": "<branch name>",
    "addressText": "<branch address>",
    "latitude": 30.0,
    "longitude": 31.0
  },
  "reason": "<operator reason>"
}
```

Categories: RESTAURANT, PHARMACY, GROCERY, BAKERY, OTHER. Creating a vendor record does not enable regulated purchases. Coordinates must be finite JSON numbers within latitude ±90 / longitude ±180; coordinates are branch addresses, not road-distance inputs. Strings are bounded; unknown fields are rejected. No seeded store, region, phone or pricing data is implied by examples.

All implemented routes except health, readiness and login require `Authorization: Bearer <opaque token>`. Tokens expire after 8 hours; role, activation and object grants are loaded from DB on each request. SUPPORT/FINANCE have no master-order access until reviewed later-phase permissions exist. A RIDER login is not dispatch eligibility.

Region/vendor/branch mutations also require `Idempotency-Key` (8–128 letters/digits/underscore/hyphen), with required audit reason in the body. Receipts are scoped to the actor; the same operation/body/key returns the original resource and produces no second audit event. Reusing a key for different input returns 409. Mutations and audit/receipt records commit together under serializable isolation with bounded retries. Authorization is checked before reading successful receipts, so a revoked grant cannot replay a previous response. Keys are not shared between accounts.

Common errors: 400 invalid body/header, 401 absent/expired/revoked/forged session, 403 disallowed role, 404 absent object or inaccessible object in an allowed role, 409 conflict or exhausted concurrency retries. Anonymous callers cannot enumerate protected objects. Authentication and financial write APIs are separate; no public checkout is enabled in this phase.

## To implement gradually
- Product catalog now uses branch-specific routes described in `PHASE2.md`.
- `POST /api/quotes` (body: destination + vendor product selections + vehicle type; backend computes road distance; NEVER accept untrusted quote amount/distance)
- Live `POST /api/orders` awaits Phase 3 validated quotes; Phase 2 tests exercise its sandbox implementation.
- Cancellation requests and versioned vendor preparation are implemented as specified in `PHASE2.md`; physical/financial cancellation resolution remains later work.
- `POST /api/delivery-trips/:id/merchant-payments` (merchant acknowledgment)
- `POST /api/returns/:id/vendor-accept`, `POST /api/returns/:id/refunds` (finance authorization and proof)
- `PATCH /api/admin/riders/:id/status`, `GET /api/admin/riders/:id/summary`
- `GET /api/admin/riders/:id/settlements`, `POST /api/admin/settlements/:id/record-payment`

All mutations need authentication/authorization, validation, audit, concurrency handling, and idempotency. Exact DTO shapes and status codes should be added in the phase that implements each endpoint.
# Sandbox chat addition (B2a)

See [SCOPED_CHAT.md](SCOPED_CHAT.md) for `/api/orders/:orderId/chat/:channel` GET/POST and `/read`, access rules, paging, rate limits and production gates. This addition does not activate real messaging, payments or checkout.

## Sandbox finance read-only increment

C3a adds strictly gated region-scoped FINANCE/ADMIN/global SUPER_ADMIN arrangement and journal GET routes; selected DTOs, cursors, hold semantics and flags are documented in [SANDBOX_FINANCE_READS.md](SANDBOX_FINANCE_READS.md). No financial write or actual verification API is enabled.

C3b adds owner-only sandbox funding snapshot/proposal at `GET/POST /api/vendor-orders/:id/funding-arrangement`, requiring fixed terms/rail, explicit consent, current amount/order version and actor-key replay. It records no funds and requires an extra off-by-default test write gate. See [SANDBOX_FUNDING_CONSENT.md](SANDBOX_FUNDING_CONSENT.md).

C3c adds scoped sandbox claim list/submit and versioned review without financial effect. Evidence/identities are not returned, and claims cannot be verified by these routes. See [SANDBOX_FUNDING_CLAIMS.md](SANDBOX_FUNDING_CLAIMS.md).

C3e adds server-formatted Africa/Cairo claim timestamps and the connected sandbox customer consent/claim/withdraw screen; see [CUSTOMER_FUNDING_CLIENT.md](CUSTOMER_FUNDING_CLIENT.md). No payment verification route is added.

C3f adds RIDER-only accepted-work funding metadata at `GET /api/finance/rider/arrangements`, current-scope cursors and caller-specific `canWithdraw` hints. No financial instruction/verification is provided. See [RIDER_FUNDING_CLIENT.md](RIDER_FUNDING_CLIENT.md).

## Sandbox direct-claim acknowledgement/confirmation

C3g2 adds POST /api/finance/claims/:id/acknowledgement for the current independent branch merchant and POST /api/finance/claims/:id/sandbox-confirmation for current scoped finance/admin. No public webhook or real transfer. Exact bodies/gates, atomic ledger/event linkage, replay, privacy, version/cancellation/hold rules and migration11: [SANDBOX_DIRECT_CONFIRMATION.md](SANDBOX_DIRECT_CONFIRMATION.md). Other directions remain unverified-only.

## Sandbox rider advance/recovery confirmation

C3g3 extends acknowledgement to the exact current RIDER payee for CUSTOMER_TO_RIDER and merchant payees for RIDER_TO_MERCHANT. Signed RIDER party IDs are Rider profile IDs, independently bound to the authenticated current user/accepted assignment. Counterparty authority, cash reservations, replay, funded-assignment protection and migrations12–14: [SANDBOX_RIDER_CONFIRMATION.md](SANDBOX_RIDER_CONFIRMATION.md). Other platform paths remain pending. No live transfer or custody completion.

## Sandbox platform collection

C3g4 extends existing acknowledgement/confirmation routes to CUSTOMER_TO_PLATFORM with separate current finance actors, exact signed synthetic platform identity and an independent goods-collection cap. Verified sandbox receipts remain PLATFORM goods liabilities; no outgoing instruction or automatic payout. Projection claimWorkflow is CANONICAL_SANDBOX_INCOMING_ONLY. Details/migration15/rollback: [SANDBOX_PLATFORM_COLLECTION.md](SANDBOX_PLATFORM_COLLECTION.md).

## Sandbox outgoing instruction reservations

C3g5 adds scoped finance GET/POST /api/finance/arrangements/:id/instructions and POST /api/finance/instructions/:id/review. These reserve canonical funds for a server-derived beneficiary and independently review an immutable proposal; executable and verifiedFunds remain false. No transfer/journal/provider execution. Exact bodies, expiry/replay/authority/rollback constraints and migrations16–18: [SANDBOX_OUTGOING_INSTRUCTIONS.md](SANDBOX_OUTGOING_INSTRUCTIONS.md).

## Sandbox mock-attempt control

C3g6a adds POST /api/finance/instructions/:id/start-attempt with current independent approval, explicit acknowledgement and actor-key replay. It creates one immutable logical attempt/permanent hold, never a provider request or money posting. Outgoing flag defaults false; DTOs expose providerRequestSent/executable/verifiedFunds=false. Separate signed observation protocol is internal/stateless. Details/migration19: [SANDBOX_OUTGOING_ATTEMPTS.md](SANDBOX_OUTGOING_ATTEMPTS.md).
# C3g6b1/b2 outgoing observation capture and outcomes (sandbox only)

`POST /api/finance/attempts/:id/observations`: current regional FINANCE/ADMIN/SUPER_ADMIN, outgoing/read/write/test/mock gates, Idempotency-Key, exactly `{eventBody:string,signature:string}`. The body string must follow the exact signed outgoing protocol and match the immutable server attempt/nonce/instruction/beneficiary/amount. No payload signing or provider request is exposed. Current scope precedes committed-key replay. New evidence has a five-minute freshness window and at most 30-second future/pre-attempt skew. Duplicate identical event returns the original public observation; substituted evidence is409. Invalid evidence400, foreign region404, forbidden role403, disabled503, abuse429. Per-actor/attempt limit20/minute; exact committed replay remains available under current authority.

`GET /api/finance/attempts/:id/observations?before=...`: current scoped finance read authority; twenty stable time/ID entries, same-attempt cursor, aggregate outcomes across immutable history, fresh post-snapshot permission check. Public entry fields: id, outcome, occurredAt, recordedAt, isSandbox:true, verifiedFunds:false, financialPosting:false. Current reservationReleased belongs to the read summary, not a historical command receipt. No nonce, signature, raw evidence, digest, event reference or private actor/account fields. Both routes use no-store.

Instruction list entries add observationSummary (count, aggregate observedOutcome and current reservationReleased). Each new observation atomically links the next positive instruction version to the all-evidence outcome. UNKNOWN/success/conflict/legacy unlinked observations hold balances and spending; only definitive no-funds evidence plus its matching durable REJECTED_NO_FUNDS_MOVED state releases that control reservation. A late contradictory success is retained and blocks new starts. No outgoing ledger posting or actual refund exists. Hold reasons OUTGOING_OBSERVATION_UNRECONCILED/CONFLICTING_OUTGOING_PROOFS remain distinct from COMPENSATION_UNRECONCILED. Current maker revocation, cancellation or original pre-start expiry do not discard an authenticated result from an already valid attempt. See [capture protocol](SANDBOX_OUTGOING_OBSERVATIONS.md) and [durable states/migration21/continuation](SANDBOX_OUTGOING_OUTCOMES.md).

C3g6b3: authenticated, correctly bound changed evidence for a globally existing outgoing event ID is now retained in immutable quarantine rather than discarded409. HTTP201 returns accepted:false/quarantined:true and opaque quarantine ID/recording time, with sandbox/no-posting/no-verified-funds markers. Normal canonical results return accepted:true/quarantined:false. No foreign reference/identity is disclosed. The current incoming regional actor may capture the signed integrity conflict without gaining original-region read permission; every implicated attempt is held by the SQL reducer. Summary conflictingEvidenceCount and effective HELD_PROVIDER_CONFLICT prevent previous no-funds release, new starts, arithmetic correction or later evidence from clearing the quarantine. Original immutable event versions are preserved. See [quarantine contract/migration22/continuation](SANDBOX_OUTGOING_QUARANTINE.md). No quarantine-clear API or actual provider sending exists.

C3g6c1 beneficiary metadata: GET `/api/finance/beneficiary/attempts` lists 20 original beneficiary attempts with stable scoped before cursor. MERCHANT must provide an own vendorOrderId/current branch grant; RIDER must omit that selector and owns the original canonically advancing profile, including closed/offline/suspended work. GET `.../:id` reads exact current scope. POST `.../:id/acknowledgement` requires outgoing gates/Idempotency-Key and exactly `{expectedVersion,amountPiasters,acknowledge:true}`, matching immutable EGP amount/current unconflicted PROVIDER_CONFIRMED state. The server binds a stored canonical success proof. Current beneficiary must differ from historical customer/maker/approver/starter/all observation recorders. Read role/scope is freshly rechecked after snapshots. Immutable acknowledgement/audit/command receipt changes no money or Rider cash and does not clear the hold. Finance instruction metadata adds beneficiaryAcknowledged/time. No private provider/actor/customer/location identity is exposed. [Full contract, migrations23–24, rollback and continuation](SANDBOX_BENEFICIARY_ACKNOWLEDGEMENTS.md); clients/final posting remain pending.

C3g6c2 connects explicit merchant/Rider receipt/history controls. Beneficiary row metadata additionally returns merchantLabel (authorized origin business/branch), createdAtCairo and nullable acknowledgedAtCairo; acknowledgement responses also include acknowledgedAtCairo. UTC instants remain canonical. These labels add no customer/actor/order/bank/location identity or money authority. Immutable typed/native and actor/target-bound memory-only web clients validate sandbox/flow/EGP/integer/state/acknowledgement/time/page markers, require explicit consent, retry one exact uncertain command and clear private data on denial/identity change. No receipt action is shown for unknown/held/no-funds/already acknowledged results. [Client contract and verification](BENEFICIARY_RECEIPT_CLIENTS.md); canonical posting still pending.

C3g6c3a adds GET `/api/finance/attempts/:id/posting-assessment` for current scoped finance readers. It returns exact immutable amount/beneficiary metadata, all-evidence state/version, a UTC snapshot time, prerequisite reasons and conservative canonical principal/reservation aggregates. Current independent beneficiary acknowledgement, proof binding and a reader independent of customer/receipt/observation actors are evaluated. Unknown query fields are rejected; current authority is freshly checked after the snapshot. It needs only the sandbox read gate and changes no history, counters, reservations, receipts, money or cash. `prerequisitesSatisfied` is diagnostic; `canPost`, `outgoingPostingImplemented`, `financialPosting`, `verifiedFunds` and `providerRequestSent` remain false. [Full assessment contract and continuation](SANDBOX_OUTGOING_POSTING_ASSESSMENT.md). Final canonical outgoing posting remains pending.

C3g6c3b now implements POST `/api/finance/attempts/:id/sandbox-completion` with outgoing gates, current independent scoped finance, Idempotency-Key and exactly `{expectedVersion,acknowledge:true}`. Server records alone supply amount/beneficiary/proof; same transaction creates the exact provider transfer, balanced journal, immutable final receipt, linked EXECUTED event and audit. Response verifiedFunds/financialPosting=true applies only to sandbox accounting; isSandbox=true/providerRequestSent=false. Clean completed outflows count once in canonical budgets/original-Rider historical recovery. Late benign observations preserve EXECUTED; contradictory evidence/quarantine holds balances/capacity while retaining every posted fact. Read-only assessment now reports outgoingPostingImplemented=true and ALREADY_POSTED, but canPost/financialPosting/verifiedFunds remainfalse. Beneficiary clients recognize only consistent acknowledged EXECUTED history and cannot acknowledge twice. Finance reads advertise outgoingExecution=CANONICAL_SIGNED_MOCK_POSTING_ONLY; financiallyComplete remainsfalse/feeSettlement=NOT_IMPLEMENTED. [Exact contract, migrations27–28, concurrency/cash policy, rollback and remaining work](SANDBOX_CANONICAL_OUTGOING_POSTING.md). No actual sender/provider transfer exists.

C3g6c4 adds `completionEnabled:boolean` to the read-only posting assessment, derived from existing outgoing/test/read/write/mock/key gates. It is a UI hint; `canPost`, `verifiedFunds`, `financialPosting` and `providerRequestSent` remainfalse on reads. Connected finance controls require current satisfied prerequisites, enabled hint and explicit independent consent; one frozen actor/role/attempt-bound command retries exactly after uncertainty. Known committed results are cleared before refreshing, and current held/already-posted results prevent a new command. No amount/beneficiary override or automatic provider request. [Client behavior/privacy/verification and remaining scope](FINANCE_COMPLETION_CLIENT.md).

C5a adds scoped finance GET/POST `/api/finance/arrangements/:id/review-history`. GET returns20 versioned structured review events/current server-derived exception reason with fresh post-snapshot authority. POST requires sandbox read/write/test gates, Idempotency-Key and exactly `{expectedVersion,state,acknowledge:true}`; initial OPENED, later investigation/evidence/business-review states, independent REVIEWED_STILL_HELD,20 successful actor/arrangement events/hour and immutable SQL/current-reason/version/transaction guards. No private actor/proof/locations, free text, amounts or reason override. `financialEffect=false`/`holdReleased=false` describe this metadata action, not a financial resolution. Historical case state is separate from current canonical money facts; case records never authorize/block posting or release holds. [Full contract, migration29/rollback/tests and unresolved policy boundaries](SANDBOX_FINANCE_EXCEPTION_REVIEWS.md).

C5b connects the scoped finance review panel. Current GET additionally echoes id, latestVersion/latestState/latestReason on all pages, reviewEnabled and actor-specific allowedStates. These hints carry no money authority. POST now requires exactly `{expectedVersion,expectedReason,state,acknowledge:true}`; the loaded expectedReason must equal the server's current factual category under the fence, or409 with no key/record consumed, even if the case version is unchanged. POST receipts echo target id/reason. Exact already-committed historical three-field requests remain replayable under current gates/scope before stricter parsing, without creating a new event; new unbound-reason writes are400. Clients use frozen exact retry, strict no-effect/target/version/category/page validation, fresh consent and identity/disposal privacy fences; changing snapshots during pagination require refresh. No schema or live-provider changes. [Contract tightening, UI behavior, tests and remaining scope](FINANCE_EXCEPTION_REVIEW_CLIENT.md).

D1a adds current-customer no-store GET `/api/customer/sandbox-journey/capabilities` and POST `.../quotes`. Preview requires explicit test-only preview flag, `_test` database, NODE_ENV=test and disabled live routing with injected synthetic roads; configured live routing is rejected and checkoutEnabled staysfalse. POST uses existing strict quote inputs with location consent, no client price/distance fields; a distinct command namespace prevents ordinary quote-key reuse. Quote results add currency=EGP, branch/suborder vendorCount, checked server grandTotalPiasters and isSandbox matching isMock. Current active customer is checked before replay, after provider inside the transaction, after response and at binding. Grand-total overflow is rejected without persistence. [Full flags/contract/reproduction/tests/rollback/remaining work](CUSTOMER_SANDBOX_QUOTE_CONTRACT.md). No order, stock/financial mutation, GPS or real provider/payment is created by this preview route.

D2a retains the existing test-only raw POST `/api/orders` contract/gates while adding current active customer checks before entry, inside stock/cart/order mutation, and before publishing any new or historical replay result. Revocation before writes403/no key or stock change; revocation after a legitimate commit withholds the private response without erasing history, and later authorized exact retry returns the same order. Responses are no-store. [Reproduction, three PostgreSQL/HTTP cases and remaining synthetic-checkout prerequisites](SANDBOX_CHECKOUT_AUTHORITY.md). Customer preview purchase confirmation and all real checkout/funds/sending stay disabled.

D2c adds current-customer no-store GET `customer/sandbox-journey/checkout-review?quoteId=...` and POST `.../checkout`, restricted to the explicit nonce-owned finance schema/test/preview/write context and a new false-default checkout flag. POST requires exact cart/quote/review marker/existing funding terms/consent and all branch goods direction/rail/expected-principal choices. Server quote/products alone supply money/destination. One transaction creates order/stock/cart changes and all existing immutable per-branch funding intents/consents, with no transfer/journal/provider request. Exact isolated command namespace/replay, current authority/context before receipt, unlimited branches and full rollback enforced. Existing raw test-only checkout remains separate; Flutter real purchase remains disabled. [Full contract, ten real behavior cases, assumptions/rollback/remaining work](QUOTE_BOUND_SANDBOX_CHECKOUT.md).

D2d adds `sandboxCheckoutEnabled:boolean` to preview capabilities, derived only from current owned-schema checkout/write/test/nonce gates for a nonempty configured cart; current active customer is rechecked after this asynchronous hint. `checkoutEnabled` remainsfalse for real purchase. Older missing hints defaultfalse in the typed SDK. Connected RTL client reviews exact quote/all branch directions/rails/goods and requires explicit simulated-order consent; deep-frozen pending commands survive uncertain transport/5xx/503/malformed success, and strict linked receipts cannot mark real payment or revive after login/API/quote/disposal change. [Client contract, actual compiled browser captures,371 tests and remaining scope](CUSTOMER_SANDBOX_CHECKOUT_CLIENT.md).

### Private sandbox pickup snapshot (D3b)

GET `/api/rider/orders/:id/sandbox-pickup-readiness` is no-store, current assigned Rider only, and requires finance test gates plus explicit `SANDBOX_PICKUP_READS_ENABLED=true`. Returns consistent canonical per-vendor merchant principal/holds, order/route versions and UTC snapshot time with pickupEnabled/physicalCustodyRecorded/financiallyComplete all false. No customer destination/GPS, raw proof or receipt data. Final current role/profile/assignment/region read fences publication. No custody mutation or financial verification from claims. Exact scope, conservative acceptance history and rollback: [SANDBOX_PICKUP_READS.md](SANDBOX_PICKUP_READS.md).

D3e introduces immutable merchant-declaration storage. D3f adds current-branch MERCHANT-only no-store GET/POST `/api/vendor-orders/:id/sandbox-custody-declaration`, default disabled and restricted to the nonce-owned synthetic finance schema. POST accepts only protocol/version snapshots and explicit confirmation; every binding is server-derived and the existing canonical funding/storage guards remain authoritative. Actor-scoped exact idempotent retries survive uncertain committed responses. No Rider acknowledgement, physical pickup, route progress or money movement is enabled. [HTTP contract, gates, privacy and rollback](SANDBOX_CUSTODY_DECLARATIONS.md); [unchanged storage/migrations](SANDBOX_CUSTODY_STORAGE.md).

D3h preserves PATCH `/api/vendor-orders/:id/status` body/idempotency/response shape and supports the existing unpicked preparation sequence during a sandbox master's PICKING_UP phase. It never performs pickup/delivery or regresses picked siblings/parent phases. Current active actor/branch/region/exact vendor-parent binding is checked before entry, locked inside mutation and rechecked once after new/replayed receipts; inconsistent master/branch regions or rebinding are404. Responses are no-store. Cancellation, closed/delivery/dispute/live orders and invalid/stale transitions remain held. A postcommit scope closure withholds the result without deleting its receipt; restored authority can retry the exact command. [Reproduction, guarantees, limits and tests](PARTIAL_PICKUP_PREPARATION.md).


D3i adds [owned synthetic independent Rider pickup storage](SANDBOX_PICKUP_ACK_STORAGE.md) with immutable v2 event and atomic vendor/master/remaining-route/Rider effects. All canonical funding, exact original independent actors/accepted assignment, current versions, complete shared cargo and cancellation/history gates remain. Forward32/33 are additive; no ACK HTTP command or ordinary/public pickup is enabled. Legacy v1 Rider readiness returns409 after final current scope if ACK history exists, instead of false no-custody flags. Scoped command/history/client integration is next; actual returns/refunds/delivery/settlements and launch review remain pending.


D3j adds GET `/api/rider/vendor-orders/:id/sandbox-custody`, default-off `SANDBOX_CUSTODY_HISTORY_ENABLED`, nonce-owned synthetic original accepted Rider only/no-store. Minimal validated EMPTY/DECLARED/ACKNOWLEDGED history accurately reports synthetic custody, with final current scope/exact binding/actual state fences. No raw peer/location/proof/route payloads, provider request, write or ACK command. [Exact response/gates/privacy/rollback and evidence](SANDBOX_CUSTODY_HISTORY.md).


D3k adds default-off owned original-Rider GET/POST `/api/rider/vendor-orders/:id/sandbox-pickup-acknowledgement`, strict versioned explicit confirmation/exact key, native fresh server mock progress and independent locked atomic pickup. Requires history/finance gates and `ROUTES_PROVIDER=disabled`; no paid provider or live custody/money. [Scope/body/uncertainty/rollback/evidence](SANDBOX_PICKUP_ACK_API.md).


D3l adds no-store/default-off GET `/api/vendor-orders/:id/sandbox-custody` for an active Merchant with the exact current branch grant, using the existing nonce-owned history flag. Minimal historical chain/current publication/privacy fences; fixed Rider-only history/ACK routes unchanged. No POST/action/money/provider/schema change. [Scope/colleague versus original actor/rollback/tests](SANDBOX_MERCHANT_CUSTODY_HISTORY.md).

## Order anything (اطلب أي حاجة)

Off unless the region is in `ANYTHING_ORDERS_REGIONS` (503 otherwise). Every write needs `Idempotency-Key`. Money is whole piasters. Rules: [production/ANYTHING_ORDERS.md](production/ANYTHING_ORDERS.md).

| Method and path | Who | What |
|---|---|---|
| `GET /api/anything/regions/:id/status` | signed in | `available`, `paused`, `pinRequired`, `maxGoodsPiasters`, priced `vehicles`, and `onlineVehicles`: those with a Rider online now |
| `POST /api/anything/quotes` | customer | `regionId`, `items[{text, qty}]` (1–30), `storeName?`, `storeLat?`/`storeLng?`, `notes?`, destination, `vehicleType`, `maxGoodsPiasters`, `locationConsent: true` → a QUOTED request with the fixed fee. 422 names forbidden goods. |
| `POST /api/anything/orders/:id/confirm` | customer | `expectedVersion`, `restrictedConsent: true` → OPEN |
| `GET /api/anything/orders`, `GET /api/anything/orders/:id` | customer (own), Rider (held, or OPEN of its region and vehicle), regional staff | The request; staff also get its history |
| `GET /api/anything/orders/:id/receipt-image` | customer, holding Rider, regional staff | The receipt JPEG |
| `POST /api/anything/orders/:id/cancel` | customer (until purchase; after it a support request), regional staff | `reason` |
| `POST /api/anything/orders/:id/budget` | customer | `approve` on the Rider's request to spend more |
| `POST /api/anything/orders/:id/receipt` | customer | `answer` CONFIRMED or DISPUTED (with `note`) after delivery |
| `POST /api/anything/orders/:id/assign` | region admin | `riderId`, `reason`, `expectedVersion` on an OPEN request |
| `GET /api/anything/rider/board` | Rider | `reason` (CLOSED, OFFLINE or null), `mine`, `open` (nearest first): only requests this Rider could take now |
| `POST /api/anything/rider/orders/:id/accept` | Rider | `expectedVersion`; first wins |
| `POST /api/anything/rider/orders/:id/decline` | Rider | An OPEN request leaves this Rider's own list and notices; answers `{id, declined: true}`, also the second time |
| `POST /api/anything/rider/orders/:id/release` | Rider | `reason`; back to OPEN before buying |
| `POST /api/anything/rider/orders/:id/budget-request` | Rider | `amountPiasters` above the limit, `note?` |
| `POST /api/anything/rider/orders/:id/receipt-image` | Rider | Raw `image/jpeg` body, cleaned of EXIF/GPS → `imageId` |
| `POST /api/anything/rider/orders/:id/purchase` | Rider | `receiptPiasters` (≤ limit), `imageId`, `unavailableItems[]` → `ANYTHING_GOODS_PURCHASE` |
| `POST /api/anything/rider/orders/:id/delivery` | Rider | `goodsPiasters` = receipt, `feePiasters` = fee → collection, fee and commission rows |
| `POST /api/anything/rider/orders/:id/report` | Rider | `reason`; forbidden goods end the request before buying |
| `GET /api/anything/regions/:id/orders` | regional staff | `status?`; newest 100 |

## Customer home rows (roadmap F10.1)

See [DISCOVERY_AND_ADDRESSES.md](DISCOVERY_AND_ADDRESSES.md#home-rows). Code: `apps/api/src/commerce/home.ts`; migration `20261212700000_home_discovery`; tests `apps/api/test/home-discovery.test.mjs`.

| Route | Who | Body / answer |
|---|---|---|
| `GET /api/catalog/home?regionId` | CUSTOMER | `{ categories: [{id, name, nameEn, products}], featured: [Branch with openNow, nextOpensAt, vendor pictures, rating], offers: { enabled, items: [{id, code, kind, amountPiasters, percentBps, maxDiscountPiasters, minGoodsPiasters, endsAt, shop: {id, label, vendorName} \| null}] } }`. An unknown or closed region answers empty lists. `offers.enabled` is false and `items` empty while `PROMOTIONS_ACCOUNTING_APPROVED` is not `true` (D12). |
| `GET /api/catalog/categories/:id/products` | CUSTOMER | `{ category: {id, name, nameEn}, products: [{...the shop page's product fields, optionGroups, wasPricePiasters?, offerEndsAt?, branch}] }`, at most 60, open shops first, then the lowest price a customer can pay. 404 for a category taken down or of a closed region. |
| `GET /api/admin/regions/:id/product-categories` | ADMIN of the region, SUPER_ADMIN | `{ categories: [{id, nameAr, nameEn, sections, sortOrder, version, products, createdAt}], sections: [{form, example, products, categoryId}] }` |
| `POST /api/admin/regions/:id/product-categories` | same; `Idempotency-Key` | `{nameAr (2–30), nameEn (2–30), sections: string[1–20] (each ≤ 60), sortOrder? 0–99}` → 201. 409: name taken (compared in search form) or 30 categories. Audit `CATEGORY_CREATED`. |
| `PATCH /api/product-categories/:id` | same | the same fields + `expectedVersion`; 409 on a stale version or a taken name. Audit `CATEGORY_UPDATED`. |
| `DELETE /api/product-categories/:id` | same | `{reason}`; 409 when already down. Kept with who, when, why. Audit `CATEGORY_REMOVED`. |
| `GET /api/catalog/shop-kinds?regionId=` | CUSTOMER | `[{id, nameAr, nameEn, emoji}]`: added shop types with something to order; also `shopKinds` in `GET /api/catalog/home`. `GET /api/catalog/branches` takes `kind=<id>`. See [SHOP_KINDS.md](production/SHOP_KINDS.md). |
| `GET /api/admin/shop-kinds` | ADMIN, SUPER_ADMIN | `[{id, nameAr, nameEn, emoji, sortOrder, version, shops}]` |
| `POST /api/admin/shop-kinds` | SUPER_ADMIN; `Idempotency-Key` | `{nameAr (2–30), nameEn (2–30), emoji, sortOrder? 0–99}` → 201. 409: name taken or fixed, or 40 types. Audit `SHOP_KIND_CREATED`. |
| `PATCH /api/admin/shop-kinds/:id` | same | the same fields + `expectedVersion`. Audit `SHOP_KIND_UPDATED`. |
| `DELETE /api/admin/shop-kinds/:id` | same | `{reason}`; its shops go back to OTHER without a type. Audit `SHOP_KIND_REMOVED`. |
| `PATCH /api/vendors/:id/kind` | ADMIN of the region, SUPER_ADMIN | `{kindId\|null, expectedKindId\|null, reason}`; 409 unless the category is OTHER. `POST /api/vendors` takes `kindId` with OTHER. Audit `VENDOR_KIND_SET`. |
| `PATCH /api/branches/:id/sections` | same | `{name\|null, from \| productIds[1–500], reason}` → `{branchId, name, products}`. Audit `MENU_SECTION_SET`. |
| `GET /api/admin/regions/:id/featured-shops` | same | `[{id, branchId, shopName, sortOrder, endsAt, createdAt, ended, shown}]` |
| `POST /api/admin/regions/:id/featured-shops` | same; `Idempotency-Key` | `{branchId, sortOrder? 0–99, endsAt? (future ISO)}` → 201. 404: not an active, non-pharmacy shop of the region. 409: already featured or 12 featured. Audit `SHOP_FEATURED`. |
| `DELETE /api/featured-shops/:id` | same | `{reason}`; audit `SHOP_UNFEATURED`. |

## Commission page and shop commission (25 December 2026)

`/api/commission/*` is for the portal only; its routes, roles and bodies are in [production/SHOP_COMMISSION.md](production/SHOP_COMMISSION.md). The phone apps do not call it, and no answer to a customer or a Rider names a shop's percentage.
