# Rider app — Home

**Purpose.** The rider's screen between deliveries: whether they are taking orders, what the day has earned, and the
next request to answer.

**Viewports.** Phone only. The rider is on a motorcycle, in the sun, with one hand free.

## What is implemented

- The availability switch at the top, and the connection gate that says plainly when the app cannot reach the service.
- Today's earnings and the number of orders taken.
- New requests, each with the shop, the distance, the fee and the two actions that matter.
- The bottom bar: home, orders, earnings, account.

## Source files

- `apps/rider/lib/main.dart` — the home and the request cards.
- `apps/rider/lib/connected_rider.dart` — the signed-in rider, availability and offers.
- `packages/tayarak_api/lib/connection_gate.dart` — the gate both apps share.

## Known issues

- This screen needs a fresh capture after the header and bottom bar work; the last capture predates it.
- The request card shows the fee but not the customer's area, which the design sheets put on the same card.
- The earnings figure is a running total for the day only; the week and the month live on the earnings tab.
