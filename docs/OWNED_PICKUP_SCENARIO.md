# Opt-in owned pickup scenario — D3o

The existing local finance lab now accepts exactly one optional argument, `--pickup-scenario`. It creates a ready two-branch synthetic order, canonically funded through CUSTOMER_DIRECT, and an independently accepted original Rider. No custody event is seeded: Merchant and Rider must explicitly record their separate actions through their authenticated clients or the existing APIs.

Default operation remains consent/unverified-claim only. It explicitly forces all three custody flags off, even if inherited environment variables enabled them. Unknown/repeated arguments, missing ALLOW_SYNTHETIC_FINANCE_LAB permission and production are rejected before marker/schema creation. The existing separate local public `_dev`/`_test`, random new schema and exact process-owned cleanup nonce requirements remain intact; an existing schema is never adopted.

## Canonical synthetic setup

After the lab creates its new nonce-owned schema, the option enables the existing custody history/declaration/ACK gates only in that process. Every funding consent, preparation state, Rider profile/availability, fictional location, explicit assignment acceptance, payee acknowledgement and signed mock confirmation uses the existing authenticated API and native transactional guards. It creates two101/201-piaster synthetic direct-principal confirmations, not real bank money. The mock HMAC key exists only during seeding; the mock confirmation flag is then disabled and its environment key cleared before readiness. Outgoing funding, workers, real road routing, chat, live checkout and provider sending remain disabled. No SQL/model/dependency changes.

All four vehicle policies retain their original300-second route/location freshness limits. The first setup probe attempted3600 and was rejected by existing controls; it was corrected to300 rather than relaxing a guard. Real device GPS is never requested: fixture coordinates and consent belong only to the fictional Rider. Native server checks decide whether each current command is still feasible.

## Run locally

From the repository root, with the existing separate local databases configured and API/web builds available:

```powershell
corepack pnpm --filter @tayarak/api build
$env:ALLOW_SYNTHETIC_FINANCE_LAB='true'
$env:FINANCE_LAB_PORT='3001'
node apps/api/scripts/owned-finance-lab.mjs --pickup-scenario
```

Use an available loopback port;3001 lets the unchanged Next proxy and default Rider web API URL work together. Do not stop/adopt another run to take its port. In separate terminals, start Next on3002 and serve the Rider JS release on3100:

```powershell
corepack pnpm --filter @tayarak/admin exec next start -p 3002 -H 127.0.0.1
python -m http.server 3100 --bind 127.0.0.1 --directory apps/rider/build/web
```

The private ignored `.local/owned-finance-lab.json` contains only disposable fixture logins and operator metadata; never commit or publish it. Open the Merchant portal at `http://127.0.0.1:3002/merchant` and Rider app at `http://127.0.0.1:3100`. Use their distinct synthetic accounts. In Flutter web, enable its accessibility entry and use the focused native text editor for input; merely filling a semantics-proxy DOM node does not prove the visible controller received the value.

Open the next named Merchant branch, read its prerequisites, check consent and declare. The original Rider opens that same branch, reads the declaration, explicitly checks independent consent and acknowledges. Repeat for the second branch after the server advances the route. Other branches remain held until their own next-stop prerequisites pass. Refresh parent order/route and leaf history explicitly to inspect the latest observations; this slice does not introduce live polling or automatic mutation retries.

Both pickups leave one customer drop-off and an OUT_FOR_DELIVERY synthetic master, not delivery or financial completion. The public demo still hides the custody feature. Stop the lab with `node apps/api/scripts/stop-owned-finance-lab.mjs`; this verifies the matching live run and removes only its exact nonce-owned schema. Stop only the preview processes you started.

## Actual verification

On2026-11-30, the running Next Merchant client and Flutter JS Rider client completed both independent branch handovers. Both consents began unchecked; each acknowledgement produced recorded history with Cairo timestamps, no second confirmation action, and no financial/provider operation. Both actors signed out and their private views cleared.

Inspected real browser captures: [first Rider pickup](screenshots/d3o-rider-recorded-pickup.jpg), [second Rider pickup](screenshots/d3o-rider-second-recorded-pickup.jpg), [Merchant order states](screenshots/d3o-merchant-recorded-pickup.jpg). These are actual running clients, unlike the earlier D3m widget renders. The browser's full-page capture failed; normal viewport capture succeeded, without repeating any mutation.

Independent DB verification found exactly4 custody events in two Merchant/Rider pairs, distinct actors per pair,2 canonical synthetic CUSTOMER_TO_MERCHANT transfers totaling302 piasters,0 instructions/outgoing attempts, both vendors PICKED_UP, the master OUT_FOR_DELIVERY and only one DROPOFF remaining. The canonical API integration test also compares all transfer/journal/line counts before and after both handovers.

The initial focused suite had4pass/1failure from the test's incorrect Prisma model name; corrected to vehiclePolicy and the focused handover passed. No policy or native integrity assertion was weakened. Final suite/build/security results are appended after verification. GitHub Actions remains subject to the owner's last-confirmed account billing block; no manual rerun, spending, billing/settings changes, merge or deployment.

## Interrupted-run retention

At the2026-11-30 resumption, the previous lab service was no longer listening. Its private marker was retained under an ignored archived filename; the prior schema was not adopted or erased because the original process cleanup nonce was unavailable. This is one pre-existing interrupted schema requiring ownership-recovery review. All new runs remove their own schemas and public financial/control/custody tables remain empty; do not report global scratch0 while that old schema is retained. No broad reset, immutable-row deletion or trigger bypass was used.

Remaining work includes dependent-view refresh polish, redacted custody notices/historical discovery, delivery/returns/recovery/fees/commission settlements and remaining master C–G. Real road/map/GPS/notifications/PSP/banking, regulated pharmacy and return/loss/refund/launch policies still require their existing credentials and approvals. No new external credential is required for this isolated scenario.


Final D3o2026-11-30:468 fresh root Node tests (408API/PostgreSQL+8domain+50web+2tool),0fail/0skip;2new operator tests, API459756ms. All93 Flutter tests freshly pass (SDK64/customer22/Rider7), all3 analyzers/locked offline pub and format pass;561 fresh distinct tests. Fresh API build through root suite, workspace lint/repo/diff/staged-secret checks, pnpm audit0 and OSV66 hostedPub versions clean (14SDK/path exclusions), Prisma validate/dev+test no drift and34 migrations/all5 stored-staged-worktree hashes pass.101 actual running Next/API public checks pass. Actual Next Merchant and Flutter JS Rider clients completed2 independent handovers/4 events, explicit unchecked consents, Cairo history/no duplicate action, separate actors/logout; DB confirmed2 canonical synthetic direct transfers totaling302 piasters,0 instructions/outgoing attempts, both vendors PICKED_UP/master OUT_FOR_DELIVERY/only customer DROPOFF remains, unchanged300s bounds. Three actual browser captures inspected; full-page capture failed, normal viewport succeeded without mutation replay. Initial setup3600 bounds rejected and restored300; first focused5 had4pass/1 test-model-name error, corrected vehiclePolicy and focused1/final root pass without weakened guards. New/manual/public runs and servers cleaned;19 public financial/control/custody tables zero bothDBs/no new scratch scopes/markers absent. One PRE-EXISTING interrupted Nov24 schema retained with archived private marker because original process cleanup nonce unavailable; no adoption/deletion or global scratch0 claim. Unchanged Nov24 Next/Flutter JS builds reused and exercised in actual browser; fresh Next/Flutter release builds, actual DartWasm/native Android/Windows/LinuxNode22 CI/live-provider/real-financial operations not executed in D3o. Last owner-confirmed Actions account billing block, no manual reruns/settings/spend/check bypass/merge/deploy; required CI after owner resolves before merge. Five pinned sparse UI reference repos downloaded/licenses/source reviewed in ignored .local, no packages/scripts executed; UI reuse remains next increment. Next dependent-history synchronization/responsive/accessibility polish, redacted notices/historical discovery/delivery/returns/recovery/fees/settlement and remaining C–G. No production backend/schema/dependency/native change and all live gates remain closed.
