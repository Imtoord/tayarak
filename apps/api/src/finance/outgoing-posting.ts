import { Body, ConflictException, Controller, Header, Injectable, NotFoundException, Param, Post, Req } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { integer, object, text } from '../validation';
import { authorizeInstructionIntent } from './instruction-scope';
import { Flow, FundingMode, Transfer, transferJournal } from './funding';
import { assertSandboxOutgoing } from './sandbox-outgoing-provider';
import { requestOrigin } from '../request-context';

/** Records a logical signed-mock movement only. There is no sender/provider
 * request here. All live/custody/refund/fee workflows remain separate. */
@Injectable()
export class OutgoingPostings {
 constructor(private readonly db:PrismaService,private readonly mutations:Mutations){}
 private async scope(tx:Prisma.TransactionClient,user:Principal,id:string){
  const a=await tx.sandboxFundingExecutionAttempt.findUnique({where:{id},include:{instruction:true}});
  const intent=await authorizeInstructionIntent(tx,user,a?.instruction.intentId??'');if(!a)throw new NotFoundException();return {attempt:a,intent};
 }
 async complete(user:Principal,id:string,key:unknown,body:unknown){
  assertSandboxOutgoing();text(id,'attemptId',64);await this.scope(this.db,user,id);
  const input=object(body,['expectedVersion','acknowledge']),version=integer(input.expectedVersion,'expectedVersion',1);
  if(input.acknowledge!==true)throw new ConflictException('Explicit exact sandbox accounting acknowledgement required');
  const result=await this.mutations.run(user,key,`outgoing-posting:${id}`,body,async tx=>{
   const {attempt,intent}=await this.scope(tx,user,id),h=attempt.instruction;
   await tx.$queryRaw`SELECT sandbox_finance_intent_lock(${intent.id})::text`;
   await this.scope(tx,user,id);
   const latest=await tx.sandboxFundingInstructionEvent.findFirstOrThrow({where:{instructionId:h.id},orderBy:{version:'desc'}});
   if(latest.version!==version||await tx.sandboxFundingOutgoingReceipt.findUnique({where:{attemptId:id}}))throw new ConflictException('Outgoing instruction changed or already posted');
   await tx.$queryRaw`SELECT sandbox_outgoing_posting_check(${id},${user.id})::text`;
   const ack=await tx.sandboxFundingBeneficiaryAcknowledgement.findUniqueOrThrow({where:{attemptId:id},include:{providerObservation:true}});
   const groups=await tx.sandboxFundingTransfer.groupBy({by:['flow'],where:{intentId:intent.id},_sum:{amountPiasters:true}});
   const flows:Flow[]=['CUSTOMER_TO_PLATFORM','RIDER_TO_MERCHANT','CUSTOMER_TO_MERCHANT','CUSTOMER_TO_RIDER','PLATFORM_TO_MERCHANT','PLATFORM_TO_RIDER'];
   const prior:Transfer[]=flows.flatMap(flow=>{const amount=groups.find(g=>g.flow===flow)?._sum.amountPiasters??0;return amount?[{id:flow,vendorOrderId:intent.vendorOrderId,currency:'EGP',flow,amountPiasters:amount,state:'VERIFIED',isSandbox:true,verification:{method:'AUDITED_FINANCE',reference:'aggregate:'+flow}}]:[];});
   const transfer=await tx.sandboxFundingTransfer.create({data:{intentId:intent.id,flow:h.flow,amountPiasters:h.amountPiasters,verificationMethod:'SANDBOX_PROVIDER',verificationReference:'mock:'+ack.providerObservation.eventId,recordedById:user.id}});
   const plan=transferJournal({orderId:intent.vendorOrder.orderId,vendorOrderId:intent.vendorOrderId,orderVersion:intent.orderVersion,currency:'EGP',mode:intent.mode as FundingMode,expectedPiasters:intent.expectedPiasters,isSandbox:true},{id:transfer.id,vendorOrderId:intent.vendorOrderId,currency:'EGP',flow:h.flow as Flow,amountPiasters:h.amountPiasters,state:'VERIFIED',isSandbox:true,verification:{method:'SANDBOX_PROVIDER',reference:transfer.verificationReference}},prior);
   await tx.sandboxFinancialJournal.create({data:{intentId:intent.id,transferId:transfer.id,lines:{create:plan.lines.map(({book,account,side,amountPiasters})=>({book,account,side,amountPiasters}))}}});
   const receipt=await tx.sandboxFundingOutgoingReceipt.create({data:{attemptId:id,transferId:transfer.id,instructionVersion:version,recordedById:user.id}});
   await tx.sandboxFundingInstructionEvent.create({data:{instructionId:h.id,version:version+1,state:'EXECUTED',actorId:user.id,outgoingReceiptAttemptId:id}});
   await tx.auditLog.create({data:{...requestOrigin(),actorId:user.id,action:'SANDBOX_OUTGOING_POSTED',entityKind:'SandboxFundingExecutionAttempt',entityId:id}});
   return {id,transferId:transfer.id,version:version+1,state:'EXECUTED',postedAt:receipt.createdAt,isSandbox:true,verifiedFunds:true,financialPosting:true,providerRequestSent:false};
  }).catch(e=>{if(e instanceof Prisma.PrismaClientKnownRequestError&&(e.code==='P2004'||e.code==='P2010'&&e.meta?.code==='P0001'))throw new ConflictException('Outgoing evidence, authority, principal or reservations changed; refresh');throw e;});
  // A committed command receipt is historical evidence, not live permission.
  await this.scope(this.db,user,id);return result;
 }
}
@Controller('api/finance/attempts')
export class OutgoingPostingController {
 constructor(private readonly postings:OutgoingPostings){}
 @Post(':id/sandbox-completion') @Header('Cache-Control','no-store') complete(@Req() r:AuthRequest,@Param('id') id:string,@Body() body:unknown){return this.postings.complete(r.principal,id,r.headers['idempotency-key'],body);}
}
