/** Internal storage prerequisite only: one native statement snapshot, no caller
 * authentication, client DTO, locks, persistence, route effect or write token.
 * A future authorized writer must reread under its own ordered native locks. */
import { Prisma } from '@prisma/client';
import { ServiceUnavailableException } from '@nestjs/common';
import { assertSandboxFinance } from './gate';
import { projectSandboxDelivery, type DeliveryBinding, type DeliveryVendor } from './delivery';

type Facts = {
 binding:DeliveryBinding; vendors:readonly DeliveryVendor[];
 nativeScopeValid:boolean;
 current:Readonly<{orderVersion:number;routeVersion:number;masterStatus:string;assignmentActive:boolean;
  wholeCancellationRequested:boolean;routeFrozen:boolean;allVendorsPickedUp:boolean;nextPlannedDropoffMatches:boolean}>;
};
function target(){
 assertSandboxFinance();
 let u:URL;try{u=new URL(process.env.DATABASE_URL??'');}catch{throw new ServiceUnavailableException('Owned synthetic delivery context required');}
 const schema=u.searchParams.get('schema')??'';
 if(!['postgres:','postgresql:'].includes(u.protocol)||!['localhost','127.0.0.1'].includes(u.hostname)
  ||u.searchParams.getAll('schema').length!==1||!/^tayarak_finance_demo_[a-f0-9]{24}$/.test(schema))throw new ServiceUnavailableException('Owned synthetic delivery context required');
 let database:string;try{database=decodeURIComponent(u.pathname.slice(1));}catch{throw new ServiceUnavailableException('Owned synthetic delivery context required');}
 return {schema,database};
}
function freeze<T>(value:T):T{
 if(value!==null&&typeof value==='object'){for(const child of Object.values(value))freeze(child);Object.freeze(value);}return value;
}
export async function readOwnedDeliveryFacts(tx:Prisma.TransactionClient,orderId:string){
 if(typeof orderId!=='string'||!orderId||orderId.trim()!==orderId||orderId.length>128)throw new RangeError('Exact native master identity required');
 const initial=target();
 const [row]=await tx.$queryRaw<{owned:boolean;statementRecorded:boolean;snapshotAt:string;facts:Facts|null}[]>`SELECT
  (sandbox_custody_owned_schema() AND current_schema()=${initial.schema} AND current_database()=${initial.database}) AS owned,
  EXISTS(SELECT 1 FROM "SandboxDeliveryDeclaration" WHERE "orderId"=${orderId}) AS "statementRecorded",
  to_char(statement_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "snapshotAt",
  (SELECT jsonb_build_object(
   'binding',jsonb_build_object('orderId',o.id,'customerId',o."customerId",'riderId',r.id,'riderUserId',r."userId",
    'assignmentId',a.id,'acceptedAt',to_char(a."acceptedAt" AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'routeId',rt.id,
    'vendorOrderIds',(SELECT COALESCE(jsonb_agg(v.id ORDER BY v.id),'[]'::jsonb) FROM "VendorOrder" v WHERE v."orderId"=o.id)),
   'nativeScopeValid',NOT EXISTS(SELECT 1 FROM "VendorOrder" v JOIN "VendorBranch" b ON b.id=v."branchId"
    JOIN "Vendor" merchant ON merchant.id=b."vendorId" WHERE v."orderId"=o.id AND
     (b."regionId"<>o."regionId" OR merchant.category='PHARMACY' OR EXISTS(SELECT 1 FROM "SandboxCustodyEvent" e WHERE e."vendorOrderId"=v.id
      AND (e."protocolVersion"<>1 OR e."orderId"<>o.id OR e."merchantBranchId"<>b.id OR e."riderId"<>r.id OR e."riderUserId"<>r."userId"
       OR e."assignmentId"<>a.id OR e."assignmentAcceptedAt"<>a."acceptedAt" OR e."routeId"<>rt.id)))),
   'vendors',(SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'binding',jsonb_build_object('orderId',o.id,'vendorOrderId',v.id,'merchantBranchId',v."branchId",'riderId',r.id,'riderUserId',r."userId",
     'assignmentId',a.id,'acceptedAt',to_char(a."acceptedAt" AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
    'events',(SELECT COALESCE(jsonb_agg(jsonb_build_object('id',e.id,'version',e.version,'kind',e.kind,'actorId',e."actorId",'actorRole',e."actorRole",
     'occurredAt',to_char(e."occurredAt" AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'declarationId',e."declarationId",
     'binding',jsonb_build_object('orderId',e."orderId",'vendorOrderId',e."vendorOrderId",'merchantBranchId',e."merchantBranchId",
      'riderId',e."riderId",'riderUserId',e."riderUserId",'assignmentId',e."assignmentId",
      'acceptedAt',to_char(e."assignmentAcceptedAt" AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))) ORDER BY e.version,e.id),'[]'::jsonb)
     FROM "SandboxCustodyEvent" e WHERE e."vendorOrderId"=v.id)) ORDER BY v.id),'[]'::jsonb) FROM "VendorOrder" v WHERE v."orderId"=o.id),
   'current',jsonb_build_object('orderVersion',o.version,'routeVersion',rt.version,'masterStatus',o.status,'assignmentActive',a.active,
    'wholeCancellationRequested',EXISTS(SELECT 1 FROM "CancellationRequest" c WHERE c."orderId"=o.id),'routeFrozen',rt."isFrozen",
    'allVendorsPickedUp',EXISTS(SELECT 1 FROM "VendorOrder" v WHERE v."orderId"=o.id) AND NOT EXISTS(SELECT 1 FROM "VendorOrder" v WHERE v."orderId"=o.id AND v.status<>'PICKED_UP'),
    'nextPlannedDropoffMatches',COALESCE(rt.plan->'stops'->0->>'kind'='DROPOFF' AND rt.plan->'stops'->0->>'orderId'=o.id,false)))
   FROM "Order" o JOIN "DeliveryQuote" q ON q.id=o."quoteId" JOIN "DispatchAssignment" a ON a."orderId"=o.id
   JOIN "DispatchRoute" rt ON rt.id=a."routeId" JOIN "Rider" r ON r.id=rt."riderId"
   WHERE o.id=${orderId} AND o."isSandbox" AND q."isMock" AND o.currency='EGP' AND q."customerId"=o."customerId"
   AND q."regionId"=o."regionId" AND r."regionId"=o."regionId" AND r."userId"<>o."customerId"
   AND EXISTS(SELECT 1 FROM "DispatchJob" j JOIN "DispatchEvent" accepted ON accepted."jobId"=j.id
    WHERE j."orderId"=o.id AND accepted.action='RIDER_ACCEPTED_ASSIGNMENT' AND accepted."actorId"=r."userId"
    AND accepted.detail->>'riderId'=r.id AND accepted.detail->>'routeId'=rt.id AND accepted."createdAt">=a."acceptedAt")) AS facts`;
 const current=target();
 if(!row?.owned||initial.schema!==current.schema||initial.database!==current.database)throw new ServiceUnavailableException('Owned synthetic delivery context changed');
 if(row.statementRecorded)throw new RangeError('Recorded delivery declaration requires its history workflow');
 if(!row.facts?.nativeScopeValid)throw new RangeError('Complete exact native delivery scope required');
 // No persisted declaration exists in this snapshot. Never reinterpret
 // omitted statement history as a recorded declaration or completion.
 const pickupCoverage=projectSandboxDelivery(row.facts.binding,row.facts.vendors,[]);
 return freeze({binding:row.facts.binding,vendors:row.facts.vendors,current:row.facts.current,snapshotAt:row.snapshotAt,
  pickupCoverage,internalOnly:true as const,statementHistoryLoaded:false as const,statementStorageEnabled:false as const,
  deliveryWriteEnabled:false as const,orderCompletionEnabled:false as const,financialMovement:false as const,
  providerRequestSent:false as const,physicalDeliveryVerified:false as const,realDeliveryEnabled:false as const});
}
