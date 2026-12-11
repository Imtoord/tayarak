# Customer app: cart and shopping redesign (11 December 2026)

The owner asked for a smoother customer app focused on the cart. Testers complained that the cart was unclear:
- nothing changed visibly when a product was added;
- quantities could only be changed inside the cart;
- the cart screen did not show what each line cost.

## What changed

| Area | Before | Now |
|---|---|---|
| Cart state | Each screen read the cart on its own | One `CartStore` per signed-in session (`apps/customer/lib/cart_store.dart`), shared by every screen |
| Feedback on add | A grey "in cart: n" line and a snackbar | The picture flies into the cart icon, the red counter bounces, a light haptic, and an announcement for screen readers |
| Product card | Small "+" icon | A full-width "add to cart" button that becomes a red `− n +` stepper; the card gets a red border while the product is in the cart |
| Product sheet | Adds one | Picks a quantity, and the button shows the amount |
| Shop page | Plain list header | A shop header (kind, open or closed, rating); grey placeholders while loading; a red cart bar at the bottom with the count and total |
| Shops list | Plain tiles | Cards with kind, open or closed, and rating; the cart bar at the bottom |
| Home | No cart access | A red "cart • n" button appears as soon as the cart holds something |
| Cart screen | 56 px picture, line total only, three small icons | 72 px picture, unit price × quantity, line total, the stepper, swipe or tap to remove with "undo", per-shop subtotal, and a fixed summary with one clear "continue" button |
| "Real ordering closed" | Shown in every region, even where ordering is open | Shown only where real orders are closed |
| Order confirmation | Price lines and buttons inside the scroll | "Your order" lists every line first; the price is shown in one card; the next step (price, then confirm) is fixed at the bottom |
| Page transitions | Zoom | Fade forward (Android) |

## Rules kept

- The service decides every change. A tap shows its number at once. If the service refuses, the number goes back and the reason is shown.
- A stale cart (409) is never retried automatically. The cart is read again for the next tap.
- A lost reply keeps its exact command (same idempotency key and body), so one tap never adds two. This is tested in `recovery_flows_test.dart`.
- Several quick taps on one product are sent as one request for the final number. Requests go out one at a time.
- Price changes still need the customer's approval. Unavailable lines still block checkout.
- All motion respects the phone's "remove animations" setting. Every touch target is at least 48 px, including at text size 2.0 (accessibility tests).
- There are no new packages and no backend change. Colors and the Cairo font are unchanged.

## Tests

- `apps/customer/test/cart_test.dart`:
  - the shared store (an instant number, a refusal reverts, taps in a row);
  - the red counter and cart bar following the cart;
  - removing with undo.
- Existing customer, package and rider suites pass unchanged, apart from `recovery_flows_test.dart`. That test now checks the stepper instead of the old "in cart: 1" line.
