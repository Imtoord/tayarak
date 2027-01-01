# Maps (roadmap F4c–F4f)

| What | Status | Where |
|---|---|---|
| Rider position while online (F4c) | Android, after a prominent disclosure, with a foreground-service notification. At most every 10 s on the move and every 30 s standing still (TRACKING.md). Mocked positions are dropped. Stops when going offline, signing out or closing the app. No background permission | `apps/rider/lib/device_position.dart` |
| Customer address point (F4d) | One GPS fix only when the customer taps «استخدم مكاني دلوقتي», or a pin on the map when a basemap is configured. A new address is not saved until the customer has chosen its point; an edited one keeps its own. The sample points remain only for the demo (`showDemoNotes`) | `apps/customer/lib/customer_addresses.dart` |
| Basemap (F4e, MAP-01) | Off unless a provider is configured: Protomaps through the API, or the owner's raster tile server. With one, the Rider trip map (shop orders and rides), the small map of a ride offer, the customer's address, order and ride maps and the portal route map show streets with the OpenStreetMap credit. Where the page lies over the map's foot, the credit stands above it (`coveredFoot`) | `packages/tayarak_api/lib/basemap.dart` (both apps), `apps/admin/src/app/basemap.mjs`, `apps/api/src/maps/map-tiles.ts` |
| Directions in the phone's maps app (F4f) | «وجّهني» on the Rider's trip card, only in a build with `--dart-define=ALLOW_OPEN_IN_MAPS=true`. A tap opens turn-by-turn directions in Google Maps (`google.navigation:`), or the stop's point in any other maps app (`geo:`). Only the stop's coordinates leave the app, never a name, an address or an order; the privacy page says that the maps app's own policy then applies. On in the tester builds since 23 December 2026 | `connected_rider.dart` |

## Protomaps basemap (MAP-01)

Protomaps is the preferred basemap. It only draws streets: routes, distances and durations come from OSRM on the server, prices from the backend tariff, positions from the authorised tracking endpoints.

**How it works.** Protomaps' hosted API serves vector tiles (MVT) up to zoom 15, and the key travels in the URL. Anyone with an app or a browser that holds the key can read it and spend its quota. So the key stays on the API server (`PROTOMAPS_API_KEY`) and the clients ask the API:

| Path | Upstream | Limits |
|---|---|---|
| `GET /api/map/tiles/{z}/{x}/{y}.mvt` | `api.protomaps.com/tiles/v4`, with the key | zoom 0–15; from zoom 6 only tiles over Egypt (with about 50 km of margin); counts against `MAP_TILES_DAILY_LIMIT` per 24 hours across all instances |
| `GET /api/map/glyphs/{font}/{range}.pbf` | `protomaps.github.io/basemaps-assets/fonts`, no key | the four fonts the style uses, whole 256-character ranges |
| `GET /api/map/sprites/v4/light{,@2x}.{json,png}` | `protomaps.github.io/basemaps-assets/sprites`, no key | those four files |

All three are public (the tiles are public OpenStreetMap data). Each outside request also counts against a per-address limit (900 in 10 minutes). Answers are cached in memory (96 MB) and by clients for a day, and simultaneous requests for the same tile share one outside request. An unconfigured key gives 503; a key Protomaps refuses gives 503 and a log line with the status only. The key never appears in an answer or a log.

**Clients.**
- Portal: build with `NEXT_PUBLIC_MAP_PROVIDER=protomaps` (on a server: `MAP_PROVIDER=protomaps` in `deploy/.env.prod`, which Compose passes on). MapLibre (already in the portal) draws the style from `@protomaps/basemaps` 5.7.2 with Arabic labels. MapLibre 6 shapes Arabic itself; no RTL plugin. Every request goes to the portal's own origin, so the Content-Security-Policy is unchanged.
- Apps: build with `--dart-define=MAP_PROVIDER=protomaps`; tiles come from `API_BASE_URL`. `vector_map_tiles` 9.0.0-beta.13 (a pre-release; the only line that supports flutter_map 8) draws them. The style is generated from the same `@protomaps/basemaps` by `apps/admin/scripts/protomaps-flutter-style.mjs`, in Arabic and English (following the app language), with these changes for the Flutter renderer: `in` written as `match`, multi-line names shortened to the main name, labels in the bundled Cairo font, and no one-way arrows (the apps load no icon sprite). A portal test fails if the generated file is out of date.
- Apps on a phone network (`packages/tayarak_api/lib/map/streets.dart`): the package reads and draws the tiles, and the layer around it is ours. A request without an answer in 12 s is given up and asked again; a tile that failed is asked again, more slowly each time (1 s up to 15 s), for as long as it is on screen; a map rebuilt while its tiles load still draws them; closer than zoom 18 the streets grow instead of disappearing. One connection serves the whole map. The layer uses parts the package does not export, so its version stays pinned and `packages/tayarak_api/test/streets_test.dart` checks these rules against a real local server that is slow, cut, silent or refusing.
- Drawn tiles are kept on the phone for 30 days (50 MB at most), under the style's id and version in `protomapsTheme`: raise the version when the style changes.
- Without `MAP_PROVIDER`/`NEXT_PUBLIC_MAP_PROVIDER`, the raster tile server below is used if configured; without either, no basemap, as before.

**Key restrictions.** Checked on 2026-12-07: the current key is accepted with no Origin, with a loopback Origin and with an unrelated Origin. Protomaps restricts a key by an allowed-origins list in its account page, and "Requests must include an Origin header, unless the CORS setting includes *". The API's requests carry no Origin, so do not restrict this server-side key to browser origins (that would refuse the API). Keep it secret instead, and rotate it from the Protomaps account page if it leaks; the key used for development was shared in a chat on 2026-12-07.

**Terms.** "The Protomaps Tile API is free for non-commercial use. For commercial use, become a GitHub Sponsor." There is a soft limit of about 1,000,000 tile requests a month. Using it for the launched commercial service is an owner decision (cost); until then use it for development and demos, or self-host (the Protomaps basemap can also be downloaded as a PMTiles file, or use the self-hosted raster option below).

**Licences:** `@protomaps/basemaps` BSD-3-Clause; `vector_map_tiles` and `vector_tile_renderer` BSD-3-Clause; Protomaps basemap data ODbL with OpenStreetMap attribution, shown on every map ("Protomaps © OpenStreetMap").

**Verified on 2026-12-07 (development PC, synthetic points only):** the API fetched a real Cairo tile with the real key and served the second request from its cache; a headless Edge drew the portal style and the Flutter web build (Arabic and English) with real tiles from the local API. Screenshots are in the ignored `.local/qa/maps/`. **Not verified:** a phone or emulator build, the API behind Caddy, and behaviour when the daily limit is reached in production.

Finding a place by its name is separate from the map and needs no key: [PLACES.md](PLACES.md).

## Self-hosted tiles (F4e)

Public OpenStreetMap tile servers do not allow app traffic, so the tiles are self-hosted. It is free, with no account and no per-request cost.

1. **DNS:** point a name, for example `tiles.example.eg`, at the server. Put `TILES_DOMAIN=tiles.example.eg` in `deploy/.env.prod`.
2. **Build the tiles** once, and again after a map refresh:
   ```
   docker compose -f deploy/compose.prod.yml -f deploy/maps/compose.maps.yml --env-file deploy/.env.prod --profile prepare run --rm tiles-prepare
   ```
   Planetiler downloads the Egypt extract and the coastline and land-cover data it needs, then builds tiles to zoom 14. This is an assumption to check: about 20–40 minutes and 4–8 GB of RAM.
3. **Start** the stack with the extra file: add `-f deploy/maps/compose.maps.yml` to `$compose` ([runbooks](runbooks/README.md)) and keep it there for every later command, or the tile server stops being part of the stack. Caddy then serves only `https://TILES_DOMAIN/styles/basic-preview/256/{z}/{x}/{y}.png`, cached for a day.
4. **Build the clients with the address:**
   - apps: `--dart-define=MAP_TILE_URL=https://TILES_DOMAIN/styles/basic-preview/256/{z}/{x}/{y}.png`
   - portal image: build argument `NEXT_PUBLIC_MAP_TILE_URL` with the same value. The portal's Content-Security-Policy then allows that one origin and nothing else.

**Bandwidth:** each Rider loads tiles while driving. Watch the server's monthly transfer allowance. The tile server has no per-address limit (see DEPLOYMENT_PLAN.md about Caddy plugins).

**Licences:**
- Planetiler: Apache-2.0.
- TileServer GL: BSD-2-Clause.
- OpenMapTiles schema and the default style: their licences require attribution, which the map shows.
- Data: ODbL.

**Not verified here:** the tile build and the tile server have not been run, because there is no Docker on the development machine. The first deployment rehearsal should build the tiles and look at a map.

## Service-area boundary (F4, F13.8)

A region may carry a boundary: a GeoJSON `Polygon` or `MultiPolygon` (longitude, latitude order). **The real launch boundary is owner decision D3. It is not in the code, the migrations or the seeds, and tests use synthetic squares.** A region without a boundary behaves exactly as before: nothing is refused.

**Load it once D3 is decided** (as a region administrator or a super administrator):
1. Portal: *المناطق*, the region's *حدود المنطقة* section. Upload or paste the GeoJSON. The page checks it with the same rules as the server and draws the outline (a plain SVG, no tiles) before anything is saved. Give a reason; it is audited.
2. Or the API: `PUT /api/admin/regions/:id/boundary` with `{ "expectedVersion": <current boundaryVersion>, "boundary": <GeoJSON or a Feature holding it>, "reason": "..." }` and an `Idempotency-Key`. `GET` of the same path returns the boundary, its box and the history. `"boundary": null` removes it.
3. Rules the server enforces (400 if broken): closed rings of at least 4 positions, longitude -180..180, latitude -90..90, no self-intersection, no touching rings or polygons, holes inside their outer ring, at most 2000 positions and 200,000 characters. A boundary that crosses the antimeridian is refused (Egypt never needs it).
4. A stale `expectedVersion` gives 409. Every change adds a row to the append-only `RegionBoundaryVersion` table (who, when, why) and an `AuditLog` entry (`REGION_BOUNDARY_SET` or `REGION_BOUNDARY_REMOVED`). The answer says how many active branches now lie outside; they are not moved or closed.

**Edge behaviour:** a point exactly on an edge or vertex is inside; a point inside a hole is outside.

**What is enforced once a region has a boundary:**
- Branches can only be created inside it (vendor creation and adding a branch: 409), and moved inside it: by staff, or by the shop itself while it has no open orders (`PATCH /api/branches/:id/place`). Orders already placed keep the place they were priced with, for offers and for the route; a moved pin counts from the next price on. `GET /api/regions/:id/covers?lat=&lng=` tells the portal inside or outside before saving; only staff see the outline.
- Nobody types coordinates in the portal: one press takes the place of the phone, the pin moves by finger, tap or arrow keys, and a link or a pair of numbers copied from Google Maps is read in the browser (Google is never asked). Without the street map the press alone is enough when the reading is within 100 m.
- A quote (live and sandbox) and the order that follows refuse a destination outside the cart's region: 409 "This address is outside the delivery area". The order checks again, so a boundary moved after the quote still applies.
- A customer's saved address (create and update) must be inside some active region's boundary. While any active region has no boundary, nothing is refused. The customer app shows "العنوان ده برّه منطقة التوصيل" and does not save it.
- `GET /api/catalog/regions/:id/serviceable?lat=&lng=` (customers, 60 a minute) returns only `{ "inside": true|false }`; the polygon is never sent to apps.

**Not verified here:** nothing has been run against a real boundary or real addresses, only synthetic shapes.
