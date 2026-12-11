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

/**
 * A Rider's photo (docs/production/MEDIA.md), so that the customer knows who is coming to the door.
 *
 * Staff of the Rider's region take it at onboarding, when they also check the Rider's identity in person, so there
 * is no review step. It is personal data and stays private: in PostgreSQL only, never in the bucket, never cached.
 * Who may see it: staff of the region, the Rider, and the customer of an order the Rider is carrying right now, under
 * the same rule as live tracking. Replacing or removing it keeps who, when and why, and drops the picture.
 */
@Injectable()
export class RiderPhotos {
  private readonly customerLimit = new AttemptLimit('rider-photo:customer', 60, 'Too many requests; retry later');
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations) {}
  private audit(tx: Db, user: Principal, action: string, riderId: string, detail: Prisma.InputJsonObject) { return tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action, entityKind: 'Logistics', entityId: riderId, detailJson: detail } }); }
  private async rider(db: Db, user: Principal, rawId: string) {
    const id = text(rawId, 'riderId', 64), rider = await db.rider.findUnique({ where: { id }, select: { id: true, regionId: true } });
    if (!rider) throw new NotFoundException();
    await regionAdmin(db, user, rider.regionId); return rider;
  }
  private retire(tx: Db, riderId: string, user: Principal, reason: string) { return tx.riderPhoto.updateMany({ where: { riderId, status: 'APPROVED' }, data: { status: 'REMOVED', bytes: null, removedById: user.id, removedAt: new Date(), removeReason: reason } }); }

  async take(user: Principal, rawId: string, key: unknown, request: Parameters<typeof readPicture>[0]) {
    const { id } = await this.rider(this.db, user, rawId), shot = cleanJpeg(await readPicture(request));
    if (shot.width < shot.height * 0.8 || shot.width > shot.height * 1.25) throw new BadRequestException('A Rider photo must be about square, the face in the middle');
    const sha256 = createHash('sha256').update(shot.bytes).digest('hex');
    return this.mutations.run(user, key, `rider:${id}:photo`, { sha256 }, async tx => {
      await this.rider(tx, user, id);
      await tx.$queryRaw`SELECT id FROM "Rider" WHERE id=${id} FOR UPDATE`;
      const replaced = (await this.retire(tx, id, user, 'Replaced by a new photo')).count;
      const row = await tx.riderPhoto.create({ data: { riderId: id, bytes: new Uint8Array(shot.bytes), width: shot.width, height: shot.height, sha256, takenById: user.id }, select: { id: true, width: true, height: true, takenAt: true } });
      await this.audit(tx, user, 'RIDER_PHOTO_TAKEN', id, { photoId: row.id, reason: replaced ? 'Replaced the previous photo' : 'First photo' });
      return row;
    });
  }

  async remove(user: Principal, rawId: string, key: unknown, body: unknown) {
    const { id } = await this.rider(this.db, user, rawId), reason = text(object(body, ['reason']).reason, 'reason', 500);
    return this.mutations.run(user, key, `rider:${id}:photo:remove`, body, async tx => {
      await this.rider(tx, user, id);
      if (!(await this.retire(tx, id, user, reason)).count) throw new ConflictException('The Rider has no photo');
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
  @Get('rider/photo') async own(@Req() r: AuthRequest, @Res() res: ServerResponse) { send(res, await this.photos.forRider(r.principal), privately); }
  @Get('orders/:id/rider-photo') async customer(@Req() r: AuthRequest, @Param('id') id: string, @Res() res: ServerResponse) { send(res, await this.photos.forCustomer(r.principal, id), privately); }
}
