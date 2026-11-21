# End-to-end workflows and edge cases

Phase 3 implements server quotes and dispatch planning/offers for isolated sandbox orders; live customer checkout stays blocked. Each rider can explicitly accept several complete master orders onto a shared route, subject to cargo/cash/count limits, road detours, readiness and deadlines. Best-first offers expand to a small group, then scoped admin assistance; manual offers still require rider acceptance. Cancellation revokes offers and freezes the shared route without transferring custody or removing assignments. Merchant payment proof, verified physical completion/assignment release, cancelled-route recovery and money settlement remain planned workflows below, not executable Phase 3 features. See [Phase 3 contracts and launch gates](PHASE3.md).

## A. Checkout across many merchants
1. Customer chooses products from 1..N branches and provides destination.
2. Server validates item availability, product purchase rules and serviceability.
3. Route provider orders eligible pickup stops and computes **road distance**.
4. Delivery pricing by chosen eligible vehicle class; show item total, delivery fee, payment choice, and cancellation policy before submit.
5. Create master order + all vendor suborders with price snapshots in one transaction. Use idempotency key.
6. Vendors independently accept/prepare; rider assigned once feasible; send status updates.
7. Rider pays **each merchant** on pickup and records merchant payment event (amount, method, evidence, vendor confirmation).
8. Rider delivers consolidated order; on COD collects merchandise + delivery fee (unless validated adjustments).
9. Platform commission becomes due per policy, and is allocated to rider's weekly/monthly settlement. Delivery, merchant principal and refunds remain separate.

## B. Cancellation — entire order
Customer always has a **request-cancel-entire-order** action, including after a pickup. The system applies a stateful process, not a false instant guarantee.
1. Create CancellationRequest with actor, reason, timestamp and snapshot; block duplicate actions idempotently.
2. Freeze/stop unpicked suborders, notify all vendors, rider and admin.
3. For each picked and paid vendor order, create ReturnCase **only for return-eligible items** (shop/pharmacy rules may prohibit some returns).
4. Rider attempts return; vendor acknowledges receipt and **actually refunds rider**, producing RefundRecord, or records refusal/dispute.
5. Track unrecovered merchant principal, valid cancellation fees/return trip pay, and who bears the loss per contractual/legal policy. Escalate unresolved cases to support/finance.
6. Mark master order canceled/closed only when physical and financial resolution is accounted for. Do not claim rider got money back without verified refund.
7. Customer digital payment reversal/refund is independent of merchant-to-rider refund.
8. If already delivered, follow policy for a post-delivery return/refund process; do not erase delivery event.

## C. Rider commission settlements
Weekly or monthly, for each rider show: completed delivery fees, commission rates snapshotted per trip, commission due, adjustments/credits, payments already remitted, remaining platform receivable. Merchant product refunds are **not included as commission receipts**.

## D. Tests Codex must implement
- One master order with 1, 4, and 30 vendors; no data-model cap.
- Duplicate checkout or duplicate merchant refund webhook cannot double charge/credit.
- Mixed vendor readiness and whole-order cancellation.
- Cancellation before pickup, after 2 of 4 pickups, after delivery.
- One merchant accepts return, one refuses; only verified refunds decrease rider exposure.
- Rider changes commission class or admin edits rates; previous order fee/commission remains unchanged.
- COD, InstaPay, Vodafone Cash and unverified transfer scenarios.
- Inactive rider does not get new orders; can finish or be reassigned from existing active trip.
- Payment, rider assignment and cancellation events racing concurrently.
