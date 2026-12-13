import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { integer, object, text } from '../validation';
import { createHash } from 'node:crypto';
import { customer, optionGroupsSelect, shownImage } from './access';
import { optionIdsInput, optionKey, priceChoice, priced } from './options';
import { assertBranchOrderable, hoursInclude, openState, orderable } from './hours';
import { productPicture } from '../media/links';
import { invoiceBranchSelect } from '../prescriptions/basket';

export const cartInclude = { items: { orderBy: [{ productId: 'asc' as const }, { optionKey: 'asc' as const }], include: { product: { include: { images: shownImage, optionGroups: optionGroupsSelect, branch: { include: { vendor: true, region: { select: { id: true, name: true, slug: true, isActive: true, createdAt: true } }, ...hoursInclude } } } } } }, invoiceLines: { orderBy: { createdAt: 'asc' as const }, include: { invoice: { select: { id: true, vendorId: true, branchId: true, regionId: true, status: true, needsPrescription: true, prescriptionKey: true, codeUsedAt: true, branch: { select: invoiceBranchSelect } } } } } } satisfies Prisma.CartInclude;
type CartWithItems = Prisma.CartGetPayload<{ include: typeof cartInclude }>;
export type CartProduct = Omit<CartWithItems['items'][number]['product'], 'images'>;
export function available(product: CartProduct, qty: number, regionId: string, now = new Date()): boolean {
  return orderable(product.branch, now) && product.isAvailable && product.isApproved && product.stockQuantity >= qty && product.branch.isActive && product.branch.vendor.isActive && product.branch.region.isActive && product.branch.regionId === regionId && product.branch.vendor.category !== 'PHARMACY';
}
export function checkedMoney(amount: number): number {
  if (!Number.isSafeInteger(amount) || amount < 0 || amount > 2147483647) throw new ConflictException('Amount exceeds supported integer piaster range');
  return amount;
}
type CartLine = CartWithItems['items'][number];
/** The line's unit price now (product or size price plus add-ons), or null when its choices are no longer valid. */
export function lineUnitPrice(line: Pick<CartLine, 'product' | 'optionIds'>): number | null {
  const result = priceChoice(line.product, line.optionIds);
  return result.ok ? result.unitPricePiasters : null;
}
/** Units of the product across all its lines: the stock is the product's, whatever the choices. */
export const productQty = (cart: { items: { productId: string; qty: number }[] }, productId: string) => cart.items.filter(i => i.productId === productId).reduce((sum, i) => sum + i.qty, 0);
export function cartView(cart: CartWithItems) {
  const items = cart.items.map(item => {
    const choice = priceChoice(item.product, item.optionIds), current = choice.ok ? choice.unitPricePiasters : null;
    return { productId: item.productId, optionIds: item.optionIds, options: choice.ok ? choice.options.map(({ groupId, optionId, group, kind, name, pricePiasters }) => ({ groupId, optionId, group, kind, name, pricePiasters })) : [], optionsProblem: choice.ok ? null : choice.problem,
      branchId: item.product.branchId, branchLabel: item.product.branch.label, vendorName: item.product.branch.vendor.name, name: item.product.name, ...productPicture(item.product.images[0]), qty: item.qty,
      observedUnitPricePiasters: item.observedUnitPricePiasters, currentUnitPricePiasters: current,
      priceChanged: current !== item.observedUnitPricePiasters, available: current !== null && available(item.product, productQty(cart, item.productId), cart.regionId), branchOpenNow: openState(item.product.branch).open, nextOpensAt: openState(item.product.branch).nextOpensAt };
  });
  // The pharmacy's invoice lines are in the same basket but never mixed with the catalogue: they carry the
  // pharmacy's own words and prices, and the customer sees which pharmacy they come from.
  const pharmacy = [...new Map(cart.invoiceLines.map(line => [line.invoiceId, line.invoice])).values()].map(invoice => {
    const lines = cart.invoiceLines.filter(line => line.invoiceId === invoice.id);
    return { invoiceId: invoice.id, vendorId: invoice.vendorId, pharmacyName: invoice.branch?.vendor.name ?? null, branchId: invoice.branchId, needsPrescription: invoice.needsPrescription,
      lines: lines.map(line => ({ id: line.id, name: line.name, qty: line.qty, unitPricePiasters: line.unitPricePiasters, substituteFor: line.substituteFor })),
      totalPiasters: checkedMoney(lines.reduce((sum, line) => checkedMoney(sum + line.qty * line.unitPricePiasters), 0)) };
  });
  return { id: cart.id, regionId: cart.regionId, version: cart.version, items, pharmacy,
    productsTotalPiasters: checkedMoney(cart.items.reduce((sum, item) => checkedMoney(sum + item.qty * item.observedUnitPricePiasters), 0) + pharmacy.reduce((sum, group) => checkedMoney(sum + group.totalPiasters), 0)),
    currency: 'EGP', finalCheckoutAvailable: false, deliveryQuote: null };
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
    const input = object(body, ['qty', 'expectedVersion', 'optionIds']);
    const qty = integer(input.qty, 'qty'); // zero removes a line, even when its product is inactive.
    const version = integer(input.expectedVersion, 'expectedVersion');
    // The same product with other sizes or add-ons is another line (docs/production/VARIANTS.md).
    const optionIds = optionIdsInput(input.optionIds), lineKey = optionKey(optionIds);
    const scope = lineKey ? `cart:item:${productId}:${createHash('sha256').update(lineKey).digest('hex').slice(0, 32)}` : `cart:item:${productId}`;
    return this.mutations.run(user, key, scope, body, async tx => {
      const cart = await tx.cart.findUnique({ where: { customerId: user.id }, include: { items: { select: { productId: true, optionKey: true, qty: true } } } });
      if (!cart || cart.version !== version) throw new ConflictException('Cart changed; reload it');
      if (qty === 0) await tx.cartItem.deleteMany({ where: { cartId: cart.id, productId, optionKey: lineKey } });
      else {
        const product = await tx.product.findUnique({ where: { id: productId }, include: { optionGroups: optionGroupsSelect, branch: { include: { vendor: true, region: true, ...hoursInclude } } } });
        if (product) assertBranchOrderable(product.branch);
        const others = cart.items.filter(i => i.productId === productId && i.optionKey !== lineKey).reduce((sum, i) => sum + i.qty, 0);
        if (!product || !available(product, qty + others, cart.regionId)) throw new ConflictException('Product unavailable in this region or insufficient stock');
        const unit = priced(product, optionIds).unitPricePiasters;
        checkedMoney(unit * qty);
        await tx.cartItem.upsert({ where: { cartId_productId_optionKey: { cartId: cart.id, productId, optionKey: lineKey } }, create: { cartId: cart.id, productId, optionIds, optionKey: lineKey, qty, observedUnitPricePiasters: unit }, update: { qty, observedUnitPricePiasters: unit } });
      }
      const updated = await tx.cart.updateMany({ where: { id: cart.id, customerId: user.id, version }, data: { version: { increment: 1 } } });
      if (updated.count !== 1) throw new ConflictException('Cart changed; reload it');
      return cartView(await tx.cart.findUniqueOrThrow({ where: { id: cart.id }, include: cartInclude }));
    }, { ownRows: true }); // Stock and price are checked again when the order is made.
  }
}
