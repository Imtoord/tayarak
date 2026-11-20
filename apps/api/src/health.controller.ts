import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { PrismaService } from './database/prisma.service';
import { Public } from './identity/identity';

@Controller('api')
export class HealthController {
  constructor(private readonly db: PrismaService) {}
  @Public()
  @Get('health')
  health(): { status: string; service: string } {
    return { status: 'ok', service: 'tayarak-api' };
  }

  @Public()
  @Get('ready')
  async ready() {
    try {
      // Query a migrated table: SELECT 1 alone would hide an unmigrated database.
      await this.db.$queryRaw`SELECT "id" FROM "User" LIMIT 1`;
      return { status: 'ready', database: 'up' };
    } catch { throw new ServiceUnavailableException('Database not ready'); }
  }
}
