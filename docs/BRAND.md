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
