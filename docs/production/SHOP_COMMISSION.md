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

One person is enough for every step (owner, 25 December 2026; OWNER_DECISIONS.md). Who did it stays on the row and in the audit log.

| Step | Who | When it counts |
|---|---|---|
| Change a percentage (with a reason) | administrator of the region | at once, for new orders |
| «المحل دفع»: amount and receipt | finance or administrator | at once |
| «إعفاء من مبلغ» with a reason | finance or administrator | at once |
| «إلغاء القيد» of a payment or waiver, with a reason | finance or administrator | at once |

A row recorded before that day may still wait. While one does, the page has the tab «مستني تأكيد», and anyone who may record payments answers it there, also the person who recorded it.

A payment or a waiver is never more than the shop owes, and the same receipt with the same amount is refused. A refund after a payment can leave the shop with credit; its next commissions use it up. Support reads the figures through the API and changes nothing.

The shop sees its percentage, what it owes and every movement on «كشف البضاعة», without staff notes or names.

## Kept apart from the Riders' cash

Shop commission has its own tables, because the cash ledger is about cash in Riders' hands (LEDGER.md). `ShopCommissionRate`, `ShopCommissionEntry` and `ShopCommissionAnswer` are only added to: triggers refuse a change, and the service's login has no right to update or delete them (`deploy/db/grants.sql`). PostgreSQL also checks each row: the commission of an order must be its own percentage of its own goods, only once and only after delivery; return credits stay between nothing and that commission.

`tayarak_shop_commission_rows(branch)` returns the rows that count, with their sign. Every balance and statement adds up those rows. A statement covers a week (from the accounting week's first day, Saturday when none is set) or a month in Cairo time. A cancelled payment is a new row, so the week it was recorded in keeps its balance.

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
| `POST entries/:id/reversal` `{ reason }`; `POST entries/:id/answer` `{ answer, note? }` for a row that still waits | finance, administrators |
| `GET own` | the shop |

`commissionBps` is in hundredths of a percent: 1000 is 10 %. Every write needs an `Idempotency-Key`.

## Going back to an older version

Older code runs with these tables in place ([runbooks/rollback.md](runbooks/rollback.md)), but it writes no shop commission. After going forward again, once any shop had a percentage, look for two things and settle them with the accountant:

1. **A delivered order without its commission:** a real `VendorOrder` with status `DELIVERED`, no `ACCRUAL` entry, and `floor((itemTotalPiasters - shopDiscountPiasters) * commissionBpsSnapshot / 10000)` of at least 1. PostgreSQL accepts an accrual with exactly those numbers, and no other.
2. **A return whose commission did not move:** a `SHOP_CUSTOMER_REFUND` recorded or undone during that time, on an order that has an accrual. The commission left on the order must be the percentage of the goods the customer kept.

## Open questions

1. For the accountant: tax and invoicing of the commission a shop pays.
2. For the owner: should a shop with old unpaid commission stop getting orders, as was decided for Riders (D4)?
