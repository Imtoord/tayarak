# B2a — sandbox persisted chat foundation

Based on B1 `c09afb1` (PR #7, backend and all three Flutter CI jobs successful). This is a backend increment, not completion of B2. No chat screen, Socket.IO, notification outbox, external push, attachments or live messages are implemented here.

## Contract and isolation

`/api/orders/:orderId/chat/:channel` requires the existing bearer session. `channel=rider` requires an active accepted assignment, an active rider, and the actual customer or assigned rider. A vendor-order ID as channel requires that exact parent order and customer or current branch membership. Riders cannot access vendor conversations. Admin/support/finance roles have no implicit chat access. Pharmacy branch chat is blocked. Every read, send, replay and read acknowledgement rechecks current permissions; old cursors/keys never grant access. No phone, destination or peer user ID is returned.

- GET, optional `before=<positive sequence>`: up to 20 messages ascending within the page, older-page cursor, own-message flag, role, timestamp, unread count, closed/sandbox status. HTTP reads are not labelled as delivered/read automatically.
- POST `{ "text": "..." }`, required actor-scoped `Idempotency-Key`: 1–1000 trimmed characters, no attachments/control or bidi override characters. Literal text only; future clients must render it as text, never HTML. Identical retries return the same receipt; changed conversation/body with a reused key conflicts. Replays still require current access.
- POST `/read` `{ "sequence": 123 }`: acknowledges only a sequence in the authorized conversation. A monotonic per-actor watermark clears unread messages; this is an acknowledgement, not proof that money was received or goods delivered.

Messages persist in PostgreSQL; per-order row locks and per-sender advisory locks serialize duplicate writes and a database-backed 20-message/minute limit. Audit events contain no message text. No general mutation receipt stores private message content. Response bodies are no-store. There is no public socket room, public feed or push preview. Measured foreground polling with reconnect/resync is planned for B2b; no realtime transport claim is made.

## Disabled production and retention

`CHAT_SANDBOX_ENABLED=false` by default. Enabling it additionally requires `NODE_ENV=test`, a `_test` database and an `isSandbox` order. Normal production requests fail closed even with the environment flag. No production policy is inferred from the sandbox settings.

Sandbox access expires 24 hours after order creation. DELIVERED/CANCELLED/DISPUTED closes new sends immediately, with reads available only within that window; a cancellation request itself can retain communication for coordination. Inactive/reassigned riders lose access immediately. These are explicit reversible sandbox assumptions pending business/privacy review. Access expiry is **not physical erasure**: automatic retention deletion, legal holds, encrypted private storage/backup policy, block/report/moderation and post-completion production window remain launch blockers. No actual medical/payment evidence should enter this test feature.

## Migration and rollback

`20261121140000_sandbox_chat` adds ChatMessage and ChatRead, an integer sequence/index, per-sender key uniqueness, body/sequence constraints and order foreign keys. Sender IDs are opaque historical actor references; current active identity is always rechecked by the API. Order deletion cascades only these sandbox chat rows, allowing exact isolated fixture cleanup. No financial records are modified.

Apply with `pnpm db:migrate` and `pnpm db:migrate:test` to separated databases. Rollback application first disables access. A destructive schema rollback would drop ChatRead then ChatMessage after an approved backup/export and confirmation that sandbox messages may be discarded; never silently run that against production. This change does not require deleting existing records.

## Verification and continuation

Local result: 77 API/provider/PostgreSQL tests + 8 domain + 9 web = 94 tests passed in this increment. API build, workspace lint, frozen pnpm install, schema validation, both database migrations and both database/schema drift checks passed. Repository/diff checks passed. No new dependency; Flutter source unchanged and its 17 B1 tests/three CI jobs remain the latest mobile evidence, not newly rerun here.

`pnpm test` includes `test/chat.test.mjs`, a real PostgreSQL/HTTP scenario exercising cross-customer/role/channel isolation, current branch/assignment revocation, concurrent duplicate sends, changed-key replay, no-store, unread acknowledgement, stable history pagination, rate limit, closure, expiry and non-sandbox/off gates. Routing and payments are not called. Existing Phase 1–3 regressions remain required. Flutter is unchanged from B1's green CI; no new device/browser capture is claimed for this backend increment.

Next B2b: typed customer/rider/merchant text interfaces, bounded foreground refresh/reconnect, delivery/read UI with honest semantics, abuse/block/report workflow and privacy-safe durable notification outbox. Then C–F remain in MASTER_EXECUTION_PLAN.md. Do not mark B2 or the master assignment complete based on this backend foundation.
