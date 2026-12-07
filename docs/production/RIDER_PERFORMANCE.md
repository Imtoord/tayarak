# Rider performance (roadmap F12)

**Informational only. No automatic penalty.** These figures change nothing: not offers, dispatch order, pay, commission, status or access. No Rider sees another Rider's figures and nothing ranks Riders. Any action on a Rider is a person's decision, written to the audit log, as before.

Every figure is built only from rows the platform really records. Where the record cannot support a figure, the API answers `null` with a `reason`; it never estimates.

## Endpoints

| Endpoint | Who | Answer |
|---|---|---|
| `GET /api/rider/performance?from&to` | the signed-in Rider, own figures only | the figures and `definitions` |
| `GET /api/admin/regions/:id/riders/:riderId/performance?from&to` | `ADMIN` or `SUPPORT` who is a member of the region, and `SUPER_ADMIN` | the same |

- A Rider of another account on the staff path gets 403. Staff of another region, an unknown region, or a Rider outside the region get 404. Customers, shops and Finance get 403.
- `from` and `to` are Cairo days (`yyyy-mm-dd`), both included. The period starts at `from` 00:00 and ends before `to + 1` 00:00 in `Africa/Cairo`. It is at most 92 days. Give both or neither; neither means the last 30 days ending today. The answer returns `startsAt` and `endsBefore` as exact instants.
- Real orders only: every figure excludes orders with `isSandbox = true`.
- The reads add no rows. The migration `20261208009000_rider_performance_indexes` adds two indexes only: `AuditLog(action, actorId, createdAt)` and `DispatchOffer(riderId, createdAt)`.

## Definitions

| Figure | Source | Time boundary | Calculation |
|---|---|---|---|
| `completedDeliveries` | `AuditLog` action `LIVE_ORDER_DELIVERED`, entity `Order`, written by the Rider's user (the real cash-on-delivery handover in `cod/live-cod.ts`) | the time that row was written | count of such rows whose order is real |
| `offers.received` | `DispatchOffer` rows of real orders | `DispatchOffer.createdAt`. The time the Rider answered is not recorded | every offer made to the Rider in the period |
| `offers.accepted / rejected` | `DispatchOffer.state` `ACCEPTED` / `REJECTED` | as above | count |
| `offers.expired` | state `EXPIRED`, plus offers still `OFFERED` whose `expiresAt` has passed | as above | count. The dispatch worker marks `EXPIRED` lazily; an offer past its expiry can no longer be accepted, so it is counted as expired now |
| `offers.revoked` | state `REVOKED` (another Rider accepted, the Rider went offline, the order was frozen or cancelled) | as above | count. The system's doing, so it stays out of the rate |
| `offers.open` | state `OFFERED` and not yet expired | as above | count |
| `offers.acceptanceRateBps` | the counts above | as above | `accepted / (accepted + rejected + expired)` in basis points, rounded to an integer. `null` with a reason when the denominator is 0. One caveat: an admin re-offer of the same job to the same Rider resets that single offer row, so it is counted once, in its latest state |
| `failedDeliveryRate` | none | none | always `null`. The platform records no failed-delivery outcome; a cancelled order is usually the customer's or the shop's doing and is not counted against the Rider |
| `onTime` | `Order.deliveryBy`, the delivery time shown to the customer when the order was placed (a quote estimate, not a promise by the Rider), and the delivery time above | delivery time in the period | on time = delivered at or before `deliveryBy`. `eligible` = delivered orders that have a `deliveryBy`. `rateBps` = on time / eligible in basis points; `null` with a reason when none is eligible |
| `deliveryDuration.averageSeconds` | `AuditLog` `LIVE_GOODS_HANDED_OVER` on the order's shop parts (latest one is the pickup) and `LIVE_ORDER_DELIVERED` | delivery time in the period | mean of (delivered minus last pickup) in seconds, rounded, over orders that have a pickup time not after the delivery time. `samples` says how many. `null` with a reason when none |
| `rating` | `Review` rows of kind `RIDER`, status `PUBLISHED`, `isSandbox = false` (the same code as `GET /api/rider/rating`) | **all time**, not the period (`scope: ALL_TIME`) | average of the stars to one decimal, and the count |

Not available, on purpose: the share of orders a Rider cancelled or failed (not recorded), the time a Rider took to answer an offer (not recorded), and any comparison between Riders.

## Screens

- Rider app: **أدائي** on the home screen, with 7 and 30 day presets, each number explained in plain Egyptian Arabic, and loading, empty and error states.
- Admin portal: the riders page shows **الأداء والتقييم** on each Rider's card, with 7, 30 and 92 day presets. It is the place where staff can see a Rider's rating.
