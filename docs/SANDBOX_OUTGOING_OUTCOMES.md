# C3g6b2 — durable synthetic outgoing outcome transitions

Follow-up [C3g6b3 quarantine](SANDBOX_OUTGOING_QUARANTINE.md) closes the changed-provider-event-ID hardening task at the end of this increment. Its protective hold overrides a prior no-funds release, preserves canonical uniqueness and exposes no foreign linkage. The following describes the original C3g6b2 state contract.

This increment extends [observation capture](SANDBOX_OUTGOING_OBSERVATIONS.md). Every newly accepted observation now atomically appends an immutable instruction state derived from all evidence for that exact attempt. Explicit signed no-funds evidence can release its control reservation. No provider request, outgoing financial posting, beneficiary acknowledgement, actual refund or Rider cash credit is implemented. Real financial transactions remain disabled.

## Transition contract

The existing scoped observation POST/read routes and HMAC/binding/freshness/abuse/replay controls remain. The server appends the next instruction version in the observation/audit/command-receipt transaction, linking the unique observation. The caller cannot select a financial state or version. SQL independently checks exact instruction/attempt/evidence/recording actor/current transaction and the state derived from every immutable observation. A deferred constraint refuses orphan new observations. Existing pre-migration observations are preserved without rewriting immutable rows; they remain conservatively held until a new valid observation produces a linked state. Exact duplicate evidence does not manufacture another transition.

| All evidence for one attempt | Durable state | Reservation |
| --- | --- | --- |
| None | EXECUTION_PENDING | Continues beyond pre-start expiry |
| UNKNOWN only | OUTCOME_UNKNOWN | Held |
| CONFIRMED, optionally UNKNOWN | PROVIDER_CONFIRMED | Held; beneficiary acknowledgement/posting pending |
| REJECTED_NO_FUNDS_MOVED, optionally UNKNOWN | REJECTED_NO_FUNDS_MOVED | Released only with matching durable state |
| Both definitive outcomes | HELD_PROVIDER_CONFLICT | Held; manual reconciliation needed |

UNKNOWN never downgrades a definitive result. Late contradictory success is retained even after a no-funds release or operational cancellation. It restores a conflict hold and blocks starting an approved replacement instruction; no prior history is erased. Evidence for different partial attempts is not misclassified as a contradiction. No-funds releases a technical reservation only: the original canonical platform collection and its goods liability remain unchanged, the merchant is still owed and the customer has not been refunded. It cannot restart the same attempt. A replacement requires a fresh separately approved instruction and current funded/context checks.

Human approve/reject/cancel APIs cannot override any started/observed state. Flags and the original 20-minute deadline do not release unknown, success or conflicting outcomes. A current read summary derives `reservationReleased` from both immutable evidence and the latest linked state. Observation entries/command receipts report evidence metadata and no-posting markers; they are not current reservation authorization. Historical receipts may retain the prior no-release field. Always refresh the instruction/budget for the current state; new spending is independently checked under database locks.

Finance read balances and new-spending budgets stay held/null for all unreconciled outcomes or legacy unlinked observations. Clean durable no-funds outcomes remove only that outgoing hold. Operational cancellation, compensation or unbound funding still blocks spending independently. The compensation fence allows a simple existing C2 arithmetic correction only when every attempt for the intent has durable matching no-funds evidence; unknown/success/conflict still requires reconciliation. A compensation remains a correction, not an actual refund.

## Migration21 and rollback

`20261122090000_outgoing_outcome_states` adds an optional unique observation link to immutable instruction events, extends positive instruction versions/states, adds the all-evidence state reducer and atomic observation/event guards, and updates reservation/budget/correction checks. No old migration or immutable row is changed. Apply on dev/test and check both schema diffs. No table or provider account is added. Prefer forward corrections. Once linked outcome history exists, restoring old state constraints/expiring reservation logic or deleting financial history is unsafe; disable consumers and require backed-up, owner-reviewed maintenance. No rollback, trigger bypass or public ledger deletion was performed.

## Verification and continuation

Real isolated-schema Nest/HTTP/PostgreSQL cases exercise atomic links/version/replay, explicit no-funds release without money, unknown/confirmed permanence past expiry, disallowed human overrides, concurrent unknown/definitive evidence, late contradictory success blocking a replacement, raw orphan/mismatched state/actor/version rejection, and multiple partial attempts without a false conflict. Existing signature, binding, region/revocation, cancellation, private DTO, pagination, Rider no-cash-credit and first-start/correction cases remain active. Actual final results are recorded in AUTONOMOUS_EXECUTION.

Before outgoing posting, C3g6b3 must quarantine authenticated provider event-ID reuse with changed evidence and conservatively hold every implicated attempt; the current canonical-observation API rejects such reuse without overwriting history. This is a remaining sandbox hardening task, not implemented by this increment. Next C3g6c must bind an exact independent merchant/Rider beneficiary acknowledgement to canonical success, then atomically produce one verified sandbox outgoing transfer, balanced goods-principal journal, completion receipt and durable state. Historical Rider cash recovery must credit only the original actual advancing profile; no delivery earnings or commission netting. Preserve late conflicting proofs, refunds versus corrections, post-start cancellation, revoked authority and idempotent concurrency. Actual provider sending, bank/KYC/account binding, business approvals, fees/returns/settlements and remaining C–G stay incomplete. No actual funds, auto-merge, deployment or scheduler.
