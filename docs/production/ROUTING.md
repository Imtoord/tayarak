# Road routing (roadmap F4a, F4b)

Prices, delivery times and Rider offers use road distances and durations from a routing server. Nothing estimates a road: if the server cannot answer, quoting and dispatch refuse.

## Self-hosted OSRM (recommended; owner decision D2)

**Why OSRM:**
- no per-request cost and no account;
- customers' and Riders' coordinates never leave our servers;
- OSRM is BSD-2-Clause, and the map is OpenStreetMap (ODbL).

**Attribution:** every screen that shows a route or map must say "© OpenStreetMap contributors".

| Piece | Where |
|---|---|
| Adapter (table for prices, route for map lines) | `apps/api/src/logistics/osrm.ts` |
| Servers (car and bicycle graphs, internal network only, read-only, image pinned by digest) | `deploy/routing/compose.routing.yml` |
| Map download (Egypt extract from Geofabrik, checked against its published checksum; the SHA-256 is kept in `source.txt`) and graph build | `deploy/routing/prepare.sh` |
| Distance check against real trips | `apps/api/scripts/verify-routes.mjs` |

**Settings:**
- `ROUTES_PROVIDER=osrm`.
- `OSRM_ENDPOINTS`: JSON mapping each vehicle to its server. A vehicle that is not listed cannot be quoted.
  - A plain URL means a graph built for that vehicle's own profile.
  - A vehicle that uses another vehicle's graph says so: `{"MOTORCYCLE":{"url":"http://osrm-car:5000","graph":"CAR"}}`.
  - The API refuses to start if one server is given two different graphs, so a silent mapping cannot be configured.
- `OSRM_SHARED_GRAPH_APPROVED` (LOG-01): comma-separated vehicles allowed to route on another vehicle's graph.
  - Empty by default. Until a vehicle is listed, it gets no road price and no map line (503), never a quietly different profile.
  - An approved vehicle is labelled with the graph it really used, for example `osrm-car-graph-for-motorcycle`, in quotes and route snapshots.
  - Listing a vehicle is an owner decision (D2), made after the real-trip check below has passed for it.
- `OSRM_MATRIX_BLOCK`: 2–100, default 50.
- `ROUTE_GEOMETRY_ENABLED=true` for map lines.

The API refuses to start with a malformed value.

**Sizing (an assumption to check):** the Egypt extract needs about 2–3 GB of RAM per graph while serving, and more while building. The build takes tens of minutes on 4 cores. Build on the server during a quiet hour, or on another machine and copy the volume over.

**Steps:**
1. `docker compose -f deploy/compose.prod.yml -f deploy/routing/compose.routing.yml --env-file deploy/.env.prod --profile prepare run --rm osrm-prepare`
2. Start the stack with both files. The API waits until both OSRM servers are healthy.
3. Refresh the map monthly by running step 1 again. A failed build keeps the old graphs.

## Vehicle profiles (assumption until F4b passes)

- **Cars, tuk-tuks and motorcycles:** OSRM's standard car profile.
- **Bicycles:** the bicycle profile.

Tuk-tuks are not allowed on some roads, and motorcycles can use lanes cars cannot. The car profile can therefore be wrong for them. F4b decides whether a custom profile is needed.

## F4b: checking distances in the launch region

1. Staff drive or ride 20–50 real trips in the launch region (owner decision D3) and note each trip's distance.
2. Put them in a CSV outside Git, for example `.local/routes.csv`:
   ```
   name,fromLat,fromLng,toLat,toLng,vehicle,measuredMeters
   shop A to street B,30.0444,31.2357,30.0500,31.2400,MOTORCYCLE,1450
   ```
3. Run:
   ```
   OSRM_ENDPOINTS='{"MOTORCYCLE":"http://127.0.0.1:5001"}' node apps/api/scripts/verify-routes.mjs .local/routes.csv --tolerance=15
   ```
   The tolerance is the owner's pass threshold. The script exits with 1 if any trip is outside it.

**Not done yet:** a run against real trips. It needs the region and the measured trips.
