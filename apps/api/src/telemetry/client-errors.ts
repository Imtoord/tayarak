import { BadRequestException, Body, Controller, ForbiddenException, Get, Header, HttpCode, Injectable, Module, Post, Query, Req } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { AttemptLimit, AuthRequest, isAdmin, Public } from '../identity/identity';
import { object, text } from '../validation';

/**
 * App crash reports (roadmap F6e), kept on our own server instead of a third-party service: no account, no cost, and
 * nothing leaves Tayarak. Off in the apps unless their build sets CRASH_REPORTS=true.
 *
 * Reports carry no personal data. Phone numbers, emails, long digit runs, tokens and coordinates are replaced before
 * saving, here as well as in the app, and there is no user, session or address field. Rows are deleted after
 * CLIENT_ERROR_RETENTION_DAYS (default 30).
 */
export function scrub(value: string): string {
  return value
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [token]')
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[token]')
    .replace(/[+]?\d[\d\s-]{7,}\d/g, '[number]')
    .replace(/-?\d{1,3}\.\d{4,}/g, '[coordinate]');
}
const apps = ['customer', 'rider'], platforms = ['android', 'ios', 'web', 'other'];
const retentionDays = () => { const n = Number(process.env.CLIENT_ERROR_RETENTION_DAYS?.trim() || 30); return Number.isInteger(n) && n >= 1 && n <= 365 ? n : 30; };

@Injectable()
export class ClientErrors {
  private readonly addresses = new AttemptLimit('client-errors:address', 20, 'Too many reports');
  constructor(private readonly db: PrismaService) {}
  async record(body: unknown, ip: string) {
    await this.addresses.hit(this.db, ip);
    const input = object(body, ['app', 'version', 'platform', 'message', 'stack']);
    const app = text(input.app, 'app', 20), platform = text(input.platform, 'platform', 20), version = text(input.version, 'version', 40);
    if (!apps.includes(app) || !platforms.includes(platform) || !/^[0-9A-Za-z.+_-]{1,40}$/.test(version)) throw new BadRequestException('Invalid report');
    const message = scrub(text(input.message, 'message', 2000)).slice(0, 500);
    const stack = input.stack === undefined || input.stack === null ? null : scrub(text(input.stack, 'stack', 20000)).slice(0, 8000);
    await this.db.clientErrorReport.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - retentionDays() * 86_400_000) } } });
    if (await this.db.clientErrorReport.count({ where: { createdAt: { gt: new Date(Date.now() - 86_400_000) } } }) >= 10_000) return; // A flood is dropped, not stored.
    await this.db.clientErrorReport.create({ data: { app, version, platform, message, stack } });
  }
  async list(user: AuthRequest['principal'], query: unknown) {
    if (!isAdmin(user)) throw new ForbiddenException();
    const input = object(query ?? {}, ['app']);
    const app = input.app === undefined ? undefined : text(input.app, 'app', 20);
    return this.db.clientErrorReport.findMany({ where: app ? { app } : {}, orderBy: { createdAt: 'desc' }, take: 200 });
  }
}

@Controller('api')
class ClientErrorController {
  constructor(private readonly errors: ClientErrors) {}
  @Public() @Post('client-errors') @HttpCode(204) record(@Body() b: unknown, @Req() r: AuthRequest) { return this.errors.record(b, r.ip ?? 'unknown'); }
  @Get('admin/client-errors') @Header('Cache-Control', 'no-store') list(@Req() r: AuthRequest, @Query() q: unknown) { return this.errors.list(r.principal, q); }
}

@Module({ controllers: [ClientErrorController], providers: [ClientErrors] })
export class ClientErrorModule {}
