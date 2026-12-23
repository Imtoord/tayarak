import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, UserRole } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { boolean, integer, object, text } from '../validation';
import { activeBranch, branchScope, customer, managedBranch, optionGroupsSelect, productSelect, shownImage } from './access';
import { hoursInclude, withOpen } from './hours';
import { productView } from './images';
import { liveOffer } from './offers';
import { Cuisine } from './cuisines';
import { ratings } from '../reviews/reviews';
import { requestOrigin } from '../request-context';
import { productPicture } from '../media/links';
import { shopPictures, shownShopImages } from '../media/links';

/** Far above any real shelf, and far below the column limit that a returned quantity could overflow. */
/** Optional shop text: empty clears it. */
export const optionalText = (value: unknown, name: string, max: number) => value === null || value === undefined || (typeof value === 'string' && !value.trim()) ? null : text(value, name, max);
const stock = (value: unknown) => { const count = integer(value, 'stockQuantity'); if (count > 1_000_000) throw new BadRequestException('Invalid stockQuantity'); return count; };
/** Never 0: the Rider pays the shop its goods in cash, and a shop part worth nothing could never be picked up. */
const price = (value: unknown) => integer(value, 'pricePiasters', 1);
/** «عروض» (docs/production/OFFERS.md): the price before the offer; null ends the offer. Display only. */
const wasPrice = (value: unknown) => value === null ? null : integer(value, 'wasPricePiasters', 1);
const offerEnd = (value: unknown, now = new Date()) => {
  if (value === null) return null;
  const at = new Date(text(value, 'offerEndsAt', 40));
  if (Number.isNaN(at.getTime())) throw new BadRequestException('offerEndsAt must be a date and time');
  if (at <= now) throw new BadRequestException('offerEndsAt has already passed');
  return at;
};
/** The offer as stored after a write: a price before it must be above the price, and an end needs an offer. */
export function checkOffer(row: { pricePiasters: number; wasPricePiasters: number | null; offerEndsAt: Date | null }) {
  if (row.wasPricePiasters !== null && row.wasPricePiasters <= row.pricePiasters) throw new BadRequestException('wasPricePiasters must be above pricePiasters');
  if (row.offerEndsAt !== null && row.wasPricePiasters === null) throw new BadRequestException('offerEndsAt needs wasPricePiasters');
}

@Injectable()
export class CatalogService {
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations) {}
  async branches(user: Principal, regionId: string, cursor?: string, cuisine?: Cuisine) {
    customer(user);
    const now = new Date();
    // A shop that is shut by its hours or a closure stays in the list, marked, so that the customer sees when it opens.
    const rows = await this.db.vendorBranch.findMany({ where: { ...activeBranch, regionId, ...(cuisine ? { vendor: { ...activeBranch.vendor, cuisines: { has: cuisine } } } : {}), products: { some: { isApproved: true, isAvailable: true, stockQuantity: { gt: 0 } } }, ...(cursor ? { id: { gt: cursor } } : {}) },
      select: { id: true, regionId: true, isActive: true, label: true, addressText: true, readyInSeconds: true, vendor: { select: { id: true, name: true, category: true, cuisines: true, images: shownShopImages } }, ...hoursInclude }, take: 50, orderBy: { id: 'asc' } });
    const stars = await ratings(this.db, 'SHOP', rows.map(row => row.id));
    const deliveryFromPiasters = await this.deliveryFrom(regionId, now);
    return rows.map(row => { const { isActive, vendor: { images, ...vendor }, ...rest } = withOpen(row, now); return { ...rest, vendor: { ...vendor, ...shopPictures(images) }, rating: stars.get(row.id), deliveryFromPiasters }; });
  }
  /** The lowest delivery fee the region's prices allow, shown as «توصيل من …»; the real fee is the quote at checkout. */
  private async deliveryFrom(regionId: string, now: Date): Promise<number | null> {
    const rule = await this.db.pricingRule.aggregate({ where: { regionId, effectiveFrom: { lte: now }, OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }] }, _min: { minPiasters: true } });
    return rule._min.minPiasters ?? null;
  }
  async list(user: Principal, branchId: string, cursor?: string) {
    if (user.role === UserRole.CUSTOMER) {
      const branch = await this.db.vendorBranch.findFirst({ where: { id: branchId, ...activeBranch }, select: { id: true } });
      if (!branch) throw new NotFoundException();
      const rows = await this.db.product.findMany({ where: { branchId, branch: activeBranch, isAvailable: true, isApproved: true, stockQuantity: { gt: 0 }, ...(cursor ? { id: { gt: cursor } } : {}) },
        select: { id: true, branchId: true, name: true, section: true, description: true, pricePiasters: true, wasPricePiasters: true, offerEndsAt: true, images: shownImage, optionGroups: optionGroupsSelect }, take: 50, orderBy: { id: 'asc' } });
      const now = new Date();
      // A product on offer carries the price before it (docs/production/OFFERS.md); a priced-by-size product never does.
      return rows.map(({ images, wasPricePiasters, offerEndsAt, ...row }) => ({ ...row, ...(row.optionGroups.some(g => g.kind === 'SIZE') ? null : liveOffer({ pricePiasters: row.pricePiasters, wasPricePiasters, offerEndsAt }, now)), ...productPicture(images[0]) }));
    }
    await managedBranch(this.db, user, branchId);
    return (await this.db.product.findMany({ where: { branchId, branch: branchScope(user), ...(cursor ? { id: { gt: cursor } } : {}) }, select: productSelect, take: 50, orderBy: { id: 'asc' } })).map(productView);
  }
  async create(user: Principal, branchId: string, key: unknown, body: unknown) {
    await managedBranch(this.db, user, branchId);
    const input = object(body, ['name', 'section', 'description', 'pricePiasters', 'wasPricePiasters', 'offerEndsAt', 'stockQuantity', 'isAvailable', 'isApproved', 'reason','weightGrams','volumeCm3','cargoClass']);
    if (user.role === UserRole.MERCHANT && input.isApproved !== undefined) throw new ForbiddenException('Product approval requires a region administrator');
    const data = { name: text(input.name, 'name'), section: optionalText(input.section, 'section', 60), description: optionalText(input.description, 'description', 1000), pricePiasters: price(input.pricePiasters), stockQuantity: stock(input.stockQuantity),
      isAvailable: input.isAvailable === undefined ? true : boolean(input.isAvailable, 'isAvailable'), isApproved: input.isApproved === undefined ? false : boolean(input.isApproved, 'isApproved'), weightGrams: input.weightGrams === undefined ? null : integer(input.weightGrams,'weightGrams',1), volumeCm3: input.volumeCm3 === undefined ? null : integer(input.volumeCm3,'volumeCm3',1), cargoClass: input.cargoClass === undefined ? null : text(input.cargoClass,'cargoClass',40),
      wasPricePiasters: input.wasPricePiasters === undefined ? null : wasPrice(input.wasPricePiasters), offerEndsAt: input.offerEndsAt === undefined ? null : offerEnd(input.offerEndsAt) };
    checkOffer(data);
    const reason = text(input.reason, 'reason', 500);
    return this.mutations.run(user, key, `product:create:${branchId}`, body, async tx => {
      await managedBranch(tx, user, branchId);
      const product = await tx.product.create({ data: { ...data, branchId }, select: productSelect });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'PRODUCT_CREATED', entityKind: 'Product', entityId: product.id, detailJson: { reason } } });
      return productView(product);
    });
  }
  async update(user: Principal, id: string, key: unknown, body: unknown) {
    const scope = branchScope(user);
    const product = await this.db.product.findFirst({ where: { id, branch: scope }, select: { branchId: true } });
    if (!product) throw new NotFoundException();
    const input = object(body, ['name', 'section', 'description', 'pricePiasters', 'wasPricePiasters', 'offerEndsAt', 'stockQuantity', 'isAvailable', 'isApproved', 'expectedVersion', 'reason','weightGrams','volumeCm3','cargoClass']);
    const expectedVersion = integer(input.expectedVersion, 'expectedVersion');
    const reason = text(input.reason, 'reason', 500);
    if (user.role === UserRole.MERCHANT && input.isApproved !== undefined) throw new ForbiddenException();
    const data: Prisma.ProductUpdateManyMutationInput = { version: { increment: 1 } };
    if (input.weightGrams !== undefined) data.weightGrams = integer(input.weightGrams,'weightGrams',1);
    if (input.volumeCm3 !== undefined) data.volumeCm3 = integer(input.volumeCm3,'volumeCm3',1);
    if (input.cargoClass !== undefined) data.cargoClass = text(input.cargoClass,'cargoClass',40);
    if (user.role === UserRole.MERCHANT && ['weightGrams','volumeCm3','cargoClass'].some(f => input[f] !== undefined)) data.isApproved = false;
    if (input.name !== undefined) {
      data.name = text(input.name, 'name');
      // Merchant content changes require review again; merchants cannot self-approve.
      if (user.role === UserRole.MERCHANT) data.isApproved = false;
    }
    for (const [field, max] of [['section', 60], ['description', 1000]] as const) if (input[field] !== undefined) {
      data[field] = optionalText(input[field], field, max);
      if (user.role === UserRole.MERCHANT) data.isApproved = false;
    }
    if (input.pricePiasters !== undefined) data.pricePiasters = price(input.pricePiasters);
    if (input.wasPricePiasters !== undefined) data.wasPricePiasters = wasPrice(input.wasPricePiasters);
    if (input.offerEndsAt !== undefined) data.offerEndsAt = offerEnd(input.offerEndsAt);
    // Ending an offer ends its date too.
    if (input.wasPricePiasters === null && input.offerEndsAt === undefined) data.offerEndsAt = null;
    if (input.stockQuantity !== undefined) data.stockQuantity = stock(input.stockQuantity);
    if (input.isAvailable !== undefined) data.isAvailable = boolean(input.isAvailable, 'isAvailable');
    if (input.isApproved !== undefined) data.isApproved = boolean(input.isApproved, 'isApproved');
    if (Object.keys(data).length === 1) throw new BadRequestException('No changes');
    await managedBranch(this.db, user, product.branchId);
    return this.mutations.run(user, key, `product:update:${id}`, body, async tx => {
      await managedBranch(tx, user, product.branchId);
      if (['pricePiasters', 'wasPricePiasters', 'offerEndsAt'].some(field => input[field] !== undefined)) {
        // Checked on the row as it will be saved, so a price edit alone cannot leave the price before the offer at or under
        // the price. The version below refuses a row that changed after this read.
        const current = await tx.product.findFirst({ where: { id, version: expectedVersion }, select: { pricePiasters: true, wasPricePiasters: true, offerEndsAt: true } });
        if (current) checkOffer({ pricePiasters: (data.pricePiasters as number | undefined) ?? current.pricePiasters,
          wasPricePiasters: data.wasPricePiasters === undefined ? current.wasPricePiasters : data.wasPricePiasters as number | null,
          offerEndsAt: data.offerEndsAt === undefined ? current.offerEndsAt : data.offerEndsAt as Date | null });
      }
      const changed = await tx.product.updateMany({ where: { id, branch: branchScope(user), version: expectedVersion }, data });
      if (changed.count !== 1) throw new ConflictException('Product changed; reload before editing');
      const saved = await tx.product.findUniqueOrThrow({ where: { id }, select: productSelect });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'PRODUCT_UPDATED', entityKind: 'Product', entityId: id, detailJson: { reason, expectedVersion } } });
      return productView(saved);
    });
  }
}
