# Coupons and promotions (F10.6, F11, F13.12)

Status: **engine built. Real cash orders take only shop-funded product discounts, and only where `PROMOTIONS_ACCOUNTING_APPROVED=true`** (owner, 17 December 2026: the shop carries the discount, the commission is untouched). Staging and production still refuse `true` until the accountant approves the booking below. Sandbox and test orders redeem every kind end to end. Platform-funded and delivery-fee codes on a real order answer `409` with `reason: NOT_FOR_REAL_ORDERS`.

Code: `apps/api/src/promotions/` (`promotions.ts`, `math.ts`, `gate.ts`). Migration: `20261208004000_promotions`. Tests: `apps/api/test/promotions.test.mjs`.

## What a promotion is

| Field | Rule |
|---|---|
| `code` | Letters, digits and dashes, 3–32 characters, stored upper case. Unique per region, whatever the case typed. |
| `regionId` | The region it belongs to. A code of another region answers `NOT_FOUND`, exactly like a code that does not exist. |
| `branchId` | Optional. With a branch, the discount applies to that shop's goods in the cart only, and the minimum is measured on them. |
| `kind` | `FIXED_GOODS` (`amountPiasters`), `PERCENT_GOODS` (`percentBps` and a mandatory `maxDiscountPiasters`), `DELIVERY_FEE` (`amountPiasters`, or `percentBps` with an optional `maxDiscountPiasters`; never more than the fee). |
| `minGoodsPiasters` | Goods total (or the shop's goods) needed. |
| `startsAt` < `endsAt` | ISO times with a zone, stored as timestamptz. |
| `perCustomerLimit` ≤ `totalLimit` | Both required, positive. Counted on redemptions that were not released. |
| `funding` | `PLATFORM` or `MERCHANT` (a shop-funded one needs its branch). |
| `budgetPiasters` | Optional cap on the total discount given. |
| `status` | `DRAFT` → `ACTIVE` ⇄ `PAUSED` → `ENDED` (final). |

The database checks every bound (`Promotion_definition_valid`, `Promotion_state_valid`) and a trigger refuses any change to the terms once a promotion has left `DRAFT`.

## Who does what

| Action | Who | Endpoint |
|---|---|---|
| List with use, discount by funder, budget left | ADMIN or FINANCE of the region, SUPER_ADMIN | `GET /api/admin/promotions?regionId=` |
| Create a draft | ADMIN of the region, SUPER_ADMIN | `POST /api/admin/promotions` |
| Edit (draft only; withdraws the shop's answer) | same | `PATCH /api/admin/promotions/:id` |
| Activate or resume | a **different** ADMIN/SUPER_ADMIN than the author and the last editor | `POST /api/admin/promotions/:id/activate` |
| Pause, end | ADMIN of the region, SUPER_ADMIN | `POST /api/admin/promotions/:id/pause`, `/end` |
| See the promotions it funds | the shop (MERCHANT of the branch) | `GET /api/merchant/promotions` |
| Accept or decline funding a draft | the shop | `POST /api/merchant/promotions/:id/decision` |
| Preview a code on the current cart | the customer | `POST /api/customer/cart/promotion-preview {code, quoteId?}` |
| Use a code | the customer | optional `promotionCode` on `POST /api/orders`, `/customer/sandbox-journey/checkout`, `/live/orders` |

Every write takes an `Idempotency-Key`, checks `expectedVersion`, writes an `AuditLog` row and a `PromotionEvent` (append-only).

## Eligibility and arithmetic

Checks run in this order and the first failure is the reason: `NOT_FOUND` (unknown, draft, or another region), `PAUSED`, `EXPIRED` (ended or past `endsAt`), `NOT_STARTED`, `OTHER_BRANCH`, `MIN_TOTAL`, `LIMIT_REACHED` (uses or budget), `CUSTOMER_LIMIT`. `OTHER_REGION` exists in the list but is never shown to a customer.

All amounts are integer piasters. Every percentage is `floor(amount × bps / 10000)`. A goods discount never exceeds the goods it applies to, and on a real cash order it leaves at least one piaster for the Rider to pay the shop, also after a product is removed; a delivery discount never exceeds the fee. Without a quote, the preview cannot price a delivery discount and says `deliveryNeedsQuote: true`.

Codes can be guessed, so the preview and an order with a code share one limit: 10 tries a minute per customer (`AttemptLimit` scope `promotion:code`), answered with 429.

## Redemption, cancellation, returns

- The order's transaction takes the use: one conditional `UPDATE` on the promotion row re-checks status, dates, the total and the budget; one conditional upsert re-checks the customer's limit. Parallel orders cannot pass any limit; the loser gets 409 with its `reason`.
- One promotion per order: a unique redemption row per order, and a copy on the order (`promotionCode`, `promotionKind`, `promotionFunding`, `goodsDiscountPiasters`, `deliveryDiscountPiasters`). An idempotent replay returns the stored answer and counts nothing.
- **The discount never changes** the goods principal (`productsTotalPiasters`), any shop's `itemTotalPiasters`, the delivery fee or the commission. The order answer adds `promotion.payablePiasters` (goods + fee − discount) for the customer.
- **Whole-order cancellation** releases the redemption: the counters go down by exactly what the order took, once (a conditional update on the redemption plus a unique `RELEASED` event). It is hooked where an order becomes `CANCELLED`: `closeLiveOrder` (shop refusals, customer and staff cancellation of real orders, returns that empty an order) and the recovery desk's `finishCancellation` (sandbox orders).
- **A partial return or a shop refusing one part** keeps the redemption. How a refund would be reduced is a D12 question (below).

## Shop-funded discounts on real orders (owner, 17 December 2026)

A real cash order may use a code only when the promotion is `funding: MERCHANT`, tied to a branch, and of kind `FIXED_GOODS` or `PERCENT_GOODS` (`promotions/gate.ts` `realOrderPromotion`). Then:

| Amount | Rule |
|---|---|
| `VendorOrder.shopDiscountPiasters` | The discount, on that shop's part only. A database check keeps it between 0 and `itemTotalPiasters`. A substitution that shrinks the part below it trims it (and the order's `goodsDiscountPiasters`) to the goods left. |
| The shop's cash | `itemTotalPiasters − shopDiscountPiasters`. The Rider pays the shop exactly this at pickup (`MERCHANT_GOODS_PAYMENT`) and collects exactly this for the part at the door (`CUSTOMER_GOODS_COLLECTION`). The Rider's own cash is therefore unaffected. |
| Delivery fee, commission | As quoted. The discount never touches them. |
| Goods principal | `itemTotalPiasters` and `productsTotalPiasters` keep the list prices (reports show gross sales; the shop's statement shows what it was paid). |
| Returns | The refund for returned goods is their share of what the customer paid, counted cumulatively per shop part: `floor((earlier + now) × paid / goods) − floor(earlier × paid / goods)`, so returning everything refunds exactly what was paid. |
| Whole cancellation | Releases the use as before; a shop that was paid refunds the Rider what it was paid. |

The API says where the field shows: `GET /api/live/regions/:id/status` has `promotionCodes`, and `POST /api/customer/cart/promotion-preview` with `live: true` answers `NOT_FOR_REAL_ORDERS` for any other kind. The shop sees the discount and what the Rider will pay it on its order card.

## Owner decision D12 — what must still be settled before platform or delivery codes reach real orders

Settle these with the accountant, then build the ledger rows, then set `PROMOTIONS_ACCOUNTING_APPROVED=true`. Until then staging and production refuse to start with `true`.

1. **Who funds each kind.** PLATFORM (Tayarak pays the discount) or MERCHANT (the shop accepts less). May a shop fund a delivery-fee discount at all? Today a shop may only fund a promotion tied to its own branch.
2. **What the Rider collects.** Today the Rider collects `goods + fee` (one `CUSTOMER_GOODS_COLLECTION` per shop and one `CUSTOMER_FEE_COLLECTION`) and refuses any other amount. With a discount the customer owes `goods + fee − discount`. Decide which collection rows are reduced (the goods of which shop, or the fee) and by how much for multi-shop orders.
3. **What the shop receives.** Under COD the Rider pays each shop its exact goods total at pickup (`MERCHANT_GOODS_PAYMENT`).
   - PLATFORM-funded goods discount: the shop still receives its full goods total; the Rider is short by the discount, so Tayarak owes the Rider the discount. Which ledger row records that, and how is it settled (against the Rider's commission position, or paid out)?
   - MERCHANT-funded goods discount: the shop receives goods − discount. The Rider pays less at pickup and collects less at delivery; the shop's statement shows the discount as its own cost.
4. **The commission base.** Commission is `commissionBps` of the delivery fee, stored on the order. For a DELIVERY_FEE discount: is commission on the quoted fee or on the fee after discount? If PLATFORM funds a fee discount, does the Rider still earn on the full fee (Tayarak paying the difference)?
5. **Budget accounting.** Is the budget an expense line per region; who approves raising it; how is it reported to the shop for MERCHANT funding?
6. **Partial refunds.** When one shop's part is refused or returned, should the discount be reduced pro-rata (by that part's share of the eligible goods, rounded down) and the customer's refund reduced accordingly, or kept whole? The redemption is kept today and no refund to a customer exists under COD.
7. **Stacking.** Today exactly one promotion per order. Should any combination be allowed (for example a delivery discount with a goods discount), and in which order are they applied?
8. **Tax and invoices.** Whether a discount reduces the taxable amount shown on a receipt, and whose receipt (shop or Tayarak).

Until then: real orders refuse codes (409); `POST /api/live/rider/orders/:id/delivery` refuses to record collection on any discounted real order; no ledger posting exists for a discount.

## Settings

| Setting | Values | Default | Meaning |
|---|---|---|---|
| `PROMOTIONS_ACCOUNTING_APPROVED` | unset, `false`, `true` | none (off) | `true` lets real orders redeem codes. Any other value stops the API. Staging and production refuse `true` until the D12 ledger rules exist. |

## Not built

- Ledger postings for discounts (D12).
- Pro-rata reduction on partial returns (D12).
- A shop withdrawing from an active promotion it funds: it asks staff, who pause or end it.
- Automatic (code-less) promotions, stacking.
- Referral credits are personal promotions (`ownerCustomerId`): see [REFERRALS.md](REFERRALS.md) and owner decision D13. A personal credit answers `NOT_FOUND` to anyone but its owner and never appears in the staff promotion list.
