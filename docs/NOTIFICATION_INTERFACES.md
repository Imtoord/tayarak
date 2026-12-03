# B2d initial: chat notices, participant safety and scoped support UI

Stacked on PR #10 (`e94843b`), not assumed merged. Verified ultimate main is `f880d76`. This connects the chat-related B2c API; order/dispatch/readiness events remain pending and no external push is activated.

Customer account and connected rider account now link to a shared Arabic RTL in-app inbox. It shows redacted chat notices, explicitly page-local unread counts, older pages, loading/error/empty and manual foreground refresh. Opening a notice marks it as read, and it can also be marked without opening. A notice opens only the typed order/channel chat screen; no arbitrary server URL is executed. Every target request reauthorizes on the server. Session/permission/off/not-found failures clear cached rows/navigation. No disk cache, background polling or push permission is introduced.

Merchant portal adds the same redacted inbox and exact suborder chat navigation. The merchant still receives no sibling order detail or parent destination. Both Flutter chat clients and merchant chat now expose participant block/unblock and peer-message report controls. A fixed, clearly labelled abuse-report reason is sent; no attachments/medical documents. Only the caller's own block can be removed; the UI cannot override a peer block or moderation pause. Failed mutations retain an error and do not show optimistic success.

`/support/reports` is a separate role-gated SUPPORT/ADMIN/SUPER_ADMIN portal. It selects only server-authorized regions, pages report metadata, explicitly fetches/audits the reported message, and issues versioned pause/dismiss decisions. It does not provide arbitrary chat search/history. Private text is rendered literally; region/session changes clear the review. This is a sandbox support workflow, not an approved production moderation/appeals operation. Privileged account provisioning/MFA and operational policy remain launch gates.

The backend adds only merchant-scoped block/report aliases, resolving the parent internally and reusing existing current-participant checks. No new schema or dependency. Roll back this application increment without deleting B2c's tables. Sandbox access, real checkout, transfers, pharmacy, external messaging and GPS gates remain unchanged.

## Run / verification

Use CONNECTED_CLIENTS.md's explicit isolated demo and stop commands. Open customer account/rider connected account, merchant `/merchant` and support `/support/reports` with appropriately scoped test accounts. There are no default production credentials; never expose `.local/connected-demo.json`. Support grants use existing region memberships, and the server rechecks them.

Focused shared-widget coverage proves selected notice acknowledgement and privacy clearing on revoked access. Backend HTTP tests prove merchant alias scoping and blocked send behavior. Existing chat retry/permission, order, finance arithmetic and dispatch regressions remain required; affected Flutter apps analyze/test/build. The running smoke script is extended with atomic notices, read ownership, block/unblock, scoped report review/pause/resolution and denied sends. Results are recorded in the autonomous tracker after execution, not inferred from this document.

Browser automation is currently unavailable and Android SDK/device is absent; no fresh manual browser/mobile capture or device permission verification is claimed. Rendered widget tests and HTTP/Next smoke checks are separate evidence. External FCM/SMS are not in-app notices and remain off.

Next: finish B2c non-chat order/dispatch/readiness events with event-specific recipients, replay/revocation tests and controlled retention cleanup, then extend these interfaces for those event types. Continue C–G afterwards. No scheduler/relaunch integration is implied by checkpoint files.

Observed local result: 113 passed tests and 42 running Next/API smoke checks. API/admin and both Flutter web builds, all affected analyzers, lint, frozen locks, format and repo checks passed. Graceful synthetic cleanup confirmed. PR10 CI green. No new migration, real GPS, external messages or financial execution.
