import { ConflictException, Controller, ForbiddenException, Get, Header, Injectable, Module, NotFoundException, Param, Query, Req, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuthRequest, Principal } from '../identity/identity';
import { PrismaService } from '../database/prisma.service';
import { object, text } from '../validation';
import { assertSandboxFinance } from './gate';
import { projectSandboxCustody } from './custody';

type Db=Prisma.TransactionClient;
type Binding={orderId:string;vendorOrderId:string;merchantBranchId:string;riderId:string;riderUserId:string;assignmentId:string;acceptedAt:string;routeId:string;masterVersion:number;vendorVersion:number;routeVersion:number;custodyVersion:number;masterStatus:string;vendorStatus:string;routeFrozen:boolean;wholeCancellationRequested:boolean;riderOperationVersion:number;policyVersion:number|null};
const identityKeys=['orderId','vendorOrderId','merchantBranchId','riderId','riderUserId','assignmentId','acceptedAt','routeId'] as const;
const stateKeys=['masterVersion','vendorVersion','routeVersion','custodyVersion','masterStatus','vendorStatus','routeFrozen','wholeCancellationRequested'] as const;
const cairoFormat=new Intl.DateTimeFormat('ar-EG-u-nu-latn',{timeZone:'Africa/Cairo',dateStyle:'short',timeStyle:'short'});
export const custodyCairo=(date:Date)=>cairoFormat.format(date);
const selection={id:true,version:true,status:true,orderId:true,branchId:true,
 custodyEvents:{orderBy:{version:'asc' as const},take:3,select:{id:true,version:true,kind:true,actorId:true,actorRole:true,occurredAt:true,declarationId:true,orderId:true,vendorOrderId:true,merchantBranchId:true,riderId:true,riderUserId:true,assignmentId:true,assignmentAcceptedAt:true,routeId:true}},
 order:{select:{status:true,cancellations:{take:1,select:{id:true}},dispatchAssignment:{select:{route:{select:{isFrozen:true}}}}}}
} satisfies Prisma.VendorOrderSelect;

@Injectable()
export class RiderCustodyHistory {
 constructor(private readonly db:PrismaService){}
 /** One statement binds cursor, labels and every original-assignment tuple to
  * the same current role/ownership snapshot. Discovery never enables a write. */
 async targets(user:Principal,query:unknown={}){
  const target=this.gate();if(user.role!=='RIDER')throw new ForbiddenException();
  const input=object(query,['before']),before=input.before===undefined?null:text(input.before,'before',64);
  type Target={vendorOrderId:string;merchantName:string;branchLabel:string;isSandbox:true};
  const cursorAllowed=before?Prisma.sql`EXISTS(SELECT 1 FROM page_cursor)`:Prisma.sql`true`;
  const after=before?Prisma.sql`(e."recordedAt",e."eventId") < (SELECT "recordedAt","eventId" FROM page_cursor)`:Prisma.sql`true`;
  const [row]=await this.db.$queryRaw<{owned:boolean;reader:boolean;cursorAllowed:boolean;rows:Target[]}[]>`WITH eligible AS (
   SELECT v.id AS "vendorOrderId",merchant.name AS "merchantName",b.label AS "branchLabel",e.id AS "eventId",e."occurredAt" AS "recordedAt"
   FROM "SandboxCustodyEvent" e JOIN "VendorOrder" v ON v.id=e."vendorOrderId"
   JOIN "Order" o ON o.id=v."orderId" JOIN "VendorBranch" b ON b.id=v."branchId"
   JOIN "Vendor" merchant ON merchant.id=b."vendorId" JOIN "DeliveryQuote" q ON q.id=o."quoteId"
   JOIN "DispatchAssignment" a ON a."orderId"=o.id JOIN "DispatchRoute" rt ON rt.id=a."routeId"
   JOIN "Rider" r ON r.id=rt."riderId" JOIN "User" u ON u.id=r."userId"
   WHERE e.version=1 AND e.kind='MERCHANT_DECLARED' AND o."isSandbox" AND q."isMock" AND o.currency='EGP'
   AND u.id=${user.id} AND u.role='RIDER' AND u."isActive" AND merchant.category<>'PHARMACY'
   AND q."customerId"=o."customerId" AND q."regionId"=o."regionId" AND b."regionId"=o."regionId" AND r."regionId"=o."regionId"
   AND e."orderId"=o.id AND e."merchantBranchId"=b.id AND e."riderId"=r.id AND e."riderUserId"=u.id
   AND e."assignmentId"=a.id AND e."assignmentAcceptedAt"=a."acceptedAt" AND e."routeId"=rt.id
   AND EXISTS(SELECT 1 FROM "DispatchJob" j JOIN "DispatchEvent" accepted ON accepted."jobId"=j.id WHERE j."orderId"=o.id
    AND accepted.action='RIDER_ACCEPTED_ASSIGNMENT' AND accepted."actorId"=u.id AND accepted.detail->>'riderId'=r.id
    AND accepted.detail->>'routeId'=rt.id AND accepted."createdAt">=a."acceptedAt")
  ),page_cursor AS (SELECT "recordedAt","eventId" FROM eligible WHERE "vendorOrderId"=${before})
  SELECT (sandbox_custody_owned_schema() AND current_schema()=${target.schema} AND current_database()=${target.database}) AS owned,
   EXISTS(SELECT 1 FROM "User" u JOIN "Rider" r ON r."userId"=u.id WHERE u.id=${user.id} AND u.role='RIDER' AND u."isActive") AS reader,
   ${cursorAllowed} AS "cursorAllowed",COALESCE((SELECT jsonb_agg(jsonb_build_object(
    'vendorOrderId',page."vendorOrderId",'merchantName',page."merchantName",'branchLabel',page."branchLabel",'isSandbox',true)
    ORDER BY page."recordedAt" DESC,page."eventId" DESC)
    FROM (SELECT e.* FROM eligible e WHERE ${after} ORDER BY e."recordedAt" DESC,e."eventId" DESC LIMIT 21) page),'[]'::jsonb) AS rows`;
  const current=this.gate();if(!row?.owned||current.schema!==target.schema||current.database!==target.database)throw new ServiceUnavailableException('Owned synthetic context changed');
  if(!row.reader||!row.cursorAllowed)throw new NotFoundException();
  return {protocolVersion:1,isSandbox:true,historyOnly:true,items:row.rows.slice(0,20),nextBefore:row.rows.length>20?row.rows[19].vendorOrderId:null,
   paymentInstructions:false,acknowledgementEnabled:false,realCustodyEnabled:false,financialMovement:false,providerRequestSent:false};
 }
 async capabilities(user:Principal,query:unknown={}){
  if(!['RIDER','MERCHANT'].includes(user.role))throw new ForbiddenException();object(query,[]);
  const target=()=>{try{return this.gate();}catch(e){if(e instanceof ServiceUnavailableException)return null;throw e;}},initial=target();
  const owned=initial?Prisma.sql`(sandbox_custody_owned_schema() AND current_schema()=${initial.schema} AND current_database()=${initial.database})`:Prisma.sql`false`;
  const [row]=await this.db.$queryRaw<{role:string|null;owned:boolean;hasRider:boolean;hasBranch:boolean}[]>`SELECT
   (SELECT role::text FROM "User" WHERE id=${user.id} AND "isActive") AS role,${owned} AS owned,
   EXISTS(SELECT 1 FROM "Rider" WHERE "userId"=${user.id}) AS "hasRider",
   EXISTS(SELECT 1 FROM "BranchMembership" m JOIN "VendorBranch" b ON b.id=m."branchId" JOIN "Vendor" v ON v.id=b."vendorId" WHERE m."userId"=${user.id} AND v.category<>'PHARMACY') AS "hasBranch"`;
  if(row?.role!==user.role)throw new NotFoundException();
  const current=target(),eligible=user.role==='RIDER'?row.hasRider:row.hasBranch;
  const historyEnabled=!!(initial&&current&&initial.schema===current.schema&&initial.database===current.database&&row.owned&&eligible),writes=process.env.FINANCE_SANDBOX_WRITES_ENABLED==='true';
  return {protocolVersion:1,isSandboxOnly:true,role:user.role,historyEnabled,
   merchantDeclarationEnabled:historyEnabled&&writes&&user.role==='MERCHANT'&&process.env.SANDBOX_CUSTODY_DECLARATIONS_ENABLED==='true',
   riderAcknowledgementEnabled:historyEnabled&&writes&&user.role==='RIDER'&&process.env.SANDBOX_PICKUP_ACKNOWLEDGEMENTS_ENABLED==='true'&&process.env.ROUTES_PROVIDER==='disabled',
   realCustodyEnabled:false,financialMovement:false,providerRequestSent:false};
 }
 private gate(){
  assertSandboxFinance();if(process.env.SANDBOX_CUSTODY_HISTORY_ENABLED!=='true')throw new ServiceUnavailableException('Sandbox custody history disabled');
  let u:URL;try{u=new URL(process.env.DATABASE_URL??'');}catch{throw new ServiceUnavailableException('Owned synthetic context required');}
  const schema=u.searchParams.get('schema')??'';
  if(!['postgresql:','postgres:'].includes(u.protocol)||!['localhost','127.0.0.1'].includes(u.hostname)||u.searchParams.getAll('schema').length!==1||!/^tayarak_finance_demo_[a-f0-9]{24}$/.test(schema))throw new ServiceUnavailableException('Owned synthetic context required');
  let database:string;try{database=decodeURIComponent(u.pathname.slice(1));}catch{throw new ServiceUnavailableException('Owned synthetic context required');}
  return {schema,database};
 }
 /** Last asynchronous operation before publishing, including exact tuple match. */
 async assertScope(tx:Db,user:Principal,id:string,expected?:Binding,audience:'RIDER'|'MERCHANT'='RIDER'){
  const target=this.gate();if(user.role!==audience)throw new ForbiddenException();
  const [row]=await tx.$queryRaw<{owned:boolean;binding:Binding|null}[]>`SELECT
   (sandbox_custody_owned_schema() AND current_schema()=${target.schema} AND current_database()=${target.database}) AS owned,
   (SELECT jsonb_build_object('orderId',o.id,'vendorOrderId',v.id,'merchantBranchId',b.id,'riderId',r.id,'riderUserId',u.id,
    'assignmentId',a.id,'acceptedAt',to_char(a."acceptedAt" AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'routeId',rt.id,
    'masterVersion',o.version,'vendorVersion',v.version,'routeVersion',rt.version,'custodyVersion',(SELECT COALESCE(max(version),0) FROM "SandboxCustodyEvent" WHERE "vendorOrderId"=v.id),
    'masterStatus',o.status,'vendorStatus',v.status,'routeFrozen',rt."isFrozen",'wholeCancellationRequested',EXISTS(SELECT 1 FROM "CancellationRequest" WHERE "orderId"=o.id),
    'riderOperationVersion',r."operationVersion",'policyVersion',(SELECT version FROM "VehiclePolicy" WHERE "regionId"=r."regionId" AND "vehicleType"=r."vehicleType"))
    FROM "VendorOrder" v JOIN "Order" o ON o.id=v."orderId" JOIN "VendorBranch" b ON b.id=v."branchId"
    JOIN "Vendor" merchant ON merchant.id=b."vendorId" JOIN "DeliveryQuote" q ON q.id=o."quoteId"
    JOIN "DispatchAssignment" a ON a."orderId"=o.id JOIN "DispatchRoute" rt ON rt.id=a."routeId"
    JOIN "Rider" r ON r.id=rt."riderId" JOIN "User" u ON u.id=r."userId"
    WHERE v.id=${id} AND o."isSandbox" AND q."isMock"
    AND ((${audience}='RIDER' AND u.id=${user.id} AND u.role='RIDER' AND u."isActive")
     OR (${audience}='MERCHANT' AND EXISTS(SELECT 1 FROM "User" reader JOIN "BranchMembership" membership ON membership."userId"=reader.id
      WHERE reader.id=${user.id} AND reader.role='MERCHANT' AND reader."isActive" AND membership."branchId"=b.id)))
    AND q."customerId"=o."customerId" AND q."regionId"=o."regionId" AND b."regionId"=o."regionId" AND r."regionId"=o."regionId"
    AND o.currency='EGP' AND merchant.category<>'PHARMACY'
    AND EXISTS(SELECT 1 FROM "DispatchJob" j JOIN "DispatchEvent" e ON e."jobId"=j.id WHERE j."orderId"=o.id
     AND e.action='RIDER_ACCEPTED_ASSIGNMENT' AND e."actorId"=u.id AND e.detail->>'riderId'=r.id AND e.detail->>'routeId'=rt.id AND e."createdAt">=a."acceptedAt")
    AND (a.active OR EXISTS(SELECT 1 FROM "SandboxCustodyEvent" e WHERE e."vendorOrderId"=v.id AND e."orderId"=o.id
     AND e."riderId"=r.id AND e."riderUserId"=u.id AND e."assignmentId"=a.id AND e."assignmentAcceptedAt"=a."acceptedAt"
     AND e."routeId"=rt.id AND e."merchantBranchId"=b.id))) AS binding`;
  const current=this.gate();if(!row?.owned||current.schema!==target.schema||current.database!==target.database)throw new ServiceUnavailableException('Owned synthetic context changed');
  if(!row.binding||expected&&identityKeys.some(k=>expected[k]!==row.binding![k]))throw new NotFoundException();
  if(expected&&stateKeys.some(k=>expected[k]!==row.binding![k]))throw new ConflictException('Custody history changed; refresh');
  return row.binding;
 }
 async read(user:Principal,rawId:string,query:unknown={},audience:'RIDER'|'MERCHANT'='RIDER'){
  const id=text(rawId,'vendorOrderId',64);await this.assertScope(this.db,user,id,undefined,audience);object(query,[]);
  const result=await this.db.$transaction(async tx=>{
   const binding=await this.assertScope(tx,user,id,undefined,audience),v=await tx.vendorOrder.findUnique({where:{id,orderId:binding.orderId,branchId:binding.merchantBranchId},select:selection});
   if(!v)throw new NotFoundException();
   const {orderId,vendorOrderId,merchantBranchId,riderId,riderUserId,assignmentId,acceptedAt,routeId}=binding;
   const contractBinding={orderId,vendorOrderId,merchantBranchId,riderId,riderUserId,assignmentId,acceptedAt};
   if(v.custodyEvents.some(e=>e.routeId!==routeId))throw new ConflictException('Custody history requires review');
   let state;try{state=projectSandboxCustody(contractBinding,v.custodyEvents.map(e=>({id:e.id,version:e.version,kind:e.kind as 'MERCHANT_DECLARED'|'RIDER_ACKNOWLEDGED',actorId:e.actorId,actorRole:e.actorRole as 'MERCHANT'|'RIDER',occurredAt:e.occurredAt.toISOString(),declarationId:e.declarationId,
    binding:{orderId:e.orderId,vendorOrderId:e.vendorOrderId,merchantBranchId:e.merchantBranchId,riderId:e.riderId,riderUserId:e.riderUserId,assignmentId:e.assignmentId,acceptedAt:e.assignmentAcceptedAt.toISOString()}})));}
   catch{throw new ConflictException('Custody history requires review');}
   const [clock]=await tx.$queryRaw<{asOf:Date}[]>`SELECT transaction_timestamp()::timestamptz(3) AS "asOf"`;
   return {binding,dto:{protocolVersion:1,orderId:binding.orderId,vendorOrderId:id,isSandbox:true,historyOnly:true,snapshotAt:clock.asOf.toISOString(),snapshotAtCairo:custodyCairo(clock.asOf),
    custody:{version:state.version,phase:state.phase,declarationId:state.declarationId,acknowledgementId:state.acknowledgementId,reportedCustodian:state.reportedCustodian,syntheticPickupRecorded:state.phase==='ACKNOWLEDGED',
     events:v.custodyEvents.map(e=>({id:e.id,version:e.version,kind:e.kind,occurredAt:e.occurredAt.toISOString(),occurredAtCairo:custodyCairo(e.occurredAt),authoredByMe:e.actorId===user.id}))},
    operations:{vendorStatus:v.status,masterStatus:v.order.status,wholeCancellationRequested:v.order.cancellations.length>0,routeFrozen:v.order.dispatchAssignment?.route.isFrozen??true},
    acknowledgementEnabled:false,realCustodyEnabled:false,financialMovement:false,providerRequestSent:false,refundGranted:false,financiallyComplete:false}};
  },{isolationLevel:'RepeatableRead'});
  await this.assertScope(this.db,user,id,result.binding,audience);return result.dto;
 }
}
@Controller('api/rider/vendor-orders')
export class RiderCustodyHistoryController{
 constructor(private readonly history:RiderCustodyHistory){}
 @Get(':id/sandbox-custody') @Header('Cache-Control','no-store') read(@Req() r:AuthRequest,@Param('id') id:string,@Query() query:unknown){return this.history.read(r.principal,id,query);}
}
@Controller('api/vendor-orders')
export class MerchantCustodyHistoryController{
 constructor(private readonly history:RiderCustodyHistory){}
 @Get(':id/sandbox-custody') @Header('Cache-Control','no-store') read(@Req() r:AuthRequest,@Param('id') id:string,@Query() query:unknown){return this.history.read(r.principal,id,query,'MERCHANT');}
}
@Controller('api')
export class CustodyCapabilityController{
 constructor(private readonly history:RiderCustodyHistory){}
 @Get('custody-capabilities') @Header('Cache-Control','no-store') read(@Req() r:AuthRequest,@Query() query:unknown){return this.history.capabilities(r.principal,query);}
 @Get('rider/custody-history-targets') @Header('Cache-Control','no-store') targets(@Req() r:AuthRequest,@Query() query:unknown){return this.history.targets(r.principal,query);}
}
@Module({controllers:[RiderCustodyHistoryController,MerchantCustodyHistoryController,CustodyCapabilityController],providers:[RiderCustodyHistory],exports:[RiderCustodyHistory]})
export class RiderCustodyHistoryModule{}
