# Merchant sales report (V4 phase 5)

A merchant sees what their branches sold, by product and by day, and can download it as a CSV file. Portal page: `/merchant/sales` ("مبيعات الفروع"). API: `GET /api/merchant/sales-report?from=YYYY-MM-DD&to=YYYY-MM-DD[&branchId=…][&mode=LIVE|SANDBOX]`.

## What is counted

**Included**
- Shop orders that reached **DELIVERED**, grouped by the day the customer placed the order, in Cairo time.
- Both days of the period count. A period is 1 to 92 days.
- **Units:** what is left on each line after missing-item removals.
- **Value:** units × the unit price fixed at checkout, in whole piasters. This is the **goods principal only**.

**Not included**
- the delivery fee and the commission;
- discounts (promotions are kept apart from the goods principal);
- returns opened after delivery;
- orders that were not delivered.

**Real and test orders are never mixed.** `mode=LIVE` is the default, and the portal has a separate "test orders" switch.

**Product limit:** at most 500 products are listed, highest value first. `productsTruncated` says when more exist.

**Sizes and add-ons (F11.2c):** a product's lines are counted together whatever size or add-ons were chosen; their goods include the size and add-on prices, because each line's unit price does (see VARIANTS.md).

## What it is not

- **Not a tax invoice.** Electronic invoicing is owner decision D16.
- **Not a statement of money received.** That is the goods statement (`/merchant/statement`, "كشف البضاعة").
- **No product categories.** Products have no category in the data model; only the shop has a category. Grouping is by branch, product and day.

## Who can see it

- Only an active merchant, and only for the branches they are a member of.
- Asking for another merchant's branch gives 404. Every other role gets 403.
- Limit: 30 reports a minute per merchant.

## The CSV file

The file is built in the browser from the API answer (`apps/admin/src/app/sales-report.mjs`).

**Formula protection.** Spreadsheet programs run a cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return as a formula. Such a cell gets a leading `'`, so a product name like `=HYPERLINK(…)` stays text (OWASP "CSV injection").

**Format**
- Every cell is quoted.
- The file starts with a byte-order mark, so Excel reads the Arabic correctly.
- Amounts are pounds with two decimals, computed from whole piasters.

**Contents:** the period and the mode, the products, the days, and the total.

## Tests

| Test | Count | Covers |
|---|---|---|
| API `test/sales-report.test.mjs` | 3 | delivered goods only; own branches only; day and product totals; real and test kept apart; other roles, foreign branches and bad periods refused; no customer address, fee or other shop in the answer |
| Portal `test/sales-report.test.mjs` | 4 | formula protection; exact pounds; refusal of malformed answers; file contents |
