import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';
import { DatabaseModule } from './database/prisma.service';
import { IdentityModule } from './identity/identity';
import { ManagementModule } from './management/management';
import { CommerceModule } from './commerce/commerce.module';
import { FinanceReadModule } from './finance/finance-read';
import { ChatModule } from './chat/chat';

@Module({ imports: [DatabaseModule, IdentityModule, ManagementModule, CommerceModule, ChatModule, FinanceReadModule], controllers: [HealthController] })
export class AppModule {}
