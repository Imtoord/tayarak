# Sizes and add-ons (F11.2c)

**Status:** built on branch `claude/p3variants`. Owner decision of 12 December 2026 (OWNER_DECISIONS.md, row "Variants"): each size and each add-on has its own price, chosen per shop.

A shop decides per product whether it has choices. A product without choices works exactly as before: same API answers (with `optionGroups: []`), same cart line, same order line (`optionsSnapshot: []`).

## The rules

| Group | Customer chooses | Price |
|---|---|---|
| `SIZE` (at most one per product) | exactly one size (required) | the size price **replaces** the product price |
| `ADDONS` (up to 9 more) | between `minChoices` and `maxChoices` (0 ≤ min ≤ max ≤ number of options, max ≤ 20) | each chosen add-on **adds** its own price (may be 0) |

- A size group has 2 to 20 sizes; any group has 1 to 20 options. Names are 1–60 characters, unique inside their group (and group names unique inside the product).
- An option price is whole piasters, up to 10,000,000 (100,000 EGP). A size starts at 1, like a product price: it is what the customer pays, and the Rider pays the shop its goods in cash, so goods worth 0 could never be picked up. An add-on may be 0.
- An option can be switched off (`isAvailable: false`). It stays on the menu as «خلصان» and cannot be chosen. A product whose required group has no available option cannot be ordered.
- **Options have no stock of their own.** The product's `stockQuantity` counts every unit of every line of that product.
- Unit price of a line = (chosen size price, or the product price) + the sum of the chosen add-ons. **Only the server computes it**; the customer app shows the same number before the server answers, and the server is always the judge.

## Database

Migration `20261212600100_product_options`:

- `ProductOptionGroup` (`productId`, `kind`, `name`, `minChoices`, `maxChoices`, `position`) and `ProductOption` (`groupId`, `name`, `pricePiasters`, `isAvailable`, `position`). Deleting a product cascades (products are not deleted in practice). CHECK constraints enforce the limits above; a partial unique index allows one `SIZE` group per product.
- `CartItem` gets `optionIds TEXT[]` (sorted) and `optionKey` (the ids joined with `,`; a CHECK keeps them equal, at most 20 ids). The primary key becomes `(cartId, productId, optionKey)`: **the same product with other choices is another line**, and the same choices in another order are the same line. Old lines get `optionKey = ''`.
- `OrderItem.optionsSnapshot JSONB NOT NULL DEFAULT '[]'` (a CHECK keeps it an array): `[{ groupId, group, kind, optionId, name, pricePiasters }]` in menu order. The existing trigger `protect_order_item_snapshot` now also covers it: once written it never changes, like the name and prices. `unitPricePiasters` already includes the options.
- `deploy/db/grants.sql`: the app may DELETE from `ProductOptionGroup` and `ProductOption` (the editor replaces a product's list). Orders never reference options by key, so this cannot erase history.

## API

| Method and path | Who | What |
|---|---|---|
| `GET /api/branches/:id/products` | customer, shop, staff | Each product now carries `optionGroups[{ id, kind, name, minChoices, maxChoices, position, options[{ id, name, pricePiasters, isAvailable, position }] }]` |
| `GET /api/catalog/categories/:id/products`, `GET /api/catalog/search` | customer | Each product carries the same fields as on its shop's page, `optionGroups` and the offer included, so its sheet opens with its sizes. Both lists sort by the lowest price a customer can pay: the cheapest available size, or the product price. A favourite shows that price too |
| `GET /api/products/:id/options` | the shop, regional admin, super admin | `{ productId, version, groups }` |
| `PUT /api/products/:id/options` | the shop, regional admin, super admin; `Idempotency-Key` | `{ groups, expectedVersion, reason }`: the **whole list in order**. A group or option with an `id` is kept and edited; without one it is created; anything left out is removed. Positions follow the list order. Bumps `Product.version`, audits `PRODUCT_OPTIONS_UPDATED`, answers the product as the catalog list shows it |
| `PUT /api/cart/items/:productId` | customer | `{ qty, expectedVersion, optionIds? }`. `optionIds` picks the line; `qty: 0` removes only that line. Refused 409 with the reason: a required group not chosen, too many, an option of another product, a switched-off option, a plain product sent options, or not enough stock over all lines of the product. Any client price field is refused (400) |
| `GET /api/cart` | customer | Each line adds `optionIds`, `options[{ groupId, optionId, group, kind, name, pricePiasters }]`, `optionsProblem` (null, or why the choices are no longer valid). `currentUnitPricePiasters` is null, and `available` and `priceChanged` are false, when the choices are no longer valid: there is no new price to accept, only a line to remove |

Editing rules:
- The editor's request is checked as a whole; one wrong group refuses everything (400 with the reason).
- **Review:** new wording from a shop shows at once. New wording from a pharmacy (a new group, a new or renamed group or option) sends the product back to review (`isApproved: false`), exactly like a product name. Prices, order, limits, availability and removals keep the approval. Staff edits never change approval.
- `expectedVersion` is the product's version; a stale one is 409. An id that belongs to another product or another group is 400.

## Cart, quotes and checkout

- The cart line stores the acknowledged unit price (`observedUnitPricePiasters`) of its choice. When the shop changes a size or add-on price, the line shows `priceChanged` and checkout refuses it until the customer acknowledges (the same PUT again), exactly as for a product price.
- Quotes (`/quotes`, sandbox journey), the sandbox checkout review, promotions and every checkout price the cart line again and refuse a changed or invalid choice. The cart fingerprint of a quote includes the choices (only for lines that have them, so old quotes are unchanged).
- At checkout the order line gets `optionsSnapshot` and the server unit price. Stock is taken per line from the same product; several lines of one product share its stock and its version check (they no longer collide with each other).
- Money: an option price is part of the **vendor goods principal** of the line. Delivery fee, commission, COD and the ledger are unchanged (LEDGER.md): they never look inside a line.

## Substitutions (F10.9, SUBSTITUTIONS.md)

Decision: **a substitution clears options.**
- The original line is never edited: its kept units keep their chosen options and unit price.
- A replacement line carries no options (`optionsSnapshot: []`) and is priced at the replacement product's own price.
- Therefore a product that **requires** a choice (a size group, or an add-on group with a minimum) cannot be a replacement: the picker does not list it, and a proposal or an approval with it is refused (409). A product with only optional add-ons can replace a line, without add-ons.

## Reorder

The old order's lines are grouped by product **and** choices, with what the order ended with: units removed later, by the customer or in a substitution, are not offered. An order that lost every unit was cancelled by that, and offers what was ordered. `reorder-preview` lines add `optionIds` and `optionNames`; adding re-creates each line with the same choices at today's prices. If a chosen option was removed, switched off or no longer fits the groups, the line is `OPTIONS_CHANGED` and is skipped; the customer chooses again in the shop.

## Reports

The merchant sales report (MERCHANT_REPORTS.md) counts a product's lines together, whatever their choices; the goods include the size and add-on prices, because `unitPricePiasters` does.

## CSV import and export

Options are **not** in the CSV. Import and export keep their columns; options are edited only in the portal editor. For a product with sizes, the CSV `pricePiasters` is the product price, which the customer never pays (the chosen size price replaces it).

## Clients

- **Portal** (`apps/admin`): «أحجام وإضافات» on each product card (`catalog/options-editor.tsx`, logic in `product-options.mjs`): add a size group or add-on groups, edit names, prices in pounds, limits and availability, move groups and options up and down, remove, and save the whole list with a reason. The card shows a one-line summary. The shop's order screen, the substitutions panel and the staff order view show the chosen options next to each line.
- **Customer app:** a product with choices shows «من {lowest price}» and «اختار وضيف» on its card; the sheet shows sizes as choice chips and add-ons as check boxes with their extra price («خلصان» when off), the live unit price, what is still missing, and «ضيف للسلة • {amount}». Each choice is its own cart line (store key `productId|sortedOptionIds`); the cart line shows its options and keeps its own stepper. The card counter, red badge and fly animation count every line of the product.
- **Shared package:** `ProductOption`, `OptionGroup`, `ChosenOption`, `choicePiasters`, `choiceProblem`, `toggleChoice`, `defaultChoice`, `cartLineKey` (`options.dart`); `OrderLine.label` and `ReorderLine.label` add the choices to the name.

## Tests

- `apps/api/test/product-options.test.mjs`: editor rules, review, idempotency, reorder of groups; server prices, separate lines, choice validation, stock across lines, old products unchanged; order snapshot, stock, trigger immutability, merchant view; price change and switched-off options; substitutions; reorder.
- `apps/admin/test/product-options.test.mjs`: parsing, drafts to piasters, Arabic messages, summaries, order-line options.
- `packages/tayarak_api/test/options_test.dart` and `apps/customer/test/product_options_test.dart`: pricing helpers, limits, cart line keys, the sheet (chips, check boxes, live total, 48 px), separate cart lines and the cart showing their options.
