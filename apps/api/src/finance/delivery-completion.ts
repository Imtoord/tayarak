import { BadRequestException, Body, ConflictException, Controller, Get, Header, Injectable, Module, NotFoundException, Param, Post, Query, Req, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { integer, object, text } from '../validation';
import { LogisticsModule } from '../logistics/logistics.module';
import { Plan, RoadRouting } from '../logistics/routing';
import { projectDropoffRouteProgress } from '../logistics/pickup-route-progress';
import { custodyCairo } from './custody-history';
import { DeliveryActor, DeliveryStatementModule, DeliveryStatements } from './delivery-statements';
import { settleReferral } from '../referrals/engine';

type Db=Prisma.TransactionClient;
type Binding=Awaited<ReturnType<DeliveryStatements['assertScope']>>;
type Shape={vendors:Record<string,{orderId:string;status:string;weight:number;volume:number}>;weightCap:number;volumeCap:number;waitCap:number;policyVersion:number;riderOperationVersion:number};
type Receipt={id:string;orderId:string;acknowledgementId:string;actorId:string;version:number;kind:string;occurredAt:Date};
const selection={id:true,orderId:true,acknowledgementId:true,actorId:true,version:true,kind:true,occurredAt:true} as const;
const flags={isSandbox:true,physicalDeliveryVerified:false,realDeliveryEnabled:false,financialMovement:false,verifiedPayment:false,refundGranted:false,deliveryFeeRecognized:false,commissionRecognized:false,financiallyComplete:false,providerRequestSent:false} as const;
const actor=(r:AuthRequest):DeliveryActor=>({...r.principal,sessionId:r.sessionId});

/** Synthetic operational retirement is separate from the immutable two-party
 * statement stream. Neither protocol asserts physical delivery or payment. */
@Injectable()
export class DeliveryCompletion {
 constructor(private readonly db:PrismaService,private readonly statements:DeliveryStatements,private readonly mutations:Mutations,private readonly routing:RoadRouting){}
 private gate(write=false){if(process.env.SANDBOX_DELIVERY_COMPLETION_ENABLED!=='true'||write&&process.env.SANDBOX_DELIVERY_COMPLETION_WRITES_ENABLED!=='true'||process.env.ROUTES_PROVIDER!=='disabled')throw new ServiceUnavailableException('Owned synthetic delivery completion disabled');}
 private async scope(tx:Db,user:DeliveryActor,id:string,audience:'RIDER'|'CUSTOMER',write=false,expected?:Binding){this.gate(write);const s=await this.statements.assertScope(tx,user,id,audience,write,expected);this.gate(write);return s;}
 private holds(s:Binding){const h:string[]=[];if(s.wholeCancellationRequested)h.push('WHOLE_ORDER_FROZEN');if(s.masterStatus!=='OUT_FOR_DELIVERY')h.push('MASTER_NOT_DELIVERY_OPEN');if(!s.assignmentActive||!s.riderEligible)h.push('ORIGINAL_RIDER_NOT_ELIGIBLE');if(s.routeFrozen)h.push('ROUTE_FROZEN');if(!s.allPickupsAcknowledged)h.push('ALL_MASTER_PICKUPS_REQUIRED');if(!s.nextDropoff)h.push('NOT_NEXT_PLANNED_DROPOFF');if(s.financialHeld)h.push('FINANCIAL_REVIEW_HOLD');if(!s.declarationId)h.push('RIDER_DECLARATION_REQUIRED');if(s.policyVersion<1)h.push('CURRENT_POLICY_REQUIRED');return h;}
 private writes(){return process.env.SANDBOX_DELIVERY_COMPLETION_WRITES_ENABLED==='true'&&process.env.SANDBOX_DELIVERY_STATEMENTS_WRITES_ENABLED==='true'&&process.env.FINANCE_SANDBOX_WRITES_ENABLED==='true'&&process.env.ROUTES_PROVIDER==='disabled';}
 private dto(row:Receipt,user:DeliveryActor){return {protocolVersion:1,id:row.id,orderId:row.orderId,acknowledgementId:row.acknowledgementId,version:row.version,kind:row.kind,occurredAt:row.occurredAt.toISOString(),occurredAtCairo:custodyCairo(row.occurredAt),authoredByMe:row.actorId===user.id,syntheticOperationallyComplete:true,historicalReceipt:true,...flags};}
 private conflict(e:unknown):never{if(e instanceof RangeError||e instanceof Prisma.PrismaClientKnownRequestError&&(['P2002','P2003','P2004'].includes(e.code)||e.code==='P2010'&&['P0001','22P02','22003'].includes(String(e.meta?.code))))throw new ConflictException('Delivery completion prerequisites changed; refresh');throw e;}
 private async context(tx:Db,user:DeliveryActor,id:string){
  const binding=await this.scope(tx,user,id,'CUSTOMER',true);if(this.holds(binding).length)throw new ConflictException('Complete independent next dropoff required');
  const route=await tx.dispatchRoute.findUniqueOrThrow({where:{id:binding.routeId},include:{rider:true}}),plan=route.plan as unknown as Plan;
  const [{facts}]=await tx.$queryRaw<{facts:Shape}[]>`SELECT sandbox_pickup_route_shape(${route.id},${JSON.stringify(plan)}::jsonb) AS facts`;
  const masters=await tx.order.findMany({where:{dispatchAssignment:{routeId:route.id,active:true}},orderBy:{id:'asc'},select:{id:true,status:true,version:true,cancellations:{select:{id:true}}}});
  return {binding,route,plan,facts,masters};
 }
 private snapshot(s:Binding,policyVersion:number){return {expectedCompletionVersion:0,expectedDeliveryVersion:s.acknowledgementId?2:s.declarationId?1:0,expectedOrderVersion:s.orderVersion,expectedRouteVersion:s.routeVersion,expectedRiderOperationVersion:s.riderOperationVersion,expectedPolicyVersion:policyVersion};}
 async read(user:DeliveryActor,rawId:string,audience:'RIDER'|'CUSTOMER',query:unknown={}){
  const id=text(rawId,'orderId',64);object(query,[]);await this.scope(this.db,user,id,audience);
  const result=await this.db.$transaction(async tx=>{
   const s=await this.scope(tx,user,id,audience),row=await tx.sandboxDeliveryCompletion.findUnique({where:{orderId:id},select:selection});
   const holds=row?['ALREADY_COMPLETED']:this.holds(s);
   return {s,dto:{protocolVersion:1,orderId:id,phase:row?'COMPLETED':'PENDING',completion:row?this.dto(row,user):null,snapshot:row?null:this.snapshot(s,s.policyVersion),holds,canCompleteHint:audience==='CUSTOMER'&&!row&&!holds.length&&this.writes(),...flags}};
  },{isolationLevel:'RepeatableRead'}).catch(e=>this.conflict(e));
  await this.scope(this.db,user,id,audience,false,result.s);return {...result.dto,canCompleteHint:result.dto.canCompleteHint&&this.writes()};
 }
 async complete(user:DeliveryActor,rawId:string,key:unknown,body:unknown,query:unknown={}){
  const id=text(rawId,'orderId',64);object(query,[]);await this.scope(this.db,user,id,'CUSTOMER',true);
  const input=object(body,['protocolVersion','expectedCompletionVersion','expectedDeliveryVersion','expectedOrderVersion','expectedRouteVersion','expectedRiderOperationVersion','expectedPolicyVersion','confirm']);
  if(input.protocolVersion!==1||input.confirm!==true||input.expectedCompletionVersion!==0||![1,2].includes(input.expectedDeliveryVersion as number))throw new BadRequestException('Explicit independent synthetic completion consent required');
  const versions=Object.fromEntries(['expectedCompletionVersion','expectedDeliveryVersion','expectedOrderVersion','expectedRouteVersion','expectedRiderOperationVersion','expectedPolicyVersion'].map(k=>[k,integer(input[k],k)]));
  const operation=`delivery:${id}:synthetic-completion`,replay=await this.mutations.replay(user,key,operation,body);
  if(replay){await this.scope(this.db,user,id,'CUSTOMER',true);return replay;}
  const c=await this.db.$transaction(tx=>this.context(tx,user,id),{isolationLevel:'RepeatableRead'}).catch(e=>this.conflict(e));
  if(Object.entries(this.snapshot(c.binding,c.facts.policyVersion)).some(([k,v])=>versions[k]!==v))throw new ConflictException('Completion snapshot changed; refresh');
  await this.scope(this.db,user,id,'CUSTOMER',true,c.binding);
  const [requested]=await this.db.$queryRaw<{now:Date}[]>`SELECT clock_timestamp()::timestamptz(3) AS now`;
  // A terminal one-point route has no road leg. Never invent a return trip or
  // call a provider for it; larger routes require the injected mock adapter.
  const matrix=c.plan.stops.length===1?{provider:c.plan.road.provider,profile:c.plan.road.profile,isMock:c.plan.road.isMock,obtainedAt:requested.now.valueOf(),meters:[[0]],seconds:[[0]]}:await this.routing.matrix(c.plan.stops,c.route.rider.vehicleType);
  this.gate(true);if(matrix.isMock!==true)throw new ServiceUnavailableException('Synthetic road matrix required');
  const [clock]=await this.db.$queryRaw<{now:Date}[]>`SELECT clock_timestamp()::timestamptz(3) AS now`;
  let projection:ReturnType<typeof projectDropoffRouteProgress>;
  try{projection=projectDropoffRouteProgress({orderId:id,plan:c.plan,routeFrozen:false,activeOrders:c.masters.map(o=>({id:o.id,status:o.status,hasCancellation:o.cancellations.length>0})),vendorOrders:Object.entries(c.facts.vendors).map(([vendorId,v])=>({id:vendorId,orderId:v.orderId,status:v.status,weightGrams:v.weight,volumeCm3:v.volume})),matrix,now:clock.now.valueOf(),limits:{maxWeightGrams:c.facts.weightCap,maxVolumeCm3:c.facts.volumeCap,maxReadyWaitSeconds:c.facts.waitCap}});}catch(e){this.conflict(e);}
  const result=await this.mutations.run(user,key,operation,body,async tx=>{
   await this.statements.lockSession(tx,user);const current=await this.context(tx,user,id);
   if(Object.entries(this.snapshot(current.binding,current.facts.policyVersion)).some(([k,v])=>versions[k]!==v)||JSON.stringify(current.plan)!==JSON.stringify(c.plan)||JSON.stringify(current.facts)!==JSON.stringify(c.facts)||JSON.stringify(current.masters)!==JSON.stringify(c.masters))throw new ConflictException('Completion route or workload changed; refresh');
   let s=current.binding;
   if(!s.acknowledgementId){
    const [ack]=await tx.$queryRaw<{id:string}[]>`INSERT INTO "SandboxDeliveryAcknowledgement" (id,"protocolVersion",version,kind,"declarationId","orderId","actorId","actorRole","orderVersion","routeVersion","riderOperationVersion")
     SELECT ${randomUUID()},1,2,'CUSTOMER_DELIVERY_ACKNOWLEDGED',${s.declarationId},${id},${user.id},'CUSTOMER',${s.orderVersion},${s.routeVersion},${s.riderOperationVersion}
     WHERE EXISTS(SELECT 1 FROM "AuthSession" WHERE id=${user.sessionId} AND "userId"=${user.id} AND "expiresAt">statement_timestamp()) RETURNING id`;
    if(!ack)throw new NotFoundException();s=await this.scope(tx,user,id,'CUSTOMER',true);
   }
   this.gate(true);
   const [row]=await tx.$queryRaw<Receipt[]>`INSERT INTO "SandboxDeliveryCompletion"
    (id,"protocolVersion",version,kind,"acknowledgementId","orderId","riderId","riderUserId","assignmentId","assignmentAcceptedAt","routeId","actorId","actorRole","orderVersion","routeVersion","riderOperationVersion","policyVersion","vendorOrderIds","carriedWeightAfter","carriedVolumeAfter","routeBefore","routeAfter","roadMatrix","routeProjectedAt")
    SELECT ${randomUUID()},1,1,'SYNTHETIC_DELIVERY_COMPLETED',${s.acknowledgementId},${id},${s.riderId},${s.riderUserId},${s.assignmentId},${new Date(s.acceptedAt)},${s.routeId},${user.id},'CUSTOMER',${s.orderVersion},${s.routeVersion},${s.riderOperationVersion},${c.facts.policyVersion},${JSON.stringify(Object.entries(c.facts.vendors).filter(([,v])=>v.orderId===id).map(([vendorId])=>vendorId).sort())}::jsonb,${projection.projectedCarriedWeightGrams},${projection.projectedCarriedVolumeCm3},${JSON.stringify(c.plan)}::jsonb,${JSON.stringify(projection.remainingPlan)}::jsonb,${JSON.stringify(matrix)}::jsonb,${clock.now}
    WHERE EXISTS(SELECT 1 FROM "AuthSession" WHERE id=${user.sessionId} AND "userId"=${user.id} AND "expiresAt">statement_timestamp()) RETURNING id,"orderId","acknowledgementId","actorId",version,kind,"occurredAt"`;
   if(!row)throw new NotFoundException();
   // The order is now DELIVERED (database trigger): it may decide the customer's referral, in this transaction.
   await settleReferral(tx,id);
   return this.dto(row,user);
  }).catch(e=>this.conflict(e));
  try{await this.scope(this.db,user,id,'CUSTOMER',true);}catch{throw new ServiceUnavailableException('Completion result withheld; retain exact command and key for an authorized retry');}return result;
 }
}
@Controller('api/customer/orders')
class CustomerCompletionController {
 constructor(private readonly completion:DeliveryCompletion){}
 @Get(':id/sandbox-delivery-completion') @Header('Cache-Control','no-store') read(@Req() r:AuthRequest,@Param('id') id:string,@Query() q:unknown){return this.completion.read(actor(r),id,'CUSTOMER',q);}
 @Post(':id/sandbox-delivery-completion') @Header('Cache-Control','no-store') complete(@Req() r:AuthRequest,@Param('id') id:string,@Body() b:unknown,@Query() q:unknown){return this.completion.complete(actor(r),id,r.headers['idempotency-key'],b,q);}
}
@Controller('api/rider/orders')
class RiderCompletionController {
 constructor(private readonly completion:DeliveryCompletion){}
 @Get(':id/sandbox-delivery-completion') @Header('Cache-Control','no-store') read(@Req() r:AuthRequest,@Param('id') id:string,@Query() q:unknown){return this.completion.read(actor(r),id,'RIDER',q);}
}
@Module({imports:[DeliveryStatementModule,LogisticsModule],controllers:[CustomerCompletionController,RiderCompletionController],providers:[DeliveryCompletion,Mutations]})
export class DeliveryCompletionModule{}
