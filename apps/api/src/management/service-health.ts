import { Controller, ForbiddenException, Get, Header, Injectable, Module, Req } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, Principal } from '../identity/identity';
import { pushSender } from '../notifications/push';

/**
 * What staff need to see that the service is alive (Phase 6, ADMIN-01). Counts and times only, never personal data.
 * Backups run in their own container and write to a volume the API cannot read. The backup service inserts each result
 * into "BackupRun" with an INSERT-only login (deploy/backup/backup.sh, deploy/db/grants.sql); the API only reads those
 * rows (F13.14). A base backup is expected every BACKUP_INTERVAL_HOURS (24 by default), the setting the backup service
 * itself runs on; two hours past that it is late.
 */
const backupLateHours = () => (/^[1-9]\d{0,3}$/.test(process.env.BACKUP_INTERVAL_HOURS ?? '') ? Number(process.env.BACKUP_INTERVAL_HOURS) : 24) + 2;
type BackupRow = { id: string; kind: string; ok: boolean; at: Date; name: string | null; bytes: bigint | null; seconds: number | null; offsite: boolean; detail: unknown };
const backupView = (r: BackupRow) => ({ id: r.id, ok: r.ok, at: r.at, name: r.name, bytes: r.bytes === null ? null : Number(r.bytes), seconds: r.seconds, offsite: r.offsite });
/** Only the fields the drill is known to write: never pass through anything else the row may hold. */
function drillDetail(detail: unknown) {
  const d = detail && typeof detail === 'object' && !Array.isArray(detail) ? detail as Record<string, unknown> : {};
  const counts = d.counts && typeof d.counts === 'object' && !Array.isArray(d.counts) ? Object.fromEntries(Object.entries(d.counts as Record<string, unknown>).filter(([k, v]) => /^[A-Za-z]{1,40}$/.test(k) && Number.isSafeInteger(v)).slice(0, 10)) : {};
  return { migrations: Number.isSafeInteger(d.migrations) ? d.migrations as number : null, counts, expectationMet: d.expectationMet === true };
}

/** The latest backups and restore drills as recorded by the backup service. */
export async function backupStatus(db: PrismaService) {
  const select = { id: true, kind: true, ok: true, at: true, name: true, bytes: true, seconds: true, offsite: true, detail: true } as const;
  const [recent, lastSuccess, lastFailure, drills] = await Promise.all([
    db.backupRun.findMany({ where: { kind: 'BASE_BACKUP' }, orderBy: { at: 'desc' }, take: 14, select }),
    db.backupRun.findFirst({ where: { kind: 'BASE_BACKUP', ok: true }, orderBy: { at: 'desc' }, select }),
    db.backupRun.findFirst({ where: { kind: 'BASE_BACKUP', ok: false }, orderBy: { at: 'desc' }, select }),
    db.backupRun.findMany({ where: { kind: 'RESTORE_DRILL' }, orderBy: { at: 'desc' }, take: 5, select }),
  ]);
  const lastOffsite = await db.backupRun.findFirst({ where: { kind: 'BASE_BACKUP', ok: true, offsite: true }, orderBy: { at: 'desc' }, select: { at: true } });
  const ageHours = lastSuccess ? (Date.now() - lastSuccess.at.valueOf()) / 3_600_000 : null, lateAfterHours = backupLateHours();
  return {
    lateAfterHours,
    late: ageHours === null ? null : ageHours > lateAfterHours,
    lastSuccess: lastSuccess ? backupView(lastSuccess) : null,
    lastFailure: lastFailure ? backupView(lastFailure) : null,
    lastOffsiteCopyAt: lastOffsite?.at ?? null,
    backups: recent.map(backupView),
    drills: drills.map(r => ({ ...backupView(r), ...drillDetail(r.detail) })),
  };
}
export async function beat(db: PrismaService, name: 'dispatch-worker' | 'retention', detail?: Record<string, unknown>) {
  await db.serviceHeartbeat.upsert({ where: { name }, create: { name, at: new Date(), detail: detail as object | undefined }, update: { at: new Date(), detail: detail as object | undefined } });
}

@Injectable()
export class ServiceHealth {
  constructor(private readonly db: PrismaService) {}
  private async staff(user: Principal) {
    if (!['ADMIN', 'SUPER_ADMIN'].includes(user.role)) throw new ForbiddenException();
    if (!await this.db.user.findFirst({ where: { id: user.id, role: user.role, isActive: true } })) throw new ForbiddenException();
  }
  async backups(user: Principal) {
    await this.staff(user);
    return { checkedAt: new Date(), ...await backupStatus(this.db) };
  }
  async read(user: Principal) {
    await this.staff(user);
    const started = process.hrtime.bigint();
    await this.db.$queryRaw`SELECT 1`;
    const databaseMs = Number((process.hrtime.bigint() - started) / 1_000_000n);
    const [migration] = await this.db.$queryRaw<{ name: string; at: Date }[]>`SELECT migration_name AS name, finished_at AS at FROM "_prisma_migrations" WHERE finished_at IS NOT NULL ORDER BY finished_at DESC, migration_name DESC LIMIT 1`.catch(() => [] as { name: string; at: Date }[]);
    const beats = await this.db.serviceHeartbeat.findMany();
    const age = (name: string) => { const row = beats.find(b => b.name === name); return row ? { at: row.at, seconds: Math.round((Date.now() - row.at.valueOf()) / 1000) } : null; };
    const day = new Date(Date.now() - 86_400_000);
    const recent = new Date(Date.now() - 15 * 60_000);
    const [clientErrors, pendingPushes, clinicPushes, openSupport] = await Promise.all([
      this.db.clientErrorReport.count({ where: { createdAt: { gt: day } } }),
      this.db.chatNotice.count({ where: { pushedAt: null, createdAt: { gt: recent }, order: { isSandbox: false } } }),
      this.db.clinicNotice.count({ where: { pushedAt: null, readAt: null, appointmentId: { not: null }, createdAt: { gt: recent } } }),
      this.db.supportTicket.count({ where: { status: 'OPEN' } }),
    ]);
    const worker = age('dispatch-worker'), retention = age('retention'), backups = await backupStatus(this.db);
    return {
      checkedAt: new Date(), version: process.env.TAYARAK_VERSION ?? null,
      database: { up: true, latencyMs: databaseMs, lastMigration: migration?.name ?? null },
      // The worker runs every 5 seconds; the retention purge once a day. Only the worker container has
      // DISPATCH_WORKER_ENABLED=true (deploy/compose.prod.yml), so this process knows it by its heartbeat: one that beat
      // once and stopped is late, not switched off.
      dispatchWorker: { enabled: worker !== null || process.env.DISPATCH_WORKER_ENABLED === 'true', lastRound: worker, late: worker === null ? null : worker.seconds > 60 },
      retention: { lastRun: retention, late: retention === null ? null : retention.seconds > 26 * 3600 },
      push: { provider: pushSender() ? process.env.PUSH_PROVIDER : 'off', waiting: pendingPushes + clinicPushes },
      clientErrorsLastDay: clientErrors,
      openSupportRequests: openSupport,
      backups: { lastSuccessAt: backups.lastSuccess?.at ?? null, late: backups.late, lastDrillAt: backups.drills[0]?.at ?? null },
    };
  }
}

@Controller('api/admin')
class ServiceHealthController {
  constructor(private readonly health: ServiceHealth) {}
  @Get('health') @Header('Cache-Control', 'no-store') read(@Req() r: AuthRequest) { return this.health.read(r.principal); }
  @Get('backups') @Header('Cache-Control', 'no-store') backups(@Req() r: AuthRequest) { return this.health.backups(r.principal); }
}

@Module({ controllers: [ServiceHealthController], providers: [ServiceHealth] })
export class ServiceHealthModule {}
