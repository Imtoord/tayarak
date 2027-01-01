# Pharmacy chat (كلّم الصيدلية) — a conversation without an order

## Decision

On 17 December 2026 the owner asked for customers to be able to talk to a pharmacy from the app without placing an
order, with photos both ways, and accepted the responsibility for it: «اعملها على مسؤوليتي» (recorded in
OWNER_DECISIONS.md). Pharmacy **orders** stay off as before (CLAUDE.md, pending legal, licensing, privacy and safety
review). Since 31 December 2026 a separate feature, closed by default, lets the pharmacy send a priced invoice in the
conversation (PHARMACY_INVOICES.md); where it is closed, this page is the whole of it. This is a conversation only:

- no medicine order, price, reservation, payment or checkout goes through it, and both sides see that line;
- the pharmacy's products stay out of every shop list, search, cart and favourite, as before;
- nothing in it is evidence of a sale, a prescription or a delivery.

Counsel still has to confirm the privacy wording and whether a medicine question or a prescription photo is health data
to declare (docs/release/DATA_SAFETY.md, point 10).

## Switches

| Gate | Default | Where |
|---|---|---|
| `LIVE_CHAT_ENABLED=true` (the server's chat setting) | off | server `.env`; also the outer gate of order chat |
| Region switch `PHARMACY_CHAT` | **closed** in every region (like `SHOP_PICKUP`) | a super admin opens it per region at `/rollout`, with a reason (audit `REGION_SERVICE_SET`) |
| Region switch `CHAT` | open unless closed | switching chat off in a region closes pharmacy chat there too |

Closed means: «صيدليات» stays on the customer's home and says, when it is pressed, that the chat is not open in the area
yet and that buying medicine is off; the pharmacy list answers `{ open: false }`, and every conversation call answers 503 — including conversations that already exist.

## The pharmacy list in the customer app

Drawn after the owner's picture (31 December 2026). `GET /api/pharmacy-chats/pharmacies` adds to each branch its `rating`, `openNow` with
`nextOpensAt` and `nextClosesAt` (the shop's weekly hours and closures), and `distanceMeters`.

- **Distance** is the straight line from the saved address the customer used last, when it is inside the area. The
  phone's position is not asked for and the address is not sent back. Without such an address the list is by name.
- **«الأقرب ليّا»** is the first choice where distances are known, then «مفتوح دلوقتي» and «الكل» (by name). The search
  looks in the name, the branch and the address on the phone; nothing typed is sent.
- **«روشتة»** opens the same conversation and asks for the photo at once. It is not an order.
- A shut pharmacy is grey, says when it opens, and offers only a conversation that already began.
- A rating shows once somebody rated the shop. Pharmacy orders are off by default, so most have none.
- The line that this is a conversation and not a medicine order is in the conversation, not on the list
  (owner, 31 December 2026).

## Who sees what

| Person | Can |
|---|---|
| The customer | start one conversation per pharmacy branch (a branch whose vendor category is `PHARMACY`), write text and photos, read, block, report |
| Every active `MERCHANT` member of that branch | the same, from the portal «محادثات العملاء» (shown in the menu only to staff of a pharmacy branch) |
| Support, admin, super admin of the region | only a **reported** message: the report list, the reported message and its photo (audited `CHAT_REPORT_REVIEWED`), then pause (`PAUSED` closes the conversation) or dismiss — the order chat's report rules |
| Anybody else (another customer, another pharmacy, other shops, Riders, staff without a report) | nothing: 404 |

Photos are cleaned JPEGs (EXIF/GPS removed, src/commerce/jpeg.ts) kept privately in PostgreSQL (`PharmacyChatPhoto`),
served with `Cache-Control: private, no-store` to the two sides only. They never go to the public bucket.

## Limits and safety

The order chat's limits, counted across order chat, request chat and pharmacy chat: 1,000 characters, 20 messages a
minute and 40 photos an hour per person, 10 reports an hour; 20 new pharmacy conversations a minute per customer.
`Idempotency-Key` on every message (a retry is the same message), read markers, block, report, and an audit row per
message (`PHARMACY_CHAT_SENT`, never the text).

## Notices and push

A new message writes a `PharmacyChatNotice` (`PHARMACY_CHAT_MESSAGE`) to the other side: the customer, or every active
member of the pharmacy branch. It appears in the app's notice list (`GET /api/notifications`, `resourceType:
PHARMACY_CHAT`, opens the conversation) and is pushed by the push worker (FCM on phones, web push to the pharmacy's
browsers) with only «رسالة جديدة من الصيدلية» or «رسالة جديدة من عميل للصيدلية», the conversation id and the kind —
never the text, a name or a medicine. A message already read on the screen is not pushed.

## Retention

`RETENTION_PHARMACY_CHAT_DAYS` (1–365, **default 30**, the owner's decision): `scripts/retention.mjs` deletes the
messages sent that long ago, with their photos (ON DELETE CASCADE) and their notices. The conversation row (customer,
branch, dates), read markers and reports stay. The retention login has SELECT and DELETE on `PharmacyChatMessage` and
`PharmacyChatNotice` only (deploy/db/grants.sql). The privacy policy says 30 days.

## API

| Call | Who |
|---|---|
| `GET /api/pharmacy-chats/pharmacies?regionId=` | customer: `{ open, retentionDays, items: [{ branchId, pharmacyName, branchLabel, addressText, conversationId, unread }] }` |
| `POST /api/pharmacy-chats` `{ branchId }` | customer: the conversation with that branch, made the first time |
| `GET /api/pharmacy-chats[?branchId=]` | customer or pharmacy merchant: conversations with unread counts; a merchant also gets `branches` (its pharmacy branches and whether each is open) |
| `GET/POST /api/pharmacy-chats/:id/chat`, `POST …/chat/photos`, `GET …/chat/photos/:messageId`, `POST …/chat/read`, `…/chat/block`, `…/chat/reports` | the two sides; the same shape as order-anything chat, so the apps' chat screen is reused |
| `GET /api/pharmacy-chat-reports?regionId=`, `GET /api/pharmacy-chat-reports/:id`, `GET …/:id/photo`, `POST …/:id` `{ status: PAUSED\|DISMISSED, expectedVersion, reason }` | support, admin, super admin of the region |
| `GET /api/chat-reports?regionId=&state=OPEN&before=`, `GET /api/chat-reports/:id`, `GET …/:id/photo`, `POST …/:id` (same body) | the same staff; the reports of every conversation, used by the portal ([CHAT.md](CHAT.md)) |

The customer's «محادثاتي» (`GET /api/chats`) lists pharmacy conversations with channel `pharmacy`.

## Screens

- Customer app: «صيدليات» is always on the home (owner, 24 December 2026). It opens the pharmacies of the customer's region where the switch is open, each with
  «كلّم الصيدلية»; the conversation is the usual chat screen with the pharmacy line, pharmacy ready replies and photos.
  Conversations are also in «محادثاتي» and in the notices.
- Portal: «محادثات العملاء» (`/merchant/pharmacy-chats`) for pharmacy staff: list with unread counts, thread, text and
  photo, report and block. A red number beside the menu's link, on every screen of the shop, says how many customers
  wrote and were not read yet (customers, not messages, from the newest 40 conversations); on a phone it is
  on «المزيد» too. It is read every 30 seconds while the tab is in front, and goes when the conversation is opened. Staff decide reports in «البلاغات» (`/support/reports`), together with the reports of every
  other conversation: the reported message or its photo, who wrote it, and pause or dismiss ([STAFF_INBOX.md](STAFF_INBOX.md)).

## Data

Migration `20261217110000_pharmacy_chat`: `PharmacyConversation` (unique customer + branch), `PharmacyChatMessage`,
`PharmacyChatPhoto`, `PharmacyChatRead`, `PharmacyChatBlock`, `PharmacyChatReport`, `PharmacyChatNotice`, and the
`RegionService` value `PHARMACY_CHAT`. Order chat's tables are untouched.

Tests: `apps/api/test/pharmacy-chat.test.mjs`, `apps/admin/test/pharmacy-chat.test.mjs`, `apps/admin/test/rollout.test.mjs`,
`packages/tayarak_api/test/pharmacy_chat_test.dart`.
