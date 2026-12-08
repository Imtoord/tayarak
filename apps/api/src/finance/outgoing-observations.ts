import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Header, HttpException, Injectable, NotFoundException, Param, Post, Query, Req } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { object, text } from '../validation';
import { assertSandboxFinance } from './gate';
import { authorizeInstructionIntent } from './instruction-scope';
import { assertSandboxOutgoing, InvalidSandboxOutgoingEvent, verifySandboxOutgoingEvent } from './sandbox-outgoing-provider';
import { requestOrigin } from '../request-context';

const publicSelect={id:true,outcome:true,occurredAt:true,recordedAt:true} satisfies Prisma.SandboxFundingOutgoingObservationSelect;
const view=(row:Prisma.SandboxFundingOutgoingObservationGetPayload<{select:typeof publicSelect}>)=>({id:row.id,outcome:row.outcome,occurredAt:row.occurredAt,recordedAt:row.recordedAt,isSandbox:true,verifiedFunds:false,financialPosting:false,accepted:true,quarantined:false});
const conflictView=(row:{id:string;recordedAt:Date})=>({id:row.id,recordedAt:row.recordedAt,isSandbox:true,verifiedFunds:false,financialPosting:false,accepted:false,quarantined:true});
/** Derived from every immutable observation, never just the latest callback. */
export async function outgoingObservationSummary(tx:Prisma.TransactionClient,attemptIds:string[]){
 const states=await tx.sandboxFundingExecutionAttempt.findMany({where:{id:{in:attemptIds}},select:{id:true,beneficiaryAcknowledgement:{select:{createdAt:true}},instruction:{select:{events:{take:1,orderBy:{version:'desc'},select:{state:true}}}}}});
 const conflicts=attemptIds.length?await tx.$queryRaw<{attemptId:string;count:bigint}[]>`SELECT evidence."attemptId",sum(evidence.n)::bigint AS count FROM (
 SELECT c."attemptId",count(*) AS n FROM "SandboxFundingOutgoingConflict" c WHERE c."attemptId" IN (${Prisma.join(attemptIds)}) GROUP BY c."attemptId"
 UNION ALL SELECT o."attemptId",count(*) AS n FROM "SandboxFundingOutgoingConflict" c JOIN "SandboxFundingOutgoingObservation" o ON o.id=c."observationId" WHERE o."attemptId" IN (${Prisma.join(attemptIds)}) AND c."attemptId"<>o."attemptId" GROUP BY o."attemptId") evidence GROUP BY evidence."attemptId"`:[];
 const groups=await tx.sandboxFundingOutgoingObservation.groupBy({by:['attemptId','outcome'],where:{attemptId:{in:attemptIds}},_count:{_all:true}});
 return new Map(attemptIds.map(id=>{const own=groups.filter(g=>g.attemptId===id),success=own.some(g=>g.outcome==='CONFIRMED'),rejected=own.some(g=>g.outcome==='REJECTED_NO_FUNDS_MOVED'),conflictCount=Number(conflicts.find(c=>c.attemptId===id)?.count??0n),released=!conflictCount&&rejected&&!success&&states.find(a=>a.id===id)?.instruction.events[0]?.state==='REJECTED_NO_FUNDS_MOVED';return [id,{conflictingEvidenceCount:conflictCount,observationCount:own.reduce((sum,g)=>sum+g._count._all,0),observedOutcome:conflictCount||success&&rejected?'CONFLICTING_PROOFS':success?(states.find(a=>a.id===id)?.instruction.events[0]?.state==='EXECUTED'?'POSTED_SANDBOX':states.find(a=>a.id===id)?.beneficiaryAcknowledgement?'CONFIRMED_BENEFICIARY_ACKNOWLEDGED':'CONFIRMED_AWAITING_BENEFICIARY'):rejected?(released?'NO_FUNDS_REPORTED':'NO_FUNDS_REPORTED_AWAITING_RECONCILIATION'):own.length?'UNKNOWN':'NO_OBSERVATION',reservationReleased:released}];}));
}
@Injectable()
export class OutgoingObservations {
 constructor(private readonly db:PrismaService,private readonly mutations:Mutations){}
 private readonly attempts=new Map<string,{count:number;until:number}>();
 private limit(user:Principal,id:string){
  const now=Date.now();for(const [key,value]of this.attempts)if(value.until<=now)this.attempts.delete(key);
  const key=user.id+':'+id,value=this.attempts.get(key)??{count:0,until:now+60000};
  if(!this.attempts.has(key)&&this.attempts.size>=10000)throw new HttpException('Outgoing observation capacity',429);
  this.attempts.set(key,value);if(++value.count>20)throw new HttpException('Outgoing observation rate limit',429);
 }
 private async scope(tx:Prisma.TransactionClient,user:Principal,id:string){
  if(!['FINANCE','ADMIN','SUPER_ADMIN'].includes(user.role))throw new ForbiddenException();
  const attempt=await tx.sandboxFundingExecutionAttempt.findUnique({where:{id},include:{instruction:true}});if(!attempt)throw new NotFoundException();
  const intent=await authorizeInstructionIntent(tx,user,attempt.instruction.intentId);return {attempt,intent};
 }
 async list(user:Principal,id:string,before?:string){
  assertSandboxFinance();text(id,'attemptId',64);if(before!==undefined)text(before,'before',64);
  const result=await this.db.$transaction(async tx=>{
   await this.scope(tx,user,id);const cursor=before?await tx.sandboxFundingOutgoingObservation.findFirst({where:{id:before,attemptId:id},select:publicSelect}):null;if(before&&!cursor)throw new NotFoundException();
   const rows=await tx.sandboxFundingOutgoingObservation.findMany({where:{attemptId:id,...(cursor?{OR:[{recordedAt:{lt:cursor.recordedAt}},{recordedAt:cursor.recordedAt,id:{lt:cursor.id}}]}:{})},select:publicSelect,take:21,orderBy:[{recordedAt:'desc'},{id:'desc'}]});
   return {items:rows.slice(0,20).map(view),nextBefore:rows.length>20?rows[19].id:null,summary:(await outgoingObservationSummary(tx,[id])).get(id),isSandbox:true,verifiedFunds:false,financialPosting:false};
  },{isolationLevel:'RepeatableRead'});await this.scope(this.db,user,id);return result;
 }
 async record(user:Principal,id:string,key:unknown,body:unknown){
  assertSandboxOutgoing();text(id,'attemptId',64);const initial=await this.scope(this.db,user,id),input=object(body,['eventBody','signature']);
  // Exact-key retries remain valid after the freshness window or rate limit;
  // current authority is checked above before returning any receipt.
  const operation=`outgoing-observation:${id}`,replay=await this.mutations.replay(user,key,operation,body);if(replay)return replay;
  this.limit(user,id);
  if(typeof input.eventBody!=='string'||Buffer.byteLength(input.eventBody,'utf8')>4096||typeof input.signature!=='string')throw new BadRequestException('Invalid sandbox outgoing event');
  let event;try{event=verifySandboxOutgoingEvent(Buffer.from(input.eventBody,'utf8'),input.signature);}catch(e){if(e instanceof InvalidSandboxOutgoingEvent)throw new BadRequestException(e.message);throw e;}
  const a=initial.attempt,h=a.instruction;
  if(event.attemptId!==a.id||event.instructionId!==h.id||event.attemptNonce!==a.nonce||event.provider!==a.provider||event.flow!==h.flow||event.amountPiasters!==h.amountPiasters||event.currency!==h.currency||event.payeeKind!==h.beneficiaryKind||event.payeeId!==h.beneficiaryId||new Date(event.occurredAt).valueOf()<a.createdAt.valueOf()-30000)throw new ConflictException('Exact outgoing attempt binding required');
  const digest=createHash('sha256').update(input.eventBody,'utf8').digest('hex');
  return this.mutations.run(user,key,operation,body,async tx=>{
   const existing=await tx.sandboxFundingOutgoingObservation.findUnique({where:{eventId:event.eventId},include:{attempt:{select:{instruction:{select:{intent:{select:{vendorOrder:{select:{orderId:true}}}}}}}}}});
   const orderIds=[...new Set([initial.intent.vendorOrder.orderId,...(existing?[existing.attempt.instruction.intent.vendorOrder.orderId]:[])])].sort();
   await tx.$queryRaw`SELECT id FROM "Order" WHERE id IN (${Prisma.join(orderIds)}) ORDER BY id FOR UPDATE`;await this.scope(tx,user,id);
   const evidence={attemptId:id,payloadDigest:digest,provider:event.provider,attemptNonce:event.attemptNonce,flow:event.flow,amountPiasters:event.amountPiasters,currency:event.currency,payeeKind:event.payeeKind,payeeId:event.payeeId,outcome:event.outcome,occurredAt:new Date(event.occurredAt),recordedById:user.id};
   if(existing){
    if(existing.attemptId===id&&existing.payloadDigest===digest)return view(existing);
    const prior=await tx.sandboxFundingOutgoingConflict.findUnique({where:{payloadDigest:digest},select:{id:true,recordedAt:true}});if(prior)return conflictView(prior);
    const conflict=await tx.sandboxFundingOutgoingConflict.create({data:{...evidence,observationId:existing.id},select:{id:true,recordedAt:true}});
    await tx.auditLog.create({data:{...requestOrigin(),actorId:user.id,action:'SANDBOX_OUTGOING_EVIDENCE_QUARANTINED',entityKind:'SandboxFundingOutgoingConflict',entityId:conflict.id}});return conflictView(conflict);
   }
   const row=await tx.sandboxFundingOutgoingObservation.create({data:{...evidence,eventId:event.eventId},select:publicSelect});
   const latest=await tx.sandboxFundingInstructionEvent.findFirstOrThrow({where:{instructionId:h.id},orderBy:{version:'desc'}});
   const state=(await tx.$queryRaw<{state:string}[]>`SELECT sandbox_outgoing_expected_state(${id}) AS state`)[0].state;
   await tx.sandboxFundingInstructionEvent.create({data:{instructionId:h.id,version:latest.version+1,state,actorId:user.id,observationId:row.id}});
   await tx.auditLog.create({data:{...requestOrigin(),actorId:user.id,action:'SANDBOX_OUTGOING_OBSERVATION_RECORDED',entityKind:'SandboxFundingOutgoingObservation',entityId:row.id}});return view(row);
  }).catch(e=>{if(e instanceof Prisma.PrismaClientKnownRequestError&&(e.code==='P2004'||e.code==='P2010'&&e.meta?.code==='P0001'))throw new ConflictException('Outgoing observation context changed; refresh');throw e;});
 }
}
@Controller('api/finance/attempts')
export class OutgoingObservationController {
 constructor(private readonly observations:OutgoingObservations){}
 @Get(':id/observations') @Header('Cache-Control','no-store') list(@Req() r:AuthRequest,@Param('id') id:string,@Query('before') before?:string){return this.observations.list(r.principal,id,before);}
 @Post(':id/observations') @Header('Cache-Control','no-store') record(@Req() r:AuthRequest,@Param('id') id:string,@Body() body:unknown){return this.observations.record(r.principal,id,r.headers['idempotency-key'],body);}
}
