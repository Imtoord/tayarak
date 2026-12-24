# Scheduled orders (directive F10.7)

**Status:** built and off. A customer can ask for delivery in a later slot instead of now. While the owner has not
made decision **D15**, none of the settings below is set, and:
- `GET /api/customer/cart/slots` answers `{ "enabled": false }`;
- a checkout with `scheduledFor` answers 409;
- everything else behaves exactly as before.

## Owner decision D15

The business parameters have **no defaults**. All five are set together or none is; a partial or invalid set stops the
API at startup (`apps/api/src/config.ts`, naming only the settings).

| Setting | Meaning | Accepted values |
|---|---|---|
| `SCHEDULED_SLOT_MINUTES` | Length of one delivery slot. Slots start at Africa/Cairo midnight | a divisor of 1440, from 5 |
| `SCHEDULED_MAX_DAYS_AHEAD` | How far ahead a customer may book | 1 to 14 days |
| `SCHEDULED_SLOT_CAPACITY` | Orders per region per slot | 1 or more |
| `SCHEDULED_HOLD_STOCK` | `true`: the goods are taken from stock at checkout. `false`: only checked at checkout, taken when dispatch starts | `true` or `false` |
| `SCHEDULED_DISPATCH_LEAD_MINUTES` | How long before the slot the shops' answer clock and dispatch start | 0 to 1440 |

Questions for the owner: which slot length suits the launch region; how many days ahead; how many orders one region can
take per slot (Rider capacity); whether goods should be held from checkout (safer for the customer, but stock is locked
for longer) or taken at dispatch start (a sold-out product then stops the order and support calls the customer); and how
long before the slot the shops should start preparing.

## How it works

- **Times:** stored in UTC; slots are laid out and shown on the Africa/Cairo clock (daylight saving included). The slot
  list carries Cairo labels (`day`, `from`, `to`) so the apps never convert zones themselves.
- **Slot list** (`GET /api/customer/cart/slots`, customer only): a slot is offered when every branch in the basket is
  open at its start (weekly hours minus closures, F11), it starts after now plus the longest branch preparation time
  and the dispatch lead, and it lies within the days ahead. Each slot says only `available: true|false`; never how
  many orders others placed.
- **Baskets for later:** while scheduling is on, a branch that is closed now but opens again within the days ahead can
  be put in a basket and priced. Ordering it for *now* is still refused while it is closed.
- **Checkout** (`POST /api/live/orders`, and the sandbox paths, with an optional `scheduledFor`, the exact slot start):
  inside the checkout transaction the slot is checked again, then one place is taken with a conditional increment of
  the slot's counter row (`ScheduledSlot`): `INSERT … ON CONFLICT DO UPDATE … WHERE taken < capacity`. Concurrent
  checkouts cannot overbook it. The order stores `scheduledFor` and `dispatchAt` (slot minus the lead, fixed at
  checkout, so later setting changes do not move existing orders). Its readiness and delivery deadline are the quote's
  own timeline moved to `dispatchAt`.
- **Stock:** with `SCHEDULED_HOLD_STOCK=true` the goods leave stock at checkout, as for an order now. With `false` the
  stock is checked at checkout but taken when dispatch starts. If it is gone then, no Rider is sent: the order gets
  `scheduleIssue = STOCK_UNAVAILABLE`, its dispatch job is created `FROZEN` (event `SCHEDULED_STOCK_UNAVAILABLE`), the
  customer is told (order notice, and a notice on their order card), and it shows flagged in the staff list below for
  support to call the customer. Cancelling such an order puts nothing back on the shelf, because nothing was taken.
- **Shops:** a scheduled order reaches the shop at once, marked «مجدول لـ …», and the shop may accept it early. The
  answer clock (`LIVE_COD_SHOP_ACCEPT_MINUTES`, the overdue list on `/operations`) starts at `dispatchAt`, not at
  checkout. Later changes to the branch's hours never touch orders already placed.
- **Dispatch:** no job exists before `dispatchAt`. The worker tick (under its leader lock), and the region-scoped staff
  tick, create the job once `dispatchAt` has passed; the order row is locked and the job is unique per order, so it is
  created once. Staff "match" before `dispatchAt` is refused.
- **Rescheduling** (`POST /api/customer/orders/:id/reschedule`, `{ scheduledFor, expectedVersion }`, Idempotency-Key,
  rate-limited): only the order's customer, only while no shop has accepted, the dispatch has not started and
  `dispatchAt` is still ahead. The new slot is checked like a checkout; its place is taken and the old one given back in
  one transaction; the delivery deadline and readiness move by the same amount; an audit row `SCHEDULED_ORDER_RESCHEDULED`
  is written. `GET /api/customer/orders/:id/slots` lists where it can move.
- **Cancellation:** when a scheduled order becomes `CANCELLED` by any path (shop refusal of every part, customer or staff
  cancellation, sandbox recovery), a database trigger gives its place back and clears `slotHeld` in the same row update,
  so it happens exactly once.
- **Staff list** (`GET /api/admin/scheduled-orders?regionId=…&hours=1..72`, SUPPORT, ADMIN and SUPER_ADMIN of the region):
  scheduled orders whose slot falls within the next hours, with their shops, dispatch state and any issue. No customer
  details. Shown on `/operations`.

## Screens

- **Customer app** (real cash-on-delivery checkout): after the price, «دلوقتي» or «حدد ميعاد», with the slots grouped by
  day and full ones disabled. The choice stays when the price is asked again, unless its slot is gone; while the service
  answers `enabled: false` it goes back to «دلوقتي». The order card shows «مجدول لـ …» and «غيّر الميعاد» while it can still move.
- **Merchant portal:** the «مجدول لـ …» badge on incoming orders, a note on when the answer clock starts, and a
  «مجدولة» filter.
- **Operations:** «طلبات مجدولة جاية» for the next 3 to 48 hours.

## Not covered yet

- The sandbox funded checkout screens in the customer app do not offer a slot (the API accepts one).
- Push notifications are not part of this; the customer sees changes when the order list refreshes.
