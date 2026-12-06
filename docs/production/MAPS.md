# Maps (roadmap F4c–F4f)

| What | Status | Where |
|---|---|---|
| Rider position while online (F4c) | Android, after a prominent disclosure, with a foreground-service notification. At most every 30 s and after 25 m. Mocked positions are dropped. Stops when going offline, signing out or closing the app. No background permission | `apps/rider/lib/device_position.dart` |
| Customer address point (F4d) | One GPS fix only when the customer taps «استخدم مكاني دلوقتي», or a pin on the map when a basemap is configured. Landmark text as before. The sample points remain only for the demo | `apps/customer/lib/customer_addresses.dart` |
| Basemap (F4e) | Off unless a tile server is configured. With it, the Rider trip map, the customer address map and the portal route map show streets, with "© OpenStreetMap contributors" | `map_tiles.dart` (both apps), `apps/admin/src/app/authorized-map.tsx` |
| "Open in maps" (F4f) | Off unless the Rider build has `--dart-define=ALLOW_OPEN_IN_MAPS=true` (owner privacy decision). It sends only the stop's coordinates to the phone's maps app, and only on tap | `connected_rider.dart` |

## Self-hosted tiles (F4e)

Public OpenStreetMap tile servers do not allow app traffic, so the tiles are self-hosted. It is free, with no account and no per-request cost.

1. **DNS:** point a name, for example `tiles.example.eg`, at the server. Put `TILES_DOMAIN=tiles.example.eg` in `deploy/.env.prod`.
2. **Build the tiles** once, and again after a map refresh:
   ```
   docker compose -f deploy/compose.prod.yml -f deploy/maps/compose.maps.yml --env-file deploy/.env.prod --profile prepare run --rm tiles-prepare
   ```
   Planetiler downloads the Egypt extract and the coastline and land-cover data it needs, then builds tiles to zoom 14. This is an assumption to check: about 20–40 minutes and 4–8 GB of RAM.
3. **Start** the stack with the extra file. Caddy then serves only `https://TILES_DOMAIN/styles/basic-preview/256/{z}/{x}/{y}.png`, cached for a day.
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
