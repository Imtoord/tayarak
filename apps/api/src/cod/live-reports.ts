import { BadRequestException, Controller, ForbiddenException, Get, Header, Injectable, Module, NotFoundException, Param, Query, Req } from '@nestjs/common';
import { CashLedgerKind, Prisma, UserRole } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AttemptLimit, AuthRequest, Principal } from '../identity/identity';
import { branchScope } from '../commerce/access';
import { object, text } from '../validation';
import { requestOrigin } from '../request-context';

/**
 * Reports over the real cash ledger (docs/production/LEDGER.md). Everything is read from CashLedgerEntry; nothing here
 * writes. Dates are Africa/Cairo calendar days, `from` and `to` included, at most 92 days.
 *
 * - The shop's statement: what Riders paid it for goods and what it gave back, per branch, with its own answers.
 * - The region's period report for finance: totals by kind and by day. Goods principal is never shown as revenue.
 * - The region's ledger rows for the accountant (the portal turns them into a formula-safe CSV), at most 5000 rows a call;
 *   every export is written to the audit log.
 */
type Db = Prisma.TransactionClient | PrismaService;
const financeRoles: UserRole[] = ['FINANCE', 'ADMIN', 'SUPER_ADMIN'];
const exportLimit = new AttemptLimit('live-ledger-export', 30, 'Too many exports; try again later', 429, 3600);
// Every kind, so a total is never NaN; Object.values keeps new kinds in step with the schema.
const kinds: CashLedgerKind[] = Object.values(CashLedgerKind);

async function period(db: Db, query: unknown) {
  const input = object(query ?? {}, ['from', 'to']);
  const from = text(input.from, 'from', 10), to = text(input.to, 'to', 10);
  for (const d of [from, to]) if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || Number.isNaN(Date.parse(d))) throw new BadRequestException('Dates must be YYYY-MM-DD');
  const [row] = await db.$queryRaw<{ start: Date; end: Date; days: number }[]>`
    SELECT (${from}::date::timestamp AT TIME ZONE 'Africa/Cairo') AS start, ((${to}::date + 1)::timestamp AT TIME ZONE 'Africa/Cairo') AS "end", (${to}::date - ${from}::date + 1) AS days`;
  if (row.days < 1 || row.days > 92) throw new BadRequestException('Choose from 1 to 92 days, with from not after to');
  return { from, to, start: row.start, end: row.end };
}

@Injectable()
export class LiveReportService {
  constructor(private readonly db: PrismaService) {}

  private async financeRegion(user: Principal, regionId: string) {
    if (!financeRoles.includes(user.role)) throw new ForbiddenException();
    if (!await this.db.user.findFirst({ where: { id: user.id, role: user.role, isActive: true } })) throw new ForbiddenException();
    if (user.role !== 'SUPER_ADMIN' && !await this.db.regionMembership.findFirst({ where: { userId: user.id, regionId } })) throw new NotFoundException();
  }

  /** What Riders paid this shop's branches for goods, and what the shops gave back, with each answer. */
  async shopStatement(user: Principal, query: unknown) {
    if (user.role !== 'MERCHANT') throw new ForbiddenException();
    const p = await period(this.db, query);
    const rows = await this.db.cashLedgerEntry.findMany({ where: { kind: { in: ['MERCHANT_GOODS_PAYMENT', 'MERCHANT_GOODS_REFUND', 'SHOP_CUSTOMER_REFUND'] }, branch: branchScope(user), occurredAt: { gte: p.start, lt: p.end } },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }], take: 5000,
      select: { id: true, kind: true, amountPiasters: true, orderId: true, vendorOrderId: true, branchId: true, evidenceReference: true, occurredAt: true, branch: { select: { label: true } }, acknowledgement: { select: { answer: true } }, reversedBy: { select: { id: true } } } });
    const branches = new Map<string, { branchId: string; label: string; paidPiasters: number; refundedPiasters: number; refundedToCustomersPiasters: number; unanswered: number; disputed: number }>();
    for (const r of rows) {
      const b = branches.get(r.branchId!) ?? { branchId: r.branchId!, label: r.branch?.label ?? '', paidPiasters: 0, refundedPiasters: 0, refundedToCustomersPiasters: 0, unanswered: 0, disputed: 0 };
      // A return refunded to the customer (D4) is its own line: it is the shop's money to the customer, not the Rider's.
      if (!r.reversedBy) { if (r.kind === 'MERCHANT_GOODS_PAYMENT') b.paidPiasters += r.amountPiasters; else if (r.kind === 'SHOP_CUSTOMER_REFUND') b.refundedToCustomersPiasters += r.amountPiasters; else b.refundedPiasters += r.amountPiasters; }
      if (!r.acknowledgement && !r.reversedBy && r.kind === 'MERCHANT_GOODS_REFUND') b.unanswered++; // a payment needs no answer, and the customer answers the shop's refunds
      if (r.acknowledgement?.answer === 'DISPUTED') b.disputed++;
      branches.set(r.branchId!, b);
    }
    return { from: p.from, to: p.to, currency: 'EGP', note: 'Cash recorded by Riders; not a tax invoice (D16).',
      branches: [...branches.values()].map(b => ({ ...b, netPiasters: b.paidPiasters - b.refundedPiasters - b.refundedToCustomersPiasters })),
      rows: rows.map(({ branch, acknowledgement, reversedBy, ...r }) => ({ ...r, branchLabel: branch?.label ?? '', answer: acknowledgement?.answer ?? null, reversed: !!reversedBy })) };
  }

  /** Totals by kind and by Cairo day for one region. Reversed rows and the reversals themselves are left out of totals. */
  async regionReport(user: Principal, rawRegionId: string, query: unknown) {
    const regionId = text(rawRegionId, 'regionId', 64);
    await this.financeRegion(user, regionId);
    const p = await period(this.db, query);
    const days = await this.db.$queryRaw<{ day: string; kind: CashLedgerKind; piasters: bigint; rows: bigint }[]>`
      SELECT to_char(e."occurredAt" AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD') AS day, e.kind, sum(e."amountPiasters")::bigint AS piasters, count(*)::bigint AS rows
      FROM "CashLedgerEntry" e JOIN "Rider" r ON r.id = e."riderId"
      WHERE r."regionId" = ${regionId} AND e."occurredAt" >= ${p.start} AND e."occurredAt" < ${p.end} AND e.kind <> 'REVERSAL'
        AND NOT EXISTS (SELECT 1 FROM "CashLedgerEntry" x WHERE x."reversalOfId" = e.id)
      GROUP BY 1, 2 ORDER BY 1, 2`;
    const [confirmed] = await this.db.$queryRaw<{ piasters: bigint | null }[]>`
      SELECT sum(e."amountPiasters")::bigint AS piasters FROM "CashLedgerEntry" e JOIN "Rider" r ON r.id = e."riderId" JOIN "CashLedgerAcknowledgement" a ON a."entryId" = e.id
      WHERE r."regionId" = ${regionId} AND e.kind = 'RIDER_COMMISSION_PAYMENT' AND a.answer = 'CONFIRMED' AND e."occurredAt" >= ${p.start} AND e."occurredAt" < ${p.end}
        AND NOT EXISTS (SELECT 1 FROM "CashLedgerEntry" x WHERE x."reversalOfId" = e.id)`;
    const totals = Object.fromEntries(kinds.filter(k => k !== 'REVERSAL').map(k => [k, 0])) as Record<string, number>;
    for (const d of days) totals[d.kind] += Number(d.piasters);
    return { regionId, from: p.from, to: p.to, currency: 'EGP',
      totals: { ...totals, commissionPaidConfirmedPiasters: Number(confirmed?.piasters ?? 0) },
      // Platform income from these rows is the commission; goods principal passes through Riders to shops.
      definitions: { goodsPrincipal: ['MERCHANT_GOODS_PAYMENT', 'CUSTOMER_GOODS_COLLECTION', 'MERCHANT_GOODS_REFUND', 'ANYTHING_GOODS_PURCHASE', 'ANYTHING_GOODS_COLLECTION'], deliveryFees: 'CUSTOMER_FEE_COLLECTION (kept by the Rider)', platformCommission: 'RIDER_COMMISSION_ACCRUAL owed, RIDER_COMMISSION_PAYMENT paid',
        // D4 / D19 (LEDGER.md): refunds to customers and the platform's own payouts, never mixed with the lines above.
        customerRefunds: 'SHOP_CUSTOMER_REFUND (shop to customer, goods), CUSTOMER_FEE_REFUND (platform to customer, fee after a Rider fault)',
        riderCharges: 'RIDER_FAULT_CHARGE owed, RIDER_CHARGE_PAYMENT paid', platformPayouts: 'ANYTHING_REFUSAL_REIMBURSEMENT (platform to Rider, refused purchase)' },
      days: days.map(d => ({ day: d.day, kind: d.kind, piasters: Number(d.piasters), rows: Number(d.rows) })) };
  }

  /** Every ledger row of the region in the period, for the accountant. Audited; rate-limited. */
  async ledgerRows(user: Principal, rawRegionId: string, query: unknown) {
    const regionId = text(rawRegionId, 'regionId', 64);
    await this.financeRegion(user, regionId);
    const p = await period(this.db, query);
    await exportLimit.hit(this.db, user.id);
    const rows = await this.db.cashLedgerEntry.findMany({ where: { rider: { regionId }, occurredAt: { gte: p.start, lt: p.end } }, orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }], take: 5001,
      select: { id: true, kind: true, amountPiasters: true, currency: true, riderId: true, orderId: true, anythingOrderId: true, vendorOrderId: true, branchId: true, reversalOfId: true, actorRole: true, evidenceReference: true, note: true, occurredAt: true, recordedAt: true,
        acknowledgement: { select: { answer: true } }, reversedBy: { select: { id: true } } } });
    await this.db.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'LIVE_LEDGER_EXPORTED', entityKind: 'Region', entityId: regionId, detailJson: { from: p.from, to: p.to, rows: Math.min(rows.length, 5000) } } });
    return { regionId, from: p.from, to: p.to, truncated: rows.length > 5000,
      rows: rows.slice(0, 5000).map(({ acknowledgement, reversedBy, ...r }) => ({ ...r, answer: acknowledgement?.answer ?? null, reversedById: reversedBy?.id ?? null })) };
  }
}

@Controller('api/live')
class LiveReportController {
  constructor(private readonly reports: LiveReportService) {}
  @Get('merchant/statement') @Header('Cache-Control', 'no-store') shop(@Req() r: AuthRequest, @Query() q: unknown) { return this.reports.shopStatement(r.principal, q); }
  @Get('regions/:id/report') @Header('Cache-Control', 'no-store') report(@Req() r: AuthRequest, @Param('id') id: string, @Query() q: unknown) { return this.reports.regionReport(r.principal, id, q); }
  @Get('regions/:id/ledger') @Header('Cache-Control', 'no-store') ledger(@Req() r: AuthRequest, @Param('id') id: string, @Query() q: unknown) { return this.reports.ledgerRows(r.principal, id, q); }
}

@Module({ controllers: [LiveReportController], providers: [LiveReportService] })
export class LiveReportModule {}
