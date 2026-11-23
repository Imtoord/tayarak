# C3g1 synthetic signed provider protocol

This is an internal, stateless verifier for **TAYARAK_SIGNED_MOCK_V1** only. No webhook/controller, provider network request, database/event receipt, claim transition, transfer or journal is added. No app calls it yet. A valid signature authenticates synthetic bytes from the holder of a local test key; it does not prove an actual bank payment or resolve a counterparty. Existing claims remain unverified. Production gates remain off.

## Configuration and execution

The verifier requires the existing finance read/write gates, NODE_ENV=test and a database name ending in _test, plus FINANCE_SANDBOX_MOCK_PROVIDER_ENABLED=true and FINANCE_SANDBOX_MOCK_HMAC_KEY supplied privately as exactly64 lowercase hex characters representing32 random bytes. The example enables none of them and contains no key. Tests generate an ephemeral random key in memory and restore process settings. No real payment-provider credential is needed or accepted by this protocol. The key must never appear in logs, URLs, client builds, Git, issue text or chat. There is currently no operator signing CLI or public receiver.

Run `corepack pnpm --filter @tayarak/api build`, then `node --test apps/api/test/sandbox-provider.test.mjs`, or the full `corepack pnpm test`. No schema migration or data rollback is needed; removing the unused parser has no financial effect.

## Exact v1 wire format

One UTF-8 JSON object, exactly the compact JSON.stringify encoding, with keys in this order:

```json
{"version":1,"provider":"TAYARAK_SIGNED_MOCK_V1","eventId":"sandbox_event_0123456789abcdef","intentId":"synthetic-intent","claimId":"synthetic-claim","purpose":"GOODS_PRINCIPAL","flow":"CUSTOMER_TO_MERCHANT","amountPiasters":12345,"currency":"EGP","payerKind":"CUSTOMER","payerId":"synthetic-customer","payeeKind":"MERCHANT_BRANCH","payeeId":"synthetic-branch","outcome":"CONFIRMED","occurredAt":"2026-11-22T00:00:00.000Z","isSandbox":true}
```

The example timestamp is illustrative and is stale outside its verification window. The body is1..4096 bytes. Signature is exactly `v1=<64 lowercase hex HMAC-SHA256 characters>`, computed over the exact raw body with the decoded32-byte key. Comparison uses timingSafeEqual on equal-size digests. Signature is checked before strict UTF-8 decoding/JSON interpretation. Canonical encoding rejects duplicate/unknown/reordered keys, whitespace/escape aliases and alternate numeric encodings, even with a correct HMAC. Amount is a positive integer up to2147483647 piasters. Event IDs use sandbox_event_ followed by16..80 ASCII identifier characters; party/intent/claim IDs use1..64 ASCII letters/digits/underscore/hyphen.

Only four **claim-associated incoming flows** are supported:

| Flow | Payer kind | Payee kind |
| --- | --- | --- |
| CUSTOMER_TO_MERCHANT | CUSTOMER | MERCHANT_BRANCH |
| RIDER_TO_MERCHANT | RIDER | MERCHANT_BRANCH |
| CUSTOMER_TO_RIDER | CUSTOMER | RIDER |
| CUSTOMER_TO_PLATFORM | CUSTOMER | PLATFORM |

PLATFORM payee is exactly TAYARAK_SANDBOX_PLATFORM; that identifier cannot stand in for any other party. Equal payer/payee IDs are rejected. Outgoing platform merchant/rider flows require server-created instructions and are deliberately rejected by this version; they must not be smuggled through a payer claim. Delivery fees, commission, refunds, non-EGP, pending/rejected/live/provider-specific formats are rejected.

occurredAt must be an exact valid UTC ISO string with milliseconds. The trusted receiver clock allows at most300000ms age or30000ms future skew, inclusive; invalid now values fail. Caller-provided timestamps must never replace the receiver clock. All invalid content/signature errors are generic without payload/key details. Missing configuration returns disabled. This helper does not rate-limit requests or consume events and is intentionally not exposed over HTTP.

## Required canonical consumer (C3g2+, still pending)

A future consumer must independently authorize the sender, enforce request-size/rate/HTTPS/proxy policy, retain exact raw bytes and use the server clock. Under parent/intent/claim locks it must bind all signed IDs, flow and amount to current immutable consent and the exact claim/current customer, accepted rider, or merchant branch; sender signatures alone cannot authorize money. Independent merchant/rider/customer acknowledgement and platform-instruction policy remain separate work.

The consumer must atomically record globally unique provider/event identity and payload fingerprint, claim confirmation and exact transfer/balanced journal linkage, with deterministic replay/conflict handling, current permissions, cancellation and compensation holds. Current claim states have **no VERIFIED state**. Repeating this parser returns the same immutable event and consumes nothing; it is not duplicate protection. Late retries outside the freshness window fail; any historical replay/reconciliation/key-rotation policy requires an explicit authenticated storage workflow and tests, not a relaxed timestamp check. No public fixture should write immutable finance rows and later bypass triggers to clean them.

Tests exercise all supported directions, signed tampering/wrong key/invalid signatures, gate failures, overlong/non-buffer input, malformed UTF-8/JSON, duplicate and ambiguous encodings, principal/currency/party/amount scope, exact freshness boundaries and immutable stateless output. Real-provider protocol/coverage and live financial correctness are not verified by these synthetic tests. Remaining C–G and external/business launch gates remain open.

## C3g2 follow-up

The internal parser now has a privileged sandbox-only direct-claim consumer, not a public provider webhook. It requires an independent current branch-merchant acknowledgement and atomically binds exact consent/claim/counterparty metadata to event receipt, transfer, journal and terminal claim state. Only CUSTOMER_TO_MERCHANT is consumed. Other directions, historical replay/reconciliation and real providers remain pending. See [SANDBOX_DIRECT_CONFIRMATION.md](SANDBOX_DIRECT_CONFIRMATION.md) for the exact gates, identity/replay/atomicity contract, migration11 and test boundaries. The stateless-parser statements above remain accurate for the helper itself.
