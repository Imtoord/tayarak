# Master execution status

Current verified main: `3ba1d55` includes PRs #1–#3, #5–#9 and #10–#29. PR30 onward remain stacked review increments; continue remaining C–G through [autonomous tracker](AUTONOMOUS_EXECUTION.md); older base/test statements below are historical, not current pending-merge claims.

D3i adds [owned synthetic independent Rider pickup storage](SANDBOX_PICKUP_ACK_STORAGE.md) with immutable v2 event and atomic vendor/master/remaining-route/Rider effects. All canonical funding, exact original independent actors/accepted assignment, current versions, complete shared cargo and cancellation/history gates remain. Forward32/33 are additive; no ACK HTTP command or ordinary/public pickup is enabled. Legacy v1 Rider readiness returns409 after final current scope if ACK history exists, instead of false no-custody flags. Scoped command/history/client integration is next; actual returns/refunds/delivery/settlements and launch review remain pending.

After D3f PR52, a separate [Nest CLI build-tool security repair](BUILD_TOOL_SECURITY.md) replaces two audited transitive glob/minimatch versions and adds root-integrated behavior regressions. It preserves all application, database and financial gates. Independent original-Rider acknowledgement and safe remaining-route/status effects remain the next functional work; Actions must run after owner billing resolution and before merge.

D3g implements [pure remaining-route preparation](PICKUP_ROUTE_PROGRESS.md), with exact first-pickup retirement, all-master carried cargo and fresh ordered road metrics;385 root tests pass including20 new cases. It remains unused until a separately guarded atomic acknowledgement/status/route transaction is implemented. No physical pickup is enabled yet.

D3h fixes [remaining merchant preparation and current authority](PARTIAL_PICKUP_PREPARATION.md) during partial pickup, without regressing picked siblings or the master phase. Fresh locked actor/grant/exact vendor-parent-region scope and final no-store receipt publication close reproduced authority and rebinding gaps.395 current root tests pass including10 new cases. The independent acknowledgement/status/route transaction is still pending.

Base: main `16c3538` (2026-11-21). Phase 3 is merged; PLANS previously still described its review branch. Read-only baseline: Nest/Prisma backend with three migrations and real HTTP/PostgreSQL tests; Next admin static shell; customer/rider README placeholders. No mobile SDK projects, maps, chat or payment implementation. Existing routing returns matrices, not drawable road geometry.

## Review-sized milestones

| Slice | Scope / acceptance | State |
|---|---|---|
| A | RTL Flutter home combining both supplied references; rider map/offers; Next MapLibre simulation; shared synthetic fixture; build/analyze/test and rendered evidence | A1 demo + A2 authorized Directions + B1 connected maps implemented; live provider/device checks pending |
| B | Authenticated browse/cart/order/preparation, scoped chat, notifications; cross-order access tests | B1/B2 sandbox connected journeys, chat interfaces, scoped moderation/retention and persisted typed notices implemented in stacked review; real push/device/production readiness remain |
| C | Per-vendor payment arrangements, append-only balanced ledger and sandbox reconciliation; scenario matrix | Incoming canonical direct confirmation merged through PR25. PR26–40 stack Rider/platform collection, outgoing controls/evidence/quarantine/beneficiary clients, canonical sandbox posting/cash recovery and independent finance completion controls. PR41–46 connect synthetic quote previews, nonce-owned finance lab and quote-bound upfront per-branch consent/test checkout with private RTL clients. Audited hold/stale-receipt resolution, actual recovery/refunds, fees and real-provider policy gates remain |
| D | Full cancellation, physical custody/returns, actual refunds/disputes, safe shared-route recovery | D3a/b prerequisite/read, D3c trusted acceptance clock and D3d pure two-party contract; D3e owned merchant-only storage and D3f scoped idempotent synthetic declaration API. Physical Rider acknowledgement, atomic remaining-route effects, custody clients and actual returns/recovery/refunds/disputes remain; return/loss allocation requires business review |
| E | Scoped rider limits, Cairo settlement periods, immutable reports/remittances | Planned |
| F | Device journeys, provider coverage, privacy/security/backup/restore and signed pilot gates | Planned; Android/provider/owner gates remain |
| G | Integrated journeys, RTL/permissions/financial regression and implemented-versus-blocked readiness matrix | Incremental checks recorded; final integrated readiness pending |

D1a/D1b are technical increment IDs for connected synthetic cart quote previews; they do not mark master Slice D cancellation/returns complete. PR41 backend CI/Flutter are green; current typed customer preview contract/evidence: [CUSTOMER_QUOTE_PREVIEW_CLIENT.md](CUSTOMER_QUOTE_PREVIEW_CLIENT.md). Upfront per-branch funding/quote-bound checkout and remaining C–G stay explicit.

## Decisions and dependencies

- A1: PR #5, commit `012b6fd`, 83 local tests; GitHub backend CI and both Flutter CI jobs passed. A2 is a separate stacked backend route-geometry increment; typed/synchronized clients follow independently. User explicitly reiterated continuing all work; keep opening reviewable stacked PRs without auto-merging or claiming future slices complete.
- A2 local verification: API build and 75 provider/PostgreSQL/HTTP tests pass (12 new route/privacy/provider scenarios), 8 money-domain + 4 admin tests pass, workspace lint/repository/diff checks pass. Flutter code is unchanged from A1's 8 passing tests. No credentials called, no schema changes. The next client integration is still planned, not implied by these backend tests.

- A2 PR #6 (`cb74fe2`): GitHub backend and Flutter checks passed. B1 adds the shared typed Dart client, authenticated customer/rider/merchant/admin journeys and route synchronization, exact CORS/proxy settings and isolated connected demo lifecycle. Scope/evidence/continuation: [CONNECTED_CLIENTS.md](CONNECTED_CLIENTS.md). Local tests: 76 API/provider/PostgreSQL + 8 domain + 9 admin + 6 shared Dart + 5 customer + 6 rider = 110. No schema change, checkout/payment remain disabled. B2 and later slices are not complete.

- Preserve Nest/Prisma, Next and Flutter. No schema change in A; no migration or data rollback required. Revert A application changes to roll back.
- Owner-supplied screenshots are authorized design inputs. Extract their artwork with source attribution; rebuild all text and controls accessibly instead of flattening the screen into an image. Sample city is not the configured service area.
- Demo coordinates and map layers are authored synthetic fixtures, not actual customer destinations, road geometry or billable distances. No GPS permission, API token or payment credential is needed. Public demo contains no backend data. Production geometry/provider integration remains a separate gated task.
- Demo acceptance is local simulation only; backend remains authoritative for actual feasibility. Never label local acceptance as a persisted assignment.
- Payment variants B–E in the master specification are proposed evolution of ADR-003, not permission to move money. Preserve rider-direct default until C designs reviewed arrangements.
- No real checkout, funds transfer, pharmacy commerce, production deployment or automatic PR merge. Review A before integrating dependent slices.

## Launch blockers

C5b connects [structured finance review controls](FINANCE_EXCEPTION_REVIEW_CLIENT.md), actor-specific action hints, target/version/category-bound commands and stable private history. New writes bind the displayed category; exact committed historical retries remain readable under current authority. No money/hold-resolution authority. PR39 backend/Flutter CI green at3751f52. Next remaining D–G and separately audited financial resolution/business gates.

C5a adds [structured finance exception review history](SANDBOX_FINANCE_EXCEPTION_REVIEWS.md), current factual reasons, versioned/independent metadata and no money/hold-release authority. Next connected case review controls and separately designed audited financial resolution; actual business loss/refund/return policy remains gated. PR38 backend/Flutter CI green atdf743ba.

C3g6c4 connects [independent finance completion controls](FINANCE_COMPLETION_CLIENT.md), strict current assessment display, explicit consent and one exact uncertain-command retry. No sender/live funds or new schema; PR37 backend/Flutter CI green at70919e6. Next audited reconciliation/returns/custody/fees/settlement and remaining C–G.

C3g6c3b implements [atomic canonical signed-mock outgoing accounting](SANDBOX_CANONICAL_OUTGOING_POSTING.md), exact original-Rider historical recovery, current principal/reservation guards and late-conflict holds without deleting posted history. Rider operational version fences stale cash/dispatch decisions. No actual sender or live funds. Next connected independent finance completion controls and remaining C–G; exact final checks are in the autonomous tracker.

C3g6c3a adds [read-only outgoing posting prerequisites](SANDBOX_OUTGOING_POSTING_ASSESSMENT.md): current independent reader/beneficiary/proof and canonical funds/reservation diagnostics, no money writes or execution token. PR35 checkpoint200deb5 backend45079497833/Flutter45079497865 both green. Next C3g6c3b atomic canonical outgoing completion and original Rider cash recognition, followed by remaining C–G.

C3g6c2 connects [merchant/original-Rider beneficiary receipt clients](BENEFICIARY_RECEIPT_CLIENTS.md) on the independently fixed financial synchronization boundary (PR34 checkpoint89a1dd7 CI green). Final270 current tests passed; no receipt metadata is treated as outgoing posting. Next canonical outgoing success completion and original Rider cash recovery, then remaining C–G. Exact final smoke/CI/checkpoint is in the autonomous trackers.

Interposed correctness priority: regression reproduced both first mock start and READ COMMITTED correction committing under an old serializable snapshot. [Additive technical finance/assignment fences](SANDBOX_FINANCE_SERIALIZATION.md) make stale writes retry without changing immutable money/history;208 API+8domain and10 tracked web tests passed. Publish this independent fix before the retained C3g6c2 clients, then continue canonical outgoing posting and C–G. No actual sending or funds were enabled.

C3g6c1 adds [exact independent beneficiary receipt metadata](SANDBOX_BENEFICIARY_ACKNOWLEDGEMENTS.md) after canonical provider success, with historical original-Rider recovery scope and current staff/actor independence. PR32 checkpoint087c908 backend45069515091/Flutter45069515085 both green. Receipt alone posts no outgoing money or cash recovery; connect explicit merchant/Rider controls, then canonical posting and remaining C–G.

C3g6b3 closes the authenticated changed-event-ID gap with [immutable quarantine and protective cross-attempt holds](SANDBOX_OUTGOING_QUARANTINE.md). PR31 checkpoint3fb05aa backend45067819568/Flutter45067819565 both green. Final quarantine verification/checkpoint belongs to the durable trackers; next C3g6c independent beneficiary acknowledgement and canonical posting, with no real provider send.

C3g6b2 extends PR30 with [durable evidence-derived outcome states](SANDBOX_OUTGOING_OUTCOMES.md): atomic observation/state links, explicit authenticated no-funds control release and conservative unknown/success/conflict holds. It does not post outgoing money. PR30 checkpoint134f950 backend45066461923 and Flutter45066462017 are green. Next C3g6c independent beneficiary acknowledgement/canonical posting; durable trackers retain exact evidence.

Current stacked review continuation: C3g6a PR29 has green backend/Flutter CI at `00b9325`. C3g6b1 adds [immutable outgoing observation capture](SANDBOX_OUTGOING_OBSERVATIONS.md), exact attempt binding, replay/privacy/authority checks and conservative unresolved-result holds. It does not release reservations or post outgoing money. Next C3g6b2 durable reconciliation transitions, then C3g6c independent beneficiary acknowledgement/canonical posting; C–G remain incomplete. The detailed live checkpoint and test evidence are maintained in AUTONOMOUS_EXECUTION_STATE.json/AUTONOMOUS_EXECUTION.md.

B2a PR #8 (`868f49e`) passed backend and Flutter CI. [B2b chat interfaces](CHAT_CLIENTS.md) connect customer/rider/merchant sandbox conversations; no new migration, live chat or external push. Continue with privacy-safe notifications and abuse controls before treating B2 as complete.

B1 PR #7 (`c09afb1`) has green backend and all three Flutter CI jobs. B2a is the next stacked backend-only increment: [scoped sandbox chat contract, migration, privacy gates and continuation](SCOPED_CHAT.md). It does not implement Socket.IO, chat UI or push/outbox. Never claim all B or C–F complete.

Verified vehicle-specific Egyptian road coverage/directions; licensed production map service; service region/boundaries; authenticated mobile journeys; GPS consent/retention; physical custody/proof/closure; inventory reservations; payment contracts/KYC/legal review; refund, failed-trip, return fee and cash-loss responsibility; phone verification/MFA; private evidence storage; monitoring/backups. Exact verification results and continuation commands are recorded in SLICE_A.md.


D3j adds GET `/api/rider/vendor-orders/:id/sandbox-custody`, default-off `SANDBOX_CUSTODY_HISTORY_ENABLED`, nonce-owned synthetic original accepted Rider only/no-store. Minimal validated EMPTY/DECLARED/ACKNOWLEDGED history accurately reports synthetic custody, with final current scope/exact binding/actual state fences. No raw peer/location/proof/route payloads, provider request, write or ACK command. [Exact response/gates/privacy/rollback and evidence](SANDBOX_CUSTODY_HISTORY.md).


D3k adds default-off owned original-Rider GET/POST `/api/rider/vendor-orders/:id/sandbox-pickup-acknowledgement`, strict versioned explicit confirmation/exact key, native fresh server mock progress and independent locked atomic pickup. Requires history/finance gates and `ROUTES_PROVIDER=disabled`; no paid provider or live custody/money. [Scope/body/uncertainty/rollback/evidence](SANDBOX_PICKUP_ACK_API.md).


D3l adds no-store/default-off GET `/api/vendor-orders/:id/sandbox-custody` for an active Merchant with the exact current branch grant, using the existing nonce-owned history flag. Minimal historical chain/current publication/privacy fences; fixed Rider-only history/ACK routes unchanged. No POST/action/money/provider/schema change. [Scope/colleague versus original actor/rollback/tests](SANDBOX_MERCHANT_CUSTODY_HISTORY.md).


D3m connects [private original-Rider pickup/history screens](SANDBOX_RIDER_PICKUP_CLIENT.md) with current owned availability, Cairo display, strict typed/session-bound contracts, explicit consent and frozen exact uncertain retry;543 fresh tests/101 running checks/builds/security/migration hashes/cleanup pass. No live operation or SQL/dependency change. Next D3n Merchant declaration/history UI, then notices/historical discovery/delivery/returns/recovery/settlements and remaining C–G. Actions account billing still blocks CI; no manual reruns, spending, merge or deployment.


D3n connects [current-branch Merchant declaration/history UI](SANDBOX_MERCHANT_CUSTODY_CLIENT.md) with session revision, typed minimal synthetic data, preserved original/colleague/former-Rider authorship, explicit consent and exact uncertain retry.466 Node tests/50 latest web/101 runtime/public default-off browser/build/lint/migration hashes/cleanup pass;559 cumulative including unchanged D3m native93. Private enabled browser handover, notices/historical discovery/delivery/returns/recovery/settlement and C–G remain. No server/SQL/dependency/live/provider/money change; Actions billing still blocks CI, no manual reruns/spend/merge/deploy.


D3o adds an [explicit opt-in owned pickup scenario](OWNED_PICKUP_SCENARIO.md) using existing canonical APIs, original independent Rider acceptance and signed synthetic confirmations, with no seeded custody events.561 fresh tests/101 runtime/2 actual browser branch handovers/4 events/security/34hashes pass. All new scopes cleaned/public19 tables zero; one pre-existing interrupted schema retained for ownership review, no global scratch0 claim. Five licensed/pinned UI references prepared; next dependent-history/responsive/accessibility polish, then notices/historical discovery/delivery/returns/recovery/settlement and C–G. Last Actions billing blocker persists as last confirmed; no manual rerun/spend/merge/deploy/live operations.


D3p applies [five pinned licensed UI references](UI_REFERENCE_REPOS.md) to bounded Rider layout, branch labels/hints and accessible RTL Merchant custody with read-only parent/sibling synchronization preserving uncertain commands.563 fresh local tests/101 running checks/all production builds pass. Full new browser interaction remains unexecuted after origin approval denial; no bypass. New scopes cleaned/public19 tables zero eachDB; prior interrupted schema retained. No dependency/schema/new financial capability, CI rerun, spend, merge or deployment. Next redacted custody notices/historical discovery and remaining master work.


D3q adds [redacted transactional custody notices](SANDBOX_CUSTODY_NOTICES.md) to the existing default-off in-app inbox, scoped to the exact branch/customer/current Rider, with atomic rollback and exact uncertain replay.5 new PostgreSQL/HTTP cases;474 fresh Node tests/101 running checks/API build/lint/34 migration hashes/owned cleanup pass;568 cumulative with unchanged D3p94 Flutter tests. One prior interrupted schema remains retained; no global scratch0 claim. No external notification/provider/client/schema/dependency/default changes, CI rerun/spend/merge/deploy/live operations. Next historical custody discovery and remaining master work; full new browser polish remains unexecuted after origin approval denial.


D3r implements [scoped historical custody discovery and a read-only Rider picker](CUSTODY_HISTORY_DISCOVERY.md) with a current owned/native tuple statement,20-row keyset pages/no total cap, strict typed markers and command suppression.4 new API cases/4 native cases;576 fresh tests/102 running checks/all analyzers/API+bothJS builds/security/34 migration hashes/owned cleanup pass. Two local real-font widget captures inspected, not browser/device evidence. Prior interrupted schema retained; no global scratch0 claim. No schema/dependency/live/default/provider/CI rerun/spend/merge/deploy changes. Next unused pure delivery contract and remaining master work; not complete.


D3s adds an [unused pure full-master delivery statement contract](SANDBOX_DELIVERY_CONTRACT.md), exact independent Rider/customer and native pickup coverage, UTC/replay/immutability and current cancellation/dropoff holds. All operation/physical/payment/refund/fee/commission flags stay false.13new/491 fresh Node tests/API build/lint/34 migration hashes/owned cleanup pass;589 cumulative with unchanged D3r98 native tests.130000-branch in-memory case passes without argument-count cap, not a production/provider load claim. No storage/API/client/schema/dependency/default/financial/route changes, CI rerun/spend/merge/deploy; prior orphan retained. Next unused ordered dropoff progress before native delivery effects and remaining master work.


D3t adds [unused pure ordered whole-master dropoff progression](DROPOFF_ROUTE_PROGRESS.md), complete native cargo/sibling preservation, fresh asymmetric road ETAs and explicit empty last route. Shared validation retains existing pickup signature/output/flags.18new/38focused/509fresh Node tests/API build/lint/34 migration hashes/owned cleanup pass;607 cumulative with unchanged D3r98 native tests. No delivery/storage/API/schema/dependency/default/financial activation, CI rerun/spend/merge/deploy; prior orphan retained. Next nonce-owned immutable delivery statements/native invariants before separately reviewed effects/APIs and remaining master work.

D3u repairs a reproduced TRUNCATE bypass with [always-reject guards on19 sandbox evidence/control tables](SANDBOX_TRUNCATE_GUARDS.md), including empty tables and parent CASCADE. Forward35;512 fresh root tests,5 additional owned/checksum lifecycle cases,102 running checks/API build/lint/repo/audit pass. All35 Git/worktree/dev/test checksums match after pinning20 historical already-applied CRLF blobs without rewriting local SQL or DB metadata. Prior orphan retained/unmigrated; no live effects, CI rerun/spend/merge/deploy. Next D3v immutable delivery statement storage; master incomplete.

D3v adds [internal native delivery facts](NATIVE_DELIVERY_FACTS.md) as a prerequisite before immutable statement storage: one exact owned full-master SQL snapshot, native independent pickup coverage and separate current cancellation/dropoff predicates. No authentication/write token/API/storage/effect is introduced.6new/518 fresh root tests/API build/lint/repo/full dependency audit/all35 migration hashes/owned cleanup pass;616 cumulative with unchanged D3r98 native tests. Prior orphan retained/unmigrated, no global scratch0 claim. Next D3w immutable statement/coverage storage before operational effects/API; master incomplete, no CI rerun/spend/merge/deploy/live operations.
