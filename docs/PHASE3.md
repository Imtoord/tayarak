# Phase 3 — road pricing and hybrid shared-route dispatch

This phase implements backend controls, persisted pricing/dispatch state and reproducible integration tests. It does not build a dashboard or enable live customer ordering. No merchant payout, digital-payment verification, refund transfer or commission settlement is executable here. Phase 4 has not started.

## Implemented boundaries

- Order, VendorOrder and the existing financial DeliveryTrip model remain distinct. A new DispatchRoute belongs to one rider and contains multiple active DispatchAssignments, each pointing to a complete master order. A master order still has any number of independently tracked vendor suborders. Batching never deletes or silently omits a vendor.
- A customer chooses BICYCLE, MOTORCYCLE, TUKTUK or CAR for a quote. Server-side cart/product/branch data, a versioned tariff, vehicle policy and road matrix determine the result. A client cannot submit a trusted price, distance, commission, cash exposure, route sequence or rider assignment.
- Quotes and tariff versions are immutable in PostgreSQL. Bound order money/route/destination/deadline/consent and item cargo snapshots are also protected against updates. Status/readiness can evolve independently. New tariff versions do not reprice an already issued valid quote.
- Live `POST /api/orders` remains 503. The existing isolated-test checkout can accept a genuine server-issued `quoteId`; it revalidates owner/cart/version/fingerprint/expiry/policy/destination and stock transactionally. All created orders remain `isSandbox=true`. Quoted sandbox orders atomically enqueue a dispatch job; unquoted Phase 2 fixtures cannot enter Phase 3 dispatch.

## Road routing and optimization

`RoadProvider`/`RoadRouting` abstract a directed distance/duration matrix for a selected vehicle. The GraphHopper adapter sends origin/destination blocks with `[longitude, latitude]`, requests road distances/meters and duration/seconds, and assembles the full matrix. It follows the [official Matrix API contract](https://docs.graphhopper.com/openapi/matrices). No straight-line, fixed-price or guessed-speed fallback is implemented.

Missing/null/unreachable cells, invalid dimensions, negative/nonfinite values, nonzero diagonals, suspicious zero legs, stale metadata, HTTP errors and unsupported profiles fail closed. Meters/seconds round up to integers. Requests have a 5-second per-block timeout within a 15-second total provider budget. Matrix blocking handles provider waypoint limits without imposing a vendor-count cap; very large carts can still exceed the explicit resource/time budget and must retry or undergo operational review rather than lose stops.

The deterministic multi-start greedy heuristic evaluates possible first pickups for a quote and minimizes feasible elapsed time, with distance as a tie-breaker. A batch starts from the rider's fresh consented location and re-plans every outstanding pickup/dropoff, including waits. A delivery is eligible only after all of that master order's outstanding pickups. Already picked-up cargo starts on board. Every simulated stop checks weight, volume, readiness waits and delivery deadlines. This is a conservative heuristic, not a global-optimality claim; it can reject a feasible but undiscovered alternative.

Quote billing covers vendor stops to the customer's destination and excludes arbitrary rider repositioning. Delivery fee = max(minimum, base + started road kilometers × per-distance charge + extra pickup stops × stop charge). Commission uses integer basis points, floored to integer piasters, on the delivery fee only. Merchandise principal is a separate amount. Shared routing does not rewrite previously quoted fees/commissions.

## Configuration and safe setup

Use the existing database setup in `DATABASE.md`, then run `corepack pnpm db:generate`, `db:migrate` and `db:migrate:test`. The additive `20261121000200_pricing_hybrid_dispatch` migration adds policies, immutable quotes, consent/capacity state, jobs/offers/routes/assignments/events and nullable cargo/readiness snapshots. Legacy inventory, rider capacity, consent and operational readiness are not invented; unknown data blocks quoting/matching. Existing riders default offline. No prices or policy limits are seeded in development.

Normal `.env.example` defaults:

```text
ROUTES_PROVIDER=disabled
GRAPHHOPPER_VERIFIED_PROFILES={}
GRAPHHOPPER_MATRIX_BLOCK=25
DISPATCH_WORKER_ENABLED=false
LOGISTICS_DISPATCH_ENABLED=false
```

For an operator-controlled provider evaluation, select `ROUTES_PROVIDER=graphhopper`, supply `GRAPHHOPPER_API_KEY` outside Git and configure `GRAPHHOPPER_VERIFIED_PROFILES` as a JSON mapping from individually reviewed VehicleType values to legal, covered GraphHopper profile IDs. No default CAR profile is silently reused for MOTORCYCLE/TUKTUK/BICYCLE. A profile name/configuration flag is not evidence of geographical coverage, traffic/legal suitability or a verified live integration. The adapter was tested against mocked HTTP responses; no real credentialed provider request was run for this implementation.

`DISPATCH_WORKER_ENABLED=true` starts a five-second due-job/expiry/retention poller outside tests. Work is durable in PostgreSQL; job versions and locks prevent duplicate waves across workers. Tests disable that timer and use the region-scoped tick endpoint. A new single offer goes to the best safe candidate; after rejection/expiry, one small group of remaining candidates is offered; if the group fails, the job enters ADMIN assistance. Open/unexpired jobs do not block the due-job scan. Manual ADMIN offers also expire.

Non-sandbox dispatch additionally requires `LOGISTICS_DISPATCH_ENABLED=true` and a non-mock quoted order. These settings never activate live checkout. Before any operational rollout, verify the provider, service boundaries, inventory lifecycle, consent/retention, physical proof/custody, incident handling and deployment abuse controls listed below.

## API contracts and authorization

Authentication remains mandatory. Mutations use actor-scoped `Idempotency-Key` and strict body validation. Admin controls require ADMIN membership in the relevant region or explicit SUPER_ADMIN. Rider controls require a RIDER identity and its own Rider profile. MERCHANT can set readiness only for assigned branches; customers cannot set readiness or rider state. Financial/support roles have no implicit logistics permissions.

### Administrative configuration

- `GET /api/admin/regions/:regionId/logistics`: policy records and up to 100 tariff versions, with versions needed for edits.
- `PUT /api/admin/regions/:regionId/vehicles/:vehicleType/policy`: full policy replacement with `expectedVersion`, `reason`, `cargoClasses`, `incompatibleCargoPairs` and integer fields below. Initial expectedVersion=0; successful edits increment the version.
- `POST /api/admin/regions/:regionId/vehicles/:vehicleType/tariffs`: append a new version with `{ basePiasters, perStartedKmPiasters, extraPickupPiasters, minPiasters, commissionBps, reason }`. Never update an old tariff.
- `PUT /api/admin/riders`: `{ userId, regionId, vehicleType, status, capacityWeightGrams, capacityVolumeCm3, cargoClasses, maxOrdersOverride, cashLimitPiasters, expectedVersion, reason }`. The identity must be an active RIDER. Status is ACTIVE/INACTIVE/SUSPENDED; null override uses the vehicle limit. Moving a rider/vehicle/region with active assignments is prohibited. Changing limits preserves all existing assignments and blocks unsafe new ones.
- `GET /api/admin/riders?regionId=...`: scoped capacity/status/limits, active master-order count and current-location freshness. No customer destinations are included. Stale or unconsented coordinates are hidden.
- `POST /api/vendor-orders/:id/readiness`: `{ expectedVersion, readyAt, reason }`; records a bounded forecast and increments vendor/master versions under the parent lock. A cancellation freeze blocks updates. Branch-level `readyInSeconds` can be configured by region admins through the existing branch PATCH; quotes require a known forecast.

Policy fields: `maxOrders`, `maxWeightGrams`, `maxVolumeCm3`, `maxCashPiasters`, `maxDetourSeconds`, `maxDetourBps`, `maxReadyWaitSeconds`, `maxDeliverySeconds`, `offerTtlSeconds`, `groupSize`, `quoteTtlSeconds`, `locationMaxAgeSeconds`, `routeMaxAgeSeconds`. Quantities/dimensions/times are integers; group size is 1–10, quote/offer/freshness windows at most 300 seconds and detour basis points 0–10000. Cargo tags are explicit uppercase names; incompatibility pairs use `TAG_A:TAG_B`. Mixing such pairs is conservatively rejected for the whole batch even if a more elaborate segregated-cargo plan might be possible.

Product management now accepts nullable/unset legacy cargo metadata or explicit positive `weightGrams`, `volumeCm3` and a `cargoClass`. Unknown metadata prevents quoting. Merchant cargo/content changes withdraw approval; region/global admins review before sale. Order items snapshot per-unit cargo dimensions/class alongside name/quantity/prices. Pharmacy ordering remains disabled.

### Quotes and private order creation

- `POST /api/quotes`: `{ cartVersion, vehicleType, destinationText, destinationLat, destinationLng, locationConsent: true }`. Response includes quote ID/expiry, chosen vehicle, product principal, delivery fee, road meters/time, provider/profile, explicit `isMock` and `finalCheckoutAvailable:false`. Consent, approved cargo, inventory, acknowledged prices, active vendors/region and a current vehicle policy/tariff are required.
- Successful same-key retries replay the original quote without another provider call; a different body/key conflict is 409. Expired replayed quotes remain expired. There is a process-local 10-new-quotes/minute/customer cost guard; distributed abuse controls remain a deployment prerequisite.
- Quote expiry is bounded by both quote TTL and allowed route age. Snapshot fingerprints bind cart contents, approved prices/cargo and branch data. Order creation requires that exact cart/owner/destination and an unused, unexpired quote. Policy changes require a new quote; tariff changes alone honor the existing immutable snapshot until expiry.
- Sandbox `POST /api/orders` can add `quoteId` to its existing DTO. Both isolated test mode and the explicit Phase 2 test switch are still required. Caller-supplied prices/distances are rejected. Stock, item/cargo snapshots, quote binding, job enqueue, audit and cart consumption commit together. Legacy unquoted sandbox requests remain solely for regression tests and cannot dispatch.

### Rider and matching operations

- `POST /api/rider/availability`: `{ online, locationConsent }`. Only ACTIVE riders can go online. Going offline/revoking consent revokes outstanding offers; revocation also clears location immediately. Existing assignments are retained.
- `POST /api/rider/location`: `{ latitude, longitude }`; requires prior consent and uses server time. No coordinates are copied into audit messages or mutation receipts. The latest location replaces the previous one.
- `GET /api/rider/self`: own configuration, active master-order count, accepted route and open own offers. Offers disclose no customer destination/route before acceptance; an accepted rider may see the consented destinations needed for their assigned route.
- `POST /api/admin/dispatch/orders/:orderId/match`: `{ reason }`; starts/reviews the durable job and evaluates all currently online/active same-region/vehicle candidates. Ranking uses actual provider ETA including readiness waits, with route duration and rider ID as deterministic tie-breakers. It never ranks billable routes by straight-line distance.
- `POST /api/dispatch/offers/:offerId/accept`: `{}`; owning rider only. Re-plans against current active assignments, policy, location, readiness, cargo, cash and deadlines. Locks parent orders in sorted order and the rider; optimistic revisions and unique order assignment enforce a single winner and capacity even for simultaneous offers.
- `POST /api/dispatch/offers/:offerId/reject`: `{ reason }`; owning rider only. Rejection can trigger the next wave.
- `POST /api/admin/dispatch/jobs/:jobId/manual-assign`: `{ riderId, reason }`; creates an eligible rider's explicit acceptance offer, not a forced assignment. It cannot bypass capacity, route, consent, cash or custody checks. This also applies to additional orders.
- `GET /api/admin/dispatch/jobs?regionId=...`: up to 100 recent scoped jobs, offers and recent events, including failed matching/admin fallback. No full route/customer coordinates are exposed by this monitor.
- `POST /api/admin/dispatch/tick/:regionId`: explicit scoped expiry/matching pass for operator/test use. The enabled worker performs equivalent system passes; system events have no fabricated human actor.

Offers store absolute expiry; late acceptance/rejection cannot revive them. Every acceptance re-plans rather than trusting the earlier offer's route. A rider's effective order count is the override or vehicle default; actual weight/volume capacity is the minimum of policy and registered rider capacity. Pending offers are not assignments and do not silently reserve a slot. Existing deliveries' delay is measured against a fresh road baseline for their outstanding route, then checked against both seconds and proportional detour limits. All delivery deadlines and readiness waits must remain feasible.

## Financial, cancellation and physical safety

Cash exposure uses whole active orders' merchandise principal plus unresolved historical merchant advances, without double counting active orders. Verified recorded refunds can reduce prior advances; screenshots, order status and delivery fees/commission cannot. Cash is bounded by both vehicle and rider limits. COD recovery/reconciliation is not implemented, so the historical exposure estimate deliberately over-blocks rather than assumes recovery.

New assignments are prohibited for an order with already-paid/collected goods without the reviewed custody workflow. There is no active-assignment transfer API. Manual assistance cannot bypass this rule. Riders still pay merchants directly; dispatch never transfers money or treats product principal as platform revenue.

Whole-order cancellation revokes open offers, freezes the job, and freezes any current shared route for operational review. It does not drop a vendor, transfer paid goods, mark a refund, restore stock or remove existing assignments. Acceptance and cancellation lock the same parent, so a race either assigns before the freeze or rejects; new pickups are not enabled by this phase. A cancelled batch cannot receive additional orders.

This phase does not introduce physical pickup/delivery proof or fake completion APIs. Planning can read already recorded PICKED_UP state and carry that cargo forward, but custody/proof events, verified completion/assignment closure and cancelled-route recovery still need their operational workflow. Active assignment counts are persisted commitments, not a guess based on status or a UI toggle. These remaining gates are why live customer ordering stays off.

## Privacy, migration/rollback and verification limits

Only latest rider GPS is stored. Consent withdrawal clears it; the enabled worker clears rider locations older than 24 hours and removes unused quotes expired over 24 hours. Consumed quotes contain immutable destination/route snapshots: deployment needs a reviewed retention/redaction policy and encrypted storage. Access is limited to the customer context, assigned rider or explicitly scoped operational admin. There is no prescription/GPS broadcast or public route listing.

The migration is additive and atomic. Nullable cargo/readiness/location fields deliberately leave existing records ineligible until configured. SQL checks guard prices, basis points, quote expiry, policy limits and location-consent consistency. SQL triggers preserve tariff, quote, bound-order and per-item price/cargo snapshots. Do not edit a previously applied migration. Back up before deployment; prefer a forward correction or verified restore to a separate database. Dropping new tables/fields loses offer/assignment/consent history and financial snapshots; rolling back application code alone loses cancellation/assignment fences.

Tests use a synthetic directed-road matrix and mocked GraphHopper HTTP payloads, real PostgreSQL and real HTTP API requests. Mock routes are explicitly labelled and rejected outside isolated test mode. No verified live API coverage, legal vehicle-profile review, geofence validation, production load benchmark, reservation expiry/recovery, consumed-location retention policy, proof/custody release workflow, shared rate limiting, dashboard or pilot readiness is claimed. No Phase 4 transfers/payments/refunds were implemented.
