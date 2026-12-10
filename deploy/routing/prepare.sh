#!/bin/sh
# Step 2 of the map build (roadmap F4a): build the OSRM road graphs from /data/input.osm.pbf, which step 1
# (source.sh, the osrm-source service) downloaded, checked against Geofabrik's checksum and optionally cut to an area.
# Runs inside the OSRM image. /data/source.txt records the map file, the area and the build time, so every route can be
# traced to the exact map.
set -eu
data=/data
cd "$data"
if [ ! -s input.osm.pbf ] || [ ! -s input.txt ]; then
  echo "No checked map input: run the osrm-source step first (docs/production/ROUTING.md)." >&2; exit 1
fi
for profile in car bicycle; do
  rm -rf "$profile.next" && mkdir "$profile.next"
  # The graph keeps the name egypt.osrm whatever the area, so compose.routing.yml serves it unchanged.
  cp input.osm.pbf "$profile.next/egypt.osm.pbf"
  osrm-extract -p "/opt/$profile.lua" "$profile.next/egypt.osm.pbf"
  osrm-partition "$profile.next/egypt.osrm"
  osrm-customize "$profile.next/egypt.osrm"
  rm "$profile.next/egypt.osm.pbf"
  # Swap only when the build finished, so a failed refresh leaves the old graphs in place.
  rm -rf "$profile.old" && { [ ! -d "$profile" ] || mv "$profile" "$profile.old"; } && mv "$profile.next" "$profile" && rm -rf "$profile.old"
done
{ cat input.txt; echo "built=$(date -u +%Y-%m-%dT%H:%M:%SZ)"; } > source.txt
rm -f input.osm.pbf input.txt
echo "OSRM graphs ready:"; cat source.txt
