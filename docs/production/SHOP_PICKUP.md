# Shop pickup («استلام من المحل»)

**Status:** built on `claude/shop-pickup`, **off everywhere by default**. Rules approved by the owner on 15 December 2026.
Code: `apps/api/src/commerce/pickup.ts` (rules), `orders.ts` (checkout and shop steps), `cod/live-cod.ts` (handover and
no-show), migration `20261215110000_shop_pickup`. Tests: `apps/api/test/shop-pickup.test.mjs`,
`apps/admin/test/pickup.test.mjs`, `packages/tayarak_api/test/shop_pickup_test.dart`, `apps/customer/test/shop_pickup_test.dart`.

## What the customer does

1. At «تأكيد الطلب» the customer chooses «توصيل لحد البيت» (the delivery flow, unchanged) or «هستلم من المحل بنفسي».
   The choice shows only where the region has `SHOP_PICKUP` switched on (`GET /live/regions/:id/status` → `shopPickup`).
2. Pickup is offered only for a cart from **one shop branch**. A cart from two or more shops stays delivery, and the
   screen says why («الاستلام من المحل متاح بس لما الطلب كله من محل واحد.»).
3. No address, no vehicle, no delivery price: the button is «أكّد الطلب» and sends `POST /live/orders` with
   `{ cartVersion, fulfilment: 'PICKUP' }` and **no** `quoteId` (a quote or a schedule is refused with 400).
4. «طلباتك» and the order details show where it stands: «طلبك هيبقى جاهز الساعة 4:15، تعالى استلمه من …», the
   branch address, and «افتح مكان المحل على الخريطة» (a maps search for the branch coordinates).
5. The customer pays the **shop** cash at the counter. The customer may cancel alone only until the shop accepts;
   after that the app says to contact the shop or support (the API answers 409 to both cancel routes, and
   `canRequestCancellation` is false in the orders list and in the order details alike).

## What the shop does (portal, «طلبات فروعك»)

| Step | Portal | API |
|---|---|---|
| Accept with a ready time | «جاهز بعد 10 / 15 / 20 / 30 / 45 دقيقة» on the new order | `PATCH /vendor-orders/:id/status` `{ status: 'PREPARING', readyInMinutes }`; any other value is 400. Sets `VendorOrder.expectedReadyAt`. The customer hears `PICKUP_ACCEPTED`. |
| Ready | «جاهز للاستلام» | same route, `READY`; sets `VendorOrder.readyAt`. The customer hears `PICKUP_READY` («طلبك جاهز، تعالى استلمه»), in the app and by push. |
| Handover | «العميل استلم ودفع», confirmed on the page | `POST /live/vendor-orders/:id/pickup-collected` `{ expectedVersion }`. The shop part and the order become `DELIVERED`. |
| Customer did not come | «العميل ما جاش», only from two hours after the later of the promised time and the ready mark | `POST /live/vendor-orders/:id/pickup-no-show`; 409 before. The part is cancelled with reason «العميل ما جاش» and the goods go back on the shelf like any cancellation. |

Before ready, the shop can still refuse an order it cannot fill («مش هقدر أجهّزه»), as with delivery orders. Once ready,
the plain refusal is refused (409): the goods wait for the customer, and only the no-show ends them.

## Money: no delivery fee, and the shop's own commission

- The shop's percentage of its goods counts here as on a delivered order, from the moment the shop says the customer collected
  (0 % until staff set one, [SHOP_COMMISSION.md](SHOP_COMMISSION.md)). It is on the shop's commission account, not in the cash ledger.
- No delivery quote, no fee, no commission on a fee and no vehicle are stored (`Order_pickup_valid` check constraint).
- No dispatch job ever exists for a pickup order: the service never creates one, staff matching answers 409, and a
  trigger (`shop_pickup_no_dispatch`) refuses one in the database. No Rider is offered it.
- No `CashLedgerEntry` row is ever written for it; a trigger (`shop_pickup_no_cash_ledger`) refuses one.
- «العميل استلم ودفع» is **the shop's own statement**. It is kept as an audit row
  `PICKUP_COLLECTED_STATED_BY_SHOP` (who pressed it, the goods amount, `platformLedgerRows: 0`). It is not a payment
  confirmation and nothing claims the platform saw the money.
- Promotion codes are refused on pickup orders (nobody would account for the discount). Returns after pickup go
  through the shop or support, not the in-app return flow (`returnsOpen: false`).
- `fulfilment` is fixed when the order is placed (trigger `order_fulfilment_fixed`).

## Region switch (closed by default)

`SHOP_PICKUP` is a `RegionService` like the others, with one difference: **no row means closed**. A super admin opens
it per region at `/rollout` («استلام من المحل» → «افتحها في المنطقة دي», with a reason; audited as
`REGION_SERVICE_SET`). It also needs real shop orders open in that region (`LIVE_COD_REGIONS` with its money rules,
and `SHOP_ORDERS` not switched off). Switching it off stops new pickup orders at once; open ones finish normally.

To open it for Dairut once approved: `/rollout` → Dairut → «استلام من المحل» → «افتحها في المنطقة دي».

## Open owner questions

1. **Commission on pickup orders.** Answered on 25 December 2026: each shop has its own percentage, on pickup as on delivery, and pays it
   separately ([SHOP_COMMISSION.md](SHOP_COMMISSION.md)).
2. **Referral rewards.** The referral sweep counts any delivered shop order, so a pickup order would qualify a referee
   once D13 opens rewards. Should pickup orders count?
3. **Returns after pickup.** Should the in-app return flow open for pickup orders (the customer would bring the goods
   back to the shop), or stay with the shop and support as built?
4. **No-show follow-up.** Should repeated no-shows pause a customer's pickup ordering, as refused "order anything"
   purchases do (D19)?
