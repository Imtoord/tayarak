# C3g6a: isolated outgoing observations and permanent mock-attempt reservations

This increment records a **logical mock attempt only** and provides a stateless synthetic outgoing-event verifier. No provider/bank request is sent, no observation is consumed through an API, and no outgoing transfer/journal or actual financial movement is posted. Attempt DTOs explicitly retain providerRequestSent=false, executable=false and verifiedFunds=false. Ordinary fixtures/production finance remain disabled. This is a reviewed dependency for a later actual sandbox outcome/beneficiary-posting workflow, not a completed payout capability.

## Gates and start control

Existing NODE_ENV=test, dedicated _test DB, finance read/write and mock-provider gates remain mandatory. FINANCE_SANDBOX_OUTGOING_ENABLED defaults false, and starting/parsing additionally requires a privately supplied valid ephemeral mock key. No real PSP account/secret is requested, used or exposed. Tests create random keys in memory.

POST /api/finance/instructions/:id/start-attempt requires current scoped FINANCE/ADMIN/SUPER_ADMIN, Idempotency-Key and {expectedVersion:2, acknowledge:true}. Under the parent/intent lock, it requires a current unexpired independently APPROVED instruction, both maker and approver still active/authorized, exact canonical beneficiary/funds and no cancellation/hold/unbound context. It atomically creates one immutable random-nonce attempt, EXECUTION_PENDING v3, audit event and actor-command receipt. Header/attempt identity is globally unique and server-derived; the client cannot supply a nonce or beneficiary. Exact-key replay returns the same attempt; another command cannot start it again.

The attempt and state must be created in the same database transaction. SQL independently checks current distinct maker/approver and starter scope, approved version, exact available funds/beneficiary, nonce shape, provider namespace and transaction identity, with deferred atomic state completion. No source signing key or nonce/actor/transaction metadata is returned to the portal; only opaque attempt identity and control state.

## Reservation safety

Before start, PROPOSED/APPROVED reservations still have the technical20-minute expiry. Once EXECUTION_PENDING is recorded, the reservation remains counted **regardless of the former deadline**. The pending attempt cannot be cancelled, rejected, expired, restated or treated as money received by these routes. A late read must show pending control, not EXPIRED or available cash. Current portal language distinguishes the original pre-start deadline from the ongoing reservation and says no bank request was sent. No clock/flag change releases the reservation or posts a refund.

This conservative hold is deliberate: the next outcome consumer must resolve it using canonical evidence, never a timeout or user assertion. Until that consumer exists, this is test-only control history and cannot execute or resolve payments. Existing attempts remain reserved if the new feature flag is disabled. Native clients are unchanged and gain no provider capability.

## Separate outgoing mock protocol

Provider is TAYARAK_SIGNED_MOCK_OUTGOING_V1, signature exactly `outgoing-v1=<64 lowercase HMAC-SHA256 hex>`, over the exact raw UTF-8 body using the same privately configured32-byte synthetic key. The independent body/provider/field/signature namespace prevents an incoming receipt being reused as a payout observation even if its header is re-signed.

One compact JSON.stringify object with keys in this exact order:

```json
{"version":1,"provider":"TAYARAK_SIGNED_MOCK_OUTGOING_V1","eventId":"sandbox_outgoing_0123456789abcdef","instructionId":"synthetic-instruction","attemptId":"synthetic-attempt","attemptNonce":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","purpose":"GOODS_PRINCIPAL","flow":"PLATFORM_TO_MERCHANT","amountPiasters":10000,"currency":"EGP","payerKind":"PLATFORM","payerId":"TAYARAK_SANDBOX_PLATFORM","payeeKind":"MERCHANT_BRANCH","payeeId":"synthetic-branch","outcome":"UNKNOWN","occurredAt":"2026-11-22T04:00:00.000Z","isSandbox":true}
```

The example is synthetic; its timestamp becomes stale outside its freshness window and the nonce is not an actual server-created attempt. Supported flows are PLATFORM_TO_MERCHANT/MERCHANT_BRANCH or PLATFORM_TO_RIDER/RIDER, with beneficiary IDs subsequently bound to the immutable server instruction and actual historical Rider profile. Provider event IDs use sandbox_outgoing_ plus16..80 ASCII identifier characters; instruction/attempt/payee IDs use1..64 ASCII identifier characters, nonce exactly64 lowercase hex. Amount is positive integer EGP piasters up to2147483647. Body is1..4096 bytes. No bank account, fee/commission/currency override or user receipt is accepted.

Outcomes are **CONFIRMED**, **REJECTED_NO_FUNDS_MOVED**, or **UNKNOWN**. Generic FAILED/TIMEOUT is rejected: it cannot establish no money moved. The helper only authenticates an immutable observation; none of these values alone posts money, consumes an event or releases a reservation. A future consumer must independently match the exact instruction, server attempt/nonce, beneficiary, amount and current authorized context; verify global event/digest replay; preserve conflicts and unknown states; and require exact independent beneficiary acknowledgement before canonical completion according to the reviewed accounting workflow.

HMAC comparison is timing-safe after fixed-format validation, before strict UTF-8/JSON parsing. Exact canonical encoding rejects duplicate/unknown/reordered fields, whitespace/numeric/escape aliases, malformed UTF-8 and live/provider-specific payloads. UTC timestamps must be exact ISO with milliseconds; trusted receiver clock permits at most300000ms age or30000ms future skew, inclusive. No client clock is accepted. Historical replay/key-rotation reconciliation still needs a separate authenticated storage workflow; do not relax freshness to invent it. Error messages contain no key/raw private payload.

## Migration19 and rollback

20261122080000_mock_outgoing_attempts adds SandboxFundingExecutionAttempt (twelve financial/control tables), immutability/unique nonce/header/transaction checks, atomic approved-attempt/state linkage and permanent pending reservation accounting. The instruction event constraint now recognizes EXECUTION_PENDING v3 and forbids later transitions until a future reviewed outcome implementation. No old migration, public financial row, provider or system clock is modified.

Apply normal dev/test migrations and validate/drift-check both. Prefer a forward correction. Any rollback needs consumers disabled, backups/checksums/count review and owner-reviewed maintenance. Restoring the expiring-only budget/function or dropping attempts is unsafe with any attempt/pending history: do not release an unknown outcome by rollback. Only an empty attempt table and verified absence of EXECUTION_PENDING events permits a reviewed removal/restoration of the prior schema/guards/history. No rollback, trigger bypass or financial-history erasure was performed.

## Verification and continuation

Real isolated-schema HTTP/PostgreSQL tests cover current independent approval/start gates, exact command replay with one attempt, no bank request/transfer/journal, unchanged liability, raw orphan/transaction-state guards, immutable attempts, expiry beyond20 minutes without release, cancellation/start races, revoked approver and pre-start cancellation. Clock mocks affect only the asserted exact owned schema and restore in finally. Seven separate actual HMAC tests cover both beneficiary flows, all three observation outcomes, missing gates/key/env, tampering/wrong keys/headers, malformed/canonical payloads, strict principal/party/nonce/amount, UTC boundaries and cross-channel rejection.

Final regression/build/smoke evidence belongs to AUTONOMOUS_EXECUTION. The first lint was scheduled before Prisma19 generation and saw old types; it is rerun after successful generation/build, with no type suppression. No native/browser/device/actual PSP success is inferred.

Next C3g6b must persist immutable outgoing observations and definitive/unknown/conflicting outcomes, independently acknowledge the exact beneficiary, finalize exact receipts/transfers/journals and historical Rider cash recovery atomically, and preserve post-start cancellation/hold/replay cases. A signed observation alone must not release funds or claim actual bank verification. Fee/refund/custody/commission and remaining C–G plus external/owner launch gates remain incomplete. No actual funds, auto-merge, deployment or scheduler.
