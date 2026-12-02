import { ConflictException, Controller, ForbiddenException, Get, Header, Injectable, Module, NotFoundException, Param, Req, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, Principal } from '../identity/identity';
import { text } from '../validation';
import { assertSandboxFinance } from './gate';
import { Flow, FundingMode } from './funding';
import { fundingRails, fundingTermsVersion } from './funding-terms';
import { projectPickupReadiness } from './pickup-readiness';
type Db=Prisma.TransactionClient;
@Injectable()
export class PickupReads {
 constructor(private readonly db:PrismaService){}
 private gate(){assertSandboxFinance();if(process.env.SANDBOX_PICKUP_READS_ENABLED!=='true')throw new ServiceUnavailableException('Sandbox pickup reads disabled');}
 /** One final current SQL read checks role/profile/assignment/region together;
  * no later async probe may reopen a private response publication window. */
 private async scope(tx:Db,user:Principal,id:string){
  this.gate();if(user.role!=='RIDER')throw new ForbiddenException();
  const allowed=await tx.$queryRaw<{id:string}[]>`SELECT o.id FROM "Order" o
   JOIN "DispatchAssignment" a ON a."orderId"=o.id JOIN "DispatchRoute" route ON route.id=a."routeId"
   JOIN "Rider" r ON r.id=route."riderId" JOIN "User" u ON u.id=r."userId"
   JOIN "Region" region ON region.id=o."regionId"
   WHERE o.id=${id} AND o."isSandbox" AND a.active AND r."regionId"=o."regionId"
   AND u.id=${user.id} AND u.role='RIDER' AND u."isActive" AND region."isActive"`;
  this.gate();if(!allowed.length)throw new NotFoundException();
 }
 async read(user:Principal,rawId:string){
  const id=text(rawId,'orderId',64);await this.scope(this.db,user,id);
  const result=await this.db.$transaction(async tx=>{
   await this.scope(tx,user,id);
   // This v1 prerequisite DTO cannot represent a recorded two-party pickup.
   // Fail closed instead of returning its historical no-custody flags as state.
   if(await tx.sandboxCustodyEvent.count({where:{orderId:id,kind:'RIDER_ACKNOWLEDGED'}}))return {requiresCustodyHistory:true} as const;
   const order=await tx.order.findUniqueOrThrow({where:{id},select:{id:true,status:true,version:true,regionId:true,customerId:true,
    cancellations:{select:{id:true}},
    dispatchAssignment:{select:{active:true,acceptedAt:true,route:{select:{id:true,version:true,isFrozen:true,rider:{select:{id:true,status:true}}}}}},
    dispatchJob:{select:{events:{where:{action:'RIDER_ACCEPTED_ASSIGNMENT'},orderBy:[{createdAt:'desc'},{id:'desc'}],select:{actorId:true,detail:true,createdAt:true}}}},
    vendorOrders:{orderBy:{id:'asc'},select:{id:true,branchId:true,status:true,itemTotalPiasters:true,branch:{select:{regionId:true,isActive:true,vendor:{select:{isActive:true,category:true}}}},sandboxFundingIntent:{select:{mode:true,expectedPiasters:true,currency:true,consent:{select:{customerId:true,merchantBranchId:true,termsVersion:true,rail:true}}}}}}
   }});
   const a=order.dispatchAssignment!,route=a.route,rider=route.rider;
   if(order.vendorOrders.some(v=>v.branch.regionId!==order.regionId))throw new NotFoundException();
   // Do not reconstruct consent from a user claim or infer explicit acceptance
   // from assignment presence. Match persisted same-route/same-Rider history.
   const accepted=order.dispatchJob?.events.some(e=>{
    const d=e.detail as Record<string,unknown>|null;
    return e.actorId===user.id&&d?.riderId===rider.id&&d?.routeId===route.id&&e.createdAt>=a.acceptedAt;
   })??false;
   const vendors=order.vendorOrders.map(v=>v.id);
   if(!vendors.length)throw new ConflictException('Incomplete vendor snapshot');
   const receipts=await tx.$queryRaw<{id:string;vendorOrderId:string;amountPiasters:number;currency:'EGP';flow:Flow;source:'INCOMING_CONFIRMATION'|'OUTGOING_RECEIPT';riderId:string|null}[]>`
    SELECT t.id,i."vendorOrderId",t."amountPiasters",t.currency,t.flow,
     CASE WHEN incoming."transferId" IS NOT NULL THEN 'INCOMING_CONFIRMATION' ELSE 'OUTGOING_RECEIPT' END AS source,
     claim."riderId" FROM "SandboxFundingTransfer" t JOIN "SandboxFundingIntent" i ON i.id=t."intentId"
     LEFT JOIN "SandboxFundingConfirmation" incoming ON incoming."transferId"=t.id
     LEFT JOIN "SandboxFundingClaim" claim ON claim.id=incoming."claimId"
     LEFT JOIN "SandboxFundingOutgoingReceipt" outgoing ON outgoing."transferId"=t.id
     WHERE i."vendorOrderId" IN (${Prisma.join(vendors)}) AND t.flow IN ('RIDER_TO_MERCHANT','CUSTOMER_TO_MERCHANT','PLATFORM_TO_MERCHANT')
     AND (incoming."transferId" IS NOT NULL OR outgoing."transferId" IS NOT NULL)`;
   const financial=await tx.$queryRaw<{vendorOrderId:string;held:boolean;collected:bigint}[]>`
    SELECT i."vendorOrderId",(sandbox_finance_review_reason(i.id) IS NOT NULL OR EXISTS(
     SELECT 1 FROM "SandboxFundingInstruction" h JOIN "SandboxFundingExecutionAttempt" attempt ON attempt."instructionId"=h.id
     WHERE h."intentId"=i.id AND (sandbox_outgoing_expected_state(attempt.id) NOT IN ('REJECTED_NO_FUNDS_MOVED','EXECUTED')
      OR (SELECT state FROM "SandboxFundingInstructionEvent" WHERE "instructionId"=h.id ORDER BY version DESC LIMIT 1)<>sandbox_outgoing_expected_state(attempt.id)))) AS held,
     (SELECT COALESCE(sum(t."amountPiasters"),0)::bigint FROM "SandboxFundingTransfer" t
      JOIN "SandboxFundingConfirmation" c ON c."transferId"=t.id WHERE t."intentId"=i.id AND t.flow='CUSTOMER_TO_PLATFORM') AS collected
    FROM "SandboxFundingIntent" i WHERE i."vendorOrderId" IN (${Prisma.join(vendors)})`;
   const projection=projectPickupReadiness({isSandbox:true,orderId:id,orderStatus:order.status,cancellationPending:order.cancellations.length>0,
    assignment:{active:a.active,riderId:rider.id,acceptedByRiderId:accepted?rider.id:null,riderStatus:rider.status,routeFrozen:route.isFrozen},
    branches:order.vendorOrders.map(v=>{
     const i=v.sandboxFundingIntent,f=financial.find(row=>row.vendorOrderId===v.id);
     const mode=(i?.mode??'RIDER_COD') as FundingMode;
     if(i&&(!Object.hasOwn(fundingRails,mode)||i.expectedPiasters!==v.itemTotalPiasters||i.currency!=='EGP'))throw new ConflictException('Funding snapshot requires review');
     const consent=!!i?.consent&&i.consent.customerId===order.customerId&&i.consent.merchantBranchId===v.branchId&&i.consent.termsVersion===fundingTermsVersion&&i.consent.rail===fundingRails[mode];
     return {vendorOrderId:v.id,status:v.status,goodsPiasters:v.itemTotalPiasters,mode,consentRecorded:consent,
      held:!!f?.held||(['PLATFORM_RIDER','PLATFORM_MERCHANT'].includes(mode)&&(!f||f.collected<BigInt(v.itemTotalPiasters))),
      regulated:v.branch.vendor.category==='PHARMACY',operational:v.branch.isActive&&v.branch.vendor.isActive,
      receipts:receipts.filter(r=>r.vendorOrderId===v.id)};
    })});
   return {...projection,orderVersion:order.version,routeVersion:route.version,snapshotAt:new Date().toISOString()};
  },{isolationLevel:'RepeatableRead'}).catch(e=>{if(e instanceof RangeError)throw new ConflictException('Canonical pickup facts require review');throw e;});
  await this.scope(this.db,user,id);
  if('requiresCustodyHistory' in result)throw new ConflictException('Recorded pickup requires the custody history workflow');
  return result;
 }
}
@Controller('api/rider/orders')
export class PickupReadController{
 constructor(private readonly reads:PickupReads){}
 @Get(':id/sandbox-pickup-readiness') @Header('Cache-Control','no-store') read(@Req() r:AuthRequest,@Param('id') id:string){return this.reads.read(r.principal,id);}
}
@Module({controllers:[PickupReadController],providers:[PickupReads]})
export class PickupReadModule{}
