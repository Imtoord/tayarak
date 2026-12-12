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
| `REVERSAL` | Cancels one row | the row it cancels | A mistake. The corrected row is then recorded again |

The categories stay separate, as the product rules require:
- **goods principal** (shop payments, refunds, customer goods);
- **delivery fee** (customer fee);
- **platform commission** (accrual, payment).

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
   - A reversal cannot itself be reversed: record the original again instead.
   - There are no partial reversals: reverse the row, then record the right amount.
8. **Answers** (`CashLedgerAcknowledgement`) are the other party's confirmation or dispute of one row:
   - the shop answers its goods payment or refund;
   - staff answer a commission payment.

   There is one answer per row, never from the person who recorded the row, and answers are append-only too. A disputed row stays as recorded until a reversal and a new row resolve it.

Every row records:
- `actorId` and `actorRole`;
- `evidenceReference` (a receipt or reference number) and `note`;
- `occurredAt`, the time the movement happened, as declared;
- `recordedAt` and `createdTransactionId`, set by the database;
- `idempotencyKey` (unique), so a retried request cannot record twice.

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
