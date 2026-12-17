# Sandbox dispatch rider notices

Stacked on PR #13, not assumed merged. This covers exact-rider offered/accepted/rejected/expired/revoked metadata and customer/merchant notice of **explicit rider acceptance**. Regional admin fallback notices/operations UI are still the next increment; no claim that all B2c is complete.

The existing transactional dispatch audit helper now reconciles rider notice rows after state changes. Offline withdrawal, cancellation freezing and the early cancellation branch also invoke the same helper. No external call occurs inside these notification transactions. Source offers are scoped to a sandbox job and active RIDER account, with a 24-hour offer-expiry lookback; an already-expired `OFFERED` row cannot generate a fresh availability notice before expiry processing. State+offer+expiry keys and recipient uniqueness prevent duplicate rows across retries/reconciliation, and allow a genuine manual reoffer with a new expiry. Inserts use 200-row batches without silently dropping recipients.

Payloads have fixed Arabic titles, opaque order ID, `channel=offers`, `resourceType=RIDER_WORK`, read state and server timestamp. They do not forward dispatch audit details, addresses, coordinates, customer phone, products, cargo or provider data. Current active account/role and ownership of an offer for that order are rechecked for every delivery/read. Closed-offer metadata may remain visible within the notification window, but grants no assignment, chat, map destination, new offer or pickup permission. A role change removes access. Expired/revoked notices do not pretend that an offer is currently actionable.

Opening a rider-work notice reloads the existing authorized self/offers/route screen. The client does not open a customer chat or accept anything automatically. Actual acceptance still rechecks quote, policy, route, capacity, cash, cargo and deadlines on the server. Only after assignment commits does `ORDER_ASSIGNED` notify the customer/authorized branches/current assigned rider through existing typed targets. No silent reassignment is introduced.

No schema/dependency/config change; all existing `CHAT_SANDBOX_ENABLED`/NODE_ENV/test-DB/order gates remain mandatory. No FCM/SMS/push, real checkout/funds, device GPS, production deployment or merge. The named chat cleanup still preserves these non-chat rows; reviewed notification retention/backup policy remains pending. Roll back these application changes without deleting B2c tables.

## Verification / continuation

Focused PostgreSQL/HTTP coverage exercises first offer privacy, wrong-recipient read denial, repeated advance/accept dedup, customer assignment notice, rejection, expiry, offline revocation, cancellation before acceptance and role revocation. The shared widget test proves typed rider-work refresh without opening a conversation and runs with Arabic RTL localization. Root regression/build results and exact last safe commit are recorded in the autonomous trackers after execution.

Existing browser/device tooling limitations remain: no fresh manual browser/device capture, Android SDK absent; HTTP/widget checks are separate evidence. Next immediately: region-scoped admin fallback notice inbox and safe operational job view/manual **offer** (not assignment), then remaining notification retention/security and Phase C sandbox finance. Owner-only live/provider/legal/device gates stay off.

Concurrency self-review: metadata inserts reference the parent order, so advance/rejection/manual expiry/offline revocation now acquire parent-order locks before dependent writes, consistent with acceptance/cancellation. Selected rider locks are ordered for group waves. Ranking and manual offers recheck operation/policy versions, active/online role and fresh consented location after routing awaits. A held mock-routing test proves offline/consent revocation cannot publish an old offer. Acceptance/financial/custody rules are not weakened.

Observed result: 120 local tests passed, including two additional concurrency/privacy scenarios; API build/lint, all affected Flutter analyze and both release web builds (`--no-wasm-dry-run`) passed. Frozen/repo/format/diff checks passed; running Next/API smoke passed 45 checks and exact fixture cleanup confirmed. Parent PR13 CI green. No new admin build, migration, dependency, manual browser/device or runtime Wasm verification is claimed.

Admin fallback notices and the versioned sandbox manual-offer desk are implemented in the next stacked increment; see [ADMIN_DISPATCH_ASSISTANCE.md](ADMIN_DISPATCH_ASSISTANCE.md). This does not complete production notification/retention operations.

## Search rounds and retries (1.0.0 QA, B1 and B2)

Real orders (shop orders and parcels) and sandbox orders use the same automatic search (`apps/api/src/logistics/dispatch.ts`, `dispatchRetry`):

0. **The shop first (owner, 16 December 2026):** a real shop order goes to the Riders only after every shop in it accepted it. Until then its job waits quietly: no offer, no staff alert. `DispatchJob.searchFrom` records when the search may start, and the retry window and the staff bell count from it. Shops that are slow to accept show under «محلات متأخرة في قبول طلبات حقيقية». Parcels and sandbox orders are unchanged.
1. **Open offers (owner, 15 December 2026):** every eligible Rider (the 20 nearest are checked) gets the offer at once, and it stays on their screen until one of them accepts. The first acceptance wins; the others' offers are revoked, and a Rider who presses «قبول» afterwards gets `409 Another Rider already took this order` («الطلب ده اتقبل من مندوب تاني»). Every 20 seconds the worker adds Riders who came online since. A "no" takes it off that Rider's screen only. An offer still ends after an hour (`openOfferMs`). Before this, round 1 went to one Rider for the policy's `offerTtlSeconds` (60 s on staging) and later rounds to `groupSize` Riders; Riders saw an order for under a minute and it was gone.
2. **Staff's bell:** after 10 minutes without an acceptance the order also counts as «طلبات محتاجة توزيع يدوي» in the bell and the overview, while the offers stay. Staff may then offer it to one chosen Rider, which replaces the open offers; that offer keeps `offerTtlSeconds` («مهلة عرض الإدارة لمندوب بعينه»). `groupSize` is no longer used by the automatic search.
3. **Retrying instead of giving up:** a Rider who let an offer expire may be asked **once more** in the same cycle, and only after a 2-minute cool-down; a Rider who said "no" is not asked again in that cycle. When nobody is free, the worker keeps the job searching and tries every round (5 s) for **10 minutes** from the start of the cycle, with at most **4 rounds** per cycle.
4. **ADMIN:** after the window or the round cap, the job goes to staff (`ADMIN_ASSISTANCE_REQUIRED` and the admin notice). A staff "tick" (`POST /api/admin/dispatch/tick/:regionId`) and a new job's first match do not wait: with nobody eligible they go to ADMIN at once, as before.

Before this, one expired 60 s offer to the only Rider online sent a real order straight to ADMIN (every Rider already offered was excluded for good), and the portal then offered no action for real orders.

**Staff actions** (`/operations` → «مراجعة المهمة», regional ADMIN or SUPER_ADMIN, reason required, idempotency key, audited as dispatch events with the actor):
- **Restart the automatic search:** `POST /api/admin/dispatch/orders/:orderId/match` on a job in ADMIN with no open offer starts a fresh cycle (`DISPATCH_RESTARTED`, state back to SINGLE, older offers expired). The restart searches patiently (the retry window applies). 409 while an offer is still open.
- **Offer one chosen Rider:** `POST /api/admin/dispatch/jobs/:id/manual-assign` (unchanged; see ADMIN_DISPATCH_ASSISTANCE.md). Still only an offer: the order is assigned when that Rider accepts.

Order-anything (`AnythingOrder`) has its own open-offer flow and is not a dispatch job; it is not changed here. Tests: `apps/api/test/dispatch-retry.test.mjs`, `apps/admin/test/dispatch-actions.test.mjs`.
