# Parcel delivery (توصيل طرد)

A customer sends a package from one address (pickup) to a recipient at another address. A Rider picks it up, the sender or the recipient pays the delivery fee in cash, and the Rider hands the parcel over against a four-digit code that the sender shared with the recipient.

**Status:** built and tested locally. **Off by default.** It runs only in regions listed in `PARCEL_REGIONS`, and each of those regions must also take real cash orders (`LIVE_COD_REGIONS` with its money rules). Not tried on a device with real GPS, and no real parcel has been sent.

## The model

A parcel is an `Order` with `kind = PARCEL`. It has:

- no shop orders, and a goods total of 0 (both enforced by PostgreSQL);
- a `ParcelDetail` row with the pickup address, the recipient, the size, who pays and the handover code;
- the drop-off as the order's destination;
- a `DeliveryQuote` with `kind = PARCEL` and no cart.

Because it is an order, the cash ledger, dispatch, tracking, chat, push notices, support tickets and the Rider's statement all work on it unchanged. The store-order screens and endpoints (`/live/rider/orders`, `/live/customer/orders`, `/live/orders/:id/cancel`, `/orders/:id/cancellation-requests`, the store quote) never list or act on a parcel.

Database rules (migration `20261210001000_parcels`):

- `Order_parcel_valid`: a parcel has no goods total and is never a sandbox order.
- `DeliveryQuote_kind_valid`: a store quote names its cart; a parcel quote has none and prices no goods.
- A parcel order never gets a shop order, and an order's kind never changes (trigger `parcel_kind_guard`).
- What the sender handed over (addresses, recipient, size, payer, code) is fixed once placed (trigger `parcel_detail_fixed`).
- Steps run in order: picked up before delivered or returned, never both delivered and returned, and a recorded step is never changed.

## Sizes

| Size | Up to | Up to |
|---|---|---|
| SMALL | 3 kg | 15 litres |
| MEDIUM | 8 kg | 45 litres |
| LARGE | 20 kg | 100 litres |

Parcels travel as cargo class `GENERAL`. A vehicle is offered for parcels only when its region policy carries `GENERAL`, its limits fit the size, and it has a tariff in force.

## Steps

| Stage | How it gets there | Order status |
|---|---|---|
| AWAITING_RIDER | Placed; dispatch looks for a Rider (same offers, group stage and admin hand-off as store orders) | CONFIRMED |
| RIDER_ASSIGNED | A Rider accepted the offer | CONFIRMED |
| PICKED_UP | The Rider took the parcel from the sender (and the fee, if the sender pays) | OUT_FOR_DELIVERY |
| DELIVERED | The Rider typed the recipient's code (and took the fee, if the recipient pays) | DELIVERED |
| RETURNING | Nobody took it at the door; the Rider brings it back | OUT_FOR_DELIVERY |
| RETURNED | The sender has it back and gave the same code | CANCELLED |
| CANCELLED | Cancelled before pickup | CANCELLED |

## Money

The delivery fee comes from the same tariff as store orders: one pickup, the road distance from pickup to drop-off. It is the only amount; there is no goods principal and no shop.

| Event | Ledger rows |
|---|---|
| Sender pays, pickup | `CUSTOMER_FEE_COLLECTION` (the fee) |
| Recipient pays, delivery | `CUSTOMER_FEE_COLLECTION` (the fee) |
| Delivered | `RIDER_COMMISSION_ACCRUAL` (commission on the fee) |
| Returned, fee taken at pickup | `RIDER_COMMISSION_ACCRUAL`; the fee stays paid |
| Returned, recipient was to pay | nothing: the fee was never taken |
| Cancelled before pickup | nothing |

- The Rider must enter exactly the fee shown.
- The fee row names the order's customer (the sender), even when the recipient handed over the cash. The row's note says who paid.
- These rows reach the Rider's weekly or monthly statement and the commission flow with no change.
- The fee is always cash; there is no prepaid parcel.

## The handover code

- Four digits, made when the parcel is placed, shown only to the sender in the app. The sender shares it with the recipient.
- The Rider types it at the door. When the parcel comes back, the sender gives the same code.
- Only the assigned Rider can try a code. Each wrong try is counted, even though the step fails.
- After five wrong tries the code locks (HTTP 423), even for the right code, until regional support unlocks it (`POST /api/parcels/:id/unlock-code`, audited with a reason).
- The code is stored as plain digits so the sender can see it again. It is a handover check, not a password; the try limit is what protects it.

## Cancellation

- Before pickup, the sender (or regional support) cancels at no cost. Dispatch stops and the Rider's route drops the parcel.
- After pickup, the sender's request opens one support ticket (as FIN-01 for store orders). Staff cannot cancel a parcel the Rider holds; it comes back through the return step.

## Turning it on

1. Make sure the region already takes real orders (`LIVE_COD_REGIONS` and the four `LIVE_COD_*` rules).
2. Give the region's motorcycle (or other) policy the `GENERAL` cargo class, and give it a tariff.
3. Add the region ID to `PARCEL_REGIONS` and restart the API. Startup refuses a parcel region that is not in `LIVE_COD_REGIONS`.

Taking a region off `PARCEL_REGIONS` stops new parcels only; parcels already placed still finish. The region pause (`/regions`, live pause) stops new parcels too.

## API

| Method | Path | Who |
|---|---|---|
| GET | `/api/parcels/availability?regionId=` | customer: whether to open the parcel screens, vehicles and sizes |
| POST | `/api/parcels/quotes` | customer: price two addresses (real roads only) |
| POST | `/api/parcels` | customer: place, with recipient, description, payer and the no-prohibited-items declaration |
| GET | `/api/parcels`, `/api/parcels/:id` | customer: own parcels only, with the code until the parcel is finished |
| POST | `/api/parcels/:id/cancel` | customer or regional support |
| GET | `/api/parcels/rider` | Rider: own assigned parcels, both addresses and phones, cash to take at each end (never the code) |
| POST | `/api/parcels/rider/:id/pickup`, `/delivery`, `/failed`, `/returned` | Rider: the steps |
| GET | `/api/parcels/staff?regionId=` | regional support and admins |
| POST | `/api/parcels/:id/unlock-code` | regional support and admins |

Every write takes an `Idempotency-Key`, and every step is audited. The general orders list (`GET /api/orders`) also lists a parcel, with `kind: PARCEL`, so the customer's "my orders" and the portal can tell it apart.

## Customer app

- **Home tile:** «توصيل طرد».
  - A guest is asked to sign in.
  - A signed-in customer gets the parcel hub where the service opened parcels for their region: the cart's region first, then any other open one.
  - Everywhere else the same "not available yet" sheet as before.
- **Hub** (`ParcelHomeScreen`): send a new parcel, and the customer's active and earlier parcels.
- **Sending** (`SendParcelScreen`), three steps:
  1. Pickup and drop-off from saved addresses (or a new one on the map, chosen at once), and the recipient's name and mobile (written the way people write Egyptian numbers).
  2. Size, vehicle (only when more than one carries that size), a description, an optional note for the Rider, who pays, and the no-prohibited-items declaration.
  3. A real price from the server, then one confirmation.
- **One parcel** (`ParcelDetailScreen`), refreshed every 15 seconds:
  - the stage, a timeline, and the code in large digits with a button that copies a ready message for the recipient;
  - the Rider on the map while one carries it, and chat (when on);
  - route, recipient, size and payment;
  - support, and cancellation (free before pickup, a support request after).
- **"My orders":** a parcel shows as a parcel and opens its page; so does a parcel notification.
- Arabic and English, checked by the l10n audit and the screen tour (direction, layout, tap targets, contrast).

## Rider app

- **Offer card:** a parcel offer reads «عرض طرد {size}». It shows:
  - the Rider's share;
  - the road distance from sender to recipient;
  - "cash you pay: none".

  No shop list. Both addresses appear only after the Rider accepts.
- **Trip:** a parcel stop's main button is «استلم الطرد من الراسل» or «سلّم الطرد بالكود». It opens the parcels screen, never the shop-payment screen. The route API marks parcel stops with `parcel: true`.
- **Parcels screen** (`RiderParcelsScreen`, also under «الطرود» on the money list). For each parcel:
  - its size, short number, description and the Rider's share;
  - the route, then the next step only:
    - **pickup:** call the sender, the sender's note, the exact cash to collect (or "collect nothing here");
    - **delivery:** call the recipient, the cash to collect, the recipient's four-digit code;
    - **failed delivery:** asks why;
    - **return:** the sender's same code.
  - A wrong code is explained, and a locked code disables the step.
  - Every fee is confirmed in a dialog before it is recorded.

## Portal

- **«الطرود»** (`/parcels`), for admins and support in the region. It shows:
  - four figures: active parcels; parcels that need staff (no Rider yet, coming back, or a locked code); the delivery cash recorded; the commission accrued, on finished parcels only;
  - filters: active, needs staff, finished, all;
  - a card per parcel: sender, both addresses, fee and who pays, whether the cash was recorded, the commission, the Rider, the return reason and wrong code tries.

  Actions, each asking for a reason that is audited:
  - unlock a code;
  - cancel before pickup.

  A parcel with no Rider points to the dispatch desk for a manual offer.
- **«الطلبات»:** a parcel reads «طرد», with no goods value, and points to «الطرود».
- Parcel cash and commission are ordinary ledger rows, so «عمولات الطلبات الحقيقية» and the Rider statements include them with no change.

## Not included, and why

- **Collecting the price of the goods for the sender.** This means cash held for a third party and needs a legal and accounting review. The fee is the only cash.
- **SMS to the recipient.** No SMS provider (D5). The sender shares the code.
- **A photo at handover.** Storing photos waits for D8.
- **Scheduled parcels and promotions on parcels.** Not built.

## Owner decision D17 (open)

Engineering set working values, which are not approved:

- the prohibited-items list (no medicine, cash or jewellery, dangerous or illegal goods);
- the size bands above;
- the same tariff as store orders;
- the fee kept on a return when the sender paid at pickup, and no extra fee for the trip back.

The owner (with counsel for liability) decides:

- the prohibited-items list;
- parcel pricing;
- the maximum weight and value;
- liability for a lost or damaged parcel;
- whether a return costs extra.
