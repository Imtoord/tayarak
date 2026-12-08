import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Header, HttpException, Injectable, Module, NotFoundException, Param, Post, Query, Req, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, createHmac } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { integer, object, text } from '../validation';
import { assertSandboxFinance } from './gate';
import { InvalidSandboxProviderEvent, verifySandboxProviderEvent } from './sandbox-provider';
import { Flow, FundingMode, Transfer, transferJournal } from './funding';
import { riderReservedCash } from './rider-cash';
import { requestOrigin } from '../request-context';
const include = { vendorOrder: { include: { branch: { include: { vendor: true } }, order: true } }, consent: true } satisfies Prisma.SandboxFundingIntentInclude;
type Tx = Prisma.TransactionClient;
const claimSelect = { id: true, intentId: true, submittedById: true, riderId: true, flow: true, amountPiasters: true, createdAt: true, acknowledgement: { select: { claimId: true } }, events: { take: 1, orderBy: { version: 'desc' as const }, select: { state: true, version: true } } };
const dto = (row: { id: string; flow: string; amountPiasters: number; createdAt: Date; submittedById: string; acknowledgement?: { claimId: string } | null; events: { state: string; version: number }[] }, user?: Principal) => ({ id: row.id, flow: row.flow, amountPiasters: row.amountPiasters, createdAt: row.createdAt, createdAtCairo: new Intl.DateTimeFormat('ar-EG-u-nu-latn',{timeZone:'Africa/Cairo',dateStyle:'short',timeStyle:'short'}).format(row.createdAt), state: row.events[0].state, version: row.events[0].version, canWithdraw: row.submittedById === user?.id && ['SUBMITTED','VERIFICATION_PENDING'].includes(row.events[0].state), acknowledgedByMerchant: !!row.acknowledgement && ['CUSTOMER_TO_MERCHANT','RIDER_TO_MERCHANT'].includes(row.flow), acknowledgedByPayee: !!row.acknowledgement, canAcknowledge: (user?.role === 'MERCHANT' && ['CUSTOMER_TO_MERCHANT','RIDER_TO_MERCHANT'].includes(row.flow) || user?.role === 'RIDER' && row.flow === 'CUSTOMER_TO_RIDER' || !!user && ['FINANCE','ADMIN','SUPER_ADMIN'].includes(user.role) && row.flow === 'CUSTOMER_TO_PLATFORM') && !row.acknowledgement && ['SUBMITTED','VERIFICATION_PENDING'].includes(row.events[0].state), verifiedFunds: row.events[0].state === 'CONFIRMED', isSandbox: true });
@Injectable()
class FundingClaims {
 constructor(private readonly db: PrismaService, private readonly mutations: Mutations) {}
 private readonly confirmationAttempts=new Map<string,{count:number;until:number}>();
 private limitConfirmation(user: Principal,id:string) {
  const now=Date.now();for(const [k,v] of this.confirmationAttempts)if(v.until<=now)this.confirmationAttempts.delete(k);
  const key=user.id+':'+id,entry=this.confirmationAttempts.get(key)??{count:0,until:now+60000};
  if(!this.confirmationAttempts.has(key)&&this.confirmationAttempts.size>=10000)throw new HttpException('Sandbox confirmation capacity',429);
  this.confirmationAttempts.set(key,entry);if(++entry.count>20)throw new HttpException('Sandbox claim confirmation rate limit',429);
 }

 private async scope(tx: Tx, user: Principal, id: string) {
  if (!await tx.user.findFirst({ where: { id: user.id, role: user.role, isActive: true } })) throw new NotFoundException();
  const intent = await tx.sandboxFundingIntent.findUnique({ where: { id }, include });
  if (!intent || !intent.consent || !intent.isSandbox || !intent.vendorOrder.order.isSandbox || intent.vendorOrder.branch.vendor.category === 'PHARMACY' || intent.vendorOrder.branch.regionId !== intent.vendorOrder.order.regionId) throw new NotFoundException();
  const v = intent.vendorOrder, order = v.order;
  if (intent.consent.merchantBranchId !== v.branchId || intent.consent.customerId !== order.customerId) throw new NotFoundException();
  const assignment = await tx.dispatchAssignment.findFirst({ where: { orderId: order.id, active: true }, include: { route: { include: { rider: { include: { user: true } } } } } });
  const rider = assignment?.route.rider;
  // After delivery the immutable completion names the Rider who may still be repaid.
  const completion = assignment ? null : await tx.sandboxDeliveryCompletion.findUnique({ where: { orderId: order.id }, select: { rider: { include: { user: true } } } });
  const delivered = completion?.rider.user.isActive && completion.rider.user.role === 'RIDER' ? completion.rider : null;
  const accepted = rider && rider.regionId === order.regionId && rider.user.isActive && rider.user.role === 'RIDER' ? rider : delivered;
  let allowed = user.role === 'CUSTOMER' && order.customerId === user.id;
  if (user.role === 'RIDER') allowed = accepted?.userId === user.id;
  if (user.role === 'MERCHANT') allowed = !!await tx.branchMembership.findUnique({ where: { userId_branchId: { userId: user.id, branchId: v.branchId } } });
  if (['FINANCE','ADMIN','SUPER_ADMIN'].includes(user.role)) allowed = user.role === 'SUPER_ADMIN' || !!await tx.regionMembership.findUnique({ where: { userId_regionId: { userId: user.id, regionId: order.regionId } } });
  if (!allowed) throw new NotFoundException();
  return { intent, rider: accepted, delivered: !!delivered };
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
     OR: [{ dispatchAssignment: { is: { active: true, route: {
      riderId: rider.id,
      rider: { regionId: rider.regionId, user: { role: 'RIDER', isActive: true } },
     } } } }, { deliveryCompletion: { is: { riderId: rider.id } } }],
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
    LEFT JOIN "SandboxDeliveryCompletion" done ON done."orderId"=o.id
    JOIN "Rider" r ON r.id=COALESCE(done."riderId",route."riderId") JOIN "User" u ON u.id=r."userId"
    WHERE i.id IN (${Prisma.join(result.items.map(item=>item.id))}) AND i."isSandbox" AND o."isSandbox" AND (a.active OR done.id IS NOT NULL)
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
   return { items: rows.slice(0,20).map(row => dto(row,user)), nextBefore: rows.length > 20 ? rows[19].id : null, verifiedFunds: rows.slice(0,20).some(row=>row.events[0].state==='CONFIRMED'), isSandbox: true };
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
   if (!permitted || amount > intent.expectedPiasters || scope.delivered && flow !== 'CUSTOMER_TO_RIDER') throw new ConflictException('Claim conflicts with agreed funding');
   if (['RIDER_TO_MERCHANT','CUSTOMER_TO_RIDER'].includes(flow) && !scope.rider) throw new ConflictException('Accepted rider required');
   if (await tx.sandboxFundingClaim.count({ where: { submittedById: user.id, intentId: id, createdAt: { gt: new Date(Date.now()-3600000) } } }) >= 10) throw new HttpException('Sandbox claim rate limit for this arrangement',429);
   const claim = await tx.sandboxFundingClaim.create({ data: { intentId: id, submittedById: user.id, payerUserId: user.id, merchantBranchId: intent.vendorOrder.branchId, riderId: ['RIDER_TO_MERCHANT','CUSTOMER_TO_RIDER'].includes(flow) ? scope.rider!.id : null, flow, amountPiasters: amount, evidenceDigest: createHash('sha256').update(token).digest('hex'), events: { create: { version: 1, state: 'SUBMITTED', actorId: user.id } } }, select: claimSelect });
   await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: 'SANDBOX_CLAIM_SUBMITTED', entityKind: 'SandboxFundingClaim', entityId: claim.id } }); return dto(claim,user);
  });
 }
 private async fundingOpen(tx: Tx, user: Principal, claimId: string) {
  const claim=await tx.sandboxFundingClaim.findUnique({where:{id:claimId},include:{events:{orderBy:{version:'desc'},take:1},acknowledgement:true}});
  if(!claim)throw new NotFoundException();
  const scope=await this.scope(tx,user,claim.intentId),intent=scope.intent,order=intent.vendorOrder.order;
  const direct=claim.flow==='CUSTOMER_TO_MERCHANT'&&intent.mode==='CUSTOMER_DIRECT'&&claim.riderId===null&&claim.payerUserId===order.customerId;
  const platform=claim.flow==='CUSTOMER_TO_PLATFORM'&&['PLATFORM_MERCHANT','PLATFORM_RIDER'].includes(intent.mode)&&claim.riderId===null&&claim.payerUserId===order.customerId;
  const riderFlow=claim.flow==='RIDER_TO_MERCHANT'&&['RIDER_COD','PLATFORM_RIDER'].includes(intent.mode)||claim.flow==='CUSTOMER_TO_RIDER'&&intent.mode==='RIDER_COD'&&claim.payerUserId===order.customerId;
  if(claim.merchantBranchId!==intent.consent!.merchantBranchId||!direct&&!platform&&(!riderFlow||!scope.rider||claim.riderId!==scope.rider.id||claim.flow==='RIDER_TO_MERCHANT'&&claim.payerUserId!==scope.rider.userId))throw new ConflictException('Exact supported claim and accepted rider required');
  if(!direct&&!platform)await tx.$queryRaw`SELECT id FROM "Rider" WHERE id=${claim.riderId} FOR UPDATE`;

  if(!['SUBMITTED','VERIFICATION_PENDING'].includes(claim.events[0].state)||!(scope.delivered&&claim.flow==='CUSTOMER_TO_RIDER'&&order.status==='DELIVERED'&&intent.vendorOrder.status==='DELIVERED')&&(!['PENDING_CONFIRMATION','CONFIRMED','PICKING_UP','OUT_FOR_DELIVERY'].includes(order.status)||!['PENDING','ACCEPTED','PREPARING','READY','PICKED_UP'].includes(intent.vendorOrder.status))||await tx.cancellationRequest.count({where:{orderId:order.id}})||await tx.sandboxFinancialJournal.count({where:{intentId:intent.id,reversalOfId:{not:null}}})||await tx.merchantPayment.count({where:{vendorOrderId:intent.vendorOrderId,OR:[{status:{not:'UNPAID'}},{paidAt:{not:null}}]}})||!await tx.user.findFirst({where:{id:claim.payerUserId,role:claim.flow==='RIDER_TO_MERCHANT'?'RIDER':'CUSTOMER',isActive:true}}))throw new ConflictException('Financial context changed; reconciliation required');
  return {claim,intent,rider:scope.rider};
 }
 async acknowledge(user: Principal, id: string, key: unknown, body: unknown) {
  assertSandboxFinance(true);if(!['MERCHANT','RIDER','FINANCE','ADMIN','SUPER_ADMIN'].includes(user.role))throw new ForbiddenException();text(id,'claimId',64);
  const input=object(body,['expectedVersion','amountPiasters','acknowledge']);const expected=integer(input.expectedVersion,'expectedVersion',1),amount=integer(input.amountPiasters,'amountPiasters',1);if(input.acknowledge!==true)throw new BadRequestException('Explicit sandbox acknowledgement required');
  const initial=await this.db.sandboxFundingClaim.findUnique({where:{id}});if(!initial)throw new NotFoundException();if(initial.flow==='CUSTOMER_TO_PLATFORM'?!['FINANCE','ADMIN','SUPER_ADMIN'].includes(user.role):initial.flow==='CUSTOMER_TO_RIDER'?user.role!=='RIDER':user.role!=='MERCHANT')throw new ForbiddenException();const scope=await this.scope(this.db,user,initial.intentId);
  return this.mutations.run(user,key,`funding-ack:${id}`,body,async tx=>{
   await tx.$queryRaw`SELECT id FROM "Order" WHERE id=${scope.intent.vendorOrder.orderId} FOR UPDATE`;
   const {claim,rider}=await this.fundingOpen(tx,user,id);
   if(claim.flow==='CUSTOMER_TO_PLATFORM'?!['FINANCE','ADMIN','SUPER_ADMIN'].includes(user.role):claim.flow==='CUSTOMER_TO_RIDER'?user.role!=='RIDER'||rider?.userId!==user.id:user.role!=='MERCHANT')throw new ForbiddenException();
   if(claim.events[0].version!==expected||claim.amountPiasters!==amount||claim.payerUserId===user.id||claim.acknowledgement)throw new ConflictException('Claim acknowledgement changed; refresh');
   await tx.sandboxFundingAcknowledgement.create({data:{claimId:id,actorId:user.id,claimVersion:expected}});
   await tx.auditLog.create({data:{...requestOrigin(),actorId:user.id,action:'SANDBOX_PAYEE_ACKNOWLEDGED',entityKind:'SandboxFundingClaim',entityId:id}});
   return {id,acknowledgedByPayee:true,acknowledgedByMerchant:['CUSTOMER_TO_MERCHANT','RIDER_TO_MERCHANT'].includes(claim.flow),verifiedFunds:false,isSandbox:true};
  });
 }
 async confirm(user: Principal, id: string, key: unknown, body: unknown) {
  assertSandboxFinance(true);if(!['FINANCE','ADMIN','SUPER_ADMIN'].includes(user.role))throw new ForbiddenException();text(id,'claimId',64);this.limitConfirmation(user,id);
  const input=object(body,['expectedVersion','eventBody','signature']);const expected=integer(input.expectedVersion,'expectedVersion',1);
  if(typeof input.eventBody!=='string'||Buffer.byteLength(input.eventBody,'utf8')>4096||typeof input.signature!=='string')throw new BadRequestException('Invalid sandbox event');
  let event;try{event=verifySandboxProviderEvent(Buffer.from(input.eventBody,'utf8'),input.signature);}catch(e){if(e instanceof InvalidSandboxProviderEvent)throw new BadRequestException('Invalid sandbox event');throw e;}
  const digest=createHash('sha256').update(input.eventBody,'utf8').digest('hex');
  const initial=await this.db.sandboxFundingClaim.findUnique({where:{id}});if(!initial)throw new NotFoundException();const scope=await this.scope(this.db,user,initial.intentId);
  if(event.claimId!==id||event.intentId!==initial.intentId||event.flow!==initial.flow||!['CUSTOMER_TO_MERCHANT','RIDER_TO_MERCHANT','CUSTOMER_TO_RIDER','CUSTOMER_TO_PLATFORM'].includes(event.flow)||event.amountPiasters!==initial.amountPiasters||event.payerId!==(initial.flow==='RIDER_TO_MERCHANT'?initial.riderId:initial.payerUserId)||event.payeeId!==(initial.flow==='CUSTOMER_TO_PLATFORM'?'TAYARAK_SANDBOX_PLATFORM':initial.flow==='CUSTOMER_TO_RIDER'?initial.riderId:initial.merchantBranchId))throw new ConflictException('Signed event does not match exact claim');
  return this.mutations.run(user,key,`funding-confirm:${id}`,body,async tx=>{
   await tx.$queryRaw`SELECT id FROM "Order" WHERE id=${scope.intent.vendorOrder.orderId} FOR UPDATE`;
   await this.scope(tx,user,initial.intentId);
   const previous=await tx.sandboxFundingConfirmation.findFirst({where:{OR:[{claimId:id},{eventId:event.eventId}]}});
   const response=(transferId:string)=>({id,transferId,state:'CONFIRMED',version:expected+1,verifiedFunds:true,isSandbox:true});
   if(previous){if(previous.claimId!==id||previous.eventId!==event.eventId||previous.payloadDigest!==digest||previous.claimVersion!==expected)throw new ConflictException('Provider event or claim already consumed');return response(previous.transferId);}
   const {claim,intent,rider}=await this.fundingOpen(tx,user,id),ack=claim.acknowledgement;
   if(claim.events[0].version!==expected||!ack||event.occurredAt<intent.consent!.acceptedAt.toISOString())throw new ConflictException('Current exact merchant acknowledgement required');
   const payeeValid=claim.flow==='CUSTOMER_TO_PLATFORM'?!!await tx.user.findFirst({where:{id:ack.actorId,isActive:true,OR:[{role:'SUPER_ADMIN'},{role:{in:['FINANCE','ADMIN']},regions:{some:{regionId:intent.vendorOrder.order.regionId}}}]}}):claim.flow==='CUSTOMER_TO_RIDER'?ack.actorId===rider?.userId:!!await tx.user.findFirst({where:{id:ack.actorId,role:'MERCHANT',isActive:true,branches:{some:{branchId:claim.merchantBranchId}}}});
   if(!payeeValid||[claim.payerUserId,ack.actorId].includes(user.id)||(await this.activatedBy(tx,user,[claim.payerUserId,ack.actorId])).size)throw new ConflictException('Independent current counterparties required');
   if(claim.flow==='RIDER_TO_MERCHANT'){
    const policy=await tx.vehiclePolicy.findUnique({where:{regionId_vehicleType:{regionId:rider!.regionId,vehicleType:rider!.vehicleType}}});
    const active=await tx.dispatchAssignment.findMany({where:{active:true,route:{riderId:rider!.id}},select:{order:{select:{id:true,productsTotalPiasters:true}}}});
    if(!policy||rider!.cashLimitPiasters===null||await riderReservedCash(tx,rider!.id,active.map(a=>a.order))>Math.min(policy.maxCashPiasters,rider!.cashLimitPiasters))throw new ConflictException('Rider cash exposure limit');
   }
   const prior=await tx.sandboxFundingTransfer.groupBy({by:['flow'],where:{intentId:intent.id},_sum:{amountPiasters:true}});
   if(claim.flow==='CUSTOMER_TO_RIDER'){
    const bound=await tx.sandboxFundingClaim.groupBy({by:['flow'],where:{intentId:intent.id,riderId:claim.riderId,confirmation:{isNot:null}},_sum:{amountPiasters:true}});
    const paid=bound.find(g=>g.flow==='RIDER_TO_MERCHANT')?._sum.amountPiasters??0,recovered=bound.filter(g=>['CUSTOMER_TO_RIDER','PLATFORM_TO_RIDER'].includes(g.flow)).reduce((n,g)=>n+(g._sum.amountPiasters??0),0);
    if(claim.amountPiasters>paid-recovered)throw new ConflictException('Exact canonical rider advance required');
   }

   if(claim.flow==='CUSTOMER_TO_PLATFORM'&&(prior.find(g=>g.flow==='CUSTOMER_TO_PLATFORM')?._sum.amountPiasters??0)+claim.amountPiasters>intent.expectedPiasters)throw new ConflictException('Platform goods collection limit reached');
   const received=await tx.sandboxFundingTransfer.aggregate({where:{intentId:intent.id,flow:{in:['CUSTOMER_TO_MERCHANT','RIDER_TO_MERCHANT','PLATFORM_TO_MERCHANT']}},_sum:{amountPiasters:true}});
   if(['CUSTOMER_TO_MERCHANT','RIDER_TO_MERCHANT'].includes(claim.flow)&&(received._sum.amountPiasters??0)+claim.amountPiasters>intent.expectedPiasters)throw new ConflictException('Merchant goods funding limit reached');
   const transfer=await tx.sandboxFundingTransfer.create({data:{intentId:intent.id,flow:claim.flow,amountPiasters:claim.amountPiasters,verificationMethod:'SANDBOX_PROVIDER',verificationReference:'mock:'+event.eventId,recordedById:user.id}});
   const ordered:Flow[]=['CUSTOMER_TO_PLATFORM','RIDER_TO_MERCHANT','CUSTOMER_TO_MERCHANT','CUSTOMER_TO_RIDER','PLATFORM_TO_MERCHANT','PLATFORM_TO_RIDER'];
   const history:Transfer[]=ordered.flatMap(flow=>{const amount=prior.find(g=>g.flow===flow)?._sum.amountPiasters??0;return amount?[{id:flow,vendorOrderId:intent.vendorOrderId,currency:'EGP',flow,amountPiasters:amount,state:'VERIFIED',isSandbox:true,verification:{method:'AUDITED_FINANCE',reference:'aggregate:'+flow}}]:[];});
   const lines=transferJournal({orderId:intent.vendorOrder.orderId,vendorOrderId:intent.vendorOrderId,orderVersion:intent.orderVersion,expectedPiasters:intent.expectedPiasters,currency:'EGP',mode:intent.mode as FundingMode,isSandbox:true},{id:transfer.id,vendorOrderId:intent.vendorOrderId,currency:'EGP',flow:claim.flow as Flow,amountPiasters:claim.amountPiasters,state:'VERIFIED',isSandbox:true,verification:{method:'SANDBOX_PROVIDER',reference:'mock:'+event.eventId}},history).lines;
   // PostgreSQL also serializes aggregate funding limits and exact book entries;
   // no unbounded history read or client-computed balance authorizes the write.
   await tx.sandboxFinancialJournal.create({data:{intentId:intent.id,transferId:transfer.id,lines:{create:lines.map(({book,account,side,amountPiasters})=>({book,account,side,amountPiasters}))}}});
   await tx.sandboxFundingConfirmation.create({data:{claimId:id,transferId:transfer.id,provider:event.provider,eventId:event.eventId,payloadDigest:digest,claimVersion:expected,recordedById:user.id,eventOccurredAt:new Date(event.occurredAt)}});
   await tx.sandboxFundingClaimEvent.create({data:{claimId:id,version:expected+1,state:'CONFIRMED',actorId:user.id}});
   await tx.auditLog.create({data:{...requestOrigin(),actorId:user.id,action:'SANDBOX_CLAIM_CONFIRMED',entityKind:'SandboxFundingClaim',entityId:id}});
   return response(transfer.id);
  }).catch(e=>{if(e instanceof Prisma.PrismaClientKnownRequestError&&(e.code==='P2004'||e.code==='P2010'&&e.meta?.code==='P0001'))throw new ConflictException('Financial context changed; refresh');throw e;});
 }
 /** Whoever handed out an account's setup code could sign in as that person, so they cannot also be the independent one. */
 private async activatedBy(db: Tx, user: Principal, ids: (string|null)[]) {
  const rows = await db.auditLog.findMany({ where: { entityKind: 'User', entityId: { in: ids.filter(id => id !== null) }, action: 'ACCOUNT_SETUP_CODE_ISSUED', actorId: user.id }, select: { entityId: true }, distinct: ['entityId'] });
  return new Set(rows.map(row => row.entityId));
 }
 /** Every open payment of the region, so finance does not open orders one by one. */
 async waiting(user: Principal, rawRegion: unknown, rawBefore?: unknown) {
  assertSandboxFinance(); if (!['FINANCE','ADMIN','SUPER_ADMIN'].includes(user.role)) throw new ForbiddenException();
  const regionId = text(rawRegion,'regionId',64), before = rawBefore === undefined ? undefined : text(rawBefore,'before',64);
  const allowed = async (db: Tx) => { if (!await db.region.findFirst({ where: { id: regionId, ...(user.role === 'SUPER_ADMIN' ? {} : { members: { some: { userId: user.id } } }) }, select: { id: true } })) throw new NotFoundException(); };
  await allowed(this.db);
  const where: Prisma.SandboxFundingClaimWhereInput = { events: { none: { state: { in: ['REJECTED','WITHDRAWN','CONFIRMED'] } } }, intent: { vendorOrder: { order: { regionId, isSandbox: true }, branch: { regionId } } } };
  const cursor = before ? await this.db.sandboxFundingClaim.findFirst({ where: { id: before, intent: where.intent }, select: { id: true, createdAt: true } }) : null; if (before && !cursor) throw new NotFoundException();
  const rows = await this.db.sandboxFundingClaim.findMany({ where: { AND: [where, cursor ? { OR: [{ createdAt: { gt: cursor.createdAt } },{ createdAt: cursor.createdAt, id: { gt: cursor.id } }] } : {}] }, orderBy: [{ createdAt: 'asc' },{ id: 'asc' }], take: 21,
   select: { ...claimSelect, payerUserId: true, acknowledgement: { select: { claimId: true, actorId: true } }, submittedBy: { select: { displayName: true } }, intent: { select: { vendorOrder: { select: { orderId: true, branch: { select: { label: true, vendor: { select: { name: true } } } } } } } } } });
  const mine = await this.activatedBy(this.db,user,rows.flatMap(row => [row.payerUserId,row.acknowledgement?.actorId ?? null]));
  await allowed(this.db);
  return { items: rows.slice(0,20).map(row => ({ ...dto(row,user), orderId: row.intent.vendorOrder.orderId, shop: row.intent.vendorOrder.branch.vendor.name === row.intent.vendorOrder.branch.label ? row.intent.vendorOrder.branch.label : `${row.intent.vendorOrder.branch.vendor.name} • ${row.intent.vendorOrder.branch.label}`, paidBy: row.submittedBy.displayName, canConfirm: !!row.acknowledgement && ![row.payerUserId,row.acknowledgement.actorId].some(id => id === user.id || id !== null && mine.has(id)) })), nextBefore: rows.length > 20 ? rows[19].id : null, simulatedProvider: this.simulator(), isSandbox: true };
 }
 private simulator() { return process.env.FINANCE_SANDBOX_WRITES_ENABLED === 'true' && process.env.FINANCE_SANDBOX_MOCK_PROVIDER_ENABLED === 'true' && /^[a-f0-9]{64}$/.test(process.env.FINANCE_SANDBOX_MOCK_HMAC_KEY ?? ''); }
 /** Plays the missing payment company in the offline demo: it signs the event that `confirm` then checks like any other.
  * The claim, the receiver's acknowledgement and an independent person are all still needed. */
 async simulateConfirmation(user: Principal, id: string, key: unknown, body: unknown) {
  assertSandboxFinance(true); if (!['FINANCE','ADMIN','SUPER_ADMIN'].includes(user.role)) throw new ForbiddenException(); text(id,'claimId',64);
  const input = object(body,['expectedVersion','confirm']), expectedVersion = integer(input.expectedVersion,'expectedVersion',1); if (input.confirm !== true) throw new BadRequestException('Explicit confirmation required');
  if (!this.simulator()) throw new ServiceUnavailableException('Simulated payment company disabled');
  if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(key)) throw new BadRequestException('Invalid Idempotency-Key');
  const claim = await this.db.sandboxFundingClaim.findUnique({ where: { id }, include: { confirmation: true } }); if (!claim) throw new NotFoundException();
  const { intent } = await this.scope(this.db,user,claim.intentId);
  // The event belongs to this exact command, so a repeated command finds its own result.
  const eventId = 'sandbox_event_' + createHash('sha256').update(`${user.id}:${key}:${id}:${expectedVersion}`).digest('hex').slice(0,40);
  if (claim.confirmation?.eventId === eventId) return { id, transferId: claim.confirmation.transferId, state: 'CONFIRMED', version: expectedVersion + 1, verifiedFunds: true, isSandbox: true };
  const rider = claim.flow === 'RIDER_TO_MERCHANT', payee = claim.flow === 'CUSTOMER_TO_PLATFORM' ? ['PLATFORM','TAYARAK_SANDBOX_PLATFORM'] : claim.flow === 'CUSTOMER_TO_RIDER' ? ['RIDER',claim.riderId] : ['MERCHANT_BRANCH',intent.vendorOrder.branchId];
  const eventBody = JSON.stringify({ version: 1, provider: 'TAYARAK_SIGNED_MOCK_V1', eventId, intentId: claim.intentId, claimId: id, purpose: 'GOODS_PRINCIPAL', flow: claim.flow, amountPiasters: claim.amountPiasters, currency: 'EGP', payerKind: rider ? 'RIDER' : 'CUSTOMER', payerId: rider ? claim.riderId : claim.payerUserId, payeeKind: payee[0], payeeId: payee[1], outcome: 'CONFIRMED', occurredAt: new Date().toISOString(), isSandbox: true });
  const signature = 'v1=' + createHmac('sha256',Buffer.from(process.env.FINANCE_SANDBOX_MOCK_HMAC_KEY!,'hex')).update(eventBody).digest('hex');
  return this.confirm(user,id,`simulated-${createHash('sha256').update(key).digest('hex')}`,{ expectedVersion, eventBody, signature });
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
   if (current.version !== expected || ['REJECTED','WITHDRAWN','CONFIRMED'].includes(current.state) || current.state === state) throw new ConflictException('Claim state changed; refresh');
   await tx.sandboxFundingClaimEvent.create({ data: { claimId: id, version: expected+1, state, actorId: user.id } });
   await tx.auditLog.create({ data: { ...requestOrigin(), actorId: user.id, action: `SANDBOX_CLAIM_${state}`, entityKind: 'SandboxFundingClaim', entityId: id } });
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
 @Post('claims/:id/acknowledgement') @Header('Cache-Control','no-store') acknowledge(@Req() r: AuthRequest,@Param('id') id: string,@Body() body: unknown) { return this.claims.acknowledge(r.principal,id,r.headers['idempotency-key'],body); }
 @Post('claims/:id/sandbox-confirmation') @Header('Cache-Control','no-store') confirm(@Req() r: AuthRequest,@Param('id') id: string,@Body() body: unknown) { return this.claims.confirm(r.principal,id,r.headers['idempotency-key'],body); }
 @Get('claims') @Header('Cache-Control','no-store') waiting(@Req() r: AuthRequest,@Query() q: unknown) { const input = object(q,['regionId','before']); return this.claims.waiting(r.principal,input.regionId,input.before); }
 @Post('claims/:id/simulated-confirmation') @Header('Cache-Control','no-store') simulate(@Req() r: AuthRequest,@Param('id') id: string,@Body() body: unknown) { return this.claims.simulateConfirmation(r.principal,id,r.headers['idempotency-key'],body); }
 @Post('claims/:id/review') @Header('Cache-Control','no-store') review(@Req() r: AuthRequest,@Param('id') id: string,@Body() body: unknown) { return this.claims.review(r.principal,id,r.headers['idempotency-key'],body); }
}
@Controller('api/vendor-orders/:id/funding-claims')
class VendorClaimController {
 constructor(private readonly claims: FundingClaims) {}
 @Get() @Header('Cache-Control','no-store') list(@Req() r: AuthRequest,@Param('id') id: string,@Query('before') before?: string) { return this.claims.vendor(r.principal,id,before); }
}
@Module({controllers:[ClaimController,VendorClaimController],providers:[FundingClaims,Mutations]})
export class FundingClaimsModule {}
