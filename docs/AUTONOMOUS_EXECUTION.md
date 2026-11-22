# Autonomous execution checkpoint

Verified main: `f880d76d9081862150c6743d1d4421e3fb1b8f99` (2026-11-21). Git clean before branch creation. PRs #1–#3 and #5–#9 merged, including B2b. Current branch: `codex/b2c-chat-safety-notifications`. Historical issue: https://github.com/Imtoord/tayarak/issues/4; its missing-reference statement is obsolete (both originals are committed).

## Completed and observed

Phases 1–3, A1/A2/B1/B2a/B2b are implemented, not production-launched. Previous checkpoint `144ed1b`: 112 passed tests, 29 running Next/API smoke checks, API/admin/Flutter builds and backend/Flutter GitHub checks green. These are previous observed results, not a rerun of the new increment. Four existing migrations; B2a adds sandbox chat. No uncommitted user changes were overwritten.

## Ordered backlog and acceptance

1. **Active B2c:** persisted order-scoped reports and participant blocks, authorized regional support/admin moderation; redacted transactional notification inbox/outbox with dedup, current recipient checks, read state and bounded retention; negative/replay/race/cancellation tests.
2. **B2d (depends B2c):** Arabic customer/rider/merchant inboxes and scoped moderation UI, unread/read, authorized navigation, loading/offline/error, measured foreground refresh, logout cleanup and tests.
3. **C:** sandbox funding A/B/C with independent vendor principal/delivery liabilities; balanced immutable integer-piaster ledger, verification, reconciliation, audit and scoped finance UI. No transfers.
4. **D (depends C where monetary):** addresses/privacy, sandbox quotes/checkout, inventory, custody/stops/delivery, cancellation at every stage, return/refusal/refund obligations/disputes, shared-route recovery and multi-vendor/multi-order E2E tests.
5. **E (depends C/D):** policy/limit controls and rider summaries, distinct earnings/principal/commission, immutable Cairo weekly/monthly statements/corrections and finance exception views.
6. **F:** available device builds, GPS/consent/lifecycle and provider adapters, auth/recovery/MFA architecture, safe observability, backups/restore, configuration, performance/load, staging/runbooks. Record unavailable hardware/providers without inventing verification.
7. **G:** cross-role integrated QA, RTL/branding polish, dead-flow/error audit, finance/route concurrency tests and honest readiness matrix.

Each item must ship reviewable schema/API/UI/tests/docs increments. Exact machine-readable criteria and pending/blocked tasks are in AUTONOMOUS_EXECUTION_STATE.json. Update both trackers with changed files, tests, migrations, branches/PRs and next action on each increment. Never equate a tracker with a scheduler.

## Gates and decisions

Preserve Nest/Prisma/Next/Flutter; unlimited vendor model; explicit rider acceptance; hybrid dispatch; server quotes; full cancellation distinct from refunds; original rider-direct payment default. Checkout, real money, pharmacy, external messages, GPS collection without consent, deployment/publication and auto-merge stay disabled. Use existing test database only; no reset or broad delete.

B2c will extend existing chat access checks and sandbox gates, using PostgreSQL transactions/outbox rather than requiring Redis or external push. Reversible sandbox policies must be labelled; retention access expiry is not physical deletion. No real medical/payment content.

Owner-only launch blockers: provider Egypt/vehicle coverage and licenses, Android SDK/device, PSP eligibility/contracts/KYC/legal custody, return/fee/loss policies, messaging/GPS/evidence retention and operational moderation, OTP/FCM/SMS/hosting/signing accounts. Secrets go through environment/managed stores, never chat. Independent sandbox work continues.

## Current validation / files / migration

B2c initial: 77 API/provider/PostgreSQL + 8 domain + 9 web tests passed; focused support/notification/block/report scenario passed; concurrent moderation follow-up passed (one winner, one 409). API build, workspace lint, frozen pnpm, dev/test migrations and both drift checks passed; admin build passed; production dependency audit has no known vulnerabilities. New migration: `20261121160000_chat_safety_notices` (5 total). Changed files: chat service/controllers, schema/migration, chat HTTP tests, README/PLANS/architecture/master status, both trackers and CHAT_SAFETY_NOTIFICATIONS.md. No observed current failure; no external service called. PR #10 opened: https://github.com/Imtoord/tayarak/pull/10. Non-chat order events and physical retention cleanup remain pending; do not mark all B2c complete.

## Resume

Read state JSON, `git status -sb`, `git fetch origin`, verify actual main/PRs against tracker. Next implementation: B2c tables and methods in `apps/api/src/chat/`, preserving per-event participant checks; extend `test/chat.test.mjs`. After focused + regression tests, commit/push/open B2c PR, update trackers, then immediately branch B2d without waiting for owner merge. If session execution limit ends, record exact next command and stop honestly; no supported automatic relaunch is configured.

Boundary refinement: ship B2c chat-related backend first, then its B2d UI while review runs. Return immediately to B2c non-chat order/dispatch events and retention controls; these remain explicitly pending, ahead of finance C. This keeps each diff reviewable without skipping required work.

Safe checkpoint: backend commit `be8237d` pushed, PR #10 open against main; temporary first-push connection failure resolved on one retry. Issue #4 updated. Next: create `codex/b2d-notification-interfaces` stacked on #10 and implement the participant inbox/safety and support UI immediately. No owner merge assumed.

## B2d initial local completion

Branch `codex/b2d-notification-interfaces` stacked on PR #10 `e94843b` (backend and Flutter CI verified green; earlier connector transport error resolved). 113 local tests passed: 77 API/provider/PostgreSQL, 8 domain, 9 web, 8 shared Dart/widgets, 5 customer, 6 rider. API/admin builds, workspace lint, all Flutter analyze, both release web builds (Wasm compile dry runs only), frozen locks and format/repo/diff checks passed. Focused HTTP alias and concurrent moderation checks passed. Running smoke passed 42 Next/API checks; all fixture sessions logged out and graceful cleanup removed owned rows/marker. No new schema/migration. Flutter null-aware-element lint was fixed and rerun successfully.

Changed files: shared API/chat/notifications screen and notification widget test; customer/rider account links; merchant inbox/chat/page, new support page, root link; merchant safety controller aliases and HTTP tests; running smoke script; NOTIFICATION_INTERFACES.md and trackers. No fresh browser/device capture (tools/SDK unavailable). No external service calls.

Next after opening B2d PR: immediately branch for remaining B2c non-chat order/dispatch/readiness events and controlled retention, with event-specific recipient checks, then extend inbox navigation and continue C–G. These remain pending and are not implied by the chat notice UI. Run future Flutter release builds sequentially on this host to reduce observed compilation resource contention; never treat compile contention as a measured production API benchmark.

Safe checkpoint: B2d `a88aedf` pushed and PR #11 open (https://github.com/Imtoord/tayarak/pull/11), stacked on #10. No merge assumed. Next implementation selected immediately: dry-run-first controlled sandbox retention cleanup, bounded and skipping all reported orders, followed by non-chat order/dispatch events.

## Controlled sandbox retention local completion

Branch `codex/b2c-sandbox-retention`, stacked on PR #11 `afba0dc` (CI and Flutter green). 95 backend/domain/web tests passed: 78 API/provider/PostgreSQL, 8 domain, 9 web. Focused CLI rerun passed after normal-DB protocol validation tightened. Tests execute apply only against their own exact disposable fixture IDs; dry-run, guards, reports/live/fresh holds, 200+2 batching, repeat and unknown kind preservation pass. API build, lint, frozen pnpm, syntax/repo/diff checks passed. Flutter unchanged, not rerun; parent B2d CI is the current mobile evidence. No migration or dependency change.

Changed: operator CLI, exact-fixture integration test and test runner, opt-in placeholder, retention docs, chat-safety follow-up and both trackers. No arbitrary existing records were purged and no production job installed. Next immediately: transactional order cancellation/preparation notices with event-specific recipient checks and typed resource navigation; then dispatch events and C–G.

Safe checkpoint: retention commit `cabc38a` pushed, PR #12 open (https://github.com/Imtoord/tayarak/pull/12), stacked on #11. Immediately continue `codex/b2c-order-notification-events` for cancellation/preparation notices; do not mark dispatch notifications or all B2c complete.

## Order event local completion

Branch `codex/b2c-order-notification-events`, stacked on PR #12 `0398a9d` (CI/Flutter green). 116 local tests passed: 79 API/provider/PostgreSQL, 8 domain, 9 web, 9 shared Dart/widget, 5 customer and 6 rider. Final full API run includes batching and suspended-profile metadata rules. Cross-region detail follow-up (8 tests) passed; shared widget typed targets pass at 360px. API/admin builds and lint passed; customer release web (default) passed; final rider privacy-cache fix analyzed, tested and built with `--no-wasm-dry-run` (earlier default dry-run compilation passed before that fix; no runtime Wasm claim). No CI setting/coverage was weakened. Running Next/API smoke passed 45 checks and graceful owned-fixture cleanup removed its marker. No migration/dependency change; final frozen/format checks passed.

Changed: pure order-notice emitter, order mutations, notification authorization/DTOs, safe vendor detail parent-state/region checks, phase2/discovery/chat HTTP tests, typed shared inbox callbacks, customer/rider links and rider denied-route clearing/test, merchant notice detail, smoke script, ORDER_NOTIFICATIONS.md, README continuation and trackers. No fresh browser/device captures (tools/SDK unavailable). No real funds/messages/GPS/provider calls.

Decisions: 500-ID lookup / 200-row insert batches are not vendor caps; branch map avoids quadratic scans; 30-vendor multi-branch notifications verified. Fresh order-event visibility is 24h from event, allowing late cancellation while chat contents still expire from order age. Current-assignment metadata can notify an active account with a suspended/inactive rider profile without granting chat/map/new-offer permission. Chat purge preserves non-chat events until a reviewed policy exists.

Next after opening this PR: immediately dispatch offer-state notices with exact recipient scope and safe pre-accept refresh navigation, then admin fallback/operations notification workflow. Do not silently omit those before C. Owner-controlled live finance/messaging/provider/Android gates and C–G remain incomplete.

Final order-event smoke: 45 running Next/API checks passed; all random fixture sessions logged out and graceful cleanup removed only owned records/marker. No production service left running by this check.

Safe checkpoint: order-event commit `384fe94` pushed and PR #13 opened (https://github.com/Imtoord/tayarak/pull/13), stacked on #12; Issue #4 updated with #11–#13 evidence. Next selected immediately: `codex/b2c-dispatch-notification-events`, starting from the central dispatch event helper and exact-recipient metadata-only notices. Admin fallback and C–G remain pending; no merge or production launch assumed.

## Dispatch rider notices local completion

Branch `codex/b2c-dispatch-notification-events`, stacked on PR #13 `420dc7b` (backend/Flutter CI green). 120 local tests passed: 82 API/provider/PostgreSQL, 8 domain, 9 web, 10 shared Dart/widget, 5 customer, 6 rider. Final root run covers notice-enabled accept/offline and accept/reject concurrency, routing-wait consent revocation, exact recipient/privacy/replay and all existing dispatch/financial arithmetic invariants. API build, workspace lint, affected Flutter analyze, both release web `--no-wasm-dry-run` builds, frozen locks/format/repo/diff checks passed. No runtime Wasm or device/browser test claim. Admin source unchanged; prior release build was exercised through running Next/API smoke (45 checks), all fixture sessions logged out and graceful cleanup/marker removal confirmed. No schema/dependency change; five migrations unchanged.

Changed: dispatch notice helper, audit hook/assignment event, lock ordering and eligibility revalidation in dispatch/controls/safety, notice authorization/titles, shared typed rider-work callback and Arabic RTL widget test, phase3 HTTP/race tests, smoke script, DISPATCH_NOTIFICATIONS.md and trackers. No live provider, GPS device, money or external messaging calls. Temporary PR13 checkpoint push failure resolved by one retry before child edits.

Self-review decision: new notice order foreign keys require consistent parent-before-dependent lock ordering; sorted group rider locks and consent/version rechecks prevent deadlock-prone/stale-offer paths. Metadata for an owned offer grants no pre-accept destination or auto-acceptance. Remaining baseline hardening includes central actor/session revocation fences for long-await mutations, to assess in F before launch.

Next immediately after PR: region-scoped admin fallback notices and operational job/manual-offer interface (always explicit rider acceptance). Then complete outstanding notification retention/abuse/permission gates and Phase C sandbox funding/ledger, followed by D–G. Not production ready and not all B2c/roadmap complete.

Safe checkpoint: dispatch rider commit `c9a1eb8` pushed; PR #14 (https://github.com/Imtoord/tayarak/pull/14) open on #13. Backend and Flutter CI success verified (44938951420/44938951290). Continue immediately on `codex/b2c-admin-fallback`; no merge or live launch assumed.

## Admin fallback in progress

Branch `codex/b2c-admin-fallback` on #14 checkpoint `b005846`. Added scoped redacted assistance events, exact job reads and optional expectedVersion fencing with replay before recomputation; operations desk uses explicit sandbox offers and preserves uncertain commands. Focused verification running; no completed-test claim until results. No schema/dependency/live configuration changes.

## Admin assistance local completion

102 current local tests passed: 85 API/provider/PostgreSQL, 8 domain and 9 web; 31 phase3 scenarios in final root run. Earlier focused phase3 run passed 30 before the final revoked-grant/legacy-region case was added. API/admin builds and workspace lint passed; final admin build includes clearing prior rider/map data on request failure. Running Next/API smoke passed 55 checks including assistance escalation, scoped target, manual offer/replay/version conflict and unchanged active assignment count. All fixture sessions logged out; graceful cleanup removed owned records/marker and own Next process stopped. Flutter unchanged: PR14 CI is current evidence, no local rerun claimed. No migration/dependency change, browser interaction/device capture unavailable.

Changed: dispatch notice helper, notification authorization/DTO, safe job read/monitor and manual-version/replay/current-actor fences; controller; admin dispatch desk/CSS/cache clearing; 3 phase3 tests; expanded smoke; ADMIN_DISPATCH_ASSISTANCE.md and trackers. No real provider/funds/messages/device GPS. Next immediately: C1 mixed-funding obligations and balanced journal domain with tested unverified/partial/reimbursement scenarios, followed by sandbox persistence/adapters and reconciliation UI. B2 production retention/abuse and C–G launch gates remain unresolved.

Safe checkpoint: admin assistance `50eff54` pushed; PR #15 (https://github.com/Imtoord/tayarak/pull/15) open on #14 checkpoint `b005846`. Issue #4 updated. CI in progress, no success assumed. Continue immediately `codex/c1-funding-domain`; financial operations remain disabled.

## C1 funding domain in progress

Branch `codex/c1-funding-domain` on PR15 checkpoint `76c5df5`; backend/Flutter CI at parent verified green. Added pure sandbox per-vendor funding projection and journal plans; 15 focused tests passed before final canonical-identifier/header refinement. Full regression in progress. No API, persistent ledger, bank verification, custody transition, cash exposure integration or real transaction claimed. See FUNDING_DOMAIN.md for exact implemented/planned boundary. Next C2 persistence and adapters, then finance UI.

## C1 domain local completion

117 current tests passed: 100 API/provider/PostgreSQL/funding-domain (including 15 new pure funding tests), 8 existing pricing/commission domain and 9 web. Final root run includes canonical identifier/header refinement. API build, workspace lint, frozen pnpm and repo/diff checks passed. Admin/Flutter unchanged; PR15 backend/Flutter CI green at `76c5df5` is current inherited evidence, no rerun/device claim. No schema, external calls or persistent finance writes.

Changed: finance/funding.ts, 15 funding-domain tests registered in existing integration runner, FUNDING_DOMAIN.md and both trackers. Scope deliberately pure: verified-fact projection, mixed goods obligations, reference/id isolation, guarded balanced journal proposals and compensation arithmetic. No payment API, bank verification, actual ledger, finance UI, fee settlement, custody or production switch. Next immediately C2 immutable sandbox persistence and database invariants, then authorized API/adapters/reconciliation.

Safe checkpoint: C1 `f2c3237` pushed after one transient github:443 retry; PR #16 (https://github.com/Imtoord/tayarak/pull/16) open on #15. Continue immediately C2 sandbox persistence. CI not yet verified for C1. No live funds or automatic merge.

## C2 storage in progress

Branch `codex/c2-sandbox-finance-storage` on C1 checkpoint `a43f1b0`. Added immutable sandbox intent/fact/journal/line tables with six-flow exact-account constraints, atomic deferred journal checks, snapshot/test-only guards and serialized funding/compensation holds. Two new migrations applied to dev/test; seven total. First focused migration6 run passed 9 real-DB tests; final 10-case correction-race follow-up running. Tests commit only owned fake rows in a newly migrated disposable schema and drop only that schema; no public ledger rows erased or triggers disabled. Accidental Rider backrelation from initial edit fixed before migration generation, schema validation passed. C3 authorized counterparties/claims/API/adapters remain unimplemented.

## C2 storage local completion

127 current tests passed: 110 API/provider/PostgreSQL/funding/storage (15 funding and 10 storage cases), 8 existing pricing/commission and 9 web. API build, lint, frozen pnpm, schema validation, repo/diff checks passed. Seven migrations applied dev/test; both schema drift checks report no differences. Final storage tests commit actual rows and test correction/payout and funding/reference races in a fresh migrated owned schema, then drop only it; both public finance tables verified empty (four zeros each), no scratch schemas remain. Applied migrations were not edited; second migration adds conservative compensation holds and multi-transfer correction rejection. CI migrates its isolated dev DB to run the actual non-test insert rejection; tests additionally require local loopback _dev/_test URLs.

Changed: schema/new normalized financial tables and actor/intent FKs, two migrations with snapshot/live/funding/append-only/exact-journal/deferred/hold guards; 10 isolated DB tests and runner; CI dev migration; storage/migration/rollback docs, phase status and trackers. No finance API, bank verification, actual public ledger rows, providers, UI or production switch. Admin/Flutter unchanged, inherited PR16 backend/Flutter CI verified green at `a43f1b0`. Latest fetched main still `f880d76`, no owner merge inferred.

Next immediately after storage PR: C3 scoped sandbox finance read projections/RTL view honoring compensation holds, then explicit authorized claim/confirmation/state APIs and mock signed provider events. Identity binding, rails, consent, write authority and fee journals remain mandatory before any finance workflow is represented as complete. C–G remain incomplete.

Safe checkpoint: C2 `8a36467` pushed; PR #17 (https://github.com/Imtoord/tayarak/pull/17) open on C1 checkpoint `a43f1b0`. CI pending verification. Continue immediately `codex/c3-finance-read` for scoped read-only sandbox projections/RTL view, then authorized writes/adapters. No automatic merge, public financial rows or live feature enablement.

## C3a read API / portal in progress

Branch `codex/c3-finance-read` on C2 checkpoint `6b87f2d`. Implemented finance role/region-gated sandbox list/detail, stable 20-row cursors, aggregate verified projections, repeatable-read snapshot plus current grant recheck, null balances for compensated holds; RTL /finance portal and off-by-default environment gate. First focused 13 storage/HTTP tests passed; added post-snapshot revocation test and held-null refinement, final checks running. Initial duplicate-property lint fixed before API build. No new migrations or financial writes/API. C2 feature backend/Flutter CI verified green at `8a36467`.

## C3a read portal local completion

131 tests passed: 114 API/provider/PostgreSQL/funding/storage/read cases, 8 pricing/commission and 9 web. After final held-balance null refinement, API rebuilt and all 14 focused storage/finance HTTP cases rerun successfully; broader regression was before that isolated refinement. API/admin builds, workspace lint, frozen pnpm and repo/diff checks passed. Running Next/API smoke passed 57 checks including /finance and disabled finance API; all fixture sessions logged out, graceful cleanup/marker removal and own Next stop passed. No new migration; seven unchanged. Flutter unchanged, inherited PR17 backend/Flutter CI green at `6b87f2d`; no new device/browser/provider claim.

Changed: FinanceReadModule registration/service/controller, role/region/fresh-authorization/snapshot/aggregate/20-row cursor/held-null DTOs; RTL /finance and portal link/styles; off-by-default finance read flag; 4 new isolated real-HTTP cases and setup; smoke; API/read docs and trackers. No financial write endpoint or actual collection/verification. Production finance remains off. Next immediately customer-approved sandbox arrangement/claim/confirmation APIs with exact counterparties and immutable consent, then provider mocks/fee ledger/connected finance UI. C–G remain incomplete.

Safe checkpoint: C3a `00739f1` pushed; PR #18 (https://github.com/Imtoord/tayarak/pull/18) open on C2 checkpoint `6b87f2d`. Issue #4 updated through #18; CI pending. Continue immediately C3b immutable customer-approved sandbox arrangement proposals, then counterparty-bound claims/confirmation. No live flags, automatic merge or pretend scheduler.

## C3b consent in progress

Branch `codex/c3b-funding-consent` on C3a checkpoint `0c449eb`; parent backend/Flutter CI green. Added immutable customer/merchant-branch/rail/terms consent, server timestamp and required consent before new verified DB facts; migration8 applied dev/test with no drift. Owner-only gated snapshot/proposal API and explicit no-money response; reject assignments/paid goods/cancellation/stale snapshots and duplicate plans. First focused18 passed; full136-test run passed after fifth new case; final descriptor and actual cancellation follow-up under focused19 verification. No payment claim/verification/provider/journal API or customer proposal UI yet.

## C3b consent local completion

136 tests passed: 119 API/provider/PostgreSQL/funding/storage/consent, 8 pricing/commission and 9 web. After final direction/merchant descriptors and actual HTTP whole-order cancellation follow-up, API rebuilt and all19 focused financial storage/HTTP cases passed. API/admin builds, workspace lint, frozen pnpm, schema validation, repo/diff checks passed. Migration8 applied on dev/test, both drift checks clean.

Running smoke first encountered the correct409 post-read route version fence while the consented synthetic location timer updated. Production code was not relaxed; the smoke now consumes only that exact safe GET conflict and allows one fresh read. Final59 running Next/API checks passed; all fixture sessions logged out, graceful cleanup/marker removal and own Next stop confirmed. Public finance counts remain five zeros on each DB and zero scratch schemas. Demo now forcibly keeps both finance flags false because its public-schema cleanup cannot erase immutable finance rows; finance data tests remain in owned migrated schemas.

Changed: consent schema/migration/guards, shared sandbox gate, owner-only funding snapshot/proposal API and direction terms, finance read consent marker and admin label, module wiring, test customer/consent fixtures and5 additional consent cases, demo/smoke safety, API/consent/rollback docs and trackers. Flutter unchanged; inherited PR18 backend/Flutter CI green at `0c449eb`; no fresh browser/device/provider test claim. No verified payment/journal write API, screenshot verification, actual financial transfer or live checkout enabled.

Next exact increment: C3c immutable private payment claims scoped to customer, accepted rider and branch merchant, with explicit counterparty identity/version/idempotency and no automatic money effect. Then authorized sandbox confirmation/canonical signed mock provider events, separate fee/commission journals and connected customer/merchant/rider finance UI. C–G and owner/provider/legal launch gates remain incomplete; do not declare the master plan done.

Safe checkpoint: C3b `e365184` pushed; PR #19 (https://github.com/Imtoord/tayarak/pull/19) open on C3a checkpoint `0c449eb`. Working tree clean before this checkpoint. Resume exactly with `git switch -c codex/c3c-funding-claims` from this branch, read SANDBOX_FUNDING_CONSENT.md and implement scoped private claims without automatic money effects. Do not redo completed A/B/finance foundations, infer a merge, enable live transfers or claim C–G complete. No scheduler or background continuation is configured.

Final verified code checkpoint: backend and Flutter CI success at C3b `e3651848bed0cfaff12d7c84070496ad62d54d06` (runs44946976175/44946976082); Issue #4 updated through PR19. Latest fetched main remains `f880d76`. Local136 regression + final19 focused + final59 running checks passed as detailed above. No servers/fixture markers or public financial rows remain. C3c is not started; exact next branch/task remains in machine state. This checkpoint records completed work, not master-plan completion or an automatic scheduler.

## C3c in progress (2026-11-22 Cairo)

Main refetched remains f880d76. Branch codex/c3c-funding-claims on C3b checkpoint8fe5002. Migration9 applied dev/test; immutable payer/branch/current-rider claims and versioned review metadata, no VERIFIED status or monetary effects. First HTTP failures diagnosed as Prisma decoding PostgreSQL void from advisory lock; fixed with SELECT1 FROM lock, focused payer test passed. Full checks in progress; no new success count assumed. Next canonical signed sandbox confirmation and exact claim/transfer/journal binding, then connected claim UI and remaining C–G.

## C3c local completion

141 tests passed (124 API/provider/Postgres/funding/claims,8 pricing/commission,9 web). Final focused24 rerun passed after asserting open claims prevent goods settlement even when verified fixture funds cover all merchandise; withdrawal changes no ledger. API/admin builds, workspace lint, frozen install/schema/repo checks passed. Migration9 applied dev/test, both drift checks clean. Running61 Next/API checks passed; graceful owned cleanup/Next stop confirmed; all seven public financial/claim tables zero on both DBs and no scratch schemas. No fresh device/browser run; Flutter unchanged.

Changed: immutable claim/event schema and migration, scoped claim list/submit/versioned review module, finance aggregation of open claims and portal count, five financial HTTP/DB cases, disabled-endpoint smoke checks, contracts/rollback docs and trackers. Initial500 from Prisma void advisory-result decode fixed to SELECT1 FROM lock; tests remained enabled. No claim funds verification, monetary writes, live transfers/provider or actual claim UI implemented. Next connected claim review interfaces plus canonical sandbox confirmation and C–G; roadmap incomplete.

C3c f283af2 pushed; PR20 https://github.com/Imtoord/tayarak/pull/20 open on PR19. Continue immediately codex/c3d-claim-portals for connected finance review/branch merchant metadata, then customer/rider clients and canonical confirmation. CI pending; no merge inferred.

## C3d portals in progress

On PR20 checkpoint34954ab. Added scoped merchant-vendor alias and connected finance pending/reject/read-only merchant panel, exact uncertain-command replay and private-state clearing; no verification/payment action. Final focused24 real-HTTP/storage cases passed including alias grant/revocation checks; builds/regression running. Parent PR20 feature backend/Flutter CI green. No schema/dependency change. Browser/device verification unavailable, not claimed.

## C3d local completion

141 broad tests passed (124 API/provider/Postgres/funding,8 domain,9 web). After rate-budget correction, API rebuilt and all24 focused financial tests passed including customer-funded claims across the30-vendor mixed intent fixture. Budget is actor/intent/hour, preserving abuse/replay control without an actor-wide vendor bottleneck. API/admin builds, lint, frozen/repo checks passed;62 running Next/API checks passed with graceful owned cleanup/Next stop. No migration/dependency change;9 remain. No fresh browser/device/Flutter local rerun. Parent PR20 backend/Flutter CI green at34954ab.

Changed: finance/merchant shared RTL claim panel, same-key uncertain review retry, explicit unverified pending/rejected states, parent private refresh clearing; scoped vendor alias with HTTP grant/revocation checks; per-intent budget fix and multi-vendor test; disabled alias smoke; portal/contract/tracker docs. Parent balances remain explicitly last-loaded until refreshed; no optimistic money calculation or payout/verification button. Next customer consent/claim screen then rider clients/canonical sandbox confirmation and remaining C–G.

C3d7cc6d51 pushed, PR21 https://github.com/Imtoord/tayarak/pull/21 open on PR20. Continue immediately customer funding/claim screen. CI pending, no automatic merge or live finance.

## C3e customer client in progress

On C3d checkpoint3e356f1. Added shared customer funding/claim/withdraw screen and API methods, sandbox vendor-card link, exact Arabic/Persian EGP input, consent/payee preview and memory-only same-command retry; server Cairo claim date. Initial path/anchor errors corrected without losing files;12 Dart style lints fixed. Initial shared14/customer5/rider6 tests and analyzers passed, backend141 passed. Final foreign-currency guard/shared test and release-web builds in progress; do not infer final success yet. No migration/dependency or live financial change. Parent PR21 feature backend/Flutter CI green.

## C3e local completion

167 current tests passed:124 API/provider/Postgres/funding,8 pricing/commission,9 web,15 shared Dart/widgets,5 customer and6 rider. Shared/customer/rider analyzers passed; final shared15 includes non-sandbox/non-EGP rejection and exact Arabic input, consent gating, uncertainty replay/claim/withdraw/privacy. Customer and rider release web builds passed sequentially with --no-wasm-dry-run; no runtime Wasm/Android/browser claim. API build/full root tests, workspace lint, frozen pnpm/all three Flutter locks, format/repo checks passed. Admin source unchanged; prior release build exercised through62 running Next/API checks. Owned fixtures/API/Next cleaned, seven public finance tables zero on both DBs and no scratch schemas/marker. No new migration/dependency;9 unchanged.

Changed: shared funding API methods, CustomerFundingScreen/exact EGP parser and5 new unit/widget cases, sandbox per-vendor customer detail entry, server Cairo claim display and HTTP assertion, client documentation and trackers. Initial CLI path/anchor failures and Dart12 style lints fixed without suppressing checks; no unintended source files or SDK upgrade. No real financial verification, transfer, provider, upload, GPS or push. Next accepted-rider funding client and canonical authenticated sandbox confirmation, then C–G. Full roadmap remains incomplete.

C3e06ac170 pushed; PR22 https://github.com/Imtoord/tayarak/pull/22 open on PR21. Issue4 updated through22; CI pending. Continue immediately codex/c3f-rider-funding for accepted-work-only rider claim client, then canonical authenticated sandbox confirmation. No auto-merge/live finance.

## C3f rider client in progress

On C3e checkpoint4c062a9. Added accepted-work-only20-row rider funding view with post-snapshot scope recheck, caller-specific canWithdraw hints, rider native unverified claim/withdraw screen and shared exact money parser. Customer proposal ownership is unchanged. Shared18/rider6 tests and analyzers passed; full backend125 plus8 domain/9web passed. Customer and release-web follow-up still running; no final aggregate inferred yet. Bracket/entry wiring issues fixed before final verification. No schema/dependency/live funds/provider change.

## C3f local completion

171 tests passed:125 API/provider/Postgres/funding,8 domain,9 web,18 shared Dart/widgets,5 customer and6 rider. Shared/customer/rider analyzers and final release web builds passed sequentially --no-wasm-dry-run; no runtime Wasm/device/browser interaction claim. API build/full root test, workspace lint, frozen pnpm/all3 Flutter locks, format/repo checks passed. Admin source unchanged; C3d release used by63 running Next/API checks. Graceful owned fixture/API/Next cleanup confirmed; all7 public financial/claim tables zero on both DBs and zero scratch schemas/marker. No new migration/dependency;9 remain.

Changed: RIDER-only accepted-work metadata with stable20-row cursors and bounded atomic current-scope recheck after snapshot; caller-specific canWithdraw DTO hints; rider native unverified claim/withdraw screen and account link; shared money parser extraction preserving customer export; customer hint consumption; one real-DB paging/revocation test and3 rider widget cases; disabled rider endpoint smoke; contracts/docs/trackers. Temporary bracket/state-client wiring issues corrected before final validation. No real payment/receipt verification, upload, provider, GPS, push, payout, merge or deploy.

Next exact increment: codex/c3g-sandbox-confirmation for authenticated canonical signed mock events, independent counterparty acknowledgements, exact claim/transfer/journal linkage, replay/cancellation/compensation holds and tests. Verified counterparty binding is still mandatory; do not confuse unverified claim UI with actual finance completion. Fee/commission workflows and D–G remain incomplete with external/legal/provider launch gates off.

## C3f follow-up: consented financial parent identity

PR23 https://github.com/Imtoord/tayarak/pull/23 opened; feature1145ef3 backend/Flutter CI succeeded. Follow-up migration10 prevents consent retargeting through parent edits while preserving cancellation. Scope reads compare actual consent branch/customer, and final accepted-rider authority query binds both atomically. Strengthened native tests assert a real non-null Idempotency-Key before comparing retries.

Final follow-up verification:172 tests (126 API/provider/Postgres/funding,8 domain,9 web,18 shared Dart/widgets,5 customer and6 rider; customer/rider unchanged from prior final run). Full root tests, shared tests/analyzer, workspace lint, schema validation/repo/diff checks passed. Migration10 applied to both local dev/test; both Prisma drift checks clean. Earlier final release-web builds and63 running smoke checks still apply to unchanged runtime clients/portal; no fresh Android/browser claim. Command path error in first drift check corrected to the wrapper-relative prisma/schema.prisma, both checks then succeeded. Cleanup rechecked seven public finance tables zero on both databases, no scratch schema/demo marker. No real transactions, merge or deployment. Next C3g canonical authenticated sandbox confirmation and remaining C–G.

## C3g1 synthetic signed-event parser in progress

On PR23 follow-up812ac01 (backend/Flutter CI both success). Main refetched remainsf880d76. Added unused internal stateless TAYARAK_SIGNED_MOCK_V1 HMAC verifier, exact canonical UTF-8 wire format, bound principal/party/claim metadata, trusted-clock freshness and explicit test/write/key gates. Four claim-associated flows only; outgoing platform instructions rejected. No endpoint, DB write, replay receipt, confirmation or transfer. Tests generate ephemeral keys and exercise real cryptographic verification;7 focused tests passed. API build, lint, frozen pnpm and repo/diff checks passed; full regression still running. No schema/app/dependency change or live capability. Canonical consumer/counterparty acknowledgements and atomic financial posting remain mandatory next work.

## C3g1 local completion

179 cumulative tests passed:133 API/provider/Postgres/funding,8 domain,9 web in the final full root run, plus unchanged C3f18 shared/5 customer/6 rider native tests. The7 new tests exercise actual HMAC-SHA256 and strict synthetic protocol handling. API build/workspace lint/frozen pnpm/repo/diff checks passed; no dependencies/schema/controller/app changes. Both databases still have zero rows in seven public finance tables, no scratch schemas/demo marker. Flutter/admin runtime unchanged; prior C3f builds63 smoke checks are historical evidence, not a new parser runtime test. PR23 follow-up812ac01 backend/Flutter CI verified success.

Changed: unused sandbox-provider verifier with exact canonical wire metadata, signatures/freshness/gates, protocol tests registered in CI, disabled example flags and contract/external-setup notes. Does not mark a claim paid, consume events, create receipts/journals, or prove real money. Continue C3g2 exact independent counterparty acknowledgement and authenticated canonical event receipt with atomic claim/consent/transfer/journal/replay and cancellation/hold races. Then remaining C–G. No live funds/automatic merge/deployment.

C3g1 code876cba7 pushed; PR24 https://github.com/Imtoord/tayarak/pull/24 open on PR23. First push DNS failure resolved on one bounded retry; no force push. Full local150 backend/domain/web tests and unchanged29 native tests passed as recorded above. PR24 CI pending verification at checkpoint. Current working tree will be committed clean; next branch codex/c3g2-canonical-confirmation starts from this checkpoint. Full mission remains incomplete; no background scheduler/relaunch exists. Resume from the durable state, not from a new scaffold.

## C3g2 direct-claim confirmation in progress

On PR24 checkpointf5f4255 (backend/Flutter CI green); latest main stillf880d76. Implemented independent branch-merchant acknowledgement and scoped finance consumption of signed CUSTOMER_DIRECT/CUSTOMER_TO_MERCHANT events. Exact immutable customer/branch/claim/amount binding, current merchant grant, order/intent locking, actor-key and global-event replay, transactional transfer/journal/receipt/terminal claim/audit, deferred DB linkage and bounded confirmation attempts. Merchant checkbox/uncertain retry and native confirmed labels added. Other flows, fees and real funds remain off/unimplemented.

Migration11 applied dev/test and both drift checks clean. Initial partial-claim race returned500; added server-side aggregate check under lock and final34 financial tests passed, including overfunding201/409, exact concurrent replay, orphan-receipt rollback, withdrawal and whole-order cancellation races. New shared widget label/no-withdraw test passed; shared19/customer5/rider6 and all analyzers passed; customer and rider final releaseweb --no-wasm-dry-run passed. API/admin builds/lint/frozen/repo checks passed,65 running Next/API checks passed, owned API/Next stopped; nine public finance tables zero in both DBs, no scratch schema/demo marker. Final full regression after last page-bound/test change running; do not infer final aggregate yet. Windows DLL overlap and Dart brace lint fixed; no immutable triggers disabled, test bypasses or applied migration edits.

## C3g2 local completion

188 tests passed:141 API/provider/Postgres/funding,8 domain,9 web in final full root run;19 shared Dart/widgets,5 customer,6 rider. All34 focused financial cases also passed, including new cancellation-vs-confirmation race, current independent merchant acknowledgement, signed exact identity/amount binding, rejected wrong methods/roles, concurrent event replay, partial-claim overfunding201/409, orphan receipt/event transaction rollback, holds/withdrawals, pending-review version3 and attempt limits. No tests skipped or suppressed.

API/admin builds and workspace lint passed; shared/customer/rider analyzers and both final releaseweb builds passed sequentially --no-wasm-dry-run. Frozen pnpm/all3 Flutter locks, final format/schema/repo/diff checks passed. Migration11 applied both dev/test, both schema drift checks clean; no rollback.65 running built Next/API checks passed, including both disabled new endpoints returning503. Owned API/Next stopped, nine public finance tables empty on both DBs, zero scratch schemas/demo marker. No fresh browser/Android/runtime Wasm or real-provider verification.

Changed: append-only acknowledgement/confirmation tables and exact/deferred guards; merchant acknowledgement and privileged signed direct-claim consumer, global-event/actor-command replay, bounded attempt limits; terminal CONFIRMED projection/privacy hints; merchant checkbox/retry interface; native confirmed labels and widget; disabled endpoint smoke; contract/rollback docs. An acknowledgement is never money verification by itself. No real payment/PSP/refund/custody/fee/commission/merge/deploy enabled. Next C3g3 must bind accepted-rider merchant advances/customer-to-rider recovery and immutable rider identity to cash exposure and paid-goods assignment fences, then platform collection/instructions and remaining C–G. Full roadmap remains incomplete.

C3g2 code01f25a3 pushed; PR25 https://github.com/Imtoord/tayarak/pull/25 open on PR24. First push443 timeout resolved by one bounded retry; no force push. Final extra2 targeted HTTP cases passed after tightening exact acknowledgement statuses/unsupported-platform assertions (not counted twice in188 total). Root141 API plus8 domain/9web passed, with19+5+6 native tests and65 running checks as recorded. Cleanup recheck confirmed nine public finance tables empty on both DBs, no scratch schema/demo marker, and no owned listeners on3001/3002. CI pending at checkpoint.

Exact resume: create codex/c3g3-rider-funding-confirmation from this pushed checkpoint. Preserve current direct path; bind accepted-rider merchant advances and customer-to-rider acknowledgements to immutable actual rider identity, with current scope/version/event replay/cancellation/holds, separate journal facts, dispatch cash exposure and paid-goods assignment fences. Test competing rider assignments/advances/reimbursements and current/historical identity privacy before exposing controls. Then platform collections/server-created outgoing instructions, fees/refunds/commission and remaining C–G. No real provider/transfer, auto-merge, deployment or background scheduler/relaunch exists. All external/owner gates remain separately documented.

## C3g3 accepted-rider confirmation and cash: local completion

On PR25 checkpoint9fd1534, backend/Flutter CI green; latest main refetched remainsf880d76. Added canonical RIDER_TO_MERCHANT and CUSTOMER_TO_RIDER confirmation, exact immutable Rider profile/User/accepted-assignment binding, independent merchant/rider acknowledgement and payer/finance separation. Generic payee hints, rider checkbox/uncertain exact-command retry and PAYEE audit action added. COD recovery cannot exceed canonical advances to that same profile/intent; platform-rider COD is refused.

The shared server cash helper is used by candidate ranking, final acceptance and advance confirmation under Rider locks. It conservatively reserves full active-master goods, carries historical canonical unrecovered principal, ignores claims/acknowledgements as cash and treats compensation as a hold rather than refund. Unbound rider facts block for reconciliation. Funded assignment/route ownership and financial profile identity cannot be silently retargeted. Parent/Rider/financial lock guards serialize first payment versus closure/handoff; index14 supports history lookup. Migrations12/13/14 are additive, applied dev/test, both schema drift checks clean. No applied migrations edited, trigger bypass or financial-row erasure.

196 tests passed:148 API/provider/Postgres/funding +8 domain +9 web +20 shared Dart/widgets +5 customer +6 rider. Full root passed including41 financial cases. Final API audit-name build and2 focused HTTP/audit/handoff cases passed (overlap, not added twice). Shared/customer/rider analyzers, both final release web builds --no-wasm-dry-run, workspace lint/frozen pnpm/repo/diff passed. Admin source unchanged; prior release used for66 running Next/API checks. Owned fixture/API/Next stopped, nine public finance tables zero both DBs, no scratch schema/demo marker. Flutter locks/final format follow-up tracked separately. No fresh Android/browser/runtime Wasm/real PSP claim.

Exact contract/migration rollback/assumptions: SANDBOX_RIDER_CONFIRMATION.md. Active-order cash remains intentionally conservative; no payment claim reduces operational reservation. Physical completion/returns/refunds/fees/commission and C–G remain unfinished. Next C3g4 platform collections as liabilities, independent finance payee acknowledgement and exact signed receipts, then separately approved outgoing instructions. No live transfer, auto-merge, deployment or scheduler.

C3g3 final all3 Flutter frozen-lock and Dart format verification passed. Cleanup rechecked nine public financial tables empty on dev/test, no scratch schema/demo marker. No dependency changes.

C3g3f4e3917 pushed; PR26 https://github.com/Imtoord/tayarak/pull/26 open on PR25. Two transient push443/DNS failures resolved on the third bounded attempt after DNS resolution; no force push or host/TLS/credential changes. CI pending at checkpoint. Continue immediately C3g4 independently acknowledged platform collection as liability; no real funds/merge/deploy.

## C3g4 independently acknowledged platform collection: local completion

On PR26 checkpoint8b376c9, backend/Flutter CI now verified success; main refetched remainsf880d76. CUSTOMER_TO_PLATFORM claims now require a current independent scoped finance payee acknowledgement and a different current finance confirming actor with exact signed synthetic platform identity. Collection has an independent goods cap, is not offset by already funded merchant/rider receipts, and posts only PLATFORM clearing/goods-held liability. No automatic spending, revenue or rider cash-capacity release. Portal checkbox/receipt labels distinguish platform payee; generic acknowledgement flags and accurate incoming-only projection marker added.

200 cumulative tests passed:152 API/provider/Postgres/funding +8 domain +9 web in final full root run; unchanged C3g3 final20 shared/5 customer/6 rider native evidence. All45 focused finance cases also passed. API/admin builds/workspace lint/frozen pnpm/schema/repo/diff passed; migration15 applied both dev/test, both drift checks clean.67 running Next/API checks passed with the new privileged acknowledgement gate503 check. Owned API/Next stopped, nine public finance tables empty both DBs, no scratch schema/demo marker. Native clients unchanged; no fresh Android/browser/real PSP/runtime Wasm claim.

Changed: four-flow current context/independent finance payee guards (additive migration15), role-specific acknowledgement and exact platform event/cap handling, portal labels, incoming-only claimWorkflow marker,4 real financial cases, disabled-route smoke and API/rollback docs. No new dependency/table or applied migration edits. Contract: SANDBOX_PLATFORM_COLLECTION.md. Next C3g5 server-created outgoing instructions/reservations/independent approval, then signed execution/beneficiary acknowledgement, fees/refunds/custody/commission and remaining C–G. No live funds/automatic merge/deployment/scheduler.

C3g48f52cf6 pushed; PR27 https://github.com/Imtoord/tayarak/pull/27 open on PR26. CI pending at checkpoint; source tree clean and main refetchedf880d76. Continue C3g5 outgoing instruction reservations/independent approval before any signed mock execution. No real funds/merge/deploy.

## C3g5 outgoing reservation/review: local completion

On PR27 checkpointc1944c4 (backend/Flutter CI now green). Added server-derived exact merchant/historical-rider beneficiary reservations, canonical fund/payable caps, immutable instruction/event history,20-minute trusted DB-clock expiry, independent current-actor/versioned approval/rejection/cancellation, actor-key replay and scoped20-row history. Proposal/approval are explicitly non-executable and post no transfer/journal. Finance controls retain exact uncertain commands; Arabic/Persian EGP parser never rounds money. Held/cancelled/unbound contexts expose no spendable budget.

209 distinct cumulative tests passed:160 API/provider/Postgres/funding,8 domain,10 web, plus unchanged C3g3 final20 shared/5 customer/6 rider native evidence. Precise current evidence: full root158 API+8domain+10web passed; final53 financial cases include the2 newly added instruction pagination/grant-loss/approval-cancellation cases (also independently targeted). No double counting. Final53 covers exact reservations, self-approval/foreign/revoked authority, stale snapshots, competing budgets, beneficiary tampering, immutable/orphan-event guards, actual canonical rider recovery limits, expiry with an owned-schema mocked clock restored in finally, no monetary posting,20/actor/intent rate and replay,21-row pagination and read revocation.

API/admin builds, workspace lint, frozen pnpm, schema/repo/diff passed. Migrations16/17/18 applied dev/test with both drift checks clean, no applied migration edits/backfill/trigger bypass. Final Next release after CSS/wording passed.70 running Next/API checks passed; owned API/Next stopped, eleven public finance/control tables empty on both DBs, no scratch schemas/demo marker. Native clients/dependencies unchanged; no fresh device/browser/actual PSP/runtime Wasm claim.

Contract/rollback/expiry assumptions: SANDBOX_OUTGOING_INSTRUCTIONS.md. Next C3g6 must add a separate signed outgoing attempt protocol and execution-start state with permanent reservation while outcome is unknown, exact beneficiary acknowledgement, immutable definitive receipts/atomic journal/cash recovery and cancellation/hold/replay tests. Current20-minute expiry applies only to unexecuted controls and must not release an in-flight payment. No real funds/auto-merge/deploy/scheduler; remaining C–G/external gates stay open.

C3g5c0db5fb pushed; PR28 https://github.com/Imtoord/tayarak/pull/28 open on PR27. CI pending at checkpoint. Next isolated mock outgoing protocol and permanent attempt reservations, without provider calls or real funds. Current controls cannot execute money. No auto-merge/deploy/scheduler.

## C3g6a in progress

On PR28 checkpointaa5cd0f, backend/Flutter CI verified green. Added isolated outgoing mock observation protocol with exact instruction/attempt/nonce/beneficiary/principal metadata, separate signature namespace and explicit UNKNOWN versus REJECTED_NO_FUNDS_MOVED. Stateless verifier authenticates only; no network/event consumption/posting. Migration19 adds immutable server-created mock attempt and atomic EXECUTION_PENDING state after current independent approval, with permanent reservation beyond the former20-minute pre-start expiry. No provider request is sent, attempts cannot be cancelled/expired or treated as bank success; future definitive receipt/beneficiary verification is still required. New mock gate defaults false.

Focused57 financial +7 outgoing cryptographic protocol tests passed. Initial lint began before Prisma generation and saw stale types; API generation/build then passed and lint/full regression rerun underway. A prior combined checkpoint/git command was auto-review rejected without a detailed reason; split documentation/local commit/push/branch operations succeeded without permission changes. Full final counts/build/drift/smoke pending, no aggregate success inferred yet. No real funds/auto-merge/deploy.

## C3g6a local completion

220 cumulative tests passed: final root171 API/provider/Postgres/funding +8 domain +10 web, plus unchanged C3g3 final20 shared/5 customer/6 rider native evidence (later parent CI also green).64 focused cases passed:57 actual financial HTTP/Postgres cases and7 separate outgoing HMAC cases. Current-maker/approver/start gates, exact concurrent start replay, no bank request/posting, permanent hold beyond21-minute clock advance, raw orphan/state/transaction guards, start-cancellation race, malformed/wrong-key/cross-channel/currency/party/nonce/purpose/freshness protocol failures are covered. No tests suppressed.

Initial lint saw stale Prisma18 types while19 generation was pending. After completed generation/API build, lint passed without source type suppression; final root and admin release build passed. Migration19 applied dev/test, both drift checks clean. Frozen pnpm/schema/repo/diff passed; dependencies/native unchanged.71 running Next/API checks passed, including disabled start route503. Owned API/Next stopped, twelve public finance/control tables zero both DBs, no scratch schema/demo marker. No fresh device/browser/runtime Wasm/real PSP verification.

Changed: new immutable logical attempt and atomic EXECUTION_PENDING/permanent reservation guards (migration19); gated no-network start API/finance checkbox; separate stateless canonical signed outgoing observation protocol and7 cryptographic cases;4 new real control/expiry/race cases; default-false mock gate and readiness markers, contract/rollback docs. Attempt nonce/actor/transaction metadata stays private. A signed observation is not consumed or finalized yet; generic FAILED/TIMEOUT cannot imply no money moved. Current expired pre-start controls still release only reservations; pending attempts cannot expire/cancel to free funds.

Exact contract: SANDBOX_OUTGOING_ATTEMPTS.md. Continue C3g6b immutable observations, definitive/unknown/conflicting outcome history, independent exact beneficiary acknowledgement, atomic transfer/journal/cash recovery and post-start cancellation/hold/replay. No real funds, automatic merge, deployment or scheduler; fees/refunds/custody/commission and remaining C–G/external gates stay open.

C3g6a final main fetch first hit a transient443 timeout; one retry succeeded and reconfirmedf880d76. No source/ref rewrite.

C3g6a846d014 pushed; PR29 https://github.com/Imtoord/tayarak/pull/29 open on PR28. CI pending at checkpoint. Continue durable outgoing observation history and explicit unknown/definitive/conflicting reconciliation before beneficiary acknowledgement/final posting. No bank request or real funds.

## C3g6b1 — durable outgoing observation capture

Stacked on PR29 checkpoint `00b9325d504fd1309a90dc470e996061e69fe57f`; backend44989772172 and Flutter44989772087 both green. Immutable exact server-attempt/nonce/beneficiary/amount signed observation capture, globally unique event/digest and current scoped finance history with bounded pages and post-snapshot grant check. Aggregate all evidence so UNKNOWN never overwrites a definitive result and contradictory success/no-funds proofs remain visible. All observations conservatively hold intent balances/budgets; attempt reservations stay permanent, including no-funds reports, until the next reviewed outcome reducer. Raw DB metadata/authority/transaction/time/immutability guards and first-start/compensation serialization prevent arithmetic erasure of an in-flight attempt. No provider send, outgoing posting, refund or Rider usable-cash credit. Portal explains observed outcomes/hold reasons without private proof fields. Contract/migration/rollback/continuation: SANDBOX_OUTGOING_OBSERVATIONS.md.

Final focused73 passed (66 finance/Postgres +7 outgoing protocol). Full root180 API/provider/Postgres +8 domain +10 web passed, zero skips. Native31 unchanged and last executed C3g3, also covered by green parent Flutter CI; cumulative229, not229 freshly rerun here. API/admin builds, workspace lint, frozen pnpm, schema validation,20 migrations dev/test, both drift checks, repo/diff passed. Initial event replay test found a full-row DTO/BigInt500; replaced with explicit public fields and reran focused/full successfully without suppression. Running built Next/API smoke and cleanup follow below. No fresh browser/Android/runtime Wasm/real PSP verification.

Next C3g6b2 durable derived outcome transitions/reconciliation with safe definitive no-funds release/conflict holds, then C3g6c independent exact beneficiary acknowledgements and atomic canonical transfer/journal/Rider historical cash recovery. Continue C–G. Actual providers/keys, legal/payment policy, device coverage and launch gates remain open. No real funds, auto-merge, deployment or scheduler.

Final C3g6b1 running smoke:73 built Next/API checks passed. Owned API/Next stopped and fixture cleanup verified: thirteen public financial/control tables all empty both dev/test, no finance scratch schema or demo marker.

Feature60737af1d32828e514bd131f85b719bc5c2d1f9a pushed; PR30 https://github.com/Imtoord/tayarak/pull/30 open on PR29. CI pending at this checkpoint. Continue C3g6b2 durable derived outcome transitions and conservative release/contradiction handling, then beneficiary finalization. No real funds.

## C3g6b2 — atomic evidence-derived outgoing outcomes

Stacked on PR30 checkpoint134f95063d316cb514752aa863c32eea3eb6e74d, backend45066461923/Flutter45066462017 both success. Each new signed observation atomically links the next immutable instruction state, with SQL current actor/transaction/exact-evidence reducer and deferred no-orphan guard. Definitive no-funds plus matching durable state releases only its reservation; UNKNOWN/success/conflict and legacy unlinked evidence stay held. Late contradictory success survives release, operational cancellation or arithmetic correction and prevents starting a new approved replacement. Separate partial attempts do not create a false conflict. Unknown/human review/expiry cannot release or override a started outcome. No provider send, outgoing posting, refund or Rider cash credit. Migration21 additive, no applied edits/history rewrite/rollback. Main refetched remainsf880d76.

79 focused passed; final extra late-conflict-after-correction case passed in full root (80 distinct finance/protocol cases). Final full root187 API/provider/Postgres +8domain +10web passed, zero skips. Unchanged native31 from previous C3g3 execution and parent green CI gives236 cumulative, not236 freshly rerun. API/admin builds, final lint, frozen pnpm, schema/repo/diff and both dev/test21 migration/drift checks passed. Running smoke/cleanup recorded below. No new dependency/native code, real PSP, Android/browser/runtime Wasm claim. Exact contract/rollback: SANDBOX_OUTGOING_OUTCOMES.md.

Self-review identified the next hardening boundary: authenticated event-ID reuse with changed signed evidence is currently rejected409, preserving canonical uniqueness but needs immutable quarantine/holds for every implicated attempt before outgoing posting is enabled. Continue C3g6b3 to close this gap, then C3g6c beneficiary ack/canonical financial posting/historical Rider cash recovery and remaining C–G. Actual financial sending/live checkout/merge/deploy remain off.

C3g6b2 final running smoke:73 built Next/API checks passed. Owned servers/fixtures cleaned, thirteen public finance/control tables empty both DBs, scratch0 and no demo marker.

Sourceb20e2423b1d52f3b13983e818655e21fafe19eed pushed; PR31 https://github.com/Imtoord/tayarak/pull/31 open on PR30. CI pending at checkpoint. Continue C3g6b3 authenticated changed-event-ID quarantine/holds before any outgoing posting. No actual funds.

## C3g6b3 — authenticated provider-event collision quarantine

Stacked on PR31 checkpoint3fb05aaa41600b357e14a0207d6d9d59dd55795b, backend45067819568/Flutter45067819565 both success. Valid signed exact-bound changed evidence for a globally existing outgoing event is now retained in immutable quarantine rather than discarded409. Canonical original observation/event remains unchanged. Opaque201 accepted:false/quarantined:true response leaks no original linkage; same-key/evidence replay returns one quarantine/audit. Both original and incoming attempts are conservatively held even across a truly different region without original-region read access. Stable parent locks serialize collisions against starts/corrections; a quarantine survives later no-funds proof, expiry/human controls and prior no-funds release. Effective instruction hold preserves the actual immutable event version. Signature/staleness/binding failures create no quarantine. Migration22 adds table14, immutable exact metadata/current-actor/transaction/time guards, indexes and authoritative reducer/budget hold. No outgoing request/posting/refund/Rider cash credit. Contract/rollback: SANDBOX_OUTGOING_QUARANTINE.md.

Final86 focused cases passed. Full root193 API/provider/Postgres +8domain +10web passed zero skips. Unchanged native31 prior execution/parent CI gives242 cumulative, not242 freshly rerun. API/admin builds, lint, frozen pnpm, schema/repo/diff,22 dev/test migrations and both drift checks passed. Running smoke/cleanup follow below. No new dependency/native code, Android/browser/runtime Wasm or actual PSP claim.

Next C3g6c exact independent beneficiary acknowledgement with scoped historical metadata/revocation/immutable receipt, then atomic canonical outgoing transfer/journal/completion and same original Rider historical cash recovery. Preserve quarantine, current permissions, cancellation/hold and replay/late-contradiction fences. Quarantine resolution/live provider/business/device gates and remaining C–G stay open. No actual funds, merge, deployment or scheduler.

C3g6b3 final running smoke:73 built Next/API checks passed. Owned servers/fixtures stopped and cleaned; fourteen public financial/control tables empty both DBs, scratch0 and no demo marker.

Source51e82437a56bd172901dcc53191e4e052198ec35 pushed; PR32 https://github.com/Imtoord/tayarak/pull/32 open on PR31. CI pending at checkpoint. First push443 timeout resolved with one bounded retry; no force push or permission changes. Continue C3g6c exact independent beneficiary acknowledgement, then atomic canonical outgoing completion/cash recovery; no actual funds.

## C3g6c1 — independent exact beneficiary receipt metadata

Stacked on PR32 checkpoint087c90881195b358392cb29d2cb84f51efa6b27a, backend45069515091/Flutter45069515085 both success (PR description CI update transiently failed once, bounded retry succeeded). Added scoped current merchant-branch/original canonically advancing Rider history/detail and immutable receipt after exact unconflicted PROVIDER_CONFIRMED. Caller differs from historical customer/maker/approver/starter/all proof recorders, even after role change. Closed assignments/offline/inactive/suspended Rider and operational cancellation retain financial history without new work eligibility. Current role/branch/identity, version/amount/gates, privacy/cursors/post-snapshot fences and SQL exact proof/current actor/transaction/immutability guards remain. Receipt/audit/command commit atomically and replay once; no outgoing transfer/journal/refund/usable cash. Finance hints hide acknowledgements while writes gated off and distinguish acknowledged-but-unposted from awaiting-beneficiary. Client receipt controls/final posting remain planned. Contract/rollback: SANDBOX_BENEFICIARY_ACKNOWLEDGEMENTS.md.

94 focused passed;2 added paging/authority cases passed in full root (96 distinct finance/protocol cases). Full root203 API/provider/Postgres +8domain +10web passed zero skips. After final presentation/gate hints, API rebuild and2 overlapping targeted cases passed, zero skips; final admin release/lint/frozen/repo/diff passed. Native31 unchanged prior execution/parent CI gives252 cumulative, not252 freshly rerun. Migrations23/24 applied dev/test. Initial drift exposed different PostgreSQL/Prisma long-name truncation; additive24 explicit mapped FK/unique names fixed both drift checks, no data/trigger/applied migration edit. Running smoke/cleanup follow below. No new dependency/native code, Android/browser/runtime Wasm/actual PSP claim.

Next C3g6c2 connected explicit merchant/Rider receipt/history, typed client/privacy/retry tests, then atomic canonical outgoing posting/final receipt and same original Rider cash recovery. Stale/revoked acknowledgement and quarantine require auditable resolution, not deleting old facts. Preserve cancellation/hold/current authority/replay/late-contradiction fences; actual provider sending, fees/refunds/settlements, business/device and remaining C–G gates stay open. No actual funds, merge/deploy/scheduler.

C3g6c1 final running smoke:77 built Next/API checks passed. Owned servers/fixtures stopped and cleaned; fifteen public finance/control tables empty both DBs, scratch0 and no demo marker.

Source9107da1f23c77da0435f2e46f646df5478a81a28 pushed; PR33 https://github.com/Imtoord/tayarak/pull/33 open on PR32. CI pending at checkpoint. Continue C3g6c2 connected beneficiary receipt/history/retry controls, then canonical outgoing posting/original Rider cash recovery. No actual funds.

## Interposed correctness fix — financial mixed isolation

While C3g6c2 clients were being validated, the existing first-start/correction race failed with BOTH operations committed in the owned schema. A paused serializable-snapshot reproduction confirmed the defect before the fix: expected rejection was missing. Row locks on unchanged parent rows did not refresh the snapshot after a trusted READ COMMITTED writer. No actual bank request/funds were involved. Additive25 creates a monotonic mutable technical intent-fence row, forcing stale serializable writers to abort/retry;26 extends the same boundary to financial assignment/custody/closure guards. Cross-attempt quarantine fences both parents. Monetary facts, exact journals, roles and immutable history remain unchanged; the technical revision is not money/authority and is not exposed in DTOs. Existing Mutations retry uses a fresh transaction; deterministic actual API case returns409 after observing correction and consumes no key/attempt. Details/rollback: SANDBOX_FINANCE_SERIALIZATION.md.

5 focused mixed-isolation cases passed. Exact financial backend source208 API/provider/Postgres +8domain passed zero skips, including5 new deterministic/API/metadata cases (the first focused set was5 with the original race; final API retry case is covered by full208).10 tracked unchanged web tests passed. Parent PR33 checkpoint2eab1f7 backend45072062763/Flutter45072062754 both green; native31 source unchanged in this independent financial fix, giving257 cumulative with prior evidence rather than fresh exact-source native runs. API build/lint/frozen/schema/repo/diff,26 dev/test migrations and both drift checks passed. Running smoke/cleanup follow below. No applied edits/trigger bypass/history purge or real PSP/Android/browser/runtime Wasm claim.

Connected client work is retained UNSTAGED and excluded from the financial fix diff. Its provisional26 shared+7 Rider+5 customer and6 new web tests passed; customer release web passed, Rider release pending. The client-only API metadata extension/test hunk were reversibly saved to ignored .local/c3g6c2-beneficiary-metadata.patch and .local/c3g6c2-beneficiary-metadata-test.patch while testing exact financial backend source. Restore both with git apply after the independent fix checkpoint, then resume C3g6c2. No work was discarded. Current Git branch remains client branch; publish only staged financial fix as codex/finance-serialization-fence on PR33, then restack/resume clients. All live funds/checkout/merge/deploy remain off.

Independent finance fix final smoke:77 running API/Next checks passed using the existing local web build (which includes retained client work; not an exact-source web rebuild claim). Owned servers/fixtures stopped/cleaned; sixteen public finance/control/technical tables empty both DBs, scratch0 and no marker. Main refetched remainsf880d76. Retained client Rider release web also passed --no-wasm-dry-run; both native web releases compile, with no runtime Wasm/device claim.

Finance-only sourceabe0353bb2f1a5346fe6ee943864a518723b509d pushed; PR34 https://github.com/Imtoord/tayarak/pull/34 open on PR33. Current checkout switched to financial review branch with retained unstaged clients preserved. CI pending. After this checkpoint, switch client branch, merge --ff-only the financial branch, restore both saved metadata patches, then finish C3g6c2 validation/PR. No actual funds.
