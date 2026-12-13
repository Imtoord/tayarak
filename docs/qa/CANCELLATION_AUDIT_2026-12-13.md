# Order cancellation audit (PR #207), 2026-12-13

Scope: real cash-on-delivery shop orders, from checkout to closing. Parcels, order-anything and rides were checked only for the same open-order trap. All data is synthetic.

## Root cause

Two cancellation routes did different things on a real order:
- The live orders screen used `POST /api/live/orders/:id/cancel`, which closes or waits correctly.
- «طلباتي» used `POST /api/orders/:id/cancellation-requests`, the sandbox review flow. It set `CANCELLATION_REQUESTED` and waited for a staff review, but the review queue lists sandbox orders only.

So the order stayed open forever and used one of the customer's open places. After two such orders every checkout answered 409, and the app showed only «البيانات اتغيّرت». The first commit of the PR joined the two routes. The audit then ran 19 new scenarios against that commit, and 10 failed (there are 20 now).

## Found by the audit and fixed

| # | Problem | Effect | Fix |
|---|---|---|---|
| 1 | A disputed delivery counted as an open order, and nothing ever moves a real order out of `DISPUTED` | The same lock-out, permanently | `endedOrderStatuses` for orders and parcels |
| 2 | Staff could cancel a disputed (delivered) order | Stuck in `CANCELLATION_REQUESTED` with no part to return | 409 |
| 3 | Dispatch refused any order with a shop that had refused (`Unsafe child state`) | A partly refused order never got a Rider | Refused shops are skipped in the plan, offer, load and cash |
| 4 | An order never became `CONFIRMED` after one shop refused, nor `OUT_FOR_DELIVERY` when the last missing shop refused | Wrong status in every interface; no tracking | Status is settled on each refusal |
| 5 | A refused shop's pickup stayed on the Rider's route | Rider sent to a shop with nothing to collect | The stop is removed |
| 6 | Closing ended the assignment before the notice was written, and the notice was hidden without an assignment | An assigned Rider never heard of the cancellation | Notice first; the Rider may read it afterwards |
| 7 | A route frozen by an old request was not freed when its order closed | Rider got no more work | Freed when no other order on it is being cancelled |
| 8 | A Rider could record paying a shop on a stuck order | Money out on a cancelled order | 409 |
| 9 | Asking again while waiting raised the version and wrote another audit row | Noise, stale versions | Idempotent |
| 10 | The shop screen did not know a real order was being cancelled | Wrong buttons; «المندوب هيدفع للفرع» on a cancelled order | `cancellationRequested` from the order status; buttons and texts per state; cash panel refreshed with the list |
| 11 | The portal had no way to cancel a real order | A cancellation after pickup went to support, who could not act | «إلغاء الطلب» / «كمّل الإلغاء» in `/support` |
| 12 | The apps reloaded right after a refused step, which cleared the error; «طلباتي» never said a request went to support | People saw nothing | The reason stays; the outcome is stated |
| 13 | A cancelling order still said «هتدفع عند الاستلام» | Wrong amount | Nothing to pay |
| 14 | A cancellation asked for after a pickup reused an open or answered support request without adding anything to it (shop orders and parcels) | The customer was told support had it; support saw nothing | The message is added and the request waits for staff again |
| 15 | A disputed delivery blocked account deletion for ever | Customer could never close the account | Only while its support request is open |
| 16 | «اطلب أي حاجة» counted a refused shop's goods against the Rider's cash limit | Wrong refusals | Same rule as dispatch (`rider-cash.ts`) |

Rows 14–16 and the mixed case of row 7 came from a second, independent review of the diff.

## Scenarios and evidence

`apps/api/test/live-cancellation.test.mjs` (LC), `live-cod.test.mjs` (COD), `live-returns.test.mjs` and `money-gaps.test.mjs` (R), `apps/admin/e2e/portal.spec.ts` (E2E), `packages/tayarak_api/test/cancellation_test.dart` and `apps/customer/test/connected_test.dart` (App).

| # | Scenario | Evidence |
|---|---|---|
| 1–3 | Before acceptance, while preparing, before a Rider | LC (both routes), E2E |
| 4 | Rider assigned, nothing paid | LC: closed, restocked, Rider free, told, takes the next order |
| 5 | Shop paid | LC, COD: refund, shop confirmation, goods back, then closed |
| 6 | After pickup | LC, COD: support request, staff cancel, return |
| 7–8 | Several shops, partial refusal | LC: first, middle, last and all shops refuse |
| 9 | After delivery: return, refund, dispute | R; LC: never a cancellation |
| 10 | Stock back once | Asserted in every LC scenario, also in the races |
| 11 | Rider capacity and open places | LC |
| 12 | Ledger and commission | LC: exact sums; none on a cancelled order; partial order pays only its own goods |
| 13 | Repeated requests | LC: seven at once, same key and new keys |
| 14 | Races with acceptance, payment, handover and offer acceptance | LC: 25 pairs, one consistent result each |
| 15–16 | Same status and right buttons everywhere | LC (four readers), App, E2E |
| 17 | Arabic reasons | App, `web-session.test.mjs` |
| 18 | Old stuck orders | LC: no money row, request resolved; a paid one still waits; E2E |

## Staging deployment (needs the owner's approval)

No migration and no new setting. The previous version works on the same database.

1. Merge, then take a base backup on the server and wait for it ([deploy.md](../production/runbooks/deploy.md)).
2. Unpack the approved commit to `/opt/tayarak/releases/<sha>`, build, `up -d`, then check `/api/ready`.
3. Read the two stuck orders, and any route that is frozen with no active assignment (an order the old code closed may have left one; none is expected). If either has a payment row now, stop and follow the refund path instead. On 2026-12-12 both had no money row and no Rider.
4. Close each from `/support` with «كمّل الإلغاء», or let the shop press «البضاعة رجعت الفرع». Never by SQL.
5. Check: both `CANCELLED`, their requests `RESOLVED`, stock up by the ordered units, no `CashLedgerEntry`, and the same customer can order.
6. Install the 1.0.3 test builds over 1.0.2. Order does not matter: 1.0.2 works with the new server.

**Roll back** if `/api/ready` fails, cancellations answer 5xx, or a ledger sum is wrong: point `/opt/tayarak/current` back to the previous release (`c1630f5`, live since 2026-12-13) and `up -d` ([rollback.md](../production/runbooks/rollback.md)). No database step. Orders closed meanwhile stay closed. The old lock-out returns until the fix is deployed again.

## Left open

- Turning a region's real orders off (`LIVE_COD_REGIONS`) also stops cancelling there (503). Use the region pause for incidents; it keeps open orders working.
- If a shop never confirms a refund, the order waits, and its Rider gets no new shop or parcel offers meanwhile. There is no timed alert. The way out today is a payment reversal by two finance staff, then «كمّل الإلغاء». Whether such a Rider should keep working is the owner's decision.
- Scheduled orders with `SCHEDULED_HOLD_STOCK=false`: removing an item before dispatch restocks units that were never taken, so cancelling afterwards leaves too much stock (found by reading the code, not reproduced). Scheduled orders are off (D15); fix before turning that setting on.
