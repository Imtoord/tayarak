import { Controller, ForbiddenException, Get, Header, Injectable, Module, Req } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, Principal } from '../identity/identity';
import { pushSender } from '../notifications/push';

/**
 * What staff need to see that the service is alive (Phase 6, ADMIN-01). Counts and times only, never personal data.
 * Backups run in their own container and write to a volume the API cannot read: their freshness is checked by the
 * server's monitoring (docs/production/DEPLOYMENT_PLAN.md), so this page says so instead of guessing.
 */
export async function beat(db: PrismaService, name: 'dispatch-worker' | 'retention', detail?: Record<string, unknown>) {
  await db.serviceHeartbeat.upsert({ where: { name }, create: { name, at: new Date(), detail: detail as object | undefined }, update: { at: new Date(), detail: detail as object | undefined } });
}

@Injectable()
export class ServiceHealth {
  constructor(private readonly db: PrismaService) {}
  async read(user: Principal) {
    if (!['ADMIN', 'SUPER_ADMIN'].includes(user.role)) throw new ForbiddenException();
    if (!await this.db.user.findFirst({ where: { id: user.id, role: user.role, isActive: true } })) throw new ForbiddenException();
    const started = process.hrtime.bigint();
    await this.db.$queryRaw`SELECT 1`;
    const databaseMs = Number((process.hrtime.bigint() - started) / 1_000_000n);
    const [migration] = await this.db.$queryRaw<{ name: string; at: Date }[]>`SELECT migration_name AS name, finished_at AS at FROM "_prisma_migrations" WHERE finished_at IS NOT NULL ORDER BY finished_at DESC, migration_name DESC LIMIT 1`.catch(() => [] as { name: string; at: Date }[]);
    const beats = await this.db.serviceHeartbeat.findMany();
    const age = (name: string) => { const row = beats.find(b => b.name === name); return row ? { at: row.at, seconds: Math.round((Date.now() - row.at.valueOf()) / 1000) } : null; };
    const day = new Date(Date.now() - 86_400_000);
    const [clientErrors, pendingPushes, openSupport] = await Promise.all([
      this.db.clientErrorReport.count({ where: { createdAt: { gt: day } } }),
      this.db.chatNotice.count({ where: { pushedAt: null, createdAt: { gt: new Date(Date.now() - 15 * 60_000) }, order: { isSandbox: false } } }),
      this.db.supportTicket.count({ where: { status: 'OPEN' } }),
    ]);
    const worker = age('dispatch-worker'), retention = age('retention');
    return {
      checkedAt: new Date(), version: process.env.TAYARAK_VERSION ?? null,
      database: { up: true, latencyMs: databaseMs, lastMigration: migration?.name ?? null },
      // The worker runs every 5 seconds when DISPATCH_WORKER_ENABLED=true; the retention purge once a day.
      dispatchWorker: { enabled: process.env.DISPATCH_WORKER_ENABLED === 'true', lastRound: worker, late: worker === null ? null : worker.seconds > 60 },
      retention: { lastRun: retention, late: retention === null ? null : retention.seconds > 26 * 3600 },
      push: { provider: pushSender() ? process.env.PUSH_PROVIDER : 'off', waiting: pendingPushes },
      clientErrorsLastDay: clientErrors,
      openSupportRequests: openSupport,
      backups: { readable: false, note: 'Checked by the server monitoring (backup-freshness check), not by the API.' },
    };
  }
}

@Controller('api/admin')
class ServiceHealthController {
  constructor(private readonly health: ServiceHealth) {}
  @Get('health') @Header('Cache-Control', 'no-store') read(@Req() r: AuthRequest) { return this.health.read(r.principal); }
}

@Module({ controllers: [ServiceHealthController], providers: [ServiceHealth] })
export class ServiceHealthModule {}
