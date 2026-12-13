# Portal design v3 — the shop's dashboard and the platform's (13 Dec 2026)

Tarek sent the merchant and admin design sheets on 13 Dec 2026 and said: the design closes first, then the build, then
the test. The sheets are the source of the form; the colours are the ones he locked and confirmed again that evening.

## The colours

| Token | Value | Where it comes from |
| --- | --- | --- |
| `--brand` | `#B91632` | locked by Tarek (the sheets carry `#C01832`; not used) |
| `--gold` | `#FFC845` | locked; the rail's icon tiles |
| `--canvas` | `#F8F9FC` | locked (the sheets paint a warm canvas; not used) |
| `--ink` | `#171824` | locked; also the dark theme's surface |
| success | `#0F5B3A` on `#E5F5EC` | **gap in the locked list**: there is no success token. The pair the apps already paint is kept, not replaced; it needs a real token before the merchant surfaces grow (Tarek's call, not ours to invent). |

Where a sheet's colour has no token, the nearest token is used rather than redrawing the element: the sheets' green
chart line is `--brand` red, the donut's blue and green slices are `--info-ink` and `--success-ink`, the sheets' amber
is `--gold`.

**Second gap in the locked list: there is no green for data.** Sheet 1 draws the period's line green; the locked set
has no green except the success pair, which means "delivered", not "sales". Until Tarek names a data colour, a line is
the primary and a slice that means a finished order is the success pair. Worth settling with the success token, not
separately. `apps/admin/test/theme-contrast.test.mjs` checks every pair against WCAG AA in light, dark and
device-dark; the primary assertion in it moved from `#E60012` to `#B91632` with this change.

## What the sheets asked for, and where it now lives

| Sheet | Screen | Code |
| --- | --- | --- |
| Merchant dashboard (Web) | greeting, four figures, the period's line, the status ring, the newest orders | `src/app/merchant/page.tsx` |
| Merchant web dashboard | the rail with the shop's sections, figures with movement, revenue line, orders ring, orders table | `src/app/session-gate.tsx` (rail), `src/app/charts.tsx` |
| Merchant mobile and web | the same screens at 390 px; the shop's sections in one column | `globals.css` (`.kpis`, `.dash-row`, `.quick-nav`) |
| Admin panel | five figures, sales line, status ring, live riders map, then the platform's sections | `src/app/overview/page.tsx` |

The rail follows the sheets' order and names: home, orders, shops and products, riders, customers and support, offers,
zones, money and settlements, audit, settings. Every screen that existed before is still listed once — the shop's
dashboard is the "home" of the merchant rail, and its orders board is the "orders" one.

## Data, not decoration

Every figure is read from an endpoint that already existed, with the period stated on the screen:

- shop: `merchant/sales-report` for this week, the week before it (movement) and today (the ring), plus the open-order
  counts the board already reads;
- platform: `admin/regions/:id/metrics` (figures, movement and the seven days), `admin/regions/:id/overview` (riders,
  the attention list), `admin/regions/:id/riders/map` (the map), `admin/regions/:id/activity` (the log).

`src/app/dash.mjs` holds the arithmetic (a week with a day missing, the top of a chart, the arcs of a ring, a movement
against the period before) and `test/dash.test.mjs` checks it.

## Missing from the sheets, and what was decided

Screens a real multi-merchant product needs that the sheets do not show. Each one is already reachable in the portal
under the section named, so nothing is a dead end; what the sheets do not draw is the *look* of each, and that is the
open decision:

| Screen | State |
| --- | --- |
| Shop: product add and edit form | `/catalog` — exists (name, price, picture, options, stock), not restyled to the sheets |
| Shop: stock toggle | `/catalog` — exists |
| Shop: opening hours and holidays | `/merchant` (hours panel) — exists, not drawn on the sheets |
| Shop: reject an order with a reason | `/merchant` — exists (in-page prompt), should become a sheet-styled dialog |
| Shop: settlement statement detail | `/merchant/statement` — exists |
| Shop: staff accounts | not built: the platform's accounts screen has no merchant-facing staff scope |
| Admin: create or edit a merchant | `/vendors` + `/join-requests` — exists |
| Admin: create or edit a rider | `/riders` — exists |
| Admin: refund approval | `/recovery`, `/finance/payments` — exists |
| Admin: dispute resolution | `/recovery` — exists |
| Admin: promo code creation | `/promotions` — exists |
| Admin: notification broadcast | not built |
| Admin: audit log | `/audit` — exists |

Two conflicts found while reading the sheets:

1. **Charts.** `day-table.tsx` records that "the owner asked for no charts", and the sheets draw a line chart and a
   ring on both dashboards. The sheets are the newer instruction, so the dashboards carry them; the day-by-day tables
   are untouched below, so the same numbers are still readable without a chart. Worth one line to Tarek.
2. **Customer name in the shop's newest-orders table.** The sheet's columns are order, customer, value, status, time;
   `vendor-orders` sends no customer name to a shop, so the table shows the branch instead. Adding a name is an API
   change, not a design one.

## Next: sheet 3's two management screens (not built yet)

Sheet 3 draws the shop's products and its offers as tables, not as the card grids the portal uses today. Both screens
work; this is a presentation change with one new mutation, so it is written down here before it is built.

**`/catalog` — products** (`src/app/catalog/page.tsx`, today a `.case-grid` of cards):

| Column | Source | Note |
| --- | --- | --- |
| المنتج | `row.name` + weight/volume + the shop's picture | thumbnail from `row.thumbUrl`, placeholder when there is none |
| القسم | `row.section` | empty shows "من غير قسم" |
| السعر | `row.pricePiasters` | `money()` |
| الكمية | `row.stockQuantity` | |
| التوفر | switch on `row.isAvailable` | `PATCH products/:id` with `{ isAvailable, expectedVersion: row.version, reason }` — the diff API `productChanges` already builds, so the switch sends the two fields only |
| إجراءات | تعديل / أحجام وإضافات | the existing `EditForm`, `OptionsEditor` and `ProductPicture` open in a row under the table instead of inside a card |

`test/management.test.mjs` already covers `productChanges`; the switch needs its own case (a toggle sends only
`isAvailable` and the version). The screen must keep: the review state for a merchant edit, the import panel, the
branch picker and the search box.

**`/promotions` — offers** (`src/app/promotions/page.tsx`): the sheet's columns are العرض، التصنيف، التوفر with a
status chip (نشط / متوقف / مجدول) and a "عرض جديد" button. The status chip has to come from the offer's own dates, not
from a new field.

**Verifying either screen** needs the mock API used for the dashboard screenshots to answer `vendors`,
`branches/:id/products` and the promotions list; that is the only reason those two screens have no picture here yet.

## The figures' objects, and the data colours (13 Dec, after the sheet-1 review)

The four figures on the shop's dashboard are drawn, not borrowed. Sheet 1 puts a coloured shape behind a white object:
a purple tag, a green bag, an amber clock and red money. No emoji set can match that, because the colour is baked into
the artwork and its artist chose a tan label, a pink-and-green pair of bags, a red alarm clock and a green banknote. So
`apps/admin/src/app/figure-glyphs.tsx` draws the four in the sheet's own colours, sampled from Tarek's 4x crop: purple
`#7859C1`, green `#3FA85E`, amber `#F0A93F`, red `#D9302F`. Emoji stay for things whose colour is the object's own, such
as a burger, a parcel or a scooter.

The ring's four slices and the sales line are data colours, not brand tokens, and the palette lock covers the chrome
only: `--data-blue #3D5AF1`, `--data-pink #F2697F`, `--data-green #3EA862`, `--data-orange #E8863C`. They are read off a
photograph of the sheet, so they are close to it rather than exact; if Tarek has the mockup's own values they replace
these four lines and nothing else. The locked `#B91632`, `#FFC845`, `#F8F9FC` and `#171824` still carry every button,
card, rail and heading.

## Admin panel: the next screen

Sheet: `image-b83f1951.jpg`, the admin poster. Its screens are thumbnails about 390x220, so only the largest (الرئيسية, top left) is readable past 5x. Read so far:

- Rail, right side: الرئيسية (active, filled red) then الطلبات / المتاجر / الطيارين / العملاء and more below the crop.
- Above the figures: one pill on the left of the header row, «اليوم، 11 ديسمبر 2026» with a chevron, so the day is a select, not a static label.
- Figures: a row of cards on tinted surfaces (lilac first, pink second, then a green one and a blue one), each with two drawn objects at the top, the label under them, the number large, and a delta in green or red. First card: «الطيارين النشطين» 186, +12%.
- Below the figures: a line panel on the right («إجمالي الطلبات آخر 7 أيام»), a ring panel in the middle, a map panel on the left.
- Then a table across the full width.

Not yet legible: the table's columns, the ring's categories, the map's labels, and the rail's lower items. Ask for higher-resolution exports before inventing any of those.

Gaps in the merchant API that the admin screens will hit too: no product unit, no customer name/phone/address on an order, no distance, no cancelled or returned counts per branch-day.
