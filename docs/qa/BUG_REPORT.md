# Bug report

Defects found while closing the gap plan (2026-12-08 and 09), each with how it was found and where it is fixed. Older findings are in [../AUDIT_2026-12.md](../AUDIT_2026-12.md) (A1–A32) and [../production/SECURITY_REVIEW.md](../production/SECURITY_REVIEW.md) (SEC-01–25).

| ID | Severity | What happened | How it was found | Fix | Status |
|---|---|---|---|---|---|
| B-01 | High | `deploy/compose.prod.yml` did not pass 18 settings the API reads (support desk, reviews window, scheduled orders, Protomaps key, database timeouts…). Setting them in `deploy/.env.prod` did nothing. | Reading compose against every setting the code reads | Passed, empty when unset; `scripts/check_repo.py` now fails on a missing one | Fixed (#153) |
| B-02 | Medium | `SMS_DAILY_LIMIT` and `OSRM_MATRIX_BLOCK` treated an empty value as invalid, so passing them empty would have turned SMS off and refused OSRM. | Follow-up of B-01 | Empty means the default; tests | Fixed (#153) |
| B-03 | High | Real orders wrote no in-app notice at all: `emitOrderNotice` and `emitDispatchNotices` skipped every non-sandbox order. | Gap audit | Live notices with their own wording and audiences | Fixed (#154) |
| B-04 | Critical (never shipped) | `prisma migrate diff` wrote `ALTER TABLE "Product" DROP COLUMN "searchName"` into a new migration (the generated search column is defined only in SQL). Search then answered 500. | Full local CI on the Phase 1 branch, before any push | Line removed from the unpushed migration; the repo check refuses an unreviewed DROP in a new migration | Fixed before merge (#154) |
| B-05 | Medium | A merge left conflict markers in `db-roles.test.mjs`; the file failed to load and its tests silently disappeared from the run. | Targeted test run after the merge | Repo check refuses conflict markers | Fixed (#154) |
| B-06 | Low | Test names with an apostrophe written through the shell lost their escape and broke the file. | `node --check` | Repo check parses every test and script file | Fixed |
| B-07 | Low | The portal showed the `/regions` link only to SUPER_ADMIN, while the page accepts ADMIN. | Portal audit | Link shown to every administrator | Fixed |
| B-08 | Low | "Test version" notes, a test region and the Rider simulator button appeared in real release builds. | App audit | `TayarakApi.showDemoNotes` | Fixed |
| B-09 | Info | A planned retention rule for rejected product pictures could never find anything: the database already refuses picture bytes on a rejected image (`ProductImage_content`). | Its own test | Rule removed; PRIVACY.md corrected | Closed |
| B-10 | Info | Two DB test suites run at once exhausted the local PostgreSQL connections ("remaining connection slots are reserved"). | A CI run that overlapped another test run | Run DB suites one at a time (noted in the QA skill) | Process |

## Full run on the emulator and in the browser (10 December 2026)

Every portal page for every role was opened in Edge (a crawl that records console errors, failed calls and alerts), and the whole cycle was run on the Android emulator with profile builds: customer order, shop acceptance, finance confirmation, Rider offer, payment to the shop, pickup, live tracking on the real map, delivery and receipt. The scenario videos were recorded from the same runs.

| ID | Severity | What happened | How it was found | Fix | Status |
|---|---|---|---|---|---|
| B-11 | High | The shop returns page and the recovery page rendered nothing in the built portal (React error #130): `import LiveReturns from '../live-returns'` resolved to the helper `live-returns.mjs`, which has no default export, instead of the component `live-returns.tsx`. | Portal crawl (every page, every role) | Helper renamed `live-return-rules.mjs`; the repo check refuses a portal `.mjs` with a component's name | Fixed |
| B-12 | High | A Rider's route plan expired after `routeMaxAgeSeconds` (at most 300 s) and nothing timed it again: on any trip longer than five minutes the road line and arrival times disappeared from both maps and the Rider app said the plan needed a refresh. | Emulator run (warning on the Rider's trip) | The dispatch worker times an aging plan again from the Rider's fresh position, same stops and order; test in `phase3.test.mjs` | Fixed |
| B-13 | Medium | The customer's orders list and order page kept the status they had when opened ("waiting for the shops" while the Rider was already on the way) until a manual refresh. | Emulator run | Quiet refresh every 15 s while on screen and when the app returns to the front; widget test | Fixed |
| B-14 | Medium | The customer's tracking map was rebuilt on every reading: tiles loaded again (grey flash), the camera jumped, and the Rider's marker hopped every 15 s. | Recording the tracking scenario | One map per visit, camera kept, marker glides; readings every 10 s; widget test | Fixed |
| B-15 | Low | The Rider's own marker hopped every 15 s and the map never followed it off screen. | Recording the Rider scenario | Marker glides; the map follows only when the Rider leaves the view | Fixed |
| B-16 | Low | After recording a payment to the shop the form stayed open, and a second tap recorded the same payment again. The server's confirmation step already refuses paying twice (tested in `finance-storage.test.mjs`), so no money was at risk, but the shop and finance saw two records. | Emulator run | The form gives way to a note once open records cover the goods price | Fixed |
| B-17 | Low | A one-shop order said "your order reached the shops… the shops will start preparing". | Emulator run | Singular wording | Fixed |
| B-21 | Medium | The Rider app's 15-second refresh set the whole page busy, which disabled "accept" and "reject" on an offer: a tap during a refresh did nothing (twice on the emulator). | Recording the Rider scenario | Background refresh has its own flag; buttons stay enabled; a tap during a refresh waits for it; widget test | Fixed |
| B-22 | Medium | Right after accepting an offer the trip map could show the route and stops without any streets until the page was rebuilt; fitting or panning did not help. | Recording the Rider scenario | The first route is fitted after layout and the street layer is rebuilt once 1.5 s later (tiles cached) | Fixed |
| B-23 | Low | "All stops" with one distinct point (one stop, or the Rider standing on it) fitted a zero-area box: assertion in debug, infinite zoom otherwise. | `resilience_test.dart` after B-22 | Centre on the point | Fixed |
| B-24 | Low | At the customer's door the Rider's main (filled) button was "collect the goods from the shop"; "deliver" was the outlined one. | Recording the Rider scenario | Shop collection only at pickups; deliver is the main button | Fixed |
| B-25 | High | On staging every quote answered 503 "Reliable road routing unavailable": compose passes an unset `OSRM_MATRIX_BLOCK` as an empty string and `Number('' ?? 50)` is 0. The same pattern was in `GRAPHHOPPER_MATRIX_BLOCK`, `GRAPHHOPPER_ROUTE_BLOCK` and `CLIENT_ERROR_RETENTION_DAYS`. | Staging run in Dairut | `?.trim() \|\| default`; test for an empty value | Fixed |
| B-26 | High | Push notices from the dispatch worker failed with "push.send.failed fetch failed": the worker was only on the internal `db` network. | Staging run (FCM) | Worker also on `web` in `deploy/compose.prod.yml` | Fixed |
| B-27 | Medium | The new-address map always opened over Cairo and did not move after "use my location": in Dairut the pin landed off screen, and placing it by hand meant dragging the map about 300 km. | Release build on the emulator, closed-test check | Customers' region list carries the middle of the boundary box; the map opens there and moves to the GPS point | Fixed |
| B-28 | Low | A one-shop order's status said "waiting for the shops" / "the shops accepted" in the orders list. | Release build on the emulator | Singular for one shop (`liveStatusLabel`) | Fixed |
| B-18 | Info | The order page offers "Rate the order" while reviews are off; the screen then says rating is not available. | Emulator run | Kept: reviews wait for the owner's decision (D11) and the screen explains it | By design |
| B-19 | Info | `/operations` asks for overdue real orders and gets 503 in a test region; the section hides itself. | Portal crawl | None needed (real-order regions only) | By design |
| B-20 | Info | Vector maps take several seconds to draw in debug builds on the emulator, so the map looked empty. Profile builds draw at once. | Emulator run | Videos and checks use profile builds | Process |


Open defects: none known in the merged code. Items that need the owner or infrastructure are in [../production/OWNER_DECISIONS.md](../production/OWNER_DECISIONS.md) and [../CURRENT_STATE.md](../CURRENT_STATE.md).
