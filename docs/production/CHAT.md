# Order chat

Status: **built, off by default.** Text and pictures (owner decision, 14 December 2026). Voice notes are **on hold**. `ChatMessage.kind` is `TEXT` or `PHOTO`, and a database check refuses anything else.

**Pictures:** `POST …/chat/<channel>/photos` takes one JPEG (the shop's routes and order-anything chat have the same one) and stores it with its message in one transaction; the `Idempotency-Key` makes a retry the same message. `GET …/photos/<messageId>` answers only people who may read that conversation now, and staff through the inbox, `private, no-store`. The message body is the word «صورة», which an older app shows. The notice never carries the picture. At most 40 pictures an hour per person, inside the limit of 20 messages a minute. The picture is deleted with its message (`RETENTION_CHAT_DAYS`).

## What can be done with a message

Owner, 29 December 2026. A tap or a long press on a message in the apps, or «خيارات» under it in the shop's portal:

- **Copy and share** (words only, not pictures). Sharing opens the phone's own share sheet (`tayarak/share` in both `MainActivity` files). Nothing is sent to the service.
- **Phone numbers:** a number in a message is underlined; a tap opens the dialer with the number in it, and the person presses call. The menu also calls or copies just the number. An Egyptian mobile, a landline with its code or a number with a country code counts; a longer run of digits (a card, a national ID) does not. The rule is in `message_text.dart` and `chat.mjs` (`messageParts`), with the same cases tested in both.
- **Reply:** `POST …/chat { text, replyTo }`, or `POST …/photos?replyTo=<messageId>`. The answered message must be in the same conversation (400 otherwise). Messages then carry `replyTo` (id, sender's role, kind, first 80 characters) or null. When retention deletes the answered message, the answer stays without it.
- **Reaction:** `POST …/chat/reactions { messageId, emoji }`, one of 👍 ❤️ 😂 😮 😢 🙏 (a database check refuses others), one per person and message; `emoji: null` takes it back. The answer is `{ messageId, reactions: [{ emoji, count, mine }] }`, and messages carry `reactions`. No notice, no push and no audit row. At most 60 a minute per person.

Reply and reaction follow the conversation: the same people, and only while it is open for writing. The shop's routes, order-anything requests and shop or pharmacy conversations have them too. Staff see replies and reactions in the inbox and send neither. An app that finds no `reactions` on a message is talking to an older service and offers only copy, share, call and report. Tables: `ChatReaction`, `AnythingChatReaction`, `PharmacyChatReaction` and `replyToId` on the three message tables (migration `20261229100000_chat_replies_reactions`, additive); reactions are deleted with their message.

## The three conversations

| Kind | Channel | Who takes part | Opens | Closes for writing |
|---|---|---|---|---|
| Customer ↔ Rider | `rider` | the customer, the Rider assigned now | when a Rider accepts | order delivered, cancelled or disputed; a block, a paused report or a staff hold |
| Customer ↔ shop | the shop order id | the customer, every member of that branch | at once | same |
| Rider ↔ shop | `rs-<shop order id>` | the Rider assigned now, every member of that branch | when a Rider accepts | same |
| Customer ↔ Rider on an order-anything request | `anything` (kind `ANYTHING`) | the customer, the Rider holding the request now | when a Rider accepts or staff assign one | request delivered, cancelled or disputed; a block, a paused report or a staff hold |

- **Access is checked on every call.** Losing the assignment, the branch membership or an active account ends access at once.
- **After the order finished**, the Rider who held it to the end keeps reading (and can still report) for the same 24 hours as the customer and the shop, and it stays in their list if somebody wrote in it. A Rider who gave a ride back is not that Rider.
- **Who stopped the messages:** answers carry `blocked` and `blockedByMe`. Only the person who stopped them can allow them again, so an app shows that button only with `blockedByMe`. A block counts while its author takes part: once a Rider or a shop's worker is gone, the others can write.
- **Pharmacies:** pharmacy orders have no conversation of any kind.
- **When it is readable:** a sandbox order's chat is readable for 24 hours after it was created (`CHAT_SANDBOX_ENABLED`, test databases only). A real order's chat is readable until 24 hours after it finished, and only with `LIVE_CHAT_ENABLED=true`.

## Order-anything requests

An "اطلب أي حاجة" request ([ANYTHING_ORDERS.md](ANYTHING_ORDERS.md)) is an `AnythingOrder`, not an `Order`, so its conversation has its own tables: `AnythingChatMessage`, `AnythingChatRead`, `AnythingChatBlock`, `AnythingChatHold` and `AnythingChatReport` (migration `20261212100000_anything_chat`, additive). Order chat, its tables and its tests are unchanged. Code: `apps/api/src/chat/anything-chat.ts`.

- **Gates:** only real requests exist, so it is on only with `LIVE_CHAT_ENABLED=true` **and** while the request's region is in `ANYTHING_ORDERS_REGIONS` (with its money rules). Otherwise every call answers 503. The chat sandbox does not open it.
- **Who:** the customer and the Rider holding the request now (an active account and an active Rider). A Rider who gives the request back loses it at once; the next Rider who accepts sees the whole conversation, as on orders. Other Riders, other customers, shops and staff through these routes get 404.
- **When:** opens on acceptance; closed for writing once delivered, cancelled or disputed; readable for 24 hours after the request's last change, then 404. Staff can also switch chat off for the region (REGION_ROLLOUT.md): the calls answer 503 and `canChat` is false.
- **Same rules as order chat:** text only (1 to 1000 characters, no direction-control characters, a database check refuses anything else), `Idempotency-Key` on every message, 20 messages a minute per person counted across order and request chat, read markers and unread counts, block, and reports (10 an hour per person across both). Audit rows (`CHAT_SENT`, `CHAT_BLOCKED`, `CHAT_REPORTED`, staff actions) name the request (`entityKind` `AnythingOrder`) and never hold text.
- **Notices and push:** each message writes an `AnythingOrderNotice` of kind `ANYTHING_CHAT_MESSAGE` for the other side (both sides for a support message). The push worker sends it like the other request notices: title "عندك رسالة جديدة في طلب «اطلب أي حاجة»" and the request id, never the text. One already read in the app is not pushed.
- **In the notices list:** `GET /api/notifications?anything=1` adds every notice of the person's requests (accepted, assigned, bought, a message…) to the same list by time, with `resourceType` `ANYTHING`, `anythingOrderId` and no `orderId`; `POST /api/notifications/:id/read` marks them too. Only the customer and the Rider holding the request now see them. The parameter is there because an older app cannot open such a row.
- **Request view:** `GET /api/anything/orders/:id` (customer and Rider) returns `canChat`, true while the parties may open the conversation. The apps show "كلّم المندوب" (customer) or "كلّم العميل" (Rider) on the request screen only then, with the unread count, and list the conversation in "محادثاتي".
- **Reports:** stored in `AnythingChatReport`, shown in the staff chats inbox (count, reasons, the `reported` filter) and decided at `/support/reports` with the reports of every other conversation: `GET /api/chat-reports?regionId=&state=OPEN&before=` lists where and when, `GET /api/chat-reports/:id` (audited `CHAT_REPORT_REVIEWED`) the reported message, `GET …/:id/photo` its picture, `POST …/:id { status: PAUSED|DISMISSED, expectedVersion, reason }` decides. A paused report closes the conversation for both sides until it is dismissed. A report leaves the list 24 hours after its order or request ended; switching chat off does not take it away before that.
- **Database rights** (`deploy/db/grants.sql`): the API login may delete only `AnythingChatHold` rows (lifting a staff hold), and now also `ChatHold` rows, which lifting an order chat hold already needed under the restricted login. Messages, reads, blocks and reports are never deleted by the API.

| Call | What it does |
|---|---|
| `GET/POST /api/anything/orders/:id/chat` | History (20 a page) and sending, the same answers as order chat; `kind` is `ANYTHING`. |
| `POST …/read`, `…/block`, `…/reports` | As for order chat. |

## API

| Call | What it does |
|---|---|
| `GET/POST /api/orders/:id/chat/:channel` | History (20 a page) and sending (`Idempotency-Key`). History also returns `kind`, `held`, `peerReadSequence` (the newest message somebody else acknowledged; staff never acknowledge), `staffCanRead`, and per message `kind` and `fromStaff`. |
| `POST …/read`, `…/block`, `…/reports` | `read` also marks the notices of the messages up to that one as read, so the bell and push stop pointing at them. |
| `GET /api/vendor-orders/:id/chat…` | Unchanged alias for the customer ↔ shop conversation. |
| `GET /api/chats[?orderId=]` | This person's conversations, at most 40 order conversations plus up to 20 request conversations (`channel` `anything`, `orderId` is the request id), newest message first: kind, shop name, newest message (80 characters), unread count, closed. Also returns `unreadTotal`. |

## Staff inbox (`CHAT_STAFF_INBOX_ENABLED`)

Support, admin and super admin. Support and admin see only orders of regions they belong to; a super admin sees every region. Finance has no access. The inbox follows the same gates and windows as the parties: a real order needs `LIVE_CHAT_ENABLED`.

| Call | What it does |
|---|---|
| `GET /api/staff/chats?regionId=&kind=&state=&q=&before=` | Conversations, newest first, 20 a page. `kind` is `CUSTOMER_RIDER`, `CUSTOMER_SHOP`, `RIDER_SHOP` or `ANYTHING` (order-anything requests; they are listed only under this kind, because they have their own sequence, so "all" stays order conversations). `state` is `open`, `closed`, `held`, `reported` or `unanswered` (the newest message is not from staff). `q` is the 6-character order code. |
| `GET /api/staff/chats/:orderId/:channel` | The whole conversation (50 a page), the parties by name, the order state, the hold and the reports. For a request: `:orderId` is the request id and `:channel` is `anything`; hold and support messages work the same. |
| `POST …/hold` `{ held, reason }` | Pauses both sides, or opens the conversation again. |
| `POST …/messages` `{ text }` + `Idempotency-Key` | A message from Tayarak support. Both sides see it marked as support and get a notice. Allowed while held, not after the order finished. |

- **Audit, never message text:**
  - `CHAT_STAFF_VIEWED` is written at most once an hour for each staff member and conversation.
  - `CHAT_HELD`, `CHAT_RELEASED` (with the reason) and `CHAT_STAFF_SENT` are written on every action.
- **Users are told:** with the inbox on, every chat screen in the apps and the portal shows "Tayarak may review this conversation for safety and quality." The final wording is counsel's (D8).
- **Retention:** `RETENTION_CHAT_DAYS` deletes messages, reads, notices, blocks and holds of finished orders, and the same of order-anything requests delivered or cancelled that long ago (their `ANYTHING_CHAT_MESSAGE` notices only; the request, its history and the ledger stay). The `tayarak_retention` login has SELECT and DELETE on those tables in `deploy/db/grants.sql` (`ChatBlock` and `ChatHold` were missing there and are now granted too) (`scripts/retention.mjs`).

## Refresh

Polling, with no socket. An open conversation refreshes every 5 seconds while the app or tab is in front, and backs off to 60 seconds after an error. Lists refresh every 20 seconds. In the apps, older messages that were loaded stay on the screen when a refresh brings the newest page. Push for a closed app carries only "you have a new message in an order", never the text (PUSH.md).

## Tests

`apps/api/test/chat-inbox.test.mjs` covers:
- who may use the Rider ↔ shop conversation, and who receives its notices;
- each party's own conversation list, read receipts and the pharmacy block;
- the staff region scope and the flag being off by default;
- filters and code search;
- audit without text, holds and support messages;
- access ending at once, finished orders, and real orders without `LIVE_CHAT_ENABLED`.

`apps/api/test/live-cod.test.mjs` covers real orders after delivery: the day of reading for the Rider who finished the order only, notices read with the conversation, who may allow stopped messages again, and a notices list that goes on behind notices a person may no longer open.

`apps/api/test/anything-chat.test.mjs` covers request chat: off without `LIVE_CHAT_ENABLED` or outside an open region; closed before acceptance; only the customer and the holding Rider (other Riders, customers, admin and support through the party routes get 404); idempotency, length and control-character checks; unread counts, read markers and "My chats"; notices and a push without text; block and report; a released request; closed after delivery or cancellation and gone after 24 hours; the staff inbox (region, flag, hold, support message, audit); and `RETENTION_CHAT_DAYS`. Flutter: `apps/customer/test/anything_test.dart`, `apps/rider/test/anything_test.dart` and `packages/tayarak_api/test/chat_inbox_test.dart`. Portal: `apps/admin/test/chat.test.mjs`.

`chat.test.mjs`, `chat-retention.test.mjs` and `push.test.mjs` still pass unchanged.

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
