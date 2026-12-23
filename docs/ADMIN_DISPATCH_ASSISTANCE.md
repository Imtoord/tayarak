# Admin assistance and versioned offers (sandbox)

Implemented on `codex/b2c-admin-fallback`, stacked on dispatch rider PR #14. No production flag, payment, schema or dependency change. Existing five migrations remain sufficient.

## Contract

`ADMIN_ASSISTANCE` is persisted in the same transaction as dispatch escalation, only for sandbox orders under the existing test-database notification gate. It targets active regional ADMIN accounts and explicit global SUPER_ADMIN accounts. SUPPORT does not inherit dispatch powers. A job must be in ADMIN with no unexpired open offer. The event key hashes the sorted offer-state/expiry history, avoiding duplicates when only the job version/audit changes, while permitting a new notice after a later exhausted manual-offer cycle. Inserts are batched at 200; this is not a vendor limit.

Delivery/read rechecks the current active role, region membership, exact job/order relationship and matching parent region. Titles are generic; no customer address, GPS, phone, message content, cargo or audit reason. The inbox returns `resourceType=ADMIN_DISPATCH`, authorized `regionId`, and the job ID as `channel`. Event visibility lasts 24 hours. This does not expose order/chat/map contents or confer assignment authority. Revoking a grant hides previously issued notices. Non-chat notices remain held by the existing retention policy; they are not silently erased by the chat-only purge CLI. Production retention and moderation operations still require approval.

`GET /api/admin/dispatch/jobs/:id` is a no-store, region-scoped direct lookup, including for older notice targets outside the latest-100 monitor window. Both direct and list reads verify the parent order region. The list still returns an array (latest 100), now with deliberately selected metadata: id, orderId, regionId, state, version, updatedAt; order sandbox/region/vehicle; and offer id/riderId/state/expiry. Raw job reason, audit event detail and customer/order contents are excluded. Consumers relying on the old unrestricted monitor `events`/`reason` fields must migrate to the selected contract; no current client uses them.

`POST /api/admin/dispatch/jobs/:id/manual-assign` keeps its existing URL and creates an **offer requiring explicit rider acceptance**. Optional `expectedVersion` is a nonnegative integer; legacy callers implicitly fence the version observed at request start. Stale versions return 409, including after asynchronous road ranking or another admin command. Current region grant and actor activity/role are rechecked after ranking. Exact actor/key/body replay returns the original result before recalculating eligibility or rejecting the old expected version. Conflicting reuse returns 409. Parent-order then rider lock order is preserved. Current cancellation, rider, vehicle, policy, freshness, cash/cargo/custody and acceptance checks remain authoritative.

## Interface

`/operations` adds a Cairo/Arabic RTL assistance inbox and dispatch desk alongside the scoped route viewer. It explicitly shows the latest-100 limit, independently opens notice targets, refreshes before displaying a selected job and, after a refusal, reads the lists and the same job again while keeping the reason on screen. A list that could not be read is never shown as an empty one. It labels sandbox state, current job version, offer state and vehicle, and the expiry of an offer that really runs out (a staff offer; an automatic one waits for its Rider). The form is available only for sandbox jobs without a live pending offer, excluding assigned/frozen jobs. Listed candidates must be active, online, consent/freshness eligible and use the selected vehicle; the server still evaluates route, cash and capacity. No client distance or final eligibility is trusted.

An uncertain transport/server response retains the exact command/body/key and disables new selection until retry resolves. A lost browser session does not persist credentials/commands; operators must reconcile the job before creating a new command. An explicit API denial clears the pending command, and the desk reads the job again by itself. No automatic accept, transfer, tick loop, live message push or financial action is performed.

## Verification and remaining work

Focused PostgreSQL/HTTP tests cover scoped/global recipients, excluded support/foreign/customer roles, grant revocation, cycle dedup/new exhausted cycle, redacted direct targets, stale versions, same-key replay, concurrent admin commands and grant revocation while routing waits. Existing routing, custody, money and assignment concurrency regressions are retained. Running Next/API smoke exercises the scoped target, rejection/escalation, manual offer/replay/conflict and unchanged active assignment count. Record final results in AUTONOMOUS_EXECUTION rather than assuming passes.

Fresh browser interaction/visual capture and Android device checks are unavailable in this environment; HTTP/static builds are not substitutes. Remaining work includes notification production retention/abuse delivery operations, finance C, physical custody/recovery D, settlement E, hardening F and integrated readiness G. Production providers, legal/business policy and credentials stay external gates.

## Real orders (1.0.0 QA, B1)

The desk on `/operations` now acts on real shop orders and parcels exactly as on sandbox ones: restart the automatic search of a job waiting for staff, or offer it to one eligible Rider, with the same region grant, version fence, written reason and audit (see DISPATCH_NOTIFICATIONS.md, "Search rounds and retries"). Before, a real job showed «غير متاح للإرسال من الشاشة» and no action. Decision helper: `apps/admin/src/app/dispatch-actions.mjs`.
