# B2c initial increment: sandbox safety and chat notification delivery

Base main `f880d76` includes A1/A2/B1/B2a/B2b. This extends existing sandbox chat; all original production gates remain mandatory. It is not live messaging, external push, a complete moderation service or all B2c events.

## API

- POST `/api/orders/:orderId/chat/:channel/block` `{blocked:boolean}`: current participant controls only their own block. Either participant's active block closes new sends for everyone in this order/channel, preserving history. Unblocking cannot clear someone else's block or a moderation pause. Order locking serializes sends/block changes. Duplicate state setting is safe; audit entries record actor/action, no message text.
- POST same path `/reports` `{messageId,reason}`: current participant can report only a peer message in that exact conversation. One immutable report per reporter/message; replay returns existing ID/state, never changes the original reason. At most ten new reports per actor/hour; actor advisory locks prevent multi-order race bypass. Reasons are private, bounded 500 characters, not copied into notifications/logs.
- GET `/api/chat-reports?regionId=...&before=...`: bounded 20 metadata rows, ID pagination. SUPPORT/ADMIN must have a current region grant; SUPER_ADMIN is explicit global privilege. No message/complaint content in the list.
- GET `/api/chat-reports/:id`: rechecks current role/activity, region grant, sandbox order and 24-hour window, audits access and exposes only the reported message and complaint. This never grants unrestricted chat history access.
- POST same report path `{status:PAUSED|DISMISSED,expectedVersion,reason}`: optimistic moderation decision; action/actor/prior version audited. A PAUSED report prevents sending; dismissing one cannot override a separate active report/block. Free-form review reason is validated but not retained; structured action history is retained. Private moderator-note retention is deferred pending policy, not silently logged.
- GET `/api/notifications?before=...`: exact recipient's redacted chat inbox/durable local-delivery outbox, up to 20 scanned rows/page. Each row rechecks current participant access before delivery; revoked rows disappear and cannot be acknowledged. Page cursor advances over filtered rows, allowing an empty intermediate page without leaking another recipient's items. `unreadOnPage` is explicitly page-local, not a fabricated global count.
- POST `/api/notifications/:id/read`: recipient-scoped, current permission rechecked, repeated acknowledgements safe. Notice read state is separate from chat read state.

New messages and per-current-recipient ChatNotice rows commit in one PostgreSQL transaction, with unique recipient/message keys. Duplicate message replay creates no additional notice. Notices contain constant kind/title and opaque scoped resource references; no body, phone, destination, complaint or payment proof. Pending rows are durable until successful authorized in-app delivery (`deliveredAt`); they are not sent to FCM/SMS, and no external worker is installed. Offline clients resync by reading their inbox. Delivery does not mean a person read it.

## Schema / cleanup / boundaries

Migration `20261121160000_chat_safety_notices` additively creates ChatBlock, ChatReport and ChatNotice with order foreign keys/cascade, report/event dedup and bounded-list indexes. Existing data is preserved. Apply separated dev/test migrations; check schema drift. Roll application back first (access disabled); dropping these tables requires an explicitly approved sandbox data disposition/backup. No down/drop/reset is automatically executed.

Sandbox visibility expires 24 hours after order creation, and notices also expire for access after 24 hours from creation. **This is not erasure.** Future cleanup must run from a controlled operator job with bounded batches, retention/legal-hold checks, backup/restore implications and receipt/audit linkage, never destructive normal startup. Reports/content have no approved production retention. Production real messaging stays disabled until retention, protected storage, abuse response and appeal/escalation policy are reviewed.

Revoked assignment/branch/region grants take effect on the next API operation. An already displayed device screen cannot be remotely erased; foreground refresh/session cleanup must remove it on denial. No real medical/payment information belongs in fixtures. No new SDK/keys or external provider calls.

## Verification / remaining work

Real PostgreSQL/HTTP tests extend the existing chat scenario: redacted atomic notice creation and duplicate replay, read ownership, assignment revocation hiding notices, block/unblock and send denial, duplicate reports, support region grant/revocation, reported-message-only review, moderator pause/dismissal and stale-version conflict. Existing cancellation and cross-order tests remain required. No Flutter code changes in this backend increment; prior mobile evidence remains explicitly historical.

Continue immediately with B2d interfaces for this API, then add non-chat order/dispatch/readiness notification events with tested event-specific recipient scopes, durable event replay and retention controls. These events are not implemented merely because chat notices exist. C–G follow the autonomous tracker. No automatic scheduler is created by that tracker.

Follow-up: [controlled sandbox retention](SANDBOX_CHAT_RETENTION.md) implements explicit named-order, dry-run-first bounded erasure, skipping all reported orders and unknown event kinds. Production retention/report/backup policy remains unapproved; no startup purge is installed.
