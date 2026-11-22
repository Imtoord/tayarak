import { Body, ConflictException, Controller, ForbiddenException, Get, Header, HttpException, Injectable, Module, NotFoundException, Param, Post, Query, Req } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { integer, object, text } from '../validation';
import { assertSandboxFinance } from './gate';
const include = { vendorOrder: { include: { branch: { include: { vendor: true } }, order: true } }, consent: true } satisfies Prisma.SandboxFundingIntentInclude;
type Tx = Prisma.TransactionClient;
const claimSelect = { id: true, intentId: true, submittedById: true, riderId: true, flow: true, amountPiasters: true, createdAt: true, events: { take: 1, orderBy: { version: 'desc' as const }, select: { state: true, version: true } } };
const dto = (row: { id: string; flow: string; amountPiasters: number; createdAt: Date; submittedById: string; events: { state: string; version: number }[] }, actorId?: string) => ({ id: row.id, flow: row.flow, amountPiasters: row.amountPiasters, createdAt: row.createdAt, createdAtCairo: new Intl.DateTimeFormat('ar-EG',{timeZone:'Africa/Cairo',dateStyle:'short',timeStyle:'short'}).format(row.createdAt), state: row.events[0].state, version: row.events[0].version, canWithdraw: row.submittedById === actorId && ['SUBMITTED','VERIFICATION_PENDING'].includes(row.events[0].state), verifiedFunds: false, isSandbox: true });
@Injectable()
class FundingClaims {
 constructor(private readonly db: PrismaService, private readonly mutations: Mutations) {}
 private async scope(tx: Tx, user: Principal, id: string) {
  if (!await tx.user.findFirst({ where: { id: user.id, role: user.role, isActive: true } })) throw new NotFoundException();
  const intent = await tx.sandboxFundingIntent.findUnique({ where: { id }, include });
  if (!intent || !intent.consent || !intent.isSandbox || !intent.vendorOrder.order.isSandbox || intent.vendorOrder.branch.vendor.category === 'PHARMACY' || intent.vendorOrder.branch.regionId !== intent.vendorOrder.order.regionId) throw new NotFoundException();
  const v = intent.vendorOrder, order = v.order;
  if (intent.consent.merchantBranchId !== v.branchId || intent.consent.customerId !== order.customerId) throw new NotFoundException();
  const assignment = await tx.dispatchAssignment.findFirst({ where: { orderId: order.id, active: true }, include: { route: { include: { rider: { include: { user: true } } } } } });
  const rider = assignment?.route.rider;
  const accepted = rider && rider.regionId === order.regionId && rider.user.isActive && rider.user.role === 'RIDER' ? rider : null;
  let allowed = user.role === 'CUSTOMER' && order.customerId === user.id;
  if (user.role === 'RIDER') allowed = accepted?.userId === user.id;
  if (user.role === 'MERCHANT') allowed = !!await tx.branchMembership.findUnique({ where: { userId_branchId: { userId: user.id, branchId: v.branchId } } });
  if (['FINANCE','ADMIN','SUPER_ADMIN'].includes(user.role)) allowed = user.role === 'SUPER_ADMIN' || !!await tx.regionMembership.findUnique({ where: { userId_regionId: { userId: user.id, regionId: order.regionId } } });
  if (!allowed) throw new NotFoundException();
  return { intent, rider: accepted };
 }
 private visible(user: Principal, claim: { submittedById: string; riderId: string | null; flow: string }, riderId?: string) {
  if (user.role === 'MERCHANT') return ['RIDER_TO_MERCHANT','CUSTOMER_TO_MERCHANT'].includes(claim.flow);
  if (user.role === 'RIDER') return claim.riderId === riderId;
  return true;
 }
 async riderList(user: Principal, before?: string) {
  assertSandboxFinance(); if (user.role !== 'RIDER') throw new ForbiddenException(); if (before !== undefined) text(before,'before',64);
  const own = async (tx: Tx) => {
   if (!await tx.user.findFirst({where:{id:user.id,role:'RIDER',isActive:true}})) throw new NotFoundException();
   const rider=await tx.rider.findUnique({where:{userId:user.id},select:{id:true,regionId:true}});if(!rider)throw new NotFoundException();return rider;
  };
  const accepted = (rider: { id: string; regionId: string }): Prisma.SandboxFundingIntentWhereInput => ({
   isSandbox: true,
   consent: { isNot: null },
   vendorOrder: {
    branch: { regionId: rider.regionId, vendor: { category: { not: 'PHARMACY' } } },
    order: {
     isSandbox: true, regionId: rider.regionId,
     dispatchAssignment: { is: { active: true, route: {
      riderId: rider.id,
      rider: { regionId: rider.regionId, user: { role: 'RIDER', isActive: true } },
     } } },
    },
   },
  });
  const result=await this.db.$transaction(async tx=>{
   const rider=await own(tx);
   const where=accepted(rider);
   const cursor=before?await tx.sandboxFundingIntent.findFirst({where:{AND:[where,{id:before}]},select:{id:true,createdAt:true}}):null;if(before&&!cursor)throw new NotFoundException();
   const rows=await tx.sandboxFundingIntent.findMany({where:{AND:[where,cursor?{OR:[{createdAt:{lt:cursor.createdAt}},{createdAt:cursor.createdAt,id:{lt:cursor.id}}]}:{}]},take:21,orderBy:[{createdAt:'desc'},{id:'desc'}],select:{id:true,vendorOrderId:true,mode:true,expectedPiasters:true,vendorOrder:{select:{branch:{select:{label:true,vendor:{select:{name:true}}}}}}}});
   return {rider,items:rows.slice(0,20).map(r=>({id:r.id,vendorOrderId:r.vendorOrderId,mode:r.mode,expectedPiasters:r.expectedPiasters,currency:'EGP',branchLabel:r.vendorOrder.branch.label,merchantName:r.vendorOrder.branch.vendor.name,isSandbox:true})),nextBefore:rows.length>20?rows[19].id:null,isSandbox:true,paymentInstructions:false};
  },{isolationLevel:'RepeatableRead'});
  const current=await own(this.db);if(current.id!==result.rider.id||current.regionId!==result.rider.regionId)throw new ConflictException('Rider scope changed; reload');
  if (result.items.length) {
   const verified = await this.db.$queryRaw<{ count: number }[]>`
    SELECT count(*)::int AS count FROM "SandboxFundingIntent" i JOIN "SandboxFundingConsent" c ON c."intentId"=i.id
    JOIN "VendorOrder" v ON v.id=i."vendorOrderId" JOIN "Order" o ON o.id=v."orderId"
    JOIN "VendorBranch" b ON b.id=v."branchId" JOIN "Vendor" m ON m.id=b."vendorId"
    JOIN "DispatchAssignment" a ON a."orderId"=o.id JOIN "DispatchRoute" route ON route.id=a."routeId"
    JOIN "Rider" r ON r.id=route."riderId" JOIN "User" u ON u.id=r."userId"
    WHERE i.id IN (${Prisma.join(result.items.map(item=>item.id))}) AND i."isSandbox" AND o."isSandbox" AND a.active
    AND r.id=${current.id} AND u.id=${user.id} AND u.role='RIDER' AND u."isActive"
    AND r."regionId"=${current.regionId} AND r."regionId"=o."regionId" AND b."regionId"=o."regionId"
    AND m.category<>'PHARMACY' AND c."customerId"=o."customerId" AND c."merchantBranchId"=v."branchId"`;
   if (verified[0].count !== result.items.length) throw new NotFoundException();
  }
  return {items:result.items,nextBefore:result.nextBefore,isSandbox:true,paymentInstructions:false};
 }
 async vendor(user: Principal, vendorId: string, before?: string) {
  assertSandboxFinance(); text(vendorId,'vendorOrderId',64);
  const intent = await this.db.sandboxFundingIntent.findUnique({ where: { vendorOrderId: vendorId }, select: { id: true } });
  if (!intent) throw new NotFoundException();
  return this.list(user,intent.id,before);
 }
 async list(user: Principal, id: string, before?: string) {
  assertSandboxFinance(); text(id,'intentId',64); if (before !== undefined) text(before,'before',64);
  const result = await this.db.$transaction(async tx => {
   const scope = await this.scope(tx,user,id);
   const visible: Prisma.SandboxFundingClaimWhereInput = user.role === 'MERCHANT' ? { flow: { in: ['RIDER_TO_MERCHANT','CUSTOMER_TO_MERCHANT'] } } : user.role === 'RIDER' ? { riderId: scope.rider!.id } : {};
   const cursor = before ? await tx.sandboxFundingClaim.findFirst({ where: { id: before, intentId: id, ...visible }, select: { createdAt: true, id: true } }) : null;
   if (before && !cursor) throw new NotFoundException();
   const rows = await tx.sandboxFundingClaim.findMany({ where: { intentId: id, ...visible, ...(cursor ? { OR: [{ createdAt: { lt: cursor.createdAt } }, { createdAt: cursor.createdAt, id: { lt: cursor.id } }] } : {}) }, select: claimSelect, take: 21, orderBy: [{ createdAt: 'desc' },{ id: 'desc' }] });
   return { items: rows.slice(0,20).map(row => dto(row,user.id)), nextBefore: rows.length > 20 ? rows[19].id : null, verifiedFunds: false, isSandbox: true };
  }, { isolationLevel: 'RepeatableRead' });
  await this.scope(this.db,user,id); return result;
 }
 async submit(user: Principal, id: string, key: unknown, body: unknown) {
  assertSandboxFinance(true); text(id,'intentId',64); if (!['CUSTOMER','RIDER'].includes(user.role)) throw new ForbiddenException();
  const input = object(body,['flow','amountPiasters','evidenceToken']); const flow = text(input.flow,'flow',40), amount = integer(input.amountPiasters,'amountPiasters',1), token = text(input.evidenceToken,'evidenceToken',110);
  if (!/^sandbox_[A-Za-z0-9_-]{16,100}$/.test(token)) throw new ConflictException('Opaque sandbox evidence token required; no uploads/URLs/bank data');
  const initial = await this.scope(this.db,user,id);
  return this.mutations.run(user,key,`funding-claim:${id}`,body,async tx => {
   // Serialize actor abuse checks before parent locks; exact-key replay happens
   // inside Mutations before any additional claim is created.
   await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtextextended(${`claim-actor:${user.id}`},0))`;
   await tx.$queryRaw`SELECT id FROM "Order" WHERE id=${initial.intent.vendorOrder.orderId} FOR UPDATE`;
   const scope = await this.scope(tx,user,id), intent = scope.intent;
   const permitted = user.role === 'RIDER' ? flow === 'RIDER_TO_MERCHANT' && ['RIDER_COD','PLATFORM_RIDER'].includes(intent.mode) : flow === 'CUSTOMER_TO_RIDER' && intent.mode === 'RIDER_COD' || flow === 'CUSTOMER_TO_MERCHANT' && intent.mode === 'CUSTOMER_DIRECT' || flow === 'CUSTOMER_TO_PLATFORM' && ['PLATFORM_MERCHANT','PLATFORM_RIDER'].includes(intent.mode);
   if (!permitted || amount > intent.expectedPiasters) throw new ConflictException('Claim conflicts with agreed funding');
   if (['RIDER_TO_MERCHANT','CUSTOMER_TO_RIDER'].includes(flow) && !scope.rider) throw new ConflictException('Accepted rider required');
   if (await tx.sandboxFundingClaim.count({ where: { submittedById: user.id, intentId: id, createdAt: { gt: new Date(Date.now()-3600000) } } }) >= 10) throw new HttpException('Sandbox claim rate limit for this arrangement',429);
   const claim = await tx.sandboxFundingClaim.create({ data: { intentId: id, submittedById: user.id, payerUserId: user.id, merchantBranchId: intent.vendorOrder.branchId, riderId: ['RIDER_TO_MERCHANT','CUSTOMER_TO_RIDER'].includes(flow) ? scope.rider!.id : null, flow, amountPiasters: amount, evidenceDigest: createHash('sha256').update(token).digest('hex'), events: { create: { version: 1, state: 'SUBMITTED', actorId: user.id } } }, select: claimSelect });
   await tx.auditLog.create({ data: { actorId: user.id, action: 'SANDBOX_CLAIM_SUBMITTED', entityKind: 'SandboxFundingClaim', entityId: claim.id } }); return dto(claim,user.id);
  });
 }
 async review(user: Principal, id: string, key: unknown, body: unknown) {
  assertSandboxFinance(true); text(id,'claimId',64); const input = object(body,['expectedVersion','state']); const expected = integer(input.expectedVersion,'expectedVersion',1), state = text(input.state,'state',40);
  if (!['WITHDRAWN','VERIFICATION_PENDING','REJECTED'].includes(state)) throw new ConflictException('Claims cannot verify or settle money');
  const claim = await this.db.sandboxFundingClaim.findUnique({ where: { id }, select: claimSelect }); if (!claim) throw new NotFoundException();
  const initial = await this.scope(this.db,user,claim.intentId);
  if (!this.visible(user,claim,initial.rider?.id) || (state === 'WITHDRAWN' ? claim.submittedById !== user.id : !['FINANCE','ADMIN','SUPER_ADMIN'].includes(user.role))) throw new ForbiddenException();
  return this.mutations.run(user,key,`funding-claim:${id}:review`,body,async tx => {
   await tx.$queryRaw`SELECT id FROM "Order" WHERE id=${initial.intent.vendorOrder.orderId} FOR UPDATE`;
   await this.scope(tx,user,claim.intentId);
   const current = await tx.sandboxFundingClaimEvent.findFirstOrThrow({ where: { claimId: id }, orderBy: { version: 'desc' } });
   if (current.version !== expected || ['REJECTED','WITHDRAWN'].includes(current.state) || current.state === state) throw new ConflictException('Claim state changed; refresh');
   await tx.sandboxFundingClaimEvent.create({ data: { claimId: id, version: expected+1, state, actorId: user.id } });
   await tx.auditLog.create({ data: { actorId: user.id, action: `SANDBOX_CLAIM_${state}`, entityKind: 'SandboxFundingClaim', entityId: id } });
   return { id, state, version: expected+1, verifiedFunds: false, isSandbox: true };
  });
 }
}
@Controller('api/finance')
class ClaimController {
 constructor(private readonly claims: FundingClaims) {}
 @Get('rider/arrangements') @Header('Cache-Control','no-store') rider(@Req() r: AuthRequest,@Query('before') before?: string) { return this.claims.riderList(r.principal,before); }
 @Get('arrangements/:id/claims') @Header('Cache-Control','no-store') list(@Req() r: AuthRequest,@Param('id') id: string,@Query('before') before?: string) { return this.claims.list(r.principal,id,before); }
 @Post('arrangements/:id/claims') @Header('Cache-Control','no-store') submit(@Req() r: AuthRequest,@Param('id') id: string,@Body() body: unknown) { return this.claims.submit(r.principal,id,r.headers['idempotency-key'],body); }
 @Post('claims/:id/review') @Header('Cache-Control','no-store') review(@Req() r: AuthRequest,@Param('id') id: string,@Body() body: unknown) { return this.claims.review(r.principal,id,r.headers['idempotency-key'],body); }
}
@Controller('api/vendor-orders/:id/funding-claims')
class VendorClaimController {
 constructor(private readonly claims: FundingClaims) {}
 @Get() @Header('Cache-Control','no-store') list(@Req() r: AuthRequest,@Param('id') id: string,@Query('before') before?: string) { return this.claims.vendor(r.principal,id,before); }
}
@Module({controllers:[ClaimController,VendorClaimController],providers:[FundingClaims,Mutations]})
export class FundingClaimsModule {}
