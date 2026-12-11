# Order chat

Status: **built, off by default.** Text only. Pictures and voice notes are **on hold** (owner decision, 10 December 2026): no button, no upload and no storage exist for them. `ChatMessage.kind` is `TEXT`, and a database check refuses anything else until they are built.

## The three conversations

| Kind | Channel | Who takes part | Opens | Closes for writing |
|---|---|---|---|---|
| Customer ↔ Rider | `rider` | the customer, the Rider assigned now | when a Rider accepts | order delivered, cancelled or disputed; a block, a paused report or a staff hold |
| Customer ↔ shop | the shop order id | the customer, every member of that branch | at once | same |
| Rider ↔ shop | `rs-<shop order id>` | the Rider assigned now, every member of that branch | when a Rider accepts | same |

- **Access is checked on every call.** Losing the assignment, the branch membership or an active account ends access at once.
- **Pharmacies:** pharmacy orders have no conversation of any kind.
- **When it is readable:** a sandbox order's chat is readable for 24 hours after it was created (`CHAT_SANDBOX_ENABLED`, test databases only). A real order's chat is readable until 24 hours after it finished, and only with `LIVE_CHAT_ENABLED=true`.

## API

| Call | What it does |
|---|---|
| `GET/POST /api/orders/:id/chat/:channel` | History (20 a page) and sending (`Idempotency-Key`). History also returns `kind`, `held`, `peerReadSequence` (the newest message somebody else acknowledged; staff never acknowledge), `staffCanRead`, and per message `kind` and `fromStaff`. |
| `POST …/read`, `…/block`, `…/reports` | Unchanged. |
| `GET /api/vendor-orders/:id/chat…` | Unchanged alias for the customer ↔ shop conversation. |
| `GET /api/chats[?orderId=]` | This person's conversations, at most 40: kind, shop name, newest message (80 characters), unread count, closed. Also returns `unreadTotal`. |

## Staff inbox (`CHAT_STAFF_INBOX_ENABLED`)

Support, admin and super admin. Support and admin see only orders of regions they belong to; a super admin sees every region. Finance has no access. The inbox follows the same gates and windows as the parties: a real order needs `LIVE_CHAT_ENABLED`.

| Call | What it does |
|---|---|
| `GET /api/staff/chats?regionId=&kind=&state=&q=&before=` | Conversations, newest first, 20 a page. `kind` is `CUSTOMER_RIDER`, `CUSTOMER_SHOP` or `RIDER_SHOP`. `state` is `open`, `closed`, `held`, `reported` or `unanswered` (the newest message is not from staff). `q` is the 6-character order code. |
| `GET /api/staff/chats/:orderId/:channel` | The whole conversation (50 a page), the parties by name, the order state, the hold and the reports. |
| `POST …/hold` `{ held, reason }` | Pauses both sides, or opens the conversation again. |
| `POST …/messages` `{ text }` + `Idempotency-Key` | A message from Tayarak support. Both sides see it marked as support and get a notice. Allowed while held, not after the order finished. |

- **Audit, never message text:**
  - `CHAT_STAFF_VIEWED` is written at most once an hour for each staff member and conversation.
  - `CHAT_HELD`, `CHAT_RELEASED` (with the reason) and `CHAT_STAFF_SENT` are written on every action.
- **Users are told:** with the inbox on, every chat screen in the apps and the portal shows "Tayarak may review this conversation for safety and quality." The final wording is counsel's (D8).
- **Retention:** `RETENTION_CHAT_DAYS` deletes messages, reads, notices, blocks and holds of finished orders (`scripts/retention.mjs`).

## Refresh

Polling, with no socket. An open conversation refreshes every 5 seconds while the app or tab is in front, and backs off to 60 seconds after an error. Lists refresh every 20 seconds. Push for a closed app carries only "you have a new message in an order", never the text (PUSH.md).

## Tests

`apps/api/test/chat-inbox.test.mjs` covers:
- who may use the Rider ↔ shop conversation, and who receives its notices;
- each party's own conversation list, read receipts and the pharmacy block;
- the staff region scope and the flag being off by default;
- filters and code search;
- audit without text, holds and support messages;
- access ending at once, finished orders, and real orders without `LIVE_CHAT_ENABLED`.

`chat.test.mjs`, `chat-retention.test.mjs`, `live-cod.test.mjs` and `push.test.mjs` still pass unchanged.

## End-to-end run (11 December 2026)

Against the synthetic lab (`--pickup-scenario`), with `CHAT_STAFF_INBOX_ENABLED=true` on its own test database. The details are in [EXECUTION_STATUS.md](EXECUTION_STATUS.md).
- **API script:** 26/26 checks pass. They cover the three conversations, isolation, each party's list and unread counts, read receipts, the staff inbox, hold, the support message and notices without text.
- **Android emulator:** the Rider used "My chats", the shop conversation, quick replies and the 5-second refresh. The customer typed, sent and reported a message, and the report reached the support inbox.
- **Portal in headless Edge:** the shop's two tabs on desktop and phone width; the support inbox and an open conversation.

| Screen | Picture |
|---|---|
| Rider ↔ shop on the device | [app-rider-shop-chat-device.jpg](../captures/chat/app-rider-shop-chat-device.jpg) |
| Rider "My chats" on the device | [app-rider-my-chats-device.jpg](../captures/chat/app-rider-my-chats-device.jpg) |
| Customer ↔ Rider on the device | [app-customer-rider-chat-device.jpg](../captures/chat/app-customer-rider-chat-device.jpg) |
| Customer reports a message | [app-customer-report-device.jpg](../captures/chat/app-customer-report-device.jpg) |
| Shop chats (desktop, phone) | [portal-merchant-chat-desktop.jpg](../captures/chat/portal-merchant-chat-desktop.jpg), [portal-merchant-chat-mobile.jpg](../captures/chat/portal-merchant-chat-mobile.jpg) |
| Staff inbox (desktop, phone) | [portal-support-chats-desktop.jpg](../captures/chat/portal-support-chats-desktop.jpg), [portal-support-chats-mobile.jpg](../captures/chat/portal-support-chats-mobile.jpg) |

## Turning it on (owner)

1. Decide chat retention (D7): set `RETENTION_CHAT_DAYS` (the recommendation is 90 days).
2. Have counsel confirm the wording "support may review chats" (D8).
3. Set `LIVE_CHAT_ENABLED=true` for real orders and `CHAT_STAFF_INBOX_ENABLED=true` for the inbox. Restart the API.
4. Ship the apps from `main` (the tester APKs of 10 December 2026 do not have the new screens; they keep working with the new API).
