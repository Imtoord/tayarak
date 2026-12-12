# Domain boundaries and money invariants

Phase 3 adds VehiclePolicy and immutable DeliveryQuote snapshots. DispatchJob/DispatchOffer/DispatchEvent track hybrid matching; DispatchRoute belongs to one rider and holds DispatchAssignments for multiple complete master orders. This route is distinct from Order, VendorOrder and the reserved per-order financial DeliveryTrip. Item cargo snapshots and server readiness/deadline data drive precedence/capacity checks; rider consent/freshness and unresolved merchandise principal constrain matching. See `PHASE3.md`. Shared routing never merges orders or recalculates prior financial snapshots.

## Relationship map
```
Region 1─* VendorBranch *─1 Vendor
Branch 1─* Product
Customer(User) 1─* Order(Master)
Order 1─* VendorOrder 1─* OrderItem
VendorOrder *─1 VendorBranch
Order 1─* DeliveryTrip *─1 Rider
DeliveryTrip 1─* DeliveryStop (PICKUP / DROPOFF)
VendorOrder 1─* MerchantPayment (rider -> merchant)
VendorOrder 1─* ReturnCase 1─* RefundRecord (merchant -> rider)
Rider 1─* RiderSettlement (WEEKLY / MONTHLY)
Rider 1─* LedgerEntry
Region + VehicleType 1─* PricingRule(versioned)
```

## Money rules
- EGP value as integer piasters, no floating point currency calculations.
- The customer may pay merchandise principal and delivery charge together, but **merchant payments are direct from rider to vendor** and are not platform revenue.
- MerchantPayment records are *not* automatically settled just because an order is marked picked up.
- Platform delivery commission is computed at order quote/accept time based on snapshotted vehicle pricing rule, then recognized according to configured cancellation policy and delivery event.
- Rider settlement (weekly or monthly) reconciles commission due **to platform**, not every merchant's money.
- Each refund is a new financial event verified by actual merchant refund; return request alone has no money effect.
- Need a policy for partial refund, nonreturnable items, cancellations with a completed pickup, and responsibility for rider's outbound/return travel.
- Quote snapshots include selected vehicle, route meters, pickup count, pricing version, customer fee, commission bps, and all amounts.
- Ledger entries are append-only, corrections via compensating entry. No negative-number magic without typed entry explanations.
- Unpaid merchant purchases held by a rider are a cash-exposure risk; decide a cap and dispute owner before launch.

## Rider activation
ADMIN can set ACTIVE/INACTIVE/SUSPENDED with reason and audit; setting inactive prevents **new dispatches** but must not lose an in-progress trip.

## Settlement
Each rider has settlementCycle (WEEKLY or MONTHLY). Use Africa/Cairo for business period boundaries and UTC timestamps for storage. One settlement locks in earned commission for the period; record paid amount, remainder, date, and approver. Never retroactively reprice an old trip on an admin rate change.

## Schema
`apps/api/prisma/schema.prisma` is the Phase 1 relational baseline with an initial PostgreSQL migration. `AuthSession` stores only hashed bearer tokens. `User.role` is server-owned; `RegionMembership` scopes regional staff and `BranchMembership` scopes merchants. A global super admin is explicit. New write APIs use `MutationReceipt` for actor-scoped idempotency and transactional audit events. Financial and dispatch tables reserve later-phase relationships; their workflows are not enabled. See `DATABASE.md` for migration/rollback operations and `API_CONTRACT.md` for current access rules.

Phase 2 adds one versioned Cart per customer and CartItem per product (since F11.2c: per product **and** chosen sizes/add-ons; see `production/VARIANTS.md`). A cart belongs to one active Region and may span any number of branches/vendors in that region. Product stock/version/approval are server-owned. Test-only order creation groups items by branch, snapshots their current acknowledged prices and deducts stock transactionally; item snapshot updates are rejected by a database trigger.

Sizes and add-ons (F11.2c, `production/VARIANTS.md`): a Product may have `ProductOptionGroup`s (one `SIZE` group, a required single choice whose option price replaces the product price, and `ADDONS` groups with min/max choices, each option adding its price) holding `ProductOption`s with their own price and availability; options have no stock of their own. A CartItem is keyed by `(cart, product, optionKey)`, so each choice is its own line; the server alone prices it. An OrderItem keeps `optionsSnapshot` (names and prices of the chosen options), covered by the same immutability trigger. A substitution's replacement line has no options. There is no production checkout without a Phase 3 validated quote. Order and VendorOrder versions control state races. CancellationRequest records actor, pre-request status and all child states; one active request per order freezes later preparation without erasing physical/payment history or inventing a refund. See `PHASE2.md`.
