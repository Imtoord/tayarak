import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, Injectable, NotFoundException, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, Principal } from '../identity/identity';
import { regionAdmin } from '../logistics/controls';
import { Mutations } from '../management/mutations';
import { shopPictures, shownShopImages } from '../media/links';
import { promotionsApproved } from '../promotions/gate';
import { requestOrigin } from '../request-context';
import { ratings } from '../reviews/reviews';
import { integer, object, text } from '../validation';
import { activeBranch, customer, shelfProduct, shelfSelect } from './access';
import { branchesWhere, hoursInclude, openState, withOpen } from './hours';
import { lowestPriceSql } from './options';
import { shopPlace } from './shop-place';
import { regionKinds } from './shop-kinds';

type Db = Prisma.TransactionClient;
/** A region curates at most this many categories; the home shows them in one row. */
export const maxCategories = 30;
/** At most this many shops are featured at once in a region: one row on the home. */
export const maxFeatured = 12;
/** A category page shows at most this many products: open shops first, then the lowest price a customer can pay. */
export const categoryPage = 60;
const maxSections = 20;

const orderableProducts = { some: { isApproved: true, isAvailable: true, stockQuantity: { gt: 0 } } } satisfies Prisma.ProductListRelationFilter;
export const branchSelect = { id: true, regionId: true, isActive: true, label: true, addressText: true, readyInSeconds: true, vendor: { select: { id: true, name: true, category: true, cuisines: true, images: shownShopImages } }, ...hoursInclude } satisfies Prisma.VendorBranchSelect;
type ShopRow = Prisma.VendorBranchGetPayload<{ select: typeof branchSelect }>;
/** The shop as every customer listing shows it: open now or when it opens, and its approved pictures. */
export const shown = (row: ShopRow, now: Date) => { const { isActive, vendor: { images, ...vendor }, ...rest } = withOpen(row, now); return { ...rest, vendor: { ...vendor, ...shopPictures(images) } }; };

/**
 * Promotion codes a customer of the region could use now, in their public fields only: never a personal credit, a code
 * not started, ended, used up or out of budget, or one of a shop that is off; never budgets, counters, funding or staff.
 * The home's offers row and the «عروض» tab both read this, and both only while real orders accept codes (D12).
 */
export async function publicPromotions(db: Db, regionId: string, now: Date, limit: number) {
  const rows = await db.promotion.findMany({
    // Only codes a real cash order can take (promotions/gate.ts realOrderPromotion): a product discount a shop funds.
    where: { regionId, status: 'ACTIVE', ownerCustomerId: null, startsAt: { lte: now }, endsAt: { gt: now }, funding: 'MERCHANT', kind: { in: ['FIXED_GOODS', 'PERCENT_GOODS'] }, branch: activeBranch },
    select: { id: true, code: true, kind: true, amountPiasters: true, percentBps: true, maxDiscountPiasters: true, minGoodsPiasters: true, endsAt: true, totalLimit: true, redeemedCount: true, budgetPiasters: true, spentPiasters: true, branch: { select: branchSelect } },
    orderBy: [{ endsAt: 'asc' }, { id: 'asc' }], take: limit * 2 });
  return rows.filter(row => row.redeemedCount < row.totalLimit && (row.budgetPiasters === null || row.spentPiasters < row.budgetPiasters)).slice(0, limit)
    .map(({ totalLimit, redeemedCount, budgetPiasters, spentPiasters, ...row }) => row);
}

const sortOrderOf = (value: unknown) => {
  if (value === undefined) return 0;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 99) throw new BadRequestException('sortOrder must be 0 to 99');
  return value;
};
const name = (value: unknown, field: string) => {
  const result = text(value, field, 30);
  if (result.length < 2) throw new BadRequestException(`${field} must be 2 to 30 characters`);
  return result;
};
const sectionsOf = (value: unknown) => {
  if (!Array.isArray(value) || value.length < 1 || value.length > maxSections) throw new BadRequestException(`sections must list 1 to ${maxSections} shop sections`);
  return value.map((section, i) => text(section, `sections[${i}]`, 60));
};
const endOf = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  const at = new Date(text(value, 'endsAt', 40));
  if (Number.isNaN(at.getTime())) throw new BadRequestException('endsAt must be a date and time');
  if (at <= new Date()) throw new BadRequestException('endsAt has already passed');
  return at;
};

/**
 * The richer customer home (roadmap F10.1, docs/DISCOVERY_AND_ADDRESSES.md): product categories and featured shops
 * that the region's staff curate, and the offers row. Customers only ever see what they could order now: approved,
 * available, in stock, from an active shop of an active region, never from a pharmacy.
 */
@Injectable()
export class HomeDiscovery {
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations) {}
  private audit(tx: Db, user: Principal, action: string, entityKind: string, entityId: string, detail: Prisma.InputJsonObject) {
    return tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action, entityKind, entityId, detailJson: detail } });
  }
  /** Each section in the same form the comparison uses, without repeats. */
  private async forms(db: Db, sections: string[]) {
    const rows = await db.$queryRaw<{ form: string }[]>`SELECT DISTINCT tayarak_search_form(btrim(s)) AS form FROM unnest(${sections}::text[]) s`;
    return rows.map(row => row.form).sort();
  }
  /** Orderable products of the region per live category. */
  private async counts(db: Db, regionId: string) {
    const rows = await db.$queryRaw<{ id: string; products: number }[]>`
      SELECT c.id, count(p.id)::int AS products FROM "ProductCategory" c
      JOIN "VendorBranch" b ON b."regionId"=c."regionId" AND b."isActive"
      JOIN "Vendor" v ON v.id=b."vendorId" AND v."isActive" AND v.category<>'PHARMACY'
      JOIN "Product" p ON p."branchId"=b.id AND p."isApproved" AND p."isAvailable" AND p."stockQuantity">0 AND tayarak_search_form(btrim(p.section)) = ANY(c.sections)
      WHERE c."regionId"=${regionId} AND c."removedAt" IS NULL GROUP BY c.id`;
    return new Map(rows.map(row => [row.id, row.products]));
  }

  // ---- Customers -------------------------------------------------------------------------------------------------

  /** Everything the home shows for a region in one answer. An unknown or closed region has nothing to show. */
  async home(user: Principal, query: unknown) {
    customer(user);
    const regionId = text(object(query, ['regionId']).regionId, 'regionId', 64), now = new Date(), enabled = promotionsApproved();
    if (!await this.db.region.count({ where: { id: regionId, isActive: true } })) return { categories: [], shopKinds: [], featured: [], offers: { enabled, items: [] } };
    const [categories, counts, featured, offers, shopKinds] = await Promise.all([
      this.db.productCategory.findMany({ where: { regionId, removedAt: null }, select: { id: true, nameAr: true, nameEn: true }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }], take: maxCategories }),
      this.counts(this.db, regionId),
      this.db.featuredShop.findMany({ where: { regionId, removedAt: null, OR: [{ endsAt: null }, { endsAt: { gt: now } }], branch: { ...activeBranch, products: orderableProducts } }, select: { branch: { select: branchSelect } }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }], take: maxFeatured }),
      enabled ? this.offers(regionId, now) : Promise.resolve([]),
      regionKinds(this.db, regionId),
    ]);
    const stars = await ratings(this.db, 'SHOP', featured.map(row => row.branch.id));
    return {
      // A category with nothing to order now is left out, so a tap never opens an empty page.
      categories: categories.filter(c => (counts.get(c.id) ?? 0) > 0).map(c => ({ id: c.id, name: c.nameAr, nameEn: c.nameEn, products: counts.get(c.id) })),
      // Kinds of shop the staff added (docs/production/SHOP_KINDS.md); an app that does not know them ignores this.
      shopKinds,
      featured: featured.map(({ branch }) => ({ ...shown(branch, now), rating: stars.get(branch.id) })),
      // While real orders refuse codes (owner decision D12, docs/production/PROMOTIONS.md) there is no offers row at all.
      offers: { enabled, items: offers },
    };
  }

  /** Codes a customer of the region could use now; never a personal credit, a used-up code or a shop that is off. */
  private async offers(regionId: string, now: Date) {
    return (await publicPromotions(this.db, regionId, now, 10))
      .map(({ branch, ...row }) => ({ ...row, shop: branch ? { id: branch.id, label: branch.label, vendorName: branch.vendor.name } : null }));
  }

  /** The products of one category across the region's shops, as each shop's own page shows them: open shops first, then
   * the lower price. The database puts them in that order before the limit, so a dearer open shop is never cut out. */
  async categoryProducts(user: Principal, rawId: string) {
    customer(user);
    const id = text(rawId, 'categoryId', 64), now = new Date();
    const category = await this.db.productCategory.findFirst({ where: { id, removedAt: null, region: { isActive: true } }, select: { id: true, regionId: true, nameAr: true, nameEn: true } });
    if (!category) throw new NotFoundException();
    const openNow = await branchesWhere(this.db, category.regionId, branch => openState(branch, now).open);
    const order = (await this.db.$queryRaw<{ id: string }[]>`
      SELECT p.id FROM "ProductCategory" c
      JOIN "VendorBranch" b ON b."regionId"=c."regionId" AND b."isActive"
      JOIN "Vendor" v ON v.id=b."vendorId" AND v."isActive" AND v.category<>'PHARMACY'
      JOIN "Product" p ON p."branchId"=b.id AND p."isApproved" AND p."isAvailable" AND p."stockQuantity">0 AND tayarak_search_form(btrim(p.section)) = ANY(c.sections)
      WHERE c.id=${id} ORDER BY b.id = ANY(${openNow}::text[]) DESC, ${lowestPriceSql}, p.id LIMIT ${categoryPage}`).map(row => row.id);
    const rows = await this.db.product.findMany({ where: { id: { in: order } }, select: { ...shelfSelect, branch: { select: branchSelect } } });
    const products = rows.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)).map(({ branch, ...row }) => ({ ...shelfProduct(row, now), branch: shown(branch, now) }));
    return { category: { id: category.id, name: category.nameAr, nameEn: category.nameEn }, products };
  }

  // ---- Staff: categories -----------------------------------------------------------------------------------------

  /** The region's categories with what each gathers now, and every shop section of the region to choose from. */
  async staffCategories(user: Principal, regionId: string) {
    const region = text(regionId, 'regionId', 64);
    await regionAdmin(this.db, user, region);
    const [rows, counts, sections] = await Promise.all([
      this.db.productCategory.findMany({ where: { regionId: region, removedAt: null }, select: { id: true, nameAr: true, nameEn: true, sections: true, sortOrder: true, version: true, createdAt: true }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] }),
      this.counts(this.db, region),
      this.db.$queryRaw<{ form: string; example: string; products: number }[]>`
        SELECT tayarak_search_form(btrim(p.section)) AS form, min(btrim(p.section)) AS example, count(*)::int AS products FROM "Product" p
        JOIN "VendorBranch" b ON b.id=p."branchId" JOIN "Vendor" v ON v.id=b."vendorId"
        WHERE b."regionId"=${region} AND v.category<>'PHARMACY' AND p."isApproved" AND btrim(coalesce(p.section, ''))<>''
        GROUP BY 1 ORDER BY 3 DESC, 1 LIMIT 200`,
    ]);
    const owner = (form: string) => rows.find(row => row.sections.includes(form))?.id ?? null;
    return { categories: rows.map(row => ({ ...row, products: counts.get(row.id) ?? 0 })), sections: sections.map(row => ({ ...row, categoryId: owner(row.form) })) };
  }

  async createCategory(user: Principal, regionId: string, key: unknown, body: unknown) {
    const region = text(regionId, 'regionId', 64), input = object(body, ['nameAr', 'nameEn', 'sections', 'sortOrder']);
    const data = { nameAr: name(input.nameAr, 'nameAr'), nameEn: name(input.nameEn, 'nameEn'), sortOrder: sortOrderOf(input.sortOrder) }, sections = sectionsOf(input.sections);
    await regionAdmin(this.db, user, region);
    return this.mutations.run(user, key, `region:${region}:category`, body, async tx => {
      await regionAdmin(tx, user, region);
      await tx.$queryRaw`SELECT id FROM "Region" WHERE id=${region} FOR UPDATE`;
      if (await tx.productCategory.count({ where: { regionId: region, removedAt: null } }) >= maxCategories) throw new ConflictException(`A region has at most ${maxCategories} categories; take one down first`);
      await this.uniqueName(tx, region, data.nameAr);
      const row = await tx.productCategory.create({ data: { ...data, regionId: region, sections: await this.forms(tx, sections), createdById: user.id }, select: { id: true, nameAr: true, nameEn: true, sections: true, sortOrder: true, version: true } });
      await this.audit(tx, user, 'CATEGORY_CREATED', 'ProductCategory', row.id, { regionId: region, nameAr: row.nameAr, nameEn: row.nameEn, sections: row.sections, sortOrder: row.sortOrder });
      return row;
    });
  }
  private async uniqueName(tx: Db, region: string, nameAr: string, except = '') {
    const [{ taken }] = await tx.$queryRaw<{ taken: number }[]>`SELECT count(*)::int AS taken FROM "ProductCategory" WHERE "regionId"=${region} AND "removedAt" IS NULL AND id<>${except} AND tayarak_search_form("nameAr")=tayarak_search_form(${nameAr})`;
    if (taken) throw new ConflictException('The region already has a category of this name');
  }

  async updateCategory(user: Principal, rawId: string, key: unknown, body: unknown) {
    const id = text(rawId, 'categoryId', 64), input = object(body, ['nameAr', 'nameEn', 'sections', 'sortOrder', 'expectedVersion']);
    const version = integer(input.expectedVersion, 'expectedVersion');
    const data = { nameAr: name(input.nameAr, 'nameAr'), nameEn: name(input.nameEn, 'nameEn'), sortOrder: sortOrderOf(input.sortOrder) }, sections = sectionsOf(input.sections);
    const category = await this.db.productCategory.findUnique({ where: { id }, select: { regionId: true } });
    if (!category) throw new NotFoundException();
    await regionAdmin(this.db, user, category.regionId);
    return this.mutations.run(user, key, `category:${id}:update`, body, async tx => {
      await regionAdmin(tx, user, category.regionId);
      await tx.$queryRaw`SELECT id FROM "Region" WHERE id=${category.regionId} FOR UPDATE`;
      await this.uniqueName(tx, category.regionId, data.nameAr, id);
      const forms = await this.forms(tx, sections);
      const { count } = await tx.productCategory.updateMany({ where: { id, version, removedAt: null }, data: { ...data, sections: forms, version: { increment: 1 } } });
      if (!count) { if (await tx.productCategory.count({ where: { id, removedAt: null } })) throw new ConflictException('The category changed; refresh'); throw new NotFoundException(); }
      await this.audit(tx, user, 'CATEGORY_UPDATED', 'ProductCategory', id, { regionId: category.regionId, ...data, sections: forms, version: version + 1 });
      return { id, ...data, sections: forms, version: version + 1 };
    });
  }

  async removeCategory(user: Principal, rawId: string, key: unknown, body: unknown) {
    const id = text(rawId, 'categoryId', 64), reason = text(object(body, ['reason']).reason, 'reason', 500);
    const category = await this.db.productCategory.findUnique({ where: { id }, select: { regionId: true } });
    if (!category) throw new NotFoundException();
    await regionAdmin(this.db, user, category.regionId);
    return this.mutations.run(user, key, `category:${id}:remove`, body, async tx => {
      await regionAdmin(tx, user, category.regionId);
      const { count } = await tx.productCategory.updateMany({ where: { id, removedAt: null }, data: { removedAt: new Date(), removedById: user.id, removeReason: reason } });
      if (!count) throw new ConflictException('The category is already down');
      await this.audit(tx, user, 'CATEGORY_REMOVED', 'ProductCategory', id, { regionId: category.regionId, reason });
      return { id, removed: true };
    });
  }

  // ---- Staff: featured shops -------------------------------------------------------------------------------------

  async staffFeatured(user: Principal, regionId: string) {
    const region = text(regionId, 'regionId', 64), now = new Date();
    await regionAdmin(this.db, user, region);
    const rows = await this.db.featuredShop.findMany({ where: { regionId: region, removedAt: null }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      select: { id: true, branchId: true, sortOrder: true, endsAt: true, createdAt: true, branch: { select: { label: true, isActive: true, vendor: { select: { name: true, isActive: true, category: true } }, products: { where: orderableProducts.some, select: { id: true }, take: 1 } } } } });
    return rows.map(({ branch, ...row }) => {
      const ended = row.endsAt !== null && row.endsAt <= now, orderable = branch.isActive && branch.vendor.isActive && branch.vendor.category !== 'PHARMACY' && branch.products.length > 0;
      // `shown` is what customers see now; a featured shop that is switched off or has nothing to sell drops out by itself.
      return { ...row, shopName: shopPlace(branch, ' – '), ended, shown: !ended && orderable };
    });
  }

  async feature(user: Principal, regionId: string, key: unknown, body: unknown) {
    const region = text(regionId, 'regionId', 64), input = object(body, ['branchId', 'sortOrder', 'endsAt']);
    const branchId = text(input.branchId, 'branchId', 64), sortOrder = sortOrderOf(input.sortOrder), endsAt = endOf(input.endsAt);
    await regionAdmin(this.db, user, region);
    return this.mutations.run(user, key, `region:${region}:featured`, body, async tx => {
      await regionAdmin(tx, user, region);
      await tx.$queryRaw`SELECT id FROM "Region" WHERE id=${region} FOR UPDATE`;
      // Only a shop customers can order from: active, of an active vendor, never a pharmacy.
      if (!await tx.vendorBranch.count({ where: { id: branchId, regionId: region, isActive: true, vendor: { isActive: true, category: { not: 'PHARMACY' } } } })) throw new NotFoundException('No such active shop in this region');
      const now = new Date();
      // A featuring that ended by its date is taken down first, so the shop can be featured again.
      const ended = await tx.featuredShop.findMany({ where: { branchId, removedAt: null, endsAt: { lte: now } }, select: { id: true } });
      for (const row of ended) {
        await tx.featuredShop.update({ where: { id: row.id }, data: { removedAt: now, removedById: user.id, removeReason: 'Ended' } });
        await this.audit(tx, user, 'SHOP_UNFEATURED', 'FeaturedShop', row.id, { regionId: region, branchId, reason: 'Ended' });
      }
      if (await tx.featuredShop.count({ where: { branchId, removedAt: null } })) throw new ConflictException('This shop is already featured');
      if (await tx.featuredShop.count({ where: { regionId: region, removedAt: null } }) >= maxFeatured) throw new ConflictException(`A region features at most ${maxFeatured} shops; take one down first`);
      const row = await tx.featuredShop.create({ data: { regionId: region, branchId, sortOrder, endsAt, createdById: user.id }, select: { id: true, branchId: true, sortOrder: true, endsAt: true } });
      await this.audit(tx, user, 'SHOP_FEATURED', 'FeaturedShop', row.id, { regionId: region, branchId, sortOrder, endsAt: endsAt?.toISOString() ?? null });
      return row;
    });
  }

  async unfeature(user: Principal, rawId: string, key: unknown, body: unknown) {
    const id = text(rawId, 'featuredId', 64), reason = text(object(body, ['reason']).reason, 'reason', 500);
    const featured = await this.db.featuredShop.findUnique({ where: { id }, select: { regionId: true, branchId: true } });
    if (!featured) throw new NotFoundException();
    await regionAdmin(this.db, user, featured.regionId);
    return this.mutations.run(user, key, `featured:${id}:remove`, body, async tx => {
      await regionAdmin(tx, user, featured.regionId);
      const { count } = await tx.featuredShop.updateMany({ where: { id, removedAt: null }, data: { removedAt: new Date(), removedById: user.id, removeReason: reason } });
      if (!count) throw new ConflictException('The shop is no longer featured');
      await this.audit(tx, user, 'SHOP_UNFEATURED', 'FeaturedShop', id, { regionId: featured.regionId, branchId: featured.branchId, reason });
      return { id, removed: true };
    });
  }
}

@Controller('api')
export class HomeDiscoveryController {
  constructor(private readonly home: HomeDiscovery) {}
  @Get('catalog/home') shown(@Req() r: AuthRequest, @Query() q: unknown) { return this.home.home(r.principal, q); }
  @Get('catalog/categories/:id/products') products(@Req() r: AuthRequest, @Param('id') id: string) { return this.home.categoryProducts(r.principal, id); }
  @Get('admin/regions/:id/product-categories') categories(@Req() r: AuthRequest, @Param('id') id: string) { return this.home.staffCategories(r.principal, id); }
  @Post('admin/regions/:id/product-categories') createCategory(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.home.createCategory(r.principal, id, r.headers['idempotency-key'], b); }
  @Patch('product-categories/:id') updateCategory(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.home.updateCategory(r.principal, id, r.headers['idempotency-key'], b); }
  @Delete('product-categories/:id') @HttpCode(200) removeCategory(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.home.removeCategory(r.principal, id, r.headers['idempotency-key'], b); }
  @Get('admin/regions/:id/featured-shops') featured(@Req() r: AuthRequest, @Param('id') id: string) { return this.home.staffFeatured(r.principal, id); }
  @Post('admin/regions/:id/featured-shops') feature(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.home.feature(r.principal, id, r.headers['idempotency-key'], b); }
  @Delete('featured-shops/:id') @HttpCode(200) unfeature(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.home.unfeature(r.principal, id, r.headers['idempotency-key'], b); }
}
