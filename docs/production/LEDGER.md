# Production cash-on-delivery ledger (roadmap F3a)

Design and database rules for recording real cash on real orders. Status: **tables and rules only**. No code writes to them yet. The writers come in F3b–F3h, behind a region allowlist (`LIVE_COD_REGIONS`, not yet built), and only after the owner's money decisions (D4 in PRODUCTION_ROADMAP.md).

**Accountant review recommended** before the first writer is merged. Questions for the review are at the end.

## What it records

Each row is **one movement of cash, or one obligation, between named parties**, in whole piasters (1 EGP = 100 piasters). Nothing is netted or summed into a balance column; balances are always computed from the rows.

| Kind | Who → whom | Ties to | When |
|---|---|---|---|
| `MERCHANT_GOODS_PAYMENT` | Rider → shop | shop order, its branch | The Rider pays for one shop's goods at pickup |
| `MERCHANT_GOODS_REFUND` | Shop → Rider | shop order, its branch | The shop gives money back for goods returned to it (only an actual refund; see SETTLEMENTS_AND_RETURNS.md) |
| `CUSTOMER_GOODS_COLLECTION` | Customer → Rider | shop order, the order's customer | The customer pays for one shop's goods at delivery |
| `CUSTOMER_FEE_COLLECTION` | Customer → Rider | order or order-anything request, its customer | The customer pays the delivery fee |
| `ANYTHING_GOODS_PURCHASE` | Rider → an off-platform shop | order-anything request (no shop, no customer) | The Rider buys the request's goods with own cash; evidence is the receipt photo id (ANYTHING_ORDERS.md) |
| `ANYTHING_GOODS_COLLECTION` | Customer → Rider | order-anything request, its customer | The customer pays the receipt amount |
| `RIDER_COMMISSION_ACCRUAL` | Rider owes platform | order or order-anything request | The commission on that delivery fee becomes due. **No cash moves** |
| `RIDER_COMMISSION_PAYMENT` | Rider → platform | Rider only | The Rider pays commission (any amount, any time; statements come in F3h) |
| `SHOP_CUSTOMER_REFUND` | Shop → customer | an accepted return case, its order, shop order, branch and customer | The shop hands back the goods value of a return it has received (D4). Not the Rider's cash |
| `RIDER_FAULT_CHARGE` | Rider owes platform | order or order-anything request | Finance found the Rider at fault: the delivery fee the Rider collected is owed to the platform. **No cash moves** |
| `CUSTOMER_FEE_REFUND` | Platform → customer | order or order-anything request, its customer | Finance pays the customer back the delivery fee after an approved fault. Not the Rider's cash |
| `RIDER_CHARGE_PAYMENT` | Rider → platform | Rider only | The Rider pays fault charges (never counted as commission) |
| `ANYTHING_REFUSAL_REIMBURSEMENT` | Platform → Rider | order-anything request | Support confirmed the customer refused the bought goods; finance pays the Rider back the receipt amount (D19) |
| `REVERSAL` | Cancels one row | the row it cancels | A mistake. The corrected row is then recorded again |

What a **shop** owes the platform (its own percentage of its goods) is not in this ledger: no Rider holds that money. It has its own append-only tables, [SHOP_COMMISSION.md](SHOP_COMMISSION.md).

The categories stay separate, as the product rules require:
- **goods principal** (shop payments, refunds, customer goods);
- **delivery fee** (customer fee);
- **platform commission** (accrual, payment);
- **refunds to customers** (the shop's goods refund, the platform's fee refund);
- **Rider charges** (fault charge, its payments) and the **platform's payouts** (refused-purchase reimbursement).

Goods are recorded per shop order, so a return or dispute with one shop never touches another shop's money.

The documented example (SETTLEMENTS_AND_RETURNS.md, Scenario A, illustrative figures only):

| Row | Amount (EGP) |
|---|---:|
| `MERCHANT_GOODS_PAYMENT` shop A / B / C | 200 / 150 / 100 |
| `CUSTOMER_GOODS_COLLECTION` shop A / B / C | 200 / 150 / 100 |
| `CUSTOMER_FEE_COLLECTION` | 60 |
| `RIDER_COMMISSION_ACCRUAL` | 12 |
| `RIDER_COMMISSION_PAYMENT` | 12 |

Position afterwards: net cash 48 EGP (the Rider's delivery earnings), commission outstanding 0. `apps/api/test/cash-ledger.test.mjs` checks exactly these numbers.

## Rules PostgreSQL enforces

All rules are in migration `20261206003000_production_cash_ledger` and hold whatever the API or its login does.

1. **Money.** `amountPiasters > 0`, `currency = 'EGP'`, whole piasters. A row never carries a sign: direction comes from the kind.
2. **Parties by kind.** Each kind names exactly the parties in the table above (`CashLedgerEntry_parties_by_kind`). For example:
   - a fee collection cannot name a shop order;
   - a commission payment cannot name an order.
3. **Parties match the order.**
   - The customer is the order's customer.
   - The shop order belongs to the order.
   - The branch is the shop order's branch.
4. **Real orders only.** A sandbox order cannot carry a ledger row. Once an order has rows:
   - it cannot become a sandbox order or change its customer;
   - its shop orders cannot move to another order or branch.
5. **Append-only.** UPDATE, DELETE and TRUNCATE are refused by triggers for everyone, including the table owner. The API's login also has no UPDATE or DELETE right on these tables (`deploy/db/grants.sql`). Rows that reference orders, shop orders, Riders or users keep those rows from being deleted (foreign keys `RESTRICT`).
6. **One live row per subject.** The subjects are:
   - a shop's goods payment, its refund, and the customer's goods collection: one per shop order;
   - the fee collection and the commission accrual: one per order.

   A second row for the same subject is refused until the first is reversed. The corrected row then carries `revision = 2`, and so on.
   - A trigger checks this.
   - A unique index stops two writers from recording the same revision at the same moment.
   - Commission payments are not limited: a Rider may pay in several parts.
7. **Reversals.** A `REVERSAL` names the row it cancels (`reversalOfId`, unique), with the **same amount and parties**.
   - A row can be reversed once.
   - A reversal cannot itself be reversed: record the original again instead («Undoing a row, and recording it again» below).
   - There are no partial reversals: reverse the row, then record the right amount.
8. **Answers** (`CashLedgerAcknowledgement`) are the other party's confirmation or dispute of one row:
   - the shop answers its goods payment or refund;
   - staff answer a commission payment.

   There is one answer per row. It is never from the person who recorded the row, except for a payment to the platform (`RIDER_COMMISSION_PAYMENT`, `RIDER_CHARGE_PAYMENT`), which its recorder confirms. Answers are append-only too. A disputed row stays as recorded until a reversal and a new row resolve it.

Every row records:
- `actorId` and `actorRole`;
- `evidenceReference` (a receipt or reference number) and `note`;
- `occurredAt`, the time the movement happened, as declared;
- `recordedAt` and `createdTransactionId`, set by the database;
- `idempotencyKey` (unique), so a retried request cannot record twice.

## Undoing a row, and recording it again

Code: `apps/api/src/cod/live-cod.ts`. FINANCE, ADMIN or SUPER_ADMIN of the region do both. One person is enough since 25 December 2026 (OWNER_DECISIONS.md); before that, a second one had to decide.

- **Undo:** `POST /api/live/ledger/:id/reversal-requests` with a reason and `approve: true` records the request, its approval and the `REVERSAL` together; the portal does this. Without `approve` the request waits in the finance queue until someone, also the person who asked, decides it (`POST /api/live/reversal-requests/:id/decision`).
- **What happens next depends on the step:**
  - a shop's payment undone before the delivery: the goods go back to `READY` and the Rider pays again;
  - a shop's refund to a customer (`SHOP_CUSTOMER_REFUND`): the shop records it again on the same return, and the customer, told by a notice, is asked again;
  - commission and charge payments, fee refunds, reimbursements: finance records a new one the normal way.
- **Record again:** once the delivery that writes a row is over, nobody can write that row any more. If it was undone by mistake, or the money moved after it was undone, staff record it again with a reason (`POST /api/live/ledger/:id/record-again`, on the undone row), at once with `approve: true` or through the same list and route as a reversal. An approval writes exactly the same row as the next `revision`: kind, parties, order, shop part, amount, receipt and the time it happened. So a commission's due date and a return window do not start over.
  - Only for the rows a delivery writes: a shop's payment and refund, the customer's goods and fee, the commission, and an order-anything purchase and its collection.
  - Refused (409) while the row still counts, when a newer row replaced it, and while the Rider can still record it in the app.
  - Another amount is not possible here. Whether staff may record a corrected amount after a delivery is a question for the owner and the accountant.
  - The request is a `CashLedgerReversalRequest` on a row that is already reversed; `reversalId` stays empty. Audit: `LIVE_RECORD_AGAIN_REQUESTED`, `_APPROVED`, `_REFUSED`.

**The same payment sent twice.** A Rider may pay commission or charges in several parts, so PostgreSQL does not limit them. The API refuses (409) a second payment that still counts with the same Rider, kind, receipt (`evidenceReference`) and amount, also when both arrive at the same moment (they wait for each other on the Rider's row). A real second payment has its own receipt.

## Positions

`tayarak_cash_ledger_rider_position(rider_id)` computes a Rider's position from the rows alone. Each reversal is subtracted from the kind it cancels.

| Column | Meaning |
|---|---|
| `goods_paid_to_shops_piasters` | Goods the Rider paid shops |
| `goods_refunded_by_shops_piasters` | Money shops gave back |
| `goods_collected_piasters` | Goods money from customers |
| `fees_collected_piasters` | Delivery fees from customers |
| `commission_accrued_piasters` / `commission_paid_piasters` | Commission due / paid |
| `net_cash_piasters` | collected + fees + refunds − paid to shops − commission paid. Negative means the Rider is out of pocket, for example goods paid for an order that was then cancelled |
| `commission_outstanding_piasters` | accrued − paid |
| `refusals_reimbursed_piasters` | Refused order-anything purchases the platform paid back (D19) |
| `fault_charges_piasters` / `charges_paid_piasters` | Fault charges owed / paid (D4) |
| `charges_outstanding_piasters` | fault charges − charge payments |

Since migration `20261212900200_money_gaps`, `net_cash_piasters` = collected + fees + refunds + refusals reimbursed − paid to shops − commission paid − charges paid. A shop's refund to a customer and the platform's fee refund are not the Rider's cash and are not counted.

## Refunds, Rider fault and refused purchases (owner decisions D4 and D19, 12 December 2026)

Code: `apps/api/src/cod/live-returns.ts` (the shop's refund), `apps/api/src/cod/money-gaps.ts` (everything else). Rules: migration `20261212900200_money_gaps`. Tests: `apps/api/test/money-gaps.test.mjs`.

**1. A return accepted after delivery (D4: the shop refunds the goods principal; the fee is kept unless the Rider was at fault).** The return case's existing steps decide the flow: support approves, the customer brings the goods back to the shop (or the shop collects them), and the shop marks them received. No Rider makes a return trip.
- The shop then hands the customer the case's exact goods value in cash and records it: `POST /api/live/returns/:id/refund` → `SHOP_CUSTOMER_REFUND`. Never before the goods are back, never another amount (a disagreement is a support matter), once per case.
- The customer confirms or disputes it in the app: `POST /api/live/ledger/:id/receiver-answer`. Staff may answer for the customer only with written evidence in the note ("customer confirmed by phone, 14:05"). Never auto-confirmed.
- Nothing else moves: the delivery fee stays with the Rider, the commission accrual stays, and the Rider's position does not change. The shop's statement shows it on its own line (`refundedToCustomersPiasters`).

**2. The Rider was at fault.** Support or finance asks, with a reason (`POST /api/live/rider-faults`, naming the order or request and optionally the return case and support request). A finance or admin staff member decides (`…/decision`), and may be the one who asked. An approval records `RIDER_FAULT_CHARGE` for exactly the fee the Rider collected; a refusal moves nothing. Finance then pays the customer the fee and records it with a reference (`…/fee-refund` → `CUSTOMER_FEE_REFUND`), which the customer confirms. The Rider pays charges with `POST /api/live/riders/:id/charge-payments` (never more than owed); recording it confirms it, as for commission payments. Commission on that fee is untouched; if the accountant wants it waived, it is the usual reversal. Charges do not make a Rider "overdue" for offers.

**3. A refused order-anything purchase (D19).** Support confirms the refusal after reviewing it (`POST /api/anything/orders/:id/refusal`, with the decision note and optionally the support request): an append-only `AnythingRefusal` row, the request cancelled if still open, and the customer's new orders paused (`User.orderingPausedAt`, audited). Finance pays the Rider back the receipt amount (`…/reimbursement` → `ANYTHING_REFUSAL_REIMBURSEMENT`); the Rider confirms it in the statement screen. Staff lift the pause with a reason (`POST /api/live/customers/:id/unpause`, audited). While paused, the customer cannot place a real order, a parcel, a ride or a request; signing in, following orders and answering refunds still work.

**What PostgreSQL enforces here:**
- each new kind names exactly its parties (`CashLedgerEntry_parties_by_kind`), and only a shop's refund (or its reversal) names a return case;
- a shop's refund: the case of that shop part and customer, goods received, its exact value, one live row per case, naming the Rider who collected those goods;
- a fault charge: an open fault case on that delivery and Rider at the fee collected; a fee refund only after a live charge, at the same amount;
- a fault case is decided once, and an approval must name its charge; it is never deleted;
- a reimbursement: a confirmed refusal at the receipt amount, the Rider's purchase still standing, and no goods collection from the customer;
- answers to the new refund and reimbursement rows come from the receiver, or from staff with a written note; never from whoever recorded the row.

Screens: the portal's returns card (shop: record the refund; staff: "Rider at fault", answer for the customer with evidence; money roles also: cancel a refund the customer says never came), `/finance/live` (refunds the customer says never came, with the same step, fault decisions, fee refunds to pay, reimbursements to pay, older charge payments that still wait, charge payments in the Rider statement), `/anything` (confirm a refusal, paused customers); the customer app's return screen (refund and fee refund, with confirm or "not received"); the Rider app's statement (reimbursement to confirm, charges lines).

Questions for the accountant: should commission on a fee refunded for a Rider fault be waived automatically? Where are the platform's own payouts (fee refunds, reimbursements) booked, since the platform has no cash book yet (question 1 below)?

## What the database does not decide (left to the F3 writers and to the owner)

- **Amounts:** commission rate, fee tariff, cash limits (owner decision D4). The ledger stores what was agreed and paid; it does not price.
- **Who may record what:**
  - the Rider records pickups and collections;
  - staff record commission payments;
  - the shop's own staff answer shop rows.

  These are role and membership checks in the API, as for every other route.
- **When:** for example, a fee collection only after delivery. These are state-machine rules in F3e–F3f, taken from the sandbox flows.
- **Statements** (weekly or monthly, Africa/Cairo) are F3h. They reference these rows, not copy amounts. The statement's `summary` (F11.6, MERCHANT_REPORTS.md) adds up the period's rows by category, leaving out reversals and the rows they cancel; goods, fees and commission stay separate lines.

## The old placeholder tables

`MerchantPayment`, `RiderSettlement`, `RiderLedgerEntry`, `ReturnCase` and `RefundRecord` came from the first schema.
- No code writes to them.
- They are mutable: status columns and running totals.
- They record no actor or evidence.

They are **not adopted**. `grants.sql` now gives the API read access only. The finance code keeps reading `MerchantPayment` as a guard against legacy rows. A later migration can drop them once the F3 writers are live and the guards are moved to this ledger.

## Questions for the accountant

1. Is a Rider-centred cash ledger (the platform never holds goods money) the right model for the pilot's books, or does the platform need its own cash book for commission receipts?
2. Is it acceptable to recognise commission as an accrual per delivered order, at the delivery fee's tariff version, with the payment recorded separately?
3. How should a commission that is never paid be treated (owner decision D4: unpaid-commission rule)?
4. Retention: how long must these rows and their evidence be kept (owner decision D7)?
