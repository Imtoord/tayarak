# The open line (live signals)

The apps hear at the moment something of theirs changes, instead of asking every few seconds: an offer that another Rider took leaves the other phones at once, a new one appears at once, and the customer sees a step of their order, and each move of the Rider, as it happens.

| Part | Where |
|---|---|
| Database: what sends a signal | migration `apps/api/prisma/migrations/20261225120000_live_signals` |
| Service: `GET /api/live-signals` | `apps/api/src/live/live-signals.ts` |
| Apps: the line itself | `packages/tayarak_api/lib/live_signals.dart` |
| Apps: when a screen reads | `packages/tayarak_api/lib/keep_fresh.dart`; the pages that follow a Rider: [TRACKING.md](TRACKING.md) |

## How it works

1. A change is saved. A trigger in the database sends `NOTIFY tayarak_live`, and PostgreSQL delivers it only when the change is committed.
2. Each API process has one connection that listens, only while somebody is on the line. It passes the signal to the open lines it is for.
3. The app reads what is on its screen through the ordinary routes, with their own checks.

The line is server-sent events over the same HTTPS address, so nothing new is opened on the server, in the proxy or in the apps. A WebSocket would add a protocol and carry nothing more: the apps only listen here, and what they do goes through the ordinary routes with their own keys.

## What a signal says

| Event | Meaning | Data |
|---|---|---|
| `ready` | The line is open. The app reads once, because signals of before are not kept | `{}` |
| `change` | Something of this person's changed | `{}`, or `{"gone": "<id>"}` for an offer that is over |
| `position` | The Rider this customer follows moved | `{}` |

It never carries a name, a phone, a place, an amount or an order number. `gone` is the id of the offer itself (a shop order, a parcel or a ride) and goes only to the Rider who had it; for «اطلب أي حاجة» it is the request's id and goes to the Riders of that region and vehicle, who had it on their list.

| What changes | Who hears |
|---|---|
| An offer is made or is over (`DispatchOffer`, `RideOffer`) | the Rider who has it |
| A request opens or stops being open (`AnythingOrder`) | the Riders of its region and vehicle; every step: its customer and its Rider |
| An order, a shop's part of it, a ride | its customer and the Rider who carries it |
| A route, the Rider's own account | that Rider |
| A new place of a Rider | the customers of the orders and requests in their hands |
| A notice about an order, a chat, a pharmacy chat or a doctor's turn | the person it is for |

## Limits and failures

- The line needs a session, like every other route. It ends by itself after 8 to 12 minutes and the app opens a new one with the session as it is then.
- Five lines for one person: a sixth ends the oldest. 60 openings a minute for one person, 5,000 lines in one process.
- A beat every 20 seconds. The app counts 45 seconds of silence as a broken line, and opens it again after 1, 2, 5, 10 and then every 30 seconds. It is closed while the app is in the background; notices then come through [PUSH.md](PUSH.md).
- **Without the line nothing is lost:** while it is not open the screens ask by themselves as they did before (the Rider's page every 15 seconds). While it is open they still ask every 2 minutes, in case a signal did not come.
- Staff change the vehicle or the region of a Rider: their lines end, and the next one hears of the requests for the new vehicle.
- When the service loses its own listening connection it ends every line, so that no app believes it would hear of a change.
- An offer that was taken a moment before a slow phone heard of it: accepting it answers «مندوب تاني سبقك» as before, and the first Rider keeps it.
- The proxy must not hold the answer back. The route sends `no-transform` and `X-Accel-Buffering: no`; Caddy passes server-sent events through as they are.

The portal does not use the line; it refreshes as before.

## Tests

| Check | Command | Covers |
|---|---|---|
| Service | `node --test test/live-signals.test.mjs` in `apps/api` | an offer that is over reaches the other Riders within 2 seconds, who hears what, nothing private on the line, the limits, a lost connection |
| Shared package | `flutter test test/live_signals_test.dart test/keep_fresh_test.dart` in `packages/tayarak_api` | opening again, silence, background, another person signs in, when a screen reads |
| Rider app | `flutter test test/home_board_test.dart` in `apps/rider` | a card leaves before any answer of the service, a late answer does not bring it back, few reads while the line is open |
