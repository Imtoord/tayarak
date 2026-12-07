# Order tracking for the customer (TRACK-01)

The customer follows the Rider carrying their order on the order screen ("تابع المندوب"). This page describes what exists on branch `claude/v4-tracking`, what it shows and to whom, and what is not built yet.

## Path

1. **Rider position**
   - The Rider's phone sends its position with `POST /api/rider/location`.
   - It sends only while the Rider is online and has given location consent (`apps/rider/lib/device_position.dart`, throttled to 30 s or 25 m; unchanged).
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
- **Stale warning:** if no position has reached the service for two minutes while sharing runs, the screen warns the Rider before dispatch stops offering.
- **Unchanged:** the 30 s / 25 m throttle and the refusal of mocked positions.
- **Tests:** a stand-in position source (`PositionSource`, used only in tests; the app uses Android's GPS) checks start refusals, the throttle, mocked positions, GPS switched off, stream failure, and a stop by the Rider not being reported as a loss.

## Transport: polling, not realtime

- **Interval:** the app polls every `pollAfterSeconds`, which the server sets to 15 s. The app never polls faster than every 10 s or slower than every 60 s.
- **Why polling:** the Rider only sends a position every 30 s or 25 m. A socket would not make the map any fresher, and it would add a connection to authorize again on every reconnect.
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

## Arrival estimate

- **What it is:** `eta.arrivesAt` is the planned arrival at this customer's door from the Rider's current route plan (`Plan.arrivals`, `basis: ROUTE_PLAN`). `plannedAt` says when that plan was made.
- **When it is not given:** if the planned time has passed or is missing, `etaState` is `UNKNOWN`.
- **What it is not:**
  - It is not recalculated from the live position.
  - It does not include live traffic.
  - It does not change the price.
- **On screen:** the app calls it an estimate from the trip plan, not a promise.

The full ETA design (ETA-01) is still open: recalculating from readiness, waiting time and position updates.

## Tests

| Check | Command | Count | Covers |
|---|---|---|---|
| API | `node --test test/order-tracking.test.mjs` | 5 | each state; a stranger, staff and the Rider are refused; a route shared by two orders leaks nothing of the other order; rounding; old position hidden; consent withdrawn; cancellation request; delivery; rate limit |
| Flutter | `flutter test test/tracking_test.dart` | 8 | answer parsing; polling interval; no requests after the screen closes, after the order ends or after a refusal; old position never shown as current; position cleared on 404; retry after a network failure; map markers only while the position is fresh; English |

All positions are synthetic. No real device, GPS or road trip was used.

## Not done

- No live route line for the customer. That needs a per-customer geometry from the Rider's position to this order's next stop only, built on OSRM (LOG-01, blocked on Docker).
- No push notifications. FCM stays off.
- No tracking in the admin portal beyond the existing Rider route view.
- Not checked on a phone or emulator.
