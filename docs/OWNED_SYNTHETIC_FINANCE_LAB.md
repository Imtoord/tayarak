# Nonce-owned synthetic finance lab — D2b

This explicit operator lab makes connected funding consent and unverified-claim journeys reviewable without trying to erase append-only fixtures from `public`. It creates a fresh random `tayarak_finance_demo_<24 hex>` schema in a separate local `_test` database, applies all29 migrations, seeds only artificial identities/merchants/products/prices and starts a loopback API. The ordinary connected demo remains unchanged and continues to force finance off.

Run from the repository root in PowerShell, with the existing separate local `_dev`/`_test` environment configuration:

```powershell
corepack pnpm --filter @tayarak/api build
$env:ALLOW_SYNTHETIC_FINANCE_LAB = 'true'
node apps/api/scripts/owned-finance-lab.mjs
```

The default API port is3003; optional FINANCE_LAB_PORT selects a valid nonprivileged port. The ignored `.local/owned-finance-lab.json` contains random disposable logins, exact run/schema metadata and the API origin. Never commit, print, publish or reuse its credentials. There is no default password. Roles include customer, merchant, admin and two separate region-scoped finance reviewers. The artificial two-branch order is unassigned so the existing per-vendor funding consent can be exercised; a refilled cart supports preview. Four vehicle policies/tariffs are fixture configuration, not approved real prices, capacity, coverage or eligibility.

For existing local Flutter/Next builds that use port3001, stop the ordinary connected demo first and explicitly set FINANCE_LAB_PORT=3001 before starting this lab. Otherwise point a separate client build/proxy to the reported3003 origin. Customer preview still cannot confirm a purchase. The operator seeds a quote-bound test order through existing Phase2/3 raw test APIs solely to exercise existing consent/claim screens. D2c adds the explicitly gated quote-bound upfront per-branch funding checkout API in this owned context; the typed customer test-order action is a separate client increment. Real purchase confirmation remains disabled.

Allowed flags: test-only raw checkout, synthetic quote preview, sandbox finance reads and consent/claim writes. The script explicitly disables signed mock-provider verification, outgoing attempts/posting, routing geometry, dispatch workers and chat, and clears the mock HMAC/GraphHopper keys regardless of inherited configuration. Roads are an injected labeled synthetic matrix. There is no provider sender, real GPS/customer address, bank proof or actual money. A payee acknowledgement remains unverified; provider confirmation returns503. This is not launch approval.

Stop from another shell:

```powershell
node apps/api/scripts/stop-owned-finance-lab.mjs
```

Ctrl+C also requests graceful cleanup. The stop helper first verifies the exact loopback origin/run/schema and no-sending marker via a protected status handshake. The process closes its app and Prisma clients, checks its private generated nonce in the PostgreSQL schema comment, then drops **only its own generated schema** and removes only its matching marker. No schema name or nonce for deletion is accepted from callers. Public finance tables/triggers/history are neither deleted nor disabled. Concurrent stop requests and concurrent close calls await one shared cleanup before process exit, preventing an early second-stop exit from interrupting schema removal. Changed/missing ownership refuses schema removal and preserves recovery evidence; do not reset public data or adopt an existing schema. The ordinary demo has a separate marker/stop helper and no financial writes.

Factory guards require explicit allow=true, nonproduction mode, LOCAL PostgreSQL hosts, separate `_dev`/`_test` names and absent/single public schema selection; caller-specified foreign/duplicate schema adoption is rejected before mutation. The CLI also refuses an existing marker via exclusive creation. Schema comments establish ownership without creating a table before initial Prisma migration. An early implementation's ownership table correctly triggered P3005 (nonempty schema); the failed attempt was nonce-cleaned, and comment ownership fixed the issue without changing an applied migration or suppressing the migration check.

Three real behavior cases are part of the root integration suite: fail-closed target/production/schema gates; all29 migrations plus changed-ownership refusal/recovery/idempotent close; spawned actual lab login/order/consent/exact retry/unverified claim/payee acknowledgement, provider-confirmation503, immutable intent-delete refusal, zero transfer/journal and concurrent-stop graceful own-schema cleanup. Before/after snapshots compare all18 public financial/control/technical/review tables in **both** dev/test databases. An initial test expected201 on login; corrected to the existing200 API contract. No authentication or money guard was weakened. Final full252API+8domain+34web=294 fresh cases passed zero skips, with both public databases unchanged and concurrent cleanup verified. API build/workspace lint/frozen/repo/diff passed. Actual operator start on3003 and stop-owned-finance-lab succeeded; final18 public tables zero dev/test, no owned schema/marker leftovers. Unchanged prior native50 gives344 cumulative, no fresh native/browser/device claim. Exact logs/checkpoints remain in autonomous trackers.

No schema migration/dependency or native application change. Rollback disables the operator flag/removes the lab scripts after confirmed owned cleanup. A crash may require deliberate ownership recovery; automatic broad reset/recovery or deletion of an unknown marker is not implemented. No real API credentials are needed here. Actual provider coverage/accounts, KYC/legal/payment custody, returns/loss/fee decisions, Android/device/privacy/production gates and remaining master C–G stay open. D2b is a technical increment ID, not completion of master cancellation/returns Slice D.

D2c operator checkout smoke: after a fresh lab startup, run `node apps/api/scripts/smoke-owned-finance-checkout.mjs`, then the stop helper. It requires the untouched seeded two-item cart and validates21 actual API checks, exact upfront branch consent/retry and empty finance journals/no transfers. It creates an additional immutable synthetic order/consents only in that lab; a failed smoke preserves evidence for review rather than resetting public data.
