import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Header, Injectable, NotFoundException, Param, Post, Query, Req, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomInt } from 'node:crypto';
import { restrictedTerms } from '../anything/restricted';
import { assertLiveRegion } from '../cod/live-config';
import { checkedMoney } from '../commerce/cart';
import { invoicesClosed, pharmacyInvoicesOpen } from '../commerce/invoice-cart';
import { PrismaService } from '../database/prisma.service';
import { AttemptLimit, AuthRequest, Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { requestOrigin } from '../request-context';
import { integer, latinDigits, object, text } from '../validation';
import { PharmacyChatService } from './pharmacy-chat';
import { invoiceInclude, invoiceView } from './pharmacy-invoice-view';

/**
 * Pharmacy invoices (owner, 31 December 2026; docs/production/PHARMACY_INVOICES.md). The customer photographs the
 * prescription in the pharmacy's conversation; the pharmacist reads it and answers with a numbered, priced invoice; the
 * customer puts it in the normal cart, beside other shops' products, and one Rider brings all of it.
 *
 * - Closed by default (commerce/invoice-cart.ts pharmacyInvoicesOpen). Synthetic data only until a lawyer and a licensed
 *   pharmacist approve it. Reading an invoice does not need the switch: a pharmacy must still see what it has to prepare.
 * - Only its customer and the members of its pharmacy branch read it. Nobody else, staff and the Rider included.
 * - No expiry. Ordered once. Never edited: a correction cancels the old one and sends a new number.
 * - The order carries «طلب صيدلية RX-…» and the amount. The medicines' names stay here, and are never in the audit log,
 *   a push, a notice or an idempotency receipt.
 */
type Tx = Prisma.TransactionClient;
const createLimit = new AttemptLimit('pharmacy-invoice:create', 20, 'Too many invoices; wait a minute');
const findLimit = new AttemptLimit('pharmacy-invoice:find', 20, 'Too many tries; wait a minute');
export const maxInvoiceLines = 30;
/** Names no invoice may carry whatever the pharmacist confirmed. A first filter only: the pharmacist decides. */
const scheduled = ['ترامادول', 'تامول', 'tramadol', 'مخدرات', 'حشيش', 'بانجو', 'استروكس', 'شابو', 'drugs'];
const control = /[\u0000-\u001f\u007f‪-‮⁦-⁩]/u;

/** «482137», «rx-482137», «٤٨٢١٣٧»: what a person types, as the number is stored; null when it cannot be one. */
export function invoiceNumber(raw: string): string | null {
  const digits = /^(?:rx)?(\d{6})$/i.exec(latinDigits(raw).replace(/[\s#\-–_\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ''))?.[1];
  return digits ? `RX-${digits}` : null;
}

function linesInput(raw: unknown) {
  if (!Array.isArray(raw) || !raw.length || raw.length > maxInvoiceLines) throw new BadRequestException(`An invoice has 1 to ${maxInvoiceLines} medicines`);
  const lines = raw.map((value, position) => {
    const row = object(value, ['name', 'qty', 'unitPricePiasters', 'substitute', 'unavailable']), name = text(row.name, 'name', 120);
    if (control.test(name)) throw new BadRequestException('Unsupported control characters');
    for (const flag of ['substitute', 'unavailable'] as const) if (row[flag] !== undefined && typeof row[flag] !== 'boolean') throw new BadRequestException(`Invalid ${flag}`);
    const unavailable = row.unavailable === true, qty = integer(row.qty ?? 1, 'qty', 1);
    if (qty > 100) throw new BadRequestException('Invalid qty');
    if (unavailable && (row.substitute === true || (row.unitPricePiasters !== undefined && row.unitPricePiasters !== 0))) throw new BadRequestException('A medicine that is not available has no price');
    return { position, name, qty, unitPricePiasters: unavailable ? 0 : checkedMoney(integer(row.unitPricePiasters, 'unitPricePiasters', 1)), substitute: row.substitute === true, unavailable };
  });
  if (lines.every(l => l.unavailable)) throw new BadRequestException('An invoice needs at least one available medicine');
  if (restrictedTerms(lines.map(l => l.name)).some(word => scheduled.includes(word))) throw new BadRequestException('This medicine cannot be sold through the app');
  return { lines, total: lines.reduce((sum, l) => checkedMoney(sum + checkedMoney(l.qty * l.unitPricePiasters)), 0) };
}

@Injectable()
export class PharmacyInvoices {
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations, private readonly chat: PharmacyChatService) {}

  /** Its customer, or a member of its pharmacy branch. NotFound for anybody else. */
  private mine(actor: Principal): Prisma.PharmacyInvoiceWhereInput {
    if (actor.role === 'CUSTOMER') return { customerId: actor.id };
    if (actor.role === 'MERCHANT') return { branch: { members: { some: { userId: actor.id } } } };
    throw new NotFoundException();
  }
  private async current(actor: Principal) {
    if (!await this.db.user.findFirst({ where: { id: actor.id, isActive: true, role: actor.role }, select: { id: true } })) throw new NotFoundException();
  }

  /** The pharmacist's answer to a prescription. `replacesId` cancels the invoice it corrects, in the same step. */
  async create(actor: Principal, conversationId: string, key: unknown, body: unknown) {
    const input = object(body, ['lines', 'note', 'confirmed', 'replacesId']);
    if (actor.role !== 'MERCHANT') throw new ForbiddenException();
    if (input.confirmed !== true) throw new BadRequestException('Confirm that you read the prescription and nothing in it is restricted');
    const { lines, total } = linesInput(input.lines), note = input.note === undefined || input.note === null || input.note === '' ? null : text(input.note, 'note', 300);
    if (note && /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f‪-‮⁦-⁩]/u.test(note)) throw new BadRequestException('Unsupported control characters');
    const replacesId = input.replacesId === undefined || input.replacesId === null ? null : text(input.replacesId, 'replacesId', 64);
    await createLimit.hit(this.db, actor.id);
    return this.mutations.run(actor, key, `pharmacy-invoice:create:${conversationId}`, body, async tx => {
      const c = await this.chat.writable(tx, actor, conversationId);
      if (c.branch.vendor.category !== 'PHARMACY') throw new NotFoundException();
      if (!await pharmacyInvoicesOpen(tx, c.branch.regionId)) throw new ServiceUnavailableException(invoicesClosed);
      // Above it the customer could never pay it in cash, so the pharmacy hears it now and not the customer later.
      if (total > assertLiveRegion(c.branch.regionId).maxOrderPiasters) throw new ConflictException('The invoice is above the cash-on-delivery limit');
      const old = replacesId ? await tx.pharmacyInvoice.findFirst({ where: { id: replacesId, conversationId: c.id } }) : null;
      if (replacesId && !old) throw new NotFoundException();
      if (old) await this.close(tx, old);
      let number: string;
      do number = `RX-${randomInt(100_000, 1_000_000)}`; while (await tx.pharmacyInvoice.count({ where: { number } }));
      const message = await this.chat.append(tx, actor, c, { kind: 'INVOICE', clientKey: `invoice_${number}`, body: old ? `فاتورة رقم ${number} بدل ${old.number}` : `فاتورة رقم ${number}` });
      const invoice = await tx.pharmacyInvoice.create({ data: { number, conversationId: c.id, messageId: message.id, customerId: c.customerId, branchId: c.branchId, issuedById: actor.id, totalPiasters: total, note, replacesId, lines: { create: lines } }, select: { id: true } });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: actor.id, action: 'PHARMACY_INVOICE_SENT', entityKind: 'PharmacyInvoice', entityId: invoice.id, detailJson: { number, conversationId: c.id, totalPiasters: total, lines: lines.length, unavailable: lines.filter(l => l.unavailable).length, prescriptionRead: true, ...(old ? { replaces: old.number } : {}) } } });
      return { id: invoice.id, number, totalPiasters: total, messageId: message.id, sequence: message.sequence };
    });
  }

  /** Only while it waits. Whoever is first wins: an order made at the same moment leaves nothing to cancel. */
  private async close(tx: Tx, row: { id: string; status: string; cartId: string | null }) {
    const closed = await tx.pharmacyInvoice.updateMany({ where: { id: row.id, status: 'SENT' }, data: { status: 'CANCELLED', cartId: null, closedAt: new Date(), version: { increment: 1 } } });
    if (closed.count !== 1) throw new ConflictException(row.status === 'ORDERED' ? 'The customer already ordered this invoice' : 'This invoice is already closed');
    // A new cart version ends every price and total the customer was looking at.
    if (row.cartId) await tx.cart.update({ where: { id: row.cartId }, data: { version: { increment: 1 } } });
  }
  async cancel(actor: Principal, id: string, key: unknown, body: unknown) {
    text(id, 'id', 64);
    const version = integer(object(body, ['expectedVersion']).expectedVersion, 'expectedVersion');
    if (actor.role !== 'MERCHANT') throw new ForbiddenException();
    return this.mutations.run(actor, key, `pharmacy-invoice:cancel:${id}`, body, async tx => {
      const row = await tx.pharmacyInvoice.findFirst({ where: { AND: [{ id }, this.mine(actor)] } });
      if (!row) throw new NotFoundException();
      if (row.status === 'SENT' && row.version !== version) throw new ConflictException('This invoice changed; reload it');
      await this.close(tx, row);
      // The customer hears it in the conversation, if it still takes messages.
      const c = await this.chat.writable(tx, actor, row.conversationId).catch(e => { if (e instanceof ConflictException || e instanceof ServiceUnavailableException) return null; throw e; });
      if (c) await this.chat.append(tx, actor, c, { kind: 'TEXT', clientKey: `invoice_cancelled_${row.number}`, body: `الفاتورة رقم ${row.number} اتلغت.` });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: actor.id, action: 'PHARMACY_INVOICE_CANCELLED', entityKind: 'PharmacyInvoice', entityId: id, detailJson: { number: row.number } } });
      return { id, status: 'CANCELLED', version: row.version + 1 };
    });
  }

  async get(actor: Principal, id: string) {
    text(id, 'id', 64);
    await this.current(actor);
    const row = await this.db.pharmacyInvoice.findFirst({ where: { AND: [{ id }, this.mine(actor)] }, include: invoiceInclude });
    if (!row) throw new NotFoundException();
    return invoiceView(row, actor);
  }
  /** «معاك رقم فاتورة؟»: only the customer it was written for finds it; for anybody else there is no such number. */
  async find(actor: Principal, raw: string) {
    if (actor.role !== 'CUSTOMER') throw new ForbiddenException();
    await this.current(actor);
    await findLimit.hit(this.db, actor.id);
    const number = invoiceNumber(text(raw, 'number', 40));
    const row = number && await this.db.pharmacyInvoice.findFirst({ where: { number, customerId: actor.id }, include: invoiceInclude });
    if (!row) throw new NotFoundException('No invoice with this number');
    return invoiceView(row, actor);
  }
  /** Newest first, 20 a page: the customer's own, or those of the merchant's pharmacy branches. */
  async list(actor: Principal, query: unknown) {
    const input = object(query ?? {}, ['before', 'status']), before = input.before === undefined ? null : text(input.before, 'before', 64);
    const status = input.status === undefined ? undefined : (['SENT', 'ORDERED', 'CANCELLED'] as const).find(s => s === input.status);
    if (input.status !== undefined && !status) throw new BadRequestException('Invalid status');
    await this.current(actor);
    const mine = this.mine(actor), from = before ? await this.db.pharmacyInvoice.findFirst({ where: { AND: [{ id: before }, mine] }, select: { id: true, createdAt: true } }) : null;
    if (before && !from) throw new BadRequestException('Invalid before');
    const rows = await this.db.pharmacyInvoice.findMany({ where: { AND: [mine, { status }, from ? { OR: [{ createdAt: { lt: from.createdAt } }, { createdAt: from.createdAt, id: { lt: from.id } }] } : {}] }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 21, include: invoiceInclude });
    const waiting = await this.db.pharmacyInvoice.count({ where: { AND: [mine, { status: 'SENT' }] } });
    return { items: rows.slice(0, 20).map(row => invoiceView(row, actor)), nextBefore: rows.length > 20 ? rows[19].id : null, waiting };
  }
}

@Controller('api')
export class PharmacyInvoicesController {
  constructor(private readonly invoices: PharmacyInvoices) {}
  @Post('pharmacy-chats/:id/invoices') @Header('Cache-Control', 'no-store') create(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.invoices.create(r.principal, text(id, 'id', 64), r.headers['idempotency-key'], b); }
  @Get('pharmacy-invoices') @Header('Cache-Control', 'no-store') list(@Req() r: AuthRequest, @Query() q: unknown) { return this.invoices.list(r.principal, q); }
  @Get('pharmacy-invoices/number/:number') @Header('Cache-Control', 'no-store') find(@Req() r: AuthRequest, @Param('number') number: string) { return this.invoices.find(r.principal, number); }
  @Get('pharmacy-invoices/:id') @Header('Cache-Control', 'no-store') get(@Req() r: AuthRequest, @Param('id') id: string) { return this.invoices.get(r.principal, id); }
  @Post('pharmacy-invoices/:id/cancel') @Header('Cache-Control', 'no-store') cancel(@Req() r: AuthRequest, @Param('id') id: string, @Body() b: unknown) { return this.invoices.cancel(r.principal, id, r.headers['idempotency-key'], b); }
}
