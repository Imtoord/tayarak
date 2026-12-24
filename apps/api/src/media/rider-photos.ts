import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, Injectable, NotFoundException, Param, Post, Req, Res } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import { PrismaService } from '../database/prisma.service';
import { AttemptLimit, AuthRequest, Principal } from '../identity/identity';
import { regionAdmin, riderSelf } from '../logistics/controls';
import { Mutations } from '../management/mutations';
import { requestOrigin } from '../request-context';
import { object, text } from '../validation';
import { currentCustomer } from '../commerce/access';
import { cleanJpeg } from '../commerce/jpeg';
import { readPicture, send } from './upload';

type Db = Prisma.TransactionClient;
/** Order states in which a Rider carries the order, as in order tracking (logistics/order-tracking.ts). */
const carrying = ['CONFIRMED', 'PICKING_UP', 'OUT_FOR_DELIVERY'] as const;
const nothing = () => { throw new NotFoundException(); };

/** The reviewed states a Rider sees: the photo in use, the one waiting, and why the last one was refused. */
const ownRows = { where: { status: { in: ['PENDING', 'APPROVED', 'REJECTED'] as ('PENDING' | 'APPROVED' | 'REJECTED')[] } }, select: { id: true, status: true, takenAt: true, reviewNote: true }, orderBy: { takenAt: 'desc' as const } };

/** Takes a Rider's pictures down: who, when and why stay, the picture goes. Both of them, when the account is closed. */
export const dropRiderPhotos = (tx: Db, riderId: string, byId: string, reason: string, status: ('PENDING' | 'APPROVED')[] = ['PENDING', 'APPROVED']) => tx.riderPhoto.updateMany({ where: { riderId, status: { in: status } }, data: { status: 'REMOVED', bytes: null, removedById: byId, removedAt: new Date(), removeReason: reason } });

/**
 * A Rider's photo (docs/production/MEDIA.md), so that the customer knows who is coming to the door.
 *
 * Staff of the Rider's region take it at onboarding, when they also check the Rider's identity in person, so their
 * photo is in use at once. The Rider may also take one in the app; it waits for those staff, who compare it with the
 * Rider they know, and the photo in use stays until they approve it. A photo of somebody else never reaches a
 * customer. It is personal data and stays private: in PostgreSQL only, never in the bucket, never cached.
 * Who may see it: staff of the region, the Rider, and the customer of an order the Rider is carrying right now, under
 * the same rule as live tracking. Replacing, refusing or removing it keeps who, when and why, and drops the picture.
 */
@Injectable()
export class RiderPhotos {
  private readonly customerLimit = new AttemptLimit('rider-photo:customer', 60, 'Too many requests; retry later');
  private readonly submitLimit = new AttemptLimit('rider-photo:submit', 10, 'Too many photos; retry later', 429, 3600);
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations) {}
  private audit(tx: Db, user: Principal, action: string, riderId: string, detail: Prisma.InputJsonObject) { return tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action, entityKind: 'Logistics', entityId: riderId, detailJson: detail } }); }
  private async rider(db: Db, user: Principal, rawId: string) {
    const id = text(rawId, 'riderId', 64), rider = await db.rider.findUnique({ where: { id }, select: { id: true, regionId: true } });
    if (!rider) throw new NotFoundException();
    await regionAdmin(db, user, rider.regionId); return rider;
  }
  private retire(tx: Db, riderId: string, status: 'PENDING' | 'APPROVED', user: Principal, reason: string) { return dropRiderPhotos(tx, riderId, user.id, reason, [status]); }
  private async face(request: Parameters<typeof readPicture>[0]) {
    const shot = cleanJpeg(await readPicture(request));
    if (shot.width < shot.height * 0.8 || shot.width > shot.height * 1.25) throw new BadRequestException('A Rider photo must be about square, the face in the middle');
    return { ...shot, sha256: createHash('sha256').update(shot.bytes).digest('hex') };
  }
  private lock(tx: Db, riderId: string) { return tx.$queryRaw`SELECT id FROM "Rider" WHERE id=${riderId} FOR UPDATE`; }

  /** Staff, with the Rider in front of them: in use at once, and it settles any photo the Rider sent. */
  async take(user: Principal, rawId: string, key: unknown, request: Parameters<typeof readPicture>[0]) {
    const { id } = await this.rider(this.db, user, rawId), shot = await this.face(request);
    return this.mutations.run(user, key, `rider:${id}:photo`, { sha256: shot.sha256 }, async tx => {
      await this.rider(tx, user, id); await this.lock(tx, id);
      const replaced = (await this.retire(tx, id, 'APPROVED', user, 'Replaced by a new photo')).count;
      await this.retire(tx, id, 'PENDING', user, 'Staff took a photo in person');
      const row = await tx.riderPhoto.create({ data: { riderId: id, bytes: new Uint8Array(shot.bytes), width: shot.width, height: shot.height, sha256: shot.sha256, takenById: user.id }, select: { id: true, width: true, height: true, takenAt: true } });
      await this.audit(tx, user, 'RIDER_PHOTO_TAKEN', id, { photoId: row.id, reason: replaced ? 'Replaced the previous photo' : 'First photo' });
      return row;
    });
  }

  /** The Rider, in the app: waits for staff. A newer photo replaces one still waiting; the photo in use stays. */
  async submit(user: Principal, key: unknown, request: Parameters<typeof readPicture>[0]) {
    const { id } = await riderSelf(this.db, user);
    await this.submitLimit.hit(this.db, user.id);
    const shot = await this.face(request);
    return this.mutations.run(user, key, `rider:${id}:photo:submit`, { sha256: shot.sha256 }, async tx => {
      await riderSelf(tx, user); await this.lock(tx, id);
      const replaced = (await this.retire(tx, id, 'PENDING', user, 'Replaced by a newer photo')).count;
      const row = await tx.riderPhoto.create({ data: { riderId: id, status: 'PENDING', bytes: new Uint8Array(shot.bytes), width: shot.width, height: shot.height, sha256: shot.sha256, takenById: user.id }, select: { id: true, status: true, takenAt: true } });
      await this.audit(tx, user, 'RIDER_PHOTO_SUBMITTED', id, { photoId: row.id, reason: replaced ? 'Replaced a photo that was waiting' : 'Waits for review' });
      return row;
    });
  }

  /** What the Rider's own screen shows: whether a photo is in use, whether one waits, and why the last was refused. */
  async status(user: Principal) {
    const { id } = await riderSelf(this.db, user);
    const rows = await this.db.riderPhoto.findMany({ where: { riderId: id, ...ownRows.where }, select: ownRows.select, orderBy: ownRows.orderBy, take: 3 });
    const waiting = rows.find(row => row.status === 'PENDING'), last = rows[0];
    // Asked for on its own: the photo in use stays through any number of refusals, so it may be older than those rows.
    const inUse = await this.db.riderPhoto.count({ where: { riderId: id, status: 'APPROVED' } }) > 0;
    return { inUse, waitingSince: waiting?.takenAt ?? null, refusedBecause: last?.status === 'REJECTED' ? last.reviewNote : null };
  }

  /** Staff of the Rider's region approve a waiting photo, which replaces the one in use, or refuse it with a reason. */
  async review(user: Principal, rawId: string, key: unknown, body: unknown) {
    const id = text(rawId, 'photoId', 64), input = object(body, ['approve', 'reason']), reason = text(input.reason, 'reason', 500);
    if (typeof input.approve !== 'boolean') throw new BadRequestException('Invalid approve');
    const find = async (db: Db) => {
      const row = await db.riderPhoto.findUnique({ where: { id }, select: { riderId: true, status: true } });
      if (!row) throw new NotFoundException();
      await this.rider(db, user, row.riderId); return row;
    };
    await find(this.db);
    return this.mutations.run(user, key, `rider-photo:${id}:review`, body, async tx => {
      const { riderId } = await find(tx); await this.lock(tx, riderId);
      if ((await find(tx)).status !== 'PENDING') throw new ConflictException('This photo is no longer waiting');
      const reviewed = { reviewedById: user.id, reviewedAt: new Date(), reviewNote: reason };
      if (input.approve) {
        await this.retire(tx, riderId, 'APPROVED', user, 'Replaced by a reviewed photo');
        await tx.riderPhoto.update({ where: { id }, data: { status: 'APPROVED', ...reviewed } });
      } else await tx.riderPhoto.update({ where: { id }, data: { status: 'REJECTED', bytes: null, ...reviewed } });
      await this.audit(tx, user, input.approve ? 'RIDER_PHOTO_APPROVED' : 'RIDER_PHOTO_REJECTED', riderId, { photoId: id, reason });
      return tx.riderPhoto.findUniqueOrThrow({ where: { id }, select: { id: true, riderId: true, status: true, reviewedAt: true, reviewNote: true } });
    });
  }

  /** Photos Riders of the region sent that wait for staff, oldest first. */
  async waiting(user: Principal, regionId: string) {
    await regionAdmin(this.db, user, text(regionId, 'regionId', 64));
    const rows = await this.db.riderPhoto.findMany({ where: { status: 'PENDING', rider: { regionId } }, select: { id: true, takenAt: true, rider: { select: { id: true, user: { select: { displayName: true } }, photos: { where: { status: 'APPROVED' }, select: { id: true }, take: 1 } } } }, orderBy: { takenAt: 'asc' }, take: 50 });
    return rows.map(({ rider, ...row }) => ({ ...row, riderId: rider.id, riderName: rider.user.displayName, hasPhoto: rider.photos.length > 0 }));
  }

  async remove(user: Principal, rawId: string, key: unknown, body: unknown) {
    const { id } = await this.rider(this.db, user, rawId), reason = text(object(body, ['reason']).reason, 'reason', 500);
    return this.mutations.run(user, key, `rider:${id}:photo:remove`, body, async tx => {
      await this.rider(tx, user, id);
      if (!(await this.retire(tx, id, 'APPROVED', user, reason)).count) throw new ConflictException('The Rider has no photo');
      await this.audit(tx, user, 'RIDER_PHOTO_REMOVED', id, { reason });
      return { riderId: id, removed: true };
    });
  }

  private async bytes(riderId: string) {
    const row = await this.db.riderPhoto.findFirst({ where: { riderId, status: 'APPROVED' }, select: { bytes: true } });
    return row?.bytes ? { bytes: Buffer.from(row.bytes) } : nothing();
  }
  async forStaff(user: Principal, rawId: string) { return this.bytes((await this.rider(this.db, user, rawId)).id); }
  async forRider(user: Principal) { return this.bytes((await riderSelf(this.db, user)).id); }
  /** A waiting photo, for staff of the Rider's region to review. */
  async waitingForStaff(user: Principal, rawId: string) {
    const row = await this.db.riderPhoto.findFirst({ where: { id: text(rawId, 'photoId', 64), status: 'PENDING' }, select: { riderId: true, bytes: true } });
    if (!row?.bytes) return nothing();
    await this.rider(this.db, user, row.riderId); return { bytes: Buffer.from(row.bytes) };
  }
  /** The Rider's own waiting photo, so the app can show what staff will see. */
  async waitingForRider(user: Principal) {
    const row = await this.db.riderPhoto.findFirst({ where: { riderId: (await riderSelf(this.db, user)).id, status: 'PENDING' }, select: { bytes: true } });
    return row?.bytes ? { bytes: Buffer.from(row.bytes) } : nothing();
  }

  /** The photo of the Rider carrying [orderId] for its customer, only while live tracking would show that Rider. */
  async forCustomer(user: Principal, rawId: string) {
    await currentCustomer(this.db, user);
    await this.customerLimit.hit(this.db, user.id);
    const order = await this.db.order.findFirst({
      where: { id: text(rawId, 'orderId', 64), customerId: user.id, status: { in: [...carrying] }, cancellations: { none: { status: { in: ['REQUESTED', 'PROCESSING', 'DISPUTED'] } } }, dispatchAssignment: { active: true, route: { isFrozen: false, rider: { user: { isActive: true, role: 'RIDER' } } } } },
      select: { dispatchAssignment: { select: { route: { select: { riderId: true } } } } },
    });
    const riderId = order?.dispatchAssignment?.route.riderId;
    return riderId ? this.bytes(riderId) : nothing();
  }
}

/** Never kept by browsers or proxies: the answer depends on who asks and changes when the order moves on. */
const privately = 'private, no-store';
@Controller('api')
export class RiderPhotoController {
  constructor(private readonly photos: RiderPhotos) {}
  @Post('admin/riders/:id/photo') take(@Req() r: AuthRequest & Parameters<typeof readPicture>[0], @Param('id') id: string) { return this.photos.take(r.principal, id, r.headers['idempotency-key'], r); }
  @Delete('admin/riders/:id/photo') @HttpCode(200) remove(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.photos.remove(r.principal, id, r.headers['idempotency-key'], b); }
  @Get('admin/riders/:id/photo') async staff(@Req() r: AuthRequest, @Param('id') id: string, @Res() res: ServerResponse) { send(res, await this.photos.forStaff(r.principal, id), privately); }
  @Post('rider/photo') submit(@Req() r: AuthRequest & Parameters<typeof readPicture>[0]) { return this.photos.submit(r.principal, r.headers['idempotency-key'], r); }
  @Get('rider/photo/status') status(@Req() r: AuthRequest) { return this.photos.status(r.principal); }
  @Get('rider/photo/waiting') async ownWaiting(@Req() r: AuthRequest, @Res() res: ServerResponse) { send(res, await this.photos.waitingForRider(r.principal), privately); }
  @Get('admin/regions/:id/rider-photos-to-review') waiting(@Req() r: AuthRequest, @Param('id') id: string) { return this.photos.waiting(r.principal, id); }
  @Get('rider-photos/:id') async staffWaiting(@Req() r: AuthRequest, @Param('id') id: string, @Res() res: ServerResponse) { send(res, await this.photos.waitingForStaff(r.principal, id), privately); }
  @Post('rider-photos/:id/review') @HttpCode(200) review(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.photos.review(r.principal, id, r.headers['idempotency-key'], b); }
  @Get('rider/photo') async own(@Req() r: AuthRequest, @Res() res: ServerResponse) { send(res, await this.photos.forRider(r.principal), privately); }
  @Get('orders/:id/rider-photo') async customer(@Req() r: AuthRequest, @Param('id') id: string, @Res() res: ServerResponse) { send(res, await this.photos.forCustomer(r.principal, id), privately); }
}
