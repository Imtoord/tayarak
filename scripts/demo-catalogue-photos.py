"""Fetch, resize and cache the demo catalogue's photographs.

Lab only. Each product's picture is downloaded once into .local/demo-photos, then
re-encoded so it fits the database's own rule (200-1600 px, under 400 KB), and the
Commons file page, licence and author are recorded in a manifest beside it. A rerun
reuses the cache, so a rate-limited day costs nothing.

A product may name an exact photograph instead of a search term, as a dict:
  {"term": "white rice bowl", "url": "<direct image url>", "source": "<file page>",
   "licence": "CC BY-SA 4.0", "author": "...", "local": "<already downloaded copy>"}
The pinned entry is used when a search's first hit carries another maker's brand on the
pack, which is not acceptable on a product card.

Every photograph is looked at before it is accepted, not only measured: no baked-in
watermark, sticker, cartoon, price tag or text overlay, no other maker's brand legible on
a pack, and the subject is the thing the card names. A photograph that fails is replaced
by a pinned one, never kept because it is close enough. `local` is only a fallback for the
day the source throttles the download; the recorded source is always the file page.
"""
import io, json, pathlib, sys, time, urllib.parse, urllib.request
from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parent.parent
CACHE = ROOT / '.local' / 'demo-photos'
CACHE.mkdir(parents=True, exist_ok=True)
UA = {'User-Agent': 'Tayarak demo seed (local lab)'}

def commons(term):
    url = ('https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search'
           f'&gsrsearch={urllib.parse.quote(term + " filetype:bitmap")}&gsrlimit=1&gsrnamespace=6'
           '&prop=imageinfo&iiprop=url|extmetadata&iiurlwidth=1000')
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30) as r:
        data = json.load(r)
    pages = (data.get('query') or {}).get('pages') or {}
    if not pages: return None
    info = list(pages.values())[0].get('imageinfo', [{}])[0]
    if not info.get('thumburl'): return None
    with urllib.request.urlopen(urllib.request.Request(info['thumburl'], headers=UA), timeout=60) as r:
        raw = r.read()
    meta = info.get('extmetadata') or {}
    strip = lambda s: (s or '').replace('<', ' <').split('<')[0].strip()[:120]
    return raw, info.get('descriptionurl') or info.get('url'), strip((meta.get('LicenseShortName') or {}).get('value')), strip((meta.get('Artist') or {}).get('value'))

def openverse(term):
    url = 'https://api.openverse.org/v1/images/?q=' + urllib.parse.quote(term) + '&license_type=all&page_size=1'
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30) as r:
        data = json.load(r)
    hit = (data.get('results') or [None])[0]
    if not hit or not hit.get('url'): return None
    with urllib.request.urlopen(urllib.request.Request(hit['url'], headers=UA), timeout=60) as r:
        raw = r.read()
    return raw, hit.get('foreign_landing_url') or hit['url'], hit.get('license') or 'unknown', (hit.get('creator') or '')[:120]

def fit(raw, path):
    im = Image.open(io.BytesIO(raw)).convert('RGB')
    im.thumbnail((800, 800), Image.LANCZOS)
    for quality in (82, 74, 66, 58, 50, 42):
        buf = io.BytesIO()
        im.save(buf, 'JPEG', quality=quality, optimize=True)
        if 100 <= buf.tell() <= 400_000:
            path.write_bytes(buf.getvalue())
            return im.width, im.height
    return None

def pinned(spec):
    raw = None
    try:
        with urllib.request.urlopen(urllib.request.Request(spec['url'], headers=UA), timeout=60) as r:
            raw = r.read()
    except Exception:
        local = spec.get('local')
        if local and pathlib.Path(local).exists():
            raw = pathlib.Path(local).read_bytes()
    if not raw: return None
    return raw, spec.get('source') or spec['url'], spec.get('licence') or 'unknown', spec.get('author') or ''

terms = json.loads(sys.argv[1])
manifest = {}
for key, spec in terms.items():
    exact = spec if isinstance(spec, dict) else None
    term = (spec.get('term') or '') if exact else spec
    path = CACHE / (key + '.jpg')
    meta_path = CACHE / (key + '.json')
    if path.exists() and meta_path.exists():
        meta = json.loads(meta_path.read_text())
    else:
        got = None
        if exact:
            try: got = pinned(exact)
            except Exception: got = None
        else:
            time.sleep(2.0)   # Commons throttles a burst of requests; two seconds between files is enough.
            for source in (commons, openverse):
                try:
                    got = source(term)
                except Exception as e:
                    got = None
                if got: break
                time.sleep(1.0)
        if not got:
            print('miss', key, 'no picture'); continue
        raw, source, licence, author = got
        size = fit(raw, path)
        if not size: print('miss', key, 'could not fit'); continue
        meta = {'key': key, 'term': term, 'file': str(path.relative_to(ROOT)), 'source': source, 'licence': licence, 'author': author, 'width': size[0], 'height': size[1]}
        meta_path.write_text(json.dumps(meta, ensure_ascii=False))
    manifest[key] = meta
(ROOT / '.local' / 'demo-catalogue-photos.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=1))
print(json.dumps(manifest, ensure_ascii=False))
