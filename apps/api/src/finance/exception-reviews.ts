import { BadRequestException, Body, ConflictException, Controller, Get, Header, HttpException, Injectable, NotFoundException, Param, Post, Query, Req } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { integer, object, text } from '../validation';
import { assertSandboxFinance } from './gate';
import { authorizeInstructionIntent } from './instruction-scope';
import { requestOrigin } from '../request-context';

const select={version:true,state:true,reason:true,createdAt:true} satisfies Prisma.SandboxFinanceReviewEventSelect;
@Injectable()
export class FinanceExceptionReviews {
 constructor(private readonly db:PrismaService,private readonly mutations:Mutations){}
 async list(user:Principal,id:string,query:unknown){
  assertSandboxFinance();text(id,'intentId',64);const input=object(query,['before']);let before:number|undefined;
  if(input.before!==undefined){if(typeof input.before!=='string'||!/^\d{1,10}$/.test(input.before))throw new BadRequestException('Invalid review cursor');before=integer(Number(input.before),'before',1);}
  const result=await this.db.$transaction(async tx=>{
   await authorizeInstructionIntent(tx,user,id);
   if(before&&!await tx.sandboxFinanceReviewEvent.findUnique({where:{intentId_version:{intentId:id,version:before}},select:{version:true}}))throw new NotFoundException();
   const rows=await tx.sandboxFinanceReviewEvent.findMany({where:{intentId:id,...(before?{version:{lt:before}}:{})},select,take:21,orderBy:{version:'desc'}});
   const current=(await tx.$queryRaw<{reason:string|null}[]>`SELECT sandbox_finance_review_reason(${id}) AS reason`)[0].reason;
   const latest=await tx.sandboxFinanceReviewEvent.findFirst({where:{intentId:id},select,orderBy:{version:'desc'}}),opener=await tx.sandboxFinanceReviewEvent.findUnique({where:{intentId_version:{intentId:id,version:1}},select:{actorId:true}}),enabled=process.env.FINANCE_SANDBOX_WRITES_ENABLED==='true';
   const allowed=enabled&&current?(latest?['INVESTIGATING','AWAITING_EVIDENCE','AWAITING_BUSINESS_DECISION','REVIEWED_STILL_HELD'].filter(state=>(state!==latest.state||current!==latest.reason)&&(state!=='REVIEWED_STILL_HELD'||opener?.actorId!==user.id)):['OPENED']):[];
   return {id,items:rows.slice(0,20),nextBefore:rows.length>20?rows[19].version:null,currentReason:current,latestVersion:latest?.version??0,latestState:latest?.state??null,latestReason:latest?.reason??null,reviewEnabled:enabled,allowedStates:allowed,isSandbox:true,financialEffect:false,holdReleased:false};
  },{isolationLevel:'RepeatableRead'});await authorizeInstructionIntent(this.db,user,id);return result;
 }
 async record(user:Principal,id:string,key:unknown,body:unknown){
  assertSandboxFinance(true);text(id,'intentId',64);await authorizeInstructionIntent(this.db,user,id);
  // Preserve exact historical committed commands across the stricter review
  // input contract. Current scope/gates still precede receipt disclosure.
  const replay=await this.mutations.replay(user,key,`finance-review:${id}`,body);
  if(replay){await authorizeInstructionIntent(this.db,user,id);return replay;}
  const input=object(body,['expectedVersion','expectedReason','state','acknowledge']),version=integer(input.expectedVersion,'expectedVersion'),state=text(input.state,'state',40),expectedReason=text(input.expectedReason,'expectedReason',40);
  if(!['PROVIDER_EVIDENCE_CONFLICT','COMPENSATION_UNRECONCILED','UNBOUND_FINANCIAL_FACTS','LEGACY_MERCHANT_PAYMENT','BENEFICIARY_AUTHORITY_CHANGED','OUTGOING_RESULT_UNKNOWN','CANCELLED_GOODS_REVIEW'].includes(expectedReason))throw new BadRequestException('Invalid expected review reason');
  if(!['OPENED','INVESTIGATING','AWAITING_EVIDENCE','AWAITING_BUSINESS_DECISION','REVIEWED_STILL_HELD'].includes(state)||input.acknowledge!==true)throw new ConflictException('Explicit review-only acknowledgement required; no financial resolution supported');
  const result=await this.mutations.run(user,key,`finance-review:${id}`,body,async tx=>{
   await tx.$queryRaw`SELECT sandbox_finance_intent_lock(${id})::text`;await authorizeInstructionIntent(tx,user,id);
   const latest=await tx.sandboxFinanceReviewEvent.findFirst({where:{intentId:id},orderBy:{version:'desc'}});
   if((latest?.version??0)!==version)throw new ConflictException('Finance review changed; refresh');
   const reason=(await tx.$queryRaw<{reason:string|null}[]>`SELECT sandbox_finance_review_reason(${id}) AS reason`)[0].reason;if(!reason)throw new ConflictException('No current financial exception to review');
   if(reason!==expectedReason)throw new ConflictException('Financial exception reason changed; refresh before reviewing');
   if(!latest&&state!=='OPENED'||latest&&(state==='OPENED'||state===latest.state&&reason===latest.reason))throw new ConflictException('Current changed finance review state required');
   if(state==='REVIEWED_STILL_HELD'){
    const opener=await tx.sandboxFinanceReviewEvent.findUnique({where:{intentId_version:{intentId:id,version:1}},select:{actorId:true}});
    if(!opener||opener.actorId===user.id)throw new ConflictException('Independent finance review required');
   }
   if(await tx.sandboxFinanceReviewEvent.count({where:{intentId:id,actorId:user.id,createdAt:{gt:new Date(Date.now()-3600000)}}})>=20)throw new HttpException('Finance review rate limit for this arrangement',429);
   const row=await tx.sandboxFinanceReviewEvent.create({data:{intentId:id,version:version+1,state,reason,actorId:user.id},select});
   await tx.auditLog.create({data:{...requestOrigin(),actorId:user.id,action:'SANDBOX_FINANCE_EXCEPTION_REVIEWED',entityKind:'SandboxFundingIntent',entityId:id}});
   return {id,...row,isSandbox:true,financialEffect:false,holdReleased:false};
  }).catch(e=>{if(e instanceof Prisma.PrismaClientKnownRequestError&&(e.code==='P2004'||e.code==='P2010'&&e.meta?.code==='P0001'))throw new ConflictException('Financial exception or review authority changed; refresh');throw e;});
  await authorizeInstructionIntent(this.db,user,id);return result;
 }
}
@Controller('api/finance/arrangements')
export class FinanceExceptionReviewController {
 constructor(private readonly reviews:FinanceExceptionReviews){}
 @Get(':id/review-history') @Header('Cache-Control','no-store') list(@Req() r:AuthRequest,@Param('id') id:string,@Query() query:unknown){return this.reviews.list(r.principal,id,query);}
 @Post(':id/review-history') @Header('Cache-Control','no-store') record(@Req() r:AuthRequest,@Param('id') id:string,@Body() body:unknown){return this.reviews.record(r.principal,id,r.headers['idempotency-key'],body);}
}
