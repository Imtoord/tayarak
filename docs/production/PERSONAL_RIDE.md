# Personal ride (مشوار شخصي)

A customer asks for a Rider to take them from a pickup point to a destination, sees the fare first, and pays the Rider in cash at the end. No shop and no goods are involved.

**Status:** being built in five pull requests. This page is updated by each one. The service is **off everywhere** until the owner turns it on, and it must stay off until counsel confirms what licence passenger transport needs (decision D17 in [OWNER_DECISIONS.md](OWNER_DECISIONS.md)).

| Part | What | State |
|---|---|---|
| 1 | Setting, ride tariff, fare quote | Done |
| 2 | Asking for a ride, offers to Riders, the trip steps, cash and commission, cancelling | Next |
| 3 | Customer app screens | Planned |
| 4 | Rider app screens | Planned |
| 5 | Portal pages, end-to-end scenario | Planned |

## What it does not touch

Rides have their own module (`apps/api/src/rides/`), their own tables and their own routes under `/api/live/rides`. Shop orders, delivery quotes, the delivery tariff (`PricingRule`), dispatch (`logistics/dispatch.ts`) and the cash-ledger rules are unchanged.

## Turning it on

| Step | Where |
|---|---|
| The region is a real-order region with its money rules | `LIVE_COD_REGIONS` and the four `LIVE_COD_*` rules ([LIVE_COD.md](LIVE_COD.md)) |
| The region is listed for rides | `LIVE_RIDE_REGIONS` (empty by default) |
| A road provider answers | `ROUTES_PROVIDER` ([ROUTING.md](ROUTING.md)). There is no straight-line fare. |
| The vehicle has limits in the region | The existing vehicle policy (quote lifetime, position age, offer lifetime) |
| The vehicle has a ride tariff | `POST /api/admin/regions/:id/vehicles/:vehicle/ride-tariffs` |

The API refuses to start in staging or production when a region in `LIVE_RIDE_REGIONS` is not in `LIVE_COD_REGIONS`. While any step is missing, ride routes answer 503 and the apps show the service as not available.

## Fare

`fare = max(minimum, base + started kilometres × per kilometre)`, in whole piasters. The platform's commission is `fare × commissionBps / 10000`, rounded down. It is the same arithmetic as a delivery fee with one pickup (`logistics/tariff-math.ts`), with numbers from the separate `RideTariff` table.

- A tariff is versioned per region and vehicle and can never be edited; a change is a new version.
- A vehicle without a ride tariff offers no rides. There are no default numbers: the owner sets them (D17).
- `LIVE_COD_MAX_ORDER_PIASTERS` caps a fare, because the customer owes it to the Rider in cash.

## Fare quote

`POST /api/live/rides/quotes` (customer, `Idempotency-Key`):

```json
{ "regionId": "…", "vehicleType": "MOTORCYCLE", "pickupText": "…", "pickupLat": 0, "pickupLng": 0,
  "destinationText": "…", "destinationLat": 0, "destinationLng": 0, "locationConsent": true }
```

- Both points must be inside the region's boundary.
- The distance and time come from the road provider. If it does not answer, the answer is 503.
- The quote is stored (`RideQuote`), cannot change, and expires after the shorter of the vehicle policy's quote and route lifetimes.
- The answer carries the fare, distance, time and expiry. It never carries the commission.
- One customer may ask ten times a minute.

`GET /api/live/rides/regions/:id/status` tells the apps whether rides are open in a region and for which vehicles. It never fails for a closed region.

## Tests

`apps/api/test/rides-quote.test.mjs` runs against a real PostgreSQL test database: closed by default, start-up checks, tariff permissions and immutability, the fare arithmetic, replays, input validation, the region boundary, a paused or inactive region, the cash limit, a failing road provider, and the rate limit.
