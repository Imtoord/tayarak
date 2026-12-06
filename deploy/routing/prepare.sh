#!/bin/sh
# Builds OSRM road graphs from the Egypt OpenStreetMap extract (roadmap F4a). Runs inside the OSRM image.
# The download is checked against Geofabrik's published checksum before anything is built; its SHA-256 is written next
# to the graphs (/data/source.txt) so every route can be traced to the exact map file.
set -eu
data=/data
url=https://download.geofabrik.de/africa/egypt-latest.osm.pbf
cd "$data"
rm -f egypt.osm.pbf.part egypt.osm.pbf.md5
wget -q -O egypt.osm.pbf.part "$url"
wget -q -O egypt.osm.pbf.md5 "$url.md5"
expected=$(cut -d' ' -f1 egypt.osm.pbf.md5)
actual=$(md5sum egypt.osm.pbf.part | cut -d' ' -f1)
if [ -z "$expected" ] || [ "$expected" != "$actual" ]; then echo "The Egypt extract does not match its published checksum; nothing was changed." >&2; exit 1; fi
mv egypt.osm.pbf.part egypt.osm.pbf
for profile in car bicycle; do
  rm -rf "$profile.next" && mkdir "$profile.next"
  cp egypt.osm.pbf "$profile.next/egypt.osm.pbf"
  osrm-extract -p "/opt/$profile.lua" "$profile.next/egypt.osm.pbf"
  osrm-partition "$profile.next/egypt.osrm"
  osrm-customize "$profile.next/egypt.osrm"
  rm "$profile.next/egypt.osm.pbf"
  # Swap only when the build finished, so a failed refresh leaves the old graphs in place.
  rm -rf "$profile.old" && { [ ! -d "$profile" ] || mv "$profile" "$profile.old"; } && mv "$profile.next" "$profile" && rm -rf "$profile.old"
done
{ echo "source=$url"; echo "md5=$actual"; echo "sha256=$(sha256sum egypt.osm.pbf | cut -d' ' -f1)"; echo "built=$(date -u +%Y-%m-%dT%H:%M:%SZ)"; } > source.txt
rm egypt.osm.pbf egypt.osm.pbf.md5
echo "OSRM graphs ready:"; cat source.txt
