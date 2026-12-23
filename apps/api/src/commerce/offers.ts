import { Controller, Get, Header, Injectable, Param, Req } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, Principal } from '../identity/identity';
import { productPicture } from '../media/links';
import { promotionsApproved } from '../promotions/gate';
import { text } from '../validation';
import { activeBranch, customer, liveOffer, optionGroupsSelect, shownImage } from './access';
import { branchSelect, publicPromotions, shown } from './home';
import { branchesWhere, orderable } from './hours';

/** The «عروض» tab shows at most this many deals: one screen of cards, nearest end first. */
export const maxDeals = 50;
/** A quantity the deal sheet offers at most: the app's own stepper limit (the cart still checks the stock). */
const maxSheetQty = 99;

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
    const taking = await branchesWhere(this.db, regionId, branch => orderable(branch, now));
    const rows = await this.db.product.findMany({
      where: { isApproved: true, isAvailable: true, stockQuantity: { gt: 0 }, wasPricePiasters: { gt: this.db.product.fields.pricePiasters },
        OR: [{ offerEndsAt: null }, { offerEndsAt: { gt: now } }], optionGroups: { none: { kind: 'SIZE' } }, branch: { ...activeBranch, regionId, id: { in: taking } } },
      select: { id: true, branchId: true, name: true, section: true, description: true, pricePiasters: true, wasPricePiasters: true, offerEndsAt: true, stockQuantity: true,
        images: shownImage, optionGroups: optionGroupsSelect, branch: { select: branchSelect } },
      // Ending soonest first. Only shops that take baskets now were asked, so the limit cuts what is shown and nothing else.
      orderBy: [{ offerEndsAt: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }], take: maxDeals });
    return rows.flatMap(({ images, branch, stockQuantity, wasPricePiasters, offerEndsAt, ...row }) => {
      const offer = liveOffer({ pricePiasters: row.pricePiasters, wasPricePiasters, offerEndsAt }, now);
      if (!offer) return [];
      return [{ ...row, ...offer, ...productPicture(images[0]), maxQty: Math.min(stockQuantity, maxSheetQty), branch: shown(branch, now) }];
    });
  }

  /** The home's offers row codes (publicPromotions: same guards, same public fields), with the whole shop to open. */
  private async discounts(regionId: string, now: Date) {
    return (await publicPromotions(this.db, regionId, now, 20)).map(({ branch, ...row }) => ({ ...row, branch: branch ? shown(branch, now) : null }));
  }
}

@Controller('api')
export class CustomerOffersController {
  constructor(private readonly offers: CustomerOffers) {}
  @Get('catalog/regions/:id/offers') @Header('Cache-Control', 'no-store') list(@Req() r: AuthRequest, @Param('id') id: string) { return this.offers.offers(r.principal, id); }
}
