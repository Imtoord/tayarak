import { BadRequestException, Body, ConflictException, Controller, Injectable, NotFoundException, Param, Post, Req } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { integer, object, text } from '../validation';
import { customer, shownImage } from './access';
import { cartInclude, cartView, checkedMoney } from './cart';
import { productPicture } from '../media/links';

export type Reason = 'GONE' | 'UNAVAILABLE' | 'OUT_OF_STOCK' | 'BRANCH_CLOSED' | 'OTHER_REGION' | 'PRICE_CHANGED';
const include = { vendorOrders: { include: { items: { orderBy: { id: 'asc' as const }, include: { product: { include: { images: shownImage, branch: { include: { vendor: true, region: true } } } } } } } } } satisfies Prisma.OrderInclude;
type Product = Prisma.ProductGetPayload<{ include: { images: typeof shownImage; branch: { include: { vendor: true; region: true } } } }> | null;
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
    const cart = await db.cart.findUnique({ where: { customerId: user.id }, include: { items: true } });
    // A cart that already holds items keeps its region; an empty or missing one can follow the old order.
    const regionId = cart?.items.length ? cart.regionId : order.regionId;
    const merged = new Map<string, { productId: string | null; name: string; qty: number; price: number; product: Product }>();
    for (const part of order.vendorOrders) for (const item of part.items) {
      const key = item.productId ?? `gone:${item.id}`, row = merged.get(key);
      if (row) row.qty += item.qty;
      else merged.set(key, { productId: item.productId, name: item.productNameSnapshot, qty: item.qty, price: item.unitPricePiasters, product: item.product as Product });
    }
    const lines = [...merged.values()].map(row => {
      const reason = blocked(row.product, regionId), inCart = cart?.items.find(i => i.productId === row.productId)?.qty ?? 0;
      const room = row.product ? Math.max(0, row.product.stockQuantity - inCart) : 0;
      const addableQty = reason ? 0 : Math.min(row.qty, room);
      const shown = row.product && row.product.isApproved && row.product.branch.vendor.category !== 'PHARMACY' ? row.product : null;
      const status: Reason | null = reason ?? (addableQty < 1 ? 'OUT_OF_STOCK' : row.product!.pricePiasters !== row.price ? 'PRICE_CHANGED' : null);
      return { productId: row.productId, name: shown?.name ?? row.name, ...productPicture(shown?.images[0]), oldQty: row.qty, oldUnitPricePiasters: row.price, currentUnitPricePiasters: shown?.pricePiasters ?? null,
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
      const added: { productId: string; qty: number; unitPricePiasters: number }[] = [];
      for (const line of todo) {
        const product = await tx.product.findUnique({ where: { id: line.productId! }, include: { images: shownImage, branch: { include: { vendor: true, region: true } } } });
        const mine = await tx.cartItem.findUnique({ where: { cartId_productId: { cartId: cart.id, productId: line.productId! } } });
        const reason = blocked(product, cart.regionId);
        const room = product ? product.stockQuantity - (mine?.qty ?? 0) : 0, qty = Math.min(line.oldQty, room);
        if (reason || qty < 1) { skipped.push({ productId: line.productId, reason: reason ?? 'OUT_OF_STOCK' }); continue; }
        checkedMoney(product!.pricePiasters * (qty + (mine?.qty ?? 0)));
        await tx.cartItem.upsert({ where: { cartId_productId: { cartId: cart.id, productId: line.productId! } }, create: { cartId: cart.id, productId: line.productId!, qty, observedUnitPricePiasters: product!.pricePiasters }, update: { qty: qty + (mine?.qty ?? 0), observedUnitPricePiasters: product!.pricePiasters } });
        added.push({ productId: line.productId!, qty, unitPricePiasters: product!.pricePiasters });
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
