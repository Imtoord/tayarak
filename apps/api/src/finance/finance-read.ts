import { Controller, Get, Header, Injectable, Module, NotFoundException, ForbiddenException, Param, Query, Req } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, Principal } from '../identity/identity';
import { text } from '../validation';
import { assertSandboxFinance } from './gate';
import { Flow, FundingMode, projectFunding, Transfer } from './funding';
const pageSize = 20;
const intentSelect = { id: true, vendorOrderId: true, orderVersion: true, expectedPiasters: true, currency: true, mode: true, createdAt: true, consent: { select: { rail: true, termsVersion: true, acceptedAt: true } },
  vendorOrder: { select: { orderId: true, branch: { select: { regionId: true } }, order: { select: { regionId: true } } } },
} satisfies Prisma.SandboxFundingIntentSelect;
type IntentRow = Prisma.SandboxFundingIntentGetPayload<{ select: typeof intentSelect }>;
const flowOrder: Flow[] = ['CUSTOMER_TO_PLATFORM', 'RIDER_TO_MERCHANT', 'CUSTOMER_TO_MERCHANT', 'CUSTOMER_TO_RIDER', 'PLATFORM_TO_MERCHANT', 'PLATFORM_TO_RIDER'];
@Injectable()
class FinanceReads {
  constructor(private readonly db: PrismaService) {}
  private gate() { assertSandboxFinance(); }
  private role(user: Principal) { if (!['FINANCE', 'ADMIN', 'SUPER_ADMIN'].includes(user.role)) throw new ForbiddenException(); }
  private async authorize(user: Principal, regionId: string) {
    this.gate(); this.role(user);
    if (!await this.db.user.findFirst({ where: { id: user.id, role: user.role, isActive: true } }) || !await this.db.region.findFirst({ where: { id: regionId, ...(user.role === 'SUPER_ADMIN' ? {} : { members: { some: { userId: user.id } } }) }, select: { id: true } })) throw new NotFoundException();
  }
  private scope(regionId: string): Prisma.SandboxFundingIntentWhereInput {
    return { isSandbox: true, vendorOrder: { branch: { regionId, vendor: { category: { not: 'PHARMACY' } } }, order: { regionId, isSandbox: true } } };
  }
  private async project(tx: Prisma.TransactionClient, rows: IntentRow[]) {
    const ids = rows.map(row => row.id);
    const groups = await tx.sandboxFundingTransfer.groupBy({ by: ['intentId', 'flow'], where: { intentId: { in: ids } }, _sum: { amountPiasters: true }, _count: { _all: true } });
    const corrections = await tx.sandboxFinancialJournal.findMany({ where: { intentId: { in: ids }, reversalOfId: { not: null } }, select: { intentId: true } });
    const pending = await tx.sandboxFundingClaim.groupBy({ by: ['intentId'], where: { intentId: { in: ids }, events: { none: { state: { in: ['REJECTED','WITHDRAWN','CONFIRMED'] } } } }, _count: { _all: true } });
    const openClaims = new Map(pending.map(p => [p.intentId,p._count._all]));
    const outgoing=ids.length?await tx.$queryRaw<{intentId:string;conflict:boolean}[]>`SELECT instruction."intentId",bool_or(sandbox_outgoing_expected_state(attempt.id)='HELD_PROVIDER_CONFLICT') AS conflict FROM "SandboxFundingInstruction" instruction JOIN "SandboxFundingExecutionAttempt" attempt ON attempt."instructionId"=instruction.id WHERE instruction."intentId" IN (${Prisma.join(ids)}) AND (sandbox_outgoing_expected_state(attempt.id) IN ('OUTCOME_UNKNOWN','PROVIDER_CONFIRMED','HELD_PROVIDER_CONFLICT') OR EXISTS(SELECT 1 FROM "SandboxFundingOutgoingObservation" WHERE "attemptId"=attempt.id) AND ((SELECT state FROM "SandboxFundingInstructionEvent" WHERE "instructionId"=instruction.id ORDER BY version DESC LIMIT 1)<>sandbox_outgoing_expected_state(attempt.id) OR sandbox_outgoing_expected_state(attempt.id) NOT IN ('REJECTED_NO_FUNDS_MOVED','EXECUTED'))) GROUP BY instruction."intentId"`:[];
    const held = new Set([...corrections.map(c => c.intentId),...outgoing.map(o=>o.intentId)]);
    const holdReasons=new Map(outgoing.map(o=>[o.intentId,o.conflict?'CONFLICTING_OUTGOING_PROOFS':'OUTGOING_OBSERVATION_UNRECONCILED']));
    for(const c of corrections)if(holdReasons.get(c.intentId)!=='CONFLICTING_OUTGOING_PROOFS')holdReasons.set(c.intentId,'COMPENSATION_UNRECONCILED');
    // Who holds the money stays visible after a cancellation, but the goods are not settled: people decide what is returned.
    const reviews = ids.length ? await tx.$queryRaw<{ intentId: string }[]>`SELECT i.id AS "intentId" FROM "SandboxFundingIntent" i WHERE i.id IN (${Prisma.join(ids)}) AND sandbox_finance_review_reason(i.id)='CANCELLED_GOODS_REVIEW'` : [];
    const cancelled = new Set(reviews.map(review => review.intentId));
    for (const id of cancelled) if (!holdReasons.has(id)) holdReasons.set(id, 'CANCELLED_GOODS_REVIEW');
    const byIntent = new Map<string, typeof groups>();
    for (const group of groups) { const list = byIntent.get(group.intentId) ?? []; list.push(group); byIntent.set(group.intentId, list); }
    return rows.map(row => {
      const own = byIntent.get(row.id) ?? [];
      // Aggregate at most six directions in SQL, avoiding unbounded raw facts.
      // This is a read projection of existing DB-validated facts, never a write
      // authorization or invented provider evidence.
      const facts: Transfer[] = flowOrder.flatMap(flow => { const sum = own.find(g => g.flow === flow)?._sum.amountPiasters ?? 0; return sum ? [{ id: flow, vendorOrderId: row.vendorOrderId, currency: 'EGP' as const, flow, amountPiasters: sum, state: 'VERIFIED' as const, isSandbox: true as const, verification: { method: 'AUDITED_FINANCE' as const, reference: `projection:${flow}` } }] : []; });
      const balances = projectFunding({ orderId: row.vendorOrder.orderId, vendorOrderId: row.vendorOrderId, orderVersion: row.orderVersion, currency: 'EGP', mode: row.mode as FundingMode, expectedPiasters: row.expectedPiasters, isSandbox: true }, facts);
      return { id: row.id, customerConsentRecorded: !!row.consent, openClaimCount: openClaims.get(row.id) ?? 0, consent: row.consent, orderId: row.vendorOrder.orderId, regionId: row.vendorOrder.order.regionId, mode: row.mode, currency: row.currency, expectedPiasters: row.expectedPiasters, createdAt: row.createdAt, transferCount: own.reduce((n, g) => n + g._count._all, 0), ...balances, ...(held.has(row.id) ? { merchantReceivedPiasters: null, merchantDuePiasters: null, riderAdvanceRemainingPiasters: null, riderReimbursementDuePiasters: null, platformGoodsLiabilityPiasters: null, customerGoodsDuePiasters: null, customerCodGoodsDuePiasters: null } : {}), projectionBasis: held.has(row.id) ? 'HELD_UNRECONCILED' : 'VERIFIED_FACTS', goodsSettled: !openClaims.has(row.id) && balances.goodsSettled && !held.has(row.id) && !cancelled.has(row.id) && !!row.consent, reconciliationHold: held.has(row.id) || cancelled.has(row.id), reconciliationHoldReason:holdReasons.get(row.id)??null, financiallyComplete: false, feeSettlement: 'NOT_IMPLEMENTED', claimWorkflow: 'CANONICAL_SANDBOX_INCOMING_ONLY', instructionWorkflow: 'OUTGOING_OUTCOMES_WITH_CONFLICT_QUARANTINE', outgoingExecution: 'CANONICAL_SIGNED_MOCK_POSTING_ONLY', isSandbox: true };
    });
  }
  async list(user: Principal, rawRegion: string, rawBefore?: string) {
    this.gate(); this.role(user); const regionId = text(rawRegion, 'regionId', 64), before = rawBefore === undefined ? undefined : text(rawBefore, 'before', 64);
    await this.authorize(user, regionId);
    const result = await this.db.$transaction(async tx => {
      const scope = this.scope(regionId);
      const cursor = before ? await tx.sandboxFundingIntent.findFirst({ where: { AND: [scope, { id: before }] }, select: { id: true, createdAt: true } }) : null;
      if (before && !cursor) throw new NotFoundException();
      const rows = await tx.sandboxFundingIntent.findMany({ where: { AND: [scope, cursor ? { OR: [{ createdAt: { lt: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { lt: cursor.id } }] } : {}] }, select: intentSelect, take: pageSize + 1, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
      return { items: await this.project(tx, rows.slice(0, pageSize)), nextBefore: rows.length > pageSize ? rows[pageSize - 1].id : null, pageSize, isSandbox: true };
    }, { isolationLevel: 'RepeatableRead' });
    await this.authorize(user, regionId); return result;
  }
  async detail(user: Principal, rawId: string, rawBefore?: string) {
    this.gate(); this.role(user); const id = text(rawId, 'intentId', 64), before = rawBefore === undefined ? undefined : text(rawBefore, 'before', 64);
    // Scope the direct target before loading its amounts or journal records.
    const target = await this.db.sandboxFundingIntent.findFirst({ where: { id, isSandbox: true, vendorOrder: { order: { isSandbox: true }, branch: { vendor: { category: { not: 'PHARMACY' } } } } }, select: { vendorOrder: { select: { branch: { select: { regionId: true } }, order: { select: { regionId: true } } } } } });
    if (!target || target.vendorOrder.branch.regionId !== target.vendorOrder.order.regionId) throw new NotFoundException();
    const regionId = target.vendorOrder.order.regionId; await this.authorize(user, regionId);
    const result = await this.db.$transaction(async tx => {
      const row = await tx.sandboxFundingIntent.findFirst({ where: { AND: [this.scope(regionId), { id }] }, select: intentSelect }); if (!row) throw new NotFoundException();
      const cursor = before ? await tx.sandboxFinancialJournal.findFirst({ where: { id: before, intentId: id }, select: { id: true, createdAt: true } }) : null;
      if (before && !cursor) throw new NotFoundException();
      const journals = await tx.sandboxFinancialJournal.findMany({ where: { intentId: id, ...(cursor ? { OR: [{ createdAt: { lt: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { lt: cursor.id } }] } : {}) }, take: pageSize + 1, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { id: true, createdAt: true, reversalOfId: true, reversedBy: { select: { id: true } }, transfer: { select: { flow: true, amountPiasters: true } }, lines: { select: { book: true, account: true, side: true, amountPiasters: true }, orderBy: { id: 'asc' } } } });
      return { intent: (await this.project(tx, [row]))[0], journals: journals.slice(0, pageSize), nextBefore: journals.length > pageSize ? journals[pageSize - 1].id : null, pageSize, isSandbox: true };
    }, { isolationLevel: 'RepeatableRead' });
    await this.authorize(user, regionId); return result;
  }
}
@Controller('api/finance/arrangements')
class FinanceReadController {
  constructor(private readonly reads: FinanceReads) {}
  @Get() @Header('Cache-Control', 'no-store') list(@Req() request: AuthRequest, @Query('regionId') region: string, @Query('before') before?: string) { return this.reads.list(request.principal, region, before); }
  @Get(':id') @Header('Cache-Control', 'no-store') detail(@Req() request: AuthRequest, @Param('id') id: string, @Query('before') before?: string) { return this.reads.detail(request.principal, id, before); }
}
@Module({ controllers: [FinanceReadController], providers: [FinanceReads] })
export class FinanceReadModule {}
