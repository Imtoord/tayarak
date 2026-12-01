<!-- Verified baseline 2026-11-21: main f880d76 includes PRs 1–3 and 5–9. Historical sections below retain earlier evidence; current authority: docs/AUTONOMOUS_EXECUTION.md. -->
# Implementation plan — source of truth for Codex

## Current work: **D3x independent customer delivery confirmation and scoped APIs** (stacked review increment)

Owner priority: complete the [synthetic delivery lifecycle and integration milestone](docs/DELIVERY_LIFECYCLE_MILESTONE.md) before unrelated roadmap work, then audit the open stack earliest-first. Current verified details and unfinished acceptance criteria are recorded there and in the execution-state JSON.

PRs #10–#35 add sandbox chat safety/notices, guarded funding storage, canonical incoming confirmation, outgoing controls/evidence/quarantine, independent beneficiary receipt APIs/clients and a mixed-isolation financial synchronization fix. Main3ba1d55 now includes owner-merged PR10–29 (fresh merge-commit check; AGENTS/master unchanged); PR30 onward remain stacked review branches. The current [read-only outgoing posting assessment](docs/SANDBOX_OUTGOING_POSTING_ASSESSMENT.md) evaluates exact proof/receipt/current authority and canonical principal/reservations without money writes. C3g6c3b implements atomic canonical sandbox posting, original Rider cash recovery recognition and late-evidence holds that preserve all posted facts. C3g6c4 connects explicit independent finance completion controls with strict assessment/consent and frozen uncertain retries. C5a adds structured financial exception review history with no monetary/hold-release authority. C5b connects current-category-bound structured reviews with private history and exact uncertainty/legacy retries. Next audited actual resolution/returns/custody/fees/settlement and remaining D–G. PR41 adds gated synthetic quote capabilities and current-customer/total fixes; D1b connects the branded private Flutter preview. D2a fixes raw checkout authority; D2b provides a nonce-owned financial lab; D2c atomically binds quote/cart and every branch funding consent to a test order. D2d connects typed private RTL all-branch funding review and an explicit simulated test-order action, verified in the compiled JS browser. D3a adds a pure internal per-branch pickup prerequisite projection; D3b connects a flag-gated, current-Rider-only consistent canonical database read with final publication fences. D3c reproduces application-clock skew in genuine reacceptance and binds future assignment/event timestamps to one database instant without relaxing evidence. D3d adds the pure independent merchant/Rider event contract and current append prerequisites; D3e adds owned immutable merchant-only declaration storage and all-mode binding/mixed-isolation guards; D3i now adds owned synthetic independent Rider ACK storage and atomic route/status effects; scoped acknowledgement/history APIs and clients are next. No ordinary/public physical pickup action is enabled. These work IDs do not mean master Slice D is complete. Owned quote-bound sandbox checkout/upfront consent is implemented; production address/service/stock lifecycle, physical cancellation/returns/disputes and launch gates remain. See the [exact current tracker](docs/AUTONOMOUS_EXECUTION_STATE.json); C–G remain incomplete and live funds/checkout remain disabled.

Phase 3 was merged in PR #3 (`ab4cee1`); latest main at start was `16c3538`. Execute the remaining assignment in review-sized slices per [master execution plan](docs/MASTER_EXECUTION_PLAN.md). A1 adds the branded Flutter apps and map simulations; A2 provides authorized Directions; B1 connects scoped client journeys and maps. See [connected scope and continuation](docs/CONNECTED_CLIENTS.md). Live checkout, finance, real GPS clients and production deployment remain off. B2 chat/notifications, Android device checks and C–F remain outstanding; do not claim the master plan complete.

D3f PR52 connects the [owned merchant declaration API](docs/SANDBOX_CUSTODY_DECLARATIONS.md) with current branch/role/ownership publication checks and exact uncertain command replay. It preserves the existing immutable storage guards; independent Rider acknowledgement, atomic remaining-route effects and physical clients remain pending. The separate [build-tool security repair](docs/BUILD_TOOL_SECURITY.md) scopes patched glob/minimatch to Nest CLI and adds observable cancellation/asset compatibility regressions; do not remove checks or call billing-blocked Actions successful.

D3g adds unused [pure remaining-route preparation](docs/PICKUP_ROUTE_PROGRESS.md), retaining all sibling masters and carried cargo while projecting only the first intended pickup away with freshly recomputed ordered road legs. It does not enable custody acknowledgement, update statuses or publish a new route. A future forward-migration/API transaction must independently authenticate the original Rider, recheck canonical funding and apply acknowledgement plus vendor/master/route effects atomically.

D3h first fixes [remaining merchant preparation/current authority](docs/PARTIAL_PICKUP_PREPARATION.md): PICKING_UP must not prevent an unpicked sibling completing its existing preparation sequence. Current role/activation/branch/region rights are rechecked and transactionally locked, with final scoped receipt publication. D3i supplies independent atomic storage/status/route integration only in nonce-owned synthetic schemas; ordinary/public acknowledgement remains blocked.

## Phase 3 — Vehicle Pricing, Road Routing & Smart Hybrid Multi-Order Dispatch (merged)

Follow-up A2 adds scoped map route reads, GraphHopper Directions geometry (off by default) and post-provider authorization/version fences; see [contract/setup](docs/ROUTE_GEOMETRY.md). A1 PR #5 and A2 PR #6 have green GitHub backend/Flutter checks; both PRs were owner-merged in main f880d76; no automatic merge was performed. B1 implements [connected client journeys and map synchronization](docs/CONNECTED_CLIENTS.md), with 110 local tests; chat/notifications, real-device GPS, financial/custody workflows and live provider verification remain outstanding. Continue with B2 scoped text chat and notification outbox, then C–F in reviewable increments.

Started from main `3850b00`, including merged Phase 2 and order discovery. Its backend implementation is merged; no Phase 4 financial workflow has been enabled.

### Phase 3 scope and verification
1. Four vehicle classes, explicit road-provider abstraction and GraphHopper adapter; fail closed on unreliable data. Optimize unlimited-vendor pickup plans with a documented heuristic and provider matrix blocking.
2. Immutable, expiring quotes from server inventory/cargo/readiness, versioned admin tariffs and policies. Bind quotes and enqueue jobs atomically with sandbox checkout. Keep live customer ordering disabled.
3. Durable best-first, small-group and admin-assisted explicit offers; transactional acceptance and shared routes across complete master orders. Enforce per-vehicle/rider limits, cargo capacity, readiness, deadlines, road detours and cash exposure.
4. Scoped rider availability/consent/location and admin policy/rider/monitoring APIs, audit/history and cancellation freezes. No dashboard UI, silent additions, custody transfers or money settlement.
5. Real PostgreSQL/HTTP tests with explicitly mocked routing: 1/4/30 vendors, all vehicles, quotes, batching, limits, detours, concurrency, timeout, fallback, permissions and cancellation. Run build, lint, migrations/drift and all tests; record exact outcomes in `docs/PHASE3_RESULTS.md`.

API/setup, migration/rollback and known launch gates are in `docs/PHASE3.md`. Real provider credentials/coverage, physical custody/proof and assignment closure/recovery, production inventory lifecycle and privacy/abuse controls remain unverified. These are explicit live-ordering gates, not claims of production readiness.

## Phase 2 — Catalog and Master Orders (completed and merged)

Phase 1 was merged into main as `4778d74`. Its results remain in `docs/PHASE1_RESULTS.md`.

Phase 2 build, lint, database validation/migrations/drift checks and all 52 tests passed locally, including eight follow-up tests for paginated customer order history and branch/region-scoped vendor discovery. Both databases received its migration, immutable-snapshot trigger and validated constraints; discovery added no schema changes. See `docs/PHASE2.md` for its API/test-only checkout boundary and migration/rollback notes, and `docs/PHASE2_RESULTS.md` for its results. PR #2 was merged into main before Phase 3 began.

### Phase 2 scope
1. Secure, branch-scoped product management with explicit administrative approval, integer prices, inventory and optimistic versions.
2. One versioned customer cart with 1..N vendors within a configured region; validate availability and price acknowledgement.
3. Atomic master/vendor/item creation, server price snapshots, stock deductions and actor-scoped idempotency; preserve all suborders.
4. Sequential vendor preparation states, optimistic concurrency and master confirmation aggregation; full-order cancellation requests without refunds or erased delivery/pickup history.
5. Keep live checkout and live preparation blocked until Phase 3 validated quotes. Exercise order creation only with explicit test mode and a dedicated test database, labelling all such orders as sandbox.
6. Integration tests for 1/4/30 vendors, duplicates, inventory/cart/state/cancellation races, permissions, unavailable/regulated products, snapshots and live-checkout closure. Run builds, type checks, all tests and DB checks; document migration/rollback.

### Phase 2 exclusions
No real payments, dispatch, routing, actual refunds, production inventory reservations, final delivery quotes, checkout UI or mobile apps. No automatic PR merge.

## Phase 1 (completed)

### Scope
1. Inspect the current starter structure, validate existing Nest/Next dependency setup, and fix only actual build/test issues.
2. Validate draft Prisma schema with installed Prisma and create a first reviewed PostgreSQL migration.
3. Add PrismaService with safe lifecycle and a DB readiness endpoint separate from liveness.
4. Add minimal authentication scaffolding, secure role model (customer/merchant/rider/admin) and region/branch scoping. Do not implement unreviewed real auth shortcuts.
5. Write tests for one master order and 1/4/30 suborders at persistence layer (do not implement public checkout yet if scope grows).
6. Update docs and migration instructions and clearly report commands actually run.

### Out of scope for this phase
Real payments, final quotes, geocoding, live dispatch, merchant cash transfers, pharmacy prescriptions, production-ready authentication UX, and mobile apps.

### Exit criteria
- `pnpm install`, `pnpm build`, `pnpm test`, `pnpm lint` pass or blockers documented accurately.
- Migrated local test database and clear instructions for bringing it up and resetting.
- Permission tests and data ownership for one customer and vendor branch.
- No fake production data or claims; role-based data restrictions exist.

## Next phases
Sandbox customer/rider/merchant chat interfaces are implemented in the next stacked increment; see [CHAT_CLIENTS.md](docs/CHAT_CLIENTS.md). B2a PR #8 has green CI. Next: abuse controls and redacted durable notifications; real messaging, C–F and launch gates remain outstanding.

Connected journeys B1 (PR #7) passed backend/Flutter CI. B2a adds the [persisted sandbox chat API](docs/SCOPED_CHAT.md), current participant checks, idempotency, unread acknowledgement and bounded history. It remains unavailable for production. Continue B2b with typed chat interfaces, foreground resync, blocking/reporting and a redacted durable notification outbox; C–F remain outstanding.

See `docs/MVP_PHASES.md`; complete one at a time and seek product owner review of financial policy transitions.

D3i adds [owned atomic independent Rider pickup storage](docs/SANDBOX_PICKUP_ACK_STORAGE.md), exact original merchant declaration/Rider/acceptance and canonical funding guards, all-master remaining-route/cargo validation, cancellation preservation and immutable history. Forward32 adds the protocol; forward33 corrects native parent update time without editing applied32. Full47 funded-checkout tests pass including13 new cases; final workspace/runtime verification is tracked separately. Current public dev/test have33 migrations/no drift with all four applied custody migration hashes unchanged. Next scoped authenticated Rider ACK/history facade and clients, then audited returns/recovery/settlements. No real custody, live money, provider, merge or deployment enabled.

D3j connects [default-off original-Rider custody history](docs/SANDBOX_CUSTODY_HISTORY.md), distinguishing EMPTY/DECLARED/ACKNOWLEDGED in a bounded private no-store DTO. A final current actor/owner/exact accepted binding/state fence withholds stale post-ACK/cancellation snapshots; no action/financial/provider authority. Focused8 pass; full verification tracked separately. Next exact ACK command and clients, then delivery/returns/recovery/settlement and C–G.

D3k adds [owned exact independent Rider ACK prerequisites/command](docs/SANDBOX_PICKUP_ACK_API.md), disabled by default with live roads disabled/injected synthetic matrices only. Server-derived bindings, fresh native pretransaction route projection, unchanged atomic storage guards and exact uncertain receipt/current publication checks preserve all money/cancellation/shared cargo/history controls.14 facade cases pass; full verification tracked separately. Clients/current-branch history/delivery/returns/recovery/settlement and master C–G remain.

D3k review additionally reproduced a real sibling-cargo INSERT/stale ACK anomaly after the first432 root passed. Forward34 closes accepted/financially bound INSERT/DELETE sets and mixed-isolation seal races without business-version/money changes; private75+135 pass, frozen e2aeee9e applied bothDBs/34 migrations/all5 hashes match. Final436-root/98-runtime results tracked separately; never edit applied34.

D3l adds [minimal owned current-branch Merchant custody history](docs/SANDBOX_MERCHANT_CUSTODY_HISTORY.md) with a fixed Merchant audience and final active reader/exact branch grant/state fences. Existing Rider/ACK routes retain their fixed Rider audience; a colleague may read but cannot replace the original independent declaration actor. Historical closed branches/inactive Riders retain evidence without any action/refund. Corrected8 new cases pass; full verification tracked separately. No new SQL/dependency/flag/client action; next explicit private custody clients.


D3m connects [private original-Rider pickup/history screens](docs/SANDBOX_RIDER_PICKUP_CLIENT.md) with current owned availability, Cairo display, strict typed/session-bound contracts, explicit consent and frozen exact uncertain retry;543 fresh tests/101 running checks/builds/security/migration hashes/cleanup pass. No live operation or SQL/dependency change. Next D3n Merchant declaration/history UI, then notices/historical discovery/delivery/returns/recovery/settlements and remaining C–G. Actions account billing still blocks CI; no manual reruns, spending, merge or deployment.


D3n connects [current-branch Merchant declaration/history UI](docs/SANDBOX_MERCHANT_CUSTODY_CLIENT.md) with session revision, typed minimal synthetic data, preserved original/colleague/former-Rider authorship, explicit consent and exact uncertain retry.466 Node tests/50 latest web/101 runtime/public default-off browser/build/lint/migration hashes/cleanup pass;559 cumulative including unchanged D3m native93. Private enabled browser handover, notices/historical discovery/delivery/returns/recovery/settlement and C–G remain. No server/SQL/dependency/live/provider/money change; Actions billing still blocks CI, no manual reruns/spend/merge/deploy.


D3o adds an [explicit opt-in owned pickup scenario](docs/OWNED_PICKUP_SCENARIO.md) using existing canonical APIs, original independent Rider acceptance and signed synthetic confirmations, with no seeded custody events.561 fresh tests/101 runtime/2 actual browser branch handovers/4 events/security/34hashes pass. All new scopes cleaned/public19 tables zero; one pre-existing interrupted schema retained for ownership review, no global scratch0 claim. Five licensed/pinned UI references prepared; next dependent-history/responsive/accessibility polish, then notices/historical discovery/delivery/returns/recovery/settlement and C–G. Last Actions billing blocker persists as last confirmed; no manual rerun/spend/merge/deploy/live operations.


D3p applies [five pinned licensed UI references](docs/UI_REFERENCE_REPOS.md) to bounded Rider layout, branch labels/hints and accessible RTL Merchant custody with read-only parent/sibling synchronization preserving uncertain commands.563 fresh local tests/101 running checks/all production builds pass. Full new browser interaction remains unexecuted after origin approval denial; no bypass. New scopes cleaned/public19 tables zero eachDB; prior interrupted schema retained. No dependency/schema/new financial capability, CI rerun, spend, merge or deployment. Next redacted custody notices/historical discovery and remaining master work.


D3q adds [redacted transactional custody notices](docs/SANDBOX_CUSTODY_NOTICES.md) to the existing default-off in-app inbox, scoped to the exact branch/customer/current Rider, with atomic rollback and exact uncertain replay.5 new PostgreSQL/HTTP cases;474 fresh Node tests/101 running checks/API build/lint/34 migration hashes/owned cleanup pass;568 cumulative with unchanged D3p94 Flutter tests. One prior interrupted schema remains retained; no global scratch0 claim. No external notification/provider/client/schema/dependency/default changes, CI rerun/spend/merge/deploy/live operations. Next historical custody discovery and remaining master work; full new browser polish remains unexecuted after origin approval denial.


D3r implements [scoped historical custody discovery and a read-only Rider picker](docs/CUSTODY_HISTORY_DISCOVERY.md) with a current owned/native tuple statement,20-row keyset pages/no total cap, strict typed markers and command suppression.4 new API cases/4 native cases;576 fresh tests/102 running checks/all analyzers/API+bothJS builds/security/34 migration hashes/owned cleanup pass. Two local real-font widget captures inspected, not browser/device evidence. Prior interrupted schema retained; no global scratch0 claim. No schema/dependency/live/default/provider/CI rerun/spend/merge/deploy changes. Next unused pure delivery contract and remaining master work; not complete.


D3s adds an [unused pure full-master delivery statement contract](docs/SANDBOX_DELIVERY_CONTRACT.md), exact independent Rider/customer and native pickup coverage, UTC/replay/immutability and current cancellation/dropoff holds. All operation/physical/payment/refund/fee/commission flags stay false.13new/491 fresh Node tests/API build/lint/34 migration hashes/owned cleanup pass;589 cumulative with unchanged D3r98 native tests.130000-branch in-memory case passes without argument-count cap, not a production/provider load claim. No storage/API/client/schema/dependency/default/financial/route changes, CI rerun/spend/merge/deploy; prior orphan retained. Next unused ordered dropoff progress before native delivery effects and remaining master work.


D3t adds [unused pure ordered whole-master dropoff progression](docs/DROPOFF_ROUTE_PROGRESS.md), complete native cargo/sibling preservation, fresh asymmetric road ETAs and explicit empty last route. Shared validation retains existing pickup signature/output/flags.18new/38focused/509fresh Node tests/API build/lint/34 migration hashes/owned cleanup pass;607 cumulative with unchanged D3r98 native tests. No delivery/storage/API/schema/dependency/default/financial activation, CI rerun/spend/merge/deploy; prior orphan retained. Next nonce-owned immutable delivery statements/native invariants before separately reviewed effects/APIs and remaining master work.

D3u repairs a reproduced TRUNCATE bypass with [always-reject guards on19 sandbox evidence/control tables](docs/SANDBOX_TRUNCATE_GUARDS.md), including empty tables and parent CASCADE. Forward35;512 fresh root tests,5 additional owned/checksum lifecycle cases,102 running checks/API build/lint/repo/audit pass. All35 Git/worktree/dev/test checksums match after pinning20 historical already-applied CRLF blobs without rewriting local SQL or DB metadata. Prior orphan retained/unmigrated; no live effects, CI rerun/spend/merge/deploy. Next D3v immutable delivery statement storage; master incomplete.

D3v adds [internal native delivery facts](docs/NATIVE_DELIVERY_FACTS.md) as a prerequisite before immutable statement storage: one exact owned full-master SQL snapshot, native independent pickup coverage and separate current cancellation/dropoff predicates. No authentication/write token/API/storage/effect is introduced.6new/518 fresh root tests/API build/lint/repo/full dependency audit/all35 migration hashes/owned cleanup pass;616 cumulative with unchanged D3r98 native tests. Prior orphan retained/unmigrated, no global scratch0 claim. Next D3w immutable statement/coverage storage before operational effects/API; master incomplete, no CI rerun/spend/merge/deploy/live operations.

D3w adds [nonce-owned immutable Rider delivery declarations](docs/SANDBOX_DELIVERY_DECLARATIONS.md): full original native pickup coverage, DB clock/scope/version/financial holds, audit/technical MVCC ticks, no completion/route/money/API/customer ACK. Forward36 remains frozen; reproduced qualified-target boundary fixed by forward37.11new/529 fresh root tests/102 running Next-API checks/API build/lint/repo/all37 hashes/20-table owned cleanup pass; prior orphan retained/unmigrated.627 cumulative with unchanged D3r98 native tests. Owner [delivery lifecycle priority](docs/DELIVERY_LIFECYCLE_MILESTONE.md) now governs next scoped independent-customer confirmation/history/API/effects/clients/full synthetic integration and later earliest-stack audit; no unrelated features or real operations/CI rerun/spend/merge/deploy.

D3x connects [independent original-customer acknowledgement and scoped Rider/customer statement APIs](docs/SANDBOX_DELIVERY_STATEMENTS_API.md), explicit consent/server bindings/immutable audited38 storage, exact uncertain retries and current session/role/gate closure. Reproduced in-flight logout disclosure fixed with exact-session final SQL and ordered session write locks; legacy global auth unchanged.24new/553 fresh root tests/106 runtime checks/API build/lint/repo/fresh audit0/all38 hashes/21-table cleanup pass; old orphan retained. Order completion/route/financial effects and SDK/UI remain pending. PR70 actual CI+Flutter steps now green (037f556); D3x own head not yet claimed. Owner delivery milestone continues through audited synthetic completion/clients/full integration, then stack audit; no unrelated work/cost changes/merge/deploy/live operations.
