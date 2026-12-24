# Test plan

How Tayarak is tested before a release: what must hold, how to run each check, and when a release stops. The cases themselves are in [TEST_CASES.md](TEST_CASES.md), 35 for each of ten areas, each with its priority and the test that covers it. Results of a run go into a dated report, for example [FULL_TEST_2026-12-23.md](FULL_TEST_2026-12-23.md).

## Scope

| Part | What is tested |
|---|---|
| API and worker (`apps/api`) | Orders, dispatch, money, accounts, chat, support, reviews, returns, parcels, «اطلب أي حاجة», rides, staff tools, limits, database rules and grants |
| Portal (`apps/admin`) | Every page for each role: super admin, region admin, support, finance, shop |
| Customer and Rider apps | Both apps and the shared package (`packages/tayarak_api`), in Arabic and English, down to 320 px width and up to text size 2 |
| Operations (`deploy`, runbooks) | Deploy, rollback, backups, retention, key rotation |

Not tested: iOS, payments by card or wallet (there are none), and SMS (codes go by email).

## Rules

- Synthetic people, shops, orders and money only. Tests never run against staging or its tester and Play reviewer accounts.
- Services that are off by default stay off outside the test world. A test opens them only for its own region.
- A test is never deleted, skipped or weakened to make a run pass. When the expected behaviour changes, the change is named in the pull request.
- Each fix comes with a test that fails without it. Where that is not possible (compose files, a real phone), the report says so.
- The report separates what ran from what was only read.

## Priorities and severities

| Priority | Meaning | Rule |
|---|---|---|
| P0 | Money, access, or a customer, Rider or shop cannot finish the main journey | Runs before every release; one failure stops it |
| P1 | An important path is wrong or misleading, with a way around it | Runs before every release; a failure needs a decision in writing |
| P2 | Comfort, wording, rare settings | Runs in a full test |

| Severity of a defect | Meaning | Handling |
|---|---|---|
| Critical | Someone else's account or money can be reached, or data is lost | Fix first, on its own; deploy as soon as it is approved |
| High | A main journey cannot be finished, or a page does not open | Fix before the next release |
| Medium | Wrong or missing information, or a retry that does the wrong thing | Fix in the same test round when possible |
| Low | Wording, layout, rare case | Fix or record |

## Levels, and how to run them

| Level | What it proves | Command | Where it runs |
|---|---|---|---|
| Repository checks | Every setting is passed and documented, migrations are unchanged, no conflict markers | `python scripts/check_repo.py` | GitHub CI, local |
| API tests | Behaviour through HTTP against a real PostgreSQL 18, each file in its own schema | `pnpm test` (needs `TEST_DATABASE_URL`; `ROLES_ADMIN_DATABASE_URL` for the grants test) | GitHub CI, as the restricted role `tayarak_app`; local |
| Portal unit tests | Rules and texts of the pages | `corepack pnpm --filter @tayarak/admin test` | GitHub CI, local |
| Flutter tests | Screens and the client, with a fake service | `flutter test` in the package and both apps | GitHub CI, local |
| Browser journeys | Sign-in, shop, support and staff pages, with accessibility checks | `corepack pnpm e2e` in `apps/admin` ([PORTAL_E2E.md](PORTAL_E2E.md)) | Local only |
| Live world | The built API, worker and portal together: races, odd input, whole order lives | See the next section | Local only |
| Emulator | Both apps against the live world | Profile builds with the API at `10.0.2.2` | Local only |
| Real phones | GPS, camera, push, battery saver, weak network | The checklist below | By hand |

On a computer with little memory run one database suite or one Flutter suite at a time. Two at once fail for lack of connections or memory, and such a failure says nothing about the product. The whole suite is quicker on GitHub: push the branch and read the run.

## Live world

One synthetic region with every service open, a second region for access checks, four shops (grocery, restaurant with sizes, bakery, pharmacy), staff of each role, three Riders and three customers. Roads are straight lines from a local stand-in for OSRM; email goes to a local catcher. What runs against it:

1. **Reads with odd input.** Every read route, for each role, with wrong ids, wrong dates and wrong paging. Nothing may answer 500.
2. **Writes with odd input.** Every write route with wrong types, sizes and characters. Nothing may answer 500.
3. **Whole orders at random.** Many customers, Riders and shops act at once: order, refuse, remove a product, cancel at each stage, pay, deliver, dispute, return. After each round the stock, the amounts on the order and the cash ledger must agree, and no order may be stuck.
4. **Access.** Another customer, shop, Rider or region never reads or changes someone's order, chat, address or money.
5. **Every portal page** for each role at 1280 px and 390 px: no page error, no failed call, no sideways scroll.

## Order of a full test

| Step | Continue only when |
|---|---|
| 1. Freeze the commit under test and note it in the report | GitHub CI is green on it |
| 2. New databases, migrations, build of API and portal | All pass |
| 3. Repository checks, API, portal and Flutter suites | No failure, or each failure is explained |
| 4. Live world: steps 1 to 5 above | No 500, no difference in money or stock |
| 5. Browser journeys and the emulator journeys | Main journeys finish |
| 6. Second reading of what changed since the last full test, by area | Each finding is confirmed or refused in writing |
| 7. Fixes, each with its test, then steps 3 to 5 again for what changed | Everything green |
| 8. Real phones | The checklist is signed by whoever held the phone |
| 9. Report | It lists what was not run |

## Release gate

A release stops when any of these is true:

- a P0 case fails or was not run;
- a critical or high defect is open;
- GitHub CI is not green on the exact commit;
- money and stock do not agree after the random orders;
- a migration cannot be applied to a copy of the live schema.

Deploying, publishing an app build and opening a service in a region stay the owner's decision ([OWNER_DECISIONS.md](../production/OWNER_DECISIONS.md)).

## Main journeys

Each must finish from start to end, in Arabic, before a release.

| Who | Journey |
|---|---|
| Customer | Sign up by email, add an address on the map, order from two shops, follow the Rider, receive, confirm, rate, ask for a return |
| Customer | Order, then cancel: before a shop accepts, after a Rider took it, after pickup (support decides) |
| Customer | A shop removes or replaces a product; the bill follows |
| Rider | Sign up, get approved, go online, accept, pay each shop, deliver, collect the exact amount, see the statement, pay the commission |
| Shop | Receive the alert, accept with a time, prepare, hand over, see the day's statement, refund a return |
| Support | Find an order by phone, read its state to the caller, answer a request, cancel after pickup with a reason |
| Finance | Rider statement, commission payment confirmed by a second person, a wrong row reversed by two people |
| Admin | Approve a Rider and a shop, approve pictures, pause a region and open it again, send an order to one Rider |

## Checklist for real phones

Nobody has done these on a real phone for the current build unless a report says so.

- [ ] Sign up with an Arabic keyboard; the code arrives by email and is accepted.
- [ ] Close the app fully and open it again: still signed in, also with no network.
- [ ] Order over a slow network, turn on airplane mode while confirming, reconnect and confirm again: one order.
- [ ] Rider: accept, lock the screen, ride two kilometres, lose the network for a minute; the customer sees the position move again.
- [ ] Rider: battery saver on, app swiped away: the foreground notice stays or the app says that sharing stopped.
- [ ] New order alert rings with the app closed; tapping it opens the offer.
- [ ] Chat message and picture from the camera, both ways, app closed on the other side.
- [ ] Two shops, one refuses, one product removed, delivery, a return of one product, the shop's refund, the commission payment. Write down every amount and compare it with the statements.
- [ ] TalkBack: order one product without looking at the screen.
- [ ] Text size at the largest setting on a small phone: cart, trip and code screens.
