import { Body, Controller, Get, Header, Module, Param, Patch, Post, Put, Query, Req } from '@nestjs/common';
import { AuthRequest } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { text } from '../validation';
import { CatalogService } from './catalog';
import { CartService } from './cart';
import { AddressController, CatalogSearch, CustomerAddresses } from './addresses';
import { ProductImageController, ProductImages } from './images';
import { Favorites, FavoritesController } from './favorites';
import { Reorder, ReorderController } from './reorder';
import { ProductOptions, ProductOptionsController } from './options';
import { OrdersService } from './orders';
import { SubstitutionsController, SubstitutionsService } from './substitutions';
import { ItemRemovalController, ItemRemovalService } from './item-removal';
import { ScheduledController, ScheduledOrders } from './scheduled';
import { LogisticsModule } from '../logistics/logistics.module';
import { ShopImageController, ShopImages } from '../media/shop-images';
import { BannerController, Banners } from '../media/banners';
import { HomeDiscovery, HomeDiscoveryController } from './home';
import { ShopKinds, ShopKindsController } from './shop-kinds';
import { CustomerOffers, CustomerOffersController } from './offers';
import { cuisineFilter } from './cuisines';
import { RiderPhotoController, RiderPhotos } from '../media/rider-photos';

@Controller('api')
class CommerceController {
  constructor(private readonly catalog: CatalogService, private readonly cart: CartService, private readonly orders: OrdersService) {}
  @Get('catalog/branches') browseBranches(@Req() r: AuthRequest, @Query('regionId') regionId: string, @Query('cursor') cursor?: string, @Query('cuisine') cuisine?: string, @Query('kind') kind?: string) {
    const region = text(regionId, 'regionId', 64);
    if (cursor !== undefined) text(cursor, 'cursor', 64);
    return this.catalog.branches(r.principal, region, cursor, cuisineFilter(cuisine), kind === undefined || kind === '' ? undefined : text(kind, 'kind', 64));
  }
  @Get('branches/:id/products') products(@Req() r: AuthRequest, @Param('id') id: string, @Query('cursor') cursor?: string) {
    if (cursor !== undefined) text(cursor, 'cursor', 64);
    return this.catalog.list(r.principal, id, cursor);
  }
  @Post('branches/:id/products') createProduct(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.catalog.create(r.principal, id, r.headers['idempotency-key'], body); }
  @Patch('products/:id') updateProduct(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.catalog.update(r.principal, id, r.headers['idempotency-key'], body); }
  @Get('cart') getCart(@Req() r: AuthRequest) { return this.cart.get(r.principal); }
  @Post('cart') createCart(@Req() r: AuthRequest, @Body() body: unknown) { return this.cart.create(r.principal, r.headers['idempotency-key'], body); }
  @Put('cart/invoices/:id') setInvoice(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.cart.setInvoice(r.principal, id, r.headers['idempotency-key'], body); }
  @Put('cart/items/:id') setItem(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.cart.setItem(r.principal, id, r.headers['idempotency-key'], body); }
  @Post('orders') @Header('Cache-Control', 'no-store') createOrder(@Req() r: AuthRequest, @Body() body: unknown) { return this.orders.create(r.principal, r.headers['idempotency-key'], body); }
  @Get('customer/sandbox-journey/checkout-review') @Header('Cache-Control', 'no-store') checkoutReview(@Req() r: AuthRequest, @Query() query: unknown) { return this.orders.sandboxCheckoutReview(r.principal, query); }
  @Post('customer/sandbox-journey/checkout') @Header('Cache-Control', 'no-store') sandboxCheckout(@Req() r: AuthRequest, @Body() body: unknown) { return this.orders.create(r.principal, r.headers['idempotency-key'], body, true); }
  @Post('live/orders') @Header('Cache-Control', 'no-store') createLiveOrder(@Req() r: AuthRequest, @Body() body: unknown) { return this.orders.create(r.principal, r.headers['idempotency-key'], body, false, true); }
  @Post('orders/:id/cancellation-requests') cancel(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.orders.cancel(r.principal, id, r.headers['idempotency-key'], body); }
  @Patch('vendor-orders/:id/status') @Header('Cache-Control', 'no-store') transition(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.orders.transition(r.principal, id, r.headers['idempotency-key'], body); }
}

@Module({ imports: [LogisticsModule], controllers: [ProductOptionsController, AddressController, FavoritesController, ReorderController, CommerceController, ProductImageController, ShopImageController, BannerController, RiderPhotoController, SubstitutionsController, ItemRemovalController, ScheduledController, HomeDiscoveryController, CustomerOffersController, ShopKindsController], providers: [ProductOptions, ScheduledOrders, Favorites, Reorder, CustomerAddresses, CatalogSearch, ProductImages, ShopImages, Banners, RiderPhotos, CatalogService, CartService, OrdersService, SubstitutionsService, ItemRemovalService, Mutations, HomeDiscovery, CustomerOffers, ShopKinds] })
export class CommerceModule {}
