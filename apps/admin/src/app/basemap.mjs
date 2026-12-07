import { layers, namedFlavor } from '@protomaps/basemaps';
import { mapTileUrl } from '../security-headers.mjs';

/**
 * Which basemap the portal draws under authorised routes (roadmap MAP-01), chosen at build time:
 * - NEXT_PUBLIC_MAP_PROVIDER=protomaps: Protomaps vector tiles, fonts and icons, all through the API's /api/map/*
 *   (the key stays on the API server; the browser only talks to this origin, so the page policy needs no change).
 * - otherwise NEXT_PUBLIC_MAP_TILE_URL: the owner's own raster tile server (roadmap F4e), as before.
 * - neither: a plain background; the stops are still listed.
 */
export function mapProvider(value = process.env.NEXT_PUBLIC_MAP_PROVIDER, tiles = mapTileUrl()) {
  if (value?.trim() === 'protomaps') return 'protomaps';
  return tiles ? 'raster' : 'none';
}

export const protomapsAttribution = '<a href="https://protomaps.com">Protomaps</a> © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
const background = { id: 'background', type: 'background', paint: { 'background-color': '#efede4' } };

/** The MapLibre style for [provider]. [origin] is this page's origin: MapLibre needs absolute URLs. Labels in Arabic. */
export function basemapStyle(origin, provider = mapProvider(), tiles = mapTileUrl()) {
  if (provider === 'protomaps') {
    const api = `${new URL(origin).origin}/api/map`;
    return {
      version: 8,
      glyphs: `${api}/glyphs/{fontstack}/{range}.pbf`,
      sprite: `${api}/sprites/v4/light`,
      sources: { protomaps: { type: 'vector', tiles: [`${api}/tiles/{z}/{x}/{y}.mvt`], maxzoom: 15, attribution: protomapsAttribution } },
      layers: layers('protomaps', namedFlavor('light'), { lang: 'ar' }),
    };
  }
  if (provider === 'raster' && tiles) {
    return { version: 8, sources: { osm: { type: 'raster', tiles: [tiles], tileSize: 256, maxzoom: 19, attribution: '© OpenStreetMap contributors' } }, layers: [background, { id: 'osm', type: 'raster', source: 'osm' }] };
  }
  return { version: 8, sources: {}, layers: [background] };
}
