# Parcel delivery (توصيل طرد)

A customer sends a package from one address (pickup) to a recipient at another address. A Rider picks it up, the sender or the recipient pays the delivery fee in cash, and the Rider hands the parcel over against a four-digit code that the sender shared with the recipient. The sending rules follow what Uber, DiDi and inDrive publish (owner decision D17, below).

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
- What the sender handed over (addresses, recipient, size, payer, code, and the version of the rules accepted) is fixed once placed (trigger `parcel_detail_fixed`).
- A Rider's refusal is one of four reasons, happens only before pickup, and never changes once recorded (migration `20261211090000_parcel_policy`).
- Steps run in order: picked up before delivered or returned, never both delivered and returned, and a recorded step is never changed.

## Sizes

| Size | Up to | Up to |
|---|---|---|
| SMALL | 3 kg | 15 litres |
| MEDIUM | 10 kg | 45 litres |
| LARGE | 20 kg | 100 litres |

Parcels travel as cargo class `GENERAL`. A vehicle is offered for parcels only when its region policy carries `GENERAL`, its limits fit the size, and it has a tariff in force. Whatever the region's policy says, a bicycle or motorcycle carries at most 10 kg (so never LARGE), and anything else at most 20 kg.

## Steps

| Stage | How it gets there | Order status |
|---|---|---|
| AWAITING_RIDER | Placed; dispatch looks for a Rider (same offers, group stage and admin hand-off as store orders) | CONFIRMED |
| RIDER_ASSIGNED | A Rider accepted the offer | CONFIRMED |
| PICKED_UP | The Rider took the parcel from the sender (and the fee, if the sender pays) | OUT_FOR_DELIVERY |
| DELIVERED | The Rider typed the recipient's code (and took the fee, if the recipient pays) | DELIVERED |
| RETURNING | Nobody took it at the door; the Rider brings it back | OUT_FOR_DELIVERY |
| RETURNED | The sender has it back, gave the same code and paid for the trip back | CANCELLED |
| CANCELLED | Cancelled before pickup, by the sender or support, or refused by the Rider | CANCELLED |

## Money

The delivery fee comes from the same tariff as store orders: one pickup, the road distance from pickup to drop-off. It is the only amount; there is no goods principal and no shop.

| Event | Ledger rows |
|---|---|
| Sender pays, pickup | `CUSTOMER_FEE_COLLECTION` (the fee) |
| Recipient pays, delivery | `CUSTOMER_FEE_COLLECTION` (the fee) |
| Delivered | `RIDER_COMMISSION_ACCRUAL` (commission on the fee) |
| Returned, sender paid at pickup | the sender pays the return fee: `REVERSAL` of the pickup row, then `CUSTOMER_FEE_COLLECTION` revision 2 with both trips; `RIDER_COMMISSION_ACCRUAL` on both trips |
| Returned, recipient was to pay | the sender pays both trips: `CUSTOMER_FEE_COLLECTION` with both; `RIDER_COMMISSION_ACCRUAL` on both |
| Cancelled before pickup, or refused by the Rider | nothing |

- The return fee equals the delivery fee (the same road back, the same tariff), and the platform's commission on it is the same as on the trip there. The quote shows it before the sender orders.
- The ledger keeps one live fee row per order, so a fee paid at pickup is reversed and recorded again with both trips. The Rider's position, statements and the region's reports therefore count every pound once.
- A quote is refused when the fee plus the return fee is above the region's cash-on-delivery limit.

- The Rider must enter exactly the fee shown.
- The fee row names the order's customer (the sender), even when the recipient handed over the cash. The row's note says who paid.
- These rows reach the Rider's weekly or monthly statement and the commission flow with no change.
- The fee is always cash; there is no prepaid parcel.

## The handover code

- Four digits, made when the parcel is placed, shown only to the sender in the app. The sender shares it with the recipient.
- The Rider types it at the door. When the parcel comes back, the sender gives the same code.
- Only the assigned Rider can try a code, at most ten times a minute per parcel (then 429). Each wrong try is counted in the same statement that compares it, even though the step fails, so tries sent together count one by one.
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
| GET | `/api/parcels/availability?regionId=` | customer: whether to open the parcel screens, vehicles, sizes and the sending rules |
| POST | `/api/parcels/quotes` | customer: price two addresses (real roads only); 429 after ten in a minute |
| POST | `/api/parcels` | customer: place, with recipient, description, payer, the declaration and the `policyVersion` of the rules shown (409 if the rules changed) |
| GET | `/api/parcels`, `/api/parcels/:id` | customer: own parcels only, with the code until the parcel is finished |
| POST | `/api/parcels/:id/cancel` | customer or regional support |
| POST | `/api/parcels/:id/claim` | customer: report DAMAGED, MISSING_ITEMS or NOT_RECEIVED within 72 hours of delivery or return; one support case per parcel |
| GET | `/api/parcels/rider` | Rider: own assigned parcels, both addresses and phones, cash to take at each end (never the code) |
| POST | `/api/parcels/rider/:id/pickup`, `/delivery`, `/failed`, `/returned` | Rider: the steps (`/returned` takes the exact return cash) |
| POST | `/api/parcels/rider/:id/refuse` | Rider, before pickup: PROHIBITED, NOT_SEALED, TOO_BIG or SENDER_ABSENT; the parcel is cancelled at no cost |
| POST | `/api/parcels/rider/:id/photos` | Rider: one JPEG of the parcel at the step it is at (pickup, handover or return), three at most a step |
| POST | `/api/parcels/:id/photos` | customer: one JPEG of a problem, within the 72-hour report window, three at most |
| GET | `/api/parcels/:id/photos/:photoId` | the sender, the Rider carrying the parcel (not the sender's problem photos), regional staff; `private, no-store` |
| GET | `/api/parcels/staff?regionId=` | regional support and admins |
| POST | `/api/parcels/:id/unlock-code` | regional support and admins |

Every write takes an `Idempotency-Key`, and every step is audited. The general orders list (`GET /api/orders`) also lists a parcel, with `kind: PARCEL`, so the customer's "my orders" and the portal can tell it apart.

## Customer app

- **Home tile:** «توصيل طرد».
  - A guest is asked to sign in.
  - A signed-in customer gets the parcel hub where the service opened parcels for their region: the cart's region first, then any other open one.
  - Everywhere else a sheet says it does not work in the area yet; a read that failed says so and offers another try.
- **Hub** (`ParcelHomeScreen`): send a new parcel, the sending rules (one sheet: what may not be sent, the limits, the return fee, liability and the report window), and the customer's active and earlier parcels.
- **Sending** (`SendParcelScreen`), three steps:
  1. Pickup and drop-off from saved addresses (or a new one on the map, chosen at once), and the recipient's name and mobile (written the way people write Egyptian numbers).
  2. Size, vehicle (only when more than one carries that size), a description, an optional note for the Rider, who pays, and acceptance of the sending rules (sealed, worth at most EGP 5,000, nothing prohibited), with the full rules one tap away.
  3. A real price from the server, what a return would cost, then one confirmation. When the price ran out, the app asks for a new one and the sender confirms again after seeing it.
- **One parcel** (`ParcelDetailScreen`), refreshed every 15 seconds:
  - the stage, a timeline, and the code in large digits with a button that copies a ready message for the recipient;
  - the Rider on the map while one carries it, and chat (when on);
  - route, recipient, size and payment;
  - support, and cancellation (free before pickup, a support request after);
  - on the way back, the cash to have ready; after a refusal, the Rider's reason;
  - for 72 hours after delivery or return, «الطرد وصل بايظ أو ناقص؟», which opens one support case, and «ضيف صورة للمشكلة» (camera or gallery, three at most);
  - «صور الطرد»: the Rider's photos and the sender's own, small, with when each was taken; a tap shows one large.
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
    - **pickup:** call the sender, the sender's note, the exact cash to collect (or "collect nothing here"), and refusing the parcel with a reason;
    - **delivery:** call the recipient, the cash to collect, the recipient's four-digit code;
    - **failed delivery:** asks why;
    - **return:** the sender's same code and the return cash to collect.
  - At pickup, handover and return, an optional «صوّر الطرد» (three photos a step): the parcel itself, as evidence for support.
  - A wrong code is explained, and a locked code disables the step.
  - Every fee is confirmed in a dialog before it is recorded.

## Portal

- **«الطرود»** (`/parcels`), for admins and support in the region. It shows:
  - four figures: active parcels; parcels that need staff (no Rider yet, coming back, or a locked code); the delivery cash recorded (with the trip back on a return); the commission accrued, on finished parcels only, both read from the ledger;
  - filters: active, needs staff, finished, all;
  - a card per parcel: sender, both addresses, fee and who pays, whether the cash was recorded, the commission, the Rider, the return reason and return fee, a Rider's refusal, wrong code tries, and «صور الطرد (n)», which loads the photos only when opened and says when the sender sent photos of a problem.

  Actions, each asking for a reason that is audited:
  - unlock a code;
  - cancel before pickup.

  A parcel with no Rider points to the dispatch desk for a manual offer.
- **«الطلبات»:** a parcel reads «طرد», with no goods value, and points to «الطرود».
- Parcel cash and commission are ordinary ledger rows, so «عمولات الطلبات الحقيقية» and the Rider statements include them with no change.

## Photos

The Rider may photograph the parcel at pickup, at the handover and when it comes back, and the sender may add photos of a problem to a report. Uber asks for a photo with a damage report; this is the same evidence, for support to decide on.

- **Optional.** No step waits for a photo: a Rider without a working camera still delivers. Three photos at most per step, 20 uploads an hour per person.
- **Private,** like "order anything" receipts (MEDIA.md): kept in PostgreSQL only (`ParcelPhoto`), never in the public bucket, never cached, and append-only for the app (`deploy/db/grants.sql`) and the database (triggers).
- **Cleaned.** Each JPEG is rebuilt from only the parts that draw it, so camera details and GPS never reach the database (`commerce/jpeg.ts`). 200–1600 pixels a side, 400 kB at most.
- **Who sees them:** the sender (all), the Rider while carrying the parcel (the Rider's own steps, not the sender's problem photos), and staff of the region.
- **In the database:** the stage is one of PICKUP, HANDOVER, RETURN and CLAIM; a photo can only belong to a parcel (its key is the parcel's own row); size limits are checked. Each upload is audited (`PARCEL_PHOTO_ADDED`), and a report says how many problem photos it has.
- **The Rider is told** to photograph the parcel, not people. A handover photo may still show a doorway; it stays private as above.
- **Kept** until `RETENTION_PARCEL_PHOTOS_DAYS` after the parcel was delivered or cancelled (PRIVACY.md); never inside the 72-hour report window or while a support request on the parcel is open. Then the retention job clears the picture; the row (stage, who, when, size, SHA-256) stays, the payloads carry `deletedAt`, `GET …/photos/:photoId` answers 410, and the apps and portal say «الصورة اتمسحت بعد انتهاء مدة حفظها». The database lets a photo change in no other way and never removes its row.

## Not included, and why

- **Holding a parcel for 24 hours** when the recipient is away (Uber's courier rule). The Rider brings it straight back.
- **Bidding on the price** (inDrive). The price is the region's tariff, as Uber and DiDi set it.
- **Collecting the price of the goods for the sender.** This means cash held for a third party and needs a legal and accounting review. The fee is the only cash.
- **SMS to the recipient.** No SMS provider (D5). The sender shares the code.
- **Scheduled parcels and promotions on parcels.** Not built.

## Sending rules (owner decision D17, decided 2026-12-11)

The owner decided to follow the published rules of Uber, DiDi and inDrive. Engineering compared what each publishes (below) and set the rules in `apps/api/src/parcels/parcel-config.ts` as `parcelPolicy`, version `2026-12-11`. The API sends them with the availability answer, the apps show them, and the sender accepts that version when placing a parcel (kept on the parcel).

| Rule | Uber (Connect / Courier) | DiDi (Entrega) | inDrive (Courier) | Tayarak |
|---|---|---|---|---|
| Value of the contents | USD 200 (US); EGP 1,000 at the 2020 Egypt launch | CLP 500,000 (Chile); about USD 120 (Costa Rica) | USD 100 | **EGP 5,000** (about USD 100) |
| Weight | 30 lb by car, 15 lb by bike (US); 10 kg by scooter in Egypt (2020) | 10 kg (Mexico, business) | 20 kg by car; 10 kg by bike, motorcycle or on foot | **20 kg; 10 kg on a bicycle or motorcycle** |
| Prohibited | people and animals, weapons, alcohol, drugs and tobacco, medicines, money and gift cards, hazardous, perishable food, fragile, stolen, offensive, protected species; in Egypt also jewellery and official documents | weapons, dangerous goods, cash, anything illegal | alcohol, tobacco and e-cigarettes, weapons and ammunition, explosives and fireworks, poison, jewellery and precious metals, foreign currency and banknotes, narcotics, medicines, obscene material, military equipment | **all of these** (14 groups, below) |
| Packaging | closed and securely sealed | the sender protects the items | in a box or bag | **sealed; the sender's responsibility** |
| The driver may refuse | yes, a parcel that breaks the rules | yes, any request | not stated | **yes, before pickup, with a reason; no cost** |
| Recipient not there | back to the pickup, and the sender is charged for the return | not stated | not stated | **back to the sender, who pays a return fee equal to the delivery fee** |
| Lost or damaged | no insurance; a refund of the delivery cost for damage reported with a photo within three business days | DiDi's liability capped at USD 500; the sender answers for prohibited items | inDrive is only the platform; the sender answers for the goods | **goods not insured; at most the delivery fee back, after support reviews a report made within 72 hours** |
| Handover check | optional four-digit PIN | none published | none published | **a four-digit code, always** |
| Price | set by the app from distance and time | set by the app | the sender offers, the courier accepts or counters | **the region's tariff by road distance**, as for store orders |

### What may not be sent

People or live animals; weapons, ammunition, knives or military equipment; dangerous goods (explosives, fireworks, gas, flammable or toxic materials); drugs; alcohol, cigarettes or e-cigarettes; medicines; cash, foreign currency, cheques, bank or gift cards; gold, jewellery, precious stones or metals; original official papers (passport, ID card, licence); food that spoils fast (raw meat, dairy); things that break easily; anything illegal, stolen or counterfeit; obscene material; parts or products of protected animals.

### Still the owner's

- **Opening a region:** `PARCEL_REGIONS` stays empty until the owner names one (see "Turning it on").
- **Counsel:** the liability wording ("goods not insured, at most the delivery fee") follows the three services; a lawyer should read it with the terms of service before launch.
- **Changing a rule:** edit `parcelPolicy` and give it a new `version`. Apps then ask the sender to accept again (a parcel placed with an old version is refused with 409).

### Sources (read 2026-12-11)

- Uber: [package delivery FAQ](https://help.uber.com/en/riders/article/%D1%87%D0%B0%D1%81%D1%82%D0%BE-%D0%B7%D0%B0%D0%B4%D0%B0%D0%B2%D0%B0%D0%B5%D0%BC%D1%8B%D0%B5-%D0%B2%D0%BE%D0%BF%D1%80%D0%BE%D1%81%D1%8B-%D0%BE%D0%B1-uber-connect?nodeId=8fa2306b-c14d-4f0b-9395-4c4523a81e85), [prohibited items](https://help.uber.com/en/driving-and-delivering/article/items-prohibited-from-courier-delivery?nodeId=c78692a6-e20a-4f3d-a35b-6b100cb4c01c), [package delivery issues](https://help.uber.com/en/merchants-and-restaurants/article/package-delivery-issues?nodeId=fe3073df-6fb3-43fa-a254-b05169b7763a), [Uber Connect in Egypt (2020)](https://www.uber.com/en-EG/blog/request-deliveries-via-uber).
- DiDi: [DiDi Entrega terms (Chile)](https://img0.didiglobal.com/static/dpubimg/2a7a70d51aef9953c1873f3a8c714fff/index.html); [DiDi parcels in Costa Rica](https://www.nacion.com/economia/didi-lanza-nuevo-servicio-para-enviar-paquetes/UGE6DFXHLVA3BMMF6WL63OZKZM/story/); [DiDi Mexico](https://h5.didiglobal.com/silver-bullet-online/dyE9Gg8gUexEQpvgjnNTH).
- inDrive: [delivery in Egypt](https://indrive.com/en-eg/delivery), [inDrive.Courier (Egypt)](https://couriers.indrive.com/en-eg).

Limits differ by country and change over time; the figures above are what these pages said on the day they were read.
