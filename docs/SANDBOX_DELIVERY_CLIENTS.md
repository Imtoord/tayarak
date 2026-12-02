# Original-customer/Rider delivery clients and owned cycle — D3z

This dependent increment connects the independently confirmed synthetic completion from PR72 to the Cairo/Arabic RTL customer and Rider apps. All production-disabled finance, statement, completion and routing gates remain unchanged. No physical delivery proof, bank/wallet/customer payment, refund, fee or commission recognition, device GPS, provider sending, deployment or automatic merge is added.

## Clients and retained history

The customer has a capability-gated delivery entry in a synthetic order's details. The Rider has a capability-gated next-dropoff entry and a separate recorded-delivery history picker, including completed assignments which have left the current route. Both open the same private responsive RTL timeline: original Rider declaration, independent original-customer acknowledgement and separate synthetic operational completion. Customer consent may atomically acknowledge and complete, or complete an already retained independent ACK. A Rider can only record its own declaration. The screen never collects another actor's identity, a proof photo/OTP/location, money or client route facts.

The SDK validates sandbox/false real-effect markers, original audience/authorship, strict stream phases, bounded identifiers/integer versions, UTC/Cairo times, holds, complete receipt links and consistent snapshots between the two reads. Typed immutable models retain no raw actor/session/location/vendor-manifest/money payload. One memory-only actor/order/role/session-revision command freezes the exact body and key after explicit consent. Ambiguous responses, malformed successful receipts and503 preserve that command; refresh/new confirmation is blocked until the same attempt resolves. Definitive failures require fresh reads. Logout, same-account reauthentication, page disposal and API-instance replacement cannot revive old private state or publish late receipts. Known statement/completion identities and monotonic history prevent reopening an older action.

Unselected consent disables the action. Loading, unavailable/empty/read-only/held/uncertain/completed states are explicit. Private data disappears on session loss. Long Arabic text wraps at320px with enlarged text. Layout width is bounded for large screens, controls have labels/semantics, timestamps use server Cairo text, and Rider history displays localized counts with20-row pages and scoped older-page cursors. There is no vendor-count business limit.

## Minimal read APIs

- GET `/api/delivery-capabilities`: current authenticated CUSTOMER/RIDER only; returns default-off feature hints, with current role/session and owned-context publication checks. It is never an order-specific write grant.
- GET `/api/rider/delivery-history-targets?before=<last-order>`: fixed original-Rider audience, at most20 minimal rows plus a scoped cursor. Each row includes only order ID, vendor count, original declaration UTC/Cairo time and DECLARED/ACKNOWLEDGED/COMPLETED phase.

History's final single SQL statement binds original immutable declaration, assignment/acceptance, route/Rider identity, mocked checkout/region, current active reader/session/DB expiry, actual original-nonce-owned context and scoped cursor before publication. Offline/suspended original contractors can read retained history; this grants no new work or action. No customer locations, actor IDs, funding details or other masters are returned. Every response is `no-store`; current gates are checked again synchronously after SQL. Existing migrations1–39 remain untouched; this increment has no schema migration.

## Explicit original-owned operator cycle

Build the API, then from the repository root run:

```powershell
node apps/api/scripts/run-owned-delivery-scenario.mjs --allow --vendors=4 --vehicle=MOTORCYCLE
```

The runner requires separate local public `_dev`/`_test` URLs and refuses production, missing permission and an existing lab marker. It starts its own child/marker and original nonce-owned schema, with disabled live routing and an injected mock adapter. The child uses the real customer cart/quote/review/all-branch-consent checkout API, Merchant preparation, explicit original-Rider offer acceptance and canonical signed-mock direct merchant confirmations. No custody or delivery event is seeded. Real independent authenticated Customer/Merchant/Rider sessions then submit each handover, Rider declaration and customer completion using current native snapshots and explicit consent. Wrong actors/anonymous readers, missing consent, changed-key/body conflicts, exact retries and late full-order cancellation are checked.

The runner verifies every vendor/master/assignment/job/remaining route, exact event counts, unchanged stock/transfer/journal/line records and no refund/physical/payment/fee/commission effects. It stops only its matching original child through its guarded stop endpoint; the child verifies its original nonce before dropping its own schema. Public22-table counts must match before/after. Existing markers and unknown-owner schemas are never adopted or reset. Ambiguous startup/cleanup preserves the marker for original-owner review.

Fixture choices1/4/30 are the requested test variants, not a business/store-count limit. All four vehicle classes are supported. Existing default consent/unverified-claim lab and `--pickup-scenario` behavior remain available; delivery flags are forced false unless the delivery mode is explicit. Duplicate/unknown/mixed options reject before marker/DB creation. Startup diagnostics expose only a fixed setup-stage label and sanitized status/code, never credentials or response bodies.

## Verification and visual evidence

The current complete Node run passes578 tests (517API/PostgreSQL/HTTP,8domain,51web,2build-tool); all3 Flutter locked offline pub/analyzers/tests pass122 (90SDK,24customer,8Rider):700 fresh distinct,0 failures/skips. New coverage is3 PostgreSQL discovery/session/privacy cases,5 owned-cycle/options cases and23 SDK/app/widget cases. The cycle matrix runs1/BICYCLE,4/MOTORCYCLE,30/CAR and4/TUKTUK. A separate30-completed-master test proves original-Rider terminal-route reuse and20+10 retained pagination without money/stock/cargo loss. These cases are included in the totals, not added twice.

A separate original-owned native cycle captures12 actual HTTP DTOs across6 delivery contract kinds and both original audiences; `packages/tayarak_api/tool/verify_owned_delivery_contracts.dart` validates those private DTOs against the real SDK models. The captured file stays ignored in `.local`, contains no login/token data and is never staged. This is native wire-contract evidence, separate from mocked unit fixtures and browser/device testing.

Two inspected390×844 native Flutter widget renders use those actual owned API DTOs, real licensed Cairo/Material fonts and the established Tayarak red/ink style:

- [Customer independent confirmation](screenshots/d3z-customer-confirmation-widget.png).
- [Original Rider completed history](screenshots/d3z-rider-completed-widget.png).

These are offline widget renders, not browser/device screenshots or proof of a physical delivery. Production web builds, current Next/API smoke/security/hash/cleanup checks and exact-source CI are recorded in the execution state after completion. Initial local fixture issues (an int-typed test map instead of decoded JSON, one nested-loop brace, using an order-detail view instead of checkout version snapshots, and the read-only custody history URL instead of declaration prerequisites) were corrected; final checks are not represented by those failed attempts.

## Remaining boundaries

No new external delivery notice/provider is emitted; existing redacted custody notices retain their existing behavior and this delivery screen refreshes explicitly. New delivery notifications remain part of the deferred notification phase. Production recipient/delegation/proof/dispute policy, actual payment/recovery/settlement, licensed product/legal review, provider credentials/coverage, hosting and launch approval remain external gates. Android/device and Windows native builds require missing Android SDK/Visual Studio C++; actual Wasm and a new browser walkthrough remain unexecuted. The prior browser-origin approval denial is respected without a workaround. Once this locally available delivery integration checkpoint is published, the next work is the requested earliest-first pending-stack code/security/conflict/migration audit and ordered owner merge plan, not unrelated features. Never merge automatically.

Final local build/runtime/security checkpoint: both Flutter JS releases/API/Next builds, all analyzers/locked pub/39-file format/lint/repo,112 builtNextAPI checks,39 exact hashes/no drift, fullNode audit0 and hostedPub OSV66 versions0 findings14SDKpath exclusions, original-owner cleanup/public22-table zero counts pass. Initial smoke was attempted before its ready marker existed; no request was sent, and the ready-server112-check rerun passed. Parent PR72 exact7660c3f CI/Flutter succeeded with real steps; this not-yet-published exact source CI is not claimed.

Final parent-page privacy review additionally reproduced three pre-existing cache leaks: customer detail after same-account reauthentication, customer detail after a403 authority refresh, and Rider work after a different-account login. Original API/actor/role/session/order binding and epoch/current-session final checks now dispose/withhold those rows and late callbacks; Rider cached work/maps/capabilities reset before a new reader is published. Every repro failed before its fix, then the complete updated Customer24/Rider8 suites and both analyzers passed. The unchanged578 Node/90 SDK checks remain valid; total700 distinct tests pass. Both final app JS releases passed after this client-only repair.

Final post-privacy-fix verification: updated complete Customer24/Rider8 suites, both analyzers,39-file format and both rebuilt JS releases pass.700 distinct local tests have no unresolved failure/skip; unchanged578 Node/90 SDK suites were not needlessly rerun. Exact source publication/CI remains next.
