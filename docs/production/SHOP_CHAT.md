# Shop chat before an order

Status: **built, closed by default.** Asked for by the owner on 18 December 2026: «يكون في شات وتقدر تبعت صور للمطاعم والمحلات قبل ما يطلب».

A customer writes to a restaurant or a shop from its page («اسأل المحل») before ordering, with text and photos, and the shop's staff answer in the portal («محادثات العملاء»). It is the pharmacy conversation ([PHARMACY_CHAT.md](PHARMACY_CHAT.md)) opened to every kind of shop: the same tables, limits, privacy and retention.

## Turning it on

- Server: `LIVE_CHAT_ENABLED=true` (the same setting as every real chat).
- Per region: the switch **«محادثة المحلات قبل الطلب»** (`SHOP_CHAT`) at `/rollout`. It is closed until a super admin opens it, and switching `CHAT` off closes it too.
- Pharmacies keep their own switch (`PHARMACY_CHAT`) and their own note: a question, never a medicine order. One switch never opens the other's shops.

## What each side sees

| | Customer app | Portal (shop staff) |
|---|---|---|
| Entry | «اسأل المحل» on the shop page, only while the region's switch is open, with an unread count | «محادثات العملاء» in the menu, only for a pharmacy or a shop whose switch is open |
| Note under the chat | «المحادثة دي للأسئلة قبل الطلب. الطلب والدفع من التطبيق بس.» and the retention days | the same |
| Quick replies | «ده متوفر عندكم؟», «ممكن صورة للمنتج؟» | «أيوه متوفر», «مش متوفر دلوقتي», «ابعتلك صورة دلوقتي» |

Nothing is sold, priced or reserved through the chat: the order is placed in the app as usual.

## API

- `GET /api/pharmacy-chats/shops/:branchId` (customer): `{ open, conversationId, unread, retentionDays }` for the shop page.
- `POST /api/pharmacy-chats { branchId }`: starts or reopens the conversation; the answer has `category`.
- History says `kind: "SHOP"` (or `"PHARMACY"`) and its `note`. Everything else is as in PHARMACY_CHAT.md: one conversation per customer and shop, 1,000 characters, 20 messages a minute and 40 photos an hour per person, block and report, notices («رسالة جديدة من المحل» / «رسالة جديدة من عميل»; pushes never carry the text), photos only to the two sides, and deletion after `RETENTION_PHARMACY_CHAT_DAYS` (default 30). Staff decide its reports at `/support/reports`, with the shop's name on each.
