# Admin metrics (roadmap F13)

`GET /api/admin/regions/:id/metrics?from=YYYY-MM-DD&to=YYYY-MM-DD` (ADMIN of the region, or SUPER_ADMIN). Implementation: `apps/api/src/management/metrics.ts`. Tests: `apps/api/test/metrics.test.mjs`.

## Rules that apply to every metric

- **Real orders only.** `Order.isSandbox = false`. Synthetic and sandbox orders never count, and neither do their delivery audit rows.
- **Region.** The order's `regionId` (for the commission payment, the Rider's `regionId`).
- **Days are Africa/Cairo calendar days, both ends inclusive.** A day runs from 00:00 to 24:00 Cairo time, so an order placed at 23:59:59 Cairo counts on that day and one placed one second later counts on the next, including across summer time. The range is at most 92 days; `from` must not be after `to`; otherwise the API answers 400.
- **Previous period.** The period of the same number of days that ends the day before `from`. Every metric and every daily series is returned for both, so the screen can compare.
- **Money** is whole piasters (1 EGP = 100 piasters), summed as `bigint` in the database and in the API. It is returned as a JSON number when it is exactly representable and as a decimal string otherwise. Goods principal, delivery fees and commission are never added together.
- **Unavailable.** A metric the data cannot give reliably is returned with `current: null` and an `unavailable` reason code. The portal shows "مش متاح" and the reason. It is never guessed.
- Each metric in the response carries `definition`, the id used as the heading below.

Daily series (`series.current`, `series.previous`): `ordersPlaced`, `ordersDelivered`, `ordersCancelled`, `grossMerchandiseValuePiasters`, `deliveryFeesPiasters`, `commissionAccruedPiasters`, `commissionCollectedPiasters`, one row per Cairo day, zero where nothing happened. A period total is the sum of its days, except `activeCustomers` and `activeMerchants` (distinct counts) and `averageOrderValue`.

## Where each fact is recorded

| Fact | Where | Time used |
|---|---|---|
| An order was placed | `Order` row, `status <> 'DRAFT'` | `Order.createdAt` |
| An order was delivered (a real COD order) | `AuditLog` row `LIVE_ORDER_DELIVERED`, entity `Order`, written in the same transaction as the cash ledger rows (`apps/api/src/cod/live-cod.ts`, `deliver`). Its `detailJson` holds `goodsPiasters` and `feePiasters` as collected. | `AuditLog.createdAt` |
| An order was cancelled | `Order.status = 'CANCELLED'`. There is no cancellation-time column. | earliest `AuditLog` row `LIVE_ORDER_CANCELLATION` or `ORDER_CANCELLATION_REQUESTED` for the order, otherwise `Order.updatedAt` |
| Commission became due | `CashLedgerEntry` kind `RIDER_COMMISSION_ACCRUAL` (one per delivered order, ride or order-anything request) | `occurredAt` |
| Commission was paid | `CashLedgerEntry` kind `RIDER_COMMISSION_PAYMENT`, confirmed by a staff `CashLedgerAcknowledgement` | `occurredAt` of the payment |

The tables are append-only (see LEDGER.md), so a figure for a past day does not change unless a row is reversed.

## Definitions

Each Arabic line is the exact text the portal shows (`apps/admin/src/app/insights.mjs` is tested against this file).

### ordersPlaced
Non-DRAFT real orders of the region, counted by `Order.createdAt` in the period. Includes orders cancelled later.
Portal text (Arabic): عدد الطلبات الحقيقية اللي اتعملت في الفترة، من غير المسودات، حتى لو اتلغت بعد كده.

### ordersDelivered
Real orders with a `LIVE_ORDER_DELIVERED` (or, for a parcel, `PARCEL_DELIVERED`) audit row in the period (the Rider recorded the delivery and the cash). Counted on the day of delivery, not the day of ordering.
Portal text (Arabic): عدد الطلبات الحقيقية اللي اتسلمت في الفترة، محسوبة بيوم التسليم مش بيوم الطلب.

### ordersCancelled
Real orders whose current status is CANCELLED, counted on the day the cancellation was requested (audit row), or on `updatedAt` when the cancellation was a shop refusal with no request row. An order still waiting for a return (`CANCELLATION_REQUESTED`) is not counted yet.
Portal text (Arabic): عدد الطلبات الحقيقية اللي بقت ملغية، محسوبة بيوم طلب الإلغاء. الطلب اللي لسه مستني مرتجع مش محسوب.

### averageOrderValue
Sum of `Order.productsTotalPiasters` (goods only, no delivery fee, no commission) of the shop orders counted in `ordersPlaced`, divided by their number (a parcel has no goods, so it is left out of both), rounded to the nearest piaster (half up). `null` with reason `NO_ORDERS_IN_PERIOD` when there are none.
Portal text (Arabic): متوسط ثمن البضاعة في الطلب الواحد من الطلبات اللي اتعملت في الفترة، من غير رسوم التوصيل.

### grossMerchandiseValue
Sum of `goodsPiasters` from the `LIVE_ORDER_DELIVERED` rows of the period: the goods principal collected on delivered orders. **It is not platform revenue.** The goods belong to the shops. The platform earns only its commission on delivery fees.
Portal text (Arabic): قيمة البضاعة في الطلبات اللي اتسلمت في الفترة. دي فلوس المحلات مش إيراد المنصة.

### deliveryFees
Sum of `feePiasters` from the `LIVE_ORDER_DELIVERED` rows of the period, plus the delivery fee of each parcel with a `PARCEL_DELIVERED` row: delivery fees collected on delivered orders and parcels. Not platform revenue either; the platform's share is the commission.
Portal text (Arabic): رسوم التوصيل اللي اتحصّلت من العملاء في الطلبات اللي اتسلمت في الفترة. المنصة بتاخد منها العمولة بس.

### platformCommissionAccrued
Sum of `RIDER_COMMISSION_ACCRUAL` ledger rows with `occurredAt` in the period, excluding rows that were reversed. It is an amount owed, not money received. It covers every service, as `commissionCollected` does: shop orders, parcels, personal rides, and order-anything, whose row names an `AnythingOrder` (and its region) instead of an `Order`. The order counts, goods and delivery fees above cover shop orders and parcels only, so the commission can be more than their share of the fees.
Portal text (Arabic): العمولة المستحقة على المندوبين من كل اللي اتسلم في الفترة: الطلبات والطرود و«اطلب أي حاجة» والمشاوير. دي مستحقة مش اتحصّلت، وعمولة المحلات في صفحة «العمولة».

### commissionCollected
Sum of `RIDER_COMMISSION_PAYMENT` ledger rows with `occurredAt` in the period that a staff member confirmed (`CashLedgerAcknowledgement.answer = CONFIRMED`), excluding rows that were reversed. A payment that is unanswered or disputed is not counted. The Rider's region is used because a payment names no order. It is `0`, not unavailable, when nothing was paid.
Portal text (Arabic): العمولة اللي المندوبين دفعوها واتأكدت من موظف في الفترة. اللي لسه مستني تأكيد أو متنازع عليه مش محسوب.

### activeCustomers
Distinct `Order.customerId` over the orders counted in `ordersPlaced`.
Portal text (Arabic): عدد العملاء المختلفين اللي عملوا طلب حقيقي في الفترة.

### returningCustomers
Of the distinct customers counted in `activeCustomers`, those who also placed a counted order in the previous period of the same length (simple retention). The previous value compares the previous period with the one before it.
Portal text (Arabic): عملاء طلبوا في الفترة دي وكانوا طلبوا كمان في الفترة اللي قبلها.

### activeMerchants
Distinct `VendorOrder.branchId` over the orders counted in `ordersPlaced`. A branch counts once however many orders it received; this counts branches, not vendors.
Portal text (Arabic): عدد الفروع المختلفة اللي جالها طلب حقيقي في الفترة.

### cancellationReasons
Not available (`FREE_TEXT_ONLY`). Cancellation reasons are free text typed by customers and staff; there are no coded categories, so a distribution cannot be computed honestly, and the text may contain personal details. A coded reason list needs a product decision first.
Portal text (Arabic): أسباب الإلغاء بتتكتب بنص حر ومفيش تصنيفات، فمش ممكن نحسب توزيع صح.

## Reason codes

| Code | Portal text (Arabic) |
|---|---|
| `NO_ORDERS_IN_PERIOD` | مفيش طلبات في الفترة دي |
| `FREE_TEXT_ONLY` | الأسباب بتتكتب بنص حر ومفيش تصنيفات |

## Indexes

Migration `20261208008000_insight_indexes` adds `AuditLog (action, createdAt, id)`, `AuditLog (createdAt, id)` and `CashLedgerEntry (kind, occurredAt)`. Without them the delivered-orders, ledger and audit-explorer queries scan the whole log. `EXPLAIN` on the local test database (with sequential scans disabled, since the table is tiny) uses `AuditLog_action_createdAt_id_idx` for the delivery rows and for explorer pages filtered by action, `AuditLog_createdAt_id_idx` for unfiltered explorer pages, and `CashLedgerEntry_kind_occurredAt_idx` (index-only) for the ledger rows. Order rows use the existing `(regionId, createdAt, id)` index.

## Audit explorer

`GET /api/admin/audit?regionId=&action=&actorId=&entity=&before=` (ADMIN, SUPER_ADMIN).

- 50 rows per page, newest first, keyset cursor `before` (`<createdAt ms>_<id>`); `nextBefore` is null on the last page.
- `action` must be one of the returned `actions` allowlist; `entity` one of `entities`; anything else is 400.
- SUPER_ADMIN sees every allowlisted row, optionally for one region. ADMIN sees only rows about records of the regions they belong to (vendors, branches, products, banners, riders, tariffs, staff accounts, the region, and its orders and shop orders), the same way the overview change log does; `regionId` must be one of theirs (otherwise 404).
- Each row has `id, action, entityKind, entityId, actorId, actorName, actorRole, reason, createdAt` and nothing else. `detailJson` is never returned. `reason` is returned only for staff and merchant setting actions, where staff typed it; for every other action, including customer cancellations, it is `null` because it is customer text. Phone numbers and other personal fields in `detailJson` are therefore never exposed.
- Every successful read writes an `AUDIT_LOG_VIEWED` row (actor, filters used, and whether it was an older page). A read limited to one region is attached to that region, so its admins can see it.

## Order funnel (F13.13)

`GET /api/admin/regions/:id/funnel?from=YYYY-MM-DD&to=YYYY-MM-DD` (ADMIN of the region, or SUPER_ADMIN), shown under the metrics on `/overview`. Implementation: `apps/api/src/management/funnel.ts`. Tests: `apps/api/test/funnel.test.mjs`.

- **Unit: customer-days.** Every step counts customers per Cairo day: a customer who opens three shops on one day counts once for `shopViewed` that day, and again the next day if they come back. The same customer is never followed from one step to the next; the steps are five separate daily counts.
- **Conversion** of a step is its count divided by the count of the step before it, in basis points (10000 = 100%), rounded half up; `null` when the step before it is 0. `overallBps` is `orderDelivered` over `shopViewed`. Because the steps are counted per day, not per person, a later step can count more customers than the one before it (a cart filled yesterday and ordered today, an order placed late and delivered the next day, an order from "order again" or search without a shop page, an older app that sends no events). Since 1.0.0 QA (B11) a conversion is **capped at 10000 (100%)** and that step carries `aboveEarlier: true`; the portal shows 100% with a note instead of "200%". `overallBps` is capped the same way.
- **Real shop orders only.** App events are counted only in regions where real shop orders are open (`LIVE_COD_REGIONS` with its money rules, and not switched off on `/rollout`); browsing the sandbox is not counted. Placed and delivered use the same rules as the metrics above, limited to shop orders (`Order.kind = 'STORE'`, no ride, no parcel).
- **Days, range and previous period** follow the rules at the top of this page (Africa/Cairo, at most 92 days, the previous period of the same length).

### How the app steps are recorded

`POST /api/funnel/events` with `{ "step": "SHOP_VIEWED" | "CART_ADDED", "branchId": "…" }` or `{ "step": "CHECKOUT_OPENED" }` (signed-in customers only; 60 a minute per customer, then 429; always 204, counted or not). The region is taken from the shop's branch, or for checkout from the customer's cart; the app never names it. The customer app sends each step at most once per shop and app session, in the background, and never while offline or signed out (`packages/tayarak_api/lib/funnel.dart`).

| Step | When the app sends it |
|---|---|
| `SHOP_VIEWED` | A shop's product list loaded |
| `CART_ADDED` | The first unit of a product of that shop was added to the cart |
| `CHECKOUT_OPENED` | The real-order checkout screen asked for a delivery price |

Stored: one `FunnelDailyCount` row per region, Cairo day and step, holding only the count. To count a customer once per day, a salted hash of (customer, region, step) is kept in `FunnelSeen` with that day's random salt (`FunnelDaySalt`); both are deleted by the first event of the next day. See PRIVACY.md, "Order funnel".

### Steps

#### shopViewed
Customers who opened a shop's page in the region, once per customer per day (`FunnelDailyCount`, step `SHOP_VIEWED`).
Portal text (Arabic): عدد العملاء اللي فتحوا صفحة محل في المنطقة، كل عميل مرة واحدة في اليوم.

#### cartAdded
Customers who added a product of a shop in the region to their cart, once per customer per day (step `CART_ADDED`).
Portal text (Arabic): عدد العملاء اللي حطوا منتج في السلة من محل في المنطقة، كل عميل مرة واحدة في اليوم.

#### checkoutOpened
Customers who opened the order confirmation and asked for a delivery price for a cart of the region, once per customer per day (step `CHECKOUT_OPENED`).
Portal text (Arabic): عدد العملاء اللي فتحوا شاشة تأكيد الطلب وطلبوا سعر التوصيل، كل عميل مرة واحدة في اليوم.

#### orderPlaced
Distinct customers with a non-DRAFT real shop order created that Cairo day (`Order.createdAt`). Two orders of one customer on one day count once.
Portal text (Arabic): عدد العملاء اللي عملوا طلب حقيقي من محل في اليوم ده، من غير المسودات.

#### orderDelivered
Distinct customers with a real shop order whose `LIVE_ORDER_DELIVERED` audit row falls on that Cairo day (the day of delivery, not of ordering).
Portal text (Arabic): عدد العملاء اللي طلبهم الحقيقي من محل اتسلم في اليوم ده، محسوب بيوم التسليم.

## Region overview: delivered today

`GET /api/admin/regions/:id/overview` → `deliveredToday` counts, since the Cairo midnight, every delivery in the region: sandbox completions (`SandboxDeliveryCompletion`), real shop orders and parcels (their `LIVE_ORDER_DELIVERED` / `PARCEL_DELIVERED` audit row, one per order), and order-anything orders (`AnythingOrder.deliveredAt`, status DELIVERED or DISPUTED). Before 1.0.0 QA (B4) only sandbox completions were counted. Test: `apps/api/test/overview.test.mjs`.

`activeOrders` leaves out orders that ended: delivered, cancelled, and disputed, because a disputed order was delivered. What waits for a decision («محتاج تدخل منك») is counted by the same query as the bell; see [STAFF_INBOX.md](STAFF_INBOX.md).
