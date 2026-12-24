# Road routing (roadmap F4a, F4b)

Prices, delivery times and Rider offers use road distances and durations from a routing server. Nothing estimates a road: if the server cannot answer, quoting and dispatch refuse.

## The promised time and the planned road

`Order.deliveryBy` is the time the customer was promised. It is set once and is what the on-time figure counts. It never decides whether a Rider may have the order: dispatch plans the road within the longest trip the region allows (`maxDeliverySeconds`) counted from now, so a real order that is late can still be offered, accepted and delivered (practice orders keep the promise as their limit: their database rules compare the plan with it). A second order is refused for a Rider only when it would make an order late that arrives in time without it.

## Self-hosted OSRM (recommended; owner decision D2)

**Why OSRM:**
- no per-request cost and no account;
- customers' and Riders' coordinates never leave our servers, and the road servers' own log does not name them;
- OSRM is BSD-2-Clause, and the map is OpenStreetMap (ODbL).

**Attribution:** every screen that shows a route or map must say "© OpenStreetMap contributors".

| Piece | Where |
|---|---|
| Adapter (table for prices, route for map lines) | `apps/api/src/logistics/osrm.ts` |
| Servers (car and bicycle graphs, internal network only, read-only, image pinned by digest) | `deploy/routing/compose.routing.yml` |
| Map download (Egypt extract from Geofabrik, checked against its published checksum, optional area cut; the SHA-256 is kept in `source.txt`) and graph build | `deploy/routing/source.sh`, `deploy/routing/prepare.sh` |
| Distance check against real trips | `apps/api/scripts/verify-routes.mjs` |

**Settings:**
- `ROUTES_PROVIDER=osrm`. On the server, `deploy/routing/compose.routing.yml` sets this and `OSRM_ENDPOINTS`, for the API and the dispatch worker. Leave it out of `deploy/.env.prod`.
- `OSRM_ENDPOINTS`: JSON mapping each vehicle to its server. A vehicle that is not listed cannot be quoted.
  - A plain URL means a graph built for that vehicle's own profile.
  - A vehicle that uses another vehicle's graph says so: `{"MOTORCYCLE":{"url":"http://osrm-car:5000","graph":"CAR"}}`.
  - The API refuses to start if one server is given two different graphs, so a silent mapping cannot be configured.
- `OSRM_SHARED_GRAPH_APPROVED` (LOG-01): comma-separated vehicles allowed to route on another vehicle's graph.
  - Empty by default. Until a vehicle is listed, it gets no road price and no map line (503), never a quietly different profile.
  - An approved vehicle is labelled with the graph it really used, for example `osrm-car-graph-for-motorcycle`, in quotes and route snapshots.
  - Listing a vehicle is an owner decision (D2), made after the real-trip check below has passed for it.
- `OSRM_MATRIX_BLOCK`: 2–100, default 50.
- `ROUTE_GEOMETRY_ENABLED=true` for map lines. One person's screens ask a paid provider for at most 6 lines a minute, and our own OSRM server for at most 40, so a Rider on the move keeps the line. Past that, as when the provider fails, `/rider/route` still answers with every stop, `geometry: null` and `geometryState: "UNAVAILABLE"`.

The API refuses to start with a malformed value.

**Sizing (an assumption to check):** the Egypt extract needs about 2–3 GB of RAM per graph while serving, and more while building. The build takes tens of minutes on 4 cores. Build on the server during a quiet hour, or on another machine and copy the volume over.

**Steps:**
1. Build the map in two steps, each a one-shot container:
   ```sh
   C="docker compose -f deploy/compose.prod.yml -f deploy/routing/compose.routing.yml --env-file deploy/.env.prod --profile prepare"
   $C run --rm osrm-source    # Debian image: download, Geofabrik checksum, optional area cut (osmium-tool)
   $C run --rm osrm-prepare   # OSRM image, no network: build the car and bicycle graphs from that checked input
   ```
2. Start the stack with both files: `$compose up -d`, with `$compose` from [runbooks/README.md](runbooks/README.md), which names them and the dispatch worker. The API waits until both OSRM servers are healthy.
3. Refresh the map monthly by running step 1 again, then `$compose restart osrm-car osrm-bicycle`: each server loads its graph into memory when it starts, and keeps the old one until then. Prices answer 503 until both are healthy again. A failed build keeps the old graphs.

## A smaller area

A small server cannot hold the Egypt graphs. With `OSRM_AREA_BBOX=minLon,minLat,maxLon,maxLat` in `deploy/.env.prod`, `osrm-source` still downloads and checks the Egypt file, then cuts it to that box with osmium-tool from Debian's signed repository (the OSRM image's Alpine release does not package it) before `osrm-prepare` builds. `source.txt` records the box, the osmium-tool version and the cut file's SHA-256. Empty builds all of Egypt.

Routes that leave the box are not found, so quoting refuses them; draw the region (`/regions`) inside the box.

Staging (9 December 2026, owner): Assiut governorate, `OSRM_AREA_BBOX=30.55,26.70,31.65,27.75`, first region Dairut. Motorcycles and tuk-tuks on the car graph (`OSRM_SHARED_GRAPH_APPROVED`) are approved for staging only, before the F4b trips.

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
