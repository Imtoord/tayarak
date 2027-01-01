# Personal ride (مشوار شخصي)

A customer asks for a Rider to take them from a pickup point to a destination, sees the fare first, and pays the Rider in cash at the end. No shop and no goods are involved.

**Status:** built in five pull requests (parts 1–5 below), verified locally and by GitHub's checks. The setting is empty by default. On 24 December 2026 the owner asked for the service back on the customer's home, working: it opens on the test server for the pilot area. A public launch still waits for the licence passenger transport needs and the insurance (decision D18 in [OWNER_DECISIONS.md](OWNER_DECISIONS.md)).

| Part | What | State |
|---|---|---|
| 1 | Setting, ride tariff, fare quote | Done |
| 2 | Asking for a ride, offers to Riders, the trip steps, cash and commission, cancelling | Done |
| 3 | Customer app screens | Done |
| 4 | Rider app screens | Done |
| 5 | Portal page | Done |

## What it does not touch

Rides have their own module (`apps/api/src/rides/`), their own tables and their own routes under `/api/live/rides`. Shop orders, delivery quotes, the delivery tariff (`PricingRule`), dispatch (`logistics/dispatch.ts`) and the cash-ledger rules are unchanged.

A ride is stored as a real order with no shop part, so that the cash ledger, the Rider's route, the live position, the chat, the reviews and support requests work for it as they are. To keep it out of everything that is about goods, the code that lists or changes shop orders skips an order that has a ride:

| Where | What a ride is to it |
|---|---|
| `GET /api/live/customer/orders`, `GET /api/live/rider/orders`, `GET /api/orders`, `GET /api/orders/:id` | Not listed, not found |
| Shop-order cancel, receipt, delivery and cancellation requests (`cod/live-cod.ts`, `commerce/orders.ts`) | 404: a ride has its own steps |
| A customer's open-order limit (`LIVE_COD_MAX_OPEN_ORDERS`) | Not counted; a customer has at most one open ride instead |
| Referrals | A ride is never a "first order" and never decides a reward |
| Region overview and metrics: orders placed, delivered, cancelled, customers | Not counted. The commission accrued on rides **is** counted, because it is money owed to the platform. |
| Shop dispatch | Never sees a ride (no `DispatchJob`). A Rider on a ride is refused for shop orders until it ends. |

The audit actions are `RIDE_REQUESTED`, `RIDE_ACCEPTED`, `RIDE_STARTED`, `RIDE_COMPLETED`, `RIDE_RELEASED`, `RIDE_STAFF_OFFER` and `RIDE_CANCELLED`. A ride never writes `LIVE_ORDER_DELIVERED`, so delivery counts and Rider delivery performance do not include rides.

## Turning it on

| Step | Where |
|---|---|
| The region is a real-order region with its money rules | `LIVE_COD_REGIONS` and the four `LIVE_COD_*` rules ([LIVE_COD.md](LIVE_COD.md)) |
| The region is listed for rides | `LIVE_RIDE_REGIONS` (empty by default) |
| A road provider answers | `ROUTES_PROVIDER` ([ROUTING.md](ROUTING.md)). There is no straight-line fare. |
| The vehicle has limits in the region | The existing vehicle policy (quote lifetime, position age, staff offer lifetime, search circle) |
| The vehicle has a ride tariff | `POST /api/admin/regions/:id/vehicles/:vehicle/ride-tariffs` |
| Rides are offered to Riders | `LOGISTICS_DISPATCH_ENABLED=true`, and `DISPATCH_WORKER_ENABLED=true` for the search round (the same two switches as shop orders) |

The API refuses to start in staging or production when a region in `LIVE_RIDE_REGIONS` is not in `LIVE_COD_REGIONS`. While any step is missing, ride routes answer 503, and the customer app says, when «مشوار شخصي» is pressed, that rides do not work in the area yet.

Two more settings are owner decisions with no default (D18):

| Setting | Unset | Set |
|---|---|---|
| `LIVE_RIDE_PICKUP_WAIT_MINUTES` (1–60) | A Rider cannot close a ride as "the customer did not come"; only the customer or staff cancel | After waiting that long at the pickup point, the Rider may |
| `LIVE_RIDE_SEARCH_MINUTES` (1–120) | A ride keeps searching and staff are asked to step in | A ride that searched that long is cancelled by the system |

## Fare

`fare = max(minimum, base + started kilometres × per kilometre)`, in whole piasters. The platform's commission is `fare × commissionBps / 10000`, rounded down. It is the same arithmetic as a delivery fee with one pickup (`logistics/tariff-math.ts`), with numbers from the separate `RideTariff` table.

- A tariff is versioned per region and vehicle and can never be edited; a change is a new version.
- A vehicle without a ride tariff offers no rides. There are no default numbers: the owner sets them (D18).
- `LIVE_COD_MAX_ORDER_PIASTERS` caps a fare, because the customer owes it to the Rider in cash.

## The trip before it is asked for

`POST /api/live/rides/plan` (customer; a read, sent as a POST so that the two places are never part of an address):

```json
{ "regionId": "…", "pickupLat": 0, "pickupLng": 0, "destinationLat": 0, "destinationLng": 0 }
```

- The answer is everything the customer's page shows: `line`, the road as `[lng, lat]` points, and `vehicles`, each vehicle open here with its suggested fare, its lowest and highest price, distance and time, in the apps' order.
- Nothing is stored, no Rider is told, and no fare is held: the one that counts is the quote below. The commission is never in it.
- It is refused as a quote is: outside the boundary, the same place twice, above the cash limit (409), and while rides are closed, paused, without a fare or without a road answer (503). A vehicle the road provider has no answer for is left out; without a line `line` is null and the fares stand.
- One customer may ask ten times a minute. Where the road provider charges for a line, six of those carry one ([ROUTING.md](ROUTING.md)).
- The line needs `ROUTE_GEOMETRY_ENABLED=true`. Without it the app joins the two places with a dashed line.

## Fare quote

The app makes it when the customer presses the button that asks for the ride. `POST /api/live/rides/quotes` (customer, `Idempotency-Key`):

```json
{ "regionId": "…", "vehicleType": "MOTORCYCLE", "pickupText": "…", "pickupLat": 0, "pickupLng": 0,
  "destinationText": "…", "destinationLat": 0, "destinationLng": 0, "locationConsent": true }
```

- Both points must be inside the region's boundary.
- The distance and time come from the road provider. If it does not answer, the answer is 503.
- The quote is stored (`RideQuote`), cannot change, and expires after the shorter of the vehicle policy's quote and route lifetimes.
- The answer carries the suggested fare, the lowest and highest price the customer may offer (`minFarePiasters`, `maxFarePiasters`), distance, time and expiry. It never carries the commission.
- One customer may ask ten times a minute.

`GET /api/live/rides/regions/:id/status` tells the apps whether rides are open in a region and for which vehicles. It never fails for a closed region.

## The ride

```
SEARCHING → ASSIGNED → ARRIVED → STARTED → COMPLETED        any open stage → CANCELLED
```

| Step | Who | Route | Rule |
|---|---|---|---|
| Ask | Customer | `POST /api/live/rides` `{ quoteId, farePiasters? }` | The price the customer offers, inside the limits below; without one (apps before the bargain) the suggested fare, fixed. The quote must be the customer's own, unused, unexpired and real. One open ride per customer. |
| Follow | Customer | `GET /api/live/rides/active`, `GET /api/live/rides/:id`, `GET /api/live/rides` | Stage, fare, the Rider's name and vehicle, their position (about 11 m, only while fresh), the planned arrival, and while searching the Riders' prices. Polled every 5 seconds. |
| See the road | Customer | `GET /api/live/rides/:id/line` | `{ line }`: the road still ahead as `[lng, lat]` points, from the Rider to the pickup and then to the destination; the whole trip once it ended. From the same rounded place of the Rider that the customer is shown. Null while searching, without a fresh position, and without `ROUTE_GEOMETRY_ENABLED=true`. Only the map uses it. |
| See offers | Rider | `GET /api/live/rides/rider` | The two points, the road distance, what the customer pays now, how high this Rider may ask and what they asked. Nothing about the customer. |
| Ask for a higher price | Rider | `POST /api/live/rides/offers/:id/propose` `{ farePiasters }` | Above the customer's price and inside the limits. A new price replaces the old one. Nothing is agreed yet. |
| Take a Rider's price | Customer | `POST /api/live/rides/:id/offers/:offerId/choose` `{ farePiasters }` | Exactly the price the customer saw, or 409. The ride is that Rider's at once. |
| Raise the price | Customer | `POST /api/live/rides/:id/fare` `{ farePiasters }` | While searching, upwards only, inside the limits. Riders who said no are asked again. |
| Accept or refuse | Rider | `POST /api/live/rides/offers/:id/accept`, `…/reject` | The first Rider to accept gets it. The route is timed on real roads or the accept is refused. Accepting again by the Rider who has the ride answers the same as the first time. |
| Arrived | Rider | `POST /api/live/rides/:id/arrived` | |
| Start | Rider | `POST /api/live/rides/:id/start` | When the customer is in (owner, 31 December 2026: no code). The customer is told, and contacts support if they are not in the ride. A `code` from an older Rider app is accepted and not looked at. |
| End | Rider | `POST /api/live/rides/:id/complete` `{ farePiasters }` | Exactly the agreed fare. Writes the cash rows below. |
| Give back | Rider | `POST /api/live/rides/:id/release` `{ reason }` | Before the trip starts. The ride searches again and is never offered to that Rider again. |
| No-show | Rider | `POST /api/live/rides/:id/no-show` | Only with `LIVE_RIDE_PICKUP_WAIT_MINUTES`, after that wait. |
| Cancel | Customer | `POST /api/live/rides/:id/cancel` | Free, before the trip starts. After that the customer asks support. |
| Staff | Region admin (support may read) | `GET /api/admin/regions/:id/rides`, `GET /api/admin/rides/:id`, `POST /api/admin/rides/:id/offers`, `POST /api/admin/rides/:id/cancel`, `POST /api/admin/regions/:id/rides/tick` | Staff can offer a searching ride to one Rider (who must still accept), cancel at any open stage with a reason, and run a search round now. |

Every write takes an `Idempotency-Key`; a repeated request returns the first answer and changes nothing.

### Agreeing on the price

Owner, 31 December 2026. The bargain is about the price only, before the ride, and nobody writes to anybody.

1. The customer sees the suggested fare and may offer from 20% below it to 50% above it (`rideFareLimits`; a fare of 25.00 can be 20.00 to 37.50). The region's cash limit caps the top.
2. A Rider who takes the customer's price has the ride at once. A Rider may ask for a higher one instead; the ride keeps searching.
3. The customer sees up to ten prices of Riders who are still free, the cheapest first: first name, vehicle, rating, road time to the pickup, price. Choosing one gives that Rider the ride at that price. Meanwhile any other Rider may still take the customer's own price; the first of the two wins.
4. The customer may raise their price while nobody has the ride.
5. Then the price is fixed. The commission is the tariff's rate of the agreed price. If the Rider gives the ride back, the search starts again at the price the customer asked for.

A person may send twelve prices a minute. A ride asked for by an app from before the bargain (`askedPiasters` null) keeps the suggested fare, and Riders cannot propose a price that nobody would see.

### Who is asked

A ride is offered only to a Rider of the same region and vehicle who is active, online, has a fresh position, is not behind on commission, and carries nothing: no order, no «اطلب أي حاجة» request, no other ride, no goods waiting to go back to a shop. It holds the other way round too: a Rider on a ride cannot take a request ("Finish the ride you are on first").

1. Nearest first, in a circle around the customer's pickup point that grows every second (owner, 16 December 2026): the same four settings as shop orders, from the vehicle policy of the ride's region and vehicle (`searchStartMeters` 1000, `searchStepMeters` 1000, `searchStepSeconds` 1, `searchMaxMeters` 15000 by default; `apps/api/src/logistics/search-radius.ts`). Every free Rider inside the circle is asked at once, ranked by road time; nobody is asked twice.
2. The offer waits for an answer: it does not run out (set about ten years ahead). It ends when a Rider accepts, the Rider says no (asked again only if the customer raises the price), the ride is cancelled, or it is given to someone else. Staff's own offer keeps the policy's offer lifetime (`offerTtlSeconds`).
3. The first acceptance wins; the others' offers close and they get `RIDE_OFFER_TAKEN` («المشوار ده اتقبل من مندوب تاني»); a Rider who presses accept afterwards gets `409 Another Rider already took this order`.
4. After ten minutes without an acceptance the ride is marked for staff (`searchRound` 3, «محتاجة تدخل», `STAFF_NEEDED`) and the search goes on: Riders who come online or into the circle are still asked. Staff pressing «دوّر على مندوبين دلوقتي» with nobody holding an offer marks it at once.

A one-second loop (`RideService.ringTick`, its own advisory lock) looks only at rides whose circle still grows and only at the Riders newly inside it; the 5-second round looks at the whole circle. `searchStartedAt` decides the circle, so a restarted API continues. There is no WebSocket: the Rider app reads its offers every few seconds and push brings `RIDE_OFFER` when it is closed.

### What PostgreSQL enforces

- One open ride per customer, one ride in hand per Rider, one open offer of a ride per Rider (partial unique indexes).
- The two points of a ride never change. Its fare moves only while it searches, or on the step into or out of searching, and only between 80% and 150% of the quoted fare with the commission of that fare (`ride_fare_allowed`). The ride and its order always carry the same two amounts; a finished ride never changes; stages only move as drawn above; every change raises the version by one (`protect_ride`).
- A ride's order keeps its customer, region and destination, its fare and commission move only with the ride's, and it never gets goods (`protect_ride_order`).
- A ride can only be made for a real order of the same customer with an allowed fare and no shop part (`ride_insert_valid`).
- The ride history (`RideEvent`) is append-only.

## Money

Ending a trip writes, in one transaction, the same two cash-ledger rows a delivery fee writes ([LEDGER.md](LEDGER.md)):

| Row | Amount | Parties |
|---|---|---|
| `CUSTOMER_FEE_COLLECTION` | The fare | Rider, order, customer |
| `RIDER_COMMISSION_ACCRUAL` | The commission (if above zero) | Rider, order |

The Rider keeps the fare and owes the commission, which appears in their statement, in the commission due date rule and in the finance pages exactly like a delivery's. A cancellation writes no row at any stage. There is no cancellation fee and no waiting fee: both are owner decisions (D18) and need new ledger rules first.

## Notices

Written in-app, and pushed when push is on: to the customer when a Rider proposed a price, accepted, arrived, started, finished, gave the ride back or the ride was cancelled; to a Rider when a ride is offered to them, the customer took their price or their ride was cancelled.

## Customer app

`apps/customer/lib/customer_ride.dart`, with the client in `packages/tayarak_api/lib/rides.dart`.

| Screen | What the customer does |
|---|---|
| Home tile «مشوار شخصي» | Always on the home. A guest is asked to sign in, and a customer without an area to choose it. The area is the cart's, or the one kept on the phone after an order emptied the cart. Where rides are closed a sheet says so; a read that failed says so too and offers another try. Where they are open the request opens; an open ride opens instead, also while new requests are paused. |
| Ask for a ride | `apps/customer/lib/ride_request.dart`, after the owner's picture of 1 January 2027: the map on the whole screen with one sheet over its foot. **«رايح فين؟»**: the pickup is where the phone is, unless the customer chooses another point; the destination is one press on a place they rode to before or a saved address (with the time of an earlier ride between the two, when there was one), or any point. With both set the map shows the road and the time. **«تحب تروح بإيه؟»**: each vehicle with its time and price, the motorcycle chosen first. «+» and «−» in the chosen row move its price between the service's limits; a number is never typed. A vehicle with no Rider online says so. «اطلب موتوسيكل» asks for the ride. Two points less than 20 metres apart are refused on the page, in words that say so. Back from the second question is the first. The sheet folds to its title and button when it is pulled down. |
| Choose a point | `apps/customer/lib/ride_place.dart`. «على فين؟» opens a list with one field: the customer writes the address, and the places with that name show while they write, with what each is and how far it is ([PLACES.md](PLACES.md)). Before anything is written it offers the map, the phone's position, the saved addresses and the places of earlier rides. A saved address or an earlier place needs one press. A place that was found goes on the map first, because the pin of a street stands on its middle. A name nobody knows stays in the customer's own words, and they mark the place. On the map a tap moves the pin, which is then called by what it stands on (a street within 60 metres, a place within 30), or by nothing. «من فين؟» opens the map at once when a pickup is set. A rough position of the phone says how far off it may be, and a place in another town is said before anything is priced. Words for the Rider are optional; a place without a name or words reads as marked on the map. |
| Your ride | `apps/customer/lib/ride_follow.dart`, after the approved pictures of 1 January 2027: the map on the whole screen with one sheet over its foot, for every stage. Searching: how long it has been, the customer's price with «+» and «−», and each Rider's price with one button. Coming, arrived and on the way: when they are expected, marked as an estimate, the road ahead on the map, and the Rider with chat and help. Done: the fare that was paid and the stars for the Rider. «إلغاء المشوار» is red and stands at the end while cancelling is allowed; the number and the date of the ride are not shown (owner, 1 January 2027). Read at the moment something changes or the Rider moves ([LIVE_SIGNALS.md](LIVE_SIGNALS.md)), and every 5 seconds while the open line is not there. A position that is not fresh turns grey and says so. A cancelled ride says who cancelled and that nothing is charged. |
| Bar on the home | While a ride is in hand the home says what is happening («المندوب وصل ومستنيك») and opens it. It is read when the ride changes (every 20 seconds without the open line) and on the way back from any page, so it goes when the ride is over. |
| My rides | In «طلباتي» under «المشاوير» once the customer has taken a ride: the last 30, newest first. |

Rules the screens keep:

- The two places go to the service while the customer still chooses, for the road and the fares, without words. Riders see them only after the button that asks for the ride; the line under it says so, and that press is the agreement the quote records (`locationConsent`). No fare, time or road is ever computed on the phone.
- The phone's position is read once when the page opens (Android asks the customer the first time), and again only when they press the round button. Refused, switched off or in another town, the page says nothing and the customer chooses the point. To the Rider it is a place marked on the map, not «مكانك الحالي».
- A fare that is not the one on the screen any more is shown, never sent. A price the customer set themselves is sent as long as it is inside the new limits.
- A ride request keeps its idempotency key, so a lost answer never asks for two rides. If the service refuses it because a ride is already open, that ride is shown.
- A position, a price or an arrival time that the service no longer sends is removed from the screen. When the ride is no longer the customer's (signed out, another account), nothing of it stays visible.
- Polling stops when the ride ends, the screen closes or the session changes.
- A ride notice opens the ride; an older app version shows it without an action.
- Arabic (right to left) and English (left to right), text up to twice the normal size, and 48 dp tap targets are checked by the tour and accessibility tests.

## Rider app

`apps/rider/lib/rider_ride.dart`, shown on the Rider's "الطلبات" page above the shop-order offers.

| Part | What the Rider sees and does |
|---|---|
| Ride offer | «مشوار شخصي», «مستني ردك» (or the time left of a staff offer), one amount: the cash they take from the customer, how far the pickup point is, the ride's length and both places. No share or commission (owner, 31 December 2026: those are in «فلوسي» only). No name or phone. With a basemap, a small still map shows both points and where the Rider is. Accept at the customer's price, propose a higher one, or decline; a proposed price shows that it waits and can be changed; an expired offer cannot be pressed. |
| Ride in hand | One step at a time with one big button: go to the pickup point → "I reached the pickup point" → "Start the ride" (which rests for two seconds after the arrival, so a second tap cannot start the trip) → "We arrived • I got <fare>", which first asks to confirm the cash. The customer's name, both places and the cash to take; chat when it is on. With a basemap the ride opens by itself on the same full-screen map as a shop order, and a notice about it leads there: the way to the pickup point and on to the destination, the Rider's own place, «وجّهني», and the steps on the sheet at the foot. The Rider can go back to the list and open the map again with «افتح الخريطة». |
| Give back | "I cannot do this ride", before the trip starts, with a reason. |
| No-show | Only when the owner set `LIVE_RIDE_PICKUP_WAIT_MINUTES`: disabled with the time it becomes possible, then enabled, with a confirmation. |
| My rides | In "فلوسي": the last 30 finished and cancelled rides with the cash of each. The commission is in the statement. |

While a ride is in hand the shop-order trip buttons are hidden, because a ride has no shop to pay and no goods to hand over. Each step keeps its idempotency key until it succeeds; a refused step (for example the customer cancelled) reloads the page and says why. A failure of the rides answer never hides the rest of the page.

## Portal

`/rides` («المشاوير»), for region admins; support staff may read it.

- **Rides**: counts (searching, needing staff, with a Rider), a filter (open, searching, finished, cancelled), one card per ride with both places, the fare, the Rider's share and the commission, and what is happening in one line. "Details and history" shows every offer (who, state, distance to the pickup) and every step with its time.
- **Actions** (admins only): offer a searching ride to one free Rider of the same vehicle (they must accept), cancel any open ride with a reason (after the trip started the page says no money is recorded or returned there), and search for Riders now.
- **Ride fare**: per vehicle, the current version, a new version with a reason, examples at 2, 5 and 12 km while typing, and older versions. Says when rides are closed in the region.
- Warnings when the region is closed for rides or dispatch is off.

## Turning it on for a test, step by step

1. A test server only: the owner's word is enough (given on 24 December 2026). For the public, the owner and counsel decide D18 first.
2. The region is a real-order region (`LIVE_COD_REGIONS` and its four rules), has a road provider and a vehicle policy.
3. An admin sets a ride fare for each vehicle in «المشاوير» → «أجرة المشاوير».
4. `LIVE_RIDE_REGIONS=<region id>`, `LOGISTICS_DISPATCH_ENABLED=true`, `DISPATCH_WORKER_ENABLED=true`; optionally `LIVE_RIDE_PICKUP_WAIT_MINUTES` and `LIVE_RIDE_SEARCH_MINUTES`. Then `$compose up -d api worker` ([runbooks/README.md](runbooks/README.md)): a restart keeps the old settings, and a worker without them never widens the search for a Rider.
5. The customer's «مشوار شخصي» tile opens the request; Riders see ride offers on their trip page.

**To close rides again**, a super admin opens «المناطق والخدمات» (`/regions`), chooses the region and turns «مشوار شخصي» off, with the reason ([REGION_ROLLOUT.md](REGION_ROLLOUT.md)): no new ride starts within five seconds, and rides in progress end as usual. Do not empty `LIVE_RIDE_REGIONS` while a ride is open: its Rider can then not record the arrival, the start or the fare.

## Tests

`apps/api/test/rides-quote.test.mjs` runs against a real PostgreSQL test database: closed by default, start-up checks, tariff permissions and immutability, the fare arithmetic, replays, input validation, the region boundary, a paused or inactive region, the cash limit, a failing road provider, the rate limit, and the plan of a trip (every vehicle, the line, a vehicle or a line without an answer, and that nothing is stored).

`apps/api/test/rides.test.mjs` (30 tests, same database): closed by default; the ride's order and what the answer hides; one open ride per customer under a race; a used, expired or foreign fare; nearest first in a growing circle, staff after ten minutes while the search goes on; a restarted service continues and offers never run out; Riders who must not be asked; two Riders accepting at once; the Rider's route and the customer's view; the start without a code, also from older apps; the bargain (limits, prices, choosing, raising, a race between an acceptance and a choice); the exact fare and the two ledger rows; replays of every step; cancelling by the customer, the Rider (no-show), staff and the system; a Rider giving the ride back; permissions for every role; rides absent from shop-order lists, counts, metrics and referrals; a region closed mid-ride; the worker round and the purge of unused fares.

Customer app: `packages/tayarak_api/test/ride_price_test.dart` (the price control), `packages/tayarak_api/test/rides_test.dart` (what the client sends and how it reads answers, including malformed ones), `apps/customer/test/ride_request_test.dart` (the two questions, what is sent and when, prices, a fare that changed, a lost answer, refusals, places to choose, the phone's position, the map and its sheet, five screen sizes in both languages), `apps/customer/test/ride_place_test.dart` (writing an address, what is found and what is not, the pin and its name, one press for a known place, going back, an older service), `apps/customer/test/ride_follow_test.dart` (the map and the sheet in every stage and size, prices, the road, stars), `apps/customer/test/customer_ride_test.dart` (every stage, cancelling, a lost connection, a ride that is no longer the customer's, my rides, the home tile for a guest, a customer without an area, an emptied cart, a failed read, a closed, a paused and an open region, and English), plus the ride screens in the accessibility and tour tests. The API test also checks that the Rider of a finished ride can be rated with the ordinary reviews.

Rider app: `apps/rider/test/rider_ride_test.dart` (an offer and what it hides, accept, decline, a taken and an expired offer, the four steps with the exact fare and one key per step, another price and a refused one, giving back with a reason, the no-show rule, a failing rides answer, the history totals, text at twice the size on a narrow phone, and English).

Portal: `apps/admin/test/rides.test.mjs` (6 tests: strict reading of the list, a ride's history and the tariffs; the one-line summaries; the tariff form; the fare examples compared with the server's pricing for one pickup).
