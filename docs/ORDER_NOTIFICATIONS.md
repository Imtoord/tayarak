# Sandbox order events and typed notice targets

This increment extends chat-only notices to guarded order creation, vendor acceptance/preparation/readiness and full-order cancellation requests. Dispatch offer/assignment/timeout/fallback events remain a separate pending increment. No real checkout, transfers, GPS, external messages or production rollout is enabled.

## Transaction and payload contract

`emitOrderNotice` runs inside the existing PostgreSQL order mutation transaction. Generation requires the existing sandbox-notice gate (`CHAT_SANDBOX_ENABLED=true`, NODE_ENV=test, `_test` DB and sandbox order). No API accepts a client-authored event. `ORDER_CREATED`, `VENDOR_STATUS`, `VENDOR_READY` and `ORDER_CANCELLATION` have fixed redacted Arabic titles; readiness is explicitly for **one merchant**, not a claim that all vendors are ready. Cancellation is a request, not a refund.

The historical internal table is ChatNotice. For non-chat rows its `messageId` column stores a namespaced server event dedup key, not a message reference or financial proof. Keys include the source order/request/vendor version, recipient and per-vendor target where needed. One merchant owning multiple branches receives independent suborder notices; no vendor is silently dropped. Membership lookups batch 500 branch IDs and notice inserts batch 200 rows inside the same transaction, using a branch lookup map rather than a quadratic recipient scan. These are request batches, not vendor-count caps. Existing mutation receipts/retries commit no duplicate notices. Order state/inventory and notices either commit together or roll back together.

At event time, recipients are the customer, current active branch merchants and the rider of an active assignment where applicable. Pharmacy branches are excluded. A newly granted merchant does not retroactively gain notice rows; actual current suborders remain discoverable through scoped APIs.

## Current access and navigation

Every inbox delivery/read rechecks active account/role and current ownership/branch grant/active assignment. A suspended/inactive rider profile can still receive redacted metadata for work already assigned while its account remains active; this grants no new offer, destination, chat-content, pickup or route permission. Existing map/chat/eligibility gates remain unchanged. Revoked recipients cannot acknowledge an old ID. Notice age is bounded to 24 hours from the **event**, allowing a fresh notice when an old master order requests cancellation. This does not extend the 24-hour chat-content access window. Unknown notice kinds are hidden; first in-app delivery timestamp uses a conditional update to avoid concurrent overwrite. Read state remains explicit and independent of message read acknowledgement.

Notice DTOs now include a fixed resource type: `CHAT`, `ORDER`, `VENDOR_ORDER` or `RIDER_ROUTE`. No arbitrary navigation URL is supplied. Customer UI opens its order detail, rider UI reloads its authorized current route, and merchant UI queries exactly its own suborder. Chat notices retain their separate conversation flow. Unknown targets are disabled by the new clients. Use matching updated sandbox clients for new event types; older chat-only clients are not claimed to support order events.

The merchant detail API adds safe master status and cancellation-request state, without parent destinations/customer/sibling items. Self-review also aligned regional admin detail authorization with discovery: inconsistent legacy rows require both branch and parent region grants. Explicit SUPER_ADMIN global scope is retained. UI displays branch preparation and whole-order status separately, never treating a preserved READY snapshot as absence of a cancellation request.

## Retention / evidence / continuation

No schema/dependency change. The named sandbox chat cleanup deliberately preserves all non-chat notice kinds; production/non-chat erasure policy remains pending. No automatic purge or external outbox sender is introduced. Roll back these application additions without dropping B2c tables.

Tests cover two and 30 vendors owned by one merchant, unrelated merchant denial, exact event counts, readiness, cancellation replay with same/different keys, current grant revocation, safe detail payloads, late cancellation notifications and legacy cross-region admin detail denial. Shared Flutter widget tests prove typed order callback navigation, unknown target disabling and a narrow 360px viewport, in addition to notice read/privacy clearing. Existing money/dispatch/chat regressions remain required. No fresh browser/device screenshots are claimed; current browser automation and Android SDK remain unavailable.

Next: dispatch offer/accept/reject/expiry/admin-fallback notices with event-specific pre/post-accept scopes and safe resource navigation. Then remaining protected notification retention/abuse hardening and Phase C sandbox funding/ledger. C–G remain incomplete; use the committed autonomous state to resume without rediscovery.

Client self-review fix: connected rider clears cached profile/route after authorization/not-found/conflict/disabled responses, not only 401. Its widget scenario verifies that a previously accepted map disappears after a 403 refresh; network errors still remain distinguishable from fresh authoritative data. No device GPS is sent.

Observed validation: 116 local tests passed (79 API/provider/PostgreSQL, 8 domain, 9 web, 9 shared Dart/widget, 5 customer, 6 rider), API/admin builds and all affected analyzers/lint, frozen locks/format/repo checks passed. Customer default web release passed; final rider denied-cache fix was analyzed/tested and rebuilt with `--no-wasm-dry-run` (no runtime Wasm claim). Running Next/API smoke passed 45 checks; owned-fixture cleanup confirmed. No schema/dependency change, no new live/provider/device claims.
