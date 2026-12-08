import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, Injectable, NotFoundException, Param, Post, Put, Req } from '@nestjs/common';
import { Prisma, UserRole } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AttemptLimit, AuthRequest, Principal } from '../identity/identity';
import { branchScope } from '../commerce/access';
import { BRANCH_TIME_ZONE, normalizeSchedule, ScheduleError } from '../domain/branch-hours';
import { hoursInclude, MAX_ACTIVE_CLOSURES, openState } from '../commerce/hours';
import { integer, object, text } from '../validation';
import { Mutations } from './mutations';
import { requestOrigin } from '../request-context';

const instant = (value: unknown, name: string): Date => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(value)) throw new BadRequestException(`Invalid ${name}`);
  const date = new Date(value);
  if (Number.isNaN(date.getTime()) || date.getUTCFullYear() < 2020 || date.getUTCFullYear() > 2100) throw new BadRequestException(`Invalid ${name}`);
  return date;
};
/** Merchant, and the region's admins. Whoever may use the shop's opening switch may change its hours. */
function staff(user: Principal): void {
  if (!([UserRole.MERCHANT, UserRole.ADMIN, UserRole.SUPER_ADMIN] as string[]).includes(user.role)) throw new ForbiddenException();
}

@Injectable()
export class BranchHoursService {
  private readonly writes = new AttemptLimit('branch-hours:write', 30, 'Too many changes; retry later');
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations) {}
  private async branch(db: Prisma.TransactionClient | PrismaService, user: Principal, id: string) {
    const row = await db.vendorBranch.findFirst({ where: { AND: [{ id: text(id, 'branchId', 64) }, branchScope(user)] }, select: { id: true, isActive: true, hoursVersion: true, ...hoursInclude } });
    if (!row) throw new NotFoundException();
    return row;
  }
  private async view(db: Prisma.TransactionClient | PrismaService, user: Principal, id: string) {
    const branch = await this.branch(db, user, id), now = new Date();
    const closures = await db.branchClosure.findMany({ where: { branchId: id, removedAt: null, endsAt: { gt: now } }, orderBy: { startsAt: 'asc' }, take: MAX_ACTIVE_CLOSURES, select: { id: true, startsAt: true, endsAt: true, reason: true } });
    const state = openState(branch, now);
    return { branchId: id, version: branch.hoursVersion, timeZone: BRANCH_TIME_ZONE, weekdayZeroIs: 'SUNDAY', intervals: [...branch.hours].sort((a, b) => a.weekday - b.weekday || a.openMinute - b.openMinute), closures,
      openNow: state.open, closedBecause: state.reason, nextOpensAt: state.nextOpensAt, nextClosesAt: state.nextClosesAt };
  }
  async read(user: Principal, id: string) { staff(user); return this.view(this.db, user, id); }
  async replace(user: Principal, id: string, key: unknown, body: unknown) {
    staff(user);
    const input = object(body, ['expectedVersion', 'intervals']), expectedVersion = integer(input.expectedVersion, 'expectedVersion');
    let intervals; try { intervals = normalizeSchedule(input.intervals); } catch (error) { if (error instanceof ScheduleError) throw new BadRequestException(error.message); throw error; }
    await this.branch(this.db, user, id); await this.writes.hit(this.db, user.id);
    return this.mutations.run(user, key, `branch:${id}:hours`, body, async tx => {
      await this.branch(tx, user, id);
      // The version check also takes the branch row's lock, so two replacements never interleave.
      const changed = await tx.vendorBranch.updateMany({ where: { id, hoursVersion: expectedVersion }, data: { hoursVersion: { increment: 1 } } });
      if (changed.count !== 1) throw new ConflictException('Opening hours changed; reload them');
      await tx.branchHours.deleteMany({ where: { branchId: id } });
      if (intervals.length) await tx.branchHours.createMany({ data: intervals.map(row => ({ ...row, branchId: id })) });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'BRANCH_HOURS_REPLACED', entityKind: 'VendorBranch', entityId: id, detailJson: { version: expectedVersion + 1, intervals: intervals.length } } });
      return this.view(tx, user, id);
    });
  }
  async addClosure(user: Principal, id: string, key: unknown, body: unknown) {
    staff(user);
    const input = object(body, ['startsAt', 'endsAt', 'reason']), startsAt = instant(input.startsAt, 'startsAt'), endsAt = instant(input.endsAt, 'endsAt'), reason = text(input.reason, 'reason', 200);
    if (endsAt <= startsAt) throw new BadRequestException('endsAt must be after startsAt');
    await this.branch(this.db, user, id); await this.writes.hit(this.db, user.id);
    return this.mutations.run(user, key, `branch:${id}:closure:add`, body, async tx => {
      await this.branch(tx, user, id);
      await tx.$queryRaw`SELECT id FROM "VendorBranch" WHERE id=${id} FOR UPDATE`;
      if (endsAt <= new Date()) throw new ConflictException('A closure must end in the future');
      if (await tx.branchClosure.count({ where: { branchId: id, removedAt: null, endsAt: { gt: new Date() } } }) >= MAX_ACTIVE_CLOSURES) throw new ConflictException('Too many closures; remove one first');
      const closure = await tx.branchClosure.create({ data: { branchId: id, startsAt, endsAt, reason, createdById: user.id }, select: { id: true, startsAt: true, endsAt: true, reason: true } });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'BRANCH_CLOSURE_ADDED', entityKind: 'VendorBranch', entityId: id, detailJson: { closureId: closure.id, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() } } });
      return closure;
    });
  }
  async removeClosure(user: Principal, id: string, closureId: string, key: unknown) {
    staff(user); const target = text(closureId, 'closureId', 64);
    await this.branch(this.db, user, id); await this.writes.hit(this.db, user.id);
    return this.mutations.run(user, key, `branch:${id}:closure:${target}:remove`, {}, async tx => {
      await this.branch(tx, user, id);
      const changed = await tx.branchClosure.updateMany({ where: { id: target, branchId: id, removedAt: null }, data: { removedAt: new Date(), removedById: user.id } });
      if (changed.count !== 1) throw new NotFoundException();
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'BRANCH_CLOSURE_REMOVED', entityKind: 'VendorBranch', entityId: id, detailJson: { closureId: target } } });
      return { id: target, removed: true };
    });
  }
}

@Controller('api')
export class BranchHoursController {
  constructor(private readonly service: BranchHoursService) {}
  @Get('branches/:id/hours') read(@Req() r: AuthRequest, @Param('id') id: string) { return this.service.read(r.principal, id); }
  @Put('branches/:id/hours') replace(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.service.replace(r.principal, id, r.headers['idempotency-key'], body); }
  @Post('branches/:id/closures') add(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.service.addClosure(r.principal, id, r.headers['idempotency-key'], body); }
  @Delete('branches/:id/closures/:closureId') remove(@Req() r: AuthRequest, @Param('id') id: string, @Param('closureId') closureId: string) { return this.service.removeClosure(r.principal, id, closureId, r.headers['idempotency-key']); }
}
