# Customer app — Home

**Purpose.** The one screen a customer lands on: where they are, what they can order, and the fastest way into the
four things Tayarak does (shops, anything, a personal ride, a parcel).

**Viewports.** Phone is the surface that matters (360–430 wide). The web build also runs at tablet width.

## What is implemented

- A quiet header: greeting, the delivery area selector, search, and the notification bell. No hero image, no tagline.
- Four action tiles in a 2×2 grid: مطاعم, اطلب أي حاجة, مشوار شخصي, توصيل طرود.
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

## Known issues

- The category photographs are demo assets shipped with the build, not real merchant photography. They are honest
  for the category, but they are not Tayarak's own shops.
- At the largest text size the two category rows need the whole screen; the second row is reached by scrolling.
- The four action tiles are the whole of the top of the screen, and the design sheets show six entries there.
- The greeting is a static welcome; it does not yet change with the time of day or the last order.
