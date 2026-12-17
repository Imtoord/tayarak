# Tayarak palette

One set of colours for the customer app, the Rider app and the portal (owner, 17 December 2026). The apps read them
from `packages/tayarak_api/lib/ui.dart`; the portal from `apps/admin/src/app/globals.css` (`:root`, light theme).
`apps/admin/test/design-tokens.test.mjs` fails when a pair below differs. Use a name, never a new hex value.

| Use | App name | Portal variable | Value |
|---|---|---|---|
| Brand red: buttons, selected tab, logo | `tayarakRed` | `--brand` | `#E60012` |
| Red text and links, the red bar's second stop | `tayarakDeepRed` | `--brand-strong`, `--red` | `#B00010` |
| Soft red behind red icons, selected items | `tayarakRedSoft` | `--red-soft` | `#FFEFEA` |
| Gold | `tayarakGold` | `--gold` | `#FFC20E` |
| Text | `tayarakInk` | `--ink` | `#2B2038` |
| Secondary text | `tayarakMuted` | `--muted` | `#655B6C` |
| Cards, sheets | `tayarakSurface` | `--surface` | `#FFFFFF` |
| Page background | `tayarakCanvas` | `--canvas` | `#FFFBF9` |
| Card edges | `tayarakLine` | `--border` | `#ECE3E5` |
| Lines inside a card | `tayarakDivider` | `--divider` | `#F3ECEE` |
| Field and secondary-button edges (3:1) | `tayarakField` | `--field` | `#8F8496` |
| Quiet grey fill | `tayarakTint` | `--tint` | `#EFE9EA` |
| Focus ring | `tayarakFocus` | `--focus` | `#A66B00` |
| Success text / fill / edge | `successInk` / `successSoft` / `successBorder` | `--success-ink` / `--success-soft` / `--success-border` | `#0F5B3A` / `#E5F5EC` / `#B4DCC6` |
| Warning text / fill / edge | `warningInk` / `warningSoft` / `warningBorder` | `--warning-*` | `#7A4B00` / `#FFF3DA` / `#F0D393` |
| Info text / fill / edge | `infoInk` / `infoSoft` / `infoBorder` | `--info-*` | `#264A7D` / `#EAF1FB` / `#C5D7EF` |
| Error text / edge | `errorInk` / `errorBorder` | `--error-ink` / `--error-border`, `--red-strong` | `#8F000C` / `#EFB9BD` |

The font is Cairo everywhere: the apps bundle `assets/Cairo.ttf`, the portal serves `public/fonts/Cairo.ttf`; the
three files are the same.

The portal also has a dark theme with its own values for some names; the apps have none yet. Map colours (streets,
water) and picture art keep their own values.
