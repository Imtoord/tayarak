import { PickupReadModule } from './finance/pickup-reads';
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

@Module({ imports: [PickupReadModule, DatabaseModule, IdentityModule, ManagementModule, CommerceModule, ChatModule, FinanceReadModule, FundingProposalModule, FundingClaimsModule, FundingInstructionsModule], controllers: [HealthController] })
export class AppModule {}
