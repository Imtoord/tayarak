# Domain boundaries and money invariants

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
`apps/api/prisma/schema.prisma` is the proposed relational baseline. Codex should validate with Prisma, generate a reviewed migration, and test foreign keys and idempotency during the first database milestone.
