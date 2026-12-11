import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { integer, object, text } from '../validation';
import { customer, shownImage } from './access';
import { assertBranchOrderable, hoursInclude, openState, orderable } from './hours';
import { productPicture } from '../media/links';

export const cartInclude = { items: { orderBy: { productId: 'asc' as const }, include: { product: { include: { images: shownImage, branch: { include: { vendor: true, region: { select: { id: true, name: true, slug: true, isActive: true, createdAt: true } }, ...hoursInclude } } } } } } } satisfies Prisma.CartInclude;
type CartWithItems = Prisma.CartGetPayload<{ include: typeof cartInclude }>;
export type CartProduct = Omit<CartWithItems['items'][number]['product'], 'images'>;
export function available(product: CartProduct, qty: number, regionId: string, now = new Date()): boolean {
  return orderable(product.branch, now) && product.isAvailable && product.isApproved && product.stockQuantity >= qty && product.branch.isActive && product.branch.vendor.isActive && product.branch.region.isActive && product.branch.regionId === regionId && product.branch.vendor.category !== 'PHARMACY';
}
export function checkedMoney(amount: number): number {
  if (!Number.isSafeInteger(amount) || amount < 0 || amount > 2147483647) throw new ConflictException('Amount exceeds supported integer piaster range');
  return amount;
}
export function cartView(cart: CartWithItems) {
  const items = cart.items.map(item => ({ productId: item.productId, branchId: item.product.branchId, branchLabel: item.product.branch.label, vendorName: item.product.branch.vendor.name, name: item.product.name, ...productPicture(item.product.images[0]), qty: item.qty,
    observedUnitPricePiasters: item.observedUnitPricePiasters, currentUnitPricePiasters: item.product.pricePiasters,
    priceChanged: item.product.pricePiasters !== item.observedUnitPricePiasters, available: available(item.product, item.qty, cart.regionId), branchOpenNow: openState(item.product.branch).open, nextOpensAt: openState(item.product.branch).nextOpensAt }));
  return { id: cart.id, regionId: cart.regionId, version: cart.version, items, productsTotalPiasters: checkedMoney(cart.items.reduce((sum, item) => checkedMoney(sum + item.qty * item.observedUnitPricePiasters), 0)), currency: 'EGP', finalCheckoutAvailable: false, deliveryQuote: null };
}

@Injectable()
export class CartService {
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations) {}
  async get(user: Principal) {
    customer(user);
    const cart = await this.db.cart.findUnique({ where: { customerId: user.id }, include: cartInclude });
    return cart ? cartView(cart) : { id: null, version: 0, items: [], finalCheckoutAvailable: false, deliveryQuote: null };
  }
  async create(user: Principal, key: unknown, body: unknown) {
    customer(user);
    const input = object(body, ['regionId']);
    const regionId = text(input.regionId, 'regionId', 64);
    return this.mutations.run(user, key, 'cart:create', body, async tx => {
      if (!await tx.region.findFirst({ where: { id: regionId, isActive: true }, select: { id: true } })) throw new ConflictException('Region unavailable');
      const current = await tx.cart.findUnique({ where: { customerId: user.id }, include: cartInclude });
      if (current) {
        if (current.regionId === regionId) return cartView(current);
        if (current.items.length) throw new ConflictException('Empty the cart before changing its region');
        return cartView(await tx.cart.update({ where: { id: current.id }, data: { regionId, version: { increment: 1 } }, include: cartInclude }));
      }
      return cartView(await tx.cart.create({ data: { customerId: user.id, regionId }, include: cartInclude }));
    });
  }
  async setItem(user: Principal, productId: string, key: unknown, body: unknown) {
    customer(user);
    const input = object(body, ['qty', 'expectedVersion']);
    const qty = integer(input.qty, 'qty'); // zero removes a line, even when its product is inactive.
    const version = integer(input.expectedVersion, 'expectedVersion');
    return this.mutations.run(user, key, `cart:item:${productId}`, body, async tx => {
      const cart = await tx.cart.findUnique({ where: { customerId: user.id } });
      if (!cart || cart.version !== version) throw new ConflictException('Cart changed; reload it');
      if (qty === 0) await tx.cartItem.deleteMany({ where: { cartId: cart.id, productId } });
      else {
        const product = await tx.product.findUnique({ where: { id: productId }, include: { branch: { include: { vendor: true, region: true, ...hoursInclude } } } });
        if (product) assertBranchOrderable(product.branch);
        if (!product || !available(product, qty, cart.regionId)) throw new ConflictException('Product unavailable in this region or insufficient stock');
        checkedMoney(product.pricePiasters * qty);
        await tx.cartItem.upsert({ where: { cartId_productId: { cartId: cart.id, productId } }, create: { cartId: cart.id, productId, qty, observedUnitPricePiasters: product.pricePiasters }, update: { qty, observedUnitPricePiasters: product.pricePiasters } });
      }
      const updated = await tx.cart.updateMany({ where: { id: cart.id, customerId: user.id, version }, data: { version: { increment: 1 } } });
      if (updated.count !== 1) throw new ConflictException('Cart changed; reload it');
      return cartView(await tx.cart.findUniqueOrThrow({ where: { id: cart.id }, include: cartInclude }));
    }, { ownRows: true }); // Stock and price are checked again when the order is made.
  }
}
