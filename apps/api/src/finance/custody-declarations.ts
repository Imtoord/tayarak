import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Header, Injectable, Module, NotFoundException, Param, Post, Req, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest, Principal } from '../identity/identity';
import { Mutations } from '../management/mutations';
import { integer, object, text } from '../validation';
import { assertSandboxFinance } from './gate';
import { fundingRails, fundingTermsVersion } from './funding-terms';
import { custodyCairo } from './custody-history';
import { emitOrderNotice } from '../commerce/order-notices';
type Db=Prisma.TransactionClient;
const selection={id:true,actorId:true,vendorOrderId:true,version:true,kind:true,occurredAt:true,vendorOrderVersion:true,routeVersion:true} satisfies Prisma.SandboxCustodyEventSelect;
type Event=Prisma.SandboxCustodyEventGetPayload<{select:typeof selection}>;
const flags={isSandbox:true,statementOnly:true,reportedCustodian:'UNKNOWN',physicalPickupRecorded:false,riderAcknowledgementEnabled:false,realCustodyEnabled:false,financialMovement:false,providerRequestSent:false} as const;
const flows:Record<string,string>={RIDER_COD:'RIDER_TO_MERCHANT',CUSTOMER_DIRECT:'CUSTOMER_TO_MERCHANT',PLATFORM_MERCHANT:'PLATFORM_TO_MERCHANT',PLATFORM_RIDER:'RIDER_TO_MERCHANT'};
const rowSelect={id:true,orderId:true,branchId:true,status:true,version:true,itemTotalPiasters:true,
 branch:{select:{regionId:true,isActive:true,vendor:{select:{isActive:true,category:true}}}},
 sandboxFundingIntent:{select:{id:true,mode:true,currency:true,expectedPiasters:true,consent:{select:{customerId:true,merchantBranchId:true,rail:true,termsVersion:true}}}},
 custodyEvents:{where:{version:1},select:selection},
 order:{select:{customerId:true,status:true,currency:true,regionId:true,chosenVehicleType:true,region:{select:{isActive:true}},cancellations:{select:{id:true}},
 dispatchJob:{select:{events:{where:{action:'RIDER_ACCEPTED_ASSIGNMENT'},select:{actorId:true,detail:true,createdAt:true}}}},
 dispatchAssignment:{select:{id:true,active:true,acceptedAt:true,route:{select:{id:true,version:true,isFrozen:true,rider:{select:{id:true,userId:true,status:true,vehicleType:true,regionId:true,user:{select:{role:true,isActive:true}}}}}}}}}}
 } satisfies Prisma.VendorOrderSelect;
function amount(n:bigint){if(n<0n||n>2147483647n)throw new ConflictException('Funding snapshot requires review');return Number(n);}
@Injectable()
export class CustodyDeclarations{
 constructor(private readonly db:PrismaService,private readonly mutations:Mutations){}
 private gate(write=false){
  assertSandboxFinance(write);if(process.env.SANDBOX_CUSTODY_DECLARATIONS_ENABLED!=='true')throw new ServiceUnavailableException('Sandbox custody declarations disabled');
  let u:URL;try{u=new URL(process.env.DATABASE_URL??'');}catch{throw new ServiceUnavailableException('Owned synthetic context required');}
  const schema=u.searchParams.get('schema')??'';
  if(!['postgresql:','postgres:'].includes(u.protocol)||!['localhost','127.0.0.1'].includes(u.hostname)||u.searchParams.getAll('schema').length!==1||!/^tayarak_finance_demo_[a-f0-9]{24}$/.test(schema))throw new ServiceUnavailableException('Owned synthetic context required');
  let database:string;try{database=decodeURIComponent(u.pathname.slice(1));}catch{throw new ServiceUnavailableException('Owned synthetic context required');}return {schema,database};
 }
 /** Atomic final owner/actor/grant read, followed only by synchronous gates. */
 private async scope(tx:Db,user:Principal,id:string,write=false){
  const target=this.gate(write);if(user.role!=='MERCHANT')throw new ForbiddenException();
  const [s]=await tx.$queryRaw<{owned:boolean;allowed:boolean;acknowledged:boolean}[]>`SELECT
   (sandbox_custody_owned_schema() AND current_schema()=${target.schema} AND current_database()=${target.database}) AS owned,
   EXISTS(SELECT 1 FROM "VendorOrder" v JOIN "Order" o ON o.id=v."orderId" JOIN "VendorBranch" b ON b.id=v."branchId"
    JOIN "Vendor" merchant ON merchant.id=b."vendorId" JOIN "DeliveryQuote" q ON q.id=o."quoteId"
    JOIN "BranchMembership" m ON m."branchId"=b.id JOIN "User" u ON u.id=m."userId"
    WHERE v.id=${id} AND o."isSandbox" AND q."isMock" AND q."customerId"=o."customerId" AND q."regionId"=o."regionId" AND o.currency='EGP' AND b."regionId"=o."regionId" AND merchant.category<>'PHARMACY'
    AND u.id=${user.id} AND u.role='MERCHANT' AND u."isActive") AS allowed,
   EXISTS(SELECT 1 FROM "SandboxCustodyEvent" WHERE "vendorOrderId"=${id} AND kind='RIDER_ACKNOWLEDGED') AS acknowledged`;
  const current=this.gate(write);if(!s?.owned||current.schema!==target.schema||current.database!==target.database)throw new ServiceUnavailableException('Owned synthetic context changed');
  if(!s.allowed)throw new NotFoundException();
  // The v1 declaration response describes prerequisites, never current custody.
  // Preserve its receipt, but do not publish its old no-pickup flags after ACK.
  if(s.acknowledged)throw new ConflictException('Recorded pickup requires the custody history workflow');
 }
 private dto(row:Event,user:Principal){return {id:row.id,vendorOrderId:row.vendorOrderId,version:row.version,kind:row.kind,occurredAt:row.occurredAt.toISOString(),occurredAtCairo:custodyCairo(row.occurredAt),vendorOrderVersion:row.vendorOrderVersion,routeVersion:row.routeVersion,authoredByMe:row.actorId===user.id,...flags};}
 private async load(tx:Db,id:string){const v=await tx.vendorOrder.findUnique({where:{id},select:rowSelect});if(!v)throw new NotFoundException();return v;}
 private conflict(e:unknown):never{
  if(e instanceof Prisma.PrismaClientKnownRequestError&&(e.code==='P2002'||e.code==='P2003'||e.code==='P2004'||e.code==='P2010'&&['P0001','22P02'].includes(String(e.meta?.code))))throw new ConflictException('Declaration prerequisites or history changed; refresh');throw e;
 }
 async read(user:Principal,rawId:string){
  const id=text(rawId,'vendorOrderId',64);await this.scope(this.db,user,id);
  const result=await this.db.$transaction(async tx=>{
   await this.scope(tx,user,id);const v=await this.load(tx,id),o=v.order,a=o.dispatchAssignment,r=a?.route.rider,i=v.sandboxFundingIntent,c=i?.consent,existing=v.custodyEvents[0];
   const intentId=i?.id??'',riderId=r?.id??'',flow=i&&Object.hasOwn(flows,i.mode)?flows[i.mode]:'';
   const [f]=await tx.$queryRaw<{paid:bigint;collected:bigint;held:boolean;nextPickup:boolean}[]>`SELECT
    (SELECT COALESCE(sum(t."amountPiasters"),0)::bigint FROM "SandboxFundingTransfer" t
     LEFT JOIN "SandboxFundingConfirmation" confirmation ON confirmation."transferId"=t.id
     LEFT JOIN "SandboxFundingClaim" claim ON claim.id=confirmation."claimId"
     LEFT JOIN "SandboxFundingOutgoingReceipt" receipt ON receipt."transferId"=t.id
     WHERE t."intentId"=${intentId} AND t.flow=${flow} AND
      ((t.flow='RIDER_TO_MERCHANT' AND confirmation."transferId" IS NOT NULL AND claim."riderId"=${riderId})
       OR (t.flow='CUSTOMER_TO_MERCHANT' AND confirmation."transferId" IS NOT NULL)
       OR (t.flow='PLATFORM_TO_MERCHANT' AND receipt."transferId" IS NOT NULL))) AS paid,
    (SELECT COALESCE(sum(t."amountPiasters"),0)::bigint FROM "SandboxFundingTransfer" t JOIN "SandboxFundingConfirmation" c ON c."transferId"=t.id WHERE t."intentId"=${intentId} AND t.flow='CUSTOMER_TO_PLATFORM') AS collected,
    (sandbox_finance_review_reason(${intentId}) IS NOT NULL OR EXISTS(SELECT 1 FROM "SandboxFundingInstruction" h JOIN "SandboxFundingExecutionAttempt" attempt ON attempt."instructionId"=h.id WHERE h."intentId"=${intentId} AND (sandbox_outgoing_expected_state(attempt.id) NOT IN ('REJECTED_NO_FUNDS_MOVED','EXECUTED') OR (SELECT state FROM "SandboxFundingInstructionEvent" WHERE "instructionId"=h.id ORDER BY version DESC LIMIT 1) IS DISTINCT FROM sandbox_outgoing_expected_state(attempt.id)))) AS held,
    COALESCE(rt.plan->'stops'->0->>'kind'='PICKUP' AND rt.plan->'stops'->0->>'orderId'=v."orderId" AND rt.plan->'stops'->0->>'vendorOrderId'=v.id AND (rt.plan->'stops'->0->>'lat')::numeric=b.latitude AND (rt.plan->'stops'->0->>'lng')::numeric=b.longitude,false) AS "nextPickup"
    FROM "VendorOrder" v JOIN "VendorBranch" b ON b.id=v."branchId" LEFT JOIN "DispatchAssignment" a ON a."orderId"=v."orderId" LEFT JOIN "DispatchRoute" rt ON rt.id=a."routeId" WHERE v.id=${id}`;
   const paid=amount(f.paid),collected=amount(f.collected),holds:string[]=[];
   if(existing)holds.push('ALREADY_DECLARED');
   if(o.cancellations.length||!['CONFIRMED','PICKING_UP'].includes(o.status))holds.push('MASTER_NOT_PICKUP_OPEN');
   if(v.status!=='READY'||!v.branch.isActive||!v.branch.vendor.isActive||!o.region.isActive)holds.push('BRANCH_NOT_READY');
   if(!a?.active||!r||!r.user.isActive||r.user.role!=='RIDER'||r.status==='SUSPENDED'||r.regionId!==o.regionId||r.vehicleType!==o.chosenVehicleType)holds.push('NO_CURRENT_ACCEPTED_RIDER');
   const accepted=a&&r&&o.dispatchJob?.events.some(e=>{const d=e.detail as Record<string,unknown>|null;return e.actorId===r.userId&&d?.riderId===r.id&&d?.routeId===a.route.id&&e.createdAt>=a.acceptedAt;});
   if(!accepted)holds.push('MISSING_ACCEPTANCE_HISTORY');if(a?.route.isFrozen)holds.push('ROUTE_FROZEN');if(!f.nextPickup)holds.push('NOT_NEXT_PLANNED_PICKUP');
   if(!i||!c||!Object.hasOwn(fundingRails,i.mode)||i.expectedPiasters!==v.itemTotalPiasters||i.currency!=='EGP'||o.currency!=='EGP'||c.customerId!==o.customerId||c.merchantBranchId!==v.branchId||c.termsVersion!==fundingTermsVersion||c.rail!==fundingRails[i.mode])holds.push('MISSING_EXACT_FUNDING_CONSENT');
   if(f.held)holds.push('FUNDING_REVIEW_HOLD');if(paid!==v.itemTotalPiasters)holds.push('MERCHANT_PRINCIPAL_NOT_CONFIRMED');if(i&&i.mode.startsWith('PLATFORM_')&&collected<v.itemTotalPiasters)holds.push('PLATFORM_BACKING_NOT_CONFIRMED');
   return {...flags,protocolVersion:1,vendorOrderId:id,declaration:existing?this.dto(existing,user):null,snapshot:{vendorOrderVersion:v.version,routeVersion:a?.route.version??null,goodsPiasters:v.itemTotalPiasters,currency:'EGP'},holds,canDeclareHint:holds.length===0&&process.env.FINANCE_SANDBOX_WRITES_ENABLED==='true'};
  },{isolationLevel:'RepeatableRead'}).catch(e=>this.conflict(e));
  await this.scope(this.db,user,id);return {...result,canDeclareHint:result.canDeclareHint&&process.env.FINANCE_SANDBOX_WRITES_ENABLED==='true'};
 }
 async declare(user:Principal,rawId:string,key:unknown,body:unknown){
  const id=text(rawId,'vendorOrderId',64);await this.scope(this.db,user,id,true);
  const input=object(body,['protocolVersion','expectedVendorVersion','expectedRouteVersion','confirm']);
  const vendorVersion=integer(input.expectedVendorVersion,'expectedVendorVersion'),routeVersion=integer(input.expectedRouteVersion,'expectedRouteVersion');
  if(input.protocolVersion!==1||input.confirm!==true)throw new BadRequestException('Exact synthetic merchant declaration confirmation required');
  const result=await this.mutations.run(user,key,`custody:${id}:merchant-declaration`,body,async tx=>{
   await this.scope(tx,user,id,true);const v=await this.load(tx,id),a=v.order.dispatchAssignment,r=a?.route.rider,i=v.sandboxFundingIntent;
   if(v.custodyEvents.length||!a||!r||!i||v.version!==vendorVersion||a.route.version!==routeVersion)throw new ConflictException('Declaration or operational snapshot changed; refresh');
   this.gate(true);
   // Raw parameterized INSERT preserves the trigger's structured SQLSTATE.
   // Prisma's model create wraps P0001 as an unstructured unknown error.
   const [row]=await tx.$queryRaw<Event[]>`INSERT INTO "SandboxCustodyEvent"
    (id,"protocolVersion",version,kind,"orderId","vendorOrderId","merchantBranchId","riderId","riderUserId","assignmentId","assignmentAcceptedAt","routeId","routeVersion","vendorOrderVersion","intentId","actorId","actorRole")
    VALUES (${randomUUID()},1,1,'MERCHANT_DECLARED',${v.orderId},${id},${v.branchId},${r.id},${r.userId},${a.id},${a.acceptedAt},${a.route.id},${routeVersion},${vendorVersion},${i.id},${user.id},'MERCHANT')
    RETURNING id,"actorId","vendorOrderId",version,kind,"occurredAt","vendorOrderVersion","routeVersion"`;
   await emitOrderNotice(tx,v.orderId,'SANDBOX_MERCHANT_DECLARED',row.id,id);
   return this.dto(row,user);
  }).catch(e=>this.conflict(e));
  await this.scope(this.db,user,id,true);return result;
 }
}
@Controller('api/vendor-orders')
export class CustodyDeclarationController{
 constructor(private readonly declarations:CustodyDeclarations){}
 @Get(':id/sandbox-custody-declaration') @Header('Cache-Control','no-store') read(@Req() r:AuthRequest,@Param('id') id:string){return this.declarations.read(r.principal,id);}
 @Post(':id/sandbox-custody-declaration') @Header('Cache-Control','no-store') declare(@Req() r:AuthRequest,@Param('id') id:string,@Body() b:unknown){return this.declarations.declare(r.principal,id,r.headers['idempotency-key'],b);}
}
@Module({controllers:[CustodyDeclarationController],providers:[CustodyDeclarations,Mutations]})
export class CustodyDeclarationModule{}
