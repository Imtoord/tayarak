# Order tracking for the customer (TRACK-01)

The customer follows the Rider carrying their order on the order screen ("تابع المندوب"). This page describes what exists on branch `claude/v4-tracking`, what it shows and to whom, and what is not built yet.

## Path

1. **Rider position**
   - The Rider's phone sends its position with `POST /api/rider/location`.
   - It sends only while the Rider is online and has given location consent (`apps/rider/lib/device_position.dart`): at most every 10 s on the move, and every 30 s while standing still (under 25 m).
   - One position at a time: none goes out while another is on its way, and one that got no answer in 12 seconds is ended on the phone as well, so an older place never arrives after a newer one.
   - The server keeps only the newest position on the Rider row: no history, no stored receipts.
2. **Customer request**
   - The customer's app asks `GET /api/orders/:id/tracking` (`apps/api/src/logistics/order-tracking.ts`).
3. **Customer screen**
   - The app shows the answer in `OrderTrackingScreen` (`packages/tayarak_api/lib/tracking_screen.dart`).
   - It shows a map when the build has a basemap (MAPS.md) and always shows a text timeline.

## The Rider's side (phase 4)

`apps/rider/lib/device_position.dart`:
- **When it stops:** the GPS is switched off, or the position stream fails or ends.
  - Sharing then stops and the screen says at once that no position is being sent, with "ابعت موقعي" to start again.
  - Before this, the error was swallowed, and the app still showed the Rider as online and receiving offers.
- **The precise place is needed.** A phone that allows only an approximate one is asked once more when the Rider presses the button; if it stays approximate, sharing does not start and the screen names «الموقع الدقيق» and where to switch it on. Sharing that starts by itself never asks: the notice gives the reason.
- **A rough reading is not a move.** A reading that may be more than 60 m wrong, is worse than the last good one and lies no farther away than it may be wrong leaves the arrow and the customer's marker where they are. The last good place is sent at the usual times, for two minutes at most; after that the rough reading counts, because an old place is untrue too.
- **Stale warning:** if no position has reached the service for two minutes while sharing runs (or none at all since it started), the screen warns the Rider before dispatch stops offering. A mocked position is said at once.
- **How often it sends:** at most every 10 s when the Rider moved 25 m or more since the last one sent, and every 30 s while they stand still, so the customer sees a move and a stop soon after it happens. Android gives a reading about every 15 s; while the trip's map is on screen the app asks for one every 5 s, measured at that moment and not one Android already had. Each of these single readings ends by itself after 5 s, on the phone too, and none begins after the Rider stopped receiving.
- **The Rider's own map:** the blue arrow is this phone's newest reading (`DevicePosition.here`), turned the way the phone is going. It stays on the phone and needs no answer from the service; without a reading in the last minute the map uses the last place the service has. Mocked positions are refused, as before.
- **How the map goes with the Rider** (`apps/rider/lib/rider_map.dart`): a trip opens with every stop and the Rider in view, and the map then moves only when the Rider has left what it shows. The round button brings it close to the Rider (at least zoom 16); from then on it glides along with the arrow, and the same button shows the whole way again. A drag with one finger stops that until the button is pressed; a zoom does not. A new order, a finished step and a trip opened from the list start with every stop in view. The map never turns: north stays up.
- **Not being sent is said there too:** the sheet of the trip shows the same notice as the list, with «ابعت موقعي». Switching the reception off with an order in hand says first that the customer and the map will not see the Rider.
- **The road on that map** (`packages/tayarak_api/lib/map/road_ahead.dart`): it starts at the arrow, and the part already driven goes away as the Rider moves. When the phone is more than 60 m from the drawn road, the app asks for a new one as soon as the service has the new place. A read without a road (the place is old, or the road server is away) keeps the last one drawn while its stops are the same; a frozen trip shows none.
- **The sheet under it** closes with its handle for a bigger map, and opens by itself within 120 m of the next stop, once for each stop.
- **Tests:** a stand-in position source (`PositionSource`, used only in tests; the app uses Android's GPS) checks start refusals, the throttle, mocked positions, GPS switched off, stream failure, and a stop by the Rider not being reported as a loss.

### In the background (QA 1.0.0 B3)

- **While online:** positions come from Geolocator's Android foreground service (`foregroundNotificationConfig`, `setOngoing`), declared with `FOREGROUND_SERVICE` and `FOREGROUND_SERVICE_LOCATION` in the Rider manifest. The Rider sees a notification («طيارك المندوب • بتستقبل عروض») the whole time, and positions keep flowing while the app is in the background as long as Android keeps the app process alive. No background-location permission (`ACCESS_BACKGROUND_LOCATION`) is asked for or needed for this.
- **Back in front:** if Android stopped sharing meanwhile (the app was closed, the stream ended), the app reads the Rider's state at once and, while they are online on the service, restarts sharing **without** Android's permission prompt (`start(ask: false)`; once per return). If sharing is still running it sends one position at once (`sendNow`, past the 30-second throttle). The same restart runs once after a cold start of a Rider who is still online.
- **When it cannot restart** (permission withdrawn, GPS off): the notice «الاستقبال شغّال بس موقعك مش بيتبعت…» and «ابعت موقعي» stay, as before.
- **Not guaranteed:** Android may still kill the app or stop the service (battery savers, some manufacturers' task killers, the Rider swiping the app away, notification permission refused on Android 13+ hides the notification). Nothing restarts sharing while the app stays closed; it resumes when the Rider opens the app again. Not checked on a phone: the QA emulator saw the stop, and the fix is covered by widget tests with a stand-in position source only (`apps/rider/test/qa_1_0_0_test.dart`).

## Transport: polling, not realtime

- **Interval:** the app polls every `pollAfterSeconds`, which the server sets to 10 s (6 a minute, under the 30-a-minute limit). The app never polls faster than every 10 s or slower than every 60 s. The Rider's marker reaches a new position in 1.5 s and then stands still until the next one (`packages/tayarak_api/lib/map/moving_marker.dart`; it jumps with the system's reduced-motion setting). A change under 20 m is not shown as a move: a phone standing still reads a few metres here and there, and the answer is rounded to about 11 m. The map keeps its camera: it fits the points once and moves only if the Rider leaves the view. A customer who zoomed in on another part of the trip keeps that view until the Rider is in it again. The minutes to arrival are counted with the service's clock. When one answer does not come, the customer's page keeps the last map for two minutes; a refusal (401, 403, 404) removes it at once.
- **Why polling:** the Rider sends a position every 10 to 30 s. A socket would not make the map any fresher, and it would add a connection to authorize again on every reconnect.
- **When polling stops:**
  - the order ends;
  - the session changes;
  - the screen closes;
  - the server answers 401, 403 or 404.
- **After a network failure:** the last answer stays on screen with a warning, and the app tries again after 30 s.
- **Limit:** each customer may make 30 requests a minute (`track:order`); the 31st is answered with 429.

This is not continuous realtime, and the screens do not claim it is.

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
- **Tests:** `node --test test/anything-tracking-reviews.test.mjs` (tracking part: 5 tests), and the Flutter tests named below.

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

| Check | Command | Count | Covers |
|---|---|---|---|
| API | `node --test test/order-tracking.test.mjs` | 6 | each state; a stranger, staff and the Rider are refused; a route shared by two orders leaks nothing of the other order; rounding; old position hidden; consent withdrawn; cancellation request; delivery; rate limit |
| API, order anything | `node --test test/anything-tracking-reviews.test.mjs` | 5 of 9 | waiting, stranger 404, staff and Rider 403, rounding, shop shown until purchase then gone, live arrival, stale and consent withdrawn, paused while a cancellation after purchase is open, ended at delivery and dispute, no estimate while the Rider also carries shop orders, shared rate limit |
| Flutter | `flutter test test/tracking_test.dart` | 9 (1 for order anything) | answer parsing; polling interval; no requests after the screen closes, after the order ends or after a refusal; old position never shown as current; position cleared on 404; retry after a network failure; map markers only while the position is fresh; English |

All positions are synthetic. No real device, GPS or road trip was used.

## Not done

- No live route line for the customer. That needs a per-customer geometry from the Rider's position to this order's next stop only, built on OSRM (LOG-01, blocked on Docker).
- No push notifications. FCM stays off.
- No tracking in the admin portal beyond the existing Rider route view.
- Not checked on a phone or emulator.
