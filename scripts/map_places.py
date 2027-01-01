#!/usr/bin/env python3
"""Makes the file of places that customers find by name (PLACES_FILE, docs/production/PLACES.md).

    python scripts/map_places.py --box=30.55,26.70,31.65,27.75 --out=places.jsonl [--overture=2026-12-16.0] [--own=own.csv]

Two open sources, asked once for the whole box and never again while the service runs:
- OpenStreetMap through the Overpass API: streets, villages and landmarks (ODbL, "© OpenStreetMap contributors").
- Overture Maps places, with --overture=<release>: schools, clinics, pharmacies, mosques and shops (CDLA-Permissive-2.0,
  Apache-2.0 and CC0 by source). It needs the package duckdb; without --overture it is left out.

--own adds the places that neither source knows, such as the microbus stand that everybody meets at: a CSV file with the
heading name,other,kind,lat,lng (`other` may hold several names with | between them).

Only names, kinds and coordinates are kept: no telephone numbers, no addresses, no links. The answers of both are kept
beside the output (*.osm.json, *.overture.json), and --reuse makes the file again from them.
"""
import argparse
import csv
import json
import math
import re
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

OVERPASS = 'https://overpass-api.de/api/interpreter'
S3 = "s3://overturemaps-us-west-2/release/{}/theme=places/type=place/*"
ARABIC = re.compile(r'[\u0600-\u06ff]')
KINDS = ('STREET TOWN VILLAGE AREA STATION HEALTH PHARMACY SCHOOL MOSQUE CHURCH OFFICE BANK FUEL FOOD SHOP PARK HOTEL SIGHT PLACE').split()


def overpass(box):
    west, south, east, north = box
    area = f'({south},{west},{north},{east})'
    query = (f'[out:json][timeout:170];way["highway"]["name"]{area};out tags geom qt;'
             f'nwr["name"][!"highway"]{area};out tags center qt;node["highway"="bus_stop"]["name"]{area};out tags qt;')
    body = urllib.parse.urlencode({'data': query}).encode()
    for attempt in range(4):
        try:
            request = urllib.request.Request(OVERPASS, body, {'User-Agent': 'map-places/1.0'})
            with urllib.request.urlopen(request, timeout=180) as answer:
                return json.load(answer)['elements']
        except OSError as error:
            if attempt == 3:
                raise
            print(f'Overpass: {error}; again in a moment', file=sys.stderr)
            time.sleep(10 * (attempt + 1))


def overture(box, release, sure):
    import duckdb  # only for --overture
    west, south, east, north = box
    db = duckdb.connect()
    db.execute("INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2'; SET memory_limit='1500MB'; SET threads=4;"
               " SET http_retries=10; SET http_retry_wait_ms=500; SET http_timeout=60;")
    rows = db.execute(
        f"""SELECT names."primary", to_json(names.common), basic_category, confidence,
                   (bbox.ymin + bbox.ymax) / 2, (bbox.xmin + bbox.xmax) / 2, operating_status
            FROM read_parquet('{S3.format(release)}', hive_partitioning=1)
            WHERE bbox.xmin > ? AND bbox.xmax < ? AND bbox.ymin > ? AND bbox.ymax < ? AND confidence >= ?""",
        [west, east, south, north, sure]).fetchall()
    return [{'name': r[0], 'common': json.loads(r[1]) if r[1] else {}, 'kind': r[2], 'sure': r[3], 'lat': r[4], 'lng': r[5],
             'closed': r[6] not in (None, 'open')} for r in rows]


# ---- What a place is -------------------------------------------------------------------------------------------------

def osm_kind(tag):
    """None for what nobody rides to: rivers, borders, car parks, routes."""
    amenity, place = tag.get('amenity'), tag.get('place')
    if place:
        return {'city': 'TOWN', 'town': 'TOWN', 'village': 'VILLAGE', 'hamlet': 'VILLAGE', 'isolated_dwelling': 'VILLAGE',
                'suburb': 'AREA', 'neighbourhood': 'AREA', 'quarter': 'AREA', 'locality': 'AREA', 'square': 'AREA'}.get(place)
    if any(k in tag for k in ('boundary', 'waterway', 'natural', 'route', 'power', 'route_master')) and not amenity:
        return None
    if amenity == 'place_of_worship':
        return {'muslim': 'MOSQUE', 'christian': 'CHURCH'}.get(tag.get('religion'), 'PLACE')
    if amenity in ('parking', 'bench', 'toilets', 'recycling', 'waste_disposal'):
        return None
    if amenity == 'bus_station' or tag.get('railway') in ('station', 'halt') or tag.get('highway') == 'bus_stop' or tag.get('public_transport') in ('station', 'platform'):
        return 'STATION'
    if 'railway' in tag:
        return None
    for kinds, kind in ((('pharmacy',), 'PHARMACY'), (('hospital', 'clinic', 'doctors', 'dentist'), 'HEALTH'),
                        (('school', 'university', 'college', 'kindergarten', 'library'), 'SCHOOL'), (('bank', 'atm'), 'BANK'),
                        (('fuel',), 'FUEL'), (('restaurant', 'cafe', 'fast_food', 'ice_cream'), 'FOOD'),
                        (('police', 'courthouse', 'townhall', 'post_office', 'fire_station', 'community_centre'), 'OFFICE')):
        if amenity in kinds:
            return kind
    if 'healthcare' in tag:
        return 'HEALTH'
    if 'shop' in tag:
        return 'SHOP'
    if 'office' in tag:
        return 'OFFICE'
    if tag.get('tourism') in ('hotel', 'guest_house', 'hostel', 'motel'):
        return 'HOTEL'
    if 'tourism' in tag or 'historic' in tag:
        return 'SIGHT'
    if 'leisure' in tag:
        return 'PARK'
    return 'PLACE' if amenity or 'building' in tag or 'landuse' in tag or 'man_made' in tag else None


OVERTURE_KINDS = [
    (r'mosque|muslim', 'MOSQUE'), (r'church|christian|monastery', 'CHURCH'), (r'pharmacy|drug_store', 'PHARMACY'),
    (r'hospital|clinic|dental|health|medic|diagnos|womens_care|outpatient|physical_medicine|doctor', 'HEALTH'),
    (r'school|learning|education|college|university|library', 'SCHOOL'), (r'bank|atm|credit_union', 'BANK'),
    (r'gas_station|fuel', 'FUEL'), (r'restaurant|cafe|coffee|eatery|bakery|dessert', 'FOOD'),
    (r'train_station|bus_station|transport', 'STATION'), (r'government|courthouse|police|post_office|community', 'OFFICE'),
    (r'hotel|lodging', 'HOTEL'), (r'historic|museum|landmark|monument', 'SIGHT'), (r'park$|club|sport|gym|stadium', 'PARK'),
    (r'store|shop|market|dealer|wholesal|supplier', 'SHOP'), (r'geographic|mountain|river', None),
]


# What a place calls itself says more than the group somebody put it in.
NAMED_KINDS = [
    (r'صيدلي[ةه]', 'PHARMACY'), (r'مدرس[ةه]|معهد|كلي[ةه]|حضان[ةه]|روض[ةه]|جامع[ةه]|مكتب[ةه] عام[ةه]', 'SCHOOL'), (r'مسجد|المسجد|جامع', 'MOSQUE'),
    (r'كنيس[ةه]|مطراني[ةه]', 'CHURCH'), (r'مستشف[ىي]|عياد[ةه]|مستوصف|معمل|مركز طب[ىي]|وحد[ةه] صحي[ةه]|الوحد[ةه] الصحي[ةه]|دكتور|دكتوره|د', 'HEALTH'),
    (r'بنك|البنك|مصرف', 'BANK'), (r'بنزين[ةه]|محط[ةه] (?:وقود|بنزين)', 'FUEL'), (r'موقف|محط[ةه] (?:قطار|سك[ةه]|اتوبيس|أتوبيس)', 'STATION'),
    (r'ناد[ىي]|مركز شباب|ملعب|حديق[ةه]', 'PARK'), (r'محكم[ةه]|نياب[ةه]|مركز شرط[ةه]|قسم شرط[ةه]|مكتب بريد|بريد|سجل مدن[ىي]|مجلس', 'OFFICE'),
    (r'مطعم|كافيه|قهو[ةه]|مقه[ىي]|مخبز|فرن|كشر[ىي]', 'FOOD'),
]


def named_kind(name, kind):
    if kind in ('TOWN', 'VILLAGE', 'AREA'):
        return kind
    return next((ours for pattern, ours in NAMED_KINDS if re.match(rf'(?:{pattern})(?![\u0600-\u06ff])', name)), kind)


def overture_kind(kind):
    for pattern, ours in OVERTURE_KINDS:
        if re.search(pattern, kind or ''):
            return ours
    return 'PLACE'


# ---- Names -----------------------------------------------------------------------------------------------------------

def clean(name):
    # Direction marks, pictures and line breaks that some owners put into the name of their page.
    name = re.sub(r'[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufe0f\U0001f000-\U0001ffff\u2600-\u27bf]', '', name or '')
    return re.sub(r'\s+', ' ', name).strip(' -–—،,.|:')


def names(first, others):
    """The Arabic name first where there is one; the others only help to find it."""
    found, parts = [], []
    for name in [first, *others]:
        name = clean(name)
        # «مدرسة النور Al Nour School» is one name twice.
        twice = re.fullmatch(r'([^A-Za-z]*[\u0600-\u06ff][^A-Za-z]*?)[\s\-–|/(]+([A-Za-z][^\u0600-\u06ff]{3,}?)\)?', name)
        parts += [clean(one) for one in twice.groups()] if twice else [name]
    for name in parts:
        # Two letters may be an Arabic name, but «mk» is somebody's initials.
        if (2 if ARABIC.search(name) else 4) <= len(name) <= 120 and name.lower() not in (one.lower() for one in found):
            found.append(name)
    found.sort(key=lambda name: not ARABIC.search(name))
    return found[:8]


def meters(a, b):
    return math.hypot((a[0] - b[0]) * 111195, (a[1] - b[1]) * 111195 * math.cos(math.radians(a[0])))


def middle(lines):
    """Half-way along the longest line, so that the pin of a street stands on it."""
    line = max(lines, key=lambda one: sum(meters(one[i], one[i + 1]) for i in range(len(one) - 1)))
    left = sum(meters(line[i], line[i + 1]) for i in range(len(line) - 1)) / 2
    for a, b in zip(line, line[1:]):
        step = meters(a, b)
        if step and step >= left:
            return [round(a[0] + (b[0] - a[0]) * left / step, 6), round(a[1] + (b[1] - a[1]) * left / step, 6)]
        left -= step
    return line[len(line) // 2]


def streets(ways):
    """One street is many lines in the map. Lines of one name within 300 m of each other are one street."""
    groups = {}
    for way in ways:
        found = names(way['tags'].get('name:ar') or way['tags']['name'], [way['tags'].get(k) for k in ('name', 'name:en', 'alt_name', 'old_name', 'short_name')])
        line = [[round(at['lat'], 5), round(at['lon'], 5)] for at in way.get('geometry') or [] if at]
        if found and len(line) > 1 and not re.fullmatch(r'شارع|طريق|حارة|street|road', found[0].lower()):
            groups.setdefault(found[0], []).append((found, line))
    for name, parts in groups.items():
        while parts:
            found, line = parts.pop()
            lines, other, grown = [line], list(found[1:]), True
            while grown:
                grown = False
                for part in parts[:]:
                    if any(meters(p, q) < 300 for one in lines for p in (one[0], one[-1]) for q in (part[1][0], part[1][-1])):
                        parts.remove(part)
                        lines.append(part[1])
                        other += [one for one in part[0][1:] if one not in other]
                        grown = True
            yield {'name': name, 'other': other[:8], 'kind': 'STREET', 'at': middle(lines), 'lines': lines}


def landmarks(rows):
    """Nearer than 120 m with the same name is one place."""
    kept = {}
    for row in rows:
        same = kept.setdefault(row['name'].lower(), [])
        if all(meters(one['at'], row['at']) > 120 for one in same):
            same.append(row)
            yield {**row, 'kind': named_kind(row['name'], row['kind'])}


def own(file):
    with file.open(encoding='utf-8-sig', newline='') as rows:
        for number, row in enumerate(csv.DictReader(rows), 2):
            try:
                found, at = names(row['name'], (row.get('other') or '').split('|')), [round(float(row['lat']), 6), round(float(row['lng']), 6)]
                if not found or row['kind'] not in KINDS or abs(at[0]) > 90 or abs(at[1]) > 180:
                    raise ValueError('it needs a name, a kind of the list and coordinates')
            except (KeyError, TypeError, ValueError) as error:
                sys.exit(f'{file}, line {number}: {error}')
            yield {'name': found[0], 'other': found[1:], 'kind': row['kind'], 'at': at}


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--box', required=True, help='west,south,east,north')
    parser.add_argument('--out', required=True, type=Path)
    parser.add_argument('--overture', help='release, such as 2026-12-16.0')
    parser.add_argument('--sure', type=float, default=.5, help='how sure Overture must be that the place is there (0 to 1)')
    parser.add_argument('--own', type=Path, help='a CSV file with places of our own: name,other,kind,lat,lng')
    parser.add_argument('--reuse', action='store_true', help='make the file from the answers that were kept')
    args = parser.parse_args()
    box = [float(n) for n in args.box.split(',')]
    if len(box) != 4 or not (-180 <= box[0] < box[2] <= 180 and -90 <= box[1] < box[3] <= 90) or (box[2] - box[0]) * (box[3] - box[1]) > 6:
        parser.error('--box is west,south,east,north, and no larger than about a governorate')

    def kept(kind, ask):
        file = args.out.with_suffix(f'.{kind}.json')
        if not (args.reuse and file.exists()):
            file.write_text(json.dumps(ask(), ensure_ascii=False), encoding='utf-8')
        return json.loads(file.read_text(encoding='utf-8'))

    osm = kept('osm', lambda: overpass(box))
    roads = [one for one in osm if one['type'] == 'way' and 'highway' in one['tags']]
    rows = [*own(args.own)] if args.own else []  # first, so that they are the ones kept
    for one in osm:
        tag = one['tags']
        kind = None if one in roads else osm_kind(tag)
        at = one.get('center') or one
        found = names(tag.get('name:ar') or tag.get('name'), [tag.get(k) for k in ('name', 'name:en', 'alt_name', 'old_name', 'short_name')])
        if kind and found and 'lat' in at:
            rows.append({'name': found[0], 'other': found[1:], 'kind': kind, 'at': [round(at['lat'], 6), round(at['lon'], 6)]})
    if args.overture:
        for one in kept('overture', lambda: overture(box, args.overture, args.sure)):
            kind, found = overture_kind(one['kind']), names((one['common'] or {}).get('ar') or one['name'], [one['name'], (one['common'] or {}).get('en')])
            if kind and found and not one['closed'] and one['sure'] >= args.sure:
                rows.append({'name': found[0], 'other': found[1:], 'kind': kind, 'at': [round(one['lat'], 6), round(one['lng'], 6)]})
    places = [*streets(roads), *landmarks(rows)]
    if not places:
        sys.exit('No named place in this box; nothing was written.')
    source = 'OpenStreetMap contributors (ODbL)' + (f'; Overture Maps Foundation places {args.overture} (CDLA-Permissive-2.0, Apache-2.0, CC0)' if args.overture else '')
    head = {'type': 'places', 'version': 1, 'source': source, 'box': box, 'made': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())}
    # A half-written file is never read: it takes its name when it is whole.
    part = args.out.with_suffix('.part')
    part.write_text('\n'.join(json.dumps(one, ensure_ascii=False, separators=(',', ':')) for one in [head, *places]) + '\n', encoding='utf-8', newline='\n')
    part.replace(args.out)
    print(f'{len(places)} places ({sum(one["kind"] == "STREET" for one in places)} streets) in {args.out}')


if __name__ == '__main__':
    main()
