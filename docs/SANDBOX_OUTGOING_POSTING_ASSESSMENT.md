# Outgoing posting prerequisite assessment — C3g6c3a

C3g6c3b continuation: [atomic signed-mock posting](SANDBOX_CANONICAL_OUTGOING_POSTING.md) now exists on a separate guarded completion route. This assessment remains read-only with canPost/financialPosting/verifiedFunds/providerRequestSent=false; outgoingPostingImplemented is now true. Canonical detection recognizes final outgoing receipts, Rider principal subtracts those exact-profile reimbursements, and ALREADY_POSTED prevents treating an existing receipt as a fresh candidate. Historical introduction details below describe the original C3g6c3a boundary.

Implemented: `GET /api/finance/attempts/:id/posting-assessment`, a scoped, no-store, read-only diagnostic snapshot. It separates reconciliation of a previously started logical sandbox movement from authorization to initiate another outgoing movement. It does not implement final posting, send a provider request, release a hold, reimburse a Rider, create a command receipt, or advance an instruction state. It is not an execution token or a quote.

## Authority and contract

Current active FINANCE/ADMIN with the intent's region grant, or explicit SUPER_ADMIN, can read. Current sandbox order, non-pharmacy origin, exact consent/customer/branch and matching regions are required. Ownership and account authority are checked within a repeatable-read snapshot and again after it before publishing private amounts. Missing or foreign targets return404, forbidden roles403, unauthenticated requests401, unknown query fields400, disabled sandbox reads503. No beneficiary/amount/region/version overrides are accepted.

Only the existing read gate is needed: FINANCE_SANDBOX_ENABLED=true, NODE_ENV=test, and a dedicated `_test` database URL. Provider, outgoing and write flags may remain false. `prerequisitesSatisfied` describes persisted facts and the current reader's independence; it never bypasses those write gates. There is no POST on this route.

Response fields: id (the requested attempt), version (current actual instruction version), state (all-evidence outcome), flow, immutable amountPiasters/currency/beneficiaryLabel, assessedAt (UTC database snapshot time), prerequisitesSatisfied, reasons, platformFundsPiasters, beneficiaryDuePiasters, otherReservationsPiasters, availableForAttemptPiasters. Marker fields are isSandbox=true and verifiedFunds/financialPosting/canPost/outgoingPostingImplemented/providerRequestSent=false. No nonce, signature, provider event/reference, proof ID, customer/location/account identity, private actor ID, or technical counter is returned.

## Prerequisites and reasons

The server loads one instruction, its latest event, at most one immutable beneficiary acknowledgement/proof, SQL aggregates and EXISTS checks. History and vendor count are not capped to authorize an amount.

| Reason | Meaning |
| --- | --- |
| BENEFICIARY_DIRECTION_MISMATCH | Instruction/intent/branch or original canonically advancing Rider profile does not agree. |
| CONFLICTING_OUTGOING_PROOFS | Any attempt for this intent has canonical contradictory outcomes or implicated immutable quarantine evidence. |
| COMPENSATION_UNRECONCILED | An arithmetic correcting journal exists; correction is not a refund. |
| UNBOUND_FINANCIAL_FACTS | A transfer lacks the currently implemented canonical incoming confirmation. Legacy audited storage alone is not enough. |
| LEGACY_MERCHANT_PAYMENT_UNRECONCILED | A separate legacy merchant-payment record indicates possible payment. |
| PROVIDER_SUCCESS_REQUIRED | Both the durable latest header and all-evidence reducer must say PROVIDER_CONFIRMED. |
| BENEFICIARY_ACKNOWLEDGEMENT_REQUIRED | No immutable exact beneficiary receipt exists. |
| BENEFICIARY_AUTHORITY_CHANGED | The receipt actor no longer has current exact beneficiary authority or historical independence. |
| EXACT_ACKNOWLEDGED_PROOF_REQUIRED | Receipt/proof/attempt/nonce/provider/flow/amount/currency/payee do not match. |
| INDEPENDENT_FINANCE_REVIEWER_REQUIRED | Reader is the original customer, receipt actor, or any observation recorder for this attempt. |
| FINANCIAL_AMOUNT_OUT_OF_RANGE | Aggregate amounts are negative or exceed supported integer piasters. |
| INSUFFICIENT_CANONICAL_FUNDS | Remaining platform goods principal minus other reservations cannot cover the immutable instruction. |
| BENEFICIARY_PRINCIPAL_EXCEEDED | Remaining exact beneficiary principal minus other reservations cannot cover the instruction. |

Funds equal canonical customer-to-platform goods collections less recorded platform goods outflows. Merchant due equals expected goods less all merchant receipts. Rider due comes only from confirmed advances less confirmed reimbursements for the instruction's original profile; exactly one canonically advancing profile is required. Delivery fees, earnings, commission and invented COD never enter these sums.

Other reservations include unexpired PROPOSED/APPROVED controls and all started pending/unknown/success/conflict controls. The assessed attempt is excluded once, so its own reservation is not subtracted twice. A matching durable explicit no-funds result releases only that control. Separate partial attempts are not treated as conflicting outcomes of one attempt. Intent-wide actual conflicts block every candidate. AvailableForAttempt is clamped to zero and is diagnostic only, not permission to increase the immutable amount. Corrections, unbound facts, legacy payments, identity mismatch or conflict make balance fields null.

An existing exact receipt remains eligible after additional benign CONFIRMED/UNKNOWN observations increase the instruction version. Its recorded version may precede the latest one, but never follow it; all evidence is re-evaluated. A later contradiction or quarantine invalidates assessment without deleting that receipt. Current acknowledgement authority is required; an old revoked receipt is retained for a future audited resolution workflow.

Operational cancellation, assignment closure, Rider offline/suspended state, original pre-start expiry or original maker's later revocation do not erase valid already-captured evidence. These are historical reconciliation reads, not authorization to start a new payment, complete physical delivery or promise a refund. Current reader and beneficiary account/role/grant checks still apply.

## Verification and continuation

Eleven real PostgreSQL/HTTP cases cover read-only storage/counter invariance, scope/query/gates, missing/non-success proof, revoked beneficiary, cancellation/maker revocation, benign versus contradictory late evidence/quarantine, unbound/corrected funds, historical partial Rider repayment with unchanged reserved cash, other partial reservations/no-funds/late conflict, and grant revocation after the snapshot. Tests use the suite's exact owned temporary schema and leave public financial history untouched. No dependency/schema/migration changes are needed; rollback removes only this read controller/service registration and source.

Next C3g6c3b: an immutable final execution receipt, independently authorized atomic sandbox transfer/balanced journal/EXECUTED event, current-proof and amount validation under the shared financial mutation fence, raw-DB no-orphan guards, idempotent command receipts, canonical outgoing budget/cash recognition and late-evidence holds without erasing posted history. The assessment must be recomputed within that writer; a previously true HTTP snapshot grants nothing. Its unbound-fact detection must then explicitly recognize that new canonical receipt. Finance/beneficiary UI must distinguish clean posted results from later held ones. No sender, live PSP, KYC/legal policy, actual refunds, device verification, C–G completion or launch approval is implied by this increment.
