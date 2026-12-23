import { Controller, ConflictException, Delete, Get, Injectable, NotFoundException, Param, Put, Req } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AttemptLimit, AuthRequest, Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { text } from '../validation';
import { activeBranch, customer, optionGroupsSelect, shownImage } from './access';
import { available, CartProduct } from './cart';
import { hoursInclude, openState } from './hours';
import { lowestPrice } from './options';
import { productPicture } from '../media/links';
import { shopPictures, shownShopImages } from '../media/links';

/** Not money: a generous bound so that one account cannot grow without limit. */
export const favoriteLimit = 100;

const branchInclude = { vendor: { include: { images: shownShopImages } }, region: true, ...hoursInclude } satisfies Prisma.VendorBranchInclude;
const productInclude = { images: shownImage, optionGroups: optionGroupsSelect, branch: { include: branchInclude } } satisfies Prisma.ProductInclude;
type Kind = 'product' | 'branch';

type ShopRow = Prisma.VendorBranchGetPayload<{ include: typeof branchInclude }>;
/** The shop to open from a favorite, in the shape of `GET /api/catalog/branches`; none for a hidden or closed-down shop. */
function shopLink(b: ShopRow | null | undefined) {
  if (!b || b.vendor.category === 'PHARMACY' || !b.isActive || !b.vendor.isActive || !b.region.isActive) return null;
  const state = openState(b);
  return { id: b.id, regionId: b.regionId, label: b.label, vendor: { name: b.vendor.name, category: b.vendor.category, ...shopPictures(b.vendor.images) }, openNow: state.open, nextOpensAt: state.nextOpensAt ?? null };
}

/** What the customer may see of a favorite. A product sold by size shows its cheapest size: nobody pays the product price. An item that is gone, unapproved or a pharmacy shows no name and no price. */
export function productState(product: Prisma.ProductGetPayload<{ include: typeof productInclude }> | null) {
  const visible = !!product && product.isApproved && product.branch.vendor.category !== 'PHARMACY';
  if (!product || !visible) return { available: false, name: null, pricePiasters: null, imageId: null, imageUrl: null, thumbUrl: null, branchLabel: null, vendorName: null };
  const { images, ...rest } = product;
  return { available: available(rest as unknown as CartProduct, 1, rest.branch.regionId), name: product.name, pricePiasters: lowestPrice(product), ...productPicture(images[0]), branchLabel: product.branch.label, vendorName: product.branch.vendor.name };
}

@Injectable()
export class Favorites {
  private readonly rate = new AttemptLimit('favorites', 120, 'Too many changes; wait a minute');
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations) {}
  async list(user: Principal) {
    customer(user);
    const rows = await this.db.favorite.findMany({ where: { customerId: user.id }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: favoriteLimit,
      include: { product: { include: productInclude }, branch: { include: branchInclude } } });
    return { limit: favoriteLimit, items: rows.map(row => {
      if (row.branchId) {
        const b = row.branch, visible = !!b && b.vendor.category !== 'PHARMACY';
        return { kind: 'BRANCH', id: row.branchId, favoritedAt: row.createdAt, label: visible ? b.label : null, vendorName: visible ? b.vendor.name : null, open: visible && b.isActive && b.vendor.isActive && b.region.isActive && openState(b).open, available: visible && b.isActive && b.vendor.isActive && b.region.isActive, shop: shopLink(b) };
      }
      const shown = productState(row.product);
      return { kind: 'PRODUCT', id: row.productId, favoritedAt: row.createdAt, ...shown, orderable: shown.available, shop: shown.name === null ? null : shopLink(row.product?.branch) };
    }) };
  }
  async add(user: Principal, kind: Kind, rawId: string, key: unknown) {
    customer(user);
    const id = text(rawId, 'id', 64);
    await this.rate.hit(this.db, user.id);
    return this.mutations.run(user, key, `favorite:${kind}:${id}:add`, {}, async tx => {
      // A shop or product that a customer could not open is not found, whatever it is.
      const exists = kind === 'product'
        ? await tx.product.findFirst({ where: { id, isApproved: true, branch: activeBranch }, select: { id: true } })
        : await tx.vendorBranch.findFirst({ where: { id, ...activeBranch }, select: { id: true } });
      if (!exists) throw new NotFoundException();
      // One customer's changes wait for each other, so the cap and the duplicate rule hold under parallel requests.
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${user.id} FOR UPDATE`;
      const have = await tx.favorite.findFirst({ where: { customerId: user.id, ...(kind === 'product' ? { productId: id } : { branchId: id }) }, select: { id: true } });
      if (!have) {
        if (await tx.favorite.count({ where: { customerId: user.id } }) >= favoriteLimit) throw new ConflictException('Remove a favorite first');
        const newId = `fav_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
        if (kind === 'product') await tx.$executeRaw`INSERT INTO "Favorite" (id, "customerId", "productId") VALUES (${newId}, ${user.id}, ${id}) ON CONFLICT ("customerId", "productId") WHERE "productId" IS NOT NULL DO NOTHING`;
        else await tx.$executeRaw`INSERT INTO "Favorite" (id, "customerId", "branchId") VALUES (${newId}, ${user.id}, ${id}) ON CONFLICT ("customerId", "branchId") WHERE "branchId" IS NOT NULL DO NOTHING`;
      }
      return { kind: kind.toUpperCase(), id, favorited: true };
    });
  }
  async remove(user: Principal, kind: Kind, rawId: string, key: unknown) {
    customer(user);
    const id = text(rawId, 'id', 64);
    await this.rate.hit(this.db, user.id);
    return this.mutations.run(user, key, `favorite:${kind}:${id}:remove`, {}, async tx => {
      await tx.favorite.deleteMany({ where: { customerId: user.id, ...(kind === 'product' ? { productId: id } : { branchId: id }) } });
      return { kind: kind.toUpperCase(), id, favorited: false };
    }, { ownRows: true });
  }
}

@Controller('api/customer/favorites')
export class FavoritesController {
  constructor(private readonly favorites: Favorites) {}
  @Get() list(@Req() r: AuthRequest) { return this.favorites.list(r.principal); }
  @Put('products/:id') addProduct(@Req() r: AuthRequest, @Param('id') id: string) { return this.favorites.add(r.principal, 'product', id, r.headers['idempotency-key']); }
  @Delete('products/:id') removeProduct(@Req() r: AuthRequest, @Param('id') id: string) { return this.favorites.remove(r.principal, 'product', id, r.headers['idempotency-key']); }
  @Put('branches/:id') addBranch(@Req() r: AuthRequest, @Param('id') id: string) { return this.favorites.add(r.principal, 'branch', id, r.headers['idempotency-key']); }
  @Delete('branches/:id') removeBranch(@Req() r: AuthRequest, @Param('id') id: string) { return this.favorites.remove(r.principal, 'branch', id, r.headers['idempotency-key']); }
}
