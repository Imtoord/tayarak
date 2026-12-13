import { BadRequestException, Controller, Get, Header, HttpException, Injectable, Logger, Module, NotFoundException, Param, Req, Res, ServiceUnavailableException } from '@nestjs/common';
import type { IncomingMessage, ServerResponse } from 'node:http';

type Request = IncomingMessage & { ip?: string };
type Response = ServerResponse;
import { PrismaService } from '../database/prisma.service';
import { AttemptLimit, Public } from '../identity/identity';
import { open, type FileHandle } from 'node:fs/promises';
import { PMTiles, type RangeResponse, type Source } from 'pmtiles';
import { dailyTileLimit, fonts, pmtilesFile, protomapsKey, sprites, tileAllowed, upstream } from './map-config';

/**
 * The Protomaps basemap (roadmap MAP-01), served through the API so the key never reaches a phone or a browser.
 *
 * Protomaps' hosted API serves vector tiles (MVT) up to zoom 15; the key travels in the URL, so a key placed in a
 * client is readable by anyone with the app. Here PROTOMAPS_API_KEY stays on the server:
 * - GET /api/map/tiles/{z}/{x}/{y}.mvt    vector tiles from api.protomaps.com (counts against the key's quota)
 * - GET /api/map/glyphs/{font}/{range}.pbf label fonts for MapLibre (Protomaps' public assets, no key)
 * - GET /api/map/sprites/v4/light{,@2x}.{json,png} map icons for MapLibre (public assets, no key)
 *
 * Abuse limits, all before any outside request: zoom 0–15, tiles only over Egypt (with a margin) from zoom 6, a
 * per-address limit on outside requests, and MAP_TILES_DAILY_LIMIT outside tile requests per 24 hours in total.
 * Answers are cached in memory and by clients for a day, so panning a known area costs nothing.
 *
 * Tiles are public OpenStreetMap data, so no sign-in is needed. The routes, prices and positions drawn on the map come
 * from the authorised endpoints; nothing here knows about orders. OSRM stays the routing engine.
 */
export { egyptBounds, mapTileProblems, protomapsMaxZoom, tileAllowed } from './map-config';

/**
 * The archive as the PMTiles reader wants it: byte ranges out of a local file, which is what a region extract on
 * disk is. The browser FileSource cannot be used on a server, and an HTTP source would need a tile server.
 */
class ArchiveFile implements Source {
  constructor(private readonly path: string) {}
  private handle: Promise<FileHandle> | null = null;
  getKey() { return this.path; }
  async getBytes(offset: number, length: number): Promise<RangeResponse> {
    this.handle ??= open(this.path, 'r');
    const file = await this.handle;
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await file.read(buffer, 0, length, offset);
    return { data: buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + bytesRead) as ArrayBuffer };
  }
}

/** A small byte-bounded cache, oldest use first out. */
class ByteCache {
  private readonly items = new Map<string, Buffer>();
  private bytes = 0;
  constructor(private readonly maxBytes: number) {}
  get(key: string) { const value = this.items.get(key); if (value) { this.items.delete(key); this.items.set(key, value); } return value; }
  set(key: string, value: Buffer) {
    if (value.length > this.maxBytes / 8) return;
    const old = this.items.get(key); if (old) { this.bytes -= old.length; this.items.delete(key); }
    this.items.set(key, value); this.bytes += value.length;
    for (const [oldest, buffer] of this.items) { if (this.bytes <= this.maxBytes) break; this.items.delete(oldest); this.bytes -= buffer.length; }
  }
  clear() { this.items.clear(); this.bytes = 0; }
}

type Fetched = { status: 200 | 204; body: Buffer };

@Injectable()
export class MapTilesService {
  private readonly logger = new Logger('MapTiles');
  private readonly cache = new ByteCache(96 * 1024 * 1024);
  private readonly inflight = new Map<string, Promise<Fetched>>();
  private readonly perAddress = new AttemptLimit('map:address', 900, 'Too many map requests; try again later', 429, 600);
  constructor(private readonly db: PrismaService) {}

  /** For tests: forget cached answers. */
  forget() { this.cache.clear(); }

  /** One reader per archive path, reopened only if the setting changes. */
  private archive: PMTiles | null = null;
  private archivePath = '';

  private local(path: string): PMTiles {
    if (!this.archive || this.archivePath !== path) {
      this.archive = new PMTiles(new ArchiveFile(path));
      this.archivePath = path;
    }
    return this.archive;
  }

  /** A tile from the local archive: no upstream request, no key, and nothing against the daily limit. */
  private async fromArchive(path: string, z: number, x: number, y: number): Promise<Fetched> {
    const key = `local:${z}/${x}/${y}`;
    const cached = this.cache.get(key);
    if (cached) return { status: 200, body: cached };
    const tile = await this.local(path).getZxy(z, x, y);
    if (!tile) throw new NotFoundException('No such map tile');
    const body = Buffer.from(tile.data);
    this.cache.set(key, body);
    return { status: 200, body };
  }

  async tile(z: number, x: number, y: number, ip: string): Promise<Fetched> {
    const path = pmtilesFile();
    // Either a local archive or the hosted key can answer; with neither, the map says so and the app draws its
    // labelled empty state instead of an empty grey box.
    if (!path && !protomapsKey()) throw new ServiceUnavailableException('Map tiles are not configured');
    if (!tileAllowed(z, x, y)) throw new NotFoundException('No such map tile');
    if (path) return this.fromArchive(path, z, x, y);
    return this.fetchOnce(`tile:${z}/${x}/${y}`, ip, true, () => `${upstream().tiles}/${z}/${x}/${y}.mvt?key=${encodeURIComponent(protomapsKey())}`);
  }

  async glyphs(font: string, range: string, ip: string): Promise<Fetched> {
    const match = /^(\d+)-(\d+)\.pbf$/.exec(range);
    const start = Number(match?.[1]), end = Number(match?.[2]);
    if (!fonts.has(font) || !match || start % 256 !== 0 || end !== start + 255 || start > 65280) throw new NotFoundException('No such map font');
    return this.fetchOnce(`glyph:${font}/${start}`, ip, false, () => `${upstream().assets}/fonts/${encodeURIComponent(font)}/${start}-${end}.pbf`);
  }

  async sprite(name: string, ip: string): Promise<Fetched> {
    if (!sprites.has(name)) throw new NotFoundException('No such map icons');
    return this.fetchOnce(`sprite:${name}`, ip, false, () => `${upstream().assets}/sprites/v4/${name}`);
  }

  private async fetchOnce(key: string, ip: string, counted: boolean, url: () => string): Promise<Fetched> {
    const cached = this.cache.get(key);
    if (cached) return { status: cached.length ? 200 : 204, body: cached };
    const running = this.inflight.get(key);
    if (running) return running;
    // Registered before the first await, so callers asking for the same answer at once share one outside request.
    const work = (async () => {
      await this.perAddress.hit(this.db, ip);
      // The daily counter is shared by every instance; its window starts with the first outside tile request.
      if (counted) await new AttemptLimit('map:tiles-day', dailyTileLimit(), 'Map tiles paused until tomorrow', 503, 86400).hit(this.db, 'protomaps');
      const result = await this.download(url());
      this.cache.set(key, result.body);
      return result;
    })().finally(() => this.inflight.delete(key));
    this.inflight.set(key, work);
    return work;
  }

  /** Never puts the URL (it holds the key) into an error or a log line. */
  private async download(url: string): Promise<Fetched> {
    let response: globalThis.Response;
    try { response = await fetch(url, { signal: AbortSignal.timeout(8000), redirect: 'error' }); }
    catch { this.logger.warn('Map provider unreachable'); throw new ServiceUnavailableException('Map provider unreachable'); }
    if (response.status === 204 || response.status === 404) return { status: 204, body: Buffer.alloc(0) };
    if (response.status === 429) { this.logger.warn('Map provider limited the key'); throw new HttpException('Map provider busy; try again later', 503); }
    if (response.status === 401 || response.status === 403) { this.logger.error(`Map provider refused the key (${response.status})`); throw new ServiceUnavailableException('Map tiles are not available'); }
    if (!response.ok) { this.logger.warn(`Map provider answered ${response.status}`); throw new ServiceUnavailableException('Map provider failed'); }
    const length = Number(response.headers.get('content-length') ?? 0);
    if (length > 4 * 1024 * 1024) throw new ServiceUnavailableException('Map tile too large');
    const body = Buffer.from(await response.arrayBuffer());
    if (body.length > 4 * 1024 * 1024) throw new ServiceUnavailableException('Map tile too large');
    return { status: body.length ? 200 : 204, body };
  }
}

const int = (value: string) => (/^\d{1,8}$/.test(value) ? Number(value) : NaN);
function send(res: Response, result: Fetched, type: string) {
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (result.status === 204) { res.statusCode = 204; res.end(); return; }
  res.setHeader('Content-Type', type);
  res.statusCode = 200; res.end(result.body);
}

@Controller('api/map')
export class MapTilesController {
  constructor(private readonly maps: MapTilesService) {}

  @Public() @Get('tiles/:z/:x/:file')
  async tile(@Req() req: Request, @Res() res: Response, @Param('z') z: string, @Param('x') x: string, @Param('file') file: string) {
    const y = /^(\d{1,8})\.mvt$/.exec(file)?.[1];
    if (y === undefined) throw new BadRequestException('Ask for z/x/y.mvt');
    send(res, await this.maps.tile(int(z), int(x), Number(y), req.ip ?? ''), 'application/vnd.mapbox-vector-tile');
  }

  @Public() @Get('glyphs/:font/:range')
  async glyphs(@Req() req: Request, @Res() res: Response, @Param('font') font: string, @Param('range') range: string) {
    send(res, await this.maps.glyphs(font, range, req.ip ?? ''), 'application/x-protobuf');
  }

  @Public() @Get('sprites/v4/:name') @Header('X-Content-Type-Options', 'nosniff')
  async sprite(@Req() req: Request, @Res() res: Response, @Param('name') name: string) {
    send(res, await this.maps.sprite(name, req.ip ?? ''), name.endsWith('.png') ? 'image/png' : 'application/json');
  }
}

@Module({ providers: [MapTilesService], controllers: [MapTilesController], exports: [MapTilesService] })
export class MapTilesModule {}
