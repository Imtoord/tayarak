import { LiveSignalsModule } from './live/live-signals';
import { ClientErrorModule } from './telemetry/client-errors';
import { LiveCodModule } from './cod/live-cod';
import { AnythingOrdersModule } from './anything/anything-orders';
import { EmailAccountModule } from './identity/email-accounts';
import { LiveReturnModule } from './cod/live-returns';
import { OrderPhotoModule } from './cod/order-photos';
import { MoneyGapModule } from './cod/money-gaps';
import { LiveReportModule } from './cod/live-reports';
import { ShopCommissionModule } from './cod/shop-commission';
import { DeviceModule } from './notifications/push';
import { CatalogImportModule } from './commerce/catalog-import';
import { ServiceHealthModule } from './management/service-health';
import { GlobalSearchModule } from './management/global-search';
import { JoinRequestModule } from './management/join-requests';
import { TariffPreviewModule } from './logistics/tariff-preview';
import { RiderMapModule } from './logistics/rider-map';
import { PromotionsModule } from './promotions/promotions';
import { ReferralsModule } from './referrals/referrals';
import { DeliveryTargetsModule } from './finance/delivery-targets';
import { DeliveryCompletionModule } from './finance/delivery-completion';
import { DeliveryStatementModule } from './finance/delivery-statements';
import { PickupReadModule } from './finance/pickup-reads';
import { CustodyDeclarationModule } from './finance/custody-declarations';
import { RiderCustodyHistoryModule } from './finance/custody-history';
import { PickupAcknowledgementModule } from './finance/pickup-acknowledgements';
import { RecoveryModule } from './recovery/recovery.module';
import { SettlementModule } from './settlements/settlements.module';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { HealthController } from './health.controller';
import { DatabaseModule } from './database/prisma.service';
import { IdentityModule } from './identity/identity';
import { AccountAdministrationModule } from './identity/administration';
import { ManagementModule } from './management/management';
import { CommerceModule } from './commerce/commerce.module';
import { SalesReportModule } from './commerce/sales-report';
import { FundingInstructionsModule } from './finance/funding-instructions';
import { FundingClaimsModule } from './finance/funding-claims';
import { FundingProposalModule } from './finance/funding-proposal';
import { FinanceReadModule } from './finance/finance-read';
import { ChatModule } from './chat/chat';
import { SupportModule } from './support/support';
import { ReviewModule } from './reviews/reviews';
import { RiderPerformanceModule } from './performance/rider-performance';
import { MapTilesModule } from './maps/map-tiles';
import { PlacesModule } from './maps/places';
import { RidesModule } from './rides/rides.module';
import { ParcelModule } from './parcels/parcels';
import { MediaModule } from './media/media';
import { RegionRolloutModule } from './management/region-services';
import { FunnelModule } from './management/funnel';
import { ClinicModule } from './clinics/clinic.module';

@Module({ imports: [LiveSignalsModule, RegionRolloutModule, FunnelModule, ClinicModule, MediaModule, RidesModule, ParcelModule, MapTilesModule, PlacesModule, SalesReportModule, RiderPerformanceModule, ReviewModule, ClientErrorModule, LiveCodModule, AnythingOrdersModule, LiveReturnModule, OrderPhotoModule, MoneyGapModule, EmailAccountModule, LiveReportModule, ShopCommissionModule, DeviceModule, CatalogImportModule, ServiceHealthModule, GlobalSearchModule, JoinRequestModule, TariffPreviewModule, RiderMapModule, PromotionsModule, ReferralsModule, SettlementModule, RecoveryModule, DeliveryTargetsModule, DeliveryCompletionModule, DeliveryStatementModule, PickupAcknowledgementModule, RiderCustodyHistoryModule, CustodyDeclarationModule, PickupReadModule, DatabaseModule, IdentityModule, AccountAdministrationModule, ManagementModule, CommerceModule, ChatModule, SupportModule, FinanceReadModule, FundingProposalModule, FundingClaimsModule, FundingInstructionsModule], controllers: [HealthController] })
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply((request: { originalUrl: string }, response: { setHeader(name: string, value: string): void; status(code: number): { json(body: unknown): void } }, next: () => void) => {
      // Almost every answer holds personal or order data; nothing may stay in a shared browser's cache.
      response.setHeader('Cache-Control', 'no-store');
      if (/%00/.test(request.originalUrl)) response.status(400).json({ statusCode: 400, message: 'Invalid path', error: 'Bad Request' }); else next();
    }).forRoutes('{*path}');
  }
}
