# Controlled sandbox chat erasure

This closes a sandbox-only retention gap: expired access was not physical erasure. It does **not** approve a production retention period, erase reports or configure an automatic scheduler/startup job.

`apps/api/scripts/purge-sandbox-chat.mjs` requires one explicit `--order-id`, `NODE_ENV=test`, `ALLOW_SYNTHETIC_CHAT_PURGE=true`, a local PostgreSQL `TEST_DATABASE_URL` ending `_test`, and a different configured normal database name. It never connects to a remote/production target or uses a general reset. Unknown arguments are rejected. Default mode is a dry run; actual application additionally requires `--apply`.

The exact named order must be `isSandbox=true` and older than 24 hours. **Any report, including dismissed reports, holds the entire order's chat indefinitely** until a reviewed report/appeal/hold policy exists. Fresh and non-sandbox orders are ineligible. A row lock and hold recheck serialize with existing chat/report operations.

Each apply handles at most 200 ChatMessage rows and 200 `CHAT_MESSAGE` ChatNotice rows for that order, returns counts/`more`, and may be repeated until complete. Unknown/future notice kinds are preserved. Read/block state is removed only after all targeted chat messages/notices are gone; no Order, VendorOrder, inventory, financial table or report is deleted. An audit stores only counts and target reference. Normal application code never invokes this script.

Run only after the API build, using secure local environment configuration (never paste a database secret in chat/PR):

```powershell
$env:NODE_ENV='test'
$env:ALLOW_SYNTHETIC_CHAT_PURGE='true'
node apps/api/scripts/purge-sandbox-chat.mjs --order-id <expired-synthetic-order-id>
# inspect eligible/counts, verify the exact disposable synthetic target first
node apps/api/scripts/purge-sandbox-chat.mjs --order-id <expired-synthetic-order-id> --apply
```

No apply was run against arbitrary existing records: integration tests create exact disposable UUID-scoped fixtures, execute the CLI only on those IDs and clean only their own records. Tests prove dry-run preservation, missing opt-in/production/same-DB rejection, reported/live/fresh preservation, a 202-message/202-chat-notice case processed in 200+2 batches, repeat safety, parent-order preservation and unknown-event preservation.

Erasure has no automatic rollback. A reviewed production design must define legal holds/appeals, content/audit/report/backup lifetimes, restore restrictions and protected storage before enabling real messaging. Existing local test restore procedures remain separate. Keep this operator feature restricted to synthetic isolated test data; no production data erasure is authorized here.

Next: B2c non-chat order/dispatch/readiness events and event-specific scopes/replay, followed by their B2d resource navigation. Then C–G. This script does not silently expand retention to future event kinds.
