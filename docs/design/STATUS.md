# Design status — Customer and Rider (Flutter surfaces)

Owner: build agent on branch `Instinct`. Merchant dashboard and admin panel belong to a separate agent and are out of scope here.

## Direction

- Visual reference: the reference sheets supplied by the user (15 + 6 customer + 7 rider images).
- Colours: locked tokens only — primary #B91632, pressed #94112A, tint #FCE8ED, gold #FFC845,
  ink #171824, canvas #F8F9FC, surface #FFFFFF, muted #5F6473, border #E5E8F0,
  strong outline #7C8492, danger #B42318, danger tint #FEE4E2. The sheets' own strip
  (#C01832, #FAF8F5, #202122) is not used.
- Type: Cairo, weights Regular / Medium / SemiBold / Bold.
- Radii 12 / 16 / 24. Spacing 4 / 8 / 12 / 16 / 24 / 32. Grid 12 columns mobile, 24 web, gutter 16.
- Every element that ships keeps a job. States are not optional: loading, empty, error, offline,
  out of stock, closed shop, large text, RTL and LTR.
- The pharmacy route stays reachable: home tile -> pharmacy page (list + code button) -> code screen.

## Where the reference lives

- `docs/design/customer-spec-v1.md`: ChatGPT's Customer Design Specification v1.0, sections 1-9 as
  received. The tail of that message was cut by the chat's renderer; the remainder is being
  re-requested in the same conversation and gets appended here when it arrives.
- Sheet images: the user's originals, kept in the run's downloads folder, not committed.

## State

- Branch head at the time of writing: c7678fe (pharmacy entry: one way in per screen).
- Done before the direction changed: colour drift off the tokens, in-shop search, 4:3 cards,
  sold-out state, closed-shop line, basket header pharmacy entry.
- In flight: applying the specification to the customer home, then the rest of the customer
  journey, then the rider app.

## Next steps

1. Home per section 7 of the spec: Primary header, logo 88, location row 48, search 48,
   service tile 188x118 with a 40px icon container and 24px icon, gap 12, category cards 88x88,
   optional offer banner 388x128, bottom navigation 64.
2. Sections 10 onward plus the missing screens listed in the gap report.
3. Rider app, same system.

## Icons on the home grid (13 Dec)

The sheet draws full-colour pictograms; the app shipped monochrome Material line icons. Replaced with
Twemoji graphics (https://github.com/jdecked/twemoji, v17.0.2, codepoints 1f354 1f4e6 1f6f5 1f35e 1f6d2
1f48a 1f34e 1f6cd), licence CC-BY 4.0. The licence text ships at `apps/customer/assets/icons/twemoji/LICENSE.txt`
with `SOURCE.txt` beside it, and the credit line sits at the bottom of the account screen because CC-BY asks
for visible attribution. Grid order is the sheet's, right to left: مطاعم، توصيل طرد، مشوار شخصي، مخبوزات،
سوبر ماركت، صيدليات، خضار وفاكهة. مستلزمات منزلية left the grid with the reorder and the price-and-time card
under it was removed, both at Tarek's instruction.

## Home rebuilt to the sheet, literally (13 Dec, evening)

The home now follows the board's «الرئيسية» phone element for element: the wordmark and bell, then the
cart and the delivery address with its pin, one white search pill hanging over the header's bottom edge,
«اختار خدمتك», four tiles in the sheet's positions (parcel cream #FDECD2, restaurants pink #F8DDD6,
request green #E8ECDE, errand blue #E1E3F2, tints sampled off the crop), then the gold band #FED385 under
the grid, and the sheet's five nav items with home as a filled red disc. Removed: the greeting and avatar,
the language toggle, the separate location pill, the red promo banner, the seven-category grid, the wide
«اطلب أي حاجة» row and the home's discovery rows. The language switch lives on the account screen.

Icons are Noto Color Emoji (github.com/googlefonts/noto-emoji, 2D/png/128, Apache 2.0), licence and SOURCE
beside the assets, credit line on the account screen. Apple's emoji artwork is not licensable for Android
and is not used.

## Categories settled, shops next (13 Dec, evening)

The sections tab now follows the board: header with the title centred (no back chevron as a tab),
two columns of cards, a 1.28 photograph over a bold label on white, and a no-photo card that keeps the
photograph's frame with the glyph at picture scale. Commits 3deed7d and 5ca3f1d.

Next screen is the shops list «المتاجر». Measurement so far, off image-a745c41d: header with the title
and a back chevron, a filter chip row (الكل with a count, then the categories), then cards carrying a
storefront photograph with a favourite heart, the shop name in bold, rating with its review count,
delivery time, and a red discount badge. That phone is cut off at the right edge of the montage, so
the card proportions are not measured yet; the next pass should read them from a sheet where the phone
is complete before building anything.
