# طيارك — Admin Console Specification (design, not implemented)

## Roles and permissions
- SUPER_ADMIN: configure service centers, tariffs, vehicle types, users, audit logs.
- ADMIN / OPS: merchant approvals, service areas, dispatch, orders and cancellations.
- FINANCE: rider commission statements, cash/digital reconciliation, merchant-refund disputes.
- SUPPORT: limited order/ticket actions; customer and GPS data must be permission-scoped.
- MERCHANT: branch-specific orders and products only.
- RIDER: only own trips, payouts, merchant payments, refunds and settlements.

Every write needs server authorization, object ownership / region scoping, actor ID, timestamp, reason and immutable audit event. An INACTIVE rider cannot receive new jobs; deal with existing trip safely before suspension.

## Core screens
1. Overview: today/week/month orders, completed trips, gross delivery fees, commission accrued/paid, pending merchant refunds, disputed cases; charts by service area and vehicle class.
2. Orders: master order, unlimited vendor suborders, picked-up/ready status, route stops, delivery quote, timeline, cancellation and return states, payment verification.
3. Customers: profile, addresses with minimum required access, completed/canceled orders, tickets; no blanket disclosure of precise GPS or prescriptions.
4. Vendors: store, branch, category, owner, status, products, menus, availability, acceptance/prepare time, returns and payments confirmed to riders.
5. Riders: complete profile, vehicle class, ACTIVE/INACTIVE/SUSPENDED, assigned/completed/canceled trips, distance, accepted merchant payments, returns and refunded principal, weekly/monthly commission statements.
6. Rider profile detail: trip history, earnings, fees, platform commission, prior settlements, outstanding balance, monthly vs weekly period, performance, activity log.
7. Pricing: per-region per-vehicle base, per-started-km, extra pickup stop, minimum, commission basis points, effective date and immutable historical versions.
8. Dispatch: rider availability, assigned trips, maps (consent), manual override with reason, route feasibility, unassigned jobs.
9. Cancellations & returns: whole-order cancellation request, per-store return case, proof of return, merchant acceptance/refusal, actual refunded amount, disputes and reconciliation.
10. Finance: delivery revenue vs merchant principal; **merchant principal is never platform revenue**; platform commission receivable, weekly/monthly settlement, reconciled receipts and append-only ledger.
11. Configuration: operating regions, vehicle eligibility, customer payment methods, COD default, notifications, staff roles and security logs.

## Rider KPIs and money terms (do not conflate)
- `completed_trips`: delivery trips, not necessarily number of merchants (one trip can contain many pickups).
- `delivered_master_orders`: completed customer checkouts.
- `vendor_pickups`: merchant stops paid/collected.
- `delivery_fees`: fees charged for delivered trips.
- `platform_commission_due`: commission percentage applied to eligible delivery fees, snapshotted at quote/accept.
- `rider_gross_delivery_earnings`: delivery fees before platform commission, independent of merchant product values.
- `rider_net_delivery_earnings`: delivery fees minus platform commission plus/minus agreed adjustments.
- `merchant_principal_advanced`: product money actually paid directly by rider to merchant.
- `merchant_principal_recovered`: cash collected from customer + actual refunds received from merchants, using separate sources.
- `at_risk_principal`: merchant purchases not yet recovered; requires documented dispute owner.
- `unpaid_commission`: prior commission due less payments posted to the platform.

No sample metric is permitted to appear as live data.
