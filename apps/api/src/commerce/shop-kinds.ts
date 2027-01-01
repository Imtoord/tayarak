import { BadRequestException, Body, ConflictException, Controller, Delete, ForbiddenException, Get, HttpCode, Injectable, NotFoundException, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, isAdmin, Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { requestOrigin } from '../request-context';
import { integer, object, text } from '../validation';
import { activeBranch, branchScope, customer, managedBranch } from './access';

type Db = Prisma.TransactionClient;
/** Far more than a customer would read through; the list is one row of chips. */
export const maxShopKinds = 40;
/** At most this many products move to a section in one step. */
const maxMoved = 500;
/** The fixed kinds in tayarak_search_form, singular and plural: a second «صيدلية» would be a pharmacy without its rules. */
const fixedNames = ['مطعم', 'مطاعم', 'بقاله', 'سوبر ماركت', 'سوبرماركت', 'مخبز', 'مخابز', 'صيدليه', 'صيدليات', 'محل تاني', 'متنوع'];

export const kindSelect = { id: true, nameAr: true, nameEn: true, emoji: true } as const;

const name = (value: unknown, field: string) => {
  const result = text(value, field, 30);
  if (result.length < 2) throw new BadRequestException(`${field} must be 2 to 30 characters`);
  return result;
};
const emojiOf = (value: unknown) => {
  const result = text(value, 'emoji', 16);
  if (!/^\p{Extended_Pictographic}[\p{Extended_Pictographic}\p{Emoji_Modifier}\u200d\ufe0f]*$/u.test(result)) throw new BadRequestException('emoji must be one emoji');
  return result;
};
const sortOrderOf = (value: unknown) => {
  const result = value === undefined ? 0 : integer(value, 'sortOrder');
  if (result > 99) throw new BadRequestException('sortOrder must be 0 to 99');
  return result;
};
const kindData = (input: Record<string, unknown>) => ({ nameAr: name(input.nameAr, 'nameAr'), nameEn: name(input.nameEn, 'nameEn'), emoji: emojiOf(input.emoji), sortOrder: sortOrderOf(input.sortOrder) });
const optionalId = (value: unknown, field: string) => value === null ? null : text(value, field, 64);

/** The kind a shop is given, held until the shop is saved so that it cannot be taken down in between. */
export async function liveKind(tx: Db, id: string): Promise<string> {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "ShopKind" WHERE id=${id} AND "removedAt" IS NULL FOR SHARE`;
  if (!rows.length) throw new ConflictException('This kind of shop was taken down; refresh');
  return id;
}

/** The kinds a customer of the region can order from now; one without an orderable shop is left out. */
export const regionKinds = (db: Db, regionId: string) => db.shopKind.findMany({
  where: { removedAt: null, vendors: { some: { ...activeBranch.vendor, branches: { some: { regionId, isActive: true, region: { isActive: true }, products: { some: { isApproved: true, isAvailable: true, stockQuantity: { gt: 0 } } } } } } } },
  select: kindSelect, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }], take: maxShopKinds,
});

/**
 * «الأقسام والأنواع» in the portal (docs/production/SHOP_KINDS.md): the kinds of shop the staff add themselves, and the
 * sections of a shop's menu. Kinds belong to every region, so only a SUPER_ADMIN changes them; any admin gives one to a
 * shop they manage.
 */
@Injectable()
export class ShopKinds {
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations) {}
  private audit(tx: Db, user: Principal, action: string, entityKind: string, entityId: string, detail: Prisma.InputJsonObject) {
    return tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action, entityKind, entityId, detailJson: detail } });
  }
  private owner(user: Principal) { if (user.role !== 'SUPER_ADMIN') throw new ForbiddenException(); }
  /** One writer at a time, so the count and the name hold. */
  private turn(tx: Db) { return tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext('tayarak:shop-kinds'))`; }
  private async freeName(tx: Db, nameAr: string, except = '') {
    const [row] = await tx.$queryRaw<{ fixed: boolean; taken: boolean }[]>`SELECT tayarak_search_form(${nameAr}) = ANY(SELECT tayarak_search_form(n) FROM unnest(${fixedNames}::text[]) n) AS fixed,
      EXISTS (SELECT 1 FROM "ShopKind" WHERE "removedAt" IS NULL AND id<>${except} AND tayarak_search_form("nameAr")=tayarak_search_form(${nameAr})) AS taken`;
    if (row.fixed || row.taken) throw new ConflictException('There is already a kind of shop of this name');
  }

  async shown(user: Principal, query: unknown) {
    customer(user);
    return regionKinds(this.db, text(object(query, ['regionId']).regionId, 'regionId', 64));
  }
  async list(user: Principal) {
    if (!isAdmin(user)) throw new ForbiddenException();
    const rows = await this.db.shopKind.findMany({ where: { removedAt: null }, select: { ...kindSelect, sortOrder: true, version: true, _count: { select: { vendors: true } } }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] });
    return rows.map(({ _count, ...row }) => ({ ...row, shops: _count.vendors }));
  }
  async create(user: Principal, key: unknown, body: unknown) {
    this.owner(user);
    const data = kindData(object(body, ['nameAr', 'nameEn', 'emoji', 'sortOrder']));
    return this.mutations.run(user, key, 'shop-kind:create', body, async tx => {
      await this.turn(tx);
      if (await tx.shopKind.count({ where: { removedAt: null } }) >= maxShopKinds) throw new ConflictException(`At most ${maxShopKinds} kinds of shop; take one down first`);
      await this.freeName(tx, data.nameAr);
      const row = await tx.shopKind.create({ data: { ...data, createdById: user.id }, select: { ...kindSelect, sortOrder: true, version: true } });
      await this.audit(tx, user, 'SHOP_KIND_CREATED', 'ShopKind', row.id, data);
      return row;
    });
  }
  async update(user: Principal, rawId: string, key: unknown, body: unknown) {
    this.owner(user);
    const id = text(rawId, 'kindId', 64), input = object(body, ['nameAr', 'nameEn', 'emoji', 'sortOrder', 'expectedVersion']);
    const version = integer(input.expectedVersion, 'expectedVersion'), data = kindData(input);
    return this.mutations.run(user, key, `shop-kind:${id}:update`, body, async tx => {
      await this.turn(tx);
      await this.freeName(tx, data.nameAr, id);
      const { count } = await tx.shopKind.updateMany({ where: { id, version, removedAt: null }, data: { ...data, version: { increment: 1 } } });
      if (!count) { if (await tx.shopKind.count({ where: { id, removedAt: null } })) throw new ConflictException('The kind of shop changed; refresh'); throw new NotFoundException(); }
      await this.audit(tx, user, 'SHOP_KIND_UPDATED', 'ShopKind', id, { ...data, version: version + 1 });
      return { id, ...data, version: version + 1 };
    });
  }
  /** Its shops stay open and go back to «محل تاني»; the log keeps which ones. */
  async remove(user: Principal, rawId: string, key: unknown, body: unknown) {
    this.owner(user);
    const id = text(rawId, 'kindId', 64), reason = text(object(body, ['reason']).reason, 'reason', 500);
    return this.mutations.run(user, key, `shop-kind:${id}:remove`, body, async tx => {
      await this.turn(tx);
      const { count } = await tx.shopKind.updateMany({ where: { id, removedAt: null }, data: { removedAt: new Date(), removedById: user.id, removeReason: reason } });
      if (!count) throw new NotFoundException();
      const shops = (await tx.vendor.findMany({ where: { kindId: id }, select: { id: true } })).map(row => row.id);
      await tx.vendor.updateMany({ where: { kindId: id }, data: { kindId: null } });
      await this.audit(tx, user, 'SHOP_KIND_REMOVED', 'ShopKind', id, { reason, shops });
      return { id, removed: true, shops: shops.length };
    });
  }

  /** A shop outside the fixed kinds gets one of the added kinds, or none. */
  async setVendor(user: Principal, rawId: string, key: unknown, body: unknown) {
    if (!isAdmin(user)) throw new ForbiddenException();
    const id = text(rawId, 'vendorId', 64), input = object(body, ['kindId', 'expectedKindId', 'reason']);
    const kindId = optionalId(input.kindId, 'kindId'), expected = optionalId(input.expectedKindId, 'expectedKindId'), reason = text(input.reason, 'reason', 500);
    const where = { id, ...(user.role === 'SUPER_ADMIN' ? {} : { branches: { some: branchScope(user) } }) };
    if (!await this.db.vendor.findFirst({ where, select: { id: true } })) throw new NotFoundException();
    return this.mutations.run(user, key, `vendor:${id}:kind`, body, async tx => {
      // The kind before the shop, as in remove().
      if (kindId) await liveKind(tx, kindId);
      const [row] = await tx.$queryRaw<{ kindId: string | null; category: string }[]>`SELECT "kindId", category::text AS category FROM "Vendor" WHERE id=${id} FOR UPDATE`;
      if (!row || !await tx.vendor.findFirst({ where, select: { id: true } })) throw new NotFoundException();
      if (row.category !== 'OTHER') throw new ConflictException('Only a shop of another kind can change its kind');
      if (row.kindId !== expected) throw new ConflictException('The kind of this shop changed; refresh');
      await tx.vendor.update({ where: { id }, data: { kindId } });
      await this.audit(tx, user, 'VENDOR_KIND_SET', 'Vendor', id, { reason, from: row.kindId, to: kindId });
      return { id, kindId };
    });
  }

  /**
   * One step on a branch's menu sections. A section is a word on each product, so: `from` renames a whole section (or
   * joins it to another), `productIds` puts chosen products in one, and `name: null` leaves them without a section.
   * Staff only: a merchant's change of a section waits for review, and this would take the whole section off the menu.
   */
  async setSection(user: Principal, rawBranch: string, key: unknown, body: unknown) {
    if (!isAdmin(user)) throw new ForbiddenException();
    const branchId = text(rawBranch, 'branchId', 64), input = object(body, ['name', 'from', 'productIds', 'reason']);
    const to = input.name === null ? null : text(input.name, 'name', 60), reason = text(input.reason, 'reason', 500);
    if ((input.from === undefined) === (input.productIds === undefined)) throw new BadRequestException('Send from or productIds');
    const from = input.from === undefined ? null : text(input.from, 'from', 60);
    const ids = input.productIds === undefined ? null : input.productIds;
    if (ids !== null && (!Array.isArray(ids) || !ids.length || ids.length > maxMoved || new Set(ids).size !== ids.length)) throw new BadRequestException(`productIds must list 1 to ${maxMoved} products`);
    const chosen = ids === null ? null : (ids as unknown[]).map(id => text(id, 'productIds', 64));
    if (from !== null && from === to) throw new BadRequestException('No changes');
    await managedBranch(this.db, user, branchId);
    return this.mutations.run(user, key, `branch:${branchId}:section`, body, async tx => {
      await managedBranch(tx, user, branchId);
      const changed = await tx.$queryRaw<{ id: string }[]>`UPDATE "Product" SET section=${to}, version=version+1
        WHERE "branchId"=${branchId} AND ${chosen ? Prisma.sql`id = ANY(${chosen}::text[])` : Prisma.sql`btrim(section)=${from}`} RETURNING id`;
      if (chosen && changed.length !== chosen.length) throw new ConflictException('The products of this shop changed; refresh');
      if (!changed.length) throw new ConflictException('This section has no products now; refresh');
      // A home category that gathers the old word goes on gathering these products under the new one.
      if (from && to) await tx.$executeRaw`UPDATE "ProductCategory" c SET sections=array_append(c.sections, tayarak_search_form(btrim(${to}))), version=c.version+1
        FROM "VendorBranch" b WHERE b.id=${branchId} AND c."regionId"=b."regionId" AND c."removedAt" IS NULL AND cardinality(c.sections)<20 AND tayarak_search_form(btrim(${from}))=ANY(c.sections)
        AND NOT EXISTS (SELECT 1 FROM "ProductCategory" o WHERE o."regionId"=c."regionId" AND o."removedAt" IS NULL AND tayarak_search_form(btrim(${to}))=ANY(o.sections))`;
      await this.audit(tx, user, 'MENU_SECTION_SET', 'VendorBranch', branchId, { reason, from, to, products: changed.length });
      return { branchId, name: to, products: changed.length };
    });
  }
}

@Controller('api')
export class ShopKindsController {
  constructor(private readonly kinds: ShopKinds) {}
  @Get('catalog/shop-kinds') shown(@Req() r: AuthRequest, @Query() q: unknown) { return this.kinds.shown(r.principal, q); }
  @Get('admin/shop-kinds') list(@Req() r: AuthRequest) { return this.kinds.list(r.principal); }
  @Post('admin/shop-kinds') create(@Req() r: AuthRequest, @Body() b: unknown) { return this.kinds.create(r.principal, r.headers['idempotency-key'], b); }
  @Patch('admin/shop-kinds/:id') update(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.kinds.update(r.principal, id, r.headers['idempotency-key'], b); }
  @Delete('admin/shop-kinds/:id') @HttpCode(200) remove(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.kinds.remove(r.principal, id, r.headers['idempotency-key'], b); }
  @Patch('vendors/:id/kind') setVendor(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.kinds.setVendor(r.principal, id, r.headers['idempotency-key'], b); }
  @Patch('branches/:id/sections') setSection(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.kinds.setSection(r.principal, id, r.headers['idempotency-key'], b); }
}
