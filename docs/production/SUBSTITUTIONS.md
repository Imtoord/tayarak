# Missing items and substitutions (F10.9)

**Status:** built. On real orders it works only where real orders are open (`LIVE_COD_REGIONS`). Sandbox funded orders are refused; see "Sandbox orders" below.

A shop may be missing an item, fully or partly. The customer chose in advance what should happen, and **no total ever changes silently**.

## The customer's choice at checkout

| Value | Meaning |
|---|---|
| `CONTACT_ME` (default) | Every change waits for the customer |
| `ACCEPT_ALTERNATIVES` | A removal, or a replacement that does not raise the line total, applies at once |
| `REMOVE_MISSING` | A removal applies at once; a replacement waits |

- `substitutionPreference` is optional on `POST /api/live/orders`, `POST /api/customer/sandbox-journey/checkout` and `POST /api/orders`. Absent means `CONTACT_ME`.
- It is stored on `Order.substitutionPreference`, and a trigger refuses any later change.
- Pre-approving small increases is owner decision D14. It is **not** built: any increase waits for the customer.

## The shop's proposal

`POST /api/vendor-orders/:id/substitutions` (shop member only, `Idempotency-Key` required):

```json
{ "orderItemId": "…", "kind": "REMOVE", "keptQty": 1, "expectedVersion": 4, "reason": "optional" }
{ "orderItemId": "…", "kind": "REPLACE", "keptQty": 0, "replacementProductId": "…", "replacementQty": 2, "expectedVersion": 4 }
```

- **REMOVE:** `keptQty` units of the line stay; the rest are missing.
- **REPLACE:** the missing units are replaced by `replacementQty` of another product of the **same branch**. It must be approved, available, in stock and priced above 0.
- **Allowed only while** the shop order is `PENDING`, `ACCEPTED` or `PREPARING`, the order is open and not being cancelled, and no cash row exists for the shop order. After READY, a Rider payment or a handover, it is refused.
- **A replacement needs no Rider yet.** Once a Rider is assigned, only removals are allowed. The existing item-set seal (migration `20261124003000_accepted_item_set_fences`) protects the Rider's planned load; it was kept, not loosened.
- **Snapshots:** the proposal stores the old and new names, unit prices, quantities and line totals, and the difference.
- **One open proposal per line.** A partial unique index enforces it.
- **At most 5 proposals per line and 30 per shop order (SEC-01).**
  - Each proposal notifies the customer, and an expired one changes nothing, so without a cap a shop could ask about the same line forever.
  - The count includes applied, rejected, expired and cancelled proposals.
  - Past the cap the request is refused with 409, and the shop prepares what is left or refuses its part.
  - The values are code constants (`maxProposalsPerLine`, `maxProposalsPerShopOrder`), not a business policy; the owner may change them.
- **Rate limits:** 60 proposals a minute per shop user (`substitution:propose`) and 30 answers a minute per customer (`substitution:decide`).

`GET /api/vendor-orders/:id/substitutions` (the shop; regional admins read) returns the lines, the proposals, and the branch's sellable products for the picker.

## Approval rules

| Proposal | `REMOVE_MISSING` | `ACCEPT_ALTERNATIVES` | `CONTACT_ME` |
|---|---|---|---|
| REMOVE | at once | at once | waits |
| REPLACE, line total same or lower | waits | at once | waits |
| REPLACE, line total higher | waits | waits | waits |

The customer answers with `POST /api/substitutions/:id/decision` `{ "approve": true|false, "expectedVersion": n }`. Only the order's own customer can answer.
- **Approving** applies the proposal.
- **Rejecting a REPLACE** removes the missing units and adds nothing.
- **Rejecting a REMOVE** is refused (409): the item is not there. The customer only acknowledges it.
- **The customer's view** is `GET /api/orders/:id/substitutions`. The live order list `GET /api/live/customer/orders` carries the same lines and proposals.

**Expiry.** On a real order, a waiting proposal expires `LIVE_COD_SHOP_ACCEPT_MINUTES` after it was made. That is the shop answer window for real orders; no new setting was added. On a sandbox order it waits indefinitely.
- **What expiry does:** nothing changes. The shop may propose again, prepare the original items, or refuse its part.
- **How it is shown:** every read shows a past-due proposal as `EXPIRED`.
- **When it is recorded:** the expiry is written, with its event, by the shop's next write on that shop order, such as a proposal or READY.

**READY is refused** while a proposal waits for the customer.

## Applying a change (one transaction)

The parent order is locked `FOR UPDATE` inside a SERIALIZABLE mutation, and every row is written with an optimistic version check.

1. **The original line stays.** Its `removedQty` grows by the missing units. A trigger allows it only to grow, with `0 ≤ removedQty ≤ qty`.
2. **Stock of the missing units** goes back to the shelf once. A scheduled order that has not taken its goods yet (`stockReserved` false) moves no stock here, for the replacement either: its dispatch start takes what the order holds then.
3. **The replacement** becomes a new `OrderItem` with its own price snapshot, `replacesItemId` and `substitutionId`. Its stock is reserved once, with the same version check as checkout.
4. **The totals are recomputed** in integer piasters:
   - `VendorOrder.itemTotalPiasters = Σ (qty − removedQty) × unitPrice`;
   - `Order.productsTotalPiasters = Σ itemTotalPiasters`.
5. **The cash limit is checked again** for a real order whose total rises: open shops' goods + fee ≤ `LIVE_COD_MAX_ORDER_PIASTERS`.
6. **A shop order left with nothing** follows the existing refusal path, `refuseVendorOrder`. It is cancelled, and the whole order closes through `closeLiveOrder` if it was the last shop.
7. **History:**
   - `SubstitutionEvent`, append-only: `PROPOSED`, `APPLIED`, `APPROVED`, `REJECTED`, `EXPIRED` or `CANCELLED`, with the actor and the time;
   - an `AuditLog` row for every shop proposal and customer answer;
   - an order notice `ORDER_SUBSTITUTION`. As before, notices are only emitted for sandbox orders.

**The delivery fee and the commission never change.** They were priced on the route, the vehicle and the tariff, not on the goods.

`TODO(promotions)` in `apps/api/src/commerce/substitutions.ts` marks where a discount would be re-evaluated once promotions exist.

## What every participant reads

All of these come from the same rows, so no two participants can see different totals.

| Who | Where | Amount |
|---|---|---|
| Rider | `GET /api/live/rider/orders`: each shop's lines with `removedQty` | `itemTotalPiasters`, the exact amount `…/payment` accepts |
| Shop | `GET /api/live/vendor-orders/:id`, the order list | `goodsPiasters` = `itemTotalPiasters` |
| Customer | `GET /api/live/customer/orders`: lines, struck units, replacements, proposals | `toPayPiasters` = open shops' goods + fee |
| Order lists, order details and support | `GET /api/orders`, `GET /api/orders/:id`, `GET /api/support/orders/:id` | `goodsPiasters` = goods of the shops still in the order; a shop that refused has `billed: false` |
| Delivery | `POST /api/live/rider/orders/:id/delivery` | goods = Σ open shops' `itemTotalPiasters`, as before |

## Rules PostgreSQL enforces

All rules are in migration `20261208003000_substitutions`.

- **Totals follow the lines.** A shop order that has lines must total its remaining lines. This is a deferred constraint trigger: when the total or `removedQty` changes, or when a replacement line is added.
- **Totals freeze at READY.** A shop order's goods total changes only while it is `PENDING`, `ACCEPTED` or `PREPARING`, and only when no cash row exists for it.
- **The goods total may follow a substitution.** `protect_quoted_order` no longer freezes `productsTotalPiasters`. It is still bound to the shop totals by `order_products_total_consistent`. Fee, commission and route stay frozen.
- **Proposals.**
  - The arithmetic is checked: line totals, the difference, and which fields each kind carries.
  - A proposal is decided once, and its snapshots never change.
  - It names a line of its own shop order and a product of the same branch.
- **A replacement line matches its proposal.** It has the same product, quantity and price, and replaces a line of the same shop order.
- **The history is append-only.** `SubstitutionEvent` refuses UPDATE, DELETE and TRUNCATE, and the API login has no UPDATE on it (`deploy/db/grants.sql`).

## Sandbox orders

- **Preference:** the sandbox checkout stores the preference.
- **Funded orders** (every sandbox-journey order) are refused. Their amounts were fixed with the customer's funding consent, and existing triggers freeze them.
- **Unfunded test orders** (`POST /api/orders`, tests only) are not refused, but a proposal may not empty a shop order, because sandbox shops use the cancellation workflow. No test covers this path.

## Clients

- **Shop portal** (`apps/admin/src/app/merchant/substitutions.tsx`): for each line, mark it missing or pick a replacement from the branch's sellable products. The portal shows the price difference and whether the change waits for the customer. The order card strikes removed units and marks replacements.
- **Customer app:**
  - the choice at both checkouts;
  - on each real order, a card per waiting change: the old and new item, the difference, the new total, and approve or reject;
  - the lines with their history.
- **Rider app:** the same `RiderLiveScreen` now lists each shop's remaining lines, and pays the new goods total.

## Sizes and add-ons

A substitution clears options (docs/production/VARIANTS.md): the original line keeps its chosen options for the kept units; the replacement line has none and is priced at the replacement product's own price. A product that requires a choice (a size, or an add-on group with a minimum) is not offered as a replacement and is refused (409) in a proposal or an approval.

Tests:
- `apps/api/test/substitutions.test.mjs`;
- `apps/api/test/product-options.test.mjs` (lines with options);
- `apps/admin/test/substitutions.test.mjs`;
- `packages/tayarak_api/test/substitutions_test.dart`;
- `apps/customer/test/customer_checkout_review_test.dart`.
