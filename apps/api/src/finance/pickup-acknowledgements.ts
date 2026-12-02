import { BadRequestException, Body, ConflictException, Controller, Get, Header, Injectable, Module, Param, Post, Query, Req, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { integer, object, text } from '../validation';
import { LogisticsModule } from '../logistics/logistics.module';
import { Plan, RoadRouting } from '../logistics/routing';
import { projectPickupRouteProgress } from '../logistics/pickup-route-progress';
import { custodyCairo, RiderCustodyHistory, RiderCustodyHistoryModule } from './custody-history';
import { assertSandboxFinance } from './gate';
import { fundingRails, fundingTermsVersion } from './funding-terms';
import { emitOrderNotice } from '../commerce/order-notices';

type Db=Prisma.TransactionClient;
type Binding=Awaited<ReturnType<RiderCustodyHistory['assertScope']>>;
const flows:Record<string,string>={RIDER_COD:'RIDER_TO_MERCHANT',CUSTOMER_DIRECT:'CUSTOMER_TO_MERCHANT',PLATFORM_MERCHANT:'PLATFORM_TO_MERCHANT',PLATFORM_RIDER:'RIDER_TO_MERCHANT'};
const flags={isSandbox:true,realCustodyEnabled:false,financialMovement:false,providerRequestSent:false,refundGranted:false,financiallyComplete:false} as const;
const select={id:true,orderId:true,branchId:true,status:true,version:true,itemTotalPiasters:true,
 custodyEvents:{orderBy:{version:'asc' as const},take:3,select:{id:true,kind:true,version:true,actorId:true}},
 sandboxFundingIntent:{select:{id:true,mode:true,currency:true,expectedPiasters:true,consent:{select:{customerId:true,merchantBranchId:true,rail:true,termsVersion:true}}}},
 order:{select:{customerId:true,currency:true,chosenVehicleType:true,dispatchAssignment:{select:{id:true,active:true,acceptedAt:true,route:{select:{id:true,version:true,plan:true,rider:{select:{id:true,userId:true,status:true,vehicleType:true}}}}}}}}
} satisfies Prisma.VendorOrderSelect;
type Shape={vendors:Record<string,{orderId:string;status:string;weight:number;volume:number}>;weightCap:number;volumeCap:number;waitCap:number;policyVersion:number;riderOperationVersion:number};
type Ack={id:string;vendorOrderId:string;version:number;kind:string;occurredAt:Date;declarationId:string;vendorOrderVersion:number;routeVersion:number};

@Injectable()
export class PickupAcknowledgements {
 constructor(private readonly db:PrismaService,private readonly history:RiderCustodyHistory,private readonly mutations:Mutations,private readonly routing:RoadRouting){}
 private gate(write=false){
  assertSandboxFinance(write);
  if(process.env.SANDBOX_PICKUP_ACKNOWLEDGEMENTS_ENABLED!=='true'||process.env.ROUTES_PROVIDER!=='disabled')throw new ServiceUnavailableException('Owned synthetic pickup acknowledgement disabled');
 }
 private async scope(tx:Db,user:Principal,id:string,write=false,expected?:Binding){
  this.gate(write);const binding=await this.history.assertScope(tx,user,id,expected);this.gate(write);return binding;
 }
 private conflict(e:unknown):never{
  if(e instanceof RangeError||e instanceof Prisma.PrismaClientKnownRequestError&&(e.code==='P2002'||e.code==='P2003'||e.code==='P2004'||e.code==='P2010'&&['P0001','22P02','22003'].includes(String(e.meta?.code))))throw new ConflictException('Pickup prerequisites or history changed; refresh');
  throw e;
 }
 private async context(tx:Db,user:Principal,id:string){
  const binding=await this.scope(tx,user,id),v=await tx.vendorOrder.findUniqueOrThrow({where:{id,orderId:binding.orderId,branchId:binding.merchantBranchId},select});
  const a=v.order.dispatchAssignment,r=a?.route.rider,i=v.sandboxFundingIntent,c=i?.consent,declaration=v.custodyEvents[0];
  if(!a?.active||!r||r.status==='SUSPENDED'||binding.routeFrozen||binding.wholeCancellationRequested||!['CONFIRMED','PICKING_UP'].includes(binding.masterStatus)||v.status!=='READY'
   ||v.custodyEvents.length!==1||declaration?.version!==1||declaration.kind!=='MERCHANT_DECLARED'||declaration.actorId===user.id
   ||!i||!c||!Object.hasOwn(flows,i.mode)||i.currency!=='EGP'||v.order.currency!=='EGP'||i.expectedPiasters!==v.itemTotalPiasters
   ||c.customerId!==v.order.customerId||c.merchantBranchId!==v.branchId||c.termsVersion!==fundingTermsVersion||c.rail!==fundingRails[i.mode])throw new ConflictException('Current independent declaration, consent and ready accepted pickup required');
  const [shape]=await tx.$queryRaw<{facts:Shape}[]>`SELECT sandbox_pickup_route_shape(${a.route.id},${JSON.stringify(a.route.plan)}::jsonb) AS facts`;
  const [funds]=await tx.$queryRaw<{paid:bigint;collected:bigint;held:boolean;merchantCurrent:boolean}[]>`SELECT
   (SELECT COALESCE(sum(t."amountPiasters"),0)::bigint FROM "SandboxFundingTransfer" t
    LEFT JOIN "SandboxFundingConfirmation" confirmation ON confirmation."transferId"=t.id LEFT JOIN "SandboxFundingClaim" claim ON claim.id=confirmation."claimId"
    LEFT JOIN "SandboxFundingOutgoingReceipt" receipt ON receipt."transferId"=t.id WHERE t."intentId"=${i.id} AND t.flow=${flows[i.mode]} AND
     ((t.flow='RIDER_TO_MERCHANT' AND confirmation."transferId" IS NOT NULL AND claim."riderId"=${r.id}) OR (t.flow='CUSTOMER_TO_MERCHANT' AND confirmation."transferId" IS NOT NULL) OR (t.flow='PLATFORM_TO_MERCHANT' AND receipt."transferId" IS NOT NULL))) AS paid,
   (SELECT COALESCE(sum(t."amountPiasters"),0)::bigint FROM "SandboxFundingTransfer" t JOIN "SandboxFundingConfirmation" c ON c."transferId"=t.id WHERE t."intentId"=${i.id} AND t.flow='CUSTOMER_TO_PLATFORM') AS collected,
   (sandbox_finance_review_reason(${i.id}) IS NOT NULL OR EXISTS(SELECT 1 FROM "SandboxFundingInstruction" h JOIN "SandboxFundingExecutionAttempt" attempt ON attempt."instructionId"=h.id WHERE h."intentId"=${i.id} AND (sandbox_outgoing_expected_state(attempt.id) NOT IN ('REJECTED_NO_FUNDS_MOVED','EXECUTED') OR (SELECT state FROM "SandboxFundingInstructionEvent" WHERE "instructionId"=h.id ORDER BY version DESC LIMIT 1) IS DISTINCT FROM sandbox_outgoing_expected_state(attempt.id)))) AS held,
   EXISTS(SELECT 1 FROM "User" u JOIN "BranchMembership" m ON m."userId"=u.id WHERE u.id=${declaration.actorId} AND u.role='MERCHANT' AND u."isActive" AND m."branchId"=${v.branchId}) AS "merchantCurrent"`;
  if(!funds.merchantCurrent||funds.held||funds.paid!==BigInt(v.itemTotalPiasters)||i.mode.startsWith('PLATFORM_')&&funds.collected<BigInt(v.itemTotalPiasters))throw new ConflictException('Current independent merchant and canonical pickup funding required');
  const plan=a.route.plan as unknown as Plan;
  if(plan.stops[0]?.kind!=='PICKUP'||plan.stops[0].vendorOrderId!==id||shape.facts.policyVersion!==binding.policyVersion||shape.facts.riderOperationVersion!==binding.riderOperationVersion)throw new ConflictException('Current next pickup and policy required');
  const masters=await tx.order.findMany({where:{dispatchAssignment:{routeId:a.route.id,active:true}},select:{id:true,status:true,cancellations:{take:1,select:{id:true}}}});
  return {binding,v,a,r,i,declaration,plan,facts:shape.facts,masters};
 }
 private snapshot(c:Awaited<ReturnType<PickupAcknowledgements['context']>>){return {expectedCustodyVersion:1,expectedVendorVersion:c.v.version,expectedRouteVersion:c.a.route.version,expectedPolicyVersion:c.facts.policyVersion,expectedRiderOperationVersion:c.facts.riderOperationVersion};}
 private dto(row:Ack){return {id:row.id,vendorOrderId:row.vendorOrderId,protocolVersion:1,version:row.version,kind:row.kind,occurredAt:row.occurredAt.toISOString(),occurredAtCairo:custodyCairo(row.occurredAt),declarationId:row.declarationId,syntheticPickupRecorded:true,reportedCustodian:'RIDER',vendorVersionAfter:row.vendorOrderVersion+1,routeVersionAfter:row.routeVersion+1,historicalReceipt:true,...flags};}
 async read(user:Principal,rawId:string,query:unknown={}){
  const id=text(rawId,'vendorOrderId',64);await this.scope(this.db,user,id);object(query,[]);
  const c=await this.db.$transaction(tx=>this.context(tx,user,id),{isolationLevel:'RepeatableRead'}).catch(e=>this.conflict(e));
  const current=await this.scope(this.db,user,id,false,c.binding);
  if(current.policyVersion!==c.facts.policyVersion||current.riderOperationVersion!==c.facts.riderOperationVersion)throw new ConflictException('Pickup policy or workload changed; refresh');
  return {vendorOrderId:id,protocolVersion:1,snapshot:this.snapshot(c),canAcknowledgeHint:process.env.FINANCE_SANDBOX_WRITES_ENABLED==='true',freshServerRouteProjectionRequired:true,...flags};
 }
 async acknowledge(user:Principal,rawId:string,key:unknown,body:unknown){
  const id=text(rawId,'vendorOrderId',64);await this.scope(this.db,user,id,true);
  const input=object(body,['protocolVersion','expectedCustodyVersion','expectedVendorVersion','expectedRouteVersion','expectedPolicyVersion','expectedRiderOperationVersion','confirm']);
  if(input.protocolVersion!==1||input.expectedCustodyVersion!==1||input.confirm!==true)throw new BadRequestException('Exact independent synthetic Rider pickup confirmation required');
  const versions={expectedCustodyVersion:1,expectedVendorVersion:integer(input.expectedVendorVersion,'expectedVendorVersion'),expectedRouteVersion:integer(input.expectedRouteVersion,'expectedRouteVersion'),expectedPolicyVersion:integer(input.expectedPolicyVersion,'expectedPolicyVersion',1),expectedRiderOperationVersion:integer(input.expectedRiderOperationVersion,'expectedRiderOperationVersion')};
  const operation=`custody:${id}:rider-pickup-acknowledgement`,replay=await this.mutations.replay(user,key,operation,body);
  if(replay){await this.scope(this.db,user,id,true);return replay;}
  const c=await this.db.$transaction(tx=>this.context(tx,user,id),{isolationLevel:'RepeatableRead'}).catch(e=>this.conflict(e));
  if(Object.entries(this.snapshot(c)).some(([k,v])=>versions[k as keyof typeof versions]!==v))throw new ConflictException('Pickup snapshot changed; refresh');
  // The disabled live adapter cannot request a paid provider. Only an owned
  // injected synthetic matrix can succeed; never enable/fallback to real roads.
  await this.scope(this.db,user,id,true);
  const matrix=await this.routing.matrix(c.plan.stops,c.r.vehicleType);this.gate(true);
  if(matrix.isMock!==true)throw new ServiceUnavailableException('Synthetic pickup road matrix required');
  const [clock]=await this.db.$queryRaw<{now:Date}[]>`SELECT clock_timestamp()::timestamptz(3) AS now`;
  let after:Plan;try{after=projectPickupRouteProgress({plan:c.plan,routeFrozen:false,activeOrders:c.masters.map(o=>({id:o.id,status:o.status,hasCancellation:o.cancellations.length>0})),vendorOrders:Object.entries(c.facts.vendors).map(([vendorId,v])=>({id:vendorId,orderId:v.orderId,status:v.status,weightGrams:v.weight,volumeCm3:v.volume})),vendorOrderId:id,matrix,now:clock.now.getTime(),limits:{maxWeightGrams:c.facts.weightCap,maxVolumeCm3:c.facts.volumeCap,maxReadyWaitSeconds:c.facts.waitCap}}).remainingPlan as Plan;}
  catch(e){this.conflict(e);}
  const result=await this.mutations.run(user,key,operation,body,async tx=>{
   const current=await this.context(tx,user,id);this.gate(true);
   if(Object.entries(this.snapshot(current)).some(([k,v])=>versions[k as keyof typeof versions]!==v)||JSON.stringify(current.plan)!==JSON.stringify(c.plan))throw new ConflictException('Pickup route or workload changed; refresh');
   const [row]=await tx.$queryRaw<Ack[]>`INSERT INTO "SandboxCustodyEvent"
    (id,"protocolVersion",version,kind,"orderId","vendorOrderId","merchantBranchId","riderId","riderUserId","assignmentId","assignmentAcceptedAt","routeId","routeVersion","vendorOrderVersion","intentId","actorId","actorRole","declarationId","routeBefore","routeAfter","roadMatrix","routeProjectedAt","policyVersion","riderOperationVersion")
    VALUES (${randomUUID()},1,2,'RIDER_ACKNOWLEDGED',${current.v.orderId},${id},${current.v.branchId},${current.r.id},${current.r.userId},${current.a.id},${current.a.acceptedAt},${current.a.route.id},${versions.expectedRouteVersion},${versions.expectedVendorVersion},${current.i.id},${user.id},'RIDER',${current.declaration.id},${JSON.stringify(c.plan)}::jsonb,${JSON.stringify(after)}::jsonb,${JSON.stringify(matrix)}::jsonb,${clock.now},${versions.expectedPolicyVersion},${versions.expectedRiderOperationVersion})
    RETURNING id,"vendorOrderId",version,kind,"occurredAt","declarationId","vendorOrderVersion","routeVersion"`;
   await emitOrderNotice(tx,current.v.orderId,'SANDBOX_RIDER_ACKNOWLEDGED',row.id,id);
   return this.dto(row);
  }).catch(e=>this.conflict(e));
  await this.scope(this.db,user,id,true);return result;
 }
}
@Controller('api/rider/vendor-orders')
export class PickupAcknowledgementController{
 constructor(private readonly pickup:PickupAcknowledgements){}
 @Get(':id/sandbox-pickup-acknowledgement') @Header('Cache-Control','no-store') read(@Req() r:AuthRequest,@Param('id') id:string,@Query() query:unknown){return this.pickup.read(r.principal,id,query);}
 @Post(':id/sandbox-pickup-acknowledgement') @Header('Cache-Control','no-store') acknowledge(@Req() r:AuthRequest,@Param('id') id:string,@Body() body:unknown){return this.pickup.acknowledge(r.principal,id,r.headers['idempotency-key'],body);}
}
@Module({imports:[RiderCustodyHistoryModule,LogisticsModule],controllers:[PickupAcknowledgementController],providers:[PickupAcknowledgements,Mutations]})
export class PickupAcknowledgementModule{}
