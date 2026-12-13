# Brand and naming

- Arabic brand: **طيارك**
- English transliteration: **Tayarak**
- GitHub repository: `Imtoord/tayarak` (to be created by owner)
- Package scope: `@tayarak`
- API: `tayarak-api`
- Local database: `tayarak_dev`
- Admin dashboard title: `Tayarak Admin | لوحة إدارة طيارك`
- Customer-facing UI: Egyptian Arabic, RTL, accessibility-ready.
- Do not invent a logo, trademark clearance, commercial domain, company registration, address or support phone.
- **App icons and start-up screen (owner request, 10 December 2026):** the owner asked for a launcher icon and an animated splash before the logo file exists. Both use the portal's existing mark (`apps/admin/src/app/icon.svg`: a pin and a gold arc) with two speed lines, red for the customer app and ink for the Rider app. It is a working mark, not a logo or trademark. `scripts/app-icons.py` draws every icon and start-up resource from it; when the approved logo arrives, change the mark there (or replace its outputs) and run it again. The animated splash is `packages/tayarak_api/lib/splash.dart`.

The first launch service area is one configurable **markaz** in Egypt; its official name/boundary is not yet confirmed. Use admin-configurable geographic service zones, not a hard-coded city.

## Colour and type (design v3, owner sheets 13 December 2026)

The owner sent thirteen design sheets on 13 December 2026 and asked the product to take its visual direction from them. The portal (`apps/admin/src/app/globals.css`) now carries those values; `docs/design/portal-design-v3.html` imports that same stylesheet, so the board cannot drift from the app.

| Token | Light | Use |
|---|---|---|
| `--brand` | `#B91632` | buttons, sidebar, brand fills (white text is 6.6:1 on it) |
| `--brand-strong` | `#94112A` | pressed and hover states, sidebar gradient end |
| `--danger` | `#B42318` | destructive actions only, on `#FEE4E2`; never a primary button |
| `--gold` | `#FFC845` | the line under the wordmark, accents only, never text on white |
| `--ink` | `#171824` | body text |
| `--canvas` | `#F8F9FC` | page background |
| `--red-soft` | `#FCE8ED` | KPI icon tiles, tinted rows, selected cards |

Radii: `--r-s` 12, `--r-m` 16, `--r-l` 24. Spacing: 4 / 8 / 12 / 16 / 24 / 32 (`--sp-1` … `--sp-6`). Type: Cairo, weights 400 / 600 / 700 / 800. The layout is right-to-left, and the dark theme keeps the same red brand with lighter red text.

The brand red is one value for the whole product: `--brand` in the portal and admin, and `tayarakRed` in `packages/tayarak_api/lib/ui.dart`, which both Flutter apps use. It was settled on 13 December 2026 after the external design review noted that three reds had been proposed; `#C8102E` and `#E11D2E` were rejected and appear nowhere in the code. `tayarakDeepRed` is the pressed tone, `tayarakRedSoft` the selected tint, and `tayarakDanger` / `tayarakDangerSoft` are for destructive actions only.

`apps/admin/test/theme-contrast.test.mjs` holds both themes to WCAG AA on these values, and asserts the brand red in the file, so a future palette change has to change that test on purpose.
