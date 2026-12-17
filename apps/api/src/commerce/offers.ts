import { Controller, Get, Header, Injectable, Param, Req } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, Principal } from '../identity/identity';
import { productPicture } from '../media/links';
import { promotionsApproved } from '../promotions/gate';
import { text } from '../validation';
import { activeBranch, customer, optionGroupsSelect, shownImage } from './access';
import { branchSelect, shown } from './home';
import { orderable } from './hours';

/** The «عروض» tab shows at most this many deals: one screen of cards, nearest end first. */
export const maxDeals = 50;
/** A quantity the deal sheet offers at most: the app's own stepper limit (the cart still checks the stock). */
const maxSheetQty = 99;

/** A product's offer as customers see it, or nothing: a price before it above the price, and an end not passed. */
export function liveOffer(row: { pricePiasters: number; wasPricePiasters: number | null; offerEndsAt: Date | null }, now = new Date()) {
  if (row.wasPricePiasters === null || row.wasPricePiasters <= row.pricePiasters) return null;
  if (row.offerEndsAt !== null && row.offerEndsAt <= now) return null;
  return { wasPricePiasters: row.wasPricePiasters, offerEndsAt: row.offerEndsAt };
}

/**
 * The customer «عروض» tab (owner, 17 December 2026; docs/production/OFFERS.md), for one region:
 *
 * - deals: products a shop put on offer (a price before the offer, struck out). Only what could be ordered now: approved,
 *   available, in stock, from an active, non-pharmacy shop that takes baskets now (open, or bookable ahead while
 *   scheduled orders are on). A product priced by its sizes is never a deal: its price is the size's. The customer pays
 *   the product's price as always; nothing here changes the cart, the quote or the order.
 * - discounts: the region's promotion codes a customer could use now, in their public fields only, and only while real
 *   orders accept codes (owner decision D12); otherwise none, and `discountsEnabled` is false.
 */
@Injectable()
export class CustomerOffers {
  constructor(private readonly db: PrismaService) {}

  async offers(user: Principal, rawRegionId: string) {
    customer(user);
    const regionId = text(rawRegionId, 'regionId', 64), now = new Date(), discountsEnabled = promotionsApproved();
    if (!await this.db.region.count({ where: { id: regionId, isActive: true } })) return { deals: [], discounts: [], discountsEnabled };
    const [deals, discounts] = await Promise.all([this.deals(regionId, now), discountsEnabled ? this.discounts(regionId, now) : Promise.resolve([])]);
    return { deals, discounts, discountsEnabled };
  }

  private async deals(regionId: string, now: Date) {
    const rows = await this.db.product.findMany({
      where: { isApproved: true, isAvailable: true, stockQuantity: { gt: 0 }, wasPricePiasters: { gt: this.db.product.fields.pricePiasters },
        OR: [{ offerEndsAt: null }, { offerEndsAt: { gt: now } }], optionGroups: { none: { kind: 'SIZE' } }, branch: { ...activeBranch, regionId } },
      select: { id: true, branchId: true, name: true, section: true, description: true, pricePiasters: true, wasPricePiasters: true, offerEndsAt: true, stockQuantity: true,
        images: shownImage, optionGroups: optionGroupsSelect, branch: { select: branchSelect } },
      // Ending soonest first, then the bigger saving; a few more than shown, as a shut shop drops out below.
      orderBy: [{ offerEndsAt: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }], take: maxDeals * 2 });
    return rows.flatMap(({ images, branch, stockQuantity, wasPricePiasters, offerEndsAt, ...row }) => {
      const offer = liveOffer({ pricePiasters: row.pricePiasters, wasPricePiasters, offerEndsAt }, now);
      if (!offer || !orderable(branch, now)) return [];
      return [{ ...row, ...offer, ...productPicture(images[0]), maxQty: Math.min(stockQuantity, maxSheetQty), branch: shown(branch, now) }];
    }).slice(0, maxDeals);
  }

  /** The same codes as the home's offers row, with the shop to open; never budgets, counters, funding or staff. */
  private async discounts(regionId: string, now: Date) {
    const rows = await this.db.promotion.findMany({
      where: { regionId, status: 'ACTIVE', ownerCustomerId: null, startsAt: { lte: now }, endsAt: { gt: now }, OR: [{ branchId: null }, { branch: activeBranch }] },
      select: { id: true, code: true, kind: true, amountPiasters: true, percentBps: true, maxDiscountPiasters: true, minGoodsPiasters: true, endsAt: true,
        totalLimit: true, redeemedCount: true, budgetPiasters: true, spentPiasters: true, branch: { select: branchSelect } },
      orderBy: [{ endsAt: 'asc' }, { id: 'asc' }], take: 40 });
    return rows.filter(row => row.redeemedCount < row.totalLimit && (row.budgetPiasters === null || row.spentPiasters < row.budgetPiasters)).slice(0, 20)
      .map(({ totalLimit, redeemedCount, budgetPiasters, spentPiasters, branch, ...row }) => ({ ...row, branch: branch ? shown(branch, now) : null }));
  }
}

@Controller('api')
export class CustomerOffersController {
  constructor(private readonly offers: CustomerOffers) {}
  @Get('catalog/regions/:id/offers') @Header('Cache-Control', 'no-store') list(@Req() r: AuthRequest, @Param('id') id: string) { return this.offers.offers(r.principal, id); }
}
