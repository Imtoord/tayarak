# Order anything (اطلب أي حاجة)

The customer writes what they need, a Rider buys it with their own cash, photographs the receipt and delivers it. The customer pays the Rider the receipt amount plus the delivery fee, in cash. It is off everywhere until the owner turns it on, region by region (D19).

Code: `apps/api/src/anything/` (API), `apps/api/src/chat/anything-chat.ts` (its chat), `packages/tayarak_api/lib/anything*.dart` (client and screens), `apps/admin/src/app/anything*` (portal). Tests: `apps/api/test/anything-orders.test.mjs`, the Flutter and portal tests named `anything*`.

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
| ACCEPTED | Rider (first wins) or region admin | The Rider must be active, online, of the region and vehicle, have no overdue commission, hold no other request, and have cash room: the real orders it carries plus this spending limit stay within the lower of the vehicle and Rider cash limits. |
| PURCHASED | Rider | A receipt photo (cleaned of EXIF/GPS like product pictures) and its amount, never above the limit. Lines not found are marked. |
| DELIVERED | Rider | Collects exactly the receipt amount plus the fee. |
| DISPUTED | Customer | After delivery; opens a support request (ITEMS). |
| CANCELLED | Customer, staff, or Rider report | See below. |

Before buying, the Rider may give the request back (it is OPEN again), or ask the customer to raise the limit; the customer answers yes or no. The limit only rises.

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
- Staff (support or admin of the region): at any step before delivery. After a purchase the Rider's purchase row stays; who carries goods a customer refuses is owner decision D19.
- Rider: "forbidden request" before buying ends the request (`RESTRICTED`) and is audited.

## Chat with the Rider

From the moment a Rider accepts (or staff assign one), the customer and that Rider can message each other on the request screen ("كلّم المندوب" / "كلّم العميل"), and the conversation is in "محادثاتي" with its unread count. It follows order chat's rules for its customer ↔ Rider conversation: on only with `LIVE_CHAT_ENABLED=true` in a region open for order anything, closed for writing when the request ends, readable for 24 hours more, blocks, reports, staff hold and support messages in the staff inbox (kind "اطلب أي حاجة"), push without text, and `RETENTION_CHAT_DAYS`. Details in [CHAT.md](CHAT.md#order-anything-requests). Chat never changes the request, the spending limit or any amount: those stay the buttons above.

## Forbidden goods

A word filter (`src/anything/restricted.ts`) refuses medicine and prescriptions (pharmacy stays gated), tobacco, alcohol, weapons and drugs, in Arabic and English, matching whole words after normalising spelling. It cannot catch everything; the customer's confirmation, the Rider's report and staff review are the next lines.

## Database rules

- The quoted facts (fee, commission, tariff, destination, list, shop) never change; status moves only along the table above; the limit only rises; a recorded receipt never changes and never exceeds the limit; a chosen photo belongs to the request.
- History (`AnythingOrderEvent`) and photos (`AnythingReceiptImage`) are append-only.
- Ledger rows naming a request name no order or shop; one live row per kind per request; the Rider must be the request's Rider.

## Owner decision D19 (open)

Before turning it on: the spending limit per request, whether a shop pin is required (or the fixed unpinned distance), who carries goods a customer refuses after purchase, how long receipt photos are kept, and the final list of forbidden goods.

## Not verified

No real phone camera, GPS, shop, payment or push through Google was used. Tests use synthetic people, a synthetic road provider and a demo JPEG.
