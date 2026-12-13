# Customer app — Home

**Purpose.** The one screen a customer lands on: where they are, what they can order, and the fastest way into the
four things Tayarak does (shops, anything, a personal ride, a parcel).

**Viewports.** Phone is the surface that matters (360–430 wide). The web build also runs at tablet width.

## What is implemented

- A quiet header: greeting, the delivery area selector, search, and the notification bell. No hero image, no tagline.
- Six action tiles in a 2×3 grid, as the sheets have it: المطاعم، سوبر ماركت، صيدلية، توصيل طرود، اطلب أي حاجة، مشوار شخصي.
- Two category rows: the four everyday categories with photography, then four more with glyphs. A category shows a
  photograph only when that photograph shows what the label says.
- A flat bottom bar with five tabs and a red circle marker on the selected one.
- The cart bar appears over the bar when the basket has something in it.

## Source files

- `apps/customer/lib/main.dart` — the home, the category model, the header and the bar.
- `apps/customer/lib/connected_customer.dart` — the signed-in home, the basket, the checkout entry.
- `apps/customer/lib/cart_ui.dart` — the cart bar and the add button.
- `packages/tayarak_api/lib/ui.dart` — the shared surfaces, chips, notices and page body.
- `packages/tayarak_api/lib/l10n.dart` and `apps/customer/lib/l10n_en.dart` — every string, in both languages.

## Captured

`design-customer-home-phone.png` (420 wide) and `design-customer-home-tablet.png` (834 wide), both from the running
web build against the real service.

## Known issues

- The category photographs are demo assets shipped with the build, not real merchant photography. They are honest
  for the category, but they are not Tayarak's own shops.
- At the largest text size the two category rows need the whole screen; the second row is reached by scrolling.
- The greeting is a static welcome; it does not yet change with the time of day or the last order.
- The pharmacy tile opens a list of pharmacies and the code entry, but the customer cannot open a conversation with a
  pharmacy in the app: the app has no chat screen yet.

## External review (13 December 2026)

ChatGPT reviewed this screen against the twelve sheets the owner sent. It scored the first pair of captures 82/100 and the third revision 90/100, with the palette, the service cards and the ordering approved. Its numbered instructions were applied in `1431382`, `dc8d210` and `c7c59a8`: header hierarchy, the 56-high delivery field, the 52-high search field, the 188 x 118 service card (a minimum, so a larger text size grows it instead of clipping), the 32 gap into the first section and 28 into the next, the second category row removed from the home, the wordmark in brand red with the gold rule, and three service cards across from 600 wide up.

Open, and named by the reviewer before it will call the screen done:

- The populated multi-merchant cart: the cart bar above the bottom navigation, safe-area padding, nothing covered, and the total checked against the backend. Not yet captured. Two things were learned the hard way and belong here. The demo lab keeps its tables in a per-run schema, so a seed written to the default schema fails with Prisma P2021; passing the schema as a connection search path (`?options=-csearch_path%3D<schema>`) works and the seed reaches the tables. And the lab's `regionId` has no products on it, so a seed that looks for two merchants there finds none; the products have to come from the scenario vendors the lab actually created.
- Real merchant photography in place of the demo category pictures. No real merchant imagery exists in the repository yet.
- Empty, loading and error states verified on this screen.
- The reviewer asked for no further redesign of the approved service cards unless a real usability or accessibility problem turns up.
