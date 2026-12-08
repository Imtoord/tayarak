# UI screen inventory and accessibility review (V4 phase 8, first slice)

Date: 2026-12-08. Source: `main` at bf4f496 plus this branch, `claude/v4-ui-review`.

Rendered on this PC by the Flutter test renderer, with the apps' real fonts: Cairo, and Material Icons from the pinned SDK. The data is synthetic and deliberately long:
- long shop and product names;
- amounts of 123,456.75 EGP.

**These are not phone screenshots.** The emulator works (WHPX), but this slice did not use it, and there is no phone. An automated check does not establish WCAG conformance. A person still has to review the result with a screen reader, on a real phone.

## How to run it

```sh
cd apps/customer   # or apps/rider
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

## Problems found and fixed in this slice

| # | Where | Problem | Fix | Evidence |
|---|---|---|---|---|
| UI-01 | `egp()`, every amount in both apps | A negative amount under one pound lost its minus sign: −0.50 showed as "0.50". Large amounts had no thousands separator ("246913.50") | Sign kept; thousands separated: `-0.50`, `123,456.75` | `client_test.dart` |
| UI-02 | Customer product card | A long price was split across two lines ("123,456." / "75 EGP") by the heart and add buttons beside it | The price has its own full-width line; the buttons sit under it | `customer-products-en` |
| UI-03 | Rider offer card, English | The Arabic shop names were joined into one English sentence. When the line wrapped, the names and commas appeared in a confusing order | "You'll pick up from:" followed by one shop per line with an icon, and "and N more shops" when shortened | `rider-trip-en`, `resilience_test.dart` |
| UI-04 | Customer tracking timeline | The same joined-names problem for the shops still to collect from | New `joinNames()` / `isolate()` in `l10n.dart`: each name inside a first-strong isolate (U+2068…U+2069) | `l10n_test.dart`, `tracking_test.dart` |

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

- **Shared-package screens:** tracking, live orders, favorites, returns, reviews, settlements, referrals, notifications, chat, the Rider custody and funding screens, and the substitution screens.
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
