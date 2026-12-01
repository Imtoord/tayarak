import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Header, Injectable, Module, NotFoundException, Param, Post, Query, Req, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { integer, object, text } from '../validation';
import { assertSandboxFinance } from './gate';
import { custodyCairo } from './custody-history';
import { readOwnedDeliveryFacts } from './delivery-native-facts';

type Db=Prisma.TransactionClient;
export type DeliveryActor=Principal & Readonly<{sessionId:string}>;
function deliveryActor(r:AuthRequest):DeliveryActor{return {...r.principal,sessionId:r.sessionId};}
type Audience='RIDER'|'CUSTOMER';
type Scope={orderId:string;customerId:string;riderId:string;riderUserId:string;assignmentId:string;acceptedAt:string;routeId:string;
 orderVersion:number;routeVersion:number;riderOperationVersion:number;policyVersion:number;declarationId:string|null;acknowledgementId:string|null;
 masterStatus:string;assignmentActive:boolean;routeFrozen:boolean;wholeCancellationRequested:boolean;riderEligible:boolean;
 allPickupsAcknowledged:boolean;nextDropoff:boolean;financialHeld:boolean};
const identityKeys=['orderId','customerId','riderId','riderUserId','assignmentId','acceptedAt','routeId'] as const;
const stateKeys=['orderVersion','routeVersion','riderOperationVersion','policyVersion','declarationId','acknowledgementId','masterStatus','assignmentActive','routeFrozen','wholeCancellationRequested','riderEligible','allPickupsAcknowledged','nextDropoff','financialHeld'] as const;
const flags={isSandbox:true,statementOnly:true,physicalDeliveryVerified:false,orderCompletionEnabled:false,realDeliveryEnabled:false,financialMovement:false,verifiedPayment:false,refundGranted:false,deliveryFeeRecognized:false,commissionRecognized:false,financiallyComplete:false,providerRequestSent:false} as const;
type Event={id:string;orderId:string;actorId:string;version:number;kind:string;occurredAt:Date};
const selection={id:true,orderId:true,actorId:true,version:true,kind:true,occurredAt:true} as const;
@Injectable()
export class DeliveryStatements {
 constructor(private readonly db:PrismaService,private readonly mutations:Mutations){}
 assertGate(write=false){
  assertSandboxFinance(write);
  if(process.env.SANDBOX_DELIVERY_STATEMENTS_ENABLED!=='true'||write&&(process.env.SANDBOX_DELIVERY_STATEMENTS_WRITES_ENABLED!=='true'||process.env.ROUTES_PROVIDER!=='disabled'))throw new ServiceUnavailableException('Owned synthetic delivery statements disabled');
  let u:URL;try{u=new URL(process.env.DATABASE_URL??'');}catch{throw new ServiceUnavailableException('Owned synthetic delivery context required');}
  const schema=u.searchParams.get('schema')??'';
  if(!['postgres:','postgresql:'].includes(u.protocol)||!['localhost','127.0.0.1'].includes(u.hostname)||u.searchParams.getAll('schema').length!==1||!/^tayarak_finance_demo_[a-f0-9]{24}$/.test(schema))throw new ServiceUnavailableException('Owned synthetic delivery context required');
  let database:string;try{database=decodeURIComponent(u.pathname.slice(1));}catch{throw new ServiceUnavailableException('Owned synthetic delivery context required');}return {schema,database};
 }
 /** Final one-statement original actor/native identity and state fence. No
  * response publication follows it with another asynchronous operation. */
 async assertScope(tx:Db,user:DeliveryActor,id:string,audience:Audience,write=false,expected?:Scope){
  const target=this.assertGate(write);if(user.role!==audience)throw new ForbiddenException();if(typeof user.sessionId!=='string'||!user.sessionId)throw new NotFoundException();
  const [row]=await tx.$queryRaw<{owned:boolean;binding:Scope|null}[]>`SELECT
   (sandbox_custody_owned_schema() AND current_schema()=${target.schema} AND current_database()=${target.database}) AS owned,
   (SELECT jsonb_build_object('orderId',o.id,'customerId',o."customerId",'riderId',r.id,'riderUserId',r."userId",'assignmentId',a.id,
    'acceptedAt',to_char(a."acceptedAt" AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'routeId',rt.id,
    'orderVersion',o.version,'routeVersion',rt.version,'riderOperationVersion',r."operationVersion",'declarationId',d.id,'acknowledgementId',ack.id,
    'policyVersion',COALESCE((SELECT version FROM "VehiclePolicy" WHERE "regionId"=r."regionId" AND "vehicleType"=r."vehicleType"),0),
    'masterStatus',o.status,'assignmentActive',a.active,'routeFrozen',rt."isFrozen",'wholeCancellationRequested',EXISTS(SELECT 1 FROM "CancellationRequest" WHERE "orderId"=o.id),
    'riderEligible',ru.role='RIDER' AND ru."isActive" AND r.status IN ('ACTIVE','INACTIVE') AND r."vehicleType"=o."chosenVehicleType" AND region."isActive",
    'allPickupsAcknowledged',EXISTS(SELECT 1 FROM "VendorOrder" WHERE "orderId"=o.id) AND NOT EXISTS(
     SELECT 1 FROM "VendorOrder" v JOIN "VendorBranch" b ON b.id=v."branchId" JOIN "Vendor" merchant ON merchant.id=b."vendorId"
     WHERE v."orderId"=o.id AND (v.status::text NOT IN ('PICKED_UP','DELIVERED') OR b."regionId"<>o."regionId" OR merchant.category='PHARMACY' OR NOT EXISTS(
      SELECT 1 FROM "SandboxCustodyEvent" e JOIN "SandboxCustodyEvent" declaration ON declaration.id=e."declarationId"
      WHERE e."vendorOrderId"=v.id AND e.version=2 AND e.kind='RIDER_ACKNOWLEDGED' AND e."protocolVersion"=1
      AND e."orderId"=o.id AND e."merchantBranchId"=b.id AND e."riderId"=r.id AND e."riderUserId"=ru.id AND e."actorId"=ru.id AND e."actorRole"='RIDER'
      AND e."assignmentId"=a.id AND e."assignmentAcceptedAt"=a."acceptedAt" AND e."routeId"=rt.id
      AND declaration.version=1 AND declaration.kind='MERCHANT_DECLARED' AND declaration."actorRole"='MERCHANT' AND declaration."actorId"<>ru.id
      AND declaration."vendorOrderId"=v.id AND declaration."orderId"=o.id AND declaration."merchantBranchId"=b.id
      AND declaration."riderId"=r.id AND declaration."riderUserId"=ru.id AND declaration."assignmentId"=a.id AND declaration."assignmentAcceptedAt"=a."acceptedAt" AND declaration."routeId"=rt.id))),
    'nextDropoff',COALESCE(rt.plan->'stops'->0->>'kind'='DROPOFF' AND rt.plan->'stops'->0->>'orderId'=o.id AND rt.plan->'stops'->0->>'key'=o.id AND rt.plan->'stops'->0->>'vendorOrderId' IS NULL AND (rt.plan->'stops'->0->>'lat')::numeric=o."destinationLat" AND (rt.plan->'stops'->0->>'lng')::numeric=o."destinationLng",false),
    'financialHeld',EXISTS(SELECT 1 FROM "SandboxFundingIntent" i JOIN "VendorOrder" v ON v.id=i."vendorOrderId" WHERE v."orderId"=o.id
     AND (sandbox_finance_review_reason(i.id) IS NOT NULL OR EXISTS(SELECT 1 FROM "SandboxFundingInstruction" h
      JOIN "SandboxFundingExecutionAttempt" attempt ON attempt."instructionId"=h.id WHERE h."intentId"=i.id
      AND (sandbox_outgoing_expected_state(attempt.id) NOT IN ('REJECTED_NO_FUNDS_MOVED','EXECUTED') OR
       (SELECT state FROM "SandboxFundingInstructionEvent" WHERE "instructionId"=h.id ORDER BY version DESC LIMIT 1) IS DISTINCT FROM sandbox_outgoing_expected_state(attempt.id))))))
    FROM "Order" o JOIN "DeliveryQuote" q ON q.id=o."quoteId" JOIN "DispatchAssignment" a ON a."orderId"=o.id
    JOIN "DispatchRoute" rt ON rt.id=a."routeId" JOIN "Rider" r ON r.id=rt."riderId" JOIN "User" ru ON ru.id=r."userId"
    JOIN "User" reader ON reader.id=${user.id} JOIN "Region" region ON region.id=o."regionId"
    LEFT JOIN "SandboxDeliveryDeclaration" d ON d."orderId"=o.id LEFT JOIN "SandboxDeliveryAcknowledgement" ack ON ack."declarationId"=d.id
    WHERE o.id=${id} AND o."isSandbox" AND q."isMock" AND o.currency='EGP' AND q."customerId"=o."customerId" AND q."regionId"=o."regionId"
    AND r."regionId"=o."regionId" AND reader.role::text=${audience} AND reader."isActive"
    AND EXISTS(SELECT 1 FROM "AuthSession" auth WHERE auth.id=${user.sessionId} AND auth."userId"=reader.id AND auth."expiresAt">statement_timestamp())
    AND ((${audience}='RIDER' AND reader.id=ru.id) OR (${audience}='CUSTOMER' AND reader.id=o."customerId"))
    AND (a.active OR d.id IS NOT NULL) AND ru.id<>o."customerId"
    AND (d.id IS NULL OR (d."protocolVersion"=1 AND d.version=1 AND d.kind='RIDER_DELIVERY_DECLARED' AND d."actorRole"='RIDER' AND d."actorId"=ru.id
     AND d."customerId"=o."customerId" AND d."riderId"=r.id AND d."riderUserId"=ru.id AND d."assignmentId"=a.id AND d."assignmentAcceptedAt"=a."acceptedAt" AND d."routeId"=rt.id))
    AND (ack.id IS NULL OR (ack."protocolVersion"=1 AND ack.version=2 AND ack.kind='CUSTOMER_DELIVERY_ACKNOWLEDGED' AND ack."actorRole"='CUSTOMER' AND ack."actorId"=o."customerId" AND ack."orderId"=o.id))
    AND EXISTS(SELECT 1 FROM "DispatchJob" job JOIN "DispatchEvent" accepted ON accepted."jobId"=job.id WHERE job."orderId"=o.id
     AND accepted.action='RIDER_ACCEPTED_ASSIGNMENT' AND accepted."actorId"=ru.id AND accepted.detail->>'riderId'=r.id AND accepted.detail->>'routeId'=rt.id AND accepted."createdAt">=a."acceptedAt")) AS binding`;
  const current=this.assertGate(write);if(!row?.owned||current.schema!==target.schema||current.database!==target.database)throw new ServiceUnavailableException('Owned synthetic delivery context changed');
  if(!row.binding||expected&&identityKeys.some(k=>row.binding![k]!==expected[k]))throw new NotFoundException();
  if(expected&&stateKeys.some(k=>row.binding![k]!==expected[k]))throw new ConflictException('Delivery statement snapshot changed; refresh');return row.binding;
 }
 async lockSession(tx:Db,user:DeliveryActor){
  // Order a new mutation before a concurrent logout. A stale Serializable
  // session snapshot must retry; final publication rechecks after commit.
  const sessions=await tx.$queryRaw<{id:string}[]>`SELECT id FROM "AuthSession"
   WHERE id=${user.sessionId} AND "userId"=${user.id} AND "expiresAt">statement_timestamp() FOR SHARE`;
  if(sessions.length!==1)throw new NotFoundException();
 }
 private holds(s:Scope,audience:Audience){
  const holds:string[]=[];if(s.wholeCancellationRequested)holds.push('WHOLE_ORDER_FROZEN');if(s.masterStatus!=='OUT_FOR_DELIVERY')holds.push('MASTER_NOT_DELIVERY_OPEN');
  if(!s.assignmentActive||!s.riderEligible)holds.push('ORIGINAL_RIDER_NOT_ELIGIBLE');if(s.routeFrozen)holds.push('ROUTE_FROZEN');
  if(!s.allPickupsAcknowledged)holds.push('ALL_MASTER_PICKUPS_REQUIRED');if(!s.nextDropoff)holds.push('NOT_NEXT_PLANNED_DROPOFF');if(s.financialHeld)holds.push('FINANCIAL_REVIEW_HOLD');
  if(s.acknowledgementId)holds.push('ALREADY_ACKNOWLEDGED');else if(audience==='RIDER'&&s.declarationId)holds.push('ALREADY_DECLARED');else if(audience==='CUSTOMER'&&!s.declarationId)holds.push('RIDER_DECLARATION_REQUIRED');return holds;
 }
 private event(row:Event,user:DeliveryActor){return {id:row.id,orderId:row.orderId,version:row.version,kind:row.kind,occurredAt:row.occurredAt.toISOString(),occurredAtCairo:custodyCairo(row.occurredAt),authoredByMe:row.actorId===user.id,...flags};}
 private writes(){return process.env.FINANCE_SANDBOX_WRITES_ENABLED==='true'&&process.env.SANDBOX_DELIVERY_STATEMENTS_WRITES_ENABLED==='true'&&process.env.ROUTES_PROVIDER==='disabled';}
 private conflict(e:unknown):never{if(e instanceof RangeError||e instanceof Prisma.PrismaClientKnownRequestError&&(['P2002','P2003','P2004'].includes(e.code)||e.code==='P2010'&&['P0001','22P02','22003'].includes(String(e.meta?.code))))throw new ConflictException('Delivery statements or prerequisites changed; refresh');throw e;}
 async read(user:DeliveryActor,rawId:string,audience:Audience,query:unknown={}){
  const id=text(rawId,'orderId',64);object(query,[]);await this.assertScope(this.db,user,id,audience);
  const {result,scope}=await this.db.$transaction(async tx=>{
   const s=await this.assertScope(tx,user,id,audience),declaration=s.declarationId?await tx.sandboxDeliveryDeclaration.findUniqueOrThrow({where:{id:s.declarationId},select:selection}):null,
    ack=s.acknowledgementId?await tx.sandboxDeliveryAcknowledgement.findUniqueOrThrow({where:{id:s.acknowledgementId},select:selection}):null,holds=this.holds(s,audience);
   return {scope:s,result:{protocolVersion:1,orderId:id,phase:ack?'ACKNOWLEDGED':declaration?'DECLARED':'EMPTY',version:ack?2:declaration?1:0,
    riderDeclaration:declaration?this.event(declaration,user):null,customerAcknowledgement:ack?this.event(ack,user):null,
    snapshot:{deliveryVersion:ack?2:declaration?1:0,orderVersion:s.orderVersion,routeVersion:s.routeVersion,riderOperationVersion:s.riderOperationVersion},
    holds,canDeclareHint:audience==='RIDER'&&holds.length===0&&this.writes(),canAcknowledgeHint:audience==='CUSTOMER'&&holds.length===0&&this.writes(),...flags}};
  },{isolationLevel:'RepeatableRead'}).catch(e=>this.conflict(e));
  await this.assertScope(this.db,user,id,audience,false,scope);return {...result,canDeclareHint:result.canDeclareHint&&this.writes(),canAcknowledgeHint:result.canAcknowledgeHint&&this.writes()};
 }
 async append(user:DeliveryActor,rawId:string,audience:Audience,key:unknown,body:unknown,query:unknown={}){
  const id=text(rawId,'orderId',64);object(query,[]);await this.assertScope(this.db,user,id,audience,true);
  const input=object(body,['protocolVersion','expectedDeliveryVersion','expectedOrderVersion','expectedRouteVersion','expectedRiderOperationVersion','confirm']);
  if(input.protocolVersion!==1||input.confirm!==true)throw new BadRequestException('Explicit independent synthetic delivery statement confirmation required');
  const version=integer(input.expectedDeliveryVersion,'expectedDeliveryVersion'),orderVersion=integer(input.expectedOrderVersion,'expectedOrderVersion'),
   routeVersion=integer(input.expectedRouteVersion,'expectedRouteVersion'),riderOperationVersion=integer(input.expectedRiderOperationVersion,'expectedRiderOperationVersion');
  if(version!==(audience==='RIDER'?0:1))throw new BadRequestException('Exact next independent delivery statement version required');
  const result=await this.mutations.run(user,key,`delivery:${id}:${audience}`,body,async tx=>{
   await this.lockSession(tx,user);const s=await this.assertScope(tx,user,id,audience,true);
   if(this.holds(s,audience).length||s.orderVersion!==orderVersion||s.routeVersion!==routeVersion||s.riderOperationVersion!==riderOperationVersion)throw new ConflictException('Delivery statement prerequisites changed; refresh');
   this.assertGate(true);let row:Event;
   if(audience==='RIDER'){
    const facts=await readOwnedDeliveryFacts(tx,id);this.assertGate(true);
    [row]=await tx.$queryRaw<Event[]>`INSERT INTO "SandboxDeliveryDeclaration" (id,"protocolVersion",version,kind,"orderId","customerId","riderId","riderUserId","assignmentId","assignmentAcceptedAt","routeId","orderVersion","routeVersion","riderOperationVersion","actorId","actorRole",pickups)
    SELECT ${randomUUID()},1,1,'RIDER_DELIVERY_DECLARED',${id},${s.customerId},${s.riderId},${s.riderUserId},${s.assignmentId},${new Date(s.acceptedAt)},${s.routeId},${orderVersion},${routeVersion},${riderOperationVersion},${user.id},'RIDER',${JSON.stringify(facts.pickupCoverage.pickups)}::jsonb WHERE EXISTS(SELECT 1 FROM "AuthSession" auth WHERE auth.id=${user.sessionId} AND auth."userId"=${user.id} AND auth."expiresAt">statement_timestamp())
    RETURNING id,"orderId","actorId",version,kind,"occurredAt"`;
   }else{
    [row]=await tx.$queryRaw<Event[]>`INSERT INTO "SandboxDeliveryAcknowledgement" (id,"protocolVersion",version,kind,"declarationId","orderId","actorId","actorRole","orderVersion","routeVersion","riderOperationVersion")
    SELECT ${randomUUID()},1,2,'CUSTOMER_DELIVERY_ACKNOWLEDGED',${s.declarationId},${id},${user.id},'CUSTOMER',${orderVersion},${routeVersion},${riderOperationVersion} WHERE EXISTS(SELECT 1 FROM "AuthSession" auth WHERE auth.id=${user.sessionId} AND auth."userId"=${user.id} AND auth."expiresAt">statement_timestamp()) RETURNING id,"orderId","actorId",version,kind,"occurredAt"`;
   }
   if(!row)throw new NotFoundException();return this.event(row,user);
  }).catch(e=>this.conflict(e));
  try{await this.assertScope(this.db,user,id,audience,true);}catch{throw new ServiceUnavailableException('Delivery result withheld; retain the exact command and key for an authorized retry');}return result;
 }
}
@Controller('api/rider/orders')
export class RiderDeliveryStatementController {
 constructor(private readonly statements:DeliveryStatements){}
 @Get(':id/sandbox-delivery') @Header('Cache-Control','no-store') read(@Req() r:AuthRequest,@Param('id') id:string,@Query() q:unknown){return this.statements.read(deliveryActor(r),id,'RIDER',q);}
 @Post(':id/sandbox-delivery-declaration') @Header('Cache-Control','no-store') declare(@Req() r:AuthRequest,@Param('id') id:string,@Body() body:unknown,@Query() q:unknown){return this.statements.append(deliveryActor(r),id,'RIDER',r.headers['idempotency-key'],body,q);}
}
@Controller('api/customer/orders')
export class CustomerDeliveryStatementController {
 constructor(private readonly statements:DeliveryStatements){}
 @Get(':id/sandbox-delivery') @Header('Cache-Control','no-store') read(@Req() r:AuthRequest,@Param('id') id:string,@Query() q:unknown){return this.statements.read(deliveryActor(r),id,'CUSTOMER',q);}
 @Post(':id/sandbox-delivery-acknowledgement') @Header('Cache-Control','no-store') acknowledge(@Req() r:AuthRequest,@Param('id') id:string,@Body() body:unknown,@Query() q:unknown){return this.statements.append(deliveryActor(r),id,'CUSTOMER',r.headers['idempotency-key'],body,q);}
}
@Module({controllers:[RiderDeliveryStatementController,CustomerDeliveryStatementController],providers:[DeliveryStatements,Mutations],exports:[DeliveryStatements]})
export class DeliveryStatementModule{}
