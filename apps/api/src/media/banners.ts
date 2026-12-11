import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, Injectable, NotFoundException, Param, Post, Query, Req, Res } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, Principal, Public } from '../identity/identity';
import { regionAdmin } from '../logistics/controls';
import { Mutations } from '../management/mutations';
import { requestOrigin } from '../request-context';
import { object, text } from '../validation';
import { activeBranch, customer } from '../commerce/access';
import { hoursInclude, withOpen } from '../commerce/hours';
import { cleanJpeg } from '../commerce/jpeg';
import { bannerImageKey, PictureSize, shopPictures, shownShopImages } from './links';
import { publicObjectUrl } from './media-config';
import { MediaService, smallCopy } from './media';
import { picture, readPicture, send, sizeOf } from './upload';

type Db = Prisma.TransactionClient;
/** At most this many banners are up at once in a region: the home shows them in turn, and more would never be seen. */
export const maxBanners = 10;
const staffView = { id: true, title: true, branchId: true, sortOrder: true, startsAt: true, endsAt: true, width: true, height: true, storedAt: true, createdAt: true, branch: { select: { label: true, vendor: { select: { name: true } } } } } as const;

export function bannerLinks(banner: { id: string; storedAt: Date | null }) {
  const link = (size: PictureSize) => (banner.storedAt ? publicObjectUrl(bannerImageKey(banner.id, size)) : null) ?? `banner-images/${encodeURIComponent(banner.id)}${size === 'small' ? '?size=small' : ''}`;
  return { imageUrl: link('full'), thumbUrl: link('small') };
}
const moment = (value: unknown, name: string) => {
  if (value === undefined || value === '') return null;
  const at = new Date(text(value, name, 40));
  if (Number.isNaN(at.getTime())) throw new BadRequestException(`${name} must be a date and time`);
  return at;
};

/**
 * Banners at the top of the customer home (docs/production/MEDIA.md). Staff of a region make them, so there is no
 * review: the picture is cleaned like every picture, gets its small copy at once, and goes to the bucket in `r2` mode.
 * A banner is shown from `startsAt` to `endsAt` (each optional) and, if it names a shop, only while customers can
 * order from that shop. Taking one down keeps who, when and why, and drops the picture.
 */
@Injectable()
export class Banners {
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations, private readonly media: MediaService) {}
  private audit(tx: Db, user: Principal, action: string, bannerId: string, detail: Prisma.InputJsonObject) { return tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action, entityKind: 'HomeBanner', entityId: bannerId, detailJson: detail } }); }

  /** The picture is the body; the rest comes in the query string, since the body is not JSON. */
  async create(user: Principal, regionId: string, query: unknown, key: unknown, request: Parameters<typeof readPicture>[0]) {
    const region = text(regionId, 'regionId', 64), input = object(query, ['title', 'branchId', 'sortOrder', 'startsAt', 'endsAt']);
    const title = text(input.title, 'title', 60).trim(), branchId = input.branchId ? text(input.branchId, 'branchId', 64) : null;
    if (title.length < 2) throw new BadRequestException('Give the banner a title of 2 to 60 characters');
    const sortOrder = input.sortOrder === undefined ? 0 : Number(input.sortOrder);
    if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 99) throw new BadRequestException('sortOrder must be 0 to 99');
    const startsAt = moment(input.startsAt, 'startsAt'), endsAt = moment(input.endsAt, 'endsAt');
    if (startsAt && endsAt && startsAt >= endsAt) throw new BadRequestException('endsAt must come after startsAt');
    if (endsAt && endsAt <= new Date()) throw new BadRequestException('endsAt has already passed');
    await regionAdmin(this.db, user, region);
    const shot = cleanJpeg(await readPicture(request));
    if (shot.width < shot.height * 1.5 || shot.width > shot.height * 4) throw new BadRequestException('A banner must be wide: 1.5 to 4 times its height');
    const sha256 = createHash('sha256').update(shot.bytes).digest('hex'), small = smallCopy(shot.bytes);
    const result = await this.mutations.run(user, key, `region:${region}:banner`, { sha256, title, branchId, sortOrder, startsAt, endsAt }, async tx => {
      await regionAdmin(tx, user, region);
      await tx.$queryRaw`SELECT id FROM "Region" WHERE id=${region} FOR UPDATE`;
      if (branchId && !await tx.vendorBranch.count({ where: { id: branchId, regionId: region, vendor: { category: { not: 'PHARMACY' } } } })) throw new NotFoundException('No such shop in this region');
      if (await tx.homeBanner.count({ where: { regionId: region, status: 'APPROVED', OR: [{ endsAt: null }, { endsAt: { gt: new Date() } }] } }) >= maxBanners) throw new ConflictException(`A region shows at most ${maxBanners} banners; take one down first`);
      const row = await tx.homeBanner.create({ data: { regionId: region, title, branchId, sortOrder, startsAt, endsAt, bytes: new Uint8Array(shot.bytes), smallBytes: new Uint8Array(small), width: shot.width, height: shot.height, sha256, createdById: user.id }, select: staffView });
      await this.audit(tx, user, 'BANNER_CREATED', row.id, { regionId: region, title, branchId });
      return this.staffRow(row);
    });
    this.media.nudge(); return result;
  }

  async remove(user: Principal, rawId: string, key: unknown, body: unknown) {
    const id = text(rawId, 'bannerId', 64), reason = text(object(body, ['reason']).reason, 'reason', 500);
    const banner = await this.db.homeBanner.findUnique({ where: { id }, select: { regionId: true } });
    if (!banner) throw new NotFoundException();
    await regionAdmin(this.db, user, banner.regionId);
    const result = await this.mutations.run(user, key, `banner:${id}:remove`, body, async tx => {
      await regionAdmin(tx, user, banner.regionId);
      const { count } = await tx.homeBanner.updateMany({ where: { id, status: 'APPROVED' }, data: { status: 'REMOVED', bytes: null, smallBytes: null, removedById: user.id, removedAt: new Date(), removeReason: reason } });
      if (!count) throw new ConflictException('The banner is already down');
      await this.audit(tx, user, 'BANNER_REMOVED', id, { regionId: banner.regionId, reason });
      return { id, removed: true };
    });
    this.media.nudge(); return result;
  }

  private staffRow({ branch, storedAt, ...row }: Prisma.HomeBannerGetPayload<{ select: typeof staffView }>) {
    const now = new Date(), live = (!row.startsAt || row.startsAt <= now) && (!row.endsAt || row.endsAt > now);
    return { ...row, ...bannerLinks({ id: row.id, storedAt }), shopName: branch ? `${branch.vendor.name} – ${branch.label}` : null, live };
  }
  async staffList(user: Principal, regionId: string) {
    const region = text(regionId, 'regionId', 64);
    await regionAdmin(this.db, user, region);
    const rows = await this.db.homeBanner.findMany({ where: { regionId: region, status: 'APPROVED', OR: [{ endsAt: null }, { endsAt: { gt: new Date() } }] }, select: staffView, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
    return rows.map(row => this.staffRow(row));
  }

  /** What a customer sees now in a region, in order; a banner for a shop that cannot take orders is left out. */
  async shown(user: Principal, regionId: string) {
    customer(user);
    const region = text(regionId, 'regionId', 64), now = new Date();
    const rows = await this.db.homeBanner.findMany({
      where: { regionId: region, status: 'APPROVED', region: { isActive: true }, AND: [{ OR: [{ startsAt: null }, { startsAt: { lte: now } }] }, { OR: [{ endsAt: null }, { endsAt: { gt: now } }] }, { OR: [{ branchId: null }, { branch: activeBranch }] }] },
      select: { id: true, title: true, storedAt: true, branch: { select: { id: true, regionId: true, isActive: true, label: true, addressText: true, vendor: { select: { id: true, name: true, category: true, images: shownShopImages } }, ...hoursInclude } } },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }], take: maxBanners });
    return rows.map(({ id, title, storedAt, branch }) => {
      if (!branch) return { id, title, ...bannerLinks({ id, storedAt }), shop: null };
      const { isActive, vendor: { images, ...vendor }, ...shop } = withOpen(branch, now);
      return { id, title, ...bannerLinks({ id, storedAt }), shop: { ...shop, vendor: { ...vendor, ...shopPictures(images) } } };
    });
  }

  picture(rawId: string, size: PictureSize) {
    return this.db.homeBanner.findFirst({ where: { id: text(rawId, 'bannerId', 64), status: 'APPROVED' }, select: { id: true, bytes: true, smallBytes: true, storedAt: true } }).then(row => picture(bannerImageKey, row, size));
  }
}

@Controller('api')
export class BannerController {
  constructor(private readonly banners: Banners) {}
  @Post('admin/regions/:id/banners') create(@Req() r: AuthRequest & Parameters<typeof readPicture>[0], @Param('id') id: string, @Query() q: unknown) { return this.banners.create(r.principal, id, q, r.headers['idempotency-key'], r); }
  @Get('admin/regions/:id/banners') list(@Req() r: AuthRequest, @Param('id') id: string) { return this.banners.staffList(r.principal, id); }
  @Delete('banners/:id') @HttpCode(200) remove(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.banners.remove(r.principal, id, r.headers['idempotency-key'], b); }
  @Get('catalog/banners') shown(@Req() r: AuthRequest, @Query('regionId') regionId: unknown) { return this.banners.shown(r.principal, regionId as string); }
  // A banner's picture is public while it is up, like a poster; dates only decide whether the home shows it.
  @Public() @Get('banner-images/:id') async image(@Param('id') id: string, @Query() q: unknown, @Res() res: ServerResponse) { const shown = await this.banners.picture(id, sizeOf(q)); send(res, shown, 'redirect' in shown ? 'public, max-age=86400' : 'public, max-age=3600'); }
}
