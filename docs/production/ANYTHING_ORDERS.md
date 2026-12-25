# Order anything (اطلب أي حاجة)

The customer writes what they need, a Rider buys it with their own cash, photographs the receipt and delivers it. The customer pays the Rider the receipt amount plus the delivery fee, in cash. It is off everywhere until the owner turns it on, region by region (D19).

Code: `apps/api/src/anything/` (API), `apps/api/src/chat/anything-chat.ts` (its chat), `packages/tayarak_api/lib/anything*.dart` (client and screens), `apps/admin/src/app/anything*` (portal). Tests: `apps/api/test/anything-orders.test.mjs`, `apps/api/test/anything-tracking-reviews.test.mjs` (following and rating the Rider), `apps/api/test/anything-chat.test.mjs` (its chat), the Flutter and portal tests named `anything*`.

## Settings (all off by default)

| Setting | Meaning |
|---|---|
| `ANYTHING_ORDERS_REGIONS` | Regions where it is open. Each must also be in `LIVE_COD_REGIONS`, or the API refuses to start. |
| `ANYTHING_MAX_GOODS_PIASTERS` | The most a Rider may spend on one request. Required while a region is listed. |
| `ANYTHING_UNPINNED_ROUTE_METERS` | Distance priced when the customer pins no shop. Unset: the customer must pin the shop. |

The real-order rules still apply: `LIVE_COD_MAX_ORDER_PIASTERS` caps spending limit plus fee, `LIVE_COD_MAX_OPEN_ORDERS` caps open requests per customer, and a paused region takes no new request.

## Steps

| Status | Who moves it | What happens |
|---|---|---|
| QUOTED | Customer | Up to 30 lines, optional shop name and pin, address, vehicle, spending limit. The fee is the region tariff over the road distance shop → address (one pickup). Nothing is promised. |
| OPEN | Customer confirms | Only while the quote is fresh and the tariff and vehicle policy are unchanged. The customer confirms the list has no forbidden goods. |
| ACCEPTED | Rider (first wins) or region admin | The Rider must be active, online, of the region and vehicle, have no overdue commission, hold no other request, be on no passenger ride, and have cash room: the real orders it carries plus this spending limit stay within the lower of the vehicle and Rider cash limits. Accepting again by the Rider who has it answers the same as the first time. When staff assign one, the customer reads that a Rider accepted and the Rider gets `ANYTHING_ASSIGNED` («اتعيّن عليك طلب «اطلب أي حاجة» جديد»). |
| PURCHASED | Rider | A receipt photo (cleaned of EXIF/GPS like product pictures) and its amount, never above the limit. Lines not found are marked. |
| DELIVERED | Rider | Collects exactly the receipt amount plus the fee. |
| DISPUTED | Customer | After delivery, within the receipt answer window; opens a support request (ITEMS). |
| CANCELLED | Customer, staff, or Rider report | See below. |

**A price that ran out.** When the service no longer takes the price, the app asks for a new one and the customer confirms again after seeing it; a new price is never confirmed by itself. A refusal with another reason (new orders paused, too many open requests) is shown as it is. A price that was never confirmed is not listed in «طلباتي».

**Receipt answer window.** The customer may confirm or dispute the receipt for **7 days after delivery** (`receiptAnswerDays` in `src/anything/anything-config.ts`; the request carries `receiptAnswerUntil`, and `canAnswerReceipt` turns false when it passes). After that the app no longer offers the buttons, `POST …/receipt` answers 409 ("contact support"), and the receipt counts as accepted for disputes. Support can still help the customer through a support request. The window is deliberately shorter than the 90 days the receipt photo is kept, so the photo is never cleared while the customer may still dispute it.

**Who is offered a request.** An open request is on «الطلبات» of the Rider's app beside shop orders, parcels and personal rides, with the same two answers. It is there only for a Rider who could take it now: online, of its region and vehicle, with nothing in the way and with cash room for its limit. The fifty nearest of them with a fresh position get a notice (`ANYTHING_OFFER`), which is over when the request is. «مش هقدر» (`POST …/decline`) takes it off that Rider's list only, and so does giving it back; both are in the request's history. When a Rider takes it, it leaves the other phones at once ([LIVE_SIGNALS.md](LIVE_SIGNALS.md)).

Before buying, the Rider may give the request back (it is OPEN again), or ask the customer to raise the limit; the customer answers yes or no. The limit only rises.

**On the map.** A nearby request with a pinned shop has "المكان على الخريطة", which shows the shop only. Once the request is the Rider's, a small map of the shop and the customer's place is on its page until delivery, and a tap opens it on the whole screen.

## Money (cash ledger)

| Step | Row | Amount |
|---|---|---|
| Purchase | `ANYTHING_GOODS_PURCHASE` | Receipt amount, paid out of the Rider's own cash. Evidence: the photo id. |
| Delivery | `ANYTHING_GOODS_COLLECTION` | Receipt amount, from the customer |
| Delivery | `CUSTOMER_FEE_COLLECTION` | The quoted fee |
| Delivery | `RIDER_COMMISSION_ACCRUAL` | Commission on the fee only, at the tariff's basis points |

Goods principal, fee and commission stay separate. The Rider's position (`tayarak_cash_ledger_rider_position`) counts the purchase as paid out and the collection as goods collected, so a delivered request leaves the Rider holding the fee, with the commission owed. Corrections are reversals with the usual two-person rule. No payment provider is involved and nothing is confirmed on anyone's behalf.

## Cancelling

- Customer: until the purchase, at once; the Rider (if any) is told. After the purchase, the cancel button opens one support request (DELIVERY) and changes nothing, as with real orders (FIN-01).
- Staff (support or admin of the region): at any step before delivery. After a purchase the Rider's purchase row stays; if the customer refused the goods, support confirms the refusal instead (below).
- Rider: "forbidden request" before buying ends the request (`RESTRICTED`) and is audited.
- A Rider's step on a request that is over answers 409 with its state ("This request is cancelled"), the receipt photo included, so the app can say what happened.

## Refused purchases (D19, decided 12 December 2026)

Goods a customer refuses after the Rider bought them are paid back to the Rider by the platform after support review, and the customer's account is paused.

1. **Support reviews** (the customer's "cancel after purchase" opens a support request; the Rider can also call support). A support or admin staff member of the region confirms the refusal with the decision written down, optionally naming the support request: `POST /api/anything/orders/:id/refusal`, portal `/anything` "العميل رفض المشتريات". Only for a request whose goods were bought and not paid for by the customer (PURCHASED, or cancelled after purchase). It writes one append-only `AnythingRefusal` row (the receipt amount, the note, who decided), cancels the request if it was still open (customer and Rider are told), and pauses the customer. Both sides read only that the customer refused the bought goods; the note is for staff.
2. **Customer paused:** `User.orderingPausedAt` with a reason and region, audited (`CUSTOMER_ORDERING_PAUSED`). The customer can sign in, follow and answer, but places no new request, real order, parcel or ride ("New orders are paused on this account; contact support"). Support of that region lifts it with a reason (`POST /api/live/customers/:id/unpause`, audited `CUSTOMER_ORDERING_UNPAUSED`; listed on `/anything`).
3. **Platform pays the Rider back:** a finance or admin staff member **other than the one who confirmed the refusal** records handing the Rider the receipt amount with a reference: `POST /api/anything/orders/:id/reimbursement` → `ANYTHING_REFUSAL_REIMBURSEMENT` (portal `/finance/live`). It counts as cash in for the Rider, so the purchase and the reimbursement cancel out (`refusals_reimbursed_piasters` in the position, a line in the Rider's statement).
4. **Rider confirms** it arrived (or not) from the statement screen; staff may answer for the Rider only with written evidence.

The database refuses a reimbursement without a confirmed refusal, at another amount, by the confirmer, without the Rider's standing purchase, or when the customer paid for the goods. What happens to the refused goods themselves (kept by the Rider, given away, returned to the shop) is not recorded here. Tests: `apps/api/test/money-gaps.test.mjs`.

## Chat with the Rider

From the moment a Rider accepts (or staff assign one), the customer and that Rider can message each other on the request screen ("كلّم المندوب" / "كلّم العميل"), and the conversation is in "محادثاتي" with its unread count. It follows order chat's rules for its customer ↔ Rider conversation: on only with `LIVE_CHAT_ENABLED=true` in a region open for order anything, closed for writing when the request ends, readable for 24 hours more, closed while staff keep chat off in the region, blocks, reports, staff hold and support messages in the staff inbox (kind "اطلب أي حاجة"), push without text, and `RETENTION_CHAT_DAYS`. Details in [CHAT.md](CHAT.md#order-anything-requests). Chat never changes the request, the spending limit or any amount: those stay the buttons above.

## Forbidden goods

A word filter (`src/anything/restricted.ts`) refuses medicine and prescriptions (pharmacy stays gated), tobacco, alcohol, weapons and drugs, in Arabic and English, matching whole words after normalising spelling. It cannot catch everything; the customer's confirmation, the Rider's report and staff review are the next lines.

## Database rules

- The quoted facts (fee, commission, tariff, destination, list, shop) never change; status moves only along the table above; the limit only rises; a recorded receipt never changes and never exceeds the limit; a chosen photo belongs to the request.
- History (`AnythingOrderEvent`) and photos (`AnythingReceiptImage`) are append-only. The one exception: the retention job clears a receipt photo's picture `RETENTION_ANYTHING_RECEIPTS_DAYS` after the request was delivered or cancelled (D19: 90 days). It never clears the photo of a disputed request, nor while a support request about the request (a message starting `Order anything <id>`) is still open, and for a delivered request only once the customer confirmed the receipt or the 7-day answer window is over. The photo's row, the receipt amount, the ledger (whose evidence reference names the photo id) and the history stay. The request then carries `receiptImageDeletedAt`, `GET …/receipt-image` answers 410, and the customer app and portal say the photo was deleted after its keeping period.
- Ledger rows naming a request name no order or shop; one live row per kind per request; the Rider must be the request's Rider.

## Following the Rider and rating the Rider

**Following (TRACK-01 rules, docs/production/TRACKING.md "Order anything requests").** While a Rider holds the request (accepted or purchased), the request screen offers "تابع المندوب": `GET /api/anything/orders/:id/tracking`. Only the request's customer, only while it is active, the newest position only (nothing stored), rounded, hidden once older than the region's limit, and the shared limit of 30 requests a minute. Delivered, disputed or cancelled requests answer `ENDED` with no position.

**Rating (F10.5 rules).** After delivery (also when the customer then disputed the receipt), the customer may rate the Rider who held the request: 1 to 5 stars, an optional comment of up to 500 characters, one edit.
- `GET /api/anything/orders/:id/reviews` and `PUT /api/anything/orders/:id/reviews/RIDER/:riderId`, the same answers as for orders; the app uses the same screen (`ReviewOrderScreen(anything: true)`, "قيّم المندوب").
- Closed (409) while `REVIEW_WINDOW_DAYS` is unset; the window counts from `deliveredAt`.
- There is no shop to rate: the customer named it, it has no account.
- Storage: `Review.orderId` is now optional and `Review.anythingOrderId` is new; a CHECK (`Review_one_source`) keeps exactly one of them set and allows only `RIDER` ratings on a request; one review per request and Rider (unique index). Shop-order reviews are unchanged.
- The rating counts in the Rider's average (requests are never synthetic), can be reported by the Rider, and shows in the portal's moderation list marked "اطلب أي حاجة" (`source: ANYTHING`; neither the request nor the writer is named). Hiding it removes it from the average.

## Owner decision D19 (decided 12 December 2026)

Spending limit 1,000 EGP per request (`ANYTHING_MAX_GOODS_PIASTERS=100000`); the shop pin is required; refused goods are paid back to the Rider by the platform after support review and the customer is paused ("Refused purchases" above, built); receipt photos kept 90 days (`RETENTION_ANYTHING_RECEIPTS_DAYS=90`); the built forbidden-word list plus pharmacy goods. Regions still open only with `ANYTHING_ORDERS_REGIONS`.

## Not verified

No real phone camera, GPS, shop, payment or push through Google was used. Tests use synthetic people, a synthetic road provider and a demo JPEG.
