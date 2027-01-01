# «عروض»: the customer offers tab

Owner request, 17 December 2026: the first item of the customer app's bottom bar is «عروض» (it replaced «الأقسام»;
the categories stay on the home). It shows two kinds of offer for the customer's region (the region of their cart).

## 1. Product deals (prices are unchanged)

A shop marks a product as a deal by giving the **price before the offer** (`Product.wasPricePiasters`) and, optionally,
when the offer ends (`Product.offerEndsAt`). Merchants and region staff set both on the product form in the portal
(«المنتجات»: «السعر قبل العرض بالجنيه» and «العرض لحد»). Clearing the price before the offer ends the offer.
After the end passes, the portal marks the product «العرض خلص» (in «المنيو» and in the shop's «عروض») until the shop renews or clears it.

- **Display only.** The customer always pays `pricePiasters`. No cart, quote, order, commission, ledger or settlement
  rule reads these columns. The old price is shown struck out with «وفّر X» next to it, nothing more.
- Rules on every write (API `POST /branches/:id/products`, `PATCH /products/:id`): whole piasters, above the price
  (checked against the row as it will be saved, so a price edit alone cannot leave it at or under the price), an end in
  the future, no end without an offer. The database also refuses a non-positive old price and an end without one.
- Setting an offer is a price change: it never sends a product back for review (at a pharmacy, a name or description change
  still does). The edit is audited like any product edit.
- A later price change that skips these checks (a CSV import) only hides the offer: it is shown only while the old
  price is above the price.
- A product is listed as a deal only when it could be ordered now: approved, available, in stock, from an active,
  non-pharmacy shop of the region that takes baskets now (open, or bookable ahead while scheduled orders are on), and
  not priced by a size (its price would be the size's). At most 50, ending soonest first.
- The shop page shows the struck-out price on the same products (`GET /branches/:id/products` adds
  `wasPricePiasters`/`offerEndsAt` only while the offer is live).

In the app a deal opens a sheet: picture, description, price, a quantity stepper (1 to the shop's stock, at most 99)
and «ضيف للسلة • total», which uses the same cart path as the shop page (`PUT /cart/items/:id`). A product with
add-ons opens its shop on the product instead, so the choices are made where they always are. A shut shop's deal
cannot be added.

## 2. Discounts (promotion codes)

The region's promotion codes (docs/production/PROMOTIONS.md) a customer could use now: active, started, not ended,
not used up or out of budget, not a personal credit, not of a shop that is off. Only public fields are sent: code, kind,
amount or percent and cap, minimum goods, end, and the shop. Never budgets, counters, funding or staff. The home's
offers row and this tab read the same query (`publicPromotions` in apps/api/src/commerce/home.ts).

Codes are shown **only while real orders accept them** (owner decision D12, `PROMOTIONS_ACCOUNTING_APPROVED`). While
D12 is open the tab shows deals only (`discountsEnabled: false`), or an empty state when there are none.

A discount opens a sheet that explains it, with «انسخ الكود» and «اطلب من المحل» (or «تصفّح المحلات» for a code of
every shop). The button keeps the code in memory for the session (`ChosenPromotion`); the checkout review's code field
writes it and checks it with the service at once. The discount is only ever worked out by the service at checkout.

Limit: the real (live COD) checkout screen has no code field yet, so there the customer types or pastes the copied
code only once such a field exists. This matters only after D12 is settled, because codes are not shown before.

## API

`GET /api/catalog/regions/:id/offers`, customers only (403 for every other role, 401 signed out), `no-store`:

```json
{ "deals": [{ "id", "branchId", "name", "section", "description", "pricePiasters", "wasPricePiasters", "offerEndsAt",
              "imageId", "imageUrl", "thumbUrl", "optionGroups", "maxQty", "branch": { …shop as in listings… } }],
  "discounts": [{ "id", "code", "kind", "amountPiasters", "percentBps", "maxDiscountPiasters", "minGoodsPiasters",
                  "endsAt", "branch": { …shop… } | null }],
  "discountsEnabled": false }
```

An unknown or closed region answers with empty lists. Tests: apps/api/test/offers.test.mjs,
apps/customer/test/offers_test.dart, packages/tayarak_api/test/promotion_field_test.dart.
