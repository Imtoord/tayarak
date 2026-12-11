import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, Injectable, NotFoundException, Param, PayloadTooLargeException, Post, Query, Req, Res, UnsupportedMediaTypeException } from '@nestjs/common';
import type { ServerResponse } from 'node:http';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, isAdmin, Principal, Public } from '../identity/identity';
import { regionAdmin } from '../logistics/controls';
import { Mutations } from '../management/mutations';
import { object, text } from '../validation';
import { branchScope, managedBranch, productSelect } from './access';
import { cleanJpeg, maxImageBytes } from './jpeg';
import { requestOrigin } from '../request-context';
import { PictureSize, productImageKey, productPicture } from '../media/links';
import { publicObjectUrl } from '../media/media-config';
import { MediaService, smallCopy } from '../media/media';

type Db = Prisma.TransactionClient;
const imageView = { id: true, status: true, width: true, height: true, uploadedAt: true, reviewNote: true } as const;
const pageSize = 30;

/** The JSON parser ignores pictures, so the body is still an unread stream here. */
async function readPicture(request: AsyncIterable<Buffer> & { headers: Record<string, string | string[] | undefined> }): Promise<Buffer> {
  if (request.headers['content-type'] !== 'image/jpeg') throw new UnsupportedMediaTypeException('Send one JPEG picture');
  const chunks: Buffer[] = []; let size = 0;
  for await (const chunk of request) { size += chunk.length; if (size > maxImageBytes) throw new PayloadTooLargeException('The picture is too large'); chunks.push(chunk); }
  return Buffer.concat(chunks);
}

@Injectable()
export class ProductImages {
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations, private readonly media: MediaService) {}
  private async product(db: Db, user: Principal, id: string) {
    const row = await db.product.findFirst({ where: { id, branch: branchScope(user) }, select: { id: true, branchId: true } });
    if (!row) throw new NotFoundException();
    return row;
  }
  private audit(tx: Db, user: Principal, action: string, productId: string, detail: Prisma.InputJsonObject) { return tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action, entityKind: 'Product', entityId: productId, detailJson: detail } }); }
  /** A picture that is no longer used keeps its record but not its content. */
  private retire(tx: Db, where: Prisma.ProductImageWhereInput, status: 'REJECTED' | 'REMOVED', extra: Prisma.ProductImageUncheckedUpdateManyInput = {}) { return tx.productImage.updateMany({ where, data: { status, bytes: null, smallBytes: null, ...extra } }); }

  async upload(user: Principal, productId: string, key: unknown, request: Parameters<typeof readPicture>[0]) {
    const id = text(productId, 'productId', 64);
    await this.product(this.db, user, id);
    const picture = cleanJpeg(await readPicture(request)), sha256 = createHash('sha256').update(picture.bytes).digest('hex'), direct = isAdmin(user);
    // Staff pictures are approved at once and get their small copy now; a shop's gets it when staff approve it.
    const small = direct ? smallCopy(picture.bytes) : null;
    const result = await this.mutations.run(user, key, `product:${id}:image`, { sha256 }, async tx => {
      const product = await this.product(tx, user, id);
      await managedBranch(tx, user, product.branchId);
      await tx.$queryRaw`SELECT id FROM "Product" WHERE id=${id} FOR UPDATE`;
      if (await tx.productImage.count({ where: { uploadedById: user.id, uploadedAt: { gt: new Date(Date.now() - 3600000) } } }) >= 100) throw new ConflictException('Too many pictures; try again in an hour');
      await this.retire(tx, { productId: id, status: 'PENDING' }, 'REMOVED');
      if (direct) await this.retire(tx, { productId: id, status: 'APPROVED' }, 'REMOVED');
      const row = await tx.productImage.create({ data: { productId: id, status: direct ? 'APPROVED' : 'PENDING', bytes: new Uint8Array(picture.bytes), ...(small ? { smallBytes: new Uint8Array(small) } : {}), width: picture.width, height: picture.height, sha256, uploadedById: user.id, ...(direct ? { reviewedById: user.id, reviewedAt: new Date() } : {}) }, select: imageView });
      await this.audit(tx, user, 'PRODUCT_IMAGE_UPLOADED', id, { imageId: row.id, reason: direct ? 'Approved on upload' : 'Waits for review' });
      return row;
    });
    this.media.nudge(); return result;
  }
  async review(user: Principal, rawId: string, key: unknown, body: unknown) {
    const id = text(rawId, 'imageId', 64), input = object(body, ['approve', 'reason']), reason = text(input.reason, 'reason', 500);
    if (typeof input.approve !== 'boolean') throw new BadRequestException('Invalid approve');
    const find = async (db: Db) => {
      const row = await db.productImage.findUnique({ where: { id }, select: { productId: true, status: true, product: { select: { branch: { select: { regionId: true } } } } } });
      if (!row) throw new NotFoundException();
      await regionAdmin(db, user, row.product.branch.regionId); return row;
    };
    await find(this.db);
    // The small copy is made outside the transaction; a picture's content never changes, so it stays right.
    const waiting = input.approve ? await this.db.productImage.findFirst({ where: { id, status: 'PENDING' }, select: { bytes: true } }) : null;
    const small = waiting?.bytes ? smallCopy(Buffer.from(waiting.bytes)) : null;
    const result = await this.mutations.run(user, key, `image:${id}:review`, body, async tx => {
      const { productId } = await find(tx);
      await tx.$queryRaw`SELECT id FROM "Product" WHERE id=${productId} FOR UPDATE`;
      if ((await find(tx)).status !== 'PENDING') throw new ConflictException('This picture is no longer waiting');
      const reviewed = { reviewedById: user.id, reviewedAt: new Date(), reviewNote: reason };
      if (input.approve) { await this.retire(tx, { productId, status: 'APPROVED' }, 'REMOVED'); await tx.productImage.update({ where: { id }, data: { status: 'APPROVED', ...(small ? { smallBytes: new Uint8Array(small) } : {}), ...reviewed } }); } else await this.retire(tx, { id }, 'REJECTED', reviewed);
      await this.audit(tx, user, input.approve ? 'PRODUCT_IMAGE_APPROVED' : 'PRODUCT_IMAGE_REJECTED', productId, { imageId: id, reason });
      return tx.productImage.findUniqueOrThrow({ where: { id }, select: imageView });
    });
    this.media.nudge(); return result;
  }
  async remove(user: Principal, productId: string, key: unknown, body: unknown) {
    const id = text(productId, 'productId', 64), reason = text(object(body, ['reason']).reason, 'reason', 500);
    await this.product(this.db, user, id);
    const result = await this.mutations.run(user, key, `product:${id}:image:remove`, body, async tx => {
      await this.product(tx, user, id); await tx.$queryRaw`SELECT id FROM "Product" WHERE id=${id} FOR UPDATE`;
      const { count } = await this.retire(tx, { productId: id, status: { in: ['PENDING', 'APPROVED'] } }, 'REMOVED');
      if (!count) throw new ConflictException('The product has no picture');
      await this.audit(tx, user, 'PRODUCT_IMAGE_REMOVED', id, { reason }); return { productId: id, removed: count };
    });
    this.media.nudge(); return result;
  }
  /**
   * Only an approved picture of a product that customers may see. Everything else looks the same as missing.
   * A picture already in the bucket answers with a redirect to its public address.
   */
  async shown(rawId: string, size: PictureSize): Promise<Picture> {
    const row = await this.db.productImage.findFirst({ where: { id: text(rawId, 'imageId', 64), status: 'APPROVED', product: { isApproved: true, branch: { vendor: { category: { not: 'PHARMACY' } } } } }, select: { id: true, bytes: true, smallBytes: true, storedAt: true } });
    return picture(row, size);
  }
  async preview(user: Principal, rawId: string, size: PictureSize): Promise<Picture> {
    const row = await this.db.productImage.findFirst({ where: { id: text(rawId, 'imageId', 64), product: { branch: branchScope(user) } }, select: { id: true, bytes: true, smallBytes: true, storedAt: true } });
    return picture(row, size);
  }
  /** Everything in the region that waits for staff, oldest branch first, instead of opening every branch. */
  async waiting(user: Principal, regionId: string, after?: string) {
    await regionAdmin(this.db, user, regionId);
    const rows = await this.db.product.findMany({ where: { branch: { regionId }, OR: [{ isApproved: false }, { images: { some: { status: 'PENDING' } } }], ...(after ? { id: { gt: after } } : {}) },
      select: { ...productSelect, branch: { select: { label: true, vendor: { select: { name: true, category: true } } } } }, orderBy: { id: 'asc' }, take: pageSize + 1 });
    return { items: rows.slice(0, pageSize).map(({ branch, ...row }) => ({ ...productView(row), branchLabel: branch.label, vendorName: branch.vendor.name })), nextAfter: rows.length > pageSize ? rows[pageSize - 1].id : null };
  }
}
type Picture = { bytes: Buffer } | { redirect: string };
function picture(row: { id: string; bytes: Uint8Array | null; smallBytes: Uint8Array | null; storedAt: Date | null } | null, size: PictureSize): Picture {
  const bytes = size === 'small' ? row?.smallBytes ?? row?.bytes : row?.bytes;
  if (bytes) return { bytes: Buffer.from(bytes) };
  const url = row?.storedAt ? publicObjectUrl(productImageKey(row.id, size)) : null;
  if (url) return { redirect: url };
  throw new NotFoundException();
}
function send(res: ServerResponse, shown: Picture, cache: string) {
  res.setHeader('Cache-Control', cache);
  if ('redirect' in shown) { res.statusCode = 302; res.setHeader('Location', shown.redirect); res.setHeader('Content-Length', '0'); return res.end(); }
  res.setHeader('Content-Type', 'image/jpeg'); res.setHeader('Content-Length', String(shown.bytes.length)); res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(shown.bytes);
}
const sizeOf = (query: unknown): PictureSize => { const { size } = object(query ?? {}, ['size']); if (size === undefined || size === 'full') return 'full'; if (size === 'small') return 'small'; throw new BadRequestException('size must be full or small'); };
type ProductRow = Prisma.ProductGetPayload<{ select: typeof productSelect }>;
/** What shops and staff see: the public picture and the one that waits, or why the last one was refused. */
export function productView({ images, ...row }: ProductRow) {
  const of = (status: string) => images.find(image => image.status === status), last = images[0];
  return { ...row, ...productPicture(of('APPROVED')), pendingImageId: of('PENDING')?.id ?? null, imageRefusedBecause: last?.status === 'REJECTED' ? last.reviewNote : null };
}

@Controller('api')
export class ProductImageController {
  constructor(private readonly images: ProductImages) {}
  @Post('products/:id/image') upload(@Req() r: AuthRequest & Parameters<typeof readPicture>[0], @Param('id') id: string) { return this.images.upload(r.principal, id, r.headers['idempotency-key'], r); }
  @Delete('products/:id/image') @HttpCode(200) remove(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.images.remove(r.principal, id, r.headers['idempotency-key'], b); }
  @Post('product-images/:id/review') @HttpCode(200) review(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.images.review(r.principal, id, r.headers['idempotency-key'], b); }
  @Get('product-images/:id/preview') async preview(@Req() r: AuthRequest, @Param('id') id: string, @Query() q: unknown, @Res() res: ServerResponse) { send(res, await this.images.preview(r.principal, id, sizeOf(q)), 'no-store'); }
  // Public like the shop window, so the apps can load it as a plain picture. A removed picture leaves caches within an hour.
  // A redirect to the bucket may be kept a day; the bucket address itself never changes content.
  @Public() @Get('product-images/:id') async shown(@Param('id') id: string, @Query() q: unknown, @Res() res: ServerResponse) { const shown = await this.images.shown(id, sizeOf(q)); send(res, shown, 'redirect' in shown ? 'public, max-age=86400' : 'public, max-age=3600'); }
  @Get('admin/regions/:id/products-to-review') waiting(@Req() r: AuthRequest, @Param('id') id: string, @Query() q: unknown) { const { after } = object(q, ['after']); return this.images.waiting(r.principal, id, after === undefined ? undefined : text(after, 'after', 64)); }
}
