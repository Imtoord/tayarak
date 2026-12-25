# Portal browser end-to-end tests

Playwright journeys through the staff/merchant portal (`apps/admin`) against the real API and a local PostgreSQL
database, with synthetic data only. They are **not** part of `corepack pnpm test` or CI yet; run them on demand.

## Run

```bash
corepack pnpm --filter @tayarak/api build   # once, or after API changes
cd apps/admin
corepack pnpm e2e                           # builds the portal, starts API + portal, seeds, runs, stops
```

Needs: the worktree `.env` with a **loopback development** `DATABASE_URL` whose database name ends in `_dev` or `_e2e`
(migrated: `corepack pnpm --filter @tayarak/api db:migrate`),
and Microsoft Edge installed (the default browser channel, so no browser download). To use Playwright's own Chromium instead:
`npx playwright install chromium` and `E2E_BROWSER_CHANNEL=chromium corepack pnpm e2e`.

Options (environment variables):

| Variable | Effect |
|---|---|
| `E2E_REUSE_BUILD=1` | Skip the portal build when the existing `.next` build already points at the chosen API address (iterating on tests only) |
| `E2E_API_PORT` | Preferred API port (default 3911; a random free port is used when it is taken) |
| `E2E_DATABASE_URL` | A different loopback database for the API and the seed (its name must end in `_dev` or `_e2e`). Unset: `global-setup.ts` reads `DATABASE_URL` from the worktree `.env` and passes it explicitly |
| `E2E_BROWSER_CHANNEL` | `msedge` (default), `chrome` or `chromium` |

The HTML report goes to `apps/admin/playwright-report/`, failure screenshots and traces to `apps/admin/test-results/` (both ignored by git).

## How it works

- `apps/admin/e2e/global-setup.ts` picks free loopback ports, builds the portal with `TAYARAK_API_ORIGIN` set to the
  API's address (the address is baked into the build), seeds, starts `apps/api/dist/main.js` and `next start`, waits
  for `/api/health` on both, and stops both when the run ends.
- The API runs with `NODE_ENV=development`, `IDENTITY_STAFF_MFA_REQUIRED=false` (allowed only in development and
  test), routing provider `disabled` and the dispatch worker off. Sandbox and live-order settings stay as they are in
  `.env` (off by default), with two exceptions for the cancellation journey: the support desk is on, and real orders are
  open only in the seed's second region, with made-up limits.
- `apps/admin/e2e/seed.mjs` writes one fresh synthetic world with a random `e2e-xxxxxx` prefix: a region, a grocery
  shop with one branch and one approved product, a super admin and a merchant (random `+1998…` test phones, one random
  password generated per run, never printed), a customer without a password, and two confirmed orders (one per
  viewport); a second region with real orders; a third with a boundary and one new shop without products per
  viewport; and a fourth with real cash and one shop per viewport that owes commission. It writes only to the database it is given explicitly in `E2E_DATABASE_URL` (never the ambient
  `DATABASE_URL`), and refuses a database that is not on loopback or whose name does not end in `_dev` or `_e2e`, and
  any run with `NODE_ENV=production` or `TAYARAK_ENVIRONMENT` set to `staging` or `production`. It also clears the `login:*` attempt counters, because
  every portal sign-in reaches the API from the same loopback address and the limit is 10 a minute.
- The build has the street map on. `support.ts` answers `/api/map/*` with empty tiles in the browser, and the API runs
  without a map key, so a run asks the map company for nothing.
- The seeded rows are **not** deleted afterwards (the shared tables have audit and order history); each run adds a
  few `e2e-…` rows to the development database. Reset that database yourself if it matters.
- The portal keeps the session in memory only, so each journey signs in once and moves between screens with the
  sidebar, as a person would. Tests run one at a time (`workers: 1`) to stay under the sign-in limit.

## What is covered

Two projects: **desktop** (Edge, 1366×900) and **mobile** (Pixel 7 emulation, 412×839, touch). Every test fails on a
browser console error or uncaught exception, except the `Failed to load resource` lines the browser logs for
expected API refusals (401/403/404/409/503). Pages marked *axe* are checked with `@axe-core/playwright` against
WCAG 2.0/2.1 A and AA rules and must have no violations.

| Test | Steps and assertions |
|---|---|
| Landing page | `lang="ar"`, `dir="rtl"`, Arabic heading and the "synthetic data" notice, five entry links; *axe*. Language switch: `lang="en"`, `dir="ltr"`, English heading; *axe* in English; back to Arabic (`rtl`, Arabic heading) |
| Wrong password | Sign-in form in Arabic; *axe*; a wrong password shows an alert and no portal navigation appears |
| Forms that open without signing in | Sign-in, `/delete-account` and `/join` without the page's scripts, as on a weak line: the button and the shop-or-Rider choice wait («ثواني…»), neither Enter nor the browser's own sending leaves the page or clears what was typed, and after ten seconds, also for a person who turned animations off, a link offers to open the page again: it needs no script and opens the whole address. With the scripts the button opens by itself and nothing on the page moves |
| Super admin | Sign in → overview (choose the seeded region, "محتاج تدخّل" and metrics; *axe*) → English from the header: title "Overview", open "Regions" from the English sidebar, still `lang="en"`, "Service regions"; *axe* in English; back to Arabic → on a wide screen, search from the box in the top bar: the search page shows the text and its answer, and its address stays `/search` → regions (the region chosen on the overview is still chosen, with its boundary and services; add a region through the form with an audit reason; *axe*) → orders (seeded order card with status "اتأكد", open its shops and products; *axe*) → support chats (region chosen; *axe*) → finance "عمولات الطلبات الحقيقية" (one line says that nothing waits, the statement and the period report are there, the statement button is off until a Rider is chosen; *axe*) → sign out back to the sign-in form |
| Merchant | Sign in → branch orders (own order with product and "طلب جديد"; only shop screens in the sidebar; *axe*) → theme "ألوان داكنة": `data-theme="dark"`; *axe* in dark mode. Pressing "قبول الطلب" is **refused** with "الخدمة دي غير مفعّلة حاليًا." because real orders are not open in any region by default; the test asserts that honest refusal → catalog (opened from the sidebar, still `data-theme="dark"`): add a product (goes to "مستني مراجعة الإدارة"; *axe* in dark mode), change the seeded product's price (shown at once) → sign out |
| Cancellation | Support finds a real order by its code, must give a reason, cancels it (*axe*) → the shop sees an old stuck order without «قبول الطلب» or «مش هقدر أجهّزه» (*axe*), closes it with «البضاعة رجعت الفرع», and neither cancelled order offers any action |
| Commission | One region with real cash and one shop per viewport. Finance opens «العمولة», opens the shop (its 10 % and what it owes; *axe*) and records a payment (more than the shop owes is refused, and the person who recorded it cannot confirm it) → a super admin, a second person, confirms that it arrived, gives the shop another percentage and sets one for delivery → at the address `/commission` the shop gets its own first screen, and reads its percentage, payment and balance in «كشف البضاعة», without the staff's reason |

`e2e/roles.spec.ts` runs in the desktop project only and sets its own screen sizes:

| Test | Steps and assertions |
|---|---|
| Support staff, finance staff | The address of another role's page opens their own first screen and asks the service for none of its data; every screen and tab of their menu opens, and no answer is 403 or 5xx (except 503 of a closed service) |
| Two-step sign-in | Set up with a password and an app code; the emergency codes must be kept first; then an app code and an emergency code open the portal, each one once |
| Narrow screens and large text | Super admin (with a region chosen) and merchant: every screen and tab at 320 px in Arabic and English, and at 1280 px with text at 200%, with every folded part opened: no sideways page scroll, no button outside the screen, and no word broken in its middle |
| Keyboard | Sign in, open and close the menu, type a region's name of two words in the drop-down, open and close the bell; focus comes back each time. With 120 things waiting the bell shows «99+» and is read out the same way |

`e2e/shops.spec.ts` (both projects) is about a shop's own work. The browser's place is a made-up point:

| Test | Steps and assertions |
|---|---|
| Staff add a shop | No field for a number; saving without a place, or with one outside the region's boundary, is refused in the form; «خد مكاني الحالي» fills it; the arrow keys and a pasted Google Maps link move the pin; *axe*; the shop appears in the list |
| A new shop | A refused permission and a rough reading (340 m) are explained; the place is saved from the settings (*axe*); the first product from a picture (*axe*), the next one keeps the section and starts at the picture; three pictures at once with one incomplete row (*axe*); 320 px in Arabic and English |
| Open orders | A shop with open orders cannot move its place, and the refusal comes into view |
| The map's code is lost | Its files are cut off in the browser: the place is taken without a map, and the next press brings the map |

`e2e/reports.spec.ts` (both projects), with a report from a chat with a pharmacy that has no order:

| Test | Steps and assertions |
|---|---|
| Support decides a report | The list opens on the reports that wait and says where each was written, not its words; the reported message, who wrote it and the reason (*axe*); no decision without a reason; a decision that did not arrive says so and keeps the message and the reason on the page; pausing takes it off the list, «الكل» shows it paused, and it can be dismissed again |

Not covered yet: chat sending, a held conversation, the inline questions with the
keyboard, and screen-reader output.

The first run found one real accessibility problem, fixed in the same change: the numbered stop markers on the landing
page's demo map had an accessible name that did not contain their visible number (axe `label-content-name-mismatch`,
WCAG 2.5.3). Their name is now "1. استلام • …".

After the English/dark-mode portal (#194) was merged, two more real problems showed up and were fixed:

- The language button's `aria-label` ("Change language") did not contain its visible word ("English"/"العربية"),
  the same WCAG 2.5.3 failure. It now has no `aria-label`; a visually hidden "Change language:" precedes the visible word.
- On server-rendered pages (the landing page) the switch set `lang="en"`/`dir="ltr"` but left the Arabic text on
  screen until a reload. The switch now calls `router.refresh()`, which re-renders the server text without a reload,
  so the in-memory session survives (the super admin journey switches languages while signed in).

## Last local run

2026-12-24, the same computer, after the last review: `corepack pnpm e2e` **22 passed, 0 failed, 8 skipped** (the six tests
of `roles.spec.ts` and the one of a shop with open orders run in the desktop project only, the one of the lost map code in the
mobile project only), 5.2 minutes with the portal build and other work running beside it. `corepack pnpm test` 453/453.

The runs of 23 December found three things, fixed in the same change:

- A main button that had just become ready faded from grey to red, and for a moment its words could not be read (axe
  `color-contrast`). It now shows its red at once; only the pointer fades it.
- With more than 99 things waiting the bell showed «99+» but was read out with the full number (axe
  `label-content-name-mismatch`, WCAG 2.5.3). Both now say the same.
- The menu's money link opens the real money page once the portal knows that real cash is on, so the walk through every
  screen first waits for the badge that says it.

Earlier: 2026-12-12, Windows 11, Node 24.16.0, Microsoft Edge, PostgreSQL on loopback (worktree development database), on
the branch after merging main (English + dark mode):

- `corepack pnpm e2e`: **8 passed, 0 failed** (4 tests × 2 projects), twice back to back, 54 s wall time each
  including the portal build; the tests alone take about 25 s.
- Portal `corepack pnpm lint` passed, `corepack pnpm test` 206/206, `corepack pnpm build` passed,
  `node test/l10n-scan.mjs` 0 problems; `python scripts/check_repo.py` passed.
