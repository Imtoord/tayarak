# The commission page («العمولة») and shop commission

Owner decision of 25 December 2026: every percentage the platform takes is set on one page of the portal, each shop has its own, and every shop starts at 0 %.

Code: `apps/api/src/cod/shop-commission.ts`, `statement-period.ts`; migration `20261225210000_shop_commission`; portal `apps/admin/src/app/commission/`, `shop-account.tsx`, `own-commission.tsx`, `commission.mjs`. Tests: `apps/api/test/shop-commission.test.mjs`, `apps/admin/test/commission.test.mjs`.

## The three kinds of commission

| Kind | A percentage of | Set for | Who owes it | Kept in |
|---|---|---|---|---|
| Delivery: shop orders, parcels, «اطلب أي حاجة» | the delivery fee | a vehicle in a region | the Rider | `PricingRule`, then `CashLedgerEntry` |
| Ride | the fare | a vehicle in a region | the Rider | `RideTariff`, then `CashLedgerEntry` |
| Shop | the goods, after the shop's own discount | one branch | the shop | `ShopCommissionRate`, then `ShopCommissionEntry` |

The first two existed already. The page changes only their percentage: it writes the next version of the price with every other number as it was. The full price stays on «الأسعار والحدود» and on «المشاوير».

## The rules of shop commission

- **0 % until staff set one.** A shop without a row in `ShopCommissionRate` is at 0 %, and at 0 % nothing is written.
- **New orders only.** The percentage is fixed on each shop's part when the customer places the order (`VendorOrder.commissionBpsSnapshot`). A later change does not touch it. Customers and Riders are not told it.
- **Owed when the goods arrive:** at the delivery, or when the shop says the customer collected (pickup). A cancelled order owes nothing. Rounded down to a whole piaster.
- **The shop is still paid in full.** The Rider pays the whole price of the goods at the shop, as before, and the Rider's own account does not change. The shop pays the platform separately.
- **Returns.** When the shop's refund to a customer is recorded, the commission on those goods comes off. When that refund is undone, it comes back.
- **A shop with unpaid commission is not blocked.** Nothing stops its orders; staff follow it up.

## Staff steps

| Step | Who | When it counts |
|---|---|---|
| Change a percentage (with a reason) | administrator of the region | at once, for new orders |
| «المحل دفع»: amount and receipt | finance or administrator | at once; a second person answers «الفلوس وصلت» or «الفلوس ماوصلتش», and a refused payment stops counting |
| «إعفاء من مبلغ» with a reason | finance or administrator | after a second person approves |
| «إلغاء القيد» of a confirmed payment or waiver | finance or administrator | after a second person approves |

A payment or a waiver is never more than the shop owes, and the same receipt with the same amount is refused. A refund after a payment can leave the shop with credit; its next commissions use it up. Support reads the figures through the API and changes nothing.

The shop sees its percentage, what it owes and every movement on «كشف البضاعة», without staff notes or names.

## Kept apart from the Riders' cash

Shop commission has its own tables, because the cash ledger is about cash in Riders' hands (LEDGER.md). `ShopCommissionRate`, `ShopCommissionEntry` and `ShopCommissionAnswer` are only added to: triggers refuse a change, and the service's login has no right to update or delete them (`deploy/db/grants.sql`). PostgreSQL also checks each row: the commission of an order must be its own percentage of its own goods, only once and only after delivery; return credits stay between nothing and that commission; the second person is another person.

`tayarak_shop_commission_rows(branch)` returns the rows that count, with their sign. Every balance and statement adds up those rows. A statement covers a week (from the accounting week's first day, Saturday when none is set) or a month in Cairo time. Because a refused payment stops counting, the balance of the week it was recorded in changes when it is refused.

The «النظرة العامة» figures «عمولة مستحقة» and «عمولة اتحصّلت» are still the Riders' commission only (METRICS.md); the month's shop commission is on this page.

## API (`/api/commission`)

| Route | Who |
|---|---|
| `GET regions/:regionId` | support, finance, administrators of the region |
| `PUT regions/:regionId/{delivery,rides}/:vehicle` `{ commissionBps, expectedVersion, reason }` | administrators of the region |
| `PUT shops/:branchId` `{ commissionBps, expectedVersion, reason }` | administrators of the region |
| `GET shops/:branchId/statement?weekOf=YYYY-MM-DD` or `?monthOf=YYYY-MM` | the readers above, and the shop itself |
| `POST shops/:branchId/payments` `{ amountPiasters, evidenceReference, note? }` | finance, administrators |
| `POST shops/:branchId/waivers` `{ amountPiasters, reason }` | finance, administrators |
| `POST entries/:id/reversal` `{ reason }`, `POST entries/:id/answer` `{ answer, note? }` | finance, administrators |
| `GET own` | the shop |

`commissionBps` is in hundredths of a percent: 1000 is 10 %. Every write needs an `Idempotency-Key`.

## Open questions

1. For the accountant: tax and invoicing of the commission a shop pays.
2. For the owner: should a shop with old unpaid commission stop getting orders, as was decided for Riders (D4)?
