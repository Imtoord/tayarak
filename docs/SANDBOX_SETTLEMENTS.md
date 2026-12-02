# Rider commission statements (owned synthetic only)

Branch `claude/d5a-settlements`, stacked on `claude/d4a-returns-baseline`. Nothing here moves money, creates a payout or contacts a provider. It records what each side said, and derives the balance from that history.

## What is counted

A delivery enters the account only after the original customer independently confirmed it (`SandboxDeliveryCompletion`). The fee, commission rate and tariff version are the ones frozen on the master order, so a later tariff change never rewrites an old delivery. A cancelled or undelivered order is never counted.

Four amounts stay separate in storage, API and every screen:

| Amount | Meaning |
|---|---|
| Delivery fee | what the customer pays for delivery |
| Rider earnings | fee − commission |
| Commission | what the Rider owes the platform, and the only amount in the balance |
| Goods | merchant money; shown for context and never added to the balance |

`balance = commission + approved adjustments − confirmed payments`. It is calculated on read, never stored. A negative balance is a recorded credit, not a payout.

## Periods

Weekly periods start Saturday 00:00 and monthly periods start on the 1st, both in Africa/Cairo and correct across summer-time changes. Finance closes a finished period (`SCHEDULED`), or the running one early with a note (`EARLY`); the next statement starts where it stopped. The close command carries the reviewed delivery count and commission, and is refused if either changed. A closed statement and its lines cannot be edited. Corrections are adjustments.

## Steps

| Step | Who |
|---|---|
| Declare a payment (amount ≤ remaining, method) | the Rider |
| Dispute a statement (note) | the Rider |
| Confirm or reject a declared payment | regional finance/admin; the amount is copied from the declaration |
| Propose an adjustment (signed amount, reason, note) | regional finance/admin |
| Approve an adjustment | a **different** regional finance/admin person |
| Reject an adjustment, answer a dispute | regional finance/admin, with a note |

Every step needs an explicit confirmation, the expected version and an idempotency key. SUPPORT and customers have no access. A merchant sees only goods figures of their own branches.

## API

- Finance: `GET finance/settlements/due`, `GET|POST finance/settlements`, `GET finance/settlements/:id`, `POST finance/settlements/:id/events`, `GET finance/settlements/report` (1 to 92 Cairo days, by vehicle and by branch).
- Rider: `GET rider/settlements/current`, `GET rider/settlements`, `GET rider/settlements/:id`, `POST rider/settlements/:id/events`.
- Merchant: `GET merchant/goods-statement`. Accepted returns are listed beside the amount due and are not deducted. A corrected transfer shows «تحت المراجعة» instead of a guessed balance.

## Screens

Portal `/finance/settlements` and `/merchant/statement`; Rider app «حسابي مع طيارك». All of them refuse a response whose numbers do not add up or that claims money moved. An unknown outcome keeps the same body and key and blocks other steps until it is resolved.

## Gates, storage and rollback

`SANDBOX_SETTLEMENTS_ENABLED` and `SANDBOX_SETTLEMENTS_WRITES_ENABLED` default to `false` and also need the existing finance sandbox gates and a nonce-owned schema. Forward migration 41 (`20261202002000_sandbox_settlements`) adds three append-only tables with native scope, totals, sequence, two-person and truncate guards. To roll back, disable the flags and keep the rows.

## Run it

```sh
ALLOW_SYNTHETIC_FINANCE_LAB=true node apps/api/scripts/owned-finance-lab.mjs --delivery-scenario --vendors=30 --vehicle=TUKTUK
```

Finish the delivery as merchant, Rider and customer, then sign in as `finance`, and as `independentFinance` to approve an adjustment.

## Open owner decisions

1. Is Saturday the right first day of the weekly period?
2. The real commission rate per vehicle or region. The lab's 20% is a fixture.
3. The model assumes the Rider collects the delivery fee in cash and owes commission. If the customer pays digitally, the platform would owe the Rider instead; that reverse flow is not built.
4. Who bears lost goods and the cost of a return trip. No automatic charge exists.
5. What happens when a Rider does not pay. Nothing is blocked or charged automatically.
