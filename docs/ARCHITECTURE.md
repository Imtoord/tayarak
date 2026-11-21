# Architecture v0.1

## First implementation: Modular Monolith
```
Customer Flutter (connected sandbox) ─┐
Rider Flutter (connected sandbox) ────┤
Merchant Web (connected sandbox) ─────────┼── HTTPS API (NestJS)
Admin Next.js scoped maps ────────────┘       │
                         Auth / Catalog / Order / Dispatch / Pricing
                         Payments / MerchantPayouts / Returns / RiderSettlement
                                       │
                              PostgreSQL + Prisma
                              Redis + BullMQ (later)
                              Routes Provider (later)
                              Payment verification (later)
```

## Why not microservices now?
One pilot center and a small team favor one deployable API with isolated modules, one transactional DB, and outbox events for asynchronous work. Extract modules only after scaling evidence.

## Implemented modules through Phase 3
- Implemented: PostgreSQL/Prisma lifecycle, migrated schema, database readiness, opaque-session identity, role and object authorization, region/branch grants, initial region/vendor/branch APIs, customer-owned master-order reads and branch-owned vendor-order reads. Mutations use transactional idempotency and audit events.
- Phase 2: scoped catalog/approval/inventory, private versioned multi-vendor cart, sandbox-only atomic checkout with immutable item snapshots, serializable stock and preparation transitions, and owned whole-order cancellation requests. See `PHASE2.md`; live order creation/preparation remains blocked until validated quote integration.
- Phase 3: road-provider abstraction/GraphHopper protocol adapter, heuristic pickup-and-delivery route planning, immutable expiring quote binding, per-vehicle tariff/policy, consented rider operations and hybrid offers with explicit multi-master acceptance. Durable shared routes remain separate from financial trips. See `PHASE3.md` for test/live boundaries and remaining operational gates; live ordering stays blocked.
- Planned: live quoted checkout, dispatch/route planning, rider profile management, pricing API, COD/verified digital payments, merchant payouts, physical returns/refund resolution, settlements, reports, notifications and audit browsing.

## Routing contract
Input: rider position (for assignment), eligible vehicles, vendor branch coordinates, customer coordinate, vendor ready times. Output: feasible ordered stops, road meters and duration, route provider/time/version, cost, eligibility. Final customer quote excludes random post-checkout rider repositioning unless explicitly agreed. **Do not calculate billed distance with haversine**; geographic straight-line distance may only prefilter nearby riders. Batch route requests if a provider imposes waypoint limits. Consider capacity/cold chain and perishability.

## Failure design
- Vendor does not confirm -> suborder escalation, ask customer about whole-order cancellation.
- No matching rider -> pending dispatch/offer alternative vehicle with explicit new quote.
- Rider paid merchant and customer cancels -> trace individual merchant payments and refunds; unresolved exposures become dispute records.
- Double-click checkout -> idempotency key + database unique constraints.
- Payment provider callback replay -> signed verification + idempotent transaction matching.
- Rider location loss -> GPS last-seen marker and manual support workflow.

## Deployment
Development: NestJS and Next.js local; PostgreSQL/Redis compose (planned wiring). Production: managed PostgreSQL, TLS, secrets, backups, monitoring, immutable logs, signed storage access; never expose Docker sample database to the internet.
