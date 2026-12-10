#!/bin/sh
# Step 1 of the map build (roadmap F4a): fetch the Egypt OpenStreetMap extract, check it against Geofabrik's published
# checksum, and optionally cut it to OSRM_AREA_BBOX. Runs in the pinned Debian image (osrm-source service), because
# osmium-tool is packaged for Debian (signed apt repository) and not for the OSRM image's Alpine release.
# Writes /data/input.osm.pbf and /data/input.txt for step 2 (prepare.sh, in the OSRM image).
#
# OSRM_AREA_BBOX (optional): "minLon,minLat,maxLon,maxLat". Empty keeps all of Egypt.
set -eu
data=/data
url=https://download.geofabrik.de/africa/egypt-latest.osm.pbf
area=${OSRM_AREA_BBOX:-}
if [ -n "$area" ] && ! printf '%s' "$area" | grep -Eq '^-?[0-9]{1,3}(\.[0-9]+)?(,-?[0-9]{1,3}(\.[0-9]+)?){3}$'; then
  echo "OSRM_AREA_BBOX must be minLon,minLat,maxLon,maxLat; nothing was changed." >&2; exit 1
fi
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq >/dev/null
apt-get install -y -qq --no-install-recommends ca-certificates wget >/dev/null
[ -z "$area" ] || apt-get install -y -qq --no-install-recommends osmium-tool >/dev/null
cd "$data"
rm -f egypt.osm.pbf egypt.osm.pbf.part egypt.osm.pbf.md5 input.osm.pbf input.txt
wget -q -O egypt.osm.pbf.part "$url"
wget -q -O egypt.osm.pbf.md5 "$url.md5"
expected=$(cut -d' ' -f1 egypt.osm.pbf.md5)
actual=$(md5sum egypt.osm.pbf.part | cut -d' ' -f1)
if [ -z "$expected" ] || [ "$expected" != "$actual" ]; then
  rm -f egypt.osm.pbf.part egypt.osm.pbf.md5
  echo "The Egypt extract does not match its published checksum; nothing was changed." >&2; exit 1
fi
# osmium knows a file's format from its extension, so the checked file gets its real name first.
mv egypt.osm.pbf.part egypt.osm.pbf
{ echo "source=$url"; echo "md5=$actual"; echo "sha256=$(sha256sum egypt.osm.pbf | cut -d' ' -f1)"; } > input.txt.part
if [ -n "$area" ]; then
  osmium extract --bbox "$area" --strategy complete_ways --overwrite -o input.osm.pbf egypt.osm.pbf
  { echo "area=$area"; echo "cut_with=osmium-tool $(dpkg-query -W -f='${Version}' osmium-tool)"; echo "area_sha256=$(sha256sum input.osm.pbf | cut -d' ' -f1)"; } >> input.txt.part
  rm egypt.osm.pbf
else
  mv egypt.osm.pbf input.osm.pbf
  echo "area=egypt" >> input.txt.part
fi
rm -f egypt.osm.pbf.md5
mv input.txt.part input.txt
echo "Map input ready:"; cat input.txt
