# Staff inbox: the admin's bell

Added 15 December 2026 at the owner's request: "محتاج ايقونه نوتفكيشن ف داشبورد الاداره توصل نوتفكيشن علي كل حاجه محتاجه مني اكشن".

## What the admin sees

A bell at the top of every portal screen, for `ADMIN` (their regions) and `SUPER_ADMIN` (every region). Its number is everything that waits for a decision. Pressing it lists each kind with its count, and each row opens the screen where it is decided:

| Kind | Waits while | Screen |
| --- | --- | --- |
| Riders and shops asking to join | `JoinRequest.status = NEW` | `/join-requests` |
| Rider photos | `RiderPhoto.status = PENDING` | `/riders` |
| Shop pictures | `ShopImage.status = PENDING` | `/vendors` |
| Products and product photos | product not approved, or its photo `PENDING` | `/catalog` |
| Orders for manual dispatch | dispatch job `ADMIN` or `FROZEN`, or offered to the Riders for 10 minutes and nobody took it; order still open | `/operations` |
| Cancellations | `REQUESTED`, `PROCESSING` or `DISPUTED` | `/recovery` |
| Returns after delivery | `LiveReturnCase.state = REQUESTED` | `/recovery` |
| Help requests | `SupportTicket.status = OPEN` | `/support` |
| Chat reports | `ChatReport.status = OPEN`, while the reports screen can still open it: a real order until 24 hours after it ended, a sandbox order for its first 24 hours | `/support/reports` |
| Review appeals | `ReviewAppeal.status = OPEN` | `/support/reviews` |

«محتاج تدخل منك» on `/overview` shows the same kinds for one region. Both read one query (`countWaiting` in `apps/api/src/management/inbox.ts`), so they always agree; the overview adds the orders a shop has not answered yet.

Not counted: reports on order-anything chats (`AnythingChatReport`) and on chats without an order (`PharmacyChatReport`, used by `PHARMACY_CHAT` and `SHOP_CHAT`). No portal screen can decide them yet, so they would stay in the bell for good. They need a screen before those chats open.

The portal asks `GET /api/admin/inbox` every 30 seconds and plays a short sound when something new arrives. Opening the portal does not ring for what was already waiting.

## Alerts with the tab closed

The bell has «فعّل الإشعارات». Once the admin allows it, the browser is registered like a shop's (`POST /api/devices`, see [PUSH.md](PUSH.md)), and the worker sends one alert for each new item:

- Only items that started waiting in the last 15 minutes. Anything older, or anything that arrived while the worker was down, stays in the bell without an alert.
- Each item alerts once: a row in `StaffAlert` (kind and id only) is written before the alert goes out. A picture of a shop with branches in several regions tells the admins of all of them. A help request alerts again each time the customer writes while it waits.
- The alert says only the kind ("مندوب جديد عايز ينضم لطيارك"). Never a name, a phone, an amount or a message. Alerts of one kind replace each other on the screen.
- Touching it brings the portal's tab forward on that screen. The sign-in lives in the tab, so the tab is asked to move there itself and is never reloaded.
- `StaffAlert` rows older than 30 days are deleted.

Browser alerts need `WEB_PUSH_PRIVATE_KEY` and `WEB_PUSH_SUBJECT`, the same as the shops' alerts. Without them, the bell still counts and rings while the portal is open.
