# Design v5 — the white, simpler look (owner, 19 December 2026)

The owner asked for a complete redesign of every screen: simple, smooth, close to the big delivery apps but
not a copy, restaurant food types (مشويات، كشري، بيتزا…), and the shop's rating beside its name everywhere. The
owner approved these pictures («نفذ كل شي») and allowed changes that make it better or less like any one app.

- `customer-01…14.png`: all 42 customer screens. 1–9 were approved on 19 December 2026 («نفذ كل شي»); 10–42 are
  the remaining screens drawn the same evening at the owner's request. Source `customer.html` (1–9),
  `customer2.html` (10–24), `customer3.html` (25–42), with `helpers.js`.
- `shop-01…07.png` and `admin-01…09.png`: the shop portal (14 pages) and the admin portal (17 pages). The first
  four (shop orders, menu, phone view, admin overview) were approved on 19 December 2026; the rest were drawn
  the same night at the owner's request. Source `portal.html`, `portal2.html` (shop), `portal3.html` (admin),
  with `helpers-portal.js`.
- `rider-01…12.png`: all 36 Rider screens, approved by the owner on 19 December 2026 («نفذ الطيار»); source
  `rider.html` (screens 1–15) and `rider2.html` (16–36).
- `cart-2026-12-31.jpg`: the cart page that took the place of `customer-05` (owner, 31 December 2026, «تمام نفذ»), from
  the app itself with made-up data. See «The cart page» below.
- `base.css`: the styles every page shares. The emoji are placeholders for the
  shops' real photos; names and numbers are made up.

Rules every screen follows:
- White screens; `tayarakCanvas` (grey) only for the portal's page background, the cart page, and the thin bands
  between groups.
- One red (`tayarakRed`) for the one main action and the selected tab; everything else ink, muted or soft tints.
- The shop's rating (star, average, count) sits beside its name wherever the name is shown.
- Pictures are big and rounded; a «+» on the product picture adds it; a red bar at the bottom opens the cart. The bar stays off every page with a button or a message box of its own at the bottom (`BottomBar` and `OwnsFoot` tell it), and away while the keyboard is open; a page that only scrolls ends clear of it, and a short message shows above it.
- Four tabs in the customer app: الرئيسية، عروض، طلباتي، حسابي. Support lives in حسابي and inside each order.
- Food types come from `packages/tayarak_api/lib/cuisines.dart` (API: `apps/api/src/commerce/cuisines.ts`).

## The cart page (31 December 2026)

Three white cards on the grey page, in the order a person decides: «طلبك» (the lines by shop), «التوصيل» or «الاستلام»,
and «الحساب» as a till receipt; one red button under them. Code: `LiveCheckoutScreen` in
`packages/tayarak_api/lib/live_screen.dart`, its pieces and sheets in `packages/tayarak_api/lib/checkout_parts.dart`, the
lines in `CustomerCart` (`apps/customer/lib/connected_customer.dart`).

- Each decision is one row that already has an answer, and opens a sheet: the address, the time, the vehicle, and what to
  do about a missing product. An address is changed with the pencil in its sheet and removed only inside the form.
- The bill always has the same lines. While a price is on its way its place waits, so the page does not jump.
- The button says the next step: «ضيف عنوان وكمّل», «بنحسب سعر التوصيل…», «أكّد الطلب» with the cash, «اختار ميعاد تاني».
  Why something was refused, or what changed by itself, stands right over it.
- A chosen delivery time is looked up again after the cart changes. One that is gone is asked for again, never sent.
- Amounts on this page drop «.00» (`egpShort`); receipts and orders keep it (`egp`).
- Pulling the page down reads the cart again, and a screen reader has the same as an action of the page. There is no
  refresh button.

## The page that asks for a ride (1 January 2027)

`ride-2027-01-01.jpg`: the owner's own picture («نفذ الديزاين دا»). Built in `apps/customer/lib/ride_request.dart`.
The app differs from it in three things: a time says «حوالي», because it is an estimate; it is the time of the trip,
not of the arrival, because nobody knows yet how long a Rider takes to come; and with both places set a small button
beside «رايح فين؟» turns them round.

`ride-follow-2027-01-01.jpg`: «مشوارك» in its six stages, the pictures the owner approved the same day («نفذ الديزاين دا ب احسن
حاجه»). Built in `apps/customer/lib/ride_follow.dart`. Two things changed after it: «إلغاء المشوار» is red, and the line with the
ride's number and date is gone.

`vehicles/*.svg`: the four vehicles, drawn for Tayarak; the app carries them as PNG in `apps/customer/assets/vehicles`.
