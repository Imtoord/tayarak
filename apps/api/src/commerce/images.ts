import { BadRequestException, Body, ConflictException, Controller, Delete, Get, Header, HttpCode, Injectable, NotFoundException, Param, PayloadTooLargeException, Post, Query, Req, StreamableFile, UnsupportedMediaTypeException } from '@nestjs/common';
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
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations) {}
  private async product(db: Db, user: Principal, id: string) {
    const row = await db.product.findFirst({ where: { id, branch: branchScope(user) }, select: { id: true, branchId: true } });
    if (!row) throw new NotFoundException();
    return row;
  }
  private audit(tx: Db, user: Principal, action: string, productId: string, detail: Prisma.InputJsonObject) { return tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action, entityKind: 'Product', entityId: productId, detailJson: detail } }); }
  /** A picture that is no longer used keeps its record but not its content. */
  private retire(tx: Db, where: Prisma.ProductImageWhereInput, status: 'REJECTED' | 'REMOVED', extra: Prisma.ProductImageUncheckedUpdateManyInput = {}) { return tx.productImage.updateMany({ where, data: { status, bytes: null, ...extra } }); }

  async upload(user: Principal, productId: string, key: unknown, request: Parameters<typeof readPicture>[0]) {
    const id = text(productId, 'productId', 64);
    await this.product(this.db, user, id);
    const picture = cleanJpeg(await readPicture(request)), sha256 = createHash('sha256').update(picture.bytes).digest('hex'), direct = isAdmin(user);
    return this.mutations.run(user, key, `product:${id}:image`, { sha256 }, async tx => {
      const product = await this.product(tx, user, id);
      await managedBranch(tx, user, product.branchId);
      await tx.$queryRaw`SELECT id FROM "Product" WHERE id=${id} FOR UPDATE`;
      if (await tx.productImage.count({ where: { uploadedById: user.id, uploadedAt: { gt: new Date(Date.now() - 3600000) } } }) >= 100) throw new ConflictException('Too many pictures; try again in an hour');
      await this.retire(tx, { productId: id, status: 'PENDING' }, 'REMOVED');
      if (direct) await this.retire(tx, { productId: id, status: 'APPROVED' }, 'REMOVED');
      const row = await tx.productImage.create({ data: { productId: id, status: direct ? 'APPROVED' : 'PENDING', bytes: new Uint8Array(picture.bytes), width: picture.width, height: picture.height, sha256, uploadedById: user.id, ...(direct ? { reviewedById: user.id, reviewedAt: new Date() } : {}) }, select: imageView });
      await this.audit(tx, user, 'PRODUCT_IMAGE_UPLOADED', id, { imageId: row.id, reason: direct ? 'Approved on upload' : 'Waits for review' });
      return row;
    });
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
    return this.mutations.run(user, key, `image:${id}:review`, body, async tx => {
      const { productId } = await find(tx);
      await tx.$queryRaw`SELECT id FROM "Product" WHERE id=${productId} FOR UPDATE`;
      if ((await find(tx)).status !== 'PENDING') throw new ConflictException('This picture is no longer waiting');
      const reviewed = { reviewedById: user.id, reviewedAt: new Date(), reviewNote: reason };
      if (input.approve) { await this.retire(tx, { productId, status: 'APPROVED' }, 'REMOVED'); await tx.productImage.update({ where: { id }, data: { status: 'APPROVED', ...reviewed } }); } else await this.retire(tx, { id }, 'REJECTED', reviewed);
      await this.audit(tx, user, input.approve ? 'PRODUCT_IMAGE_APPROVED' : 'PRODUCT_IMAGE_REJECTED', productId, { imageId: id, reason });
      return tx.productImage.findUniqueOrThrow({ where: { id }, select: imageView });
    });
  }
  async remove(user: Principal, productId: string, key: unknown, body: unknown) {
    const id = text(productId, 'productId', 64), reason = text(object(body, ['reason']).reason, 'reason', 500);
    await this.product(this.db, user, id);
    return this.mutations.run(user, key, `product:${id}:image:remove`, body, async tx => {
      await this.product(tx, user, id); await tx.$queryRaw`SELECT id FROM "Product" WHERE id=${id} FOR UPDATE`;
      const { count } = await this.retire(tx, { productId: id, status: { in: ['PENDING', 'APPROVED'] } }, 'REMOVED');
      if (!count) throw new ConflictException('The product has no picture');
      await this.audit(tx, user, 'PRODUCT_IMAGE_REMOVED', id, { reason }); return { productId: id, removed: count };
    });
  }
  /** Only an approved picture of a product that customers may see. Everything else looks the same as missing. */
  async shown(rawId: string) {
    const row = await this.db.productImage.findFirst({ where: { id: text(rawId, 'imageId', 64), status: 'APPROVED', product: { isApproved: true, branch: { vendor: { category: { not: 'PHARMACY' } } } } }, select: { bytes: true } });
    if (!row?.bytes) throw new NotFoundException();
    return new StreamableFile(Buffer.from(row.bytes), { type: 'image/jpeg', length: row.bytes.length });
  }
  async preview(user: Principal, rawId: string) {
    const row = await this.db.productImage.findFirst({ where: { id: text(rawId, 'imageId', 64), product: { branch: branchScope(user) } }, select: { bytes: true } });
    if (!row?.bytes) throw new NotFoundException();
    return new StreamableFile(Buffer.from(row.bytes), { type: 'image/jpeg', length: row.bytes.length });
  }
  /** Everything in the region that waits for staff, oldest branch first, instead of opening every branch. */
  async waiting(user: Principal, regionId: string, after?: string) {
    await regionAdmin(this.db, user, regionId);
    const rows = await this.db.product.findMany({ where: { branch: { regionId }, OR: [{ isApproved: false }, { images: { some: { status: 'PENDING' } } }], ...(after ? { id: { gt: after } } : {}) },
      select: { ...productSelect, branch: { select: { label: true, vendor: { select: { name: true, category: true } } } } }, orderBy: { id: 'asc' }, take: pageSize + 1 });
    return { items: rows.slice(0, pageSize).map(({ branch, ...row }) => ({ ...productView(row), branchLabel: branch.label, vendorName: branch.vendor.name })), nextAfter: rows.length > pageSize ? rows[pageSize - 1].id : null };
  }
}
type ProductRow = Prisma.ProductGetPayload<{ select: typeof productSelect }>;
/** What shops and staff see: the public picture and the one that waits, or why the last one was refused. */
export function productView({ images, ...row }: ProductRow) {
  const of = (status: string) => images.find(image => image.status === status), last = images[0];
  return { ...row, imageId: of('APPROVED')?.id ?? null, pendingImageId: of('PENDING')?.id ?? null, imageRefusedBecause: last?.status === 'REJECTED' ? last.reviewNote : null };
}

@Controller('api')
export class ProductImageController {
  constructor(private readonly images: ProductImages) {}
  @Post('products/:id/image') upload(@Req() r: AuthRequest & Parameters<typeof readPicture>[0], @Param('id') id: string) { return this.images.upload(r.principal, id, r.headers['idempotency-key'], r); }
  @Delete('products/:id/image') @HttpCode(200) remove(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.images.remove(r.principal, id, r.headers['idempotency-key'], b); }
  @Post('product-images/:id/review') @HttpCode(200) review(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.images.review(r.principal, id, r.headers['idempotency-key'], b); }
  @Get('product-images/:id/preview') @Header('X-Content-Type-Options', 'nosniff') preview(@Req() r: AuthRequest, @Param('id') id: string) { return this.images.preview(r.principal, id); }
  // Public like the shop window, so the apps can load it as a plain picture. A removed picture leaves caches within an hour.
  @Public() @Get('product-images/:id') @Header('Cache-Control', 'public, max-age=3600') @Header('X-Content-Type-Options', 'nosniff') shown(@Param('id') id: string) { return this.images.shown(id); }
  @Get('admin/regions/:id/products-to-review') waiting(@Req() r: AuthRequest, @Param('id') id: string, @Query() q: unknown) { const { after } = object(q, ['after']); return this.images.waiting(r.principal, id, after === undefined ? undefined : text(after, 'after', 64)); }
}
