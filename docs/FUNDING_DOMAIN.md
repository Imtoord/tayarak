# C1: mixed-funding arithmetic and journal plans

This review increment adds pure TypeScript sandbox primitives in `apps/api/src/finance/funding.ts`. It does **not** create payment API endpoints, persist arrangements/journals, authenticate a payer, verify a bank transfer, change checkout/dispatch cash requirements, settle delivery fees, or make any financial transaction. Those are follow-up C2+ tasks. Existing live checkout/funds flags remain disabled. No migration or dependency change.

## Explicit per-vendor intent

An intent binds one master/order and vendor-order identifier, immutable expected merchandise piasters, order version, EGP currency and sandbox identity to one funding direction:

| Mode | Verified merchant funding | Customer goods payer/payee | Reimbursement |
|---|---|---|---|
| RIDER_COD (default) | Rider → merchant | Customer → rider | At most the actually verified rider advance |
| CUSTOMER_DIRECT | Customer → merchant | Customer → merchant | No rider advance or COD goods collection |
| PLATFORM_MERCHANT | Platform → merchant | Customer → platform | No rider advance for the same goods |
| PLATFORM_RIDER | Rider → merchant | Customer → platform | Platform → rider, backed by verified collection and advance |

Mode switching after a payment is intentionally unsupported here. Follow-up arrangement creation/change must bind server snapshots, assigned identities, permitted rails and explicit customer consent; ambiguous shortfalls cannot silently fall back to rider cash. Own-platform funding/advances (master path D), post-payment changes, refunds, disputes and chargebacks require separately approved intents and state machines. None is represented as already working.

## Projection guarantees

`projectFunding` takes canonical transfer facts for a single intent and computes merchant shortfall, remaining rider advance, reimbursement due, customer goods due, COD goods due, platform goods liability and `goodsSettled`. Amounts are integer piasters bounded by the existing PostgreSQL Int range per intent/transfer. Zero-priced merchandise produces no artificial positive transfer; separate delivery fee still needs settlement. Master totals use safe integer checks. `summarizeGoods` groups vendor facts once, supports arbitrary vendor counts (30 tested), rejects sibling/master mixing and reused verification references across vendors. Duplicate master facts fail; exact single-intent duplicate IDs replay once and conflicting reuse fails.

Claims/pending/rejected facts do not reduce liabilities. Any unresolved claim keeps `goodsSettled=false`. The caller must pass canonical current facts, excluding superseded receipt claims; this is not an event-log reducer or a bank verifier. Verified facts require a recognized method plus a canonical unique verification reference; screenshots, chats and textual claims cannot satisfy this contract. Merchant confirmation applies only to receipt at the merchant, not platform funds or rider reimbursement. Verification references are unique across methods too, so changing a method does not make the same reference fund twice. The future adapter must authenticate and canonicalize that reference, and persistence must enforce cross-arrangement uniqueness under concurrent requests. A caller asserting a verification enum is **not** proof of payment.

Transfers are ordered: platform disbursement cannot precede sufficient verified collection, reimbursement cannot precede a verified rider advance, total merchant funding cannot exceed the snapshot, and contradictory payees are rejected. Overpayment/shortfall enters a future reconciliation path rather than being silently allocated. A master `goodsSettled` result covers only its merchandise; it does not release custody, declare delivery, settle fees/commission or close cancellation/refund work.

## Journal plans

`transferJournal` projects a verified transfer with its prior facts before proposing positive debit/credit lines. An unfunded payout cannot produce a plan. Platform collections debit sandbox clearing and credit held goods liabilities; payouts reverse the held liability against clearing. Customer-direct/rider cash lives in a separate **EXTERNAL_MEMO** control book and never becomes platform cash/revenue. Merchant payout/rider reimbursement adds the corresponding external control entries. These are proposed control accounts, not a signed accounting policy or a claim that the platform holds outside cash.

`assertBalanced` checks each book/currency/vendor dimension independently using BigInt sums; cross-vendor or cross-book netting is rejected. `compensatingLines` returns new opposite-side entries with unchanged positive amounts and leaves the original immutable. Neither function persists an append-only ledger, prevents a second database reversal, or proves an actual refund. Future storage needs immutable headers/lines, deferred balance checks, unique provider/transfer identities, one linked reversal and atomic authorized mutations. Delivery fee and commission entries must remain separate from these goods accounts.

## Next increment and external gates

C2: add sandbox-only arrangements, state transitions, verification facts and immutable balanced persistence; transactional idempotency/version/authorization and database invariant tests; rollback notes. Then signed mock provider events, replay/reconciliation/failure tests, merchant/rider/customer finance views and separate fees. Integrate only verified per-vendor obligations into cash exposure/dispatch after that contract is tested. D covers physical custody, actual returns/refunds and shared-route recovery. No pharmacy flow is enabled by this domain work.

Live PSP contracts/KYC/custody, refunds/loss/return fees, merchant identity and confirmation policy, privacy/retention and financial-accounting approval remain owner/external gates. Do not paste private provider secrets into chat or source. C1 uses no external provider/account and performs no network calls.

Validation: 15 focused domain tests cover mixed 30-vendor directions, partial/unverified/rejected payments, no double collection, funded rider reimbursement, identity/reference replay and reuse, zero prices, input/currency/sandbox isolation, book balance and compensating entries. Exact full regression results belong to AUTONOMOUS_EXECUTION; no device/provider/persisted-ledger claim.
