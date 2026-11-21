# C3b customer-approved sandbox funding directions

This increment adds an immutable customer-consent record and the first sandbox proposal API. It **does not** accept/verify a payment claim, post a monetary transfer/journal through an API, expose bank instructions, execute a PSP, refund money, change dispatch cash calculations or enable live checkout. Customer Flutter proposal UI and counterparty-bound claim/confirmation remain follow-ups. All normal environment flags default off.

## Owner-scoped API

`GET /api/vendor-orders/:id/funding-arrangement` requires the owning active CUSTOMER account, sandbox read gate, test environment and `_test` DB. It returns the current goods/order-version snapshot, merchant branch identity/label/name, exact `SANDBOX_GOODS_V1` terms version, four server-owned direction/rail descriptors and any existing immutable consent. Each option identifies the customer goods payee, initial merchant payer, rider reimbursement source and whether platform goods custody is simulated. No bank/wallet numbers, private reference, customer ID, address or GPS is returned. Identity/ownership is rechecked after reading. Options are descriptions of sandbox arrangements, not authorization to pay or a guarantee of provider capability.

`POST` at the same URL additionally requires `FINANCE_SANDBOX_WRITES_ENABLED=true` (default false), an idempotency key and the exact fields:

```
mode: RIDER_COD | CUSTOMER_DIRECT | PLATFORM_MERCHANT | PLATFORM_RIDER
rail: CASH_ON_DELIVERY | SANDBOX_MANUAL | SANDBOX_PSP
expectedOrderVersion: nonnegative integer
expectedGoodsPiasters: current immutable merchandise total
termsVersion: SANDBOX_GOODS_V1
consent: true
```

Only RIDER_COD/CASH_ON_DELIVERY, CUSTOMER_DIRECT/SANDBOX_MANUAL and the two PLATFORM*/SANDBOX_PSP pairs are accepted. No arbitrary currency, account, actor, quote/distance or extra input field is trusted. The fixed v1 direction meanings are in [FUNDING_DOMAIN.md](FUNDING_DOMAIN.md); future changes require a new explicit consent version. These are technical sandbox terms, not reviewed production financial/legal terms.

Under the parent Order lock, current customer identity/ownership, active region/merchant/branch, non-pharmacy category, matching regions, current amount/version, early order status and cancellation state are checked. An existing current or historical assignment, merchant payout/paid reference, or immutable arrangement blocks a new direction. Administrative roles cannot consent on behalf of the customer. C3c+ must provide reviewed supersession/reconciliation instead of editing a paid or assigned plan. A successful command atomically creates intent, customer consent and a minimal audit record; it changes no money, route, stock or order status.

The response explicitly says `CONSENT_RECORDED`, `verifiedFunds=false`, `transfersEnabled=false`, `requiresPaymentVerification=true`, with the exact accepted direction/merchant and amount/version. Same actor/key/body replays the original consent, including after a later cancellation; it does not create new funding. Different-key duplicate intent or conflicting key/body returns 409. Customer cancellation remains available; consent never becomes a claim that any payment/refund happened. Client must fetch the current view and show an explicit amount/payee confirmation before invoking this endpoint; that connected customer screen is still pending.

## Database and migration

`20261121202500_sandbox_funding_consent` is migration **8**, after the existing seven. `SandboxFundingConsent` belongs one-to-one to the immutable intent, with restricted customer/merchant-branch FKs, rail, fixed terms version and server-stamped acceptedAt. Inserts lock parent Order/intent and verify the actual active CUSTOMER owner, exact branch, mode/rail/terms and current order version. Updates/deletes are forbidden. New verified funding facts require a consent record before the existing funding/journal guards may run. No historical consent is fabricated/backfilled and no public financial rows were created by tests.

Existing C2 foundational raw rows without consent cannot fund new facts; consent-only historical/customer GET is not a complete payment status endpoint. Finance projections now display whether customer consent exists and cannot declare goods settled without it. The finance portal labels consent as separate from actual payment. Future verified APIs must still authenticate payers/payees, exact accepted rider, merchant authority, rails and canonical evidence, and respect compensation/cancellation holds; the consent FK does not do that work.

Apply `pnpm db:validate`, `pnpm db:migrate`, `pnpm db:migrate:test`; there are eight migrations. No dependencies added. Both local dev and public test schemas receive DDL; actual inserts remain `_test` only. Tests create fake customers and explicit consent only in their exact disposable schema, with all migrations and real Nest HTTP sessions; it is dropped only after disconnecting.

Rollback: disable proposal consumers first, back up/export and inspect **all five** financial tables. Prefer a forward migration. No automatic rollback or deletion of immutable history is allowed. Only an owner-reviewed, verified-empty schema rollback may drop SandboxFundingConsent before the C2 line/journal/transfer/intent dependency order and associated trigger functions; reconcile Prisma history through the documented maintenance process. Populated consent/history requires retention/legal review and a forward correction. No such rollback was executed.

## Verification / next work

Focused cases cover owner-only consent/read, current exact terms and merchant descriptors, no-money/audit invariants, exact-key replay/conflict, actual whole-order cancellation after consent, invalid/foreign/stale requests, disabled write gate, DB consent proof/immutability/server timestamp, 30 mixed vendor intents, concurrent duplicate proposals, and assignment/merchant-paid/cancelled-order refusal. Existing finance privacy, projection/grant and money/dispatch regressions remain enabled. Record actual final commands/counts in AUTONOMOUS_EXECUTION; populated customer-app UI, Android, browser interaction and live/provider verification are not claimed.

Next C3c: immutable private claims with exact assigned rider/merchant/customer scope, claim versions/idempotency and no automatic money effect. Then authorized sandbox confirmation and signed mock provider events with counterparty binding, atomic journal/replay/reconciliation, separate fee/commission entries, customer/merchant/rider connected finance views and verified cash-exposure integration. C–G, regulated pharmacy, provider/KYC/custody, return/refund/loss allocation and production launch approvals remain incomplete/disabled.
