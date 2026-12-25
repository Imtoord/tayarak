# Order tracking for the customer (TRACK-01)

The customer follows the Rider carrying their order on the order screen ("تابع المندوب"). This page says how it works, what it shows and to whom, and what is not built.

## Path

1. **Rider position**
   - The Rider's phone sends its position with `POST /api/rider/location`.
   - It sends only while the Rider is online and has given location consent (`apps/rider/lib/device_position.dart`): on the move at most every 5 s with work in hand and every 15 s without, and every 30 s while standing still (under 25 m).
   - One position at a time: none goes out while another is on its way, and one that got no answer in 12 seconds is ended on the phone as well, so an older place never arrives after a newer one.
   - The server keeps only the newest position on the Rider row: no history, no stored receipts.
2. **Customer request**
   - The customer's app asks `GET /api/orders/:id/tracking` (`apps/api/src/logistics/order-tracking.ts`).
3. **Customer screen**
   - A shop order: the order's own page (`apps/customer/lib/order_tracking.dart`). A parcel and «اطلب أي حاجة»: `OrderTrackingScreen` (`packages/tayarak_api/lib/tracking_screen.dart`), which always shows a text timeline too. A personal ride: its page (`apps/customer/lib/customer_ride.dart`), which reads the ride itself (PERSONAL_RIDE.md).
   - They show a map when the build has a basemap (MAPS.md). All of them use the same map (`FollowMap`) and the same way of reading (`FollowReads`), both in `tracking_screen.dart`.

## The Rider's side (phase 4)

`apps/rider/lib/device_position.dart`:
- **When it stops:** the GPS is switched off, or the position stream fails or ends.
  - Sharing then stops and the screen says at once that no position is being sent, with "ابعت موقعي" to start again.
  - Before this, the error was swallowed, and the app still showed the Rider as online and receiving offers.
- **The precise place is needed.** A phone that allows only an approximate one is asked once more when the Rider presses the button; if it stays approximate, sharing does not start and the screen names «الموقع الدقيق» and where to switch it on. Sharing that starts by itself never asks: the notice gives the reason.
- **A rough reading is not a move.** A reading that may be more than 60 m wrong, is worse than the last good one and lies no farther away than it may be wrong leaves the arrow and the customer's marker where they are. The last good place is sent at the usual times, for two minutes at most; after that the rough reading counts, because an old place is untrue too.
- **Stale warning:** if no position has reached the service for two minutes while sharing runs (or none at all since it started), the screen warns the Rider before dispatch stops offering. A mocked position is said at once.
- **Online with the app:** a Rider who opens the app comes to work, so the app takes them online by itself, after our own words about the place and Android's permission. When the phone's location is off, Android's own question to switch it on comes too. A Rider who says no is not asked again until the app is opened again; «ابدأ الشغل» on «الطلبات» starts then. «استقبال الطلبات» on «حسابي» switches the reception off, and it stays off until they start it or open the app again.
- **How often it sends:** with work in hand at most every 5 s when the Rider moved 25 m or more since the last one sent, without work every 15 s, and every 30 s while they stand still, so the customer sees a move and a stop soon after it happens. One position at a time: while one is on its way no other goes out, so an older place never arrives after a newer one. Android gives a reading about every 5 s; while the trip's map is on screen the app asks for one every 2 s, measured at that moment and not one Android already had. Each of these single readings ends by itself after 5 s, on the phone too, and none begins after the Rider stopped receiving.
- **The Rider's own map:** the blue arrow is this phone's newest reading, turned the way the phone is going, and on the drawn road when the reading is within 30 m of it. It stays on the phone and needs no answer from the service. Without a new reading for 15 s the arrow stays at the last place, turns grey, and the map says that the GPS is weak. Mocked positions are refused, as before.
- **How the map goes with the Rider** (`apps/rider/lib/rider_map.dart`): a trip opens close to the Rider (at least zoom 16) and the map glides along with the arrow, as long as two readings are apart, so neither of them stops in between. Three round buttons:
  - **Whole screen:** the map takes the whole screen, without the step under it and the tabs. The same button, the phone's back button and coming within 120 m of the next stop bring the step back.
  - **Direction:** the map turns so that the Rider's way is up, with more room ahead of the arrow. The same button puts north up again. Fingers never turn the map.
  - **The whole way:** every stop and the Rider in view; the map then moves only when the Rider has left what it shows. The same button goes back to the Rider.

  A drag with one finger stops the map until a button is pressed; a zoom does not. A new order, a finished step and a trip opened from the list start with the Rider again.
- **The screen stays on** while the trip's map is open, and only then.
- **Not being sent is said there too:** the sheet of the trip shows the same notice as the list, with «ابعت موقعي». Switching the reception off with an order in hand says first that the customer and the map will not see the Rider.
- **The road on that map** (`packages/tayarak_api/lib/map/road_ahead.dart`): it starts at the arrow, and the part already driven goes away as the Rider moves. When the phone is more than 60 m from the drawn road, the app asks for a new one as soon as the service has the new place. A read without a road (the place is old, or the road server is away) keeps the last one drawn while its stops are the same; a frozen trip shows none.
- **The sheet under it** closes with its handle for a bigger map, and opens by itself within 120 m of the next stop, once for each stop.
- **Tests:** a stand-in position source (`PositionSource`, used only in tests; the app uses Android's GPS) checks start refusals, the throttle, mocked positions, GPS switched off, stream failure, and a stop by the Rider not being reported as a loss.

### In the background (QA 1.0.0 B3)

- **While online:** positions come from Geolocator's Android foreground service (`foregroundNotificationConfig`, `setOngoing`), declared with `FOREGROUND_SERVICE` and `FOREGROUND_SERVICE_LOCATION` in the Rider manifest. The Rider sees a notification («طيارك المندوب • بتستقبل عروض») the whole time, and positions keep flowing while the app is in the background as long as Android keeps the app process alive. No background-location permission (`ACCESS_BACKGROUND_LOCATION`) is asked for or needed for this.
- **Back in front:** if Android stopped sharing meanwhile (the app was closed, the stream ended), the app reads the Rider's state at once and, while they are online on the service, restarts sharing **without** Android's permission prompt (`start(ask: false)`; once per return). If sharing is still running it sends one position at once (`sendNow`, past the 30-second throttle). The same restart runs once after a cold start of a Rider who is still online.
- **When it cannot restart** (permission withdrawn, GPS off): the notice «الاستقبال شغّال بس موقعك مش بيتبعت…» and «ابعت موقعي» stay, as before.
- **Not guaranteed:** Android may still kill the app or stop the service (battery savers, some manufacturers' task killers, the Rider swiping the app away, notification permission refused on Android 13+ hides the notification). Nothing restarts sharing while the app stays closed; it resumes when the Rider opens the app again. Not checked on a phone: the QA emulator saw the stop, and the fix is covered by widget tests with a stand-in position source only (`apps/rider/test/qa_1_0_0_test.dart`).

## How the customer's app hears of a change

The open line (`packages/tayarak_api/lib/live_signals.dart`) tells the app at once that something changed or that a Rider moved. It never says what: the app reads that through the ordinary routes, with their own checks. The app opens one line for itself (`apps/customer/lib/main.dart`), only while it is in front and somebody is signed in.

`FollowReads` decides when a page that follows a Rider reads:

| | With the open line | Without it |
|---|---|---|
| Something changed | at once: the order and the Rider's place | with the next poll |
| The Rider moved | at once, only the place, at most every 3 s | with the next poll |
| By itself | every 30 s, because nobody tells that a place became too old | every `pollAfterSeconds`: 10 s for an order, 5 s for a ride |

- **One read at a time.** A signal that comes during a read asks for one more after it.
- **Limit:** each customer may make 30 tracking requests a minute (`track:order`); the 31st is answered with 429. One step in 3 s and one poll in 30 s stay under it.
- **It also reads at once** when the customer comes back to the app, and on the order's page when a page that covered it closes.
- **It stops** when the order ends, the session changes, the screen closes, or the service answers 401, 403 or 404.
- **After a failure:** again after 5 s without a network, after 15 s when the service answered with an error.
- **The other pages** (home, «طلباتي», a parcel, a request) read at once on a change and every 2 minutes by themselves while the line is open (`packages/tayarak_api/lib/keep_fresh.dart`). They do not read when a Rider moves.

**When no answer comes**
- The last answer stays, and the minutes to the arrival go on. After 30 s the order's page says so with its age («مفيش اتصال بالإنترنت. آخر تحديث من …»); the other pages say it at once.
- After two minutes the Rider and the arrival are taken off: an old place is not shown as if it were still true.
- A refusal (401, 403, 404) takes them off at once.
- On a ride, a line under the map says when the place of the Rider is not known, and how long ago it was.

## The customer's map

- **The Rider glides** for as long as the readings are apart (1.5 to 10 s, `packages/tayarak_api/lib/map/moving_marker.dart`), so they move on steadily and are seen a little later. The way ends at the last real reading, never past it. A change under 20 m is not shown as a move: the answer is rounded to about 11 m, and a phone standing still reads a few metres here and there. Over 500 m, and with the system's reduced motion, they are simply shown where they are.
- **The dashed line** of an order starts at the Rider as seen at that moment and goes through the shops still to visit to the door. It is not the road. A shop that is behind the Rider is off the line and off the map; while there is no Rider yet the order's own shops show.
- **The view** holds the Rider and what is still ahead. On a ride that is the pickup until it starts, and the destination after that. It moves when one of them is outside it, or when everything fits at least one zoom level closer, so it comes closer with the Rider but not with every reading.
- **The customer's own view** is kept once they moved the map. It follows again when a Rider who was in that view leaves it, when a ride goes to its next stage, or with the round button that brings the map back to the Rider.
- **Whole screen:** a round button makes the map fill the screen; the same button and the phone's back button end that, and only then does the back button leave the page. The page goes on reading meanwhile.
- **Fingers:** two fingers zoom and move the map, and the place between them stays there. One finger moves it too, except on the order's page, where it scrolls the page; on the whole screen it always moves the map. North is always up.
- **The Rider's pin** shows the vehicle they ride.
- **The minutes to arrival** are counted with the service's clock. A ride whose time has just passed still says one minute.

## Who sees what

**Access**
- Only an active customer can ask, and only for their own order.
- Another customer, an unknown order or a malformed order id gets 404.
- Staff, merchants and Riders get 403. Staff already have the Rider route view.

**State and position by order status**

| Order status | `state` | Position returned |
|---|---|---|
| Draft or waiting for confirmation, or no Rider assigned yet | `WAITING_FOR_RIDER` | none |
| Confirmed, picking up or out for delivery, with an active assignment and a fresh position | `ON_THE_WAY` | the Rider's newest position, rounded to 4 decimals (about 11 m), with the time it was taken |
| Same, but the position is older than the region's `locationMaxAgeSeconds`, the Rider is offline or has withdrawn consent | `LOCATION_STALE` | none. `lastLocationAt` says when, and is empty once consent is withdrawn |
| Open cancellation request or dispute, frozen route, or a route that no longer holds this order | `PAUSED` | none |
| Delivered or cancelled | `ENDED` | none |

**Route privacy**
- A Rider can carry several orders on one route.
- The answer holds only this order's own pickups (shop name and point) and the customer's own destination.
- It never includes other customers' orders, addresses, shops, or the Rider's identity.
- `stopsBeforeYou` gives only how many stops for other orders come before this customer's door.
- No route geometry is returned. The road line runs through other customers' stops, so drawing it would reveal them.

## Order anything requests

The customer follows the Rider holding an "اطلب أي حاجة" request from the request screen ("تابع المندوب"), with the same screen (`OrderTrackingScreen(anything: true)`) and the same rules. The request is not an `Order` row and has no dispatch route: the Rider holds it directly.

- **Request:** `GET /api/anything/orders/:id/tracking` (`OrderTracking.readAnything`). Same answer shape, with `kind: "ANYTHING"` and `mode: "LIVE"`.
- **Access:** only the request's active customer. Another customer, an unknown id or an expired quote get 404; staff, merchants and Riders get 403. The same 30-a-minute budget (`track:order`) covers orders and requests together.
- **States:**

| Request status | `state` | Position returned |
|---|---|---|
| Quoted or open (no Rider yet) | `WAITING_FOR_RIDER` | none |
| Accepted or purchased, fresh position | `ON_THE_WAY` | rounded to 4 decimals, with its time |
| Same, old position, Rider offline or consent withdrawn | `LOCATION_STALE` | none; `lastLocationAt` as above |
| Rider account switched off, or a cancellation the customer asked for after the purchase is still open with support | `PAUSED` | none |
| Delivered, disputed after delivery, or cancelled | `ENDED` | none |

- **Stops:** the shop pin (with the name the customer wrote, or "المحل") while the request is accepted and the shop was pinned; nothing once the goods are bought. The destination is the customer's own. `stopsBeforeYou` is always null.
- **Arrival:** `LIVE` only (Rider → shop before the purchase → door, through the same cache and a per-request budget of 6 road requests a minute). There is no plan, so no `PLANNED`. While the Rider also carries shop orders the remaining stops are not known to this request, so no estimate is given (`UNKNOWN`) rather than a wrong one.
- **No Rider photo** is asked for on a request (that service exists for orders only).

## Arrival estimate (ETA-01)

The answer's `etaState` says which estimate it is. All of them are computed on the server only.

**`LIVE` (`basis: LIVE_ROUTE`)** — while the Rider's position is fresh.
- The server asks the road provider for the remaining legs: from the Rider, through the stops still ahead on the route, to this customer's door. That is OSRM in production, and a stand-in in tests.
- At a pickup it waits until the shop's ready time if that is later. `computedAt` says when this was worked out.
- One road request serves every poll for a minute, until the Rider moves about 100 m or the route changes. Each route also has a budget of 6 road requests a minute, so many customers polling cannot multiply requests.

**`PLANNED` (`basis: ROUTE_PLAN`)** — when the position is stale, or the road provider fails or refuses the vehicle (for example a motorcycle on the car graph before approval, ROUTING.md).
- Shows the arrival from the route plan made at assignment. `plannedAt` says when that was.

**`UNKNOWN`** — when neither estimate exists or the time has passed.

**Limits, for every estimate:**
- There is no live traffic and no handover time, and nothing is guessed when the provider fails.
- The price never changes.
- The app says "not a promise", and names which estimate it is.

**Still open:** a separate handover-time allowance per stop, and recalculating when stops change mid-route. The second is covered today because the route version is part of the cache key.

## Tests

| Check | Command | Covers |
|---|---|---|
| API | `node --test test/order-tracking.test.mjs` | each state; a stranger, staff and the Rider are refused; a route shared by two orders leaks nothing of the other order; rounding; old position hidden; consent withdrawn; cancellation request; delivery; rate limit |
| API, order anything | `node --test test/anything-tracking-reviews.test.mjs` | waiting, stranger 404, staff and Rider 403, rounding, shop shown until purchase then gone, live arrival, stale and consent withdrawn, paused while a cancellation after purchase is open, ended at delivery and dispute, no estimate while the Rider also carries shop orders, shared rate limit |
| Shared package | `flutter test test/tracking_test.dart` in `packages/tayarak_api` | answer parsing; when it reads with and without the open line; one read at a time; the 3 s between steps; retries; two minutes without an answer; the glide; the view, its two buttons and the whole screen; English |
| Customer app | `flutter test test/tracking_map_test.dart test/customer_ride_test.dart` in `apps/customer` | the order's and the ride's map: pins clear of the page, dashed line, coming closer, own view, whole screen, message without a network, signals |

All positions are synthetic. No real device, GPS or road trip was used.

## Not done

- No live route line for the customer. That needs a per-customer geometry from the Rider's position to this order's next stop only, built on OSRM (LOG-01, blocked on Docker).
- No push notifications. FCM stays off.
- No tracking in the admin portal beyond the existing Rider route view.
- Not checked on a phone or emulator.
