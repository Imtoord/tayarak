import { BadRequestException, Body, ConflictException, Controller, Delete, Get, Injectable, NotFoundException, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AttemptLimit, AuthRequest, Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { coordinate, integer, object, text } from '../validation';
import { activeBranch, customer, shownImage } from './access';
import { hoursInclude, withOpen } from './hours';
import { assertInsideAnyRegion, insideRegion } from './service-area';
import { productPicture } from '../media/links';
import { shopPictures, shownShopImages } from '../media/links';

const limit = 10, view = { id: true, label: true, details: true, latitude: true, longitude: true, version: true } satisfies Prisma.CustomerAddressSelect;
const show = (row: Prisma.CustomerAddressGetPayload<{ select: typeof view }>) => ({ ...row, latitude: Number(row.latitude), longitude: Number(row.longitude) });
const fields = ['label', 'details', 'latitude', 'longitude'];
const read = (input: Record<string, unknown>) => ({ label: text(input.label, 'label', 40), details: text(input.details, 'details', 400), latitude: coordinate(input.latitude, 'latitude', 90), longitude: coordinate(input.longitude, 'longitude', 180) });

/** Only the customer reads these. An order keeps its own copy of the text, so a later change never rewrites history. */
@Injectable()
export class CustomerAddresses {
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations) {}
  async list(user: Principal) {
    customer(user);
    return { items: (await this.db.customerAddress.findMany({ where: { customerId: user.id }, orderBy: [{ lastUsedAt: 'desc' }, { id: 'desc' }], take: limit, select: view })).map(show) };
  }
  async create(user: Principal, key: unknown, body: unknown) {
    customer(user); const data = read(object(body, fields));
    return this.mutations.run(user, key, 'address:create', body, async tx => {
      await assertInsideAnyRegion(tx, data.latitude, data.longitude);
      if (await tx.customerAddress.count({ where: { customerId: user.id } }) >= limit) throw new ConflictException('Remove an address first');
      // Only the id, so that a removed address leaves no copy in the stored answer.
      return tx.customerAddress.create({ data: { ...data, customerId: user.id }, select: { id: true, version: true } });
    });
  }
  async update(user: Principal, rawId: string, key: unknown, body: unknown) {
    customer(user);
    const id = text(rawId, 'addressId', 64), input = object(body, [...fields, 'expectedVersion']), version = integer(input.expectedVersion, 'expectedVersion'), data = read(input);
    return this.mutations.run(user, key, `address:${id}:update`, body, async tx => {
      await assertInsideAnyRegion(tx, data.latitude, data.longitude);
      const changed = await tx.customerAddress.updateMany({ where: { id, version, customerId: user.id }, data: { ...data, version: { increment: 1 } } });
      if (!changed.count) { if (await tx.customerAddress.count({ where: { id, customerId: user.id } })) throw new ConflictException('Address changed; refresh'); throw new NotFoundException(); }
      return { id, version: version + 1 };
    });
  }
  /** The address of the last order comes first next time. */
  async used(user: Principal, rawId: string) {
    customer(user);
    if (!(await this.db.customerAddress.updateMany({ where: { id: text(rawId, 'addressId', 64), customerId: user.id }, data: { lastUsedAt: new Date() } })).count) throw new NotFoundException();
    return { used: true };
  }
  async remove(user: Principal, rawId: string) {
    customer(user);
    await this.db.customerAddress.deleteMany({ where: { id: text(rawId, 'addressId', 64), customerId: user.id } });
    return { removed: true };
  }
}

type Hit = { id: string; branchId: string; name: string; pricePiasters: number };
@Injectable()
export class CatalogSearch {
  private readonly serviceable = new AttemptLimit('region:serviceable', 60, 'Too many checks; retry shortly');
  constructor(private readonly db: PrismaService) {}
  /** Only whether the point is inside the delivery area of the region; the boundary itself is never sent. */
  async inside(user: Principal, rawId: string, query: unknown) {
    customer(user);
    const input = object(query, ['lat', 'lng']), id = text(rawId, 'regionId', 64);
    const lat = Number(input.lat), lng = Number(input.lng);
    if (typeof input.lat !== 'string' || typeof input.lng !== 'string' || !input.lat.trim() || !input.lng.trim()) throw new BadRequestException('Invalid coordinates');
    coordinate(lat, 'lat', 90); coordinate(lng, 'lng', 180);
    await this.serviceable.hit(this.db, user.id);
    if (!await this.db.region.count({ where: { id, isActive: true } })) throw new NotFoundException();
    return { inside: await insideRegion(this.db, id, lat, lng) };
  }
  /** Shops and products of one region that a customer could order now. */
  async find(user: Principal, query: unknown) {
    customer(user);
    const input = object(query, ['regionId', 'q', 'openNow', 'sort']), regionId = text(input.regionId, 'regionId', 64), q = text(input.q, 'q', 60);
    // Optional filters (Phase 4): only shops open now, and cheapest products first.
    if (input.openNow !== undefined && !['true', 'false'].includes(String(input.openNow))) throw new BadRequestException('openNow must be true or false');
    if (input.sort !== undefined && !['relevance', 'price'].includes(String(input.sort))) throw new BadRequestException('sort must be relevance or price');
    const openOnly = input.openNow === 'true', byPrice = input.sort === 'price';
    if (q.length < 2) throw new BadRequestException('Type two letters or more');
    const pattern = `%${q.replace(/[\\%_]/g, '\\$&')}%`, starts = pattern.slice(1);
    const sellable = { ...activeBranch, regionId, products: { some: { isApproved: true, isAvailable: true, stockQuantity: { gt: 0 } } } } satisfies Prisma.VendorBranchWhereInput;
    const branchSelect = { id: true, regionId: true, isActive: true, label: true, readyInSeconds: true, vendor: { select: { id: true, name: true, category: true, cuisines: true, images: shownShopImages } }, ...hoursInclude } satisfies Prisma.VendorBranchSelect;
    const shopIds = (await this.db.$queryRaw<{ id: string }[]>`SELECT b.id FROM "VendorBranch" b JOIN "Vendor" v ON v.id=b."vendorId" WHERE b."regionId"=${regionId} AND b."isActive" AND v."isActive" AND (tayarak_search_form(v.name) LIKE tayarak_search_form(${pattern}) OR tayarak_search_form(b.label) LIKE tayarak_search_form(${pattern})) ORDER BY b.id LIMIT 20`).map(row => row.id);
    const hits = await this.db.$queryRaw<Hit[]>`SELECT p.id,p."branchId",p.name,p."pricePiasters" FROM "Product" p JOIN "VendorBranch" b ON b.id=p."branchId" JOIN "Vendor" v ON v.id=b."vendorId" JOIN "Region" r ON r.id=b."regionId"
      WHERE b."regionId"=${regionId} AND r."isActive" AND b."isActive" AND v."isActive" AND v.category<>'PHARMACY' AND p."isApproved" AND p."isAvailable" AND p."stockQuantity">0 AND p."searchName" LIKE tayarak_search_form(${pattern})
      ORDER BY p."searchName" LIKE tayarak_search_form(${starts}) DESC, p."pricePiasters", p.id LIMIT 40`;
    const [shops, branches, pictures] = await Promise.all([
      this.db.vendorBranch.findMany({ where: { AND: [sellable, { id: { in: shopIds } }] }, select: branchSelect, orderBy: { id: 'asc' } }),
      this.db.vendorBranch.findMany({ where: { id: { in: hits.map(row => row.branchId) } }, select: branchSelect }),
      this.db.product.findMany({ where: { id: { in: hits.map(row => row.id) } }, select: { id: true, images: shownImage } }),
    ]);
    // A shop that is shut now is marked (openNow false, nextOpensAt) instead of hidden, so that nobody adds from it.
    const now = new Date(), mark = (b: (typeof branches)[number] | undefined) => { if (!b) return undefined; const { isActive, vendor: { images, ...vendor }, ...row } = withOpen(b, now); return { ...row, vendor: { ...vendor, ...shopPictures(images) } }; };
    let products = hits.map(row => ({ ...row, ...productPicture(pictures.find(p => p.id === row.id)?.images[0]), branch: mark(branches.find(b => b.id === row.branchId)) }));
    let shown = shops.map(mark);
    if (openOnly) { shown = shown.filter(b => b?.openNow); products = products.filter(p => p.branch?.openNow); }
    if (byPrice) products = [...products].sort((a, b) => a.pricePiasters - b.pricePiasters || a.id.localeCompare(b.id));
    return { shops: shown, products };
  }

  /** Up to 8 names that start with what was typed: products on sale and shops of the region (Phase 4). */
  async suggest(user: Principal, query: unknown) {
    customer(user);
    const input = object(query, ['regionId', 'q']), regionId = text(input.regionId, 'regionId', 64), q = text(input.q, 'q', 60);
    if (q.length < 2) return { suggestions: [] };
    const starts = `${q.replace(/[\\%_]/g, '\\$&')}%`;
    const rows = await this.db.$queryRaw<{ name: string }[]>`
      SELECT name FROM (
        SELECT DISTINCT ON (p."searchName") p.name, 1 AS rank FROM "Product" p JOIN "VendorBranch" b ON b.id=p."branchId" JOIN "Vendor" v ON v.id=b."vendorId"
        WHERE b."regionId"=${regionId} AND b."isActive" AND v."isActive" AND v.category<>'PHARMACY' AND p."isApproved" AND p."isAvailable" AND p."stockQuantity">0 AND p."searchName" LIKE tayarak_search_form(${starts})
        UNION ALL
        SELECT DISTINCT ON (tayarak_search_form(v.name)) v.name, 0 AS rank FROM "VendorBranch" b JOIN "Vendor" v ON v.id=b."vendorId"
        WHERE b."regionId"=${regionId} AND b."isActive" AND v."isActive" AND v.category<>'PHARMACY' AND tayarak_search_form(v.name) LIKE tayarak_search_form(${starts})
      ) s ORDER BY rank, length(name), name LIMIT 8`;
    return { suggestions: [...new Set(rows.map(r => r.name))] };
  }
}

@Controller('api')
export class AddressController {
  constructor(private readonly addresses: CustomerAddresses, private readonly search: CatalogSearch) {}
  @Get('customer/addresses') list(@Req() r: AuthRequest) { return this.addresses.list(r.principal); }
  @Post('customer/addresses') create(@Req() r: AuthRequest, @Body() b: unknown) { return this.addresses.create(r.principal, r.headers['idempotency-key'], b); }
  @Patch('customer/addresses/:id') update(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.addresses.update(r.principal, id, r.headers['idempotency-key'], b); }
  @Post('customer/addresses/:id/used') used(@Req() r: AuthRequest, @Param('id') id: string) { return this.addresses.used(r.principal, id); }
  @Delete('customer/addresses/:id') remove(@Req() r: AuthRequest, @Param('id') id: string) { return this.addresses.remove(r.principal, id); }
  @Get('catalog/regions/:id/serviceable') inside(@Req() r: AuthRequest, @Param('id') id: string, @Query() q: unknown) { return this.search.inside(r.principal, id, q); }
  @Get('catalog/search') find(@Req() r: AuthRequest, @Query() q: unknown) { return this.search.find(r.principal, q); }
  @Get('catalog/suggest') suggest(@Req() r: AuthRequest, @Query() q: unknown) { return this.search.suggest(r.principal, q); }
}
