import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, UserRole } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { boolean, integer, object, text } from '../validation';
import { activeBranch, branchScope, customer, managedBranch, optionGroupsSelect, productSelect, shownImage } from './access';
import { hoursInclude, withOpen } from './hours';
import { productView } from './images';
import { ratings } from '../reviews/reviews';
import { requestOrigin } from '../request-context';
import { productPicture } from '../media/links';
import { shopPictures, shownShopImages } from '../media/links';

/** Far above any real shelf, and far below the column limit that a returned quantity could overflow. */
/** Optional shop text: empty clears it. */
export const optionalText = (value: unknown, name: string, max: number) => value === null || value === undefined || (typeof value === 'string' && !value.trim()) ? null : text(value, name, max);
const stock = (value: unknown) => { const count = integer(value, 'stockQuantity'); if (count > 1_000_000) throw new BadRequestException('Invalid stockQuantity'); return count; };

@Injectable()
export class CatalogService {
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations) {}
  async branches(user: Principal, regionId: string, cursor?: string) {
    customer(user);
    const now = new Date();
    // A shop that is shut by its hours or a closure stays in the list, marked, so that the customer sees when it opens.
    const rows = await this.db.vendorBranch.findMany({ where: { ...activeBranch, regionId, products: { some: { isApproved: true, isAvailable: true, stockQuantity: { gt: 0 } } }, ...(cursor ? { id: { gt: cursor } } : {}) },
      select: { id: true, regionId: true, isActive: true, label: true, addressText: true, vendor: { select: { id: true, name: true, category: true, images: shownShopImages } }, ...hoursInclude }, take: 50, orderBy: { id: 'asc' } });
    const stars = await ratings(this.db, 'SHOP', rows.map(row => row.id));
    return rows.map(row => { const { isActive, vendor: { images, ...vendor }, ...rest } = withOpen(row, now); return { ...rest, vendor: { ...vendor, ...shopPictures(images) }, rating: stars.get(row.id) }; });
  }
  async list(user: Principal, branchId: string, cursor?: string) {
    if (user.role === UserRole.CUSTOMER) {
      const branch = await this.db.vendorBranch.findFirst({ where: { id: branchId, ...activeBranch }, select: { id: true } });
      if (!branch) throw new NotFoundException();
      // A product that is out of stock is still shown, marked unavailable, so a customer can see that the
      // shop carries it instead of wondering why it vanished. Only unapproved products stay hidden.
      const rows = await this.db.product.findMany({ where: { branchId, branch: activeBranch, isApproved: true, ...(cursor ? { id: { gt: cursor } } : {}) },
        select: { id: true, branchId: true, name: true, section: true, description: true, pricePiasters: true, isAvailable: true, stockQuantity: true, images: shownImage, optionGroups: optionGroupsSelect }, take: 50, orderBy: { id: 'asc' } });
      return rows.map(({ images, isAvailable, stockQuantity, ...row }) => ({ ...row, available: isAvailable && stockQuantity > 0, ...productPicture(images[0]) }));
    }
    await managedBranch(this.db, user, branchId);
    return (await this.db.product.findMany({ where: { branchId, branch: branchScope(user), ...(cursor ? { id: { gt: cursor } } : {}) }, select: productSelect, take: 50, orderBy: { id: 'asc' } })).map(productView);
  }
  async create(user: Principal, branchId: string, key: unknown, body: unknown) {
    await managedBranch(this.db, user, branchId);
    const input = object(body, ['name', 'section', 'description', 'pricePiasters', 'stockQuantity', 'isAvailable', 'isApproved', 'reason','weightGrams','volumeCm3','cargoClass']);
    if (user.role === UserRole.MERCHANT && input.isApproved !== undefined) throw new ForbiddenException('Product approval requires a region administrator');
    const data = { name: text(input.name, 'name'), section: optionalText(input.section, 'section', 60), description: optionalText(input.description, 'description', 1000), pricePiasters: integer(input.pricePiasters, 'pricePiasters'), stockQuantity: stock(input.stockQuantity),
      isAvailable: input.isAvailable === undefined ? true : boolean(input.isAvailable, 'isAvailable'), isApproved: input.isApproved === undefined ? false : boolean(input.isApproved, 'isApproved'), weightGrams: input.weightGrams === undefined ? null : integer(input.weightGrams,'weightGrams',1), volumeCm3: input.volumeCm3 === undefined ? null : integer(input.volumeCm3,'volumeCm3',1), cargoClass: input.cargoClass === undefined ? null : text(input.cargoClass,'cargoClass',40) };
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
    const input = object(body, ['name', 'section', 'description', 'pricePiasters', 'stockQuantity', 'isAvailable', 'isApproved', 'expectedVersion', 'reason','weightGrams','volumeCm3','cargoClass']);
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
    if (input.pricePiasters !== undefined) data.pricePiasters = integer(input.pricePiasters, 'pricePiasters');
    if (input.stockQuantity !== undefined) data.stockQuantity = stock(input.stockQuantity);
    if (input.isAvailable !== undefined) data.isAvailable = boolean(input.isAvailable, 'isAvailable');
    if (input.isApproved !== undefined) data.isApproved = boolean(input.isApproved, 'isApproved');
    if (Object.keys(data).length === 1) throw new BadRequestException('No changes');
    await managedBranch(this.db, user, product.branchId);
    return this.mutations.run(user, key, `product:update:${id}`, body, async tx => {
      await managedBranch(tx, user, product.branchId);
      const changed = await tx.product.updateMany({ where: { id, branch: branchScope(user), version: expectedVersion }, data });
      if (changed.count !== 1) throw new ConflictException('Product changed; reload before editing');
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'PRODUCT_UPDATED', entityKind: 'Product', entityId: id, detailJson: { reason, expectedVersion } } });
      return productView(await tx.product.findUniqueOrThrow({ where: { id }, select: productSelect }));
    });
  }
}
