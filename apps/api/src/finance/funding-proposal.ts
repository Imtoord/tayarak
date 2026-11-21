import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Header, Injectable, Module, NotFoundException, Param, Post, Req } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { boolean, integer, object, text } from '../validation';
import { assertSandboxFinance } from './gate';
export const fundingTermsVersion = 'SANDBOX_GOODS_V1';
export const fundingRails: Readonly<Record<string, string>> = Object.freeze({ RIDER_COD: 'CASH_ON_DELIVERY', CUSTOMER_DIRECT: 'SANDBOX_MANUAL', PLATFORM_MERCHANT: 'SANDBOX_PSP', PLATFORM_RIDER: 'SANDBOX_PSP' });
const directions: Record<string, { customerGoodsPayee: string; merchantInitialPayer: string; riderReimbursedBy: string | null; platformGoodsCustody: boolean }> = {
 RIDER_COD: { customerGoodsPayee: 'RIDER', merchantInitialPayer: 'RIDER', riderReimbursedBy: 'CUSTOMER', platformGoodsCustody: false },
 CUSTOMER_DIRECT: { customerGoodsPayee: 'MERCHANT', merchantInitialPayer: 'CUSTOMER', riderReimbursedBy: null, platformGoodsCustody: false },
 PLATFORM_MERCHANT: { customerGoodsPayee: 'PLATFORM', merchantInitialPayer: 'PLATFORM', riderReimbursedBy: null, platformGoodsCustody: true },
 PLATFORM_RIDER: { customerGoodsPayee: 'PLATFORM', merchantInitialPayer: 'RIDER', riderReimbursedBy: 'PLATFORM', platformGoodsCustody: true },
};
@Injectable()
class FundingProposals {
 constructor(private readonly db: PrismaService, private readonly mutations: Mutations) {}
 private customer(user: Principal) { if (user.role !== 'CUSTOMER') throw new ForbiddenException(); }
 private async owner(user: Principal, vendorOrderId: string) {
  this.customer(user);
  if (!await this.db.user.findFirst({ where: { id: user.id, role: 'CUSTOMER', isActive: true } })) throw new NotFoundException();
  const row = await this.db.vendorOrder.findFirst({ where: { id: vendorOrderId, order: { customerId: user.id, isSandbox: true }, branch: { vendor: { category: { not: 'PHARMACY' } } } }, select: { orderId: true, itemTotalPiasters: true, branch: { select: { id: true, label: true, vendor: { select: { name: true } } } }, order: { select: { version: true, status: true } } } });
  if (!row) throw new NotFoundException(); return row;
 }
 async read(user: Principal, rawId: string) {
  assertSandboxFinance(); const id = text(rawId,'vendorOrderId',64); const current = await this.owner(user,id);
  const intent = await this.db.sandboxFundingIntent.findUnique({ where: { vendorOrderId: id }, select: { id: true, mode: true, currency: true, expectedPiasters: true, orderVersion: true, consent: { select: { rail: true, termsVersion: true, acceptedAt: true } } } });
  await this.owner(user,id);
  return { intent, termsVersion: fundingTermsVersion, options: Object.entries(fundingRails).map(([mode,rail]) => ({ mode,rail,...directions[mode] })), merchant: { id: current.branch.id, label: current.branch.label, vendorName: current.branch.vendor.name }, snapshot: { orderVersion: current.order.version, orderStatus: current.order.status, goodsPiasters: current.itemTotalPiasters, currency: 'EGP' }, isSandbox: true, transfersEnabled: false, requiresPaymentVerification: true };
 }
 async propose(user: Principal, rawId: string, key: unknown, body: unknown) {
  assertSandboxFinance(true); const id = text(rawId,'vendorOrderId',64); const target = await this.owner(user,id);
  const input = object(body,['mode','rail','expectedOrderVersion','expectedGoodsPiasters','termsVersion','consent']);
  const mode = text(input.mode,'mode',40), rail = text(input.rail,'rail',40);
  const version = integer(input.expectedOrderVersion,'expectedOrderVersion'), expected = integer(input.expectedGoodsPiasters,'expectedGoodsPiasters');
  if (!Object.hasOwn(fundingRails,mode) || rail !== fundingRails[mode] || input.termsVersion !== fundingTermsVersion || !boolean(input.consent,'consent')) throw new BadRequestException('Exact sandbox terms/rail and customer consent required');
  const replay = await this.mutations.replay(user,key,`sandbox-funding:${id}:consent`,body); if (replay) return replay;
  return this.mutations.run(user,key,`sandbox-funding:${id}:consent`,body,async tx => {
   await tx.$queryRaw`SELECT id FROM "Order" WHERE id=${target.orderId} FOR UPDATE`;
   if (!await tx.user.findFirst({ where: { id: user.id, role: 'CUSTOMER', isActive: true } })) throw new NotFoundException();
   const vendor = await tx.vendorOrder.findFirst({ where: { id, order: { customerId: user.id, isSandbox: true, region: { isActive: true } }, branch: { isActive: true, vendor: { isActive: true, category: { not: 'PHARMACY' } } } }, include: { order: { include: { cancellations: { where: { status: { in: ['REQUESTED','PROCESSING','DISPUTED'] } } } } }, branch: true } });
   if (!vendor || vendor.branch.regionId !== vendor.order.regionId) throw new NotFoundException();
   if (!['PENDING_CONFIRMATION','CONFIRMED'].includes(vendor.order.status) || vendor.order.cancellations.length) throw new ConflictException('New funding directions unavailable after cancellation or operational progress');
   if (vendor.order.version !== version || vendor.itemTotalPiasters !== expected) throw new ConflictException('Order/amount changed; refresh and consent again');
   if (await tx.dispatchAssignment.count({ where: { orderId: target.orderId } }) || await tx.merchantPayment.count({ where: { vendorOrderId: id, OR: [{ paidAt: { not: null } }, { status: { not: 'UNPAID' } }] } })) throw new ConflictException('Existing assignment/payment requires reviewed reconciliation');
   if (await tx.sandboxFundingIntent.count({ where: { vendorOrderId: id } })) throw new ConflictException('An immutable arrangement already exists; review it before changing funding');
   const intent = await tx.sandboxFundingIntent.create({ data: { vendorOrderId: id, orderVersion: version, expectedPiasters: expected, mode, createdById: user.id, consent: { create: { customerId: user.id, merchantBranchId: vendor.branchId, rail, termsVersion: fundingTermsVersion } } }, include: { consent: { select: { rail: true, termsVersion: true, acceptedAt: true } } } });
   await tx.auditLog.create({ data: { actorId: user.id, action: 'SANDBOX_FUNDING_CONSENT_RECORDED', entityKind: 'SandboxFundingIntent', entityId: intent.id, detailJson: { mode,rail,termsVersion: fundingTermsVersion,expectedPiasters: expected,orderVersion: version } } });
   return { id: intent.id, vendorOrderId: id, mode, rail, directions: directions[mode], merchant: { id: vendor.branchId, label: vendor.branch.label }, currency: 'EGP', expectedPiasters: expected, orderVersion: version, consent: intent.consent, status: 'CONSENT_RECORDED', isSandbox: true, verifiedFunds: false, transfersEnabled: false, requiresPaymentVerification: true };
  });
 }
}
@Controller('api/vendor-orders/:id/funding-arrangement')
class FundingProposalController {
 constructor(private readonly proposals: FundingProposals) {}
 @Get() @Header('Cache-Control','no-store') read(@Req() r: AuthRequest,@Param('id') id: string) { return this.proposals.read(r.principal,id); }
 @Post() @Header('Cache-Control','no-store') propose(@Req() r: AuthRequest,@Param('id') id: string,@Body() b: unknown) { return this.proposals.propose(r.principal,id,r.headers['idempotency-key'],b); }
}
@Module({ controllers: [FundingProposalController], providers: [FundingProposals, Mutations] })
export class FundingProposalModule {}
