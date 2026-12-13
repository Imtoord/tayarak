/**
 * Settings and tile rules of the Protomaps basemap (map-tiles.ts). Kept free of Nest imports so the startup check
 * (config.ts) can use them without loading the identity module.
 */
type Env = Record<string, string | undefined>;
export const protomapsMaxZoom = 15;
const upstreamTiles = 'https://api.protomaps.com/tiles/v4';
const upstreamAssets = 'https://protomaps.github.io/basemaps-assets';
/** Egypt's extent plus about 50 km, as [west, south, east, north]. Wider than any service region by design. */
export const egyptBounds = [24.2, 21.5, 37.4, 32.1] as const;
/** Every font the Protomaps v4 style (@protomaps/basemaps 5) names. */
export const fonts = new Set(['Noto Sans Regular', 'Noto Sans Medium', 'Noto Sans Italic', 'Noto Sans Devanagari Regular v1']);
export const sprites = new Set(['light.json', 'light.png', 'light@2x.json', 'light@2x.png']);

export const protomapsKey = (env: Env = process.env) => env.PROTOMAPS_API_KEY?.trim() ?? '';
/**
 * A local PMTiles archive of the basemap (MAP_PMTILES_FILE), so a lab or a review build draws real streets from a
 * file on disk with no hosted key and no account. Same tiles, same style, same attribution: the archive holds the
 * Protomaps vector tiles, and the app asks this API for them either way.
 */
export const pmtilesFile = (env: Env = process.env) => env.MAP_PMTILES_FILE?.trim() ?? '';
export function dailyTileLimit(env: Env = process.env): number { return Number(env.MAP_TILES_DAILY_LIMIT?.trim() || 20000); }
/** Only the test harness may point the service at a local stand-in for Protomaps. */
export function upstream(env: Env = process.env) {
  const tiles = env.NODE_ENV === 'test' && env.PROTOMAPS_TEST_ORIGIN ? `${env.PROTOMAPS_TEST_ORIGIN}/tiles/v4` : upstreamTiles;
  const assets = env.NODE_ENV === 'test' && env.PROTOMAPS_TEST_ORIGIN ? `${env.PROTOMAPS_TEST_ORIGIN}/assets` : upstreamAssets;
  return { tiles, assets };
}

/** Startup check (config.ts). Names the setting, never its value. */
export function mapTileProblems(env: Env = process.env): string[] {
  const problems: string[] = [];
  const key = protomapsKey(env);
  if (key && !/^[A-Za-z0-9_-]{8,128}$/.test(key)) problems.push('PROTOMAPS_API_KEY must be the key from the Protomaps account page (letters, digits, - and _)');
  const archive = pmtilesFile(env);
  if (archive && !archive.startsWith('/')) problems.push('MAP_PMTILES_FILE must be an absolute path to a .pmtiles file');
  const limit = dailyTileLimit(env);
  if (!Number.isInteger(limit) || limit < 1 || limit > 1_000_000) problems.push('MAP_TILES_DAILY_LIMIT must be a whole number from 1 to 1000000');
  if (env.PROTOMAPS_TEST_ORIGIN && env.NODE_ENV !== 'test') problems.push('PROTOMAPS_TEST_ORIGIN is for NODE_ENV=test only');
  return problems;
}

/** Whether tile z/x/y is a real tile at zoom 0–15 and, from zoom 6, touches [egyptBounds]. */
export function tileAllowed(z: number, x: number, y: number): boolean {
  if (![z, x, y].every(Number.isSafeInteger) || z < 0 || z > protomapsMaxZoom) return false;
  const n = 2 ** z;
  if (x < 0 || y < 0 || x >= n || y >= n) return false;
  if (z < 6) return true;
  const lng = (t: number) => (t / n) * 360 - 180;
  const lat = (t: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * t) / n))) * 180) / Math.PI;
  const [west, south, east, north] = egyptBounds;
  return lng(x + 1) > west && lng(x) < east && lat(y) > south && lat(y + 1) < north;
}
