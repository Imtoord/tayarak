import { DeliveryTargetsModule } from './finance/delivery-targets';
import { DeliveryCompletionModule } from './finance/delivery-completion';
import { DeliveryStatementModule } from './finance/delivery-statements';
import { PickupReadModule } from './finance/pickup-reads';
import { CustodyDeclarationModule } from './finance/custody-declarations';
import { RiderCustodyHistoryModule } from './finance/custody-history';
import { PickupAcknowledgementModule } from './finance/pickup-acknowledgements';
import { RecoveryModule } from './recovery/recovery.module';
import { SettlementModule } from './settlements/settlements.module';
import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';
import { DatabaseModule } from './database/prisma.service';
import { IdentityModule } from './identity/identity';
import { ManagementModule } from './management/management';
import { CommerceModule } from './commerce/commerce.module';
import { FundingInstructionsModule } from './finance/funding-instructions';
import { FundingClaimsModule } from './finance/funding-claims';
import { FundingProposalModule } from './finance/funding-proposal';
import { FinanceReadModule } from './finance/finance-read';
import { ChatModule } from './chat/chat';

@Module({ imports: [SettlementModule, RecoveryModule, DeliveryTargetsModule, DeliveryCompletionModule, DeliveryStatementModule, PickupAcknowledgementModule, RiderCustodyHistoryModule, CustodyDeclarationModule, PickupReadModule, DatabaseModule, IdentityModule, ManagementModule, CommerceModule, ChatModule, FinanceReadModule, FundingProposalModule, FundingClaimsModule, FundingInstructionsModule], controllers: [HealthController] })
export class AppModule {}
