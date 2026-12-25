# Product requirements v0.1 — agreed and provisional

## Audience & scope
A single-city-center pilot with configurable zone boundaries and later multi-center growth. Egyptian Arabic UI, EGP currency, Africa/Cairo display timezone, cash on delivery default.

## Actors
Customer, rider (independent), merchant manager (branch-based), support, finance admin, super admin.

## Core journeys
- Browse by category: restaurant, pharmacy, grocery, bakery, other services.
- Add products from **multiple stores without arbitrary count limit** to **one checkout**.
- The system creates **one MasterOrder** and **one VendorOrder per branch**. Each vendor sees only their own order.
- Vendor confirms stock/price where needed before final charge/dispatch. Notify customer and obtain consent for substitutions.
- Calculate customer delivery price for *eligible* bicycle / motorcycle / tuk-tuk / car after road-route calculation for the selected stores and customer.
- Dispatch available rider of chosen vehicle type (or request customer permission to change vehicle and quoted fee).
- Rider visits pickup stops, pays each merchant the product amount **directly**, then delivers to customer and collects COD, if selected.
- Entire master order can be canceled by the customer. Track which merchants accepted, prepared, got paid, and which goods were returned; record return refusal and disputed exposure honestly.
- Admin has rider activation toggle, rider history, financial totals and weekly/monthly commission settlement, merchant and order oversight and audit.

## Payment methods
- CASH_ON_DELIVERY: default, rider collects upon successful delivery.
- INSTAPAY / VODAFONE_CASH: pending until verified by an authorized reconciliation mechanism; customer receipt screenshot is not verification. Special design needed to fund merchant payout if cash is not collected at delivery.
- Platform commission is a share of the delivery fee or ride fare by vehicle type, and, since the owner's decision of 25 December 2026, a percentage of its goods that each shop agrees with the platform, 0 % until staff set one ([production/SHOP_COMMISSION.md](production/SHOP_COMMISSION.md)).

## Scope vs launch prerequisites
This starter supplies architecture and first code. It is not yet a functional order platform. Before launch: determine licensed pharmacy ordering policies, legal cancellation/return policy, return-cost owner, passenger/tuk-tuk routing constraints, merchant contracts, rider cash exposure rules, electronic payment reconciliation, user support, and privacy policies.

## UX constraints
- Always display final delivery quote, chosen vehicle, ETA estimate (if available), order summary and cancellation policy before checkout.
- Track each suborder's readiness and rider pickup, plus the master order status.
- Cancellation UI remains available; show real processing state rather than claiming immediate refund.
- Merchant management and admin views must not disclose other vendors' commercial/customer data unnecessarily.
