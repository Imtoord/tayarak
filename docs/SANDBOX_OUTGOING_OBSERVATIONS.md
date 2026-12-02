# C3g6b1 — durable synthetic outgoing observations

Current follow-up: [C3g6b2 durable outcome transitions](SANDBOX_OUTGOING_OUTCOMES.md) supersedes this increment's permanent reservation rule for a new atomically linked, definitive no-funds outcome. The capture/security/history contract below remains; this document describes the original C3g6b1 boundary.

This increment adds authenticated observation capture and scoped history for the logical attempts from C3g6a. It sends no provider request and creates no outgoing transfer, journal, beneficiary acknowledgement, refund or usable rider cash. All attempts remain `EXECUTION_PENDING` and permanently reserved. Even a signed `REJECTED_NO_FUNDS_MOVED` stays reserved until the next reviewed reconciliation reducer exists. This conservative intermediate boundary is deliberate; do not present it as completed payout execution.

## API and authority

`POST /api/finance/attempts/:id/observations` requires the existing outgoing/test/read/write/mock/key gates, current scoped FINANCE/ADMIN/SUPER_ADMIN, an Idempotency-Key, and exactly `{eventBody, signature}`. `eventBody` is the exact compact JSON string specified in [the outgoing protocol](SANDBOX_OUTGOING_ATTEMPTS.md). Signature verification precedes parsing. The server independently matches instruction ID, attempt ID, random server nonce, provider, flow, exact integer EGP amount and immutable beneficiary identity. RIDER beneficiaries are Rider profile IDs, never User IDs. The signed occurrence cannot predate attempt creation by more than the documented 30-second skew. No client clock or arbitrary beneficiary override is accepted.

An order lock serializes recording with other financial work. Each new observation, audit entry and actor-command receipt commits in one serializable transaction. Event ID and raw-body SHA-256 digest are globally unique in outgoing observation storage. A previously bound event with changed evidence or another attempt is rejected. An identical event returns the original public observation without another audit or posting. Exact actor/key replay remains available after the freshness window or abuse limit, but only after current scope and feature gates pass. New keys require fresh evidence. Incoming and outgoing signature/provider/event namespaces remain disjoint; no public webhook or signing endpoint was added.

Observation attempts are bounded to 20 per actor/attempt/minute, including invalid signatures; at most 10,000 active limiter keys are retained. This local in-process sandbox limiter is not a production distributed rate limiter. Exact committed replay bypasses this limit. No vendor count limit exists.

Operational cancellation, original maker/approver revocation and original pre-start expiry do not suppress results for an already valid attempt. The recording actor must still have current region authority. Reads require only the sandbox finance read gate and current scope, so disabling the outgoing write gate preserves history. Pharmacy and non-sandbox contexts remain excluded.

`GET /api/finance/attempts/:id/observations?before=...` returns 20 observations with stable time/ID pagination, a same-attempt opaque cursor and a summary derived from all immutable outcomes. A repeatable snapshot is followed by a fresh scope check before returning data. Public fields are opaque ID, outcome and occurrence/recording UTC times, plus explicit sandbox/no-posting/no-release markers. No nonce, raw payload, signature, digest, provider reference, actor ID, transaction ID or account information is returned. The finance instruction panel displays the aggregate result, with Cairo time on the original pre-start deadline.

## Evidence and accounting boundaries

The aggregate never trusts only the latest event:

| Evidence for the same attempt | Public observed outcome |
| --- | --- |
| None | NO_OBSERVATION |
| UNKNOWN only | UNKNOWN |
| CONFIRMED, optionally UNKNOWN | CONFIRMED_AWAITING_BENEFICIARY |
| REJECTED_NO_FUNDS_MOVED, optionally UNKNOWN | NO_FUNDS_REPORTED_AWAITING_RECONCILIATION |
| Both definitive outcomes | CONFLICTING_PROOFS |

Every authenticated contradictory observation remains stored. UNKNOWN cannot erase a definitive result. A signed success is synthetic provider evidence, not actual bank verification, beneficiary receipt or canonical posting. No outcome in this slice frees the attempt's reservation. Any recorded outgoing observation conservatively holds the intent's displayed monetary balances and new instruction budgets until reconciliation; the portal distinguishes this from an arithmetic compensation hold. The ledger facts remain immutable and separately readable. `financiallyComplete` remains false and outgoing execution remains NOT_IMPLEMENTED.

Migration20 also refuses a simple compensating journal once any attempt exists for that intent, including before an observation arrives. A potential in-flight payment cannot be erased with arithmetic. It serializes on the existing order/intent lock against first attempt creation. Cancellation remains possible operationally and does not imply a refund.

## Migration and rollback

`20261122083000_outgoing_observations` adds the thirteenth financial/control table, unique evidence references/digests, immutable rows, exact server-attempt/current-observer/transaction/time guards and bounded-history index. SQL independently checks metadata and authority; HMAC authentication belongs to the server boundary. Database operators remain trusted and must not manufacture evidence through direct writes. No old migration or financial history is edited. The budget function additionally blocks new spending when unreconciled observations exist.

Apply migrations in both development and isolated test databases and check schema drift. Prefer a forward correction. Disable consumers before owner-reviewed maintenance and inspect backups/counts. Removing observations, their reservation/budget guards or in-flight compensation fence while attempts exist could release unknown money. No destructive rollback, trigger bypass, public ledger cleanup or system-clock change was performed.

## Validation and next increment

Real isolated-schema Nest/HTTP/PostgreSQL tests exercise repeated and concurrent evidence, conflicting proofs, binding substitution, actual signatures, cross-attempt global replay, cancellation/revocation, write-gate/read-history behavior, abuse limits/exact-key replay, private DTOs, stable paging and post-snapshot permission loss, immutable/raw database guards, original Rider identity/no cash credit and first-start/compensation serialization. Separate protocol tests cover the byte-level cryptographic contract. Current results are recorded in AUTONOMOUS_EXECUTION.

The initial test exposed a full-row replay DTO including a BigInt, causing HTTP500; the DTO now explicitly whitelists public fields, and the test checks stable replay and privacy. Nothing was suppressed or removed to pass.

Next C3g6b2: derive durable outcome transitions atomically, release reservations only for definitive authenticated no-funds evidence with conflict protection, preserve UNKNOWN/success holds, then C3g6c independent exact beneficiary acknowledgements and atomic canonical transfers/journals/Rider historical cash recovery. Reconcile late contradictions and post-start cancellation without losing evidence or inventing actual refunds. Real PSP sending, financial-policy approval, provider credentials/KYC, C–G completion, Android/browser execution and launch gates remain separate work. No real funds, merge or deployment was enabled.
