import { Body, Controller, Header, HttpCode, Injectable, Logger, Module, Post, Req } from '@nestjs/common';
import { VendorCategory } from '@prisma/client';
import { currentCustomer } from '../commerce/access';
import { insideRegion } from '../commerce/service-area';
import { PrismaService } from '../database/prisma.service';
import { Boundary, pointInBoundary } from '../domain/region-geometry';
import { AttemptLimit, AuthRequest, Principal } from '../identity/identity';
import { coordinate, object, text } from '../validation';
import { Found, LatLng, Place, PlaceIndex, PlaceKind, placesFile, readPlaces } from './place-index';

const kinds: Record<VendorCategory, PlaceKind> = { RESTAURANT: 'FOOD', PHARMACY: 'PHARMACY', GROCERY: 'SHOP', BAKERY: 'FOOD', OTHER: 'SHOP' };

/**
 * «على فين؟» by its name (docs/production/PLACES.md). Two sources: the places file of the map, and the open shops of the
 * region, which the map often does not know. Nobody else is asked, and nothing that was typed or pointed at is stored or
 * logged: both questions are a POST, so that they are never part of an address.
 */
@Injectable()
export class PlaceService {
  private readonly logger = new Logger('Places');
  private readonly map: PlaceIndex;
  private readonly shops = new Map<string, { until: number; index: Promise<PlaceIndex> }>();
  /** A question for every letter of a quick writer, and some more. */
  private readonly searches = new AttemptLimit('places:search', 120, 'Too many searches; retry in a minute');
  private readonly looks = new AttemptLimit('places:near', 60, 'Too many requests; retry shortly');
  constructor(private readonly db: PrismaService) { this.map = this.load(); }

  /** Without a file, or with a bad one, the shops are still found and the apps still have their map. */
  private load(): PlaceIndex {
    const file = placesFile();
    if (!file) return new PlaceIndex([]);
    try { const { source, places } = readPlaces(file); this.logger.log(`${places.length} places (${source})`); return new PlaceIndex(places); }
    catch (error) { this.logger.error(`PLACES_FILE was not read: ${(error as Error).message}`); return new PlaceIndex([]); }
  }

  private shopsOf(regionId: string): Promise<PlaceIndex> {
    const kept = this.shops.get(regionId);
    if (kept && kept.until > Date.now()) return kept.index;
    const index = this.db.vendorBranch.findMany({ where: { regionId, isActive: true, closedByStaff: false, vendor: { isActive: true }, region: { isActive: true } }, select: { label: true, latitude: true, longitude: true, vendor: { select: { name: true, category: true } } }, take: 2000 })
      .then(rows => new PlaceIndex(rows.map((row): Place => ({ name: row.vendor.name, other: [`${row.vendor.name} ${row.label}`], kind: kinds[row.vendor.category], lat: Number(row.latitude), lng: Number(row.longitude) }))));
    if (this.shops.size > 200) this.shops.clear();
    this.shops.set(regionId, { until: Date.now() + 60_000, index });
    index.catch(() => this.shops.delete(regionId));
    return index;
  }

  async search(user: Principal, body: unknown): Promise<{ places: Found[] }> {
    await currentCustomer(this.db, user);
    const input = object(body, ['regionId', 'text', 'lat', 'lng']);
    const regionId = text(input.regionId, 'regionId', 64), typed = text(input.text, 'text', 120);
    const near: LatLng | undefined = input.lat === undefined && input.lng === undefined ? undefined : [coordinate(input.lat, 'lat', 90), coordinate(input.lng, 'lng', 180)];
    await this.searches.hit(this.db, user.id);
    const region = await this.db.region.findFirst({ where: { id: regionId, isActive: true }, select: { boundary: true } });
    if (!region) return { places: [] };
    const boundary = region.boundary === null ? null : region.boundary as unknown as Boundary;
    // Only where the service goes: another place would be refused after it was chosen.
    const keep = (at: { lat: number; lng: number }) => !boundary || pointInBoundary(boundary, at.lng, at.lat);
    return { places: PlaceIndex.find([await this.shopsOf(regionId), this.map], typed, { near, keep }) };
  }

  /** What the pin stands on, so that the customer and the Rider read a name and not «a place on the map». */
  async near(user: Principal, body: unknown): Promise<{ place: Found | null }> {
    await currentCustomer(this.db, user);
    const input = object(body, ['regionId', 'lat', 'lng']);
    const regionId = text(input.regionId, 'regionId', 64), lat = coordinate(input.lat, 'lat', 90), lng = coordinate(input.lng, 'lng', 180);
    await this.looks.hit(this.db, user.id);
    if (!await insideRegion(this.db, regionId, lat, lng)) return { place: null };
    const shop = (await this.shopsOf(regionId)).nearest(lat, lng, 25), map = this.map.nearest(lat, lng);
    return { place: shop && (!map || map.kind === 'STREET' || shop.meters! <= map.meters!) ? shop : map };
  }
}

@Controller('api/map/places')
export class PlaceController {
  constructor(private readonly places: PlaceService) {}
  @Post() @HttpCode(200) @Header('Cache-Control', 'no-store') search(@Req() r: AuthRequest, @Body() b: unknown) { return this.places.search(r.principal, b); }
  @Post('near') @HttpCode(200) @Header('Cache-Control', 'no-store') near(@Req() r: AuthRequest, @Body() b: unknown) { return this.places.near(r.principal, b); }
}

@Module({ providers: [PlaceService], controllers: [PlaceController] })
export class PlacesModule {}
