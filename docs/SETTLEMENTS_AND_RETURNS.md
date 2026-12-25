# طيارك — Direct merchant payments, whole-order cancellation, settlement

## Confirmed contract of the business model
- The rider is freelance and uses own vehicle: bicycle, motorcycle, tuk-tuk or car.
- Rider **directly pays each merchant at pickup**. No automatic platform collection of product principal.
- Customer can **request cancellation of the complete master order** at any time, even after one or more pickups.
- Rider can attempt to return already picked-up items. A refund is owed/paid only in accordance with approved item/merchant/legal return rules. Record proof of merchant acceptance and actual money returned.
- Customer COD is the default method; optional InstaPay / Vodafone Cash are pending verification, never trusted from a screenshot alone.
- The Rider's commission is based on delivery fees (not product sales) and is configurable by vehicle and center. A shop's own commission on its goods is a separate account between the shop and the platform ([production/SHOP_COMMISSION.md](production/SHOP_COMMISSION.md)). Rider remits commission weekly or monthly, independent of merchants.

## Scenario A: completed COD order (illustrative figures ONLY)
| Event | Actor | Amount (EGP) | Bookkeeping |
|---|---|---:|---|
| Merchant A pickup | Rider pays merchant | 200 | merchant principal advanced: +200 |
| Merchant B pickup | Rider pays merchant | 150 | merchant principal advanced: +150 |
| Merchant C pickup | Rider pays merchant | 100 | merchant principal advanced: +100 |
| Customer delivery | Customer pays rider | 510 | principal recovered: +450, delivery fee: +60 |
| Commission earned | Rider owes platform | 12 | rider settlement receivable: +12 (20% of 60) |
| After commission | Rider retains delivery earnings | 48 | not equal to cash collected |

## Scenario B: full cancellation after partial pickup
1. Customer requests **cancel master order**; create idempotent cancellation request.
2. Unpicked suborders stop pickup and are handled with merchants. Already-paid pickups stay as real historical events.
3. Each affected vendor order creates return case if eligible; record evidence and vendor receipt.
4. Only **actual verified merchant refund** creates principal recovered. Partial refunds are possible.
5. Rejected/non-returnable items become disputes / pending financial responsibility, not fictitious refunds.
6. Master order remains in an operational cancellation processing state until all suborders are resolved/accounted for.
7. If customer has paid digitally, refund to customer must be managed independently from rider's merchant refund.
8. A return trip fee/compensation and financial loss allocation require product owner approval, not assumptions by Codex.

## After delivery: returns, Rider fault, refused purchases (owner decisions D4 and D19, 12 December 2026)
- **Returns** within 48 hours of delivery: after support approves and the shop has the goods back, the shop pays the customer the goods value in cash (`SHOP_CUSTOMER_REFUND`); the customer confirms. The delivery fee and the commission stay as they were.
- **Rider at fault:** one staff member asks, a second (finance) approves; the delivery fee is charged to the Rider (`RIDER_FAULT_CHARGE`, owed to the platform), the platform pays it back to the customer (`CUSTOMER_FEE_REFUND`, the customer confirms), and the Rider pays the charge separately from commission (`RIDER_CHARGE_PAYMENT`, a second staff member confirms).
- **Refused order-anything purchase:** support confirms after review; the customer's new orders are paused; a different finance staff member pays the Rider back the receipt amount (`ANYTHING_REFUSAL_REIMBURSEMENT`); the Rider confirms.
- Every row is append-only, names who recorded it and its evidence, and is never confirmed on anyone's behalf without written evidence. Details: docs/production/LEDGER.md, "Refunds, Rider fault and refused purchases".

## Why electronic payment is not yet ready
The courier pays the merchants with their own cash. If the customer pays InstaPay/Vodafone Cash to the **platform**, there is no COD collection to replenish the rider. Before turning on digital payments, design a verified way to reimburse/fund the rider, track merchant principal, prevent double payouts, and comply with local payments requirements. No fake automated integration.

## Weekly/monthly settlement
- `rider_settlements` is created at business period close (Egypt/Cairo).
- Include each trip exactly once; use the historical commission version; do not retroactively reprice old trips.
- Delivery fee and commission may be adjusted for cancellation only through explicit approved adjustment entries.
- Record partial/full remittance with collector, timestamp, transaction/reference, and reconciliation status.
- Never treat purchase refunds as commission payments.

## Minimum operational safeguards
- Merchant receipt confirmation for cash payout and refund; optional image evidence is not sufficient alone.
- No automatic acceptance of non-returnable food or regulated pharmacy items; apply applicable legal and professional checks.
- Cap/high-value order risk and responsibility for canceled purchases need explicit policy before accepting actual money.
- Dispute escalation, audit and immutable transaction IDs for every transfer.
