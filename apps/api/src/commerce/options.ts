import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Injectable, NotFoundException, Param, Put, Req } from '@nestjs/common';
import { Prisma, ProductOptionKind, UserRole } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { boolean, integer, object, text } from '../validation';
import { branchScope, managedBranch, optionGroupsSelect, productSelect } from './access';
import { productView } from './images';
import { requestOrigin } from '../request-context';

/**
 * Sizes and add-ons (F11.2c, owner decision of 12 December 2026; docs/production/VARIANTS.md).
 *
 * - A product may have one SIZE group: exactly one choice, whose price REPLACES the product price.
 * - And up to 9 ADDONS groups: between minChoices and maxChoices extras, each ADDING its own price.
 * - An option is never stocked by itself; the product's stock counts every line. An unavailable option cannot be chosen.
 * - The server alone computes a line's unit price; the order line keeps a snapshot of the chosen options.
 */
export const maxGroups = 10, maxOptionsPerGroup = 20, maxChosen = 20, maxOptionPiasters = 10_000_000;

export type OptionGroups = Prisma.ProductOptionGroupGetPayload<typeof optionGroupsSelect>[];
/** One chosen option as the order line keeps it. */
export type ChosenOption = { groupId: string; group: string; kind: ProductOptionKind; optionId: string; name: string; pricePiasters: number };
export type Priced = { ok: true; unitPricePiasters: number; options: ChosenOption[] } | { ok: false; problem: string };

/** The customer's chosen option ids: unique, at most 20, sorted, so that the same choices always make the same line. */
export function optionIdsInput(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > maxChosen) throw new BadRequestException('Invalid optionIds');
  const ids = value.map(id => text(id, 'optionId', 64));
  if (new Set(ids).size !== ids.length || ids.some(id => id.includes(','))) throw new BadRequestException('Invalid optionIds');
  return [...ids].sort();
}
export const optionKey = (ids: string[]) => ids.join(',');

/** Checks a choice against the product's groups as they are now and prices one unit. Never trusts a client price. */
export function priceChoice(product: { pricePiasters: number; optionGroups: OptionGroups }, ids: string[]): Priced {
  const groups = product.optionGroups, chosen = new Set(ids), options: ChosenOption[] = [];
  const known = new Set(groups.flatMap(g => g.options.map(o => o.id)));
  if (ids.some(id => !known.has(id))) return { ok: false, problem: 'A chosen option does not belong to this product' };
  let unit = product.pricePiasters;
  for (const group of groups) {
    const picked = group.options.filter(o => chosen.has(o.id));
    if (picked.some(o => !o.isAvailable)) return { ok: false, problem: `«${group.name}»: a chosen option is unavailable` };
    if (picked.length < group.minChoices) return { ok: false, problem: group.kind === 'SIZE' ? `Choose a size («${group.name}»)` : `Choose at least ${group.minChoices} in «${group.name}»` };
    if (picked.length > group.maxChoices) return { ok: false, problem: `Choose at most ${group.maxChoices} in «${group.name}»` };
    for (const option of picked) options.push({ groupId: group.id, group: group.name, kind: group.kind, optionId: option.id, name: option.name, pricePiasters: option.pricePiasters });
    if (group.kind === 'SIZE' && picked.length) unit = picked[0].pricePiasters;
  }
  unit += options.filter(o => o.kind === 'ADDONS').reduce((sum, o) => sum + o.pricePiasters, 0);
  if (!Number.isSafeInteger(unit) || unit < 0 || unit > 2147483647) return { ok: false, problem: 'Amount exceeds supported integer piaster range' };
  return { ok: true, unitPricePiasters: unit, options };
}
/** Throws 409 with the reason when the choice is not valid now. */
export function priced(product: { pricePiasters: number; optionGroups: OptionGroups }, ids: string[]) {
  const result = priceChoice(product, ids);
  if (!result.ok) throw new ConflictException(result.problem);
  return result;
}
/** The lowest price a customer can pay for one («من …» in the app): the cheapest size on the menu now, or the product price. */
export function lowestPrice(product: { pricePiasters: number; optionGroups: OptionGroups }): number {
  const sizes = product.optionGroups.filter(g => g.kind === 'SIZE').flatMap(g => g.options.filter(o => o.isAvailable).map(o => o.pricePiasters));
  return sizes.length ? Math.min(...sizes) : product.pricePiasters;
}
/** The same price for a list that the database sorts and cuts; the product row is `p`. */
export const lowestPriceSql = Prisma.sql`coalesce((SELECT min(o."pricePiasters") FROM "ProductOptionGroup" g JOIN "ProductOption" o ON o."groupId"=g.id WHERE g."productId"=p.id AND g.kind='SIZE' AND o."isAvailable"), p."pricePiasters")`;
/** Can the product be bought at all? A size group without any available size cannot. */
export const choosable = (groups: OptionGroups) => groups.every(g => g.options.filter(o => o.isAvailable).length >= g.minChoices);

type GroupInput = { id: string | null; kind: ProductOptionKind; name: string; minChoices: number; maxChoices: number; options: { id: string | null; name: string; pricePiasters: number; isAvailable: boolean }[] };
const norm = (name: string) => name.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

/** The editor's whole list of groups, in order. Positions come from the order of the lists. */
export function groupsInput(value: unknown): GroupInput[] {
  if (!Array.isArray(value) || value.length > maxGroups) throw new BadRequestException(`Send 0 to ${maxGroups} groups`);
  const ids = new Set<string>();
  const seen = (id: string | null) => { if (id !== null) { if (ids.has(id)) throw new BadRequestException('An id appears twice'); ids.add(id); } return id; };
  const groups = value.map(raw => {
    const g = object(raw, ['id', 'kind', 'name', 'minChoices', 'maxChoices', 'options']);
    if (g.kind !== 'SIZE' && g.kind !== 'ADDONS') throw new BadRequestException('Invalid kind');
    const kind = g.kind as ProductOptionKind, name = text(g.name, 'group name', 60);
    if (!Array.isArray(g.options) || !g.options.length || g.options.length > maxOptionsPerGroup) throw new BadRequestException(`A group has 1 to ${maxOptionsPerGroup} options`);
    const options = g.options.map(rawOption => {
      const o = object(rawOption, ['id', 'name', 'pricePiasters', 'isAvailable']);
      // A size is what the customer pays, so it is never free; an add-on may be.
      const pricePiasters = integer(o.pricePiasters, 'pricePiasters', kind === 'SIZE' ? 1 : 0);
      if (pricePiasters > maxOptionPiasters) throw new BadRequestException('Invalid pricePiasters');
      return { id: seen(o.id === undefined || o.id === null ? null : text(o.id, 'option id', 64)), name: text(o.name, 'option name', 60), pricePiasters, isAvailable: o.isAvailable === undefined ? true : boolean(o.isAvailable, 'isAvailable') };
    });
    if (new Set(options.map(o => norm(o.name))).size !== options.length) throw new BadRequestException(`Two options of «${name}» have the same name`);
    let minChoices = 1, maxChoices = 1;
    if (kind === 'SIZE') {
      if ((g.minChoices !== undefined && g.minChoices !== 1) || (g.maxChoices !== undefined && g.maxChoices !== 1)) throw new BadRequestException('A size group is exactly one choice');
      if (options.length < 2) throw new BadRequestException('A size group needs at least two sizes');
    } else {
      minChoices = g.minChoices === undefined ? 0 : integer(g.minChoices, 'minChoices');
      maxChoices = g.maxChoices === undefined ? options.length : integer(g.maxChoices, 'maxChoices', 1);
      if (minChoices > maxChoices || maxChoices > options.length) throw new BadRequestException(`Invalid limits for «${name}»`);
    }
    return { id: seen(g.id === undefined || g.id === null ? null : text(g.id, 'group id', 64)), kind, name, minChoices, maxChoices, options };
  });
  if (groups.filter(g => g.kind === 'SIZE').length > 1) throw new BadRequestException('Only one size group per product');
  if (new Set(groups.map(g => norm(g.name))).size !== groups.length) throw new BadRequestException('Two groups have the same name');
  return groups;
}
/** What customers read: group kinds and names, and option names. New wording from a merchant goes back to review, like
 * a product name; removing, reordering, repricing or switching options off does not. */
const wording = (groups: { kind: string; name: string; options: { name: string }[] }[]) => new Set(groups.flatMap(g => [`${g.kind}|${g.name}`, ...g.options.map(o => `${g.name}|${o.name}`)]));

@Injectable()
export class ProductOptions {
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations) {}
  private async product(db: Prisma.TransactionClient, user: Principal, id: string) {
    const row = await db.product.findFirst({ where: { id, branch: branchScope(user) }, select: { id: true, branchId: true, version: true, optionGroups: optionGroupsSelect } });
    if (!row) throw new NotFoundException();
    return row;
  }
  async read(user: Principal, id: string) {
    const row = await this.product(this.db, user, id);
    return { productId: row.id, version: row.version, groups: row.optionGroups };
  }
  /** Replaces the product's groups with the list sent: create, edit, reorder and remove in one checked step. */
  async replace(user: Principal, id: string, key: unknown, body: unknown) {
    if (!(['MERCHANT', 'ADMIN', 'SUPER_ADMIN'] as string[]).includes(user.role)) throw new ForbiddenException();
    const input = object(body, ['groups', 'expectedVersion', 'reason']);
    const expectedVersion = integer(input.expectedVersion, 'expectedVersion'), reason = text(input.reason, 'reason', 500), groups = groupsInput(input.groups);
    const first = await this.product(this.db, user, id);
    await managedBranch(this.db, user, first.branchId);
    return this.mutations.run(user, key, `product:options:${id}`, body, async tx => {
      await managedBranch(tx, user, first.branchId);
      const current = await this.product(tx, user, id);
      if (current.version !== expectedVersion) throw new ConflictException('Product changed; reload before editing');
      const groupIds = new Set(current.optionGroups.map(g => g.id));
      const optionGroupOf = new Map(current.optionGroups.flatMap(g => g.options.map(o => [o.id, g.id] as const)));
      for (const g of groups) {
        if (g.id && !groupIds.has(g.id)) throw new BadRequestException('A group id does not belong to this product');
        for (const o of g.options) if (o.id && (!g.id || optionGroupOf.get(o.id) !== g.id)) throw new BadRequestException('An option id does not belong to this group');
      }
      const before = wording(current.optionGroups), reworded = [...wording(groups)].some(words => !before.has(words));
      const bumped = await tx.product.updateMany({ where: { id, version: expectedVersion }, data: { version: { increment: 1 }, ...(reworded && user.role === UserRole.MERCHANT ? { isApproved: false } : {}) } });
      if (bumped.count !== 1) throw new ConflictException('Product changed; reload before editing');
      const keptGroups = groups.flatMap(g => g.id ? [g.id] : []);
      await tx.productOptionGroup.deleteMany({ where: { productId: id, id: { notIn: keptGroups } } });
      for (const [position, g] of groups.entries()) {
        const data = { kind: g.kind, name: g.name, minChoices: g.minChoices, maxChoices: g.maxChoices, position };
        const groupId = g.id ? (await tx.productOptionGroup.update({ where: { id: g.id }, data, select: { id: true } })).id : (await tx.productOptionGroup.create({ data: { ...data, productId: id }, select: { id: true } })).id;
        await tx.productOption.deleteMany({ where: { groupId, id: { notIn: g.options.flatMap(o => o.id ? [o.id] : []) } } });
        for (const [index, o] of g.options.entries()) {
          const option = { name: o.name, pricePiasters: o.pricePiasters, isAvailable: o.isAvailable, position: index };
          if (o.id) await tx.productOption.update({ where: { id: o.id }, data: option });
          else await tx.productOption.create({ data: { ...option, groupId } });
        }
      }
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'PRODUCT_OPTIONS_UPDATED', entityKind: 'Product', entityId: id,
        detailJson: { reason, expectedVersion, groups: groups.length, options: groups.reduce((n, g) => n + g.options.length, 0), needsReview: reworded && user.role === UserRole.MERCHANT } } });
      return productView(await tx.product.findUniqueOrThrow({ where: { id }, select: productSelect }));
    });
  }
}

@Controller('api')
export class ProductOptionsController {
  constructor(private readonly options: ProductOptions) {}
  @Get('products/:id/options') read(@Req() r: AuthRequest, @Param('id') id: string) { return this.options.read(r.principal, id); }
  @Put('products/:id/options') replace(@Req() r: AuthRequest, @Param('id') id: string, @Body() body: unknown) { return this.options.replace(r.principal, id, r.headers['idempotency-key'], body); }
}
