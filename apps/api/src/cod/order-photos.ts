import { ConflictException, Controller, Get, GoneException, Header, Injectable, Module, NotFoundException, Param, Post, Req, StreamableFile } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { branchScope, currentCustomer } from '../commerce/access';
import { cleanJpeg } from '../commerce/jpeg';
import { PrismaService } from '../database/prisma.service';
import { AttemptLimit, AuthRequest, Principal } from '../identity/identity';
import { riderSelf } from '../logistics/controls';
import { Mutations } from '../management/mutations';
import { readPicture } from '../media/upload';
import { requestOrigin } from '../request-context';
import { text } from '../validation';

/**
 * Evidence photos on a real shop order (docs/production/MEDIA.md): the Rider's of the goods at the customer's door, and
 * the customer's of goods they ask to send back. Optional, private and append-only, like parcel photos (parcels.ts).
 *
 * Who sees them: the customer of the order and staff of its region see all; the Rider sees their own delivery photos
 * while they may still add one; a shop sees only the photos of returns of its own part, never the customer's door.
 */
type Tx = Prisma.TransactionClient;
type Upload = AuthRequest & AsyncIterable<Buffer>;
export const orderPhotosPerStep = 3;
/** How long after the delivery the Rider may still add the photo: some hand over first and photograph after. */
const lateMinutes = 60;
export const orderPhotoSelect = { orderBy: [{ uploadedAt: 'asc' }, { id: 'asc' }], select: { id: true, uploadedAt: true, bytesDeletedAt: true } } satisfies Prisma.LiveReturnCase$photosArgs;
export const orderPhotoFacts = (rows: { id: string; uploadedAt: Date; bytesDeletedAt: Date | null }[]) => rows.map(row => ({ id: row.id, uploadedAt: row.uploadedAt, deletedAt: row.bytesDeletedAt }));
export const deliveryPhotos = { where: { stage: 'DELIVERY' }, ...orderPhotoSelect } satisfies Prisma.Order$photosArgs;

@Injectable()
export class OrderPhotoService {
  private readonly uploads = new AttemptLimit('order:photo', 30, 'Too many pictures; try again later', 429, 3600);
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations) {}

  /** The order this Rider is handing over now, or handed over within the last hour. */
  private async delivering(tx: Tx, user: Principal, orderId: string) {
    const rider = await riderSelf(tx, user);
    const order = await tx.order.findFirst({ where: { id: orderId, kind: 'STORE', ride: null, isSandbox: false, dispatchAssignment: { route: { riderId: rider.id } } },
      select: { status: true, updatedAt: true, dispatchAssignment: { select: { active: true } }, vendorOrders: { select: { status: true } }, cashLedgerEntries: { where: { kind: 'CUSTOMER_GOODS_COLLECTION', riderId: rider.id, reversedBy: null }, orderBy: { recordedAt: 'desc' }, take: 1, select: { recordedAt: true } } } });
    if (!order) throw new NotFoundException();
    const carrying = order.dispatchAssignment!.active && order.vendorOrders.some(v => v.status === 'PICKED_UP');
    const collected = order.cashLedgerEntries[0]?.recordedAt;
    if (!carrying && !(collected && collected.valueOf() > Date.now() - lateMinutes * 60_000)) throw new ConflictException('Delivery photos are taken with the goods, or within an hour of the delivery');
  }
  private async returning(tx: Tx, user: Principal, caseId: string) {
    await currentCustomer(tx, user);
    const row = await tx.liveReturnCase.findFirst({ where: { id: caseId, customerId: user.id }, select: { orderId: true, state: true } });
    if (!row) throw new NotFoundException();
    if (row.state !== 'REQUESTED') throw new ConflictException('Photos are added before support answers the return');
    return row.orderId;
  }
  private async add(tx: Tx, user: Principal, where: { orderId: string; stage: 'DELIVERY' | 'RETURN'; returnCaseId: string | null }, picture: ReturnType<typeof cleanJpeg>, sha256: string) {
    if (await tx.orderPhoto.count({ where }) >= orderPhotosPerStep) throw new ConflictException(`At most ${orderPhotosPerStep} photos`);
    const photo = await tx.orderPhoto.create({ data: { ...where, bytes: new Uint8Array(picture.bytes), width: picture.width, height: picture.height, sha256, uploadedById: user.id }, select: { id: true, uploadedAt: true, bytesDeletedAt: true } });
    await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'ORDER_PHOTO_ADDED', entityKind: 'Order', entityId: where.orderId, detailJson: { photoId: photo.id, stage: where.stage } } });
    return orderPhotoFacts([photo])[0];
  }
  private async receive(user: Principal, request: Upload) {
    await this.uploads.hit(this.db, user.id);
    const picture = cleanJpeg(await readPicture(request));
    return { picture, sha256: createHash('sha256').update(picture.bytes).digest('hex') };
  }

  async delivery(user: Principal, rawId: string, request: Upload) {
    const orderId = text(rawId, 'orderId', 64);
    await this.db.$transaction(tx => this.delivering(tx, user, orderId));
    const { picture, sha256 } = await this.receive(user, request);
    return this.mutations.run(user, request.headers['idempotency-key'], `live:order:${orderId}:photo`, { sha256 }, async tx => {
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
      await this.delivering(tx, user, orderId);
      return this.add(tx, user, { orderId, stage: 'DELIVERY', returnCaseId: null }, picture, sha256);
    });
  }
  async returned(user: Principal, rawId: string, request: Upload) {
    const caseId = text(rawId, 'caseId', 64), orderId = await this.db.$transaction(tx => this.returning(tx, user, caseId));
    const { picture, sha256 } = await this.receive(user, request);
    return this.mutations.run(user, request.headers['idempotency-key'], `live:return:${caseId}:photo`, { sha256 }, async tx => {
      await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${orderId} FOR UPDATE`;
      await this.returning(tx, user, caseId);
      return this.add(tx, user, { orderId, stage: 'RETURN', returnCaseId: caseId }, picture, sha256);
    });
  }

  async read(user: Principal, rawId: string) {
    const id = text(rawId, 'photoId', 64);
    const own: Prisma.OrderPhotoWhereInput | null =
      user.role === 'CUSTOMER' ? { order: { customerId: user.id } }
      : user.role === 'RIDER' ? { stage: 'DELIVERY', uploadedById: user.id, uploadedAt: { gt: new Date(Date.now() - 24 * 3600_000) } }
      : user.role === 'MERCHANT' ? { returnCase: { vendorOrder: { branch: branchScope(user) } } }
      : user.role === 'SUPER_ADMIN' ? {}
      : ['SUPPORT', 'ADMIN'].includes(user.role) ? { order: { region: { members: { some: { userId: user.id } } } } } : null;
    if (!own || !await this.db.user.findFirst({ where: { id: user.id, role: user.role, isActive: true }, select: { id: true } })) throw new NotFoundException();
    const photo = await this.db.orderPhoto.findFirst({ where: { AND: [{ id }, own] }, select: { bytes: true } });
    if (!photo) throw new NotFoundException();
    if (!photo.bytes) throw new GoneException('This photo was deleted when its keeping period ended');
    return new StreamableFile(Buffer.from(photo.bytes), { type: 'image/jpeg' });
  }
}

@Controller('api')
class OrderPhotoController {
  constructor(private readonly photos: OrderPhotoService) {}
  @Post('live/rider/orders/:id/photos') @Header('Cache-Control', 'no-store') delivery(@Req() r: Upload, @Param('id') id: string) { return this.photos.delivery(r.principal, id, r); }
  @Post('live/returns/:id/photos') @Header('Cache-Control', 'no-store') returned(@Req() r: Upload, @Param('id') id: string) { return this.photos.returned(r.principal, id, r); }
  @Get('order-photos/:id') @Header('Cache-Control', 'private, no-store') read(@Req() r: AuthRequest, @Param('id') id: string) { return this.photos.read(r.principal, id); }
}

@Module({ controllers: [OrderPhotoController], providers: [OrderPhotoService, Mutations] })
export class OrderPhotoModule {}
