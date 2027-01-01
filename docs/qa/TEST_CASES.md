# Test cases

The 350 cases of [TEST_PLAN.md](TEST_PLAN.md), 35 for each area. The last column names the automated test, or says that the case is done by hand on a real phone, or that no test covers it yet. A note in brackets says what the named test leaves out. Priorities are explained in the plan.

| Area | Cases | With an automated test | By hand on a phone | No test yet |
|---|---|---|---|---|
| Portal | 35 | 35 | 0 | 0 |
| Operations and staff tools | 35 | 35 | 0 | 0 |
| Money | 35 | 34 | 1 | 0 |
| Dispatch and the trip | 35 | 34 | 1 | 0 |
| Chat, support, notices and reviews | 35 | 33 | 1 | 1 |
| «اطلب أي حاجة», parcels and rides | 35 | 34 | 1 | 0 |
| Accounts and access | 35 | 32 | 1 | 2 |
| Ordering | 35 | 34 | 1 | 0 |
| Rider app | 35 | 34 | 1 | 0 |
| Customer app | 35 | 34 | 1 | 0 |
| **Total** | **350** | **339** | **8** | **3** |

A case with an automated test is covered at the level that test runs at: an API test proves the service, not the screen.

The table counts the cases of the plan. The cases after number 35 (portal, and «اطلب أي حاجة», parcels and rides) were added with later changes; all of them have an automated test.

## Portal

| # | Priority | Level | Case | Test |
|---|---|---|---|---|
| 1 | P0 | portal | Finance opens the statement of a Rider with negative net cash and with overpaid commission: signed amounts are shown and the session stays | `apps/admin/test/money-gaps.test.mjs`, `apps/admin/test/l10n.test.mjs`, `apps/admin/test/error-screen.test.mjs` |
| 2 | P0 | portal | Shop statement opens on a day whose net is negative (refund today of an order paid yesterday), for one branch and for several | `apps/admin/test/live-shop-totals.test.mjs` |
| 3 | P0 | portal | Pause new real orders in a region: the card changes to paused at once, resume works from the same card, and customers get 503 in between | `apps/admin/test/rollout.test.mjs`, `apps/api/test/region-rollout.test.mjs` |
| 4 | P0 | portal | Accept or decline a join request: it leaves the list, a second press cannot happen, and SUPPORT does not get the activate button for a Rider account | `apps/admin/test/join-requests.test.mjs` (who may activate is not tested) |
| 5 | P0 | end to end | Wrong password keeps the person on the sign-in form with an Arabic message and no menu | `apps/admin/e2e/portal.spec.ts` |
| 6 | P0 | portal | The token lives in memory only, a wrong role is signed out, a 401 clears the identity, and answers that arrive after sign-out are ignored | `apps/admin/test/web-session.test.mjs` |
| 7 | P0 | portal | Every page carries the nonce CSP and fixed headers, forwarded addresses are dropped on /api, and the browser itself never sends a form: the ones that open without signing in wait until the page is ready. What staff type in the search stays in memory, out of every page address | `apps/admin/test/security-headers.test.mjs`, `apps/admin/test/search.test.mjs`, `apps/admin/e2e/portal.spec.ts` |
| 8 | P0 | end to end | SUPPORT-only and FINANCE-only accounts: each opens every page in its menu without 403, and a typed address of another role's page shows no data | `apps/admin/e2e/roles.spec.ts` |
| 9 | P0 | end to end | Shop with real orders open: accept with a ready time, prepare, ready, Rider pays, and the board shows each step without a reload | `apps/admin/test/board.test.mjs` (one page at a time, no browser) |
| 10 | P0 | end to end | Support cancels a real order with a reason, and the shop sees the cancelled order without preparation buttons and closes an old stuck one | `apps/admin/e2e/portal.spec.ts` |
| 11 | P0 | portal | Commission payment: the answer is lost and the person presses again, so exactly one ledger entry exists; after success the form is empty | `apps/admin/test/money-gaps.test.mjs`, `apps/api/test/money-gaps.test.mjs` |
| 12 | P0 | API | One finance member is enough for a commission payment, reversal, fault decision or reimbursement; money paid to a customer, shop or Rider is never confirmed by whoever recorded it | `apps/api/test/live-cod.test.mjs`, `apps/api/test/money-gaps.test.mjs`, `apps/admin/test/money-gaps.test.mjs` |
| 13 | P0 | portal | An unknown result on a money or order step keeps the same body and key, blocks a second step and offers retry | `apps/admin/test/recovery.test.mjs` |
| 14 | P1 | portal | Chat: pressing send, photo, block, report or hold while the background refresh is in flight still performs the action once | `apps/admin/test/chat.test.mjs` |
| 15 | P1 | portal | Chat and support inbox: older pages stay on screen after the next automatic refresh, without repeated messages | `apps/admin/test/chat.test.mjs` |
| 16 | P1 | API | Catalogue import of 500 rows with Arabic names, sections and descriptions passes preview and import; 501 rows and a 413 give a clear Arabic text | `apps/api/test/catalog-import.test.mjs`, `apps/admin/test/catalog-csv.test.mjs` |
| 17 | P1 | portal | CSV reading: quotes, BOM, Arabic and English headers, prices with Arabic digits, and export then import round trip | `apps/admin/test/catalog-csv.test.mjs` |
| 18 | P1 | portal | Quick add: the picture fails, then a different product is typed and saved; both products exist and the message names the right one | `apps/admin/test/menu.test.mjs`, `apps/admin/test/quick-save.test.mjs` |
| 19 | P1 | portal | Product row open with unsaved price: saving sizes keeps the typed price, and saving the product keeps unsaved sizes or warns | `apps/admin/test/menu.test.mjs` (the rule, not the form) |
| 20 | P1 | portal | Activation, recovery and password change with an easy password or one containing the phone number name the password as the problem, not the code | `apps/admin/test/web-session.test.mjs`, `apps/api/test/accounts.test.mjs` |
| 21 | P1 | end to end | Two-step sign-in in the browser: enrol, sign in with an app code, sign in with an emergency code, wrong code limit | `apps/admin/e2e/roles.spec.ts`, `apps/api/test/accounts.test.mjs` |
| 22 | P1 | portal | A region with more than 50 shops: banner, featured-shop and promotion forms offer all of them | `apps/admin/test/web-session.test.mjs` |
| 23 | P1 | portal | Order with a removed item and a replacement: the shop board, the /orders panel and the support card show the same remaining quantities and total | `apps/admin/test/support.test.mjs`, `apps/api/test/support.test.mjs` |
| 24 | P1 | portal | Support's one-line answer is right for delivery, pickup ready, pickup collected, parcel and ride orders | `apps/admin/test/support.test.mjs`, `apps/api/test/support.test.mjs` |
| 25 | P1 | API | Every kind of waiting item shown by the bell also appears in the overview's «محتاج تدخل منك» for that region | `apps/api/test/staff-inbox.test.mjs`, `apps/admin/test/management.test.mjs` |
| 26 | P1 | portal | Bell: does not ring for what waited before, rings for newer items, opens the right page, and counts only the admin's regions | `apps/admin/test/inbox.test.mjs`, `apps/api/test/staff-inbox.test.mjs` |
| 27 | P1 | portal | Rider map: the last Rider goes offline and returns; the map shows again, and a refresh keeps the zoom and the open popup | `apps/admin/test/dispatch-actions.test.mjs` |
| 28 | P1 | portal | Dates typed in forms mean Cairo time in winter and summer, whatever the computer's time zone: promotions, closures, product offers, banners and featured shops | `apps/admin/test/banners.test.mjs`, `apps/admin/test/home-rows.test.mjs`, `apps/admin/test/promotions.test.mjs` |
| 29 | P1 | portal | Every Arabic text has an English one, the language stays across screens, and direction and theme are right on first paint | `apps/admin/test/l10n-coverage.test.mjs`, `apps/admin/test/l10n.test.mjs`, `apps/admin/e2e/portal.spec.ts` |
| 30 | P1 | end to end | Every page at 320 px and at 200% text, in Arabic and English, light and dark: no sideways page scroll and all buttons reachable | `apps/admin/e2e/roles.spec.ts` (the dark theme is not walked) |
| 31 | P1 | end to end | Keyboard only: menu, custom drop-down, dialogs and inline questions can be used and closed, and focus returns | `apps/admin/e2e/roles.spec.ts` (the menu and a drop-down, not the inline questions) |
| 32 | P2 | portal | Cash and pickup cards of a shop order come back by themselves after one 503 or 404 answer | `apps/admin/test/pickup.test.mjs` |
| 33 | P1 | portal | Shop statement: a refund to a customer has its own tile and row label and never asks the shop to confirm | `apps/admin/test/live-shop-totals.test.mjs` |
| 34 | P2 | portal | Search boxes accept apostrophes, brackets and Arabic digits (global, support, accounts, web account deletion), and results show Arabic statuses | `apps/admin/test/web-session.test.mjs`, `apps/admin/test/accounts.test.mjs`, `apps/api/test/global-search.test.mjs`, `apps/api/test/support.test.mjs` |
| 35 | P2 | portal | Menu with more than 50 products: a switch keeps the loaded pages, search finds any product, and ended offers are not shown as running | `apps/admin/test/web-session.test.mjs`, `apps/admin/test/menu.test.mjs` |
| 36 | P1 | API | A shop sets its own place: inside the region only, not while orders are open, only its own branch, and the change is in the audit log | `apps/api/test/branch-place.test.mjs` |
| 37 | P1 | end to end | A new shop or branch takes its place from one press (refused permission, a rough reading and a place outside the region are explained), from the arrow keys on the pin, or from a pasted Google Maps link; no form asks for a number | `apps/admin/e2e/shops.spec.ts`, `apps/admin/test/place.test.mjs` |
| 38 | P1 | end to end | A new shop adds its first product from a picture, then three at once; an incomplete row is pointed out and nothing is saved twice | `apps/admin/e2e/shops.spec.ts`, `apps/admin/test/quick-save.test.mjs` |
| 39 | P1 | portal | The region is chosen once: the next screen opens on it, another account on the same tab starts again, and a region taken away from the account is not opened | `apps/admin/test/work-region.test.mjs` |
| 40 | P1 | portal | A shop with one branch is named once, never «محل - محل - الفرع الرئيسي», in orders, support, returns, statements and reports | `apps/admin/test/names.test.mjs` |
| 41 | P1 | portal | Real money page: nothing waiting is one calm line; each waiting kind has its own part; the Rider is chosen by name, or by code for the finance role, whose field takes neither a phone number nor a name; week and month open with their dates | `apps/admin/test/money-gaps.test.mjs` |
| 42 | P1 | portal | On a server without the demo money, the demo pages lead to the real money page instead of an error, and any other failure is still shown as one | `apps/admin/test/settlements.test.mjs` |
| 43 | P1 | portal | Opening hours: one day is repeated on the whole week, and a temporary closure starts filled in with now and tomorrow in Cairo time | `apps/admin/test/branch-hours.test.mjs` |
| 44 | P2 | portal | Operating limits are read in minutes and kilometres when the saved number is a whole one, and never rounded | `apps/admin/test/management.test.mjs` |
| 45 | P1 | portal | The two forms that anyone may open, `/join` and `/delete-account`, on a weak line: a list or an answer that does not arrive is said in words that are true whether or not the service did the work, and an old phone has the same time limits | `apps/admin/test/public-forms.test.mjs` |

## Operations and staff tools

| # | Priority | Level | Case | Test |
|---|---|---|---|---|
| 1 | P0 | API | The API refuses to start with unsafe or half-set settings (sandbox switches outside test, missing two-step key, non-HTTPS origins) and names the setting without its value | `apps/api/test/config.test.mjs` |
| 2 | P0 | API | A region listed for real orders without every money rule is refused at startup; an empty list means no region | `apps/api/test/production-extras.test.mjs` |
| 3 | P0 | API | Every setting the API reads is passed by compose.prod.yml and named in SERVICES_AND_ENV.md | `scripts/local-ci.test.mjs`, `scripts/check_repo.py` |
| 4 | P0 | end to end | Runbook commands keep the whole stack: routing overlay, worker and retention included, and a quote still answers after a documented deploy | `scripts/check_repo.py` (the commands; no price asked after a deploy) |
| 5 | P0 | end to end | Rollback to the previous image after a release that added a migration: the previous API and worker start and answer /api/ready | `.github/workflows/images.yml` |
| 6 | P0 | db | Deploy stops on changed line endings, changed SQL, unknown or unfinished migrations | `scripts/check-migrations.test.mjs` |
| 7 | P0 | db | The app login can do only what grants.sql allows, every table the code deletes from is allowed, and a login that owns tables is refused at startup | `apps/api/test/db-roles.test.mjs` |
| 8 | P0 | API | Two workers at once: only the one holding the advisory lock runs a dispatch round | `apps/api/test/runtime-limits.test.mjs` |
| 9 | P1 | API | One dispatch job that throws does not stop the other jobs, the scheduled orders, the pushes or the heartbeat of that round | `apps/api/test/dispatch-retry.test.mjs` |
| 10 | P1 | API | A push service that hangs does not delay the 5-second round or healthy devices, and no notice is sent twice | `apps/api/test/web-push.test.mjs` |
| 11 | P1 | API | Each real-order notice is pushed once with only a title and ids, and never a sandbox one | `apps/api/test/push.test.mjs` |
| 12 | P1 | API | Health page with a separate worker: a fresh round shows «شغال», an old one «متأخر», whatever the API's own setting | `apps/api/test/service-health.test.mjs` |
| 13 | P0 | db | Retention deletes nothing for an unset period, refuses a malformed one, and two runs never work at once | `apps/api/test/production-extras.test.mjs` |
| 14 | P1 | API | A failed or dry retention run is not reported as a finished purge on the health page | `apps/api/test/production-extras.test.mjs` |
| 15 | P1 | db | Order photos are cleared after their period, never while a return is open; a chat picture goes with its message | `apps/api/test/order-photos.test.mjs` |
| 16 | P1 | API | Backups page shows runs and drills to administrators only, is late without a recent backup, and leaks no path | `apps/api/test/shop-reports.test.mjs`, `apps/api/test/service-health.test.mjs` |
| 17 | P0 | end to end | Restore drill replays WAL written after the base backup and proves the later change is there | `.github/workflows/images.yml` |
| 18 | P1 | end to end | Backup recovers by itself after its replication slot was invalidated, and the page warns while WAL streaming is down | `scripts/backup.test.mjs` (with stand-ins for PostgreSQL programs) |
| 19 | P0 | API | Bucket outage or a wrong stored size keeps the database copy and the picture is still served; the next round moves it | `apps/api/test/media.test.mjs` |
| 20 | P0 | API | API and worker move the same picture at the same time, or it is removed during upload: the only copy is never deleted and nothing removed stays public | `apps/api/test/media.test.mjs` |
| 21 | P0 | API | A Rider's photo is seen only by staff of the region, the Rider, and the customer whose order the Rider carries now | `apps/api/test/rider-photos.test.mjs` |
| 22 | P2 | API | Rider photo status stays right after many refusals: the approved photo is still reported as in use | `apps/api/test/rider-photos.test.mjs` |
| 23 | P1 | API | Banners: order, start and end, at most ten, hidden while the linked shop is off, edited and taken down with an audit row | `apps/api/test/banners.test.mjs` |
| 24 | P1 | API | Map tiles: key stays on the server, one outside request for many callers, Egypt only, daily limit stops calls | `apps/api/test/map-tiles.test.mjs` |
| 25 | P0 | API | Region boundary: stale version refused, history kept, a quote and an order outside the area refused | `apps/api/test/region-boundary.test.mjs` |
| 26 | P0 | API | Service switch: stops new real orders at once, open ones go on, other instances follow within 5 seconds, and it never opens what the settings close. The lists of regions that people choose from leave none out | `apps/api/test/region-rollout.test.mjs` |
| 27 | P2 | API | Services that depend on another (pickup on shop orders, shop and pharmacy chat on chat) show closed when that one is switched off | `apps/api/test/region-rollout.test.mjs`, `apps/admin/test/rollout.test.mjs` |
| 28 | P1 | portal | Emergency pause can be started, seen and lifted from the regions page whichever single service is switched off, and the services list updates | `apps/admin/test/rollout.test.mjs`, `apps/api/test/region-rollout.test.mjs` |
| 29 | P0 | API | Metrics: exact sums per Cairo day for real orders only, previous period, region scope | `apps/api/test/metrics.test.mjs` |
| 30 | P1 | API | Commission accrued includes order-anything, so accrued and collected match when a Rider has paid all | `apps/api/test/metrics.test.mjs` |
| 31 | P1 | API | Overview attention list counts real returns, and «شغالة دلوقتي» leaves out delivered orders that were disputed | `apps/api/test/overview.test.mjs`, `apps/api/test/staff-inbox.test.mjs` |
| 32 | P1 | API | Bell counts what waits in the admin's own regions and alerts each browser once | `apps/api/test/staff-inbox.test.mjs` |
| 33 | P1 | API | An open chat report on a real or scheduled order older than 24 hours stays in the bell and the overview until it is reviewed | `apps/api/test/staff-inbox.test.mjs` |
| 34 | P2 | portal | Audit page and search page show Arabic names for every event, record kind and order status, with the right link for parcels and rides | `apps/admin/test/insights.test.mjs`, `apps/admin/test/management.test.mjs` |
| 35 | P0 | API | Caller address behind the proxy, security headers, request ids and database time limits hold on the running API | `apps/api/test/trust-proxy.test.mjs`, `apps/api/test/http-headers.test.mjs`, `apps/api/test/database-limits.test.mjs` |

## Money

| # | Priority | Level | Case | Test |
|---|---|---|---|---|
| 1 | P0 | API | Real cash orders stay closed by default, and closed when a region is listed but the money rules are not set | `apps/api/test/live-cod.test.mjs` |
| 2 | P0 | API | Two-shop order from cart to commission: every amount is one ledger row, and a commission payment is confirmed as it is recorded and can be reversed | `apps/api/test/live-cod.test.mjs` |
| 3 | P1 | API | Order above the cash limit or above the open-order count is refused | `apps/api/test/live-cod.test.mjs` |
| 4 | P0 | API | Cancel at each stage: before a Rider, after assignment, after the shop was paid, after pickup | `apps/api/test/live-cancellation.test.mjs` |
| 5 | P0 | API | Cancellation races: many taps, against acceptance, payment, handover and offer acceptance | `apps/api/test/live-cancellation.test.mjs` |
| 6 | P0 | API | A delivered order is never cancelled, and a dispute keeps its money | `apps/api/test/live-cancellation.test.mjs` |
| 7 | P0 | API | One shop refuses: the rest is dispatched, paid and collected for the right amount | `apps/api/test/live-cancellation.test.mjs` |
| 8 | P1 | both apps | Customer bill lines add up to the amount to pay after one shop refuses | `packages/tayarak_api/test/cancellation_test.dart` |
| 9 | P1 | both apps | «إلغاء الطلب» that the server turned into a support request says so and is not offered again | `packages/tayarak_api/test/cancellation_test.dart` |
| 10 | P0 | API | Partial return: closed without a window, open within it, closed after the set hours, no skipped step in the database | `apps/api/test/live-returns.test.mjs` |
| 11 | P0 | API | Shop refunds the goods of a return once, and the customer confirms it | `apps/api/test/money-gaps.test.mjs` |
| 12 | P1 | both apps | Customer app offers the refund answer only after the shop recorded it, and sends it to the right row | `packages/tayarak_api/test/live_return_test.dart` |
| 13 | P0 | API | Disputed shop refund: staff reverse it and the shop records it again | `apps/api/test/money-gaps.test.mjs`, `apps/admin/test/live-return-rules.test.mjs`, `apps/admin/test/money-gaps.test.mjs` |
| 14 | P1 | API | Goods payment or commission row reversed after delivery can be recorded again with the right amount | `apps/api/test/money-gaps.test.mjs`, `apps/admin/test/money-gaps.test.mjs` |
| 15 | P0 | portal | Commission payment pressed twice or retried after a lost answer is recorded once, and the form is cleared | `apps/admin/test/money-gaps.test.mjs`, `apps/api/test/money-gaps.test.mjs` |
| 16 | P1 | API | Rider at fault pays the fee back through the platform after finance decides | `apps/api/test/money-gaps.test.mjs` |
| 17 | P1 | API | Refused order-anything purchase is paid back to the Rider by finance, never for goods not bought | `apps/api/test/money-gaps.test.mjs` |
| 18 | P1 | API | Overdue commission stops new offers only when the owner set the due days | `apps/api/test/live-returns.test.mjs` |
| 19 | P0 | db | Refund rules hold in the database whatever the API does (right parties, right amount, one live row) | `apps/api/test/money-gaps.test.mjs`, `apps/api/test/cash-ledger.test.mjs` |
| 20 | P0 | API | Customer removes an item: stock back once, fee and commission stay, double tap with two keys removes once | `apps/api/test/order-item-removal.test.mjs` |
| 21 | P0 | API | Assigned Rider reads and pays the new amount after an item was removed | `apps/api/test/order-item-removal.test.mjs` |
| 22 | P1 | both apps | Item removal in the app: confirm step, totals from the service, refusal shown in Arabic | `packages/tayarak_api/test/order_item_removal_test.dart` |
| 23 | P1 | API | Shop discount on a real two-shop order: less for the shop and less collected, fee and commission unchanged | `apps/api/test/live-shop-discounts.test.mjs` |
| 24 | P2 | API | Shop discount equal to the whole basket: the part can still be picked up and delivered with 0 to pay the shop | `apps/api/test/live-shop-discounts.test.mjs` |
| 25 | P1 | API | Substitution: concurrent approval and rejection, and an increase above the cash limit | `apps/api/test/substitutions.test.mjs` |
| 26 | P0 | API | Shop statement API: own branches only, region totals and accountant rows each in their own scope | `apps/api/test/live-returns.test.mjs` |
| 27 | P1 | portal | Shop statement page shows refunds to customers on their own line, with the right row label and waiting state | `apps/admin/test/live-shop-totals.test.mjs` |
| 28 | P1 | API | Staff sales report keeps the fee and commission of an order after its customer disputes it | `apps/api/test/shop-reports.test.mjs` |
| 29 | P1 | portal | Accountant CSV writes exact pounds and neutralises formulas | `apps/admin/test/live-ledger.test.mjs` |
| 30 | P2 | portal | Finance amount fields accept Arabic digits and refuse a third decimal with a message | `apps/admin/test/money-gaps.test.mjs` |
| 31 | P1 | both apps | Rider statement: the file has the same numbers as the screen, and a refused answer stays visible, also when the Rider leaves early | `packages/tayarak_api/test/rider_statement_test.dart` |
| 32 | P1 | API | Real statement week and month edges at Cairo midnight and across the summer-time change | `apps/api/test/live-cod.test.mjs` |
| 33 | P1 | API | Pickup order: no quote, no dispatch, no ledger row, no-show cancel only two hours after ready | `apps/api/test/shop-pickup.test.mjs` |
| 34 | P1 | end to end | Support cancels a real order in the portal and a shop closes an old stuck one | `apps/admin/e2e/portal.spec.ts` |
| 35 | P0 | real phone | Full cash trip on two real phones: two shops, one refuses, one item removed, Rider pays, delivers, customer returns one item, shop refunds, commission paid; the amounts agree on every screen and in the portal | By hand on a real phone |

## Dispatch and the trip

| # | Priority | Level | Case | Test |
|---|---|---|---|---|
| 1 | P0 | API | A real order is offered only after the shop accepts it, and the search clock starts then | `apps/api/test/dispatch-retry.test.mjs` |
| 2 | P0 | API | The order goes to the nearest Rider first and to farther ones as the circle grows; the search survives an API restart | `apps/api/test/search-radius.test.mjs` |
| 3 | P0 | API | Two Riders accept together: exactly one 201 and one 409, one active assignment, and the late one is told clearly | `apps/api/test/search-radius.test.mjs`, `apps/api/test/dispatch-retry.test.mjs` |
| 4 | P0 | API | An order past its deliveryBy can still be accepted, offered by staff, and found by a Rider who comes online | `apps/api/test/dispatch-retry.test.mjs` |
| 5 | P0 | API | A Rider carrying one late order still receives other offers within capacity | `apps/api/test/dispatch-retry.test.mjs` |
| 6 | P0 | API | The same Rider accepts twice, with the same key and with a new key: one assignment and a success answer | `apps/api/test/dispatch-retry.test.mjs` |
| 7 | P0 | API | Accept is refused when it breaks weight, volume, cargo, shop readiness, deadline or cash limit | `apps/api/test/phase3.test.mjs` |
| 8 | P1 | API | A second order is added only within the detour limits, and pickups stay before deliveries | `apps/api/test/phase3.test.mjs` |
| 9 | P0 | API | Accept against a whole-order cancellation at the same moment never leaves an assigned cancelled order | `apps/api/test/live-cancellation.test.mjs` |
| 10 | P1 | API | Accept against going offline or rejecting at the same moment | `apps/api/test/phase3.test.mjs` |
| 11 | P1 | API | A Rider who said no is not asked again until staff restart the search; staff can offer the order to one Rider | `apps/api/test/dispatch-retry.test.mjs` |
| 12 | P2 | API | More than 20 Riders near the shop, the nearest 20 unable to take it: the 21st is asked | `apps/api/test/search-radius.test.mjs`, `apps/api/test/rides.test.mjs` |
| 13 | P0 | API | An offline Rider, one without consent, or one with a stale position is never offered an order | `apps/api/test/search-radius.test.mjs`, `apps/api/test/phase3.test.mjs` |
| 14 | P1 | API | The road server is missing, slow or wrong: no guessed distance, and the search continues afterwards | `apps/api/test/phase3.test.mjs` |
| 15 | P1 | API | The 7th route read in a minute still returns the stops; only the road line is missing | `apps/api/test/phase3.test.mjs` |
| 16 | P0 | API | The route goes only to its own Rider or the area's staff, and is hidden once consent, grant or assignment changes | `apps/api/test/phase3.test.mjs` |
| 17 | P1 | API | Staff undo a shop payment: the shop is back on the Rider's route, the Rider pays again, and the order is delivered | `apps/api/test/dispatch-retry.test.mjs` |
| 18 | P1 | API | One shop refuses late: its pickup leaves the Rider's route and the amounts change | `apps/api/test/live-cancellation.test.mjs` |
| 19 | P0 | API | Customer tracking shows only their own order, never another customer's stops, and an old position as old | `apps/api/test/order-tracking.test.mjs` |
| 20 | P1 | API | The arrival estimate counts the remaining legs, is cached, falls back to the plan, and ends at cancellation or delivery | `apps/api/test/order-tracking.test.mjs` |
| 21 | P2 | API | The amount to pay the shop on the offer card equals what the payment step accepts, also with a shop discount | `apps/api/test/live-shop-discounts.test.mjs` |
| 22 | P1 | API | Performance figures by Cairo day, with a delivery near midnight, empty figures explained, and own figures only | `apps/api/test/rider-performance.test.mjs` |
| 23 | P2 | API | The tariff preview recomputes recent orders exactly and shows what a new tariff changes | `apps/api/test/tariff-preview.test.mjs` |
| 24 | P0 | Rider app | A whole real trip on the map: accept, pay and pick up, deliver, one button at a time | `apps/rider/test/quick_trip_test.dart` |
| 25 | P0 | Rider app | Accept fails with 503, 0 or 429 while a trip is in hand: the trip stays and the message is clear | `apps/rider/test/resilience_test.dart` |
| 26 | P1 | Rider app | The route read fails right after paying the shop: the next step is still the customer | `apps/rider/test/resilience_test.dart` |
| 27 | P1 | Rider app | A staff offer counts down; an open offer says it waits for the answer | `apps/rider/test/v5_screens_test.dart` |
| 28 | P0 | Rider app | Going online: consent, GPS off, permission refused, GPS lost during sharing, and coming back to the app | `apps/rider/test/device_position_test.dart`, `apps/rider/test/go_online_test.dart`, `apps/rider/test/qa_1_0_0_test.dart` |
| 29 | P2 | Rider app | The parcel trip card: sender, recipient and return wording | `apps/rider/test/parcel_trip_test.dart` |
| 30 | P2 | Rider app | The trip, the stops list and tracking in English with the server's own labels, at 320 px and text size 2 | `apps/rider/test/language_test.dart`, `apps/rider/test/parcel_trip_test.dart` |
| 31 | P1 | customer app | Customer tracking shows an arrival time only when the service has one, and says the shop answers first | `apps/customer/test/design_v5_test.dart` |
| 32 | P1 | both apps | The shared tracking screen keeps one map between readings, survives a network failure, and forgets the position when the order is over | `packages/tayarak_api/test/tracking_test.dart` |
| 33 | P1 | portal | /operations: a refused offer or a failed route read keeps the waiting orders and the Riders list | `apps/admin/test/dispatch-actions.test.mjs` |
| 34 | P1 | portal | /operations: the map draws again after all Riders were offline, and changing the area removes the old Riders | `apps/admin/test/dispatch-actions.test.mjs` |
| 35 | P0 | real phone | On a real phone: accept, lock the screen, ride 2 km, lose the network for a minute; the position resumes and the customer sees it move | By hand on a real phone |

## Chat, support, notices and reviews

| # | Priority | Level | Case | Test |
|---|---|---|---|---|
| 1 | P0 | customer app | With a product in the cart, a customer can open «كلّم طيارك», fill the help form and send it: one POST support/tickets, the cart does not open | `apps/customer/test/floating_cart_routes_test.dart` |
| 2 | P1 | customer app | The cart bar never overlaps the bottom button on return, address, parcel, order-anything and account forms, with the keyboard open and closed | `apps/customer/test/floating_cart_routes_test.dart` |
| 3 | P1 | customer app | A pharmacy or shop chat opened from its real entry has no cart bar over the message box | `apps/customer/test/floating_cart_routes_test.dart` |
| 4 | P0 | API | Order chat: only the parties read and write; a retry with the same key sends once; unread counts, paging, block, report, retention and closed gates | `apps/api/test/chat.test.mjs` |
| 5 | P0 | API | Rider-shop chat, «محادثاتي» and the staff inbox keep each party in its own scope; hold and support messages | `apps/api/test/chat-inbox.test.mjs` |
| 6 | P1 | API | A real order delivered through the endpoints: customer, Rider and shop read every conversation for 24 hours, can report, cannot write; 404 after 24 hours; a Rider who released the order gets 404 at once | `apps/api/test/live-cod.test.mjs` |
| 7 | P1 | API | Reading a conversation marks its notices as read, and leaves later messages and other conversations new | `apps/api/test/live-cod.test.mjs`, `apps/api/test/anything-chat.test.mjs` |
| 8 | P2 | API | Each side stops and reopens the messages: only the side that stopped them can reopen, and the other side is told so | `apps/api/test/live-cod.test.mjs`, `apps/api/test/shop-chat.test.mjs`, `packages/tayarak_api/test/chat_inbox_test.dart`, `apps/admin/test/chat.test.mjs` |
| 9 | P2 | API | Notices paging reaches every visible notice once when 20 or more hidden ones come first | `apps/api/test/live-cod.test.mjs` |
| 10 | P1 | API | Order-anything chat opens only for the customer and the accepting Rider, closes at the end, and is gone a day later | `apps/api/test/anything-chat.test.mjs` |
| 11 | P0 | API | Pharmacy and shop chat are closed by default, open per region, and only the customer and that shop read text and photos | `apps/api/test/pharmacy-chat.test.mjs`, `apps/api/test/shop-chat.test.mjs` |
| 12 | P1 | API | A picture message is sent once, gives one notice, and cannot be read through another conversation | `apps/api/test/order-photos.test.mjs` |
| 13 | P1 | db | Chat retention deletes only what is old enough and keeps reported and live conversations | `apps/api/test/chat-retention.test.mjs`, `apps/api/test/pharmacy-chat.test.mjs` |
| 14 | P0 | API | Push: each notice once, only a title and ids, never the message text, not for a message already read; a phone moves to whoever signed in last and is forgotten at sign-out | `apps/api/test/push.test.mjs` |
| 15 | P1 | API | Browser alerts reach the shop once, encrypted, and a browser that is gone is forgotten | `apps/api/test/web-push.test.mjs` |
| 16 | P1 | portal | Clicking a browser alert moves an open shop tab to the order or chat without signing out | `apps/admin/test/browser-push.test.mjs` |
| 17 | P1 | API | The staff bell counts only the admin's own regions and alerts each browser once for a new item | `apps/api/test/staff-inbox.test.mjs` |
| 18 | P0 | API | Help requests: customer to support and back, internal notes hidden, region scope, limits and paging | `apps/api/test/support.test.mjs` |
| 19 | P2 | API | Support finds an order by phone or code typed with Arabic digits | `apps/api/test/support.test.mjs` |
| 20 | P1 | portal | Portal: a help request refused with 409 keeps the text and shows the real reason | `apps/admin/test/support.test.mjs`, `apps/admin/test/recovery.test.mjs` |
| 21 | P1 | portal | Portal chat: send, photo, report, block and hold pressed during a background refresh still act; a changed filter is applied at once | `apps/admin/test/chat.test.mjs` |
| 22 | P1 | portal | Portal chat and staff inbox: older messages stay on the screen through the background refresh | `apps/admin/test/chat.test.mjs` |
| 23 | P1 | both apps | App chat: older messages stay on the screen through the 5-second refresh | `packages/tayarak_api/test/chat_inbox_test.dart` |
| 24 | P0 | both apps | App chat: a send with a lost answer is retried with the same key and text; shown messages count as read | `packages/tayarak_api/test/chat_test.dart` |
| 25 | P1 | both apps | App chat at twice the text size has no overflow and keeps the two sides apart | `packages/tayarak_api/test/chat_test.dart` |
| 26 | P1 | both apps | A notice opens the right page (order, route, ride) and «قريت الكل» reads only what is on the screen | `packages/tayarak_api/test/notifications_test.dart` |
| 27 | P1 | both apps | Tapping an order-anything push opens that request or its chat, and the notice is in the list | `packages/tayarak_api/test/push_test.dart`, `packages/tayarak_api/test/notifications_test.dart`, `apps/customer/test/anything_test.dart`, `apps/rider/test/anything_test.dart` |
| 28 | P2 | both apps | With the app in English, notices and chat times have no Arabic | `packages/tayarak_api/test/chat_inbox_test.dart`, `packages/tayarak_api/test/notifications_test.dart` |
| 29 | P1 | Rider app | Rider app: the Rider talks to a shop, sees read receipts, support messages and a staff hold; «محادثاتي» opens each conversation | `packages/tayarak_api/test/chat_inbox_test.dart` |
| 30 | P0 | API | Reviews: only the customer of a delivered order, once with one edit, inside the window; reports, appeals and moderation by region with audit | `apps/api/test/reviews.test.mjs`, `apps/api/test/anything-tracking-reviews.test.mjs` |
| 31 | P1 | API | The review moderation queue shows every undecided report and appeal, also after more than 50 handled ones | `apps/api/test/reviews.test.mjs`, `apps/admin/test/reviews.test.mjs` |
| 32 | P0 | API | Referrals: one code per friend, abuse checks, two-person start, one credit after the first delivered order, revocation | `apps/api/test/referrals.test.mjs`, `packages/tayarak_api/test/referral_test.dart` |
| 33 | P0 | API | Promotions: rules, two-person approval, shop consent, limits under concurrent orders, codes shown only while real orders accept them | `apps/api/test/promotions.test.mjs`, `apps/api/test/offers.test.mjs` |
| 34 | P1 | end to end | Support agent end to end in the browser: open the staff chats page, a conversation, a hold and a report decision | The report decision: `apps/admin/e2e/reports.spec.ts`, `apps/admin/test/chat.test.mjs`. The conversation and the hold in a browser: none |
| 35 | P0 | real phone | On a real phone with the app closed, a chat push arrives with sound, opens its conversation, and a picture from the camera is sent and seen by the other side | By hand on a real phone |

## «اطلب أي حاجة», parcels and rides

| # | Priority | Level | Case | Test |
|---|---|---|---|---|
| 1 | P0 | API | Order anything, full journey: quote, confirm, Rider accepts, receipt with photo, delivery; every amount (goods, fee, commission, cash) is on the ledger | `apps/api/test/anything-orders.test.mjs` |
| 2 | P0 | customer app | Order anything: a price that ran out is asked for again with a new key, and the new one can be confirmed | `apps/customer/test/anything_test.dart` |
| 3 | P0 | API | Order anything: a stale or changed quote is refused and open requests per customer are limited | `apps/api/test/anything-orders.test.mjs` |
| 4 | P0 | API | Order anything: other customers, other Riders and staff of other regions cannot read or change a request | `apps/api/test/anything-orders.test.mjs` |
| 5 | P1 | API | Order anything: forbidden goods are refused by whole word, and the customer reads why in plain words | `apps/api/test/anything-orders.test.mjs`, `apps/customer/test/anything_test.dart` |
| 6 | P0 | API | Order anything: the customer cancels until purchase, and only through support afterwards | `apps/api/test/anything-orders.test.mjs` |
| 7 | P0 | db | Order anything: Rider cash limit, staff assignment checks and database rules hold | `apps/api/test/anything-orders.test.mjs` |
| 8 | P0 | end to end | Order anything: a budget request, purchase or cancellation appears in the notices list, and tapping its push opens the request (customer and Rider) | `apps/api/test/anything-chat.test.mjs`, `packages/tayarak_api/test/push_test.dart`, `apps/customer/test/anything_test.dart`, `apps/rider/test/anything_test.dart` |
| 9 | P1 | customer app | Order anything: phone back and app-bar back on steps 2 and 3 return one step and keep the list | `apps/customer/test/anything_test.dart` |
| 10 | P1 | customer app | Order anything: own spending limit typed in Arabic digits is accepted; switching to a vehicle with a lower limit chooses a valid limit | `apps/customer/test/anything_test.dart` |
| 11 | P0 | Rider app | Order anything: the Rider records a purchase only with a photo and an amount within the limit, also with Arabic digits | `apps/rider/test/anything_test.dart` |
| 12 | P1 | Rider app | Order anything: the home tile shows a new nearby request, and drops a cancelled one, without leaving the screen | `apps/rider/test/anything_test.dart` |
| 13 | P0 | API | Refused purchase (D19): support confirms, the customer is paused, finance pays the Rider back once | `apps/api/test/money-gaps.test.mjs` |
| 14 | P1 | customer app | A paused customer reads 'contact support' on a request, a parcel and a ride, and support's private note never reaches the customer or the Rider | `apps/customer/test/customer_ride_test.dart`, `apps/customer/test/anything_test.dart`, `apps/api/test/money-gaps.test.mjs` |
| 15 | P0 | API | Request chat opens on acceptance for the customer and that Rider only, and closes for writing at the end | `apps/api/test/anything-chat.test.mjs` |
| 16 | P1 | API | Request chat works for the next Rider after the first one blocked it and gave the request back; canChat is false while the region's chat switch is off | `apps/api/test/anything-chat.test.mjs`, `apps/api/test/region-rollout.test.mjs` |
| 17 | P0 | API | Parcel paid by the sender: price, order, pickup with the fee, delivery with the code, ledger rows | `apps/api/test/parcels.test.mjs` |
| 18 | P0 | API | Parcel paid by the recipient at the door: fee taken once, cash limit respected | `apps/api/test/parcels.test.mjs`, `packages/tayarak_api/test/rider_parcel_test.dart` |
| 19 | P0 | API | Failed parcel delivery comes back to the sender with the same code and the return fee | `apps/api/test/parcels.test.mjs` |
| 20 | P0 | API | Parcel code locks after five wrong tries sent one by one, and support unlocks it | `apps/api/test/parcels.test.mjs`, `packages/tayarak_api/test/rider_parcel_test.dart` |
| 21 | P0 | API | Parcel code locks when many wrong tries arrive at the same moment | `apps/api/test/parcels.test.mjs` |
| 22 | P0 | both apps | Send parcel: a price that ran out is asked for again and the sender reviews it before sending | `packages/tayarak_api/test/parcel_test.dart` |
| 23 | P2 | both apps | Send parcel: when the addresses fail to load, the sender can retry on the same screen | `packages/tayarak_api/test/parcel_test.dart` |
| 24 | P1 | Rider app | The Rider types the parcel code in Arabic digits and the handover is accepted | `packages/tayarak_api/test/rider_parcel_test.dart` |
| 25 | P1 | API | Parcel photos: optional, limited in number, private to the parties, and cleared after the retention days | `apps/api/test/parcels.test.mjs` |
| 26 | P1 | API | Receipt photo of a long-finished request is cleared while the amount and ledger stay | `apps/api/test/anything-orders.test.mjs` |
| 27 | P0 | API | Personal ride: fare, search, accept, arrival, start without a code, exact cash fare, commission on the ledger | `apps/api/test/rides.test.mjs` |
| 28 | P0 | API | Personal ride: two Riders accept together and exactly one gets it | `apps/api/test/rides.test.mjs` |
| 29 | P1 | API | A Rider holding a request gets no ride, and a Rider with a ride in hand cannot take a request | `apps/api/test/rides.test.mjs` |
| 30 | P0 | customer app | Personal ride: an expired fare is asked for again and never sent | `apps/customer/test/customer_ride_test.dart` |
| 31 | P0 | API, both apps | Personal ride: the price is agreed inside its limits; one Rider gets the ride when one accepts as the customer chooses another; the Rider sees the cash only | `apps/api/test/rides.test.mjs`, `apps/customer/test/customer_ride_test.dart`, `apps/rider/test/rider_ride_test.dart` |
| 32 | P0 | API | Region switches close new requests, parcels and rides while open ones can finish | `apps/api/test/region-rollout.test.mjs`, `apps/api/test/parcels.test.mjs` |
| 33 | P2 | portal | Staff assign and cancel a request: the Rider reads that a job was given to them, and the customer reads the staff reason | `apps/api/test/anything-orders.test.mjs`, `apps/customer/test/anything_test.dart` |
| 34 | P1 | portal | Portal parcels: staff cancel only before pickup and unlock only a tried code | `apps/admin/test/parcels.test.mjs` |
| 35 | P1 | real phone | On a real phone: take the receipt and parcel photos with the camera, type codes on an Arabic keyboard, lose the network between steps, and tap a push with the app closed | By hand on a real phone |
| 36 | P0 | Rider app | Personal ride: the ride in hand opens on its map after accepting, with each step on the sheet; the list keeps it with «افتح الخريطة», and the map closes when the ride ends, whoever ended it | `apps/rider/test/rider_ride_test.dart` |
| 37 | P1 | customer app | Personal ride: the home's bar says how the ride is going, and leaves the home when the ride is over, also after the ride's page took the place of the request | `apps/customer/test/customer_ride_test.dart` |
| 38 | P1 | customer app | All eight services are always on the home; one that is closed in the area says so when pressed, a failed read says so and offers another try, and an emptied cart keeps the area | `apps/customer/test/home_test.dart`, `apps/customer/test/customer_ride_test.dart`, `apps/customer/test/parcels_test.dart`, `apps/customer/test/pharmacy_chat_test.dart` |

## Accounts and access

| # | Priority | Level | Case | Test |
|---|---|---|---|---|
| 1 | P0 | API | A recovery code sent to the customer's mailbox can never reset the Rider or shop on the same number (role RIDER, role MERCHANT, no role) | `apps/api/test/phone-per-side.test.mjs` |
| 2 | P0 | API | Every order read refuses another customer, shop, Rider and an out-of-region admin, and leaks no address | `apps/api/test/order-isolation.test.mjs` |
| 3 | P0 | API | One customer's or shop's order never shows in another's lists | `apps/api/test/order-isolation.test.mjs` |
| 4 | P0 | API | Generated sweep: every registered route without @Public answers 401 with no token, and staff routes answer 403 to CUSTOMER, RIDER and MERCHANT | `apps/api/test/route-guards.test.mjs` |
| 5 | P0 | API | Same phone as customer and Rider: each app signs in to its own account, and a second account of the same side is refused | `apps/api/test/phone-per-side.test.mjs` |
| 6 | P0 | API | Customer deletion is refused with an order-anything request OPEN, ACCEPTED or PURCHASED; Rider deletion refused with ACCEPTED or PURCHASED | `apps/api/test/anything-orders.test.mjs` |
| 7 | P0 | API | Rider with kept delivery fees and all commission paid can delete the account; unpaid commission, unpaid fault charge or goods cash refuses it | `apps/api/test/anything-orders.test.mjs` |
| 8 | P0 | API | Account deletion from the app and the web page works for a clean account and is refused with an open order | `apps/api/test/accounts.test.mjs`, `apps/api/test/live-cancellation.test.mjs` |
| 9 | P0 | API | Customer email sign-up: code, name, phone, password, then signed in and can fill a cart | `apps/api/test/customer-sign-up.test.mjs` |
| 10 | P0 | API | Rider sign-up on one page with no code: can look but not work until approved; a declined Rider is closed | `apps/api/test/rider-sign-up.test.mjs` |
| 11 | P1 | API | Sign-up with keepSignedIn returns a refresh token, and reopening the app keeps the person signed in | `apps/api/test/customer-sign-up.test.mjs`, `apps/api/test/rider-sign-up.test.mjs`, `packages/tayarak_api/test/session_test.dart` |
| 12 | P0 | API | Refresh token rotates; reuse of an old one ends the session | `apps/api/test/accounts.test.mjs` |
| 13 | P0 | API | Codes: five wrong guesses, one a minute, daily limit per address, and parallel requests cannot pass the limits | `apps/api/test/accounts.test.mjs`, `apps/api/test/rider-sign-up.test.mjs` |
| 14 | P0 | API | Recovery and activation answers do not tell whether a phone or email has an account | `apps/api/test/accounts.test.mjs`, `apps/api/test/rider-sign-up.test.mjs` |
| 15 | P0 | API | Password-guess limits per phone and per IP hold and reset as designed | `apps/api/test/accounts.test.mjs`, `apps/api/test/attempt-limits.test.mjs` |
| 16 | P0 | API | Staff second step: enrolment only before it is on, guesses stopped, recovery by phone refused | `apps/api/test/accounts.test.mjs` |
| 17 | P0 | API | An admin manages people only in their own regions and below their level; disabling an account ends its sessions | `apps/api/test/accounts.test.mjs` |
| 18 | P1 | API | Join requests: public form accepted, the same form sent twice is one request and no answer tells who applied, only the region's staff decide, and a closed request stays closed | `apps/api/test/join-requests.test.mjs` |
| 19 | P1 | API | Deleting the customer account leaves the shop/Rider's setup and recovery codes on the same number working | `apps/api/test/phone-per-side.test.mjs` |
| 20 | P1 | API | Ending sessions, a password reset or a phone change removes the other devices' push tokens | `apps/api/test/push.test.mjs`, `apps/api/test/customer-sign-up.test.mjs` |
| 21 | P1 | API | A code typed in Arabic-Indic digits is accepted by recovery, sign-up, activation and second step | `apps/api/test/accounts.test.mjs` |
| 22 | P1 | API | Audit rows record who, from where and why for sign-in, password, phone, session and deletion events | `apps/api/test/audit-origin.test.mjs`, `apps/api/test/accounts.test.mjs` |
| 23 | P0 | both apps | Session store: login keeps the token, a new launch restores it, sign-out clears it, simultaneous reads share one renewal | `packages/tayarak_api/test/session_test.dart` |
| 24 | P1 | both apps | Phone clock 1 hour ahead or behind: sign-in works and requests do not renew the token each time | `packages/tayarak_api/test/session_test.dart` |
| 25 | P1 | Rider app | App opened offline shows no connection with retry and signs in by itself when the network returns | `apps/rider/test/resilience_test.dart`, `packages/tayarak_api/test/accounts_test.dart` |
| 26 | P1 | customer app | The same offline start in the customer app, with an order being delivered | `apps/customer/test/qa_1_0_0_test.dart` |
| 27 | P1 | both apps | Six code boxes accept Arabic digits, paste and one-time-code autofill | `packages/tayarak_api/test/ui_test.dart` |
| 28 | P1 | both apps | An easy password or one with the phone number shows a password message, not a wrong-code message, in recovery, activation and change password | `packages/tayarak_api/test/accounts_test.dart` |
| 29 | P0 | portal | Portal: wrong role is signed out, sign-out drops in-flight reads, a refused sign-in names the problem | `apps/admin/test/web-session.test.mjs` |
| 30 | P1 | portal | Portal /delete-account: phone in 010, +20, 0020 and Arabic digits; asks which account when both match | `apps/admin/test/accounts.test.mjs` (the number, not the choice of account) |
| 31 | P1 | both apps | Change phone: code goes to the email, the screen shows the right validity, other sessions end, old number no longer signs in | `packages/tayarak_api/test/accounts_test.dart` (the screen, not the whole change) |
| 32 | P2 | API | A customer without an email can add one, then change the phone and recover the password | None: not possible today: an owner decision |
| 33 | P2 | both apps | Account screens at 320 px wide, text size 2 and in English: no overflow, code boxes readable | `packages/tayarak_api/test/email_account_test.dart` (sign-in, sign-up and recovery; not the account page) |
| 34 | P0 | real phone | Real phones: sign-up email arrives, Arabic keyboard number pad, code autofill, app killed and reopened, Rider reopened with weak signal | By hand on a real phone |
| 35 | P1 | end to end | Full journey: Rider signs up in the app, admin approves in the portal, Rider goes online, takes and delivers an order, settles, then deletes the account | None |

## Ordering

| # | Priority | Level | Case | Test |
|---|---|---|---|---|
| 1 | P0 | API | Real order from cart to commission over two shops: stock, amounts and the cash ledger agree | `apps/api/test/live-cod.test.mjs` |
| 2 | P0 | API | Real order sent twice with the same key answers with the same order, also when it filled the open-order limit or the region closed meanwhile | `apps/api/test/live-cod.test.mjs` |
| 3 | P0 | db | Two customers buy the last unit at the same time: one order, stock never below zero | `apps/api/test/phase2.test.mjs` |
| 4 | P0 | db | A failing product in one shop rolls back all stock, snapshots and the cart | `apps/api/test/phase2.test.mjs` |
| 5 | P0 | both apps | One-screen cart: a new quantity gives a new price for that cart version, and the order carries both | `packages/tayarak_api/test/one_screen_cart_test.dart` |
| 6 | P0 | both apps | One-screen cart: a price for the old cart that arrives late is never shown | `packages/tayarak_api/test/one_screen_cart_test.dart` |
| 7 | P0 | both apps | One-screen cart: a lost price reply followed by a quantity or address edit still gets a price (new key) | `packages/tayarak_api/test/one_screen_cart_test.dart` |
| 8 | P0 | both apps | One-screen cart: a price refused with 409 is asked again and the next tap orders | `packages/tayarak_api/test/one_screen_cart_test.dart` |
| 9 | P0 | both apps | «حدد ميعاد» then a vehicle, address or quantity change: the picker, the button and scheduledFor agree, with slots closed and open | `packages/tayarak_api/test/one_screen_cart_test.dart`, `packages/tayarak_api/test/slot_picker_test.dart` |
| 10 | P0 | both apps | Every checkout refusal is visible on a 360x640 phone with a long cart, at text sizes 1 and 2 | `packages/tayarak_api/test/one_screen_cart_test.dart` |
| 11 | P1 | both apps | Addresses fail to load in the cart: a retry brings the address and the price | `packages/tayarak_api/test/one_screen_cart_test.dart` |
| 12 | P1 | both apps | The address used in the last order is chosen at the next checkout | `packages/tayarak_api/test/one_screen_cart_test.dart` |
| 13 | P0 | both apps | No saved address: the cart opens the form and comes back with the new address and its price | `packages/tayarak_api/test/qa_1_0_0_apps_test.dart` |
| 14 | P1 | API | Eleven prices in one minute: a clear 'wait' message, and normal cart editing never reaches the limit | `apps/api/test/live-cod.test.mjs`, `packages/tayarak_api/test/one_screen_cart_test.dart` |
| 15 | P0 | API | Price and stock change between cart and order: the customer must accept the new price, and an old quantity is refused | `apps/api/test/phase2.test.mjs` |
| 16 | P0 | customer app | A cart line whose size is gone, or with a new price and short stock, can be removed with a visible button and the cart is usable again | `apps/customer/test/cart_test.dart` |
| 17 | P0 | API | Sizes and add-ons: server price, one line per choice, minimum and maximum, snapshot on the order | `apps/api/test/product-options.test.mjs` |
| 18 | P1 | customer app | A sized product on the category page, in search and in favourites shows «من …» and opens the sheet | `apps/customer/test/home_discovery_test.dart`, `apps/api/test/home-discovery.test.mjs`, `apps/api/test/discovery.test.mjs` |
| 19 | P1 | customer app | A shop with more than 50 products: load more, sections, and a favourite or an offer from the second page opens its sheet | `apps/customer/test/recovery_flows_test.dart` |
| 20 | P1 | customer app | Food type chips: quick taps and a failed request always end with the shops of the chosen chip | `apps/customer/test/design_v5_test.dart` |
| 21 | P1 | customer app | Changing the area empties the cart on the server and in the red bar | `apps/customer/test/recovery_flows_test.dart` |
| 22 | P0 | customer app | «اطلب تاني» adds once, and the cart bar shows the new count and opens the cart | `packages/tayarak_api/test/favorites_test.dart` |
| 23 | P1 | API | «اطلب تاني» after a customer removal, a shop removal and a replacement offers only what the order still held | `apps/api/test/order-item-removal.test.mjs`, `apps/api/test/product-options.test.mjs` |
| 24 | P0 | customer app | Quick taps on plus and minus with slow or lost replies: one request at a time and no double add | `apps/customer/test/cart_test.dart`, `apps/customer/test/recovery_flows_test.dart` |
| 25 | P1 | customer app | Search: Arabic spelling, a late answer, words typed before the area loads, and «مفتوح دلوقتي» with more than 40 matches | `apps/api/test/discovery.test.mjs`, `apps/customer/test/discovery_test.dart` |
| 26 | P0 | API | Pickup order: one shop only, no fee, ready time, collected, no-show after two hours, stock back | `apps/api/test/shop-pickup.test.mjs` |
| 27 | P2 | API | Pickup order accepted by the shop: the list, the details and the cancel route agree | `apps/api/test/shop-pickup.test.mjs` |
| 28 | P0 | API | Missing items and replacements: totals, stock, the customer's answer, expiry, races | `apps/api/test/substitutions.test.mjs` |
| 29 | P1 | customer app | The order's page after a removal or replacement: units left, options, and lines that add up to the shop total | `apps/customer/test/connected_test.dart`, `packages/tayarak_api/test/order_item_removal_test.dart` |
| 30 | P1 | API | Scheduled orders: slot capacity under parallel checkouts, dispatch start, hold or take stock, place given back once | `apps/api/test/scheduled-orders.test.mjs` |
| 31 | P1 | API | Branch hours and closures in Cairo time over the summer-time change: cart, price and order refused while shut, open orders carry on | `apps/api/test/branch-hours.test.mjs`, `apps/admin/test/branch-hours.test.mjs` |
| 32 | P1 | API | Offers: only deals that can be ordered now, never a change in what is paid, end time respected | `apps/api/test/offers.test.mjs` |
| 33 | P1 | portal | Quick product: a failed picture, then another product or an edited price is really saved | `apps/admin/test/menu.test.mjs` (the rule, not the form) |
| 34 | P2 | portal | CSV import: refused lines, their numbers and the file errors read in Arabic; Arabic digits in price and quantity; a blank cell against a missing column; a semicolon file from Excel | `apps/api/test/catalog-import.test.mjs`, `apps/admin/test/catalog-csv.test.mjs` |
| 35 | P0 | real phone | On a real phone over a slow network: open a shop, add, change quantity and vehicle, confirm in airplane mode, reconnect and confirm again: one order, clear messages | By hand on a real phone |

## Rider app

| # | Priority | Level | Case | Test |
|---|---|---|---|---|
| 1 | P0 | Rider app | Go online: consent, first GPS fix sent, sharing continues | `apps/rider/test/go_online_test.dart` |
| 2 | P0 | Rider app | Without consent nothing is sent and the Rider stays offline | `apps/rider/test/resilience_test.dart` |
| 3 | P0 | Rider app | Online with no position sent within two minutes shows a warning | `apps/rider/test/device_position_test.dart` |
| 4 | P1 | Rider app | GPS switched off while sharing: sharing stops and the app says so | `apps/rider/test/device_position_test.dart` |
| 5 | P0 | Rider app | App returns to the front while online: state is read and a position is sent | `apps/rider/test/qa_1_0_0_test.dart` |
| 6 | P0 | Rider app | Full trip: accept, pay the shop and pick up, deliver and collect, all on the map | `apps/rider/test/quick_trip_test.dart` |
| 7 | P0 | Rider app | Accept, lose the answer, tap again: same key, the trip opens, no 'another Rider' message | `apps/rider/test/resilience_test.dart` |
| 8 | P1 | Rider app | Offer gone (409): says why, disappears, the current trip stays | `apps/rider/test/resilience_test.dart` |
| 9 | P0 | API | Two Riders accept the same ride together: exactly one wins | `apps/api/test/rides.test.mjs` |
| 10 | P1 | both apps | Offer countdown follows the service clock when the phone clock is wrong | `packages/tayarak_api/test/reliability_test.dart` |
| 11 | P0 | both apps | Sign in and restore a session with the phone clock one hour ahead | `packages/tayarak_api/test/session_test.dart` |
| 12 | P0 | both apps | Two requests at once with an old token share one renewal | `packages/tayarak_api/test/session_test.dart` |
| 13 | P0 | both apps | A read is resent once after a dropped connection; a write is never resent by itself | `packages/tayarak_api/test/client_retry_test.dart` |
| 14 | P1 | both apps | TLS handshake failure is shown as no connection on every screen | `packages/tayarak_api/test/session_test.dart` |
| 15 | P2 | both apps | Photo or receipt upload offline with an old token says no connection, not session ended | `packages/tayarak_api/test/session_test.dart` |
| 16 | P1 | Rider app | Shop still preparing: the button waits and nothing is sent | `apps/rider/test/quick_trip_test.dart` |
| 17 | P0 | API | Exact shop payment, collection and commission in the ledger for a two-shop order, repeated calls replay | `apps/api/test/live-cod.test.mjs` |
| 18 | P1 | Rider app | Delivered screen shows the fee less the commission recorded on that order | `apps/rider/test/v5_screens_test.dart` |
| 19 | P1 | both apps | Statement by week and month, and copying the file | `packages/tayarak_api/test/rider_statement_test.dart` |
| 20 | P1 | both apps | A refused or offline 'received' answer on the statement shows the reason, and the retry uses the same key | `packages/tayarak_api/test/rider_statement_test.dart` |
| 21 | P0 | both apps | Commission overdue state and due day are read, and an older service counts as not overdue | `packages/tayarak_api/test/live_statement_test.dart` |
| 22 | P1 | Rider app | Rider profile photo: a failed send is repeated with the same photo and key | `apps/rider/test/rider_photo_test.dart` |
| 23 | P1 | Rider app | A parcel stop opens the parcels screen, never the shop payment | `apps/rider/test/parcel_trip_test.dart` |
| 24 | P1 | Rider app | Parcel trip wording: no shop words on pickup; the return leg says back to the sender | `apps/rider/test/parcel_trip_test.dart` |
| 25 | P0 | both apps | Parcel handover code: wrong code explained, right code with the fee goes through | `packages/tayarak_api/test/rider_parcel_test.dart` |
| 26 | P0 | Rider app | Order anything: a purchase needs a receipt photo and an amount within the limit | `apps/customer/test/anything_test.dart` |
| 27 | P0 | Rider app | Order anything: the Rider sees the pinned shop and the destination on a map when no shop name was given | `apps/rider/test/anything_test.dart` |
| 28 | P0 | both apps | Arabic-Indic digits are accepted in every code and amount field | `packages/tayarak_api/test/ui_test.dart`, `apps/rider/test/anything_test.dart`, `packages/tayarak_api/test/rider_parcel_test.dart` |
| 29 | P1 | Rider app | A refused ride price says why and the offer stays | `apps/rider/test/rider_ride_test.dart` |
| 30 | P0 | both apps | Chat: an uncertain send retries with the same key and text | `packages/tayarak_api/test/chat_test.dart` |
| 31 | P1 | both apps | Chat: loaded older messages stay after the 5-second refresh | `packages/tayarak_api/test/chat_inbox_test.dart` |
| 32 | P1 | Rider app | Tapping an offer notice or push from any tab or the open map lands on the offers | `apps/rider/test/resilience_test.dart` |
| 33 | P1 | Rider app | Problem sheet: the tapped kind is preselected in the support form | `apps/rider/test/resilience_test.dart` |
| 34 | P1 | Rider app | Every tab is usable at 360x780 with double text, at 320x568, and sideways | `apps/rider/test/resilience_test.dart`, `apps/rider/test/parcel_trip_test.dart` (the trip page, not every tab) |
| 35 | P0 | real phone | Real phone: foreground notification while online, app swiped away, battery saver, back button on the trip map, push tap from the lock screen | By hand on a real phone |

## Customer app

| # | Priority | Level | Case | Test |
|---|---|---|---|---|
| 1 | P1 | customer app | Guest opens home, search and each tab: home is usable, search and account actions ask to sign in, no overflow on a small RTL phone | `apps/customer/test/home_test.dart` |
| 2 | P1 | customer app | Home first screen shows the eight services in two rows, the banner and the food types; banners open the named shop and move every two seconds | `apps/customer/test/home_test.dart`, `apps/customer/test/home_banners_test.dart` |
| 3 | P1 | customer app | An order on its way shows as the live line on home and opens its tracking | `apps/customer/test/home_live_test.dart` |
| 4 | P1 | customer app | The chosen area is remembered per account and returns after an order empties the cart | `apps/customer/test/qa_1_0_0_test.dart` |
| 5 | P1 | customer app | Changing area warns before emptying the cart; after it the red cart bar is empty too | `apps/customer/test/recovery_flows_test.dart` |
| 6 | P0 | customer app | A shop menu with 4 sections of 3 and 3 sections of 6 products scrolls by finger to the last product without jumping back | `apps/customer/test/design_v5_test.dart` |
| 7 | P1 | customer app | Tapping a near and a far section tab lands on that section and marks its tab; a section named «منتجات تانية» does not break the page | `apps/customer/test/design_v5_test.dart` |
| 8 | P1 | customer app | A closed shop says when it opens and nothing can be added, whether opened from the list, favourites or «شفتها قريب» | `apps/customer/test/home_discovery_test.dart`, `apps/customer/test/outside_area_test.dart` |
| 9 | P0 | customer app | A product with sizes and add-ons opens a sheet; the choice, price and separate cart lines are right | `apps/customer/test/product_options_test.dart` |
| 10 | P1 | customer app | A product that needs a size, reached from a home category, opens the sheet and is added with its size | `apps/customer/test/home_discovery_test.dart` |
| 11 | P1 | API | Category products from the API carry option groups and the offer price | `apps/api/test/home-discovery.test.mjs` |
| 12 | P2 | customer app | A product after the shop's first 50 opens with its sizes from favourites, recents and search | `apps/customer/test/recovery_flows_test.dart` |
| 13 | P1 | customer app | Food-type and shop-kind chips: one tap filters; two quick taps on slow network show the list of the last chip | `apps/customer/test/design_v5_test.dart` |
| 14 | P1 | customer app | Search filters, waits for typing to stop and ignores a late answer | `apps/customer/test/discovery_test.dart` |
| 15 | P0 | customer app | One tap adds one unit; fast taps are queued with the right version; a lost reply never adds twice | `apps/customer/test/cart_test.dart`, `apps/customer/test/recovery_flows_test.dart` |
| 16 | P1 | customer app | Removing a line can be undone; the message goes away by itself and never stays after the order is placed | `apps/customer/test/cart_test.dart` |
| 17 | P1 | customer app | A line whose price changed, whose options are gone or which is not available can be reduced and removed with its buttons, and the checkout button says why it waits | `apps/customer/test/cart_test.dart`, `packages/tayarak_api/test/one_screen_cart_test.dart` |
| 18 | P0 | both apps | One-screen cart: lines, delivery price for this cart and vehicle, total to pay, and the order placed once | `packages/tayarak_api/test/one_screen_cart_test.dart` |
| 19 | P1 | both apps | A price answer for an older cart version is dropped and asked again | `packages/tayarak_api/test/one_screen_cart_test.dart` |
| 20 | P1 | both apps | The delivery time shown is the one sent after a reprice, with slots on and off | `packages/tayarak_api/test/one_screen_cart_test.dart`, `packages/tayarak_api/test/slot_picker_test.dart` |
| 21 | P0 | customer app | A refused order (closed shop, changed cart, expired price) shows its Arabic reason on screen at 360x640 | `packages/tayarak_api/test/one_screen_cart_test.dart` |
| 22 | P1 | customer app | Weak network on opening the cart: address read or region status fails, and the customer can retry without leaving; closed is not shown while loading | `packages/tayarak_api/test/one_screen_cart_test.dart`, `apps/customer/test/cart_test.dart`, `packages/tayarak_api/test/client_retry_test.dart` |
| 23 | P1 | both apps | Cart pickup at the shop: no delivery fee, the order says pay at the shop, and a two-shop cart explains why pickup is not offered | `packages/tayarak_api/test/shop_pickup_test.dart` |
| 24 | P0 | customer app | A new address needs a GPS fix or map pin; no sample points in a release build; editing keeps the real point | `apps/customer/test/discovery_test.dart` |
| 25 | P1 | customer app | An address outside the area is refused in Arabic; a lost answer never saves it twice; checkout uses the chosen address and reprices | `apps/customer/test/outside_area_test.dart`, `apps/customer/test/discovery_test.dart` |
| 26 | P0 | customer app | Tracking tells each state in the right order and gives an arrival time only when the service has one | `apps/customer/test/design_v5_test.dart` |
| 27 | P0 | customer app | From «طلباتي», a delivered real order leads to return items, report a problem and confirm receipt within 48 hours; a disputed order too | `apps/customer/test/connected_test.dart` |
| 28 | P1 | customer app | Order details after a shop removed an item: quantity, options and line prices add up to the shop total | `apps/customer/test/connected_test.dart` |
| 29 | P1 | customer app | «اطلب تاني» marks unavailable lines and price changes, adds once, updates the cart bar, and keeps its message after a 409 | `apps/customer/test/recovery_flows_test.dart`, `packages/tayarak_api/test/favorites_test.dart` |
| 30 | P0 | customer app | Cancel an order: before acceptance it cancels, later it becomes a request, and the screen says what really happened | `apps/customer/test/connected_test.dart` |
| 31 | P0 | customer app | The orders list updates by itself, and private order data is cleared when access is refused | `apps/customer/test/connected_test.dart` |
| 32 | P2 | customer app | A tapped notice opens the right page once (order, parcel, ride), including a double tap and no network | `apps/customer/test/connected_test.dart` (a double tap is not tested) |
| 33 | P1 | customer app | The red cart bar shows on every tab above the tabs and is hidden on the cart, checkout and chat | `apps/customer/test/cart_test.dart`, `apps/customer/test/floating_cart_routes_test.dart` |
| 34 | P1 | customer app | Every customer screen works in English and at text size 2.0 on a 360 px phone, with labelled targets and enough contrast | `apps/customer/test/language_test.dart`, `apps/customer/test/l10n_test.dart`, `apps/customer/test/accessibility_test.dart`, `apps/customer/test/tour_test.dart` |
| 35 | P0 | real phone | Real phone, full journey on weak network: choose area, scroll a long sectioned menu, add sized items, add an address by GPS, order, follow, receive, then ask for a return | By hand on a real phone |
