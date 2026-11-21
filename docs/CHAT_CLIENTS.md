# B2b — sandbox chat interfaces

Base: B2a `868f49e` / PR #8, whose backend and Flutter checks passed. This increment connects customer, rider and merchant text interfaces to the sandbox chat API. It does not complete B2's reporting/blocking/moderation or durable notifications/push work, and does not enable real messaging.

## Visible behavior

- Customer: sandbox order detail offers separate assigned-rider and per-vendor conversations. Before acceptance, missing/expired/unauthorized rider chat fails closed on the server.
- Rider: accepted sandbox route offers a separate customer conversation for each unique MasterOrder, labelled with its position in that route. No pre-acceptance offer opens chat or reveals a destination/contact.
- Merchant: an explicit expand button opens that suborder's customer conversation. The new `/api/vendor-orders/:id/chat` GET/POST and `/read` alias resolves the parent internally and applies the exact existing participant checks; no parent order ID or sibling information is added to discovery.
- Text is rendered literally, not as HTML. Server-formatted Africa/Cairo timestamps, own/peer labels, bounded older-page loading, unread count and explicit acknowledgement are visible. Reading a history response alone never claims that a person read it.
- Refresh is manual by default. Optional polling every 15 seconds runs only in the foreground/visible browser, with 60-second error backoff and no overlapping request. Flutter cancels timers on background/dispose; web timers are removed when the panel closes. No background location, socket or external push is added.
- An uncertain send retains the same idempotency key and exact text. Editing is disabled until that send is confirmed; the next attempt cannot silently become a different message. No optimistic delivery claim. Draft/key live in memory only and are lost when the screen/panel is closed. After that, inspect history before composing the same text again.
- Permission/session/not-found/disabled failures clear the local conversation. Closed conversations disable new composition. Pharmacy branch chats remain unavailable. Sandbox warnings prohibit real medical/payment data.

The existing shared Dart package now includes a reusable `ChatScreen` using the already pinned/licensed Material UI package; both apps use it. No separate UI framework or new version is introduced.

## Run and safety

Use the existing [connected simulation](CONNECTED_CLIENTS.md) startup/stop commands. The explicit isolated demo now enables sandbox chat **inside its own process**; normal API `.env.example` still defaults it off. Production cannot enable it with a flag because NODE_ENV, test DB and sandbox order checks are also required. No migration in this increment. Roll back these client/controller additions without deleting chat history; B2a's migration remains independent.

No PSP, maps key, Firebase or SMS credential is required for this increment. Production retention/erasure, reports/blocking and abuse response still need review before real conversation data; chats remain unrelated to verified money or delivery proof.

## Verification and continuation

Local tests: 112 passed (77 API/provider/PostgreSQL, 8 domain, 9 web, 7 shared Dart/widget, 5 customer, 6 rider). API build and workspace lint passed; admin release build passed; Flutter analyze and frozen locks/format checks passed. Both Flutter web release builds passed, including Wasm dry-run compilation (not a browser Wasm runtime test). Production dependency audit reported no known vulnerabilities. No new schema/migration; B2a's database migration is unchanged.

The shared widget test simulates an uncertain send, verifies identical key/text on retry, literal script-looking text, refreshed history and explicit-only read acknowledgement. Backend HTTP coverage also checks merchant alias ownership. Run the shared package and both apps' analyze/tests, web builds, workspace lint/test and admin build. Fresh browser/device screenshots were not produced in this increment; browser automation is unavailable in the current tool set and Android SDK remains absent. Widget tests are not a claim of on-device or manual cross-app chat validation.

Next review increment: order-scoped abuse reports and block state, redacted durable notification inbox/outbox with replay/authorization tests, then customer/rider/merchant notification UI. External FCM/SMS sending stays off until account/consent configuration. Continue C–F afterwards; the master assignment is not complete.

## Running service smoke verification

After the builds, run the isolated connected demo and `pnpm --filter @tayarak/admin exec next start -p 3002 -H 127.0.0.1` in separate terminals. Then `node apps/api/scripts/smoke-connected-demo.mjs`, followed by `node apps/api/scripts/stop-connected-demo.mjs` and stopping the temporary Next process. Do not use the smoke script against arbitrary accounts: it accepts only the matching loopback synthetic-run marker and fixed local Next target.

Executed successfully: 29 running Next/API checks, including three rendered HTML route responses, proxy authentication for all four roles, participant chat/reply, identical-key retry, merchant alias, Cairo timestamps, unread acknowledgement, unauthorized merchant/admin/rider access denial, and whole-order cancellation freezing the route and flagging merchant preparation. All four smoke sessions logged out. Graceful fixture cleanup removed the run marker and only that run's records, including its cascaded chat rows. No real money, GPS, provider calls or external messages. HTTP route responses and Flutter widget tests do not replace manual browser/device interaction.
