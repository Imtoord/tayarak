import { Controller, Get, Header, Injectable, NotFoundException, Param, Query, Req } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, Principal } from '../identity/identity';
import { object, text } from '../validation';
import { assertSandboxFinance } from './gate';
import { authorizeInstructionIntent } from './instruction-scope';
import { sandboxOutgoingReady } from './sandbox-outgoing-provider';

type Tx = Prisma.TransactionClient;
/** Diagnostic snapshot only. No token, reservation release or posting authority.
 * The future atomic writer must revalidate every prerequisite under the shared
 * financial mutation fence, including evidence arriving after this snapshot. */
@Injectable()
export class OutgoingPostingAssessments {
 constructor(private readonly db: PrismaService) {}
 private async scope(tx: Tx, user: Principal, id: string) {
  const attempt = await tx.sandboxFundingExecutionAttempt.findUnique({where:{id},select:{instruction:{select:{intentId:true}}}});
  // Run role/account checks even when the target does not exist.
  if (!attempt) { await authorizeInstructionIntent(tx,user,''); throw new NotFoundException(); }
  return authorizeInstructionIntent(tx,user,attempt.instruction.intentId);
 }
 async detail(user: Principal, id: string, query: unknown) {
  assertSandboxFinance(); text(id,'attemptId',64); object(query,[]);
  const result = await this.db.$transaction(async tx => {
   const intent = await this.scope(tx,user,id);
   const attempt = await tx.sandboxFundingExecutionAttempt.findUniqueOrThrow({where:{id},include:{instruction:{include:{events:{orderBy:{version:'desc'},take:1}}},beneficiaryAcknowledgement:{include:{providerObservation:true}}}});
   const h=attempt.instruction, latest=h.events[0], ack=attempt.beneficiaryAcknowledgement, proof=ack?.providerObservation;
   const facts=(await tx.$queryRaw<{
    state:string; conflict:boolean; corrected:boolean; unbound:boolean; legacy:boolean;
    beneficiary_current:boolean; beneficiary_independent:boolean; reviewer_independent:boolean;
    funds:bigint; merchant_received:bigint; rider_due:bigint; rider_profiles:number; original_rider:boolean; reserved:bigint; assessed_at:Date;
   }[]>`SELECT sandbox_outgoing_expected_state(${id}) AS state,
    EXISTS(SELECT 1 FROM "SandboxFundingInstruction" i JOIN "SandboxFundingExecutionAttempt" a ON a."instructionId"=i.id WHERE i."intentId"=${intent.id} AND sandbox_outgoing_expected_state(a.id)='HELD_PROVIDER_CONFLICT') AS conflict,
    EXISTS(SELECT 1 FROM "SandboxFinancialJournal" WHERE "intentId"=${intent.id} AND "reversalOfId" IS NOT NULL) AS corrected,
    EXISTS(SELECT 1 FROM "SandboxFundingTransfer" t WHERE t."intentId"=${intent.id} AND NOT sandbox_transfer_canonical(t.id)) AS unbound,
    EXISTS(SELECT 1 FROM "MerchantPayment" WHERE "vendorOrderId"=${intent.vendorOrderId} AND (status<>'UNPAID' OR "paidAt" IS NOT NULL)) AS legacy,
    COALESCE(sandbox_beneficiary_visible(${id},${ack?.actorId??''}),false) AS beneficiary_current,
    COALESCE(sandbox_beneficiary_independent(${id},${ack?.actorId??''}),false) AS beneficiary_independent,
    (${user.id}<>${intent.vendorOrder.order.customerId} AND ${user.id}<>${ack?.actorId??''}
     AND NOT EXISTS(SELECT 1 FROM "SandboxFundingOutgoingObservation" WHERE "attemptId"=${id} AND "recordedById"=${user.id})) AS reviewer_independent,
    (SELECT COALESCE(sum(CASE WHEN flow='CUSTOMER_TO_PLATFORM' THEN "amountPiasters" WHEN flow IN ('PLATFORM_TO_MERCHANT','PLATFORM_TO_RIDER') THEN -"amountPiasters" ELSE 0 END),0)::bigint FROM "SandboxFundingTransfer" WHERE "intentId"=${intent.id}) AS funds,
    (SELECT COALESCE(sum("amountPiasters"),0)::bigint FROM "SandboxFundingTransfer" WHERE "intentId"=${intent.id} AND flow IN ('RIDER_TO_MERCHANT','CUSTOMER_TO_MERCHANT','PLATFORM_TO_MERCHANT')) AS merchant_received,
    (SELECT COALESCE(sum(CASE WHEN c.flow='RIDER_TO_MERCHANT' THEN c."amountPiasters" WHEN c.flow IN ('CUSTOMER_TO_RIDER','PLATFORM_TO_RIDER') THEN -c."amountPiasters" ELSE 0 END),0)::bigint FROM "SandboxFundingClaim" c JOIN "SandboxFundingConfirmation" f ON f."claimId"=c.id WHERE c."intentId"=${intent.id} AND c."riderId"=${h.beneficiaryId}) - (SELECT COALESCE(sum(t."amountPiasters"),0)::bigint FROM "SandboxFundingOutgoingReceipt" receipt JOIN "SandboxFundingTransfer" t ON t.id=receipt."transferId" JOIN "SandboxFundingExecutionAttempt" a ON a.id=receipt."attemptId" JOIN "SandboxFundingInstruction" instruction ON instruction.id=a."instructionId" WHERE t."intentId"=${intent.id} AND t.flow='PLATFORM_TO_RIDER' AND instruction."beneficiaryId"=${h.beneficiaryId}) AS rider_due,
    (SELECT count(DISTINCT c."riderId")::int FROM "SandboxFundingClaim" c JOIN "SandboxFundingConfirmation" f ON f."claimId"=c.id WHERE c."intentId"=${intent.id} AND c.flow='RIDER_TO_MERCHANT') AS rider_profiles,
    EXISTS(SELECT 1 FROM "SandboxFundingClaim" c JOIN "SandboxFundingConfirmation" f ON f."claimId"=c.id WHERE c."intentId"=${intent.id} AND c.flow='RIDER_TO_MERCHANT' AND c."riderId"=${h.beneficiaryId}) AS original_rider,
    (SELECT COALESCE(sum(i."amountPiasters"),0)::bigint FROM "SandboxFundingInstruction" i
     JOIN LATERAL(SELECT state FROM "SandboxFundingInstructionEvent" WHERE "instructionId"=i.id ORDER BY version DESC LIMIT 1) last ON true
     WHERE i."intentId"=${intent.id} AND i.id<>${h.id} AND ((i."expiresAt">sandbox_instruction_now() AND last.state IN ('PROPOSED','APPROVED')) OR last.state IN ('EXECUTION_PENDING','OUTCOME_UNKNOWN','PROVIDER_CONFIRMED','HELD_PROVIDER_CONFLICT'))) AS reserved,
    statement_timestamp() AS assessed_at`)[0];
   const reasons:string[]=[];
   const exactDirection=h.currency==='EGP' && (h.flow==='PLATFORM_TO_MERCHANT' && intent.mode==='PLATFORM_MERCHANT' && h.beneficiaryKind==='MERCHANT_BRANCH' && h.beneficiaryId===intent.vendorOrder.branchId || h.flow==='PLATFORM_TO_RIDER' && intent.mode==='PLATFORM_RIDER' && h.beneficiaryKind==='RIDER' && facts.rider_profiles===1 && facts.original_rider);
   if (!exactDirection) reasons.push('BENEFICIARY_DIRECTION_MISMATCH');
   if (facts.conflict) reasons.push('CONFLICTING_OUTGOING_PROOFS');
   if (facts.corrected) reasons.push('COMPENSATION_UNRECONCILED');
   if (facts.unbound) reasons.push('UNBOUND_FINANCIAL_FACTS');
   if (facts.legacy) reasons.push('LEGACY_MERCHANT_PAYMENT_UNRECONCILED');
   if (facts.state==='EXECUTED') reasons.push('ALREADY_POSTED');
   else if (facts.state!=='PROVIDER_CONFIRMED' || latest?.state!=='PROVIDER_CONFIRMED') reasons.push('PROVIDER_SUCCESS_REQUIRED');
   if (!ack) reasons.push('BENEFICIARY_ACKNOWLEDGEMENT_REQUIRED');
   else {
    if (!facts.beneficiary_current || !facts.beneficiary_independent) reasons.push('BENEFICIARY_AUTHORITY_CHANGED');
    if (ack.amountPiasters!==h.amountPiasters || ack.currency!==h.currency || ack.instructionVersion>latest.version || !proof || proof.attemptId!==id || proof.outcome!=='CONFIRMED' || proof.provider!==attempt.provider || proof.attemptNonce!==attempt.nonce || proof.flow!==h.flow || proof.amountPiasters!==h.amountPiasters || proof.currency!==h.currency || proof.payeeKind!==h.beneficiaryKind || proof.payeeId!==h.beneficiaryId) reasons.push('EXACT_ACKNOWLEDGED_PROOF_REQUIRED');
   }
   if (!facts.reviewer_independent) reasons.push('INDEPENDENT_FINANCE_REVIEWER_REQUIRED');
   const due=h.flow==='PLATFORM_TO_MERCHANT'?BigInt(intent.expectedPiasters)-facts.merchant_received:facts.rider_due;
   const moneyValid=[facts.funds,due,facts.reserved].every(v=>v>=0n && v<=2147483647n);
   if (!moneyValid) reasons.push('FINANCIAL_AMOUNT_OUT_OF_RANGE');
   if (BigInt(h.amountPiasters)>facts.funds-facts.reserved) reasons.push('INSUFFICIENT_CANONICAL_FUNDS');
   if (BigInt(h.amountPiasters)>due-facts.reserved) reasons.push('BENEFICIARY_PRINCIPAL_EXCEEDED');
   const amountsReliable=moneyValid && exactDirection && !facts.conflict && !facts.corrected && !facts.unbound && !facts.legacy;
   const available=facts.funds<due?facts.funds-facts.reserved:due-facts.reserved;
   return {id,version:latest.version,state:facts.state,flow:h.flow,amountPiasters:h.amountPiasters,currency:'EGP',beneficiaryLabel:h.beneficiaryLabel,
    assessedAt:facts.assessed_at,prerequisitesSatisfied:reasons.length===0,reasons,
    platformFundsPiasters:amountsReliable?Number(facts.funds):null,beneficiaryDuePiasters:amountsReliable?Number(due):null,otherReservationsPiasters:amountsReliable?Number(facts.reserved):null,
    availableForAttemptPiasters:amountsReliable?Number(available<0n?0n:available):null,
    completionEnabled:sandboxOutgoingReady(),isSandbox:true,verifiedFunds:false,financialPosting:false,canPost:false,outgoingPostingImplemented:true,providerRequestSent:false};
  },{isolationLevel:'RepeatableRead'});
  await this.scope(this.db,user,id); return result;
 }
}
@Controller('api/finance/attempts')
export class OutgoingPostingAssessmentController {
 constructor(private readonly assessments:OutgoingPostingAssessments){}
 @Get(':id/posting-assessment') @Header('Cache-Control','no-store') detail(@Req() r:AuthRequest,@Param('id') id:string,@Query() query:unknown){return this.assessments.detail(r.principal,id,query);}
}
