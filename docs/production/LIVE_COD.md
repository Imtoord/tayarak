# Real cash-on-delivery orders (roadmap F3)

**Status:** built and off. Real orders open only in the regions named in `LIVE_COD_REGIONS`, which is empty by default. With it empty:
- every `/api/live/*` write answers 503;
- the apps and the portal show the sandbox screens, as before.


**Shop pickup** («استلام من المحل», SHOP_PICKUP.md) is a real one-shop order without a quote, a fee, a Rider or any ledger row; the customer pays the shop at the counter. It is off until the `SHOP_PICKUP` region switch is opened.

## The short flow (14 December 2026, owner request)

| Who | Taps |
|---|---|
| Shop | 1. «قبول الطلب» (preparation starts with it) 2. «جاهز للاستلام» |
| Rider | 1. accept the offer 2. «دفعت واستلمت» 3. «سلّمت وحصّلت الفلوس» |

- **Pickup is one step.** `POST /api/live/rider/vendor-orders/:id/payment` writes the same `MERCHANT_GOODS_PAYMENT` row as before and moves the goods to `PICKED_UP` in one transaction. The goods must be `READY` and the amount exact.
- **The shop confirms nothing.** It is told, and may say «فيه مشكلة»: the payment is marked disputed and a `PAYMENT` support request opens with the shop's words. The order is not stopped by it; staff decide.
- **If staff undo that payment** (a reversal, two people), the goods go back to `READY`, the shop is the first stop on the Rider's route again, and the Rider can pay again.
- **The customer's cancellation** after that tap goes to support, as after any pickup (FIN-01). Staff can still cancel; the refund and the return keep both their confirmations.
- **A scheduled order** taken before its time is only accepted; its second tap is «جاهز للاستلام».
- Older clients still work: each old status step is accepted, and the old handover call answers with the current state.

## Turning a region on (owner)

The settings below are the outer gate. Inside a region they open, a super admin can still switch real shop orders (and each other service) off and on from the portal `/rollout`, with a reason and an audit row, without a restart: [REGION_ROLLOUT.md](REGION_ROLLOUT.md). The portal never opens a region the settings keep closed.

The money rules have **no defaults**. While a region is listed but a rule is missing, real orders answer 503, and the API refuses to start in staging or production.

| Setting | Meaning | Decision |
|---|---|---|
| `LIVE_COD_REGIONS` | Region IDs, comma-separated | D3 |
| `LIVE_COD_MAX_ORDER_PIASTERS` | The most one customer may owe the Rider for one order (goods plus fee) | D4 / decision 6 |
| `LIVE_COD_MAX_OPEN_ORDERS` | Real orders one customer may have open at once | D4 |
| `LIVE_COD_SHOP_ACCEPT_MINUTES` | After this, an unaccepted shop order appears on `/operations` for staff to call the shop | Product rule |
| `LIVE_COD_WEEK_START` | First day of the commission week, 0 = Sunday … 6 = Saturday, Africa/Cairo | Decision 2 |

The region also needs:
- **Fees and commission:** the region's tariffs and commission rate, per vehicle, in `/pricing` (decision 1). The commission is stored on each order when it is placed.
- **Real routing:** `ROUTES_PROVIDER` set to a provider that gives real quotes. Mock quotes are refused for real orders.
- **Dispatch:** `LOGISTICS_DISPATCH_ENABLED=true`, and the worker (`DISPATCH_WORKER_ENABLED=true`) on one or more instances. The leader lock from F1h makes several instances safe.

## The lifecycle

| Step | Who | Route | Ledger row |
|---|---|---|---|
| Place the order | customer | `POST /api/live/orders` (cart version and a real quote) | none |
| Accept, prepare, ready, or refuse the part | shop | `PATCH /api/vendor-orders/:id/status` (`CANCELLED` refuses; goods restocked) | none |
| Missing item or replacement, before READY (SUBSTITUTIONS.md) | shop, then customer | `POST /api/vendor-orders/:id/substitutions`, `POST /api/substitutions/:id/decision` | none; the shop's goods total changes before any cash row |
| Dispatch | the service (staff may restart the search or offer one Rider from `/operations`, see DISPATCH_NOTIFICATIONS.md) | as for sandbox orders | none |
| Pay the shop the exact goods total | Rider | `POST /api/live/rider/vendor-orders/:id/payment` | `MERCHANT_GOODS_PAYMENT` |
| Confirm or dispute the payment | shop | `POST /api/live/vendor-orders/:id/answer` | acknowledgement |
| Hand the goods over: only for a payment recorded before pickup became one step | shop | `POST /api/live/vendor-orders/:id/handover` | none |
| Deliver and collect | Rider | `POST /api/live/rider/orders/:id/delivery` | one `CUSTOMER_GOODS_COLLECTION` per shop, `CUSTOMER_FEE_COLLECTION`, `RIDER_COMMISSION_ACCRUAL` |
| Confirm receipt, or report a problem (opens a support request) | customer | `POST /api/live/orders/:id/receipt` | none |

**What the customer can do at each stage (FIN-01):**

| Stage | Customer action | Result |
|---|---|---|
| Waiting for shops, preparing, Rider assigned, no goods picked up | "إلغاء الطلب" (`…/cancel`) | Cancelled as below |
| The Rider picked up goods from any shop, until delivery | "اطلب إلغاء من الدعم" (the same `…/cancel`) | One open support request on the order (topic `DELIVERY`, audit `LIVE_CANCELLATION_AFTER_PICKUP_REQUESTED`). The order goes on: no status change, no refund, no money row. Asking again returns the same request. Staff cancel with the same endpoint if they decide to |
| Delivered | "في مشكلة" (`…/receipt`, `DISPUTED`) | The order becomes `DISPUTED` and a support request opens. No refund is recorded |
| Being cancelled (`CANCELLATION_REQUESTED`: a shop the Rider had paid still has to refund and take its goods back) | none | Nothing to pay. Asking again returns the same answer and writes nothing |
| Cancelled | none | Finished |

**Where the customer finds these after a delivery:** «طلباتي» (on the order's card, «مشكلة أو مرتجع؟» while returns are open, else «في مشكلة؟» until the receipt is answered) and the order details («وصلك الطلب كله؟», «رجّع منتجات»). Both open the order's own page or its return. Real orders only; a sandbox order keeps its own report.

**«طلباتي» uses the older route** `POST /api/orders/:id/cancellation-requests`. On a real order it is the same cancellation as `…/cancel` (one function, `cancelLiveOrder`), so a real order never enters the sandbox review queue, which staff cannot use for it.

**Open places** (`LIVE_COD_MAX_OPEN_ORDERS`): an order uses one until it is delivered, cancelled or disputed. A disputed order was delivered and paid for; its support request stays open, but it does not block new orders. An order waiting for a shop's refund still counts.

**A shop that refuses its part** leaves the order: its goods are restocked, its stop leaves the Rider's route, and it no longer counts in the Rider's offer, load or cash. The order becomes `CONFIRMED` once every remaining shop accepted, or `OUT_FOR_DELIVERY` if everything left was already picked up. The last refusal cancels the order. On the customer's order page the refused goods stay in the list, marked, and leave the bill, so its lines add up to `toPayPiasters`.

**What the order list tells the app** (`GET /api/live/customer/orders`, 1.0.0 QA; the newest 50, or with `?orderId=` one order of the customer, however old, as the order's own page reads it):
- `toPayPiasters`: the open shop parts' goods plus the delivery fee; **0 for a cancelled order** or one with no shop part left (B6; before, a cancelled order showed «هتدفع عند الاستلام» with the fee).
- `canCancel`: `false` once the order is delivered, disputed, cancelled or already being cancelled (B9). After delivery returns are the path; `POST /api/orders/:id/cancellation-requests` answers 409 for a delivered or disputed real order, and `GET /api/orders` and `GET /api/orders/:id` carry the same answer as `canRequestCancellation` (the live list has both names).
- `receiptAnswer` (`CONFIRMED`, `DISPUTED` or `null`) and `receivedConfirmedAt` (when the customer confirmed receiving the whole order, else `null`) so the app hides the confirm/problem buttons once answered (B8). The answer itself is still the audit row `LIVE_RECEIPT_CONFIRMED` / `LIVE_RECEIPT_DISPUTED`.

**Cancellation and returns** (`POST /api/live/orders/:id/cancel`, by the customer before any pickup, or by staff at any time before delivery):
- **A shop part not yet paid for:** restocked at once.
- **A paid part:**
  1. The Rider records the shop's refund (`…/refund` → `MERCHANT_GOODS_REFUND`).
  2. The shop confirms it.
  3. The shop marks the goods returned (`…/returned`). The goods are then restocked.
- **The whole order:** closes when no part is left. The Rider's assignment ends, open offers are revoked, and the Rider still receives the cancellation notice.
- **Staff** cancel from the portal: `/support`, search the order, «إلغاء الطلب» with a reason (also after a pickup). On an order already being cancelled, «كمّل الإلغاء» finishes only what its recorded facts allow: an unpaid part is restocked, a paid one keeps waiting. This is also how an order left by the old route is closed; no payment, refund or return is written.
- **Never after delivery:** a delivered or disputed order answers 409 to everybody.
- **No refund goes to the customer.** Under cash on delivery they paid nothing before delivery.
- **After delivery:** returns, with the shop refunding the goods principal and the fee kept unless the Rider was at fault (owner decision D4): see "Returns after delivery" below and LEDGER.md, "Refunds, Rider fault and refused purchases".

## In-app notices

Real orders write in-app notices (`ChatNotice`) at each step, read through `GET /api/notifications` by the apps and the portal. They need no sandbox flag; sandbox orders still need the chat sandbox (test databases only).

| Step | Notice | Who hears it |
|---|---|---|
| Order placed, shop status change, substitution, schedule change | `ORDER_CREATED`, `VENDOR_STATUS`/`VENDOR_READY`, `ORDER_SUBSTITUTION`, `SCHEDULE_CHANGED` | customer, the shops of the order, the assigned Rider |
| Offer to a Rider, its answer or expiry | `DISPATCH_*` | that Rider |
| Rider records paying a shop | `LIVE_SHOP_PAID` | that shop only |
| Rider records a shop's refund | `LIVE_SHOP_REFUND` | that shop only |
| Shop hands the goods over | `LIVE_PICKED_UP` | customer |
| Delivered | `LIVE_DELIVERED` | customer |
| Cancellation, return to the shop | `ORDER_CANCELLATION`, `RETURN_UPDATED` | every party |

**Order chat** on real orders (customer ↔ Rider, customer ↔ each shop) works only with `LIVE_CHAT_ENABLED=true`, which the owner sets after deciding chat retention (D7). Until then the apps show no chat button on real orders and the API answers 503. The same access rules as the sandbox apply (only the order's own parties, never a pharmacy, report and block), and a real order's conversation stays readable for 24 hours after the order's last change.

A notice carries only its kind and the order; no message text, amount or position. Notices are shown for 24 hours and purged by `RETENTION_CHAT_DAYS` (D7). A notice of an order the reader no longer has access to (for example a Rider after delivery) is hidden. There is no push to a closed app yet (D9).

## Overdue commission (D4)

`LIVE_COD_COMMISSION_DUE_DAYS` (1–60) is how many days a Rider has to pay the commission accrued on a delivery. It has no default: while it is unset, nothing is ever overdue. When it is set, a Rider whose oldest unpaid commission is older than that gets **no new offers** (automatic or manual) until finance records a payment; orders already accepted continue, and nothing is charged, fined or deducted. Payments cover the oldest commission first; a recorded payment counts unless the second staff member disputes it. The Rider's statement says `commissionDue.overdue`, and the Rider app explains it.

## Returns after delivery

A customer may ask to return some products of one shop part of a delivered real order (`/api/live/orders/:id/returns`), within `LIVE_RETURN_WINDOW_HOURS` of the moment the Rider recorded collecting that shop's goods. The window is the owner's decision and has no default: while it is unset, the app shows no return button and a problem goes to support (the existing "في مشكلة").

1. **Customer asks:** some lines and quantities (a partial return), a reason (`DAMAGED`, `WRONG_ITEM`, `EXPIRED`, `NOT_AS_DESCRIBED`, `OTHER` with a note). One open return per shop part; never more units than were delivered and not already returned. Pharmacy goods are never returned through the app. 20 requests a day per customer.
2. **Staff decide** (support or admin of the region, `/recovery`): approve or refuse, with a written note typed in an in-page form (labelled field, checked before sending; it replaced the browser prompt, 1.0.0 QA B12).
3. **Shop confirms** it has the goods back (`/merchant/returns`) and whether they go back on sale. Only then is stock raised, once; damaged or expired goods are not restocked.

Every step is a row in the append-only `LiveReturnEvent`; the database refuses a skipped step or a changed case (`live_return_case_guard`).

**Money (owner decision D4, 12 December 2026).** Returns are within 48 hours of delivery (`LIVE_RETURN_WINDOW_HOURS=48`). The shop refunds the goods principal; the delivery fee is kept unless the Rider was at fault.

4. **Shop refunds the customer:** once the goods are back, the shop hands the customer the case's exact goods value in cash and records it (`POST /api/live/returns/:id/refund`, `SHOP_CUSTOMER_REFUND`). No Rider is involved and no Rider cash moves.
5. **Customer confirms** (or says it did not arrive) on the app's return screen (`POST /api/live/ledger/:id/receiver-answer`); staff may answer for the customer only with written evidence. Nothing is confirmed automatically. The case shows `refundState`: `AFTER_GOODS_BACK`, `SHOP_TO_REFUND`, `AWAITING_CUSTOMER`, `CONFIRMED` or `DISPUTED`.
6. **Rider at fault (optional):** support marks the return "Rider at fault" with a reason; a different finance staff member approves; the fee is charged to the Rider and paid back to the customer by the platform, who confirms it in the same screen. Details: LEDGER.md, "Refunds, Rider fault and refused purchases".

## Commission (`/finance/live`)

- **Statements:** a Rider's statement for one week, `GET /api/live/riders/:id/statement?weekOf=YYYY-MM-DD`, or for one calendar month, `?monthOf=YYYY-MM` (FIN-02). The Rider's own is `/api/live/rider/statement`.
  - Both use Cairo time. The week starts on `LIVE_COD_WEEK_START`; the month runs from the 1st at 00:00.
  - A request may name a week or a month, not both.
  - Each shows that period's rows and `totals`, plus the overall position computed from every row ever recorded. Weekly answers also keep the older `week` field.
  - The finance portal (`/finance/live`) offers both.
- **Overdue commission:** not built. When commission falls due, and what happens if it is unpaid, are part of owner decision D4. Until then the statement shows only the outstanding amount, with no due date.
- **Payments:** finance records a Rider's commission payment with a receipt reference. A **second** staff member confirms it, and the database refuses a confirmation by the recorder.
- **Corrections:** one staff member asks to reverse a row, and **another** approves (`CashLedgerReversalRequest`). Only then is the `REVERSAL` row written. The right row is then recorded again: by the normal step while there still is one, or by two staff members after the delivery ([LEDGER.md](LEDGER.md), «Undoing a row, and recording it again»).
- **The same payment twice:** a second payment of the same Rider with the same receipt and amount is refused (409) while the first still counts.

## Order anything

"اطلب أي حاجة" is a second kind of real cash order with its own tables and rules, open only in regions that are also in `LIVE_COD_REGIONS`: [ANYTHING_ORDERS.md](ANYTHING_ORDERS.md). It uses the same ledger, statements, commission payments and two-person reversals; the Rider buys from a shop that is not on the platform, so there is no shop confirmation and the receipt photo is the evidence.

## Not decided here

- **Unpaid commission (decision 5):** the statement shows it, and nothing blocks the Rider.
- **Lost goods (decision 4):** handled as a dispute through support. If the Rider was at fault, staff can charge the Rider the delivery fee (two people) and pay it back to the customer; goods compensation is not built.
- **A customer who refuses an order-anything purchase (D19):** after support review, the platform pays the Rider back and the customer's new orders are paused: ANYTHING_ORDERS.md, "Refused purchases".
- **Customer confirmation timeout:** delivery is final when the Rider records it. The customer can still report a problem.

Tests: `apps/api/test/live-cod.test.mjs`.
