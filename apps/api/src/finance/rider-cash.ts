import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { checkedMoney } from '../commerce/cart';
type Db = Prisma.TransactionClient;

/** Conservative operational reservation. Active masters reserve their full
 * goods value, regardless of payment mode/claims. Only canonical repayments to
 * the SAME immutable rider can reduce historical sandbox advances; holds never
 * imply recovered cash. Delivery earnings/commission never enter this budget.
 */
export async function riderReservedCash(db: Db, riderId: string, active: readonly {id:string;productsTotalPiasters:number;vendorOrders?:readonly {status:string;itemTotalPiasters:number}[]}[]) {
 // A shop that refused its part is never paid, so its goods are not reserved (only where the caller reads the shops).
 const refused=(o:(typeof active)[number])=>(o.vendorOrders??[]).filter(v=>v.status==='CANCELLED').reduce((s,v)=>s+v.itemTotalPiasters,0);
 let cash=active.reduce((s,o)=>checkedMoney(s+o.productsTotalPiasters-refused(o)),0);
 const activeIds=active.map(o=>o.id);
 const legacy=await db.merchantPayment.findMany({where:{riderId,vendorOrder:{orderId:{notIn:activeIds}},OR:[{paidAt:{not:null}},{status:{not:'UNPAID'}}]},include:{returns:{include:{refunds:true}}}});
 for(const p of legacy)cash=checkedMoney(cash+Math.max(0,p.amountPiasters-p.returns.reduce((s,r)=>s+r.refunds.reduce((a,f)=>a+f.amountPiasters,0),0)));
 // Trusted old storage fixtures have no canonical rider binding. They cannot
 // silently release cash capacity or authorize a new operational assignment.
 const unbound=await db.$queryRaw<{count:number}[]>`
  SELECT count(*)::int AS count FROM "SandboxFundingTransfer" t
  JOIN "SandboxFundingIntent" i ON i.id=t."intentId" JOIN "VendorOrder" v ON v.id=i."vendorOrderId"
  JOIN "DispatchAssignment" a ON a."orderId"=v."orderId" JOIN "DispatchRoute" route ON route.id=a."routeId"
  WHERE route."riderId"=${riderId} AND t.flow IN ('RIDER_TO_MERCHANT','CUSTOMER_TO_RIDER','PLATFORM_TO_RIDER')
  AND NOT sandbox_transfer_canonical(t.id)`;
 if(unbound[0].count)throw new ConflictException('Unbound rider funds require reconciliation');
 const excluded=activeIds.length?Prisma.sql`AND v."orderId" NOT IN (${Prisma.join(activeIds)})`:Prisma.empty;
 const rows=await db.$queryRaw<{due:bigint}[]>`
  SELECT COALESCE(sum(greatest(0,x.advance-CASE WHEN x.held THEN 0 ELSE x.recovered END)),0)::bigint AS due FROM (
   SELECT c."intentId",sum(CASE WHEN c.flow='RIDER_TO_MERCHANT' THEN c."amountPiasters" ELSE 0 END) AS advance,
    sum(CASE WHEN c.flow IN ('CUSTOMER_TO_RIDER','PLATFORM_TO_RIDER') THEN c."amountPiasters" ELSE 0 END) AS recovered,
    (EXISTS(SELECT 1 FROM "SandboxFinancialJournal" j WHERE j."intentId"=c."intentId" AND j."reversalOfId" IS NOT NULL)
    OR EXISTS(SELECT 1 FROM "SandboxFundingExecutionAttempt" a JOIN "SandboxFundingInstruction" i ON i.id=a."instructionId" WHERE i."intentId"=c."intentId" AND (sandbox_outgoing_expected_state(a.id) NOT IN ('REJECTED_NO_FUNDS_MOVED','EXECUTED') OR (SELECT state FROM "SandboxFundingInstructionEvent" WHERE "instructionId"=i.id ORDER BY version DESC LIMIT 1)<>sandbox_outgoing_expected_state(a.id)))) AS held
   FROM (
    SELECT c."intentId",c.flow,c."amountPiasters",c."riderId" FROM "SandboxFundingClaim" c JOIN "SandboxFundingConfirmation" f ON f."claimId"=c.id
    UNION ALL SELECT t."intentId",t.flow,t."amountPiasters",instruction."beneficiaryId" AS "riderId" FROM "SandboxFundingOutgoingReceipt" receipt JOIN "SandboxFundingTransfer" t ON t.id=receipt."transferId" JOIN "SandboxFundingExecutionAttempt" a ON a.id=receipt."attemptId" JOIN "SandboxFundingInstruction" instruction ON instruction.id=a."instructionId" WHERE t.flow='PLATFORM_TO_RIDER'
   ) c
   JOIN "SandboxFundingIntent" i ON i.id=c."intentId" JOIN "VendorOrder" v ON v.id=i."vendorOrderId"
   WHERE c."riderId"=${riderId} ${excluded} GROUP BY c."intentId"
  ) x`;
 // "Order anything" requests the Rider holds: the receipt once bought, the customer's spending limit before.
 const anything=await db.anythingOrder.findMany({where:{riderId,status:{in:['ACCEPTED','PURCHASED']}},select:{maxGoodsPiasters:true,receiptPiasters:true}});
 for(const o of anything)cash=checkedMoney(cash+(o.receiptPiasters??o.maxGoodsPiasters));
 return checkedMoney(cash+Number(rows[0].due));
}
export async function sandboxRiderGoodsPaid(db:Db,orderId:string) {
 return !!await db.sandboxFundingTransfer.count({where:{flow:'RIDER_TO_MERCHANT',intent:{vendorOrder:{orderId}}}});
}
