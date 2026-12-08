import { Body, ConflictException, Controller, ForbiddenException, Get, Header, HttpException, Injectable, Module, NotFoundException, Param, Post, Query, Req } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { BeneficiaryAcknowledgements, BeneficiaryAcknowledgementController } from './beneficiary-acknowledgements';
import { authorizeInstructionIntent } from './instruction-scope';
import { OutgoingPostingAssessments, OutgoingPostingAssessmentController } from './outgoing-posting-assessment';
import { OutgoingPostings, OutgoingPostingController } from './outgoing-posting';
import { FinanceExceptionReviews, FinanceExceptionReviewController } from './exception-reviews';
import { OutgoingObservationController, OutgoingObservations, outgoingObservationSummary } from './outgoing-observations';
import { assertSandboxOutgoing, sandboxOutgoingReady } from './sandbox-outgoing-provider';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { integer, object, text } from '../validation';
import { assertSandboxFinance } from './gate';
import { requestOrigin } from '../request-context';
type Tx=Prisma.TransactionClient;
const select={id:true,intentId:true,flow:true,amountPiasters:true,currency:true,beneficiaryKind:true,beneficiaryLabel:true,createdById:true,createdAt:true,expiresAt:true,attempt:{select:{id:true,beneficiaryAcknowledgement:{select:{createdAt:true}}}},events:{take:1,orderBy:{version:'desc' as const},select:{version:true,state:true}}} satisfies Prisma.SandboxFundingInstructionSelect;
type Row=Prisma.SandboxFundingInstructionGetPayload<{select:typeof select}>;
type Budget={flow:string;funds:bigint;payable:bigint;kind:string;party_id:string;label:string;transfer_count:number};
const view=(row:Row,actorId:string,now:Date)=>{const e=row.events[0],open=['PROPOSED','APPROVED'].includes(e.state),expired=open&&row.expiresAt<=now;return {id:row.id,flow:row.flow,amountPiasters:row.amountPiasters,currency:row.currency,beneficiaryKind:row.beneficiaryKind,beneficiaryLabel:row.beneficiaryLabel,createdAt:row.createdAt,expiresAt:row.expiresAt,state:expired?'EXPIRED':e.state,version:e.version,canApprove:e.state==='PROPOSED'&&!expired&&row.createdById!==actorId,canCancel:open,canStartAttempt:e.state==='APPROVED'&&!expired&&sandboxOutgoingReady(),attemptId:row.attempt?.id??null,beneficiaryAcknowledged:!!row.attempt?.beneficiaryAcknowledgement,beneficiaryAcknowledgedAt:row.attempt?.beneficiaryAcknowledgement?.createdAt??null,providerRequestSent:false,verifiedFunds:false,executable:false,isSandbox:true};};
@Injectable()
class FundingInstructions {
 constructor(private readonly db:PrismaService,private readonly mutations:Mutations){}
 private scope(tx:Tx,user:Principal,id:string){return authorizeInstructionIntent(tx,user,id);}
 private async now(tx:Tx){return (await tx.$queryRaw<{now:Date}[]>`SELECT sandbox_instruction_now() AS now`)[0].now;}
 private conflict(e:unknown):never{if(e instanceof Prisma.PrismaClientKnownRequestError&&(e.code==='P2004'||e.code==='P2010'&&e.meta?.code==='P0001'))throw new ConflictException('Instruction funds, beneficiary or state changed; refresh');throw e;}
 async list(user:Principal,id:string,before?:string){
  assertSandboxFinance();text(id,'intentId',64);if(before!==undefined)text(before,'before',64);
  const result=await this.db.$transaction(async tx=>{
   await this.scope(tx,user,id);const cursor=before?await tx.sandboxFundingInstruction.findFirst({where:{id:before,intentId:id},select:{id:true,createdAt:true}}):null;if(before&&!cursor)throw new NotFoundException();
   const rows=await tx.sandboxFundingInstruction.findMany({where:{intentId:id,...(cursor?{OR:[{createdAt:{lt:cursor.createdAt}},{createdAt:cursor.createdAt,id:{lt:cursor.id}}]}:{})},take:21,orderBy:[{createdAt:'desc'},{id:'desc'}],select});
   const now=await this.now(tx),budget=(await tx.$queryRaw<Budget[]>`SELECT * FROM sandbox_instruction_budget_view(${id})`)[0];
   const summaries=await outgoingObservationSummary(tx,rows.slice(0,20).flatMap(r=>r.attempt?[r.attempt.id]:[]));
   return {items:rows.slice(0,20).map(r=>({...view(r,user.id,now),...(r.attempt&&summaries.get(r.attempt.id)?.observedOutcome==='CONFLICTING_PROOFS'?{state:'HELD_PROVIDER_CONFLICT'}:{}),observationSummary:r.attempt?summaries.get(r.attempt.id):null})),nextBefore:rows.length>20?rows[19].id:null,budget:budget?{flow:budget.flow,currency:'EGP',beneficiaryKind:budget.kind,beneficiaryLabel:budget.label,fundsAvailablePiasters:Number(budget.funds),payableAvailablePiasters:Number(budget.payable),maximumPiasters:Number(budget.funds<budget.payable?budget.funds:budget.payable),transferCount:budget.transfer_count}:null,isSandbox:true,verifiedFunds:false,executable:false,paymentInstructions:false};
  },{isolationLevel:'RepeatableRead'});await this.scope(this.db,user,id);return result;
 }
 async propose(user:Principal,id:string,key:unknown,body:unknown){
  assertSandboxFinance(true);text(id,'intentId',64);const initial=await this.scope(this.db,user,id),input=object(body,['flow','amountPiasters','expectedTransferCount','acknowledge']);const flow=text(input.flow,'flow',40),amount=integer(input.amountPiasters,'amountPiasters',1),count=integer(input.expectedTransferCount,'expectedTransferCount');if(input.acknowledge!==true||!['PLATFORM_TO_MERCHANT','PLATFORM_TO_RIDER'].includes(flow))throw new ConflictException('Explicit exact sandbox instruction acknowledgement required');
  return this.mutations.run(user,key,`funding-instruction:${id}`,body,async tx=>{
   await tx.$queryRaw`SELECT id FROM "Order" WHERE id=${initial.vendorOrder.orderId} FOR UPDATE`;await this.scope(tx,user,id);
   const budget=(await tx.$queryRaw<Budget[]>`SELECT * FROM sandbox_instruction_budget(${id})`)[0];
   if(flow!==budget.flow||count!==budget.transfer_count||amount>budget.funds||amount>budget.payable)throw new ConflictException('Current exact funded beneficiary budget required');
   const now=await this.now(tx);if(await tx.sandboxFundingInstruction.count({where:{intentId:id,createdById:user.id,createdAt:{gt:new Date(now.valueOf()-3600000)}}})>=20)throw new HttpException('Instruction rate limit for this arrangement',429);
   const row=await tx.sandboxFundingInstruction.create({data:{intentId:id,flow,amountPiasters:amount,beneficiaryKind:budget.kind,beneficiaryId:budget.party_id,beneficiaryLabel:budget.label,fundsAvailableSnapshotPiasters:Number(budget.funds),expectedTransferCount:count,createdById:user.id,events:{create:{version:1,state:'PROPOSED',actorId:user.id}}},select});
   await tx.auditLog.create({data:{...requestOrigin(),actorId:user.id,action:'SANDBOX_INSTRUCTION_PROPOSED',entityKind:'SandboxFundingInstruction',entityId:row.id}});return view(row,user.id,now);
  }).catch(e=>this.conflict(e));
 }
 async startAttempt(user:Principal,id:string,key:unknown,body:unknown){
  assertSandboxOutgoing();text(id,'instructionId',64);if(!['FINANCE','ADMIN','SUPER_ADMIN'].includes(user.role))throw new ForbiddenException();const initial=await this.db.sandboxFundingInstruction.findUnique({where:{id},select});if(!initial)throw new NotFoundException();const intent=await this.scope(this.db,user,initial.intentId),input=object(body,['expectedVersion','acknowledge']),version=integer(input.expectedVersion,'expectedVersion',1);if(input.acknowledge!==true)throw new ConflictException('Explicit permanent mock reservation acknowledgement required');
  return this.mutations.run(user,key,`funding-attempt:${id}`,body,async tx=>{
   await tx.$queryRaw`SELECT id FROM "Order" WHERE id=${intent.vendorOrder.orderId} FOR UPDATE`;await this.scope(tx,user,initial.intentId);
   const row=await tx.sandboxFundingInstruction.findUniqueOrThrow({where:{id},select}),previous=row.events[0],now=await this.now(tx);
   if(previous.version!==version||previous.state!=='APPROVED'||row.expiresAt<=now||row.attempt)throw new ConflictException('Current approved unexpired instruction required');
   const approval=await tx.sandboxFundingInstructionEvent.findUniqueOrThrow({where:{instructionId_version:{instructionId:id,version}}});
   const authorized=await tx.user.count({where:{id:{in:[row.createdById,approval.actorId]},isActive:true,OR:[{role:'SUPER_ADMIN'},{role:{in:['FINANCE','ADMIN']},regions:{some:{regionId:intent.vendorOrder.order.regionId}}}]}});
   if(authorized!==2||row.createdById===approval.actorId)throw new ConflictException('Current independent maker and approver required');
   const budget=(await tx.$queryRaw<Budget[]>`SELECT * FROM sandbox_instruction_budget(${row.intentId},${id})`)[0];
   if(row.flow!==budget.flow||row.amountPiasters>budget.funds||row.amountPiasters>budget.payable)throw new ConflictException('Current exact funded attempt budget required');
   const attempt=await tx.sandboxFundingExecutionAttempt.create({data:{instructionId:id,initiatedById:user.id,approvedVersion:version,nonce:randomBytes(32).toString('hex')}});
   await tx.sandboxFundingInstructionEvent.create({data:{instructionId:id,version:version+1,state:'EXECUTION_PENDING',actorId:user.id}});
   await tx.auditLog.create({data:{...requestOrigin(),actorId:user.id,action:'SANDBOX_MOCK_ATTEMPT_STARTED',entityKind:'SandboxFundingInstruction',entityId:id}});
   return view({...row,attempt:{id:attempt.id,beneficiaryAcknowledgement:null},events:[{state:'EXECUTION_PENDING',version:version+1}]},user.id,now);
  }).catch(e=>this.conflict(e));
 }
 async review(user:Principal,id:string,key:unknown,body:unknown){
  assertSandboxFinance(true);text(id,'instructionId',64);if(!['FINANCE','ADMIN','SUPER_ADMIN'].includes(user.role))throw new ForbiddenException();const initial=await this.db.sandboxFundingInstruction.findUnique({where:{id},select});if(!initial)throw new NotFoundException();const intent=await this.scope(this.db,user,initial.intentId),input=object(body,['state','expectedVersion']),state=text(input.state,'state',20),version=integer(input.expectedVersion,'expectedVersion',1);if(!['APPROVED','REJECTED','CANCELLED'].includes(state))throw new ConflictException('No execution or financial confirmation supported');
  return this.mutations.run(user,key,`funding-instruction:${id}:review`,body,async tx=>{
   await tx.$queryRaw`SELECT id FROM "Order" WHERE id=${intent.vendorOrder.orderId} FOR UPDATE`;await this.scope(tx,user,initial.intentId);
   const row=await tx.sandboxFundingInstruction.findUniqueOrThrow({where:{id},select}),previous=row.events[0],now=await this.now(tx);
   if(previous.version!==version||!['PROPOSED','APPROVED'].includes(previous.state)||previous.state==='APPROVED'&&state!=='CANCELLED')throw new ConflictException('Instruction changed; refresh');
   if(state!=='CANCELLED'&&row.createdById===user.id)throw new ForbiddenException('Independent instruction reviewer required');
   if(state==='APPROVED'){
    if(row.expiresAt<=now)throw new ConflictException('Reservation expired');
    if(!await tx.user.findFirst({where:{id:row.createdById,isActive:true,OR:[{role:'SUPER_ADMIN'},{role:{in:['FINANCE','ADMIN']},regions:{some:{regionId:intent.vendorOrder.order.regionId}}}]}}))throw new ConflictException('Instruction creator authority changed');
    const budget=(await tx.$queryRaw<Budget[]>`SELECT * FROM sandbox_instruction_budget(${row.intentId},${id})`)[0];
    if(row.flow!==budget.flow||row.amountPiasters>budget.funds||row.amountPiasters>budget.payable)throw new ConflictException('Funded beneficiary context changed');
   }
   await tx.sandboxFundingInstructionEvent.create({data:{instructionId:id,version:version+1,state,actorId:user.id}});
   await tx.auditLog.create({data:{...requestOrigin(),actorId:user.id,action:'SANDBOX_INSTRUCTION_'+state,entityKind:'SandboxFundingInstruction',entityId:id}});return view({...row,events:[{state,version:version+1}]},user.id,now);
  }).catch(e=>this.conflict(e));
 }
}
@Controller('api/finance')
class InstructionController {
 constructor(private readonly instructions:FundingInstructions){}
 @Get('arrangements/:id/instructions') @Header('Cache-Control','no-store') list(@Req() r:AuthRequest,@Param('id') id:string,@Query('before') before?:string){return this.instructions.list(r.principal,id,before);}
 @Post('arrangements/:id/instructions') @Header('Cache-Control','no-store') propose(@Req() r:AuthRequest,@Param('id') id:string,@Body() body:unknown){return this.instructions.propose(r.principal,id,r.headers['idempotency-key'],body);}
 @Post('instructions/:id/start-attempt') @Header('Cache-Control','no-store') start(@Req() r:AuthRequest,@Param('id') id:string,@Body() body:unknown){return this.instructions.startAttempt(r.principal,id,r.headers['idempotency-key'],body);}
 @Post('instructions/:id/review') @Header('Cache-Control','no-store') review(@Req() r:AuthRequest,@Param('id') id:string,@Body() body:unknown){return this.instructions.review(r.principal,id,r.headers['idempotency-key'],body);}
}
@Module({controllers:[InstructionController,OutgoingObservationController,BeneficiaryAcknowledgementController,OutgoingPostingAssessmentController,OutgoingPostingController,FinanceExceptionReviewController],providers:[FundingInstructions,OutgoingObservations,BeneficiaryAcknowledgements,OutgoingPostingAssessments,OutgoingPostings,FinanceExceptionReviews,Mutations]})
export class FundingInstructionsModule {}
