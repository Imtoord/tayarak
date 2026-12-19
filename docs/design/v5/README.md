# Design v5 — the white, simpler look (owner, 19 December 2026)

The owner asked for a complete redesign of every screen: simple, smooth, close to the big delivery apps but
not a copy, restaurant food types (مشويات، كشري، بيتزا…), and the shop's rating beside its name everywhere. The
owner approved these pictures («نفذ كل شي») and allowed changes that make it better or less like any one app.

- `1-…` to `8-….png`: the approved pictures (customer, shop portal, admin).
- `rider-01…12.png`: all 36 Rider screens, approved by the owner on 19 December 2026 («نفذ الطيار»); source
  `rider.html` (screens 1–15) and `rider2.html` (16–36).
- `customer.html`, `portal.html`, `base.css`: their source. The emoji are placeholders for the
  shops' real photos; names and numbers are made up.

Rules every screen follows:
- White screens; `tayarakCanvas` (grey) only for the portal's page background and the thin bands between groups.
- One red (`tayarakRed`) for the one main action and the selected tab; everything else ink, muted or soft tints.
- The shop's rating (star, average, count) sits beside its name wherever the name is shown.
- Pictures are big and rounded; a «+» on the product picture adds it; a red bar at the bottom opens the cart.
- Four tabs in the customer app: الرئيسية، عروض، طلباتي، حسابي. Support lives in حسابي and inside each order.
- Food types come from `packages/tayarak_api/lib/cuisines.dart` (API: `apps/api/src/commerce/cuisines.ts`).
