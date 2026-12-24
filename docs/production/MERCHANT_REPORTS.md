# Sales reports (V4 phase 5, F11.6) and the Rider statement file

A merchant sees what their branches sold, by category, branch, product and day, and can download it as a CSV file. Staff see the same for every shop of their region.

| Who | Portal page | API |
|---|---|---|
| Merchant | `/merchant/sales` ("مبيعات الفروع") | `GET /api/merchant/sales-report?from=YYYY-MM-DD&to=YYYY-MM-DD[&branchId=…][&mode=LIVE\|SANDBOX]` |
| FINANCE, ADMIN, SUPER_ADMIN | `/finance/sales` ("مبيعات المحلات") | `GET /api/admin/regions/:id/sales-report?` the same query |

The period buttons are: today, the last 7 days, this calendar month, last month (all Cairo days), or any custom range of 1 to 92 days. A period or a branch is read as soon as it is chosen; the dates open with «فترة تانية». The tables by section, branch and day are shown only when there is more than one of them, because a single one repeats the totals.

## What is counted

**Included**
- Shop orders that reached **DELIVERED**, grouped by the day the customer placed the order, in Cairo time.
- Both days of the period count. A period is 1 to 92 days.
- **Units:** what is left on each line after missing-item removals.
- **Value:** units × the unit price fixed at checkout, in whole piasters. This is the **goods principal only**.
- An order whose customer reports a problem after the delivery (`DISPUTED`) still counts, in the goods and in the staff's fee and commission: the report moves no money.

**Categories:** the product's menu section (`Product.section`, as it is now). A line whose product has no section, or no longer exists, is shown as "من غير قسم". The section is not copied onto the order line at checkout, so renaming a section renames it in past reports too.

**Returns and refunds, listed apart and never subtracted:**
- return cases (LiveReturnCase) opened in the period on these branches, by state (waiting, approved, back at the shop, refused), with the value of the goods asked back;
- money the shop gave back to a Rider (`MERCHANT_GOODS_REFUND` rows of the cash ledger) recorded in the period, reversed rows left out.

**Staff only: delivery fees and commission.** For the whole region (not with a branch filter, because one order can hold several shops and its fee is not split), the delivery fee and commission fixed at checkout on the same delivered orders. They are separate totals: the fee is the Rider's, the commission the platform's, and neither is shop money. The merchant's answer never contains them.

**Not included**
- the delivery fee and the commission (except the staff totals above);
- discounts (promotions are kept apart from the goods principal);
- returns opened after delivery;
- orders that were not delivered.

**Real and test orders are never mixed.** `mode=LIVE` is the default, and the portal has a separate "test orders" switch.

**Product limit:** at most 500 products are listed, highest value first. `productsTruncated` says when more exist.

**Sizes and add-ons (F11.2c):** a product's lines are counted together whatever size or add-ons were chosen; their goods include the size and add-on prices, because each line's unit price does (see VARIANTS.md).

## What it is not

- **Not a tax invoice.** Electronic invoicing is owner decision D16.
- **Not a statement of money received.** That is the goods statement (`/merchant/statement`, "كشف البضاعة").

## Who can see it

- An active merchant, only for the branches they are a member of. Another merchant's branch gives 404.
- Active FINANCE, ADMIN and SUPER_ADMIN staff, only for a region they belong to (SUPER_ADMIN: any region). Another region, or a branch outside the region, gives 404.
- Every other role (SUPPORT, Riders, customers) gets 403.
- Limit: 30 reports a minute per person.

## The CSV file

The file is built in the browser from the API answer (`apps/admin/src/app/sales-report.mjs`).

**Formula protection.** Spreadsheet programs run a cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return as a formula. Such a cell gets a leading `'`, so a product name like `=HYPERLINK(…)` stays text (OWASP "CSV injection").

**Format**
- Every cell is quoted.
- The file starts with a byte-order mark, so Excel reads the Arabic correctly.
- Amounts are pounds with two decimals, computed from whole piasters.

**Contents:** the period and the mode; by category, branch, product and day; the goods total; returns and refunds; and, in the staff file only, the delivery fees and commission.

## The Rider statement file

`GET /api/live/rider/statement` (the Rider) and `GET /api/live/riders/:id/statement` (FINANCE, ADMIN, SUPER_ADMIN, SUPPORT of the Rider's region) now also answer a `summary` for the week or month (LEDGER.md, "Positions"):

| Field | Rows counted |
|---|---|
| `trips` | orders and order-anything requests with a delivery fee collected |
| `goodsCollectedPiasters` | customer goods and order-anything receipts collected |
| `feesCollectedPiasters` | delivery fees collected |
| `cashCollectedPiasters` | the two above together |
| `goodsPaidToShopsPiasters` / `goodsRefundedByShopsPiasters` | paid to shops (and order-anything purchases) / given back by shops |
| `commissionAccruedPiasters` / `commissionPaidPiasters` | commission due / paid in the period |

Reversals and the rows they cancel are left out of the summary (they stay in the row list, marked). The all-time position (net cash, commission still owed) is shown next to it.

- **Rider app:** «كشف الحساب بالتفصيل» on the real-orders screen opens the week (or month) with the same lines, and two buttons: copy the statement as CSV, or copy a short text to paste in a message. There is no share plugin; the Rider pastes it where they want.
- **Portal** (`/finance/live`, "كشف حساب مندوب"): the same lines, a CSV download and a printable HTML page (no script, no outside resource, every value escaped).
- Both files use the same formula protection and byte-order mark as the sales report.

## Tests

| Test | Count | Covers |
|---|---|---|
| API `test/shop-reports.test.mjs` | 6 | real-mode fixture with known totals: categories, branches, returns and refunds apart; staff region totals with fees and commission apart, also after the customer reports a problem; other regions, roles and branches refused; Rider statement summary for the Rider and staff only; backup status |
| Portal `test/rider-statement.test.mjs` | 3 | statement file numbers, formula protection, escaping of the printable page |
| API `test/sales-report.test.mjs` | 4 | delivered goods only; own branches only; day and product totals; real and test kept apart; other roles, foreign branches and bad periods refused; no customer address, fee or other shop in the answer |
| Portal `test/sales-report.test.mjs` | 5 | formula protection; exact pounds; refusal of malformed answers; file contents with categories, returns, fees and commission apart; Cairo period buttons |
| Flutter `packages/tayarak_api/test/rider_statement_test.dart` | 4 | same numbers on screen and in the file; formula protection; week and month navigation; 48 px buttons; English |
