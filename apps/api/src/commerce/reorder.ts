import { BadRequestException, Body, ConflictException, Controller, Injectable, NotFoundException, Param, Post, Req } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { integer, object, text } from '../validation';
import { customer, optionGroupsSelect, shownImage } from './access';
import { cartInclude, cartView, checkedMoney } from './cart';
import { cartEmpty } from './invoice-cart';
import { optionKey, priceChoice } from './options';
import { productPicture } from '../media/links';

/** OPTIONS_CHANGED: a chosen size or add-on is gone, unavailable or no longer fits the product's groups. */
export type Reason = 'GONE' | 'UNAVAILABLE' | 'OUT_OF_STOCK' | 'BRANCH_CLOSED' | 'OTHER_REGION' | 'OPTIONS_CHANGED' | 'PRICE_CHANGED';
const include = { vendorOrders: { include: { items: { orderBy: { id: 'asc' as const }, include: { product: { include: { images: shownImage, optionGroups: optionGroupsSelect, branch: { include: { vendor: true, region: true } } } } } } } } } satisfies Prisma.OrderInclude;
type Product = Prisma.ProductGetPayload<{ include: { images: typeof shownImage; optionGroups: typeof optionGroupsSelect; branch: { include: { vendor: true; region: true } } } }> | null;
/** The option ids an order line chose, from its snapshot (sorted, like a cart line). */
export function snapshotOptionIds(snapshot: Prisma.JsonValue): string[] {
  if (!Array.isArray(snapshot)) return [];
  return snapshot.flatMap(o => o && typeof o === 'object' && !Array.isArray(o) && typeof o.optionId === 'string' ? [o.optionId] : []).sort();
}
export const optionNames = (snapshot: Prisma.JsonValue) => Array.isArray(snapshot) ? snapshot.flatMap(o => o && typeof o === 'object' && !Array.isArray(o) && typeof o.name === 'string' ? [o.name] : []) : [];
const most = 50;

/** Why a product cannot be bought now in this region, or null. Prices never decide it. */
export function blocked(product: Product, regionId: string): Exclude<Reason, 'PRICE_CHANGED'> | null {
  if (!product) return 'GONE';
  if (!product.isApproved || !product.isAvailable || product.branch.vendor.category === 'PHARMACY') return 'UNAVAILABLE';
  if (!product.branch.isActive || !product.branch.vendor.isActive || !product.branch.region.isActive) return 'BRANCH_CLOSED';
  if (product.branch.regionId !== regionId) return 'OTHER_REGION';
  if (product.stockQuantity < 1) return 'OUT_OF_STOCK';
  return null;
}

@Injectable()
export class Reorder {
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations) {}
  /** The old order is read only for its own customer; anyone else gets 404. */
  private async plan(db: Prisma.TransactionClient | PrismaService, user: Principal, orderId: string) {
    const order = await db.order.findFirst({ where: { id: orderId, customerId: user.id }, include });
    if (!order) throw new NotFoundException();
    const cart = await db.cart.findUnique({ where: { customerId: user.id }, include: { items: true, invoices: { select: { id: true } } } });
    // A cart that already holds items keeps its region; an empty or missing one can follow the old order.
    const regionId = cart && !cartEmpty(cart) ? cart.regionId : order.regionId;
    // One line per product and choice of sizes and add-ons, as in the cart.
    const merged = new Map<string, { productId: string | null; optionIds: string[]; optionNames: string[]; name: string; qty: number; price: number; product: Product }>();
    // Only what the order ended with: units taken out later (by the customer, or missing at the shop) are not offered. An
    // order that lost every unit was cancelled by that, so it offers what was ordered, like any other cancelled order.
    const emptied = order.vendorOrders.every(part => part.items.every(item => item.qty <= item.removedQty));
    for (const part of order.vendorOrders) for (const item of part.items) {
      const left = emptied ? (item.replacesItemId ? 0 : item.qty) : item.qty - item.removedQty;
      if (left < 1) continue;
      const optionIds = snapshotOptionIds(item.optionsSnapshot), key = item.productId ? `${item.productId}|${optionKey(optionIds)}` : `gone:${item.id}`, row = merged.get(key);
      if (row) row.qty += left;
      else merged.set(key, { productId: item.productId, optionIds, optionNames: optionNames(item.optionsSnapshot), name: item.productNameSnapshot, qty: left, price: item.unitPricePiasters, product: item.product as Product });
    }
    const lines = [...merged.values()].map(row => {
      const inCart = cart?.items.filter(i => i.productId === row.productId).reduce((sum, i) => sum + i.qty, 0) ?? 0;
      const choice = row.product ? priceChoice(row.product, row.optionIds) : null;
      const reason = blocked(row.product, regionId) ?? (choice && !choice.ok ? 'OPTIONS_CHANGED' : null);
      const room = row.product ? Math.max(0, row.product.stockQuantity - inCart) : 0;
      const addableQty = reason ? 0 : Math.min(row.qty, room);
      const shown = row.product && row.product.isApproved && row.product.branch.vendor.category !== 'PHARMACY' ? row.product : null;
      const current = shown && choice?.ok ? choice.unitPricePiasters : null;
      const status: Reason | null = reason ?? (addableQty < 1 ? 'OUT_OF_STOCK' : current !== row.price ? 'PRICE_CHANGED' : null);
      return { productId: row.productId, optionIds: row.optionIds, optionNames: row.optionNames, name: shown?.name ?? row.name, ...productPicture(shown?.images[0]), oldQty: row.qty, oldUnitPricePiasters: row.price, currentUnitPricePiasters: current,
        orderable: !reason && addableQty > 0, reason: status, addableQty, qtyLimitedByStock: !reason && addableQty < row.qty };
    });
    return { order, cart, regionId, lines };
  }
  async preview(user: Principal, rawId: string) {
    customer(user);
    const { order, cart, regionId, lines } = await this.plan(this.db, user, text(rawId, 'orderId', 64));
    return { orderId: order.id, regionId, cartVersion: cart?.version ?? 0, lines, alternatives: [],
      totalAtCurrentPricesPiasters: checkedMoney(lines.filter(l => l.orderable).reduce((sum, l) => checkedMoney(sum + l.addableQty * l.currentUnitPricePiasters!), 0)),
      currency: 'EGP', deliveryFeeIncluded: false, ordersNothing: true };
  }
  async add(user: Principal, rawId: string, key: unknown, body: unknown) {
    customer(user);
    const orderId = text(rawId, 'orderId', 64), input = object(body, ['expectedCartVersion', 'productIds']), version = integer(input.expectedCartVersion, 'expectedCartVersion');
    if (!Array.isArray(input.productIds) || !input.productIds.length || input.productIds.length > most) throw new BadRequestException('Invalid productIds');
    const ids = [...new Set(input.productIds.map(id => text(id, 'productId', 64)))];
    return this.mutations.run(user, key, `reorder:${orderId}`, body, async tx => {
      const first = await this.plan(tx, user, orderId);
      if (ids.some(id => !first.lines.some(l => l.productId === id))) throw new BadRequestException('Not a line of this order');
      let cart = first.cart ? await tx.cart.findUniqueOrThrow({ where: { id: first.cart.id } }) : null;
      if ((cart?.version ?? 0) !== version) throw new ConflictException('Cart changed; reload it');
      const { order, lines } = first, chosen = lines.filter(l => ids.includes(l.productId!)), skipped = chosen.filter(l => !l.orderable).map(l => ({ productId: l.productId, reason: l.reason }));
      const todo = chosen.filter(l => l.orderable);
      if (!todo.length) return { added: [], skipped, cartVersion: version, cart: cart ? cartView(await tx.cart.findUniqueOrThrow({ where: { id: cart.id }, include: cartInclude })) : null };
      if (!cart) {
        if (!await tx.region.findFirst({ where: { id: order.regionId, isActive: true }, select: { id: true } })) throw new ConflictException('Region unavailable');
        cart = await tx.cart.create({ data: { customerId: user.id, regionId: order.regionId } });
      } else if (cart.regionId !== first.regionId) cart = await tx.cart.update({ where: { id: cart.id }, data: { regionId: first.regionId } });
      const added: { productId: string; optionIds: string[]; qty: number; unitPricePiasters: number }[] = [];
      for (const line of todo) {
        const product = await tx.product.findUnique({ where: { id: line.productId! }, include: { images: shownImage, optionGroups: optionGroupsSelect, branch: { include: { vendor: true, region: true } } } });
        const lineKey = optionKey(line.optionIds), where = { cartId_productId_optionKey: { cartId: cart.id, productId: line.productId!, optionKey: lineKey } };
        const mine = await tx.cartItem.findUnique({ where }), held = (await tx.cartItem.findMany({ where: { cartId: cart.id, productId: line.productId! }, select: { qty: true } })).reduce((sum, i) => sum + i.qty, 0);
        const choice = product ? priceChoice(product, line.optionIds) : null;
        const reason = blocked(product, cart.regionId) ?? (choice && !choice.ok ? 'OPTIONS_CHANGED' : null);
        const room = product ? product.stockQuantity - held : 0, qty = Math.min(line.oldQty, room);
        if (reason || qty < 1 || !choice?.ok) { skipped.push({ productId: line.productId, reason: reason ?? 'OUT_OF_STOCK' }); continue; }
        const unit = choice.unitPricePiasters;
        checkedMoney(unit * (qty + (mine?.qty ?? 0)));
        await tx.cartItem.upsert({ where, create: { cartId: cart.id, productId: line.productId!, optionIds: line.optionIds, optionKey: lineKey, qty, observedUnitPricePiasters: unit }, update: { qty: qty + (mine?.qty ?? 0), observedUnitPricePiasters: unit } });
        added.push({ productId: line.productId!, optionIds: line.optionIds, qty, unitPricePiasters: unit });
      }
      const bumped = await tx.cart.updateMany({ where: { id: cart.id, customerId: user.id, version: cart.version }, data: { version: { increment: 1 } } });
      if (bumped.count !== 1) throw new ConflictException('Cart changed; reload it');
      const fresh = await tx.cart.findUniqueOrThrow({ where: { id: cart.id }, include: cartInclude });
      return { added, skipped, cartVersion: fresh.version, cart: cartView(fresh) };
    });
  }
}

@Controller('api/customer/orders')
export class ReorderController {
  constructor(private readonly reorder: Reorder) {}
  @Post(':id/reorder-preview') preview(@Req() r: AuthRequest, @Param('id') id: string) { return this.reorder.preview(r.principal, id); }
  @Post(':id/reorder') add(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.reorder.add(r.principal, id, r.headers['idempotency-key'], b); }
}
