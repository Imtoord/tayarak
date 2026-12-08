import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Header, Injectable, NotFoundException, Param, Post, Query, Req } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { integer, object, text } from '../validation';
import { assertSandboxFinance } from './gate';
import { assertSandboxOutgoing, sandboxOutgoingReady } from './sandbox-outgoing-provider';
import { requestOrigin } from '../request-context';

type Tx=Prisma.TransactionClient;
const select={id:true,createdAt:true,beneficiaryAcknowledgement:{select:{createdAt:true}},instruction:{select:{id:true,flow:true,amountPiasters:true,currency:true,beneficiaryLabel:true,intent:{select:{vendorOrderId:true,vendorOrder:{select:{orderId:true,branch:{select:{label:true,vendor:{select:{name:true}}}}}}}},events:{take:1,orderBy:{version:'desc' as const},select:{state:true,version:true}}}}} satisfies Prisma.SandboxFundingExecutionAttemptSelect;
type Row=Prisma.SandboxFundingExecutionAttemptGetPayload<{select:typeof select}>;
type Authority={state:string;independent:boolean};
const cairo=(date:Date)=>new Intl.DateTimeFormat('ar-EG-u-nu-latn',{timeZone:'Africa/Cairo',dateStyle:'short',timeStyle:'short'}).format(date);
const view=(row:Row,authority:Authority)=>({id:row.id,flow:row.instruction.flow,amountPiasters:row.instruction.amountPiasters,currency:row.instruction.currency,beneficiaryLabel:row.instruction.beneficiaryLabel,merchantLabel:row.instruction.intent.vendorOrder.branch.vendor.name+' • '+row.instruction.intent.vendorOrder.branch.label,createdAt:row.createdAt,createdAtCairo:cairo(row.createdAt),state:authority.state==='HELD_PROVIDER_CONFLICT'?authority.state:row.instruction.events[0].state,version:row.instruction.events[0].version,acknowledgedByBeneficiary:!!row.beneficiaryAcknowledgement,acknowledgedAt:row.beneficiaryAcknowledgement?.createdAt??null,acknowledgedAtCairo:row.beneficiaryAcknowledgement?cairo(row.beneficiaryAcknowledgement.createdAt):null,canAcknowledge:!row.beneficiaryAcknowledgement&&row.instruction.events[0].state==='PROVIDER_CONFIRMED'&&authority.state==='PROVIDER_CONFIRMED'&&authority.independent&&sandboxOutgoingReady(),isSandbox:true,verifiedFunds:false,financialPosting:false});
@Injectable()
export class BeneficiaryAcknowledgements {
 constructor(private readonly db:PrismaService,private readonly mutations:Mutations){}
 private async actor(tx:Tx,user:Principal){
  if(!['MERCHANT','RIDER'].includes(user.role))throw new ForbiddenException();
  if(!await tx.user.findFirst({where:{id:user.id,role:user.role,isActive:true},select:{id:true}}))throw new NotFoundException();
 }
 private async authority(tx:Tx,user:Principal,id:string){return (await tx.$queryRaw<Authority[]>`SELECT sandbox_outgoing_expected_state(${id}) AS state,sandbox_beneficiary_independent(${id},${user.id}) AS independent`)[0];}
 private async scope(tx:Tx,user:Principal,id:string){
  await this.actor(tx,user);if(!(await tx.$queryRaw<{visible:boolean}[]>`SELECT sandbox_beneficiary_visible(${id},${user.id}) AS visible`)[0].visible)throw new NotFoundException();
  const row=await tx.sandboxFundingExecutionAttempt.findUnique({where:{id},select});if(!row)throw new NotFoundException();return row;
 }
 private async filter(tx:Tx,user:Principal,vendorOrderId?:string){
  await this.actor(tx,user);
  if(user.role==='MERCHANT'){
   const id=text(vendorOrderId,'vendorOrderId',64),target=await tx.vendorOrder.findFirst({where:{id,order:{isSandbox:true},branch:{members:{some:{userId:user.id}},vendor:{category:{not:'PHARMACY'}}}},select:{branch:{select:{regionId:true}},order:{select:{regionId:true}}}});
   if(!target||target.branch.regionId!==target.order.regionId)throw new NotFoundException();return Prisma.sql`v.id=${id}`;
  }
  if(vendorOrderId!==undefined)throw new BadRequestException('Rider history is scoped to the original beneficiary');
  const rider=await tx.rider.findUnique({where:{userId:user.id},select:{id:true}});if(!rider)throw new NotFoundException();
  return Prisma.sql`i."beneficiaryKind"='RIDER' AND i."beneficiaryId"=${rider.id}`;
 }
 async list(user:Principal,query:unknown){
  assertSandboxFinance();const input=object(query,['before','vendorOrderId']),before=input.before===undefined?undefined:text(input.before,'before',64),vendor=input.vendorOrderId===undefined?undefined:text(input.vendorOrderId,'vendorOrderId',64);
  const result=await this.db.$transaction(async tx=>{
   const filter=await this.filter(tx,user,vendor);
   const cursor=before?(await tx.$queryRaw<{id:string;createdAt:Date}[]>`SELECT a.id,a."createdAt" FROM "SandboxFundingExecutionAttempt" a JOIN "SandboxFundingInstruction" i ON i.id=a."instructionId" JOIN "SandboxFundingIntent" f ON f.id=i."intentId" JOIN "VendorOrder" v ON v.id=f."vendorOrderId" WHERE a.id=${before} AND ${filter} AND sandbox_beneficiary_visible(a.id,${user.id})`)[0]:null;
   if(before&&!cursor)throw new NotFoundException();const paging=cursor?Prisma.sql`AND (a."createdAt"<${cursor.createdAt} OR a."createdAt"=${cursor.createdAt} AND a.id<${cursor.id})`:Prisma.empty;
   const ids=await tx.$queryRaw<{id:string;state:string;independent:boolean}[]>`SELECT a.id,sandbox_outgoing_expected_state(a.id) AS state,sandbox_beneficiary_independent(a.id,${user.id}) AS independent FROM "SandboxFundingExecutionAttempt" a JOIN "SandboxFundingInstruction" i ON i.id=a."instructionId" JOIN "SandboxFundingIntent" f ON f.id=i."intentId" JOIN "VendorOrder" v ON v.id=f."vendorOrderId" WHERE ${filter} AND sandbox_beneficiary_visible(a.id,${user.id}) ${paging} ORDER BY a."createdAt" DESC,a.id DESC LIMIT 21`;
   const rows=await tx.sandboxFundingExecutionAttempt.findMany({where:{id:{in:ids.slice(0,20).map(i=>i.id)}},select});return {items:ids.slice(0,20).map(i=>view(rows.find(r=>r.id===i.id)!,i)),nextBefore:ids.length>20?ids[19].id:null,pageSize:20,isSandbox:true,verifiedFunds:false,financialPosting:false};
  },{isolationLevel:'RepeatableRead'});
  await this.filter(this.db,user,vendor);
  if(result.items.length){const ids=result.items.map(r=>r.id),visible=await this.db.$queryRaw<{count:number}[]>`SELECT count(*)::int AS count FROM "SandboxFundingExecutionAttempt" WHERE id IN (${Prisma.join(ids)}) AND sandbox_beneficiary_visible(id,${user.id})`;if(visible[0].count!==ids.length)throw new NotFoundException();}
  return result;
 }
 async detail(user:Principal,id:string){
  assertSandboxFinance();text(id,'attemptId',64);const result=await this.db.$transaction(async tx=>view(await this.scope(tx,user,id),await this.authority(tx,user,id)),{isolationLevel:'RepeatableRead'});await this.scope(this.db,user,id);return result;
 }
 async acknowledge(user:Principal,id:string,key:unknown,body:unknown){
  assertSandboxOutgoing();text(id,'attemptId',64);const initial=await this.scope(this.db,user,id),input=object(body,['expectedVersion','amountPiasters','acknowledge']),version=integer(input.expectedVersion,'expectedVersion',1),amount=integer(input.amountPiasters,'amountPiasters',1);if(input.acknowledge!==true)throw new BadRequestException('Explicit exact beneficiary receipt acknowledgement required');
  const result=await this.mutations.run(user,key,`beneficiary-ack:${id}`,body,async tx=>{
   await tx.$queryRaw`SELECT id FROM "Order" WHERE id=${initial.instruction.intent.vendorOrder.orderId} FOR UPDATE`;
   const row=await this.scope(tx,user,id),authority=await this.authority(tx,user,id);
   if(!authority.independent)throw new ForbiddenException('Independent beneficiary required');
   if(row.beneficiaryAcknowledgement||row.instruction.events[0].version!==version||row.instruction.events[0].state!=='PROVIDER_CONFIRMED'||authority.state!=='PROVIDER_CONFIRMED'||row.instruction.amountPiasters!==amount)throw new ConflictException('Current exact unconflicted provider result required');
   const proof=await tx.sandboxFundingOutgoingObservation.findFirst({where:{attemptId:id,outcome:'CONFIRMED'},orderBy:[{recordedAt:'asc'},{id:'asc'}],select:{id:true}});if(!proof)throw new ConflictException('Canonical provider success required');
   const ack=await tx.sandboxFundingBeneficiaryAcknowledgement.create({data:{attemptId:id,actorId:user.id,instructionVersion:version,amountPiasters:amount,providerObservationId:proof.id},select:{createdAt:true}});
   await tx.auditLog.create({data:{...requestOrigin(),actorId:user.id,action:'SANDBOX_OUTGOING_BENEFICIARY_ACKNOWLEDGED',entityKind:'SandboxFundingExecutionAttempt',entityId:id}});
   return {id,acknowledgedByBeneficiary:true,acknowledgedAt:ack.createdAt,acknowledgedAtCairo:cairo(ack.createdAt),isSandbox:true,verifiedFunds:false,financialPosting:false};
  }).catch(e=>{if(e instanceof Prisma.PrismaClientKnownRequestError&&(e.code==='P2004'||e.code==='P2010'&&e.meta?.code==='P0001'))throw new ConflictException('Beneficiary authority or provider outcome changed; refresh');throw e;});
  await this.scope(this.db,user,id);return result;
 }
}
@Controller('api/finance/beneficiary/attempts')
export class BeneficiaryAcknowledgementController {
 constructor(private readonly acknowledgements:BeneficiaryAcknowledgements){}
 @Get() @Header('Cache-Control','no-store') list(@Req() r:AuthRequest,@Query() query:unknown){return this.acknowledgements.list(r.principal,query);}
 @Get(':id') @Header('Cache-Control','no-store') detail(@Req() r:AuthRequest,@Param('id') id:string){return this.acknowledgements.detail(r.principal,id);}
 @Post(':id/acknowledgement') @Header('Cache-Control','no-store') acknowledge(@Req() r:AuthRequest,@Param('id') id:string,@Body() body:unknown){return this.acknowledgements.acknowledge(r.principal,id,r.headers['idempotency-key'],body);}
}
