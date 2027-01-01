import { BadRequestException, Body, Controller, Get, Header, Injectable, Module, Param, Post, Req } from '@nestjs/common';
import { Prisma, UserRole } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AttemptLimit, AuthRequest, Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { object, text } from '../validation';
import { branchScope, lightCargo, managedBranch, waitsForStaff } from './access';
import { requestOrigin } from '../request-context';

/**
 * Catalog import and export for one branch (Phase 3, MERCH-01). The portal reads the shop's CSV into rows; the API
 * checks every row and answers a preview: what it would create, change or refuse, and why. Only a clean preview can be
 * applied, as one transaction, at most 500 rows. Export gives every product of the branch for the same format.
 *
 * - A row with an `id` changes that product; a row without one creates a product. A name already in the branch, or
 *   twice in the file, is refused as a duplicate (use the id to change it).
 * - A merchant's new product, or a change of its name, section or description, waits for review again, exactly as when
 *   edited one by one. Price, stock and availability changes keep the approval.
 * - Money in whole piasters (the portal converts pounds); stock 0–1,000,000.
 */
type Row = Record<string, unknown>;
type Planned = { line: number; action: 'CREATE' | 'UPDATE' | 'UNCHANGED'; id?: string; name: string; changes: string[]; needsReview: boolean };
/** Why a row is refused, for the portal to say in the person's language; `problems` says the same in English. `line` counts rows, as in the answer. */
type Reason = { code: 'NOT_A_ROW' | 'UNKNOWN_COLUMN' | 'NOT_IN_BRANCH' | 'NAME' | 'TOO_LONG' | 'NUMBER' | 'YES_OR_NO' | 'PRICE_MISSING' | 'SAME_NAME' | 'NAME_TAKEN' | 'ALREADY_THERE'; field?: string; max?: number; line?: number };
type Refused = { line: number; problems: string[]; reasons: Reason[] };
const fields = ['id', 'name', 'section', 'description', 'pricePiasters', 'stockQuantity', 'isAvailable'];
const perUser = new AttemptLimit('catalog-import', 60, 'Too many imports; try again later', 429, 3600);
const clean = (value: unknown) => typeof value === 'string' ? value.trim() : value;
const norm = (name: string) => name.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

@Injectable()
export class CatalogImportService {
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations) {}

  /** Checks every row against the branch as it is now. Never writes. */
  private async plan(db: Prisma.TransactionClient | PrismaService, user: Principal, branchId: string, raw: unknown) {
    if (!Array.isArray(raw) || !raw.length || raw.length > 500) throw new BadRequestException('Send 1 to 500 rows');
    const waits = await waitsForStaff(db, user, branchId);
    const existing = await db.product.findMany({ where: { branchId, branch: branchScope(user) }, select: { id: true, name: true, section: true, description: true, pricePiasters: true, stockQuantity: true, isAvailable: true } });
    const byId = new Map(existing.map(p => [p.id, p])), byName = new Map(existing.map(p => [norm(p.name), p]));
    const planned: Planned[] = [], refused: Refused[] = [], seen = new Map<string, number>();
    raw.forEach((value, index) => {
      const line = index + 1, problems: string[] = [], reasons: Reason[] = [];
      const refuse = (problem: string, reason: Reason) => { problems.push(problem); reasons.push(reason); };
      if (!value || typeof value !== 'object' || Array.isArray(value)) { refused.push({ line, problems: ['not a row'], reasons: [{ code: 'NOT_A_ROW' }] }); return; }
      const row = value as Row;
      for (const key of Object.keys(row)) if (!fields.includes(key)) refuse(`unknown column ${key}`, { code: 'UNKNOWN_COLUMN', field: key });
      const id = clean(row.id) ? String(clean(row.id)) : null, target = id ? byId.get(id) : undefined;
      if (id && !target) refuse('no such product in this branch', { code: 'NOT_IN_BRANCH' });
      const name = clean(row.name) === undefined || clean(row.name) === '' ? target?.name ?? '' : String(clean(row.name));
      if (!name || name.length > 200) refuse('name is required (up to 200 characters)', { code: 'NAME', max: 200 });
      const textField = (key: 'section' | 'description', max: number) => { const v = clean(row[key]); if (v === undefined) return undefined; if (v === null || v === '') return null; if (typeof v !== 'string' || v.length > max) { refuse(`${key} up to ${max} characters`, { code: 'TOO_LONG', field: key, max }); return undefined; } return v; };
      const section = textField('section', 60), description = textField('description', 1000);
      const whole = (key: 'pricePiasters' | 'stockQuantity', max: number) => { const v = clean(row[key]); if (v === undefined || v === '') return undefined; const n = typeof v === 'number' ? v : Number(v); if (!Number.isSafeInteger(n) || n < 0 || n > max || key === 'pricePiasters' && n < 1) { refuse(`${key} must be a whole number${key === 'pricePiasters' ? ' above 0' : ''} up to ${max}`, { code: 'NUMBER', field: key, max }); return undefined; } return n; };
      const price = whole('pricePiasters', 100_000_000), stock = whole('stockQuantity', 1_000_000);
      let available: boolean | undefined;
      const a = clean(row.isAvailable);
      if (a !== undefined && a !== '') { if (a === true || a === 'true' || a === '1' || a === 'نعم') available = true; else if (a === false || a === 'false' || a === '0' || a === 'لا') available = false; else refuse('isAvailable must be true or false', { code: 'YES_OR_NO', field: 'isAvailable' }); }
      if (!target && price === undefined) refuse('a new product needs pricePiasters', { code: 'PRICE_MISSING' });
      const key = norm(name);
      if (name && seen.has(key)) refuse(`same name as line ${seen.get(key)}`, { code: 'SAME_NAME', line: seen.get(key) });
      else if (name) seen.set(key, line);
      const clash = byName.get(key);
      if (name && clash && clash.id !== target?.id) { if (target) refuse('another product already has this name', { code: 'NAME_TAKEN' }); else refuse('already in the branch: add its id to change it', { code: 'ALREADY_THERE' }); }
      if (problems.length) { refused.push({ line, problems, reasons }); return; }
      if (!target) { planned.push({ line, action: 'CREATE', name, changes: ['new'], needsReview: waits }); return; }
      const changes: string[] = [];
      if (name !== target.name) changes.push('name');
      if (section !== undefined && section !== target.section) changes.push('section');
      if (description !== undefined && description !== target.description) changes.push('description');
      if (price !== undefined && price !== target.pricePiasters) changes.push('pricePiasters');
      if (stock !== undefined && stock !== target.stockQuantity) changes.push('stockQuantity');
      if (available !== undefined && available !== target.isAvailable) changes.push('isAvailable');
      planned.push({ line, action: changes.length ? 'UPDATE' : 'UNCHANGED', id: target.id, name, changes, needsReview: waits && changes.some(c => ['name', 'section', 'description'].includes(c)) });
    });
    return { planned, refused, values: raw as Row[] };
  }

  async preview(user: Principal, rawBranchId: string, body: unknown) {
    const branchId = text(rawBranchId, 'branchId', 64), input = object(body, ['rows']);
    await managedBranch(this.db, user, branchId);
    await perUser.hit(this.db, user.id);
    const { planned, refused } = await this.plan(this.db, user, branchId, input.rows);
    return summary(planned, refused);
  }

  async apply(user: Principal, rawBranchId: string, key: unknown, body: unknown) {
    const branchId = text(rawBranchId, 'branchId', 64), input = object(body, ['rows', 'reason']), reason = text(input.reason, 'reason', 500);
    await managedBranch(this.db, user, branchId);
    return this.mutations.run(user, key, `catalog:import:${branchId}`, body, async tx => {
      await managedBranch(tx, user, branchId);
      await tx.$queryRaw`SELECT id FROM "VendorBranch" WHERE id = ${branchId} FOR UPDATE`;
      const { planned, refused, values } = await this.plan(tx, user, branchId, input.rows);
      if (refused.length) throw new BadRequestException({ message: 'Fix the refused rows first', ...summary(planned, refused) });
      const merchant = user.role === UserRole.MERCHANT;
      for (const p of planned) {
        if (p.action === 'UNCHANGED') continue;
        const row = values[p.line - 1], v = (k: string) => clean(row[k]);
        const textOr = (k: string) => v(k) === undefined ? undefined : v(k) === '' || v(k) === null ? null : String(v(k));
        const bool = () => { const a = v('isAvailable'); return a === undefined || a === '' ? undefined : a === true || a === 'true' || a === '1' || a === 'نعم'; };
        const num = (k: string) => v(k) === undefined || v(k) === '' ? undefined : Number(v(k));
        if (p.action === 'CREATE') {
          const made = await tx.product.create({ data: { branchId, name: p.name, section: textOr('section') ?? null, description: textOr('description') ?? null, pricePiasters: num('pricePiasters')!, stockQuantity: num('stockQuantity') ?? 0, isAvailable: bool() ?? true, ...(merchant ? { ...lightCargo, isApproved: !p.needsReview } : { isApproved: false }) }, select: { id: true } });
          p.id = made.id;
        } else {
          const data: Prisma.ProductUpdateInput = { version: { increment: 1 } };
          if (p.changes.includes('name')) data.name = p.name;
          if (p.changes.includes('section')) data.section = textOr('section');
          if (p.changes.includes('description')) data.description = textOr('description');
          if (p.changes.includes('pricePiasters')) data.pricePiasters = num('pricePiasters');
          if (p.changes.includes('stockQuantity')) data.stockQuantity = num('stockQuantity');
          if (p.changes.includes('isAvailable')) data.isAvailable = bool();
          if (p.needsReview) data.isApproved = false;
          await tx.product.update({ where: { id: p.id }, data });
        }
      }
      const counts = summary(planned, refused).counts;
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'CATALOG_IMPORTED', entityKind: 'VendorBranch', entityId: branchId, detailJson: { reason, ...counts } } });
      return { applied: true, ...summary(planned, refused) };
    });
  }

  /** Every product of the branch, in the import format. */
  async export(user: Principal, rawBranchId: string) {
    const branchId = text(rawBranchId, 'branchId', 64);
    await managedBranch(this.db, user, branchId);
    const rows = await this.db.product.findMany({ where: { branchId, branch: branchScope(user) }, orderBy: [{ section: 'asc' }, { name: 'asc' }], take: 5000,
      select: { id: true, name: true, section: true, description: true, pricePiasters: true, stockQuantity: true, isAvailable: true, isApproved: true } });
    return { branchId, columns: [...fields, 'isApproved'], rows };
  }
}

function summary(planned: Planned[], refused: Refused[]) {
  const count = (a: Planned['action']) => planned.filter(p => p.action === a).length;
  return { counts: { create: count('CREATE'), update: count('UPDATE'), unchanged: count('UNCHANGED'), refused: refused.length, needsReview: planned.filter(p => p.needsReview).length }, planned, refused };
}

@Controller('api/branches/:id/catalog')
class CatalogImportController {
  constructor(private readonly imports: CatalogImportService) {}
  @Post('import/preview') @Header('Cache-Control', 'no-store') preview(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.imports.preview(r.principal, id, b); }
  @Post('import') @Header('Cache-Control', 'no-store') apply(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.imports.apply(r.principal, id, r.headers['idempotency-key'], b); }
  @Get('export') @Header('Cache-Control', 'no-store') export(@Req() r: AuthRequest, @Param('id') id: string) { return this.imports.export(r.principal, id); }
}

@Module({ controllers: [CatalogImportController], providers: [CatalogImportService, Mutations] })
export class CatalogImportModule {}
