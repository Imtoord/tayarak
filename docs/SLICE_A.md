# Slice A — first review increment

Branch `codex/slice-a-branded-map-demo`, base `16c3538`. No DB schema/API changes; no migration needed. Revert application changes to roll back. This is a visual and offline simulation foundation, **not the entire master assignment** and not live dispatch. Review this increment before merging dependent work.

## Visible now

- Flutter customer: Arabic RTL/Cairo, supplied scooter branding and hero artwork, four illustrated quick-service cards from reference 2, eight colorful category cards from reference 1, configurable/demo area selection, local category search/empty results, five functioning navigation tabs, notification/service explanations and explicit unavailable pharmacy/personal errands states. Artwork is painted from source rectangles; buttons, labels and interactions are native widgets. No real prices, merchant catalog, login, cart or checkout claimed.
- Flutter rider: flutter_map pan/zoom, invented street layer, four initial pickup/drop markers across two complete synthetic orders, animated synthetic rider, route fit/follow, opt-in movement, timed explicit third-order acceptance adding two markers, stale/offline pause, cancellation freeze preserving unrelated orders, reset and stop list. No device location permission is requested. Acceptance and max=3 are fixed **scenario settings**, not business rules or vendor limits.
- Next admin: MapLibre equivalent scenario, popups, marker labels, offer timer, counters, fit/follow, offline/stale/frozen states, retry/error and responsive RTL view. Public route only serves synthetic fixture; no privileged API data or authentication tokens exposed.
- Merchant app remains planned. Maps use the same byte-identical fixture, with independent playback clocks; they are **not synchronized clients of a live server**. Backend existing Phase 3 authorization/concurrent acceptance remains intact. No real-road geometry or billable route/ETA is fabricated.

## Run

Repository root (PowerShell; use separate terminals):

```powershell
corepack pnpm install --frozen-lockfile
corepack pnpm dev:admin    # http://127.0.0.1:3000
corepack pnpm dev:api      # optional for existing Phase 3 API, requires .env/DB
```

Customer:

```powershell
cd apps/customer
flutter pub get --enforce-lockfile
flutter run -d chrome --web-port 3100
# Android SDK + device/emulator required for:
flutter run -d <android-device-id>
flutter build apk --debug
```

Rider: same commands in `apps/rider`, use `--web-port 3101`. For static web previews run `flutter build web`, then `python -m http.server 3100 --bind 127.0.0.1 --directory build/web` (3101 for rider). Brand sources are committed under `design-references`; `python scripts/slice_a_assets.py` regenerates fixture copies and copies sources into the customer asset bundle. The script uses desktop images only if present; it works from committed sources on CI. It never manufactures missing owner references.

## Verification evidence

Local results: frozen pnpm installation, Prisma schema validation and both migration deploy commands pass (three existing migrations, none pending); Next/Nest build, workspace lint, repository checks pass. `pnpm test`: 8 money-domain + 63 PostgreSQL/HTTP + 4 admin simulation tests pass. Flutter customer: analyze clean, 3 widget tests pass (RTL/search, demo area selection, 320px enlarged text). Flutter rider: analyze clean, 4 state-machine tests + 1 map/acceptance widget test pass. Total **83 automated tests**. Both `flutter build web` runs passed including Wasm dry run; final self-contained builds use `--no-wasm-dry-run --no-web-resources-cdn`. Wasm device/browser execution itself is not claimed. Android is unrun as described below. CI results are separate from local results.

Initial mobile test detected narrow-width heading overflow; fixed with flexible text. Flutter 3.50 deprecates core Material imports, so use official `material_ui 1.11.1` rather than suppressing analyzer warnings. Initial MapLibre v5 audit found a critical sanitizer bypass; upgraded to 6.19.0, switched to named module exports and served its separate module worker locally through `scripts/prepare-map.mjs` (generated worker files ignored, copied from pinned npm package at dev/build). Browser verification caught and fixed its bundler-relative worker URL failure. Existing PostCSS/deepmerge-ts/Effect advisory fixes are pinned with root pnpm overrides and covered by regeneration/build/integration checks; `pnpm audit --prod --audit-level moderate` now reports no known vulnerabilities. No tests removed or safety flags weakened.

Visual evidence in `docs/captures`: customer home/categories at 390px, small 360px customer layout, rider mobile map and admin desktop/mobile captures. These are running Flutter web/Next captures, not emulator images. Compared hero/category artwork from reference 1 and four service illustrations/brand treatment from reference 2. Preserved owner assets, readable native Cairo labels, sensible spacing and explicit demo restrictions; not a pixel-perfect claim. Runtime image painting preserves source aspect ratio. Browser checks cover explicit acceptance, marker addition, movement, expiry, fit, and frozen/offline states. The default Android launcher icons/package IDs remain development scaffold assets; final store identity/signing are owner-controlled release work.

Android blocker: `flutter doctor -v` reports **Unable to locate Android SDK**; `flutter emulators` finds no emulator sources. Android APK, real-device performance, OS lifecycle/background permissions, TalkBack and physical device screenshots are unrun. Flutter web captures are not Android emulator captures. Visual Studio is also absent; Windows native builds aren't part of this Android/web increment.

## Safety / next work

| Gate | Status |
|---|---|
| Real checkout / money / refunds / payouts | OFF; existing server 503 checkout preserved |
| Pharmacy checkout / personal errands | Unavailable; explanatory preview only |
| Real GPS collection / location permissions | OFF in clients; synthetic coordinates only |
| Paid tiles / provider requests from demo | OFF; authored local CC0 layer |
| Production deploy / store upload / auto-merge | Not performed |

Remaining A integration increment: backend Directions adapter with profile/order/freshness validation and provider-outage tests, authenticated region-scoped admin route read, typed rider self/offers integration, synchronized sandbox route updates, and Android SDK/device validation. No credentials are needed for implementing provider mocks. Owner credentials/coverage are needed only to verify real services. Then B adds customer/merchant journeys, scoped persistent chat and notification hooks. See MASTER_EXECUTION_PLAN and EXTERNAL_SERVICES_SETUP for sequencing and approvals. Never describe A's independent synthetic animation as a server-approved assignment.
