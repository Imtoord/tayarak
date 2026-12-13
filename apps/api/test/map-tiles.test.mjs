import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';
import { openRecoveryLab } from './recovery-fixture.mjs';

// A local stand-in for Protomaps, so no test reaches the internet or spends a real key. The key below is synthetic.
const key = 'SyntheticMapKey0123';
let L, base, upstream, origin, requests = [], answer = () => ({ status: 200, body: Buffer.from('synthetic-mvt') });
const tileOf = (lng, lat, z) => {
  const n = 2 ** z, r = lat * Math.PI / 180;
  return [z, Math.floor((lng + 180) / 360 * n), Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n)];
};
const cairo = (z = 14) => tileOf(31.2357, 30.0444, z);
const get = async path => { const r = await fetch(`${base}/api/map/${path}`); return { status: r.status, headers: r.headers, text: await r.text() }; };
const tile = ([z, x, y]) => get(`tiles/${z}/${x}/${y}.mvt`);
const names = ['PROTOMAPS_API_KEY', 'PROTOMAPS_TEST_ORIGIN', 'MAP_TILES_DAILY_LIMIT', 'MAP_PMTILES_FILE'];
let saved;

describe('Protomaps basemap through the API', { concurrency: false }, () => {
  before(async () => {
    saved = Object.fromEntries(names.map(name => [name, process.env[name]]));
    upstream = createServer((req, res) => { requests.push(req.url); const { status, body } = answer(req.url); res.statusCode = status; res.end(body); });
    await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${upstream.address().port}`;
    L = await openRecoveryLab({ vendors: 1 }); base = await L.app.getUrl();
  }, { timeout: 180_000 });
  after(async () => { await L?.close(); upstream?.close(); for (const name of names) { if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name]; } });
  beforeEach(async () => {
    Object.assign(process.env, { PROTOMAPS_API_KEY: key, PROTOMAPS_TEST_ORIGIN: origin, MAP_TILES_DAILY_LIMIT: '20000' });
    requests = []; answer = () => ({ status: 200, body: Buffer.from('synthetic-mvt') });
    L.app.get((await import('../dist/maps/map-tiles.js')).MapTilesService).forget();
    await L.db.attemptCounter.deleteMany({ where: { scope: { startsWith: 'map:' } } });
  });

  it('refuses every tile while no key is configured, without calling out', async () => {
    delete process.env.PROTOMAPS_API_KEY;
    assert.equal((await tile(cairo())).status, 503); assert.equal(requests.length, 0);
  });

  it('reads tiles from a local archive when one is set, and never calls out', async () => {
    // The archive itself is a lab artifact and is not committed; a missing file must fail loudly and locally,
    // rather than falling back to the hosted key behind the operator's back.
    process.env.MAP_PMTILES_FILE = '/tmp/definitely-not-here.pmtiles';
    const answer = await tile(cairo());
    assert.equal(answer.status, 500);
    assert.equal(requests.length, 0);
    delete process.env.MAP_PMTILES_FILE;
  });

  it('serves a Cairo vector tile with the key added on the server, then from the cache', async () => {
    const first = await tile(cairo());
    assert.equal(first.status, 200); assert.equal(first.text, 'synthetic-mvt');
    assert.equal(first.headers.get('content-type'), 'application/vnd.mapbox-vector-tile');
    assert.equal(first.headers.get('cache-control'), 'public, max-age=86400');
    const [z, x, y] = cairo();
    assert.deepEqual(requests, [`/tiles/v4/${z}/${x}/${y}.mvt?key=${key}`]);
    assert.equal((await tile(cairo())).status, 200); assert.equal(requests.length, 1);
  });

  it('asks Protomaps once when the same tile is requested many times at once', async () => {
    answer = () => ({ status: 200, body: Buffer.from('slow') });
    const results = await Promise.all(Array.from({ length: 6 }, () => tile(cairo(13))));
    assert.ok(results.every(r => r.status === 200)); assert.equal(requests.length, 1);
  });

  it('refuses tiles outside Egypt, above zoom 15 or malformed, without calling out', async () => {
    for (const t of [tileOf(2.35, 48.85, 14), tileOf(-74, 40.7, 10), cairo(16), [3, 8, 0], [-1, 0, 0]]) assert.equal((await tile(t)).status, 404, String(t));
    assert.equal((await get('tiles/14/1/2.png')).status, 400);
    assert.equal((await get(`tiles/14/1/${'9'.repeat(12)}.mvt`)).status, 400);
    assert.equal((await tile([2, 1, 1])).status, 200, 'low zooms show the whole world');
    assert.deepEqual(requests, ['/tiles/v4/2/1/1.mvt?key=' + key]);
  });

  it('passes on an empty tile, and hides the key when Protomaps refuses it', async () => {
    answer = () => ({ status: 404, body: '' });
    assert.equal((await tile(cairo(12))).status, 204);
    answer = () => ({ status: 403, body: 'bad key ' + key });
    const refused = await tile(cairo(11));
    assert.equal(refused.status, 503); assert.ok(!refused.text.includes(key)); assert.ok(!refused.text.includes(origin));
    answer = () => ({ status: 500, body: '' });
    assert.equal((await tile(cairo(10))).status, 503);
  });

  it('stops asking Protomaps once the daily limit is used', async () => {
    process.env.MAP_TILES_DAILY_LIMIT = '2';
    const [z, x, y] = cairo(15);
    assert.equal((await tile([z, x, y])).status, 200); assert.equal((await tile([z, x + 1, y])).status, 200);
    assert.equal((await tile([z, x + 2, y])).status, 503);
    assert.equal(requests.length, 2);
    assert.equal((await tile([z, x, y])).status, 200, 'cached tiles still show');
  });

  it('serves the label fonts and icons MapLibre needs, and nothing else', async () => {
    const font = await get('glyphs/Noto%20Sans%20Regular/1536-1791.pbf');
    assert.equal(font.status, 200); assert.equal(font.headers.get('content-type'), 'application/x-protobuf');
    assert.equal((await get('sprites/v4/light@2x.json')).status, 200);
    assert.deepEqual(requests, ['/assets/fonts/Noto%20Sans%20Regular/1536-1791.pbf', '/assets/sprites/v4/light@2x.json']);
    for (const path of ['glyphs/Arial/0-255.pbf', 'glyphs/Noto%20Sans%20Regular/0-300.pbf', 'glyphs/Noto%20Sans%20Regular/100-355.pbf', 'sprites/v4/dark.json', 'sprites/v4/..%2Flight.json']) assert.equal((await get(path)).status, 404, path);
    assert.equal(requests.length, 2);
  });
});

describe('Protomaps settings', () => {
  it('checks the key format, the daily limit and keeps the test origin to tests', async () => {
    const { mapTileProblems, tileAllowed } = await import('../dist/maps/map-tiles.js');
    assert.deepEqual(mapTileProblems({ NODE_ENV: 'development' }), []);
    assert.deepEqual(mapTileProblems({ NODE_ENV: 'development', PROTOMAPS_API_KEY: 'abcdef0123456789', MAP_TILES_DAILY_LIMIT: '500' }), []);
    for (const env of [{ PROTOMAPS_API_KEY: 'has spaces in it' }, { PROTOMAPS_API_KEY: 'short' }, { MAP_TILES_DAILY_LIMIT: '0' }, { MAP_TILES_DAILY_LIMIT: '1.5' }, { PROTOMAPS_TEST_ORIGIN: 'http://127.0.0.1:1' }])
      assert.equal(mapTileProblems({ NODE_ENV: 'production', ...env }).length, 1, JSON.stringify(env));
    const problems = mapTileProblems({ NODE_ENV: 'production', PROTOMAPS_API_KEY: 'bad key!' }).join(' ');
    assert.ok(!problems.includes('bad key!'), 'never repeats the value');
    assert.equal(tileAllowed(...tileOf(32.9, 24.1, 15)), true, 'Aswan');
    assert.equal(tileAllowed(...tileOf(29.9, 31.2, 15)), true, 'Alexandria');
    assert.equal(tileAllowed(...tileOf(39.8, 21.4, 12)), false, 'Mecca');
  });
});
