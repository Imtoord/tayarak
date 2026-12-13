import { BadRequestException, ConflictException, ForbiddenException, Injectable, Module, NotFoundException } from '@nestjs/common';
import { Body, Controller, Header, HttpCode, Param, Post, Req } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { requestOrigin } from '../request-context';
import { integer, object, text } from '../validation';
import { IllegalInvoice, invoiceTransition } from './state';

/** The alphabet a code is drawn from: no O, 0, I, 1 or L, so a code read off a counter cannot be mistyped. */
const alphabet = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const codeLength = 6;

/** A short single-use code. */
export function newCode(random: (max: number) => number = n => Math.floor(Math.random() * n)): string {
  let out = '';
  for (let i = 0; i < codeLength; i++) out += alphabet[random(alphabet.length)];
  return out;
}

/** How long a code stays live. PHARMACY_CODE_MINUTES, 5 to 240, default 30. */
export function codeMinutes(env: Record<string, string | undefined> = process.env): number {
  const raw = env.PHARMACY_CODE_MINUTES?.trim();
  const value = raw ? Number(raw) : 30;
  return Number.isSafeInteger(value) && value >= 5 && value <= 240 ? value : 30;
}

export type InvoiceLine = { name: string; qty: number; unitPricePiasters: number; substituteFor?: string | null };

/** The lines as the pharmacy wrote them, checked once here so nothing downstream has to trust them. */
export function readLines(raw: unknown): InvoiceLine[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 60) throw new BadRequestException('The invoice needs between 1 and 60 items');
  return raw.map((row, index) => {
    const line = object(row, ['name', 'qty', 'unitPricePiasters', 'substituteFor']);
    const name = text(line.name, 'name', 120);
    const qty = integer(line.qty, 'qty', 1);
    const unitPricePiasters = integer(line.unitPricePiasters, 'unitPricePiasters', 1);
    if (qty > 999 || unitPricePiasters > 100_000_00) throw new BadRequestException(`Item ${index + 1} is out of range`);
    return { name, qty, unitPricePiasters, substituteFor: line.substituteFor === undefined || line.substituteFor === null ? null : text(line.substituteFor, 'substituteFor', 120) };
  });
}

export const linesTotal = (lines: InvoiceLine[]): number => lines.reduce((total, line) => total + line.qty * line.unitPricePiasters, 0);

@Injectable()
export class PharmacyInvoiceService {
  constructor(private readonly db: PrismaService, private readonly mutations: Mutations) {}

  /** The pharmacy writes the invoice in its own thread and the system issues the code. */
  async issue(actor: Principal & { sessionId?: string }, conversationId: string, key: unknown, body: unknown) {
    const input = object(body, ['items', 'needsPrescription', 'prescriptionKey', 'branchId']);
    const lines = readLines(input.items);
    const needsPrescription = input.needsPrescription === undefined ? true : input.needsPrescription === true;
    const prescriptionKey = input.prescriptionKey === undefined || input.prescriptionKey === null ? null : text(input.prescriptionKey, 'prescriptionKey', 200);
    if (needsPrescription && !prescriptionKey) throw new BadRequestException('A prescription is required before an invoice can be issued');
    return this.mutations.run(actor as never, key, 'PHARMACY_INVOICE_ISSUE', { conversationId, lines, needsPrescription }, async tx => {
      const conversation = await tx.conversation.findUnique({ where: { id: conversationId }, select: { id: true, vendorId: true, regionId: true, customerId: true } });
      if (!conversation) throw new NotFoundException();
      const vendor = await tx.vendor.findUnique({ where: { id: conversation.vendorId }, select: { category: true, branches: { select: { id: true, isActive: true, members: { where: { userId: actor.id }, select: { userId: true } } } } } });
      if (!vendor || vendor.category !== 'PHARMACY') throw new BadRequestException('Invoices belong to pharmacies');
      if (actor.role !== 'MERCHANT') throw new ForbiddenException();
      // The invoice records the branch it was written from: a pharmacy can have several, and the delivery route has to
      // know which one the medicines are collected from. One branch is implied; with more, the pharmacist names it.
      const mine = vendor.branches.filter(branch => branch.isActive && branch.members.length > 0);
      if (!mine.length) throw new ForbiddenException();
      const branchId = input.branchId === undefined ? (mine.length === 1 ? mine[0].id : null) : text(input.branchId, 'branchId', 40);
      if (!branchId) throw new BadRequestException('Name the branch this invoice is written from');
      if (!mine.some(branch => branch.id === branchId)) throw new ForbiddenException();
      const expiresAt = new Date(Date.now() + codeMinutes() * 60_000);
      // A code is drawn once; the unique index is what settles a collision rather than a check that can race.
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          const invoice = await tx.pharmacyInvoice.create({ data: { conversationId, vendorId: conversation.vendorId, branchId, regionId: conversation.regionId, code: newCode(), codeExpiresAt: expiresAt, items: lines as unknown as Prisma.InputJsonValue, totalPiasters: linesTotal(lines), needsPrescription, prescriptionKey } });
          await tx.conversationMessage.create({ data: { conversationId, senderId: actor.id, senderRole: actor.role, clientKey: `${key}:invoice`, kind: 'OFFER', body: `فاتورة بمبلغ ${invoice.totalPiasters / 100} جنيه`, payload: { invoiceId: invoice.id, code: invoice.code, items: lines, totalPiasters: invoice.totalPiasters } } });
          await tx.auditLog.create({ data: { ...requestOrigin(), actorId: actor.id, action: 'PHARMACY_INVOICE_ISSUED', entityKind: 'PharmacyInvoice', entityId: invoice.id } });
          return { id: invoice.id, code: invoice.code, expiresAt: invoice.codeExpiresAt, totalPiasters: invoice.totalPiasters };
        } catch (error) {
          if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') continue;
          throw error;
        }
      }
      throw new ConflictException('Could not issue a code; try again');
    });
  }

  /** The customer types the code; the invoice's lines join the basket at the pharmacy's own prices. */
  async redeem(actor: Principal, key: unknown, body: unknown) {
    const input = object(body, ['code']);
    const code = text(input.code, 'code', 12).toUpperCase();
    return this.mutations.run(actor, key, 'PHARMACY_INVOICE_REDEEM', { code }, async tx => {
      const invoice = await tx.pharmacyInvoice.findUnique({ where: { code } });
      if (!invoice) throw new NotFoundException();
      const conversation = await tx.conversation.findUnique({ where: { id: invoice.conversationId }, select: { customerId: true } });
      if (!conversation || conversation.customerId !== actor.id) throw new NotFoundException();
      const status = invoiceTransition({ status: invoice.status as never, codeUsedAt: invoice.codeUsedAt, codeExpiresAt: invoice.codeExpiresAt, needsPrescription: invoice.needsPrescription, prescriptionKey: invoice.prescriptionKey }, 'REDEEM');
      if (status !== 'REDEEMED') throw new BadRequestException('This code cannot be used');
      const used = await tx.pharmacyInvoice.updateMany({ where: { id: invoice.id, version: invoice.version, codeUsedAt: null }, data: { codeUsedAt: new Date(), status: 'REDEEMED', version: { increment: 1 } } });
      if (used.count !== 1) throw new ConflictException('This code was used already');
      const existing = await tx.cart.findUnique({ where: { customerId: actor.id }, select: { id: true, regionId: true } });
      // A code is only redeemed into a basket in the pharmacy's own region. Refusing now is the point: the alternative
      // is a code accepted here and a delivery that cannot happen.
      if (existing && existing.regionId !== invoice.regionId) throw new ConflictException('This pharmacy does not deliver to your basket region');
      const cart = existing ?? await tx.cart.create({ data: { customerId: actor.id, regionId: invoice.regionId }, select: { id: true, regionId: true } });
      const lines = readLines(invoice.items as unknown);
      await tx.cartInvoiceLine.createMany({ data: lines.map(line => ({ cartId: cart.id, invoiceId: invoice.id, name: line.name, qty: line.qty, unitPricePiasters: line.unitPricePiasters, substituteFor: line.substituteFor ?? null })) });
      // The basket changed, so its version moves: a quote or a checkout taken before this cannot bind to it.
      const moved = await tx.cart.update({ where: { id: cart.id }, data: { version: { increment: 1 } }, select: { version: true } });
      await tx.auditLog.create({ data: { ...requestOrigin(), actorId: actor.id, action: 'PHARMACY_INVOICE_REDEEMED', entityKind: 'PharmacyInvoice', entityId: invoice.id } });
      return { invoiceId: invoice.id, lines, totalPiasters: invoice.totalPiasters, prescriptionAttached: !!invoice.prescriptionKey, cartVersion: moved.version };
    });
  }
}

@Controller('api/pharmacy/invoices')
export class PharmacyInvoiceController {
  constructor(private readonly invoices: PharmacyInvoiceService) {}
  // `redeem` is declared first: a literal path has to be registered before the parameterised one, or Nest reads the
  // word "redeem" as a conversation id.
  @Post('redeem') @HttpCode(200) @Header('Cache-Control', 'no-store') redeem(@Req() r: { principal: Principal; headers: Record<string, string | undefined> }, @Body() body: unknown) { return this.invoices.redeem(r.principal, r.headers['idempotency-key'], body); }
  @Post(':conversationId') @Header('Cache-Control', 'no-store') issue(@Req() r: { principal: Principal; headers: Record<string, string | undefined> }, @Param('conversationId') id: string, @Body() body: unknown) { return this.invoices.issue(r.principal as never, id, r.headers['idempotency-key'], body); }
}

@Module({ providers: [PharmacyInvoiceService, Mutations], controllers: [PharmacyInvoiceController] })
export class PharmacyInvoiceModule {}
