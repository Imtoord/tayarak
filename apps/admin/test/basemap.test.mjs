import assert from 'node:assert/strict';
import { it } from 'node:test';
import { basemapStyle, mapProvider } from '../src/app/basemap.mjs';
import { contentSecurityPolicy } from '../src/security-headers.mjs';

const raster = 'https://tiles.example/{z}/{x}/{y}.png';

it('picks Protomaps only when asked, then the own tile server, then nothing', () => {
  assert.equal(mapProvider('protomaps', null), 'protomaps');
  assert.equal(mapProvider(' protomaps ', raster), 'protomaps');
  assert.equal(mapProvider(undefined, raster), 'raster');
  assert.equal(mapProvider('maptiler', null), 'none');
  assert.equal(mapProvider(undefined, null), 'none');
});

it('loads every Protomaps resource from this origin, never with a key, with Arabic labels and attribution', () => {
  const style = basemapStyle('http://127.0.0.1:3000/operations?x=1', 'protomaps');
  const json = JSON.stringify(style);
  const urls = [style.glyphs, style.sprite, ...style.sources.protomaps.tiles];
  assert.deepEqual(urls, ['http://127.0.0.1:3000/api/map/glyphs/{fontstack}/{range}.pbf', 'http://127.0.0.1:3000/api/map/sprites/v4/light', 'http://127.0.0.1:3000/api/map/tiles/{z}/{x}/{y}.mvt']);
  assert.equal(style.sources.protomaps.type, 'vector'); assert.equal(style.sources.protomaps.maxzoom, 15);
  assert.ok(!/key=|protomaps\.com\/tiles|github\.io/.test(json));
  assert.match(style.sources.protomaps.attribution, /OpenStreetMap/);
  assert.ok(json.includes('name:ar'), 'labels prefer the Arabic name');
  assert.ok(style.layers.length > 20 && style.layers.every(layer => layer.source === undefined || layer.source === 'protomaps'));
});

it('keeps the raster server and the plain background as before', () => {
  const style = basemapStyle('http://127.0.0.1:3000', 'raster', raster);
  assert.deepEqual(style.sources.osm.tiles, [raster]); assert.equal(style.layers[1].type, 'raster');
  assert.deepEqual(basemapStyle('http://127.0.0.1:3000', 'none', null).sources, {});
});

it('needs no outside origin in the page policy for Protomaps', () => {
  const policy = contentSecurityPolicy('a'.repeat(24), false, null);
  assert.match(policy, /connect-src 'self';/); assert.match(policy, /img-src 'self' blob: data:;/);
});

it('keeps the Flutter apps on the same Protomaps style as the portal', async () => {
  const { readFileSync } = await import('node:fs');
  const { flutterStyleFile, flutterStyleSource, forFlutter } = await import('../scripts/protomaps-flutter-style.mjs');
  assert.equal(readFileSync(flutterStyleFile, 'utf8').replace(/\r\n/g, '\n'), flutterStyleSource(), 'run node apps/admin/scripts/protomaps-flutter-style.mjs');
  assert.deepEqual(forFlutter(['in', ['get', 'kind'], ['literal', ['a', 'b']]]), ['match', ['get', 'kind'], ['a', 'b'], true, false]);
  assert.deepEqual(forFlutter(['format', ['get', 'name'], {}, '\n', {}, ['get', 'name2'], {}]), ['get', 'name']);
  assert.ok(!flutterStyleSource().includes('"format"') && !flutterStyleSource().includes('Noto Sans'));
  assert.deepEqual(forFlutter({ layout: { 'text-font': ['Noto Sans Medium'] } }), { layout: { 'text-font': ['Cairo'] } });
});
