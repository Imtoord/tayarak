# UI screen inventory and accessibility review (V4 phase 8)

Date: 2026-12-08.
- Slice 1, #148: from `main` at bf4f496.
- Slice 2, `claude/v4-ui-review-2`: from `main` at e2a772e.

Rendered on this PC by the Flutter test renderer, with the apps' real fonts: Cairo, and Material Icons from the pinned SDK. The data is synthetic and deliberately long:
- long shop and product names;
- amounts of 123,456.75 EGP.

**These are not phone screenshots.** The emulator works (WHPX), but this slice did not use it, and there is no phone. An automated check does not establish WCAG conformance. A person still has to review the result with a screen reader, on a real phone.

## How to run it

```sh
cd apps/customer   # or apps/rider, or packages/tayarak_api for the shared screens
flutter test test/tour_test.dart                                         # checks only, part of normal CI
flutter test test/tour_test.dart --dart-define=CAPTURE_DIR=<folder>      # also writes one PNG per screen
```

The pictures in [`captures/ui-review/`](captures/ui-review/) are those PNGs converted to JPEG.

## What each screen is checked for

| Check | How |
|---|---|
| Direction | The page is right-to-left in Arabic and left-to-right in English |
| Layout | No overflow or other layout error (`takeException`) on a 390 × 844 phone at 3× pixel density |
| Tap targets | Flutter's `androidTapTargetGuideline` (48 × 48 dp) and `labeledTapTargetGuideline` |
| Text contrast | `lowContrast()` in `test/tour.dart`: every visible text against the colour behind it, using WCAG 2.1 AA thresholds (see below) |
| Large text | Unchanged: `accessibility_test.dart` already runs each screen at text size 2.0 and 1.0 on a 360-wide phone |

**Text contrast details:**
- **Thresholds:** 4.5:1 for normal text; 3:1 for large text and for icons.
- **Colour values, not pixels:** Flutter's own `textContrastGuideline` samples rendered pixels. Thin Cairo glyphs are anti-aliased, so it reported 3.07:1 for `tayarakMuted` on the canvas, whose real ratio is about 6.3:1.
- **Self-test:** the check is tested on itself. It must catch #BDBDBD on the canvas, and it must pass the brand colours.
- **Disabled controls are skipped,** as WCAG 1.4.3 allows.
- **Text over a picture or gradient is skipped:** a colour value cannot judge it. That is 0–8 texts per screen, mostly the home screen's artwork and product images.

## Screens

Platform: Flutter test renderer. Viewport: 390 × 844 logical pixels at 3×. Text size: 1.0.

Every screen in both tables passes all four checks above, in Arabic and in English.

| Screen ID | App | Arabic | English |
|---|---|---|---|
| customer-home | Customer | [ar](captures/ui-review/customer-home-ar.jpg) | [en](captures/ui-review/customer-home-en.jpg) |
| customer-account | Customer | [ar](captures/ui-review/customer-account-ar.jpg) | [en](captures/ui-review/customer-account-en.jpg) |
| customer-shops | Customer | [ar](captures/ui-review/customer-shops-ar.jpg) | [en](captures/ui-review/customer-shops-en.jpg) |
| customer-products | Customer | [ar](captures/ui-review/customer-products-ar.jpg) | [en](captures/ui-review/customer-products-en.jpg) |
| customer-cart | Customer | [ar](captures/ui-review/customer-cart-ar.jpg) | [en](captures/ui-review/customer-cart-en.jpg) |
| customer-search | Customer | [ar](captures/ui-review/customer-search-ar.jpg) | [en](captures/ui-review/customer-search-en.jpg) |
| customer-addresses | Customer | [ar](captures/ui-review/customer-addresses-ar.jpg) | [en](captures/ui-review/customer-addresses-en.jpg) |
| customer-address-form | Customer | [ar](captures/ui-review/customer-address-form-ar.jpg) | [en](captures/ui-review/customer-address-form-en.jpg) |
| customer-checkout | Customer | [ar](captures/ui-review/customer-checkout-ar.jpg) | [en](captures/ui-review/customer-checkout-en.jpg) |
| customer-help-list | Customer | [ar](captures/ui-review/customer-help-list-ar.jpg) | [en](captures/ui-review/customer-help-list-en.jpg) |
| customer-ask-for-help | Customer | [ar](captures/ui-review/customer-ask-for-help-ar.jpg) | [en](captures/ui-review/customer-ask-for-help-en.jpg) |
| customer-help-thread | Customer | [ar](captures/ui-review/customer-help-thread-ar.jpg) | [en](captures/ui-review/customer-help-thread-en.jpg) |

| Screen ID | App | Arabic | English |
|---|---|---|---|
| rider-trip | Rider | [ar](captures/ui-review/rider-trip-ar.jpg) | [en](captures/ui-review/rider-trip-en.jpg) |
| rider-money | Rider | [ar](captures/ui-review/rider-money-ar.jpg) | [en](captures/ui-review/rider-money-en.jpg) |
| rider-account | Rider | [ar](captures/ui-review/rider-account-ar.jpg) | [en](captures/ui-review/rider-account-en.jpg) |

The shared screens are checked in `packages/tayarak_api/test/tour_test.dart` (slice 2):

| Screen ID | Used by | Arabic | English |
|---|---|---|---|
| shared-favorites | Customer | [ar](captures/ui-review/shared-favorites-ar.jpg) | [en](captures/ui-review/shared-favorites-en.jpg) |
| shared-referral | Customer | [ar](captures/ui-review/shared-referral-ar.jpg) | [en](captures/ui-review/shared-referral-en.jpg) |
| shared-credits | Customer | [ar](captures/ui-review/shared-credits-ar.jpg) | [en](captures/ui-review/shared-credits-en.jpg) |
| shared-live-orders | Customer | [ar](captures/ui-review/shared-live-orders-ar.jpg) | [en](captures/ui-review/shared-live-orders-en.jpg) |
| shared-tracking | Customer | [ar](captures/ui-review/shared-tracking-ar.jpg) | [en](captures/ui-review/shared-tracking-en.jpg) |
| shared-rider-live | Rider | [ar](captures/ui-review/shared-rider-live-ar.jpg) | [en](captures/ui-review/shared-rider-live-en.jpg) |
| shared-rider-performance | Rider | [ar](captures/ui-review/shared-rider-performance-ar.jpg) | [en](captures/ui-review/shared-rider-performance-en.jpg) |
| shared-rider-returns | Rider | [ar](captures/ui-review/shared-rider-returns-ar.jpg) | [en](captures/ui-review/shared-rider-returns-en.jpg) |
| shared-shop-reviews | Customer | [ar](captures/ui-review/shared-shop-reviews-ar.jpg) | [en](captures/ui-review/shared-shop-reviews-en.jpg) |
| shared-notifications | Customer, Rider | [ar](captures/ui-review/shared-notifications-ar.jpg) | [en](captures/ui-review/shared-notifications-en.jpg) |
| shared-rider-settlements | Rider | [ar](captures/ui-review/shared-rider-settlements-ar.jpg) | [en](captures/ui-review/shared-rider-settlements-en.jpg) |

## Problems found and fixed in this slice

| # | Where | Problem | Fix | Evidence |
|---|---|---|---|---|
| UI-01 | `egp()`, every amount in both apps | A negative amount under one pound lost its minus sign: −0.50 showed as "0.50". Large amounts had no thousands separator ("246913.50") | Sign kept; thousands separated: `-0.50`, `123,456.75` | `client_test.dart` |
| UI-02 | Customer product card | A long price was split across two lines ("123,456." / "75 EGP") by the heart and add buttons beside it | The price has its own full-width line; the buttons sit under it | `customer-products-en` |
| UI-03 | Rider offer card, English | The Arabic shop names were joined into one English sentence. When the line wrapped, the names and commas appeared in a confusing order | "You'll pick up from:" followed by one shop per line with an icon, and "and N more shops" when shortened | `rider-trip-en`, `resilience_test.dart` |
| UI-04 | Customer tracking timeline | The same joined-names problem for the shops still to collect from | New `joinNames()` / `isolate()` in `l10n.dart`: each name inside a first-strong isolate (U+2068…U+2069) | `l10n_test.dart`, `tracking_test.dart` |
| UI-05 | Rider performance, ratings, delivery counts | Arabic-Indic digits (١٢, ٩٠٪, ٤٫٥) on the same screens as Western-digit dates and amounts ("من 4 يناير 2026" beside "١٢") | One numeral system in the apps: Western digits, as every amount, date and time already used. `arabicDigits()` removed. Typing Arabic-Indic digits in phone and amount fields is still accepted | `rider_performance_test.dart`, `reviews_test.dart`, `delivery_screen_test.dart` |
| UI-06 | Customer live order, a decided substitution | The text "ناقص" was written in the code without `tr()`, so it appeared in Arabic in the English app. The arrow "←" pointed backwards in English | `tr('{name}: ناقص {qty}')`, which reads "Bread: 2 missing" in English; the arrow is → in English. The shop and product names are isolated | `l10n_b_screens_test.dart` |
| UI-07 | Every time the API sends ready-written, in both apps: returns, settlements, custody, receipts, delivery history, chat, funding claims | These labels are written by the server with `ar-EG`, in Arabic with Arabic-Indic digits, so they stayed Arabic in the English app. They also did not match the app's own times (`cairoMoment`) | New `serverMoment()` in `ui.dart`: the app writes the instant the API sends with each label (`occurredAt`, `createdAt`, …) in its own language and digits; the server's label is used only when no instant is readable. The API and the Arabic-only portal are unchanged | `l10n_b_screens_test.dart` (15 call sites) |
| UI-08 | Shop reviews, every comment row | The read-only stars took 48 × 48 each, a tap target's size, so five stars beside the month overflowed by 19 px. The test font is as wide as large text on a phone | Shown stars are 26 px; stars that can be tapped (writing a review) stay 48 × 48 | `tour_test.dart` (`shared-shop-reviews`) |

**Checked and found correct:**
- "Hi" followed by an Arabic name in English.
- Mirrored chevrons and navigation in Arabic.
- Amounts kept left-to-right inside Arabic sentences.
- The rider app's grey colours are used only for map lines and markers, not for text.

## Brand assets

| Item | State |
|---|---|
| Name | طيارك / Tayarak. The Android labels are "طيارك" and "طيارك المندوب" |
| Colours | Red #E60012, deep red #B00010, gold #FFC20E, ink #2B2038, muted #655B6C, canvas #FFFBF9 (`packages/tayarak_api/lib/ui.dart`). On white and on the canvas: muted 6.4:1, red 4.8:1 and deep red 7.4:1. Gold (1.6:1 on white) is never text on a light background: it is used for borders, progress bars, behind black text, and as text on the dark ink card (9.5:1) |
| Logo | Only inside the owner's design references (`apps/customer/assets/reference-1.jpg` and `reference-2.jpg`). The home screen crops it from there at run time. **No separate logo file exists** |
| Launcher icon | **Flutter's default icon in both apps**: the same file hash as the SDK template. Nothing was replaced: the directive allows icons only from approved artwork |
| Splash screen | The Android default (white) |

**Owner action:** supply the approved logo as a source file, SVG or a PNG of at least 1024 × 1024, with its licence or ownership. Then the adaptive launcher icon and splash screen can be built from it.

## Not covered yet (next slices)

- **Shared-package screens:** slice 2 added 8 and slice 4 added 3: shop reviews, notifications and Rider settlements. Still outside the tour: the following screens. Each has its own widget tests:
  - chat;
  - the Rider custody and funding screens;
  - the substitution screens;
  - the live checkout screen.
  - Each has its own widget tests, including English (`l10n_b_screens_test.dart`).
  - None is in the tour or has pictures yet.
- **The portal (Next.js):** no browser screenshots in this slice. Its existing tests cover logic, not rendering.
- **Other conditions:**
  - Reduced motion.
  - A slow network shown on screen.
  - Keyboard focus order.
- **Devices:**
  - TalkBack, on a real phone.
  - Real device sizes and fonts.
