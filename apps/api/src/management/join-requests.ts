import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Header, Injectable, Module, NotFoundException, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { AttemptLimit, AuthRequest, onSide, Principal, Public } from '../identity/identity';
import { accountsAt } from '../identity/mailbox';
import { egyptianMobile, object, plainPhone, text } from '../validation';
import { requestOrigin } from '../request-context';
import { tryEmail } from '../identity/email';
import { dropRiderPhotos } from '../media/rider-photos';

/**
 * "Join Tayarak" for shops and Riders (Phase 6). Anyone may send a request from the public /join page; staff of the
 * region call back and record what happened. No identity documents, no account is made here: an accepted shop or
 * Rider gets an account from /accounts as today. A request with a `userId` came from the Rider app, where the person
 * already made the account (identity/email-accounts.ts): accepting it opens their offers, declining it closes it. Closed requests are purged after RETENTION_JOIN_REQUESTS_DAYS (D7).
 * The same answer whether or not the phone has asked before, so the form tells nobody who applied. The same form sent
 * again while the first one waits is one request: on a weak line people send it again when the answer does not come. It
 * counts towards the limits like any other, so that no answer depends on what is waiting here.
 */
const perAddress = new AttemptLimit('join:address', 5, 'Too many requests from here; try again later', 429, 3600);
const perPhone = new AttemptLimit('join:phone', 5, 'This number has sent enough requests today', 429, 86_400);
const statuses = ['NEW', 'CONTACTED', 'ACCEPTED', 'DECLINED'];
const optional = (value: unknown, name: string, max: number) => value === undefined || value === null || (typeof value === 'string' && !value.trim()) ? null : text(value, name, max);
/**
 * Egyptian mobiles as people write them (01…, 201…, +20…, 0020…, Arabic digits) into +20…; other countries only with a +.
 * The 0 kept after the country code (+20 010…) goes: stored as typed, it never matched the 010… of the next sign-in.
 */
export function joinPhone(raw: unknown): string {
  const value = plainPhone(text(raw, 'phone', 20)), phone = egyptianMobile(value) ?? value;
  if (!/^\+[1-9]\d{7,14}$/.test(phone)) throw new BadRequestException('Write a mobile number like 01012345678');
  return phone;
}

@Injectable()
export class JoinRequests {
  constructor(private readonly db: PrismaService) {}

  /** The regions people may choose on the public page: names only. */
  regions() { return this.db.region.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } }); }

  async submit(body: unknown, ip: string) {
    const input = object(body, ['kind', 'regionId', 'name', 'phone', 'detail', 'note', 'website']);
    // A field people never see: a form that fills it is a robot, and is answered as if it worked.
    if (input.website) return { received: true };
    if (input.kind !== 'SHOP' && input.kind !== 'RIDER') throw new BadRequestException('kind must be SHOP or RIDER');
    const regionId = text(input.regionId, 'regionId', 64), name = text(input.name, 'name', 80), phone = joinPhone(input.phone);
    const detail = optional(input.detail, 'detail', 120), note = optional(input.note, 'note', 500);
    const request = { kind: input.kind, regionId, name, phone, detail, note };
    await perAddress.hit(this.db, ip);
    await perPhone.hit(this.db, phone);
    if (!await this.db.region.findFirst({ where: { id: regionId, isActive: true }, select: { id: true } })) throw new NotFoundException();
    const waiting = await this.db.joinRequest.findFirst({ where: { ...request, status: 'NEW', userId: null }, select: { id: true } });
    if (!waiting) await this.db.joinRequest.create({ data: request });
    return { received: true };
  }

  private async staff(user: Principal, regionId: string) {
    if (!['ADMIN', 'SUPER_ADMIN', 'SUPPORT'].includes(user.role)) throw new ForbiddenException();
    if (!await this.db.user.findFirst({ where: { id: user.id, role: user.role, isActive: true } })) throw new ForbiddenException();
    if (user.role !== 'SUPER_ADMIN' && !await this.db.regionMembership.findFirst({ where: { userId: user.id, regionId } })) throw new NotFoundException();
  }

  async list(user: Principal, query: unknown) {
    const input = object(query ?? {}, ['regionId', 'status']), regionId = text(input.regionId, 'regionId', 64);
    const status = input.status === undefined ? undefined : text(input.status, 'status', 12);
    if (status && !statuses.includes(status)) throw new BadRequestException('Invalid status');
    await this.staff(user, regionId);
    return this.db.joinRequest.findMany({ where: { regionId, ...(status ? { status } : { status: { in: ['NEW', 'CONTACTED'] } }) }, orderBy: { createdAt: 'asc' }, take: 200,
      select: { id: true, kind: true, name: true, phone: true, detail: true, note: true, status: true, staffNote: true, createdAt: true, updatedAt: true, email: true, userId: true, user: { select: { email: true } } } })
      // `emailConfirmed`: a code or Google proved it. Otherwise it is only what the person typed, for staff to check on the call.
      .then(rows => rows.map(({ userId, user, ...row }) => ({ ...row, hasAccount: !!userId, emailConfirmed: !!user?.email })));
  }

  async update(user: Principal, rawId: string, body: unknown) {
    const id = text(rawId, 'id', 64), input = object(body, ['status', 'staffNote']), status = text(input.status, 'status', 12), staffNote = optional(input.staffNote, 'staffNote', 500);
    if (!statuses.includes(status) || status === 'NEW') throw new BadRequestException('Invalid status');
    const row = await this.db.joinRequest.findUnique({ where: { id }, select: { regionId: true, status: true, userId: true } });
    if (!row) throw new NotFoundException();
    await this.staff(user, row.regionId);
    if (['ACCEPTED', 'DECLINED'].includes(row.status)) throw new ConflictException('This request is already closed');
    if (row.userId && status !== 'CONTACTED') return this.decideRider(user, id, row.userId, status === 'ACCEPTED', staffNote);
    const updated = await this.db.joinRequest.update({ where: { id }, data: { status, staffNote, decidedById: user.id }, select: { id: true, status: true, staffNote: true } });
    await this.db.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: `JOIN_REQUEST_${status}`, entityKind: 'JoinRequest', entityId: id } });
    return updated;
  }

  /** A Rider who made their own account. Only an administrator lets somebody carry cash and goods. */
  private async decideRider(user: Principal, id: string, userId: string, accepted: boolean, staffNote: string | null) {
    if (user.role === 'SUPPORT') throw new ForbiddenException('An administrator decides about a Rider account');
    const status = accepted ? 'ACCEPTED' : 'DECLINED';
    const { mailTo, ...answer } = await this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "JoinRequest" WHERE id = ${id} FOR UPDATE`;
      const row = await tx.joinRequest.findUniqueOrThrow({ where: { id }, select: { status: true, email: true } });
      if (['ACCEPTED', 'DECLINED'].includes(row.status)) throw new ConflictException('This request is already closed');
      const rider = await tx.rider.findFirst({ where: { userId, user: { isActive: true } }, include: { user: { select: { email: true } } } });
      if (!rider) throw new ConflictException('This account is closed');
      // An email typed at sign-up goes on the account now, for «نسيت كلمة المرور»: staff checked it on the call. One that
      // another Rider or shop account already has is left out, and the answer says so.
      const typed = rider.user.email ? null : row.email, emailTaken = accepted && !!typed && (await accountsAt(tx, typed, onSide('RIDER'))).length > 0;
      if (accepted && typed && !emailTaken) await tx.user.update({ where: { id: userId }, data: { email: typed, version: { increment: 1 } } });
      if (accepted) {
        // The region's limits for this vehicle, until staff set the Rider's own on the Riders page.
        const policy = await tx.vehiclePolicy.findUnique({ where: { regionId_vehicleType: { regionId: rider.regionId, vehicleType: rider.vehicleType } } });
        if (!policy) throw new ConflictException('This vehicle is not set up in the region yet');
        await tx.rider.update({ where: { id: rider.id }, data: { status: 'ACTIVE', capacityWeightGrams: rider.capacityWeightGrams ?? policy.maxWeightGrams, capacityVolumeCm3: rider.capacityVolumeCm3 ?? policy.maxVolumeCm3, cashLimitPiasters: rider.cashLimitPiasters ?? policy.maxCashPiasters, ...(rider.cargoClasses.length ? {} : { cargoClasses: policy.cargoClasses }), operationVersion: { increment: 1 } } });
      } else {
        // The phone was never proved to be theirs, so it must not stay taken: it and the email are free again.
        await tx.rider.update({ where: { id: rider.id }, data: { status: 'INACTIVE', online: false, operationVersion: { increment: 1 } } });
        await dropRiderPhotos(tx, rider.id, user.id, 'Sign-up declined');
        await tx.authSession.deleteMany({ where: { userId } });
        await tx.deviceToken.deleteMany({ where: { userId } });
        await tx.user.update({ where: { id: userId }, data: { phone: `declined:${userId}`, email: null, googleSub: null, isActive: false, version: { increment: 1 } } });
      }
      const updated = await tx.joinRequest.update({ where: { id }, data: { status, staffNote, decidedById: user.id }, select: { id: true, status: true, staffNote: true } });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: `JOIN_REQUEST_${status}`, entityKind: 'JoinRequest', entityId: id, detailJson: { riderUserId: userId } } });
      // Nobody is told «no» at an address that was never theirs.
      return { ...updated, ...(emailTaken ? { emailTaken } : {}), mailTo: rider.user.email ?? (accepted && !emailTaken ? typed : null) };
    });
    if (mailTo) void tryEmail(accepted ? { to: mailTo, subject: 'حسابك في طيارك اتفعّل', text: 'أهلاً بيك يا كابتن. الإدارة وافقت على حسابك، وتقدر تفتح التطبيق وتشغّل «الاستقبال».' } : { to: mailTo, subject: 'طلبك في طيارك', text: 'شكرًا إنك قدّمت. مش هنقدر نكمّل طلبك دلوقتي، والحساب اتقفل. تقدر تقدّم تاني بنفس الإيميل.' });
    return answer;
  }
}

@Controller('api')
class JoinRequestController {
  constructor(private readonly join: JoinRequests) {}
  @Public() @Get('join/regions') @Header('Cache-Control', 'no-store') regions() { return this.join.regions(); }
  @Public() @Post('join') @Header('Cache-Control', 'no-store') submit(@Body() b: unknown, @Req() r: AuthRequest) { return this.join.submit(b, r.ip ?? 'unknown'); }
  @Get('admin/join-requests') @Header('Cache-Control', 'no-store') list(@Req() r: AuthRequest, @Query() q: unknown) { return this.join.list(r.principal, q); }
  @Patch('admin/join-requests/:id') @Header('Cache-Control', 'no-store') update(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.join.update(r.principal, id, b); }
}

@Module({ controllers: [JoinRequestController], providers: [JoinRequests] })
export class JoinRequestModule {}
