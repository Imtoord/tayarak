import { Module } from '@nestjs/common';
import { HealthController } from './health.controller';
import { DatabaseModule } from './database/prisma.service';
import { IdentityModule } from './identity/identity';
import { ManagementModule } from './management/management';

@Module({ imports: [DatabaseModule, IdentityModule, ManagementModule], controllers: [HealthController] })
export class AppModule {}
