import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, Injectable, NotFoundException, Param, Post, Query, Req, Res } from '@nestjs/common';
import { Prisma, ShopImageKind } from '@prisma/client';
import { createHash } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, isAdmin, Principal, Public } from '../identity/identity';
import { regionAdmin } from '../logistics/controls';
import { Mutations } from '../management/mutations';
import { requestOrigin } from '../request-context';
import { object, text } from '../validation';
import { branchScope } from '../commerce/access';
import { cleanJpeg } from '../commerce/jpeg';
import { shopImageKey, shopPicture } from './links';
import { MediaService, smallCopy } from './media';
import { picture, readPicture, send, sizeOf } from './upload';

type Db = Prisma.TransactionClient;
const view = { id: true, kind: true, status: true, width: true, height: true, uploadedAt: true, reviewNote: true } as const;
const kinds: Record<string, ShopImageKind> = { logo: 'LOGO', cover: 'COVER' };
const kindOf = (raw: string) => { const kind = kinds[raw]; if (!kind) throw new BadRequestException('kind must be logo or cover'); return kind; };
/** Wide enough for a banner and square enough for a logo; anything else would be cropped beyond recognition. */
function shapeFits(kind: ShopImageKind, width: number, height: number) {
  const ratio = width / height;
  return kind === 'LOGO' ? ratio >= 0.8 && ratio <= 1.25 : ratio >= 1.5 && ratio <= 4;
}

/**
 * A shop's logo and cover (docs/production/MEDIA.md). They follow the product picture rules: a picture
 * from a shop or from staff shows at once; a pharmacy's waits for an administrator of one of its regions; refused, removed and replaced
 * pictures keep no content; the media worker makes the small copy and moves approved ones to the bucket.
 */
/** The rows behind [shopImageState]: everything not removed, newest first. */
export const shopImageRows = { where: { status: { not: 'REMOVED' as const } }, select: { id: true, kind: true, status: true, reviewNote: true, storedAt: true }, orderBy: { uploadedAt: 'desc' as const } } satisfies Prisma.Vendor$imagesArgs;
/** What the shop and staff see of each kind: the shown picture, the one waiting, and why the last one was refused. */
export function shopImageState(rows: Prisma.ShopImageGetPayload<{ select: typeof shopImageRows.select }>[]) {
  const of = (kind: ShopImageKind) => {
    const mine = rows.filter(row => row.kind === kind), last = mine[0];
    return { shown: shopPicture(mine.find(row => row.status === 'APPROVED')), pendingImageId: mine.find(row => row.status === 'PENDING')?.id ?? null, refusedBecause: last?.status === 'REJECTED' ? last.reviewNote : null };
  };
  return { logo: of('LOGO'), cover: of('COVER') };
}

@Injectable()
export class ShopImages {
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations, private readonly media: MediaService) {}
  /** A vendor with a branch the user manages: the merchant's own shop, or a shop in the administrator's regions. */
  private async vendor(db: Db, user: Principal, id: string) {
    const branch = await db.vendorBranch.findFirst({ where: { AND: [{ vendorId: id }, branchScope(user)] }, select: { vendorId: true, regionId: true, vendor: { select: { category: true } } } });
    if (!branch) throw new NotFoundException();
    return branch;
  }
  private audit(tx: Db, user: Principal, action: string, vendorId: string, detail: Prisma.InputJsonObject) { return tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action, entityKind: 'Vendor', entityId: vendorId, detailJson: detail } }); }
  private retire(tx: Db, where: Prisma.ShopImageWhereInput, status: 'REJECTED' | 'REMOVED', extra: Prisma.ShopImageUncheckedUpdateManyInput = {}) { return tx.shopImage.updateMany({ where, data: { status, bytes: null, smallBytes: null, ...extra } }); }

  async upload(user: Principal, vendorId: string, rawKind: string, key: unknown, request: Parameters<typeof readPicture>[0]) {
    const id = text(vendorId, 'vendorId', 64), kind = kindOf(rawKind);
    const { vendor } = await this.vendor(this.db, user, id);
    const shot = cleanJpeg(await readPicture(request));
    if (!shapeFits(kind, shot.width, shot.height)) throw new BadRequestException(kind === 'LOGO' ? 'A logo must be about square' : 'A cover must be wide: 1.5 to 4 times its height');
    const sha256 = createHash('sha256').update(shot.bytes).digest('hex'), direct = isAdmin(user) || vendor.category !== 'PHARMACY', small = direct ? smallCopy(shot.bytes) : null;
    const result = await this.mutations.run(user, key, `vendor:${id}:image:${kind}`, { sha256 }, async tx => {
      await this.vendor(tx, user, id);
      await tx.$queryRaw`SELECT id FROM "Vendor" WHERE id=${id} FOR UPDATE`;
      if (await tx.shopImage.count({ where: { uploadedById: user.id, uploadedAt: { gt: new Date(Date.now() - 3600000) } } }) >= 30) throw new ConflictException('Too many pictures; try again in an hour');
      await this.retire(tx, { vendorId: id, kind, status: 'PENDING' }, 'REMOVED');
      if (direct) await this.retire(tx, { vendorId: id, kind, status: 'APPROVED' }, 'REMOVED');
      const row = await tx.shopImage.create({ data: { vendorId: id, kind, status: direct ? 'APPROVED' : 'PENDING', bytes: new Uint8Array(shot.bytes), ...(small ? { smallBytes: new Uint8Array(small) } : {}), width: shot.width, height: shot.height, sha256, uploadedById: user.id, ...(direct ? { reviewedById: user.id, reviewedAt: new Date() } : {}) }, select: view });
      await this.audit(tx, user, 'SHOP_IMAGE_UPLOADED', id, { imageId: row.id, kind, reason: direct ? isAdmin(user) ? 'Approved on upload' : 'Shown on upload' : 'Waits for review' });
      return row;
    });
    this.media.nudge(); return result;
  }

  async review(user: Principal, rawId: string, key: unknown, body: unknown) {
    const id = text(rawId, 'imageId', 64), input = object(body, ['approve', 'reason']), reason = text(input.reason, 'reason', 500);
    if (typeof input.approve !== 'boolean') throw new BadRequestException('Invalid approve');
    const find = async (db: Db) => {
      const row = await db.shopImage.findUnique({ where: { id }, select: { vendorId: true, kind: true, status: true } });
      if (!row) throw new NotFoundException();
      await regionAdmin(db, user, (await this.vendor(db, user, row.vendorId)).regionId); return row;
    };
    await find(this.db);
    const waiting = input.approve ? await this.db.shopImage.findFirst({ where: { id, status: 'PENDING' }, select: { bytes: true } }) : null;
    const small = waiting?.bytes ? smallCopy(Buffer.from(waiting.bytes)) : null;
    const result = await this.mutations.run(user, key, `shop-image:${id}:review`, body, async tx => {
      const { vendorId, kind } = await find(tx);
      await tx.$queryRaw`SELECT id FROM "Vendor" WHERE id=${vendorId} FOR UPDATE`;
      if ((await find(tx)).status !== 'PENDING') throw new ConflictException('This picture is no longer waiting');
      const reviewed = { reviewedById: user.id, reviewedAt: new Date(), reviewNote: reason };
      if (input.approve) { await this.retire(tx, { vendorId, kind, status: 'APPROVED' }, 'REMOVED'); await tx.shopImage.update({ where: { id }, data: { status: 'APPROVED', ...(small ? { smallBytes: new Uint8Array(small) } : {}), ...reviewed } }); } else await this.retire(tx, { id }, 'REJECTED', reviewed);
      await this.audit(tx, user, input.approve ? 'SHOP_IMAGE_APPROVED' : 'SHOP_IMAGE_REJECTED', vendorId, { imageId: id, kind, reason });
      return tx.shopImage.findUniqueOrThrow({ where: { id }, select: view });
    });
    this.media.nudge(); return result;
  }

  async remove(user: Principal, vendorId: string, rawKind: string, key: unknown, body: unknown) {
    const id = text(vendorId, 'vendorId', 64), kind = kindOf(rawKind), reason = text(object(body, ['reason']).reason, 'reason', 500);
    await this.vendor(this.db, user, id);
    const result = await this.mutations.run(user, key, `vendor:${id}:image:${kind}:remove`, body, async tx => {
      await this.vendor(tx, user, id); await tx.$queryRaw`SELECT id FROM "Vendor" WHERE id=${id} FOR UPDATE`;
      const { count } = await this.retire(tx, { vendorId: id, kind, status: { in: ['PENDING', 'APPROVED'] } }, 'REMOVED');
      if (!count) throw new ConflictException('The shop has no such picture');
      await this.audit(tx, user, 'SHOP_IMAGE_REMOVED', id, { kind, reason }); return { vendorId: id, kind, removed: count };
    });
    this.media.nudge(); return result;
  }

  /** The vendor's pictures as the shop and staff see them: shown, waiting, and why the last one was refused. */
  async state(user: Principal, vendorId: string) {
    const id = text(vendorId, 'vendorId', 64);
    await this.vendor(this.db, user, id);
    const rows = await this.db.shopImage.findMany({ where: { vendorId: id, ...shopImageRows.where }, select: shopImageRows.select, orderBy: shopImageRows.orderBy });
    return { vendorId: id, ...shopImageState(rows) };
  }

  /** Shop pictures that wait for staff in the region, oldest first. */
  async waiting(user: Principal, regionId: string) {
    await regionAdmin(this.db, user, regionId);
    const rows = await this.db.shopImage.findMany({ where: { status: 'PENDING', vendor: { branches: { some: { regionId } } } }, select: { id: true, kind: true, uploadedAt: true, width: true, height: true, vendor: { select: { id: true, name: true, category: true } } }, orderBy: { uploadedAt: 'asc' }, take: 50 });
    return rows.map(({ vendor, ...row }) => ({ ...row, vendorId: vendor.id, vendorName: vendor.name, category: vendor.category }));
  }

  /** Only an approved picture of an active shop that customers may see. Everything else looks the same as missing. */
  shown(rawId: string, size: 'full' | 'small') {
    return this.db.shopImage.findFirst({ where: { id: text(rawId, 'imageId', 64), status: 'APPROVED', vendor: { isActive: true, category: { not: 'PHARMACY' } } }, select: { id: true, bytes: true, smallBytes: true, storedAt: true } }).then(row => picture(shopImageKey, row, size));
  }
  preview(user: Principal, rawId: string, size: 'full' | 'small') {
    return this.db.shopImage.findFirst({ where: { id: text(rawId, 'imageId', 64), vendor: { branches: { some: branchScope(user) } } }, select: { id: true, bytes: true, smallBytes: true, storedAt: true } }).then(row => picture(shopImageKey, row, size));
  }
}

@Controller('api')
export class ShopImageController {
  constructor(private readonly images: ShopImages) {}
  @Post('vendors/:id/images/:kind') upload(@Req() r: AuthRequest & Parameters<typeof readPicture>[0], @Param('id') id: string, @Param('kind') kind: string) { return this.images.upload(r.principal, id, kind, r.headers['idempotency-key'], r); }
  @Delete('vendors/:id/images/:kind') @HttpCode(200) remove(@Req() r: AuthRequest, @Param('id') id: string, @Param('kind') kind: string, @Body() b: unknown) { return this.images.remove(r.principal, id, kind, r.headers['idempotency-key'], b); }
  @Get('vendors/:id/images') state(@Req() r: AuthRequest, @Param('id') id: string) { return this.images.state(r.principal, id); }
  @Post('shop-images/:id/review') @HttpCode(200) review(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.images.review(r.principal, id, r.headers['idempotency-key'], b); }
  @Get('admin/regions/:id/shop-images-to-review') waiting(@Req() r: AuthRequest, @Param('id') id: string) { return this.images.waiting(r.principal, id); }
  @Get('shop-images/:id/preview') async preview(@Req() r: AuthRequest, @Param('id') id: string, @Query() q: unknown, @Res() res: ServerResponse) { send(res, await this.images.preview(r.principal, id, sizeOf(q)), 'no-store'); }
  @Public() @Get('shop-images/:id') async shown(@Param('id') id: string, @Query() q: unknown, @Res() res: ServerResponse) { const shown = await this.images.shown(id, sizeOf(q)); send(res, shown, 'redirect' in shown ? 'public, max-age=86400' : 'public, max-age=3600'); }
}
