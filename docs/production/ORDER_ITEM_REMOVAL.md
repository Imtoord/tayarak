# Removing an item from a placed order (شيل منتج من الطلب)

Owner request, 17 December 2026: "I ordered rice and vegetables, the rice ran out, I want to keep only the
vegetables." The customer removes the rice in the app. The owner approved engineering's recommended rules the same day.

## Rules

| Rule | As built |
|---|---|
| Which orders | Real shop orders only (delivery and «استلام من المحل»). Never a sandbox order, a parcel, a ride or an «اطلب أي حاجة» request. |
| When | While that shop's part is `PENDING`, `ACCEPTED` or `PREPARING` and the order is open (`PENDING_CONFIRMATION`, `CONFIRMED`, `PICKING_UP`). Refused (409) from `READY` on, once a Rider recorded any cash for that part (the Rider pays the shop only at `READY`), while a cancellation is open, and on a cancelled, delivered or disputed order. The same checks as a shop's substitution (`editableShopOrder` in `apps/api/src/commerce/substitutions.ts`). |
| How much | A whole line, or fewer units of it (`qty`, default: everything left on the line). |
| Stock | The removed units go back on the product once, the way substitutions and refusals do (`removedQty` only grows, and a later refusal or return restocks only `qty - removedQty`). A scheduled order that never held stock puts nothing back. |
| Money | The shop part's goods total and the order's goods total are recomputed from the lines. The delivery fee and the commission stay as quoted: the route did not change. Nothing is paid, refunded or written to the cash ledger. A discounted order is refused (D12 has no accounting rule for it yet). |
| Last item of a shop | That shop's part is cancelled through the shop refusal path (`refuseVendorOrder`): its stop leaves the Rider's route, and if no other shop is left the whole order is cancelled through the same closing step a cancellation uses. |
| Last item of the whole order | That is a cancellation, so it follows the customer's cancellation rule: allowed on a delivery before pickup; on a pickup order only before the shop accepted (otherwise 409, "contact the shop or support"). |
| Pending shop proposal | A substitution the shop proposed for the same line is closed (`CANCELLED`) by the removal. |
| Who is told | The shop of that part and the assigned Rider: notice `ORDER_ITEM_REMOVED` («العميل شال منتج من الطلب • راجع المنتجات والإجمالي») in the app, by push and in the shop's browser. |
| Records | Audit row `ORDER_ITEM_REMOVED` on the shop part (who, line, units, shop totals before and after, whether the part or the order closed). |
| Safety | `Idempotency-Key`, the shop part's `expectedVersion`, the parent order's row lock, 30 removals a minute per customer. |

## API

`POST /api/live/orders/:orderId/items/:itemId/removal` (customer, `Idempotency-Key`), body
`{ "expectedVersion": <shop part version>, "qty": <units, optional> }`. The answer carries the new shop and order totals,
the shop part and order status, and what the customer now pays. `GET /api/live/customer/orders` marks each shop part
with `canRemoveItems`.

## Screens

- Customer app, «طلباتك» (packages/tayarak_api/lib/live_screen.dart): each line still in the order has a remove button;
  the dialog «تشيل {item} من الطلب؟» offers the whole line or one unit. The lines and totals are read again from the service.
- Shop portal and Rider app read the same lines (`removedQty`) and totals; nothing new to build there.

Tests: `apps/api/test/order-item-removal.test.mjs`, `packages/tayarak_api/test/order_item_removal_test.dart`.
