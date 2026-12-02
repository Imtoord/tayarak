import { Controller, ForbiddenException, Get, Header, Injectable, Module, NotFoundException, Query, Req, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { AuthRequest } from '../identity/identity';
import { object, text } from '../validation';
import { DeliveryActor, DeliveryStatementModule, DeliveryStatements } from './delivery-statements';
import { custodyCairo } from './custody-history';

const actor=(r:AuthRequest):DeliveryActor=>({...r.principal,sessionId:r.sessionId});
const flags={isSandbox:true,historyOnly:true,physicalDeliveryVerified:false,realDeliveryEnabled:false,financialMovement:false,providerRequestSent:false};
type Target={orderId:string;vendorCount:number;recordedAt:string;phase:'DECLARED'|'ACKNOWLEDGED'|'COMPLETED'};
@Injectable()
export class DeliveryTargets {
 constructor(private readonly db:PrismaService,private readonly statements:DeliveryStatements){}
 private currentGate(){try{return this.statements.assertGate();}catch(e){if(e instanceof ServiceUnavailableException)return null;throw e;}}
 async capabilities(user:DeliveryActor,query:unknown={}){
  if(!['CUSTOMER','RIDER'].includes(user.role))throw new ForbiddenException();object(query,[]);
  const initial=this.currentGate(),owned=initial?Prisma.sql`(sandbox_custody_owned_schema() AND current_schema()=${initial.schema} AND current_database()=${initial.database})`:Prisma.sql`false`;
  const [row]=await this.db.$queryRaw<{reader:boolean;owned:boolean;eligible:boolean}[]>`SELECT ${owned} AS owned,
   EXISTS(SELECT 1 FROM "User" u JOIN "AuthSession" session ON session."userId"=u.id
    WHERE u.id=${user.id} AND u.role::text=${user.role} AND u."isActive" AND session.id=${user.sessionId} AND session."expiresAt">statement_timestamp()) AS reader,
   (${user.role}='CUSTOMER' OR EXISTS(SELECT 1 FROM "Rider" WHERE "userId"=${user.id})) AS eligible`;
  const current=this.currentGate();if(!row?.reader)throw new NotFoundException();
  const historyEnabled=!!(initial&&current&&initial.schema===current.schema&&initial.database===current.database&&row.owned&&row.eligible),mock=process.env.ROUTES_PROVIDER==='disabled',writes=process.env.FINANCE_SANDBOX_WRITES_ENABLED==='true'&&process.env.SANDBOX_DELIVERY_STATEMENTS_WRITES_ENABLED==='true'&&mock;
  const completionHistoryEnabled=historyEnabled&&mock&&process.env.SANDBOX_DELIVERY_COMPLETION_ENABLED==='true';
  return {protocolVersion:1,isSandboxOnly:true,role:user.role,historyEnabled,completionHistoryEnabled,
   riderDeclarationEnabled:historyEnabled&&writes&&user.role==='RIDER',
   customerCompletionEnabled:completionHistoryEnabled&&writes&&user.role==='CUSTOMER'&&process.env.SANDBOX_DELIVERY_COMPLETION_WRITES_ENABLED==='true',
   physicalDeliveryVerified:false,realDeliveryEnabled:false,financialMovement:false,providerRequestSent:false};
 }
 async history(user:DeliveryActor,query:unknown={}){
  if(user.role!=='RIDER')throw new ForbiddenException();const input=object(query,['before']),before=input.before===undefined?null:text(input.before,'before',64),target=this.statements.assertGate();
  // One publication statement binds every row and the cursor to original
  // immutable acceptance/history, current reader/session and owned DB context.
  const [row]=await this.db.$queryRaw<{owned:boolean;reader:boolean;cursorAllowed:boolean;items:Target[]}[]>`WITH eligible AS (
   SELECT d."orderId",d.id,d."occurredAt",jsonb_array_length(d.pickups)::int AS count,
    CASE WHEN c.id IS NOT NULL THEN 'COMPLETED' WHEN ack.id IS NOT NULL THEN 'ACKNOWLEDGED' ELSE 'DECLARED' END AS phase
   FROM "SandboxDeliveryDeclaration" d JOIN "Order" o ON o.id=d."orderId" JOIN "DeliveryQuote" q ON q.id=o."quoteId"
   JOIN "DispatchAssignment" a ON a.id=d."assignmentId" AND a."orderId"=o.id AND a."routeId"=d."routeId" AND a."acceptedAt"=d."assignmentAcceptedAt"
   JOIN "DispatchRoute" rt ON rt.id=a."routeId" JOIN "Rider" r ON r.id=rt."riderId"
   LEFT JOIN "SandboxDeliveryAcknowledgement" ack ON ack."declarationId"=d.id AND ack."orderId"=o.id AND ack."actorId"=o."customerId"
    AND ack."actorRole"='CUSTOMER' AND ack."protocolVersion"=1 AND ack.version=2 AND ack.kind='CUSTOMER_DELIVERY_ACKNOWLEDGED'
   LEFT JOIN "SandboxDeliveryCompletion" c ON c."acknowledgementId"=ack.id AND c."orderId"=o.id AND c."assignmentId"=a.id
    AND c."protocolVersion"=1 AND c.version=1 AND c.kind='SYNTHETIC_DELIVERY_COMPLETED'
   WHERE d."protocolVersion"=1 AND d.version=1 AND d.kind='RIDER_DELIVERY_DECLARED' AND d."actorRole"='RIDER'
    AND d."actorId"=${user.id} AND d."riderUserId"=${user.id} AND r."userId"=${user.id} AND d."riderId"=r.id
    AND d."customerId"=o."customerId" AND d."customerId"<>r."userId" AND o."isSandbox" AND q."isMock" AND o.currency='EGP'
    AND q."customerId"=o."customerId" AND q."regionId"=o."regionId" AND r."regionId"=o."regionId"
    AND EXISTS(SELECT 1 FROM "DispatchJob" j JOIN "DispatchEvent" accepted ON accepted."jobId"=j.id WHERE j."orderId"=o.id
     AND accepted.action='RIDER_ACCEPTED_ASSIGNMENT' AND accepted."actorId"=${user.id} AND accepted.detail->>'riderId'=r.id
     AND accepted.detail->>'routeId'=rt.id AND accepted."createdAt">=a."acceptedAt")
  ), cursor AS (SELECT * FROM eligible WHERE "orderId"=${before}::text), page AS (
   SELECT * FROM eligible WHERE ${before}::text IS NULL OR ("occurredAt",id)<(SELECT "occurredAt",id FROM cursor)
   ORDER BY "occurredAt" DESC,id DESC LIMIT 21
  ) SELECT (sandbox_custody_owned_schema() AND current_schema()=${target.schema} AND current_database()=${target.database}) AS owned,
   EXISTS(SELECT 1 FROM "User" u JOIN "AuthSession" session ON session."userId"=u.id WHERE u.id=${user.id}
    AND u.role='RIDER' AND u."isActive" AND session.id=${user.sessionId} AND session."expiresAt">statement_timestamp()) AS reader,
   (${before}::text IS NULL OR EXISTS(SELECT 1 FROM cursor)) AS "cursorAllowed",
   COALESCE((SELECT jsonb_agg(jsonb_build_object('orderId',"orderId",'vendorCount',count,'recordedAt',to_char("occurredAt" AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'phase',phase) ORDER BY "occurredAt" DESC,id DESC) FROM page),'[]'::jsonb) AS items`;
  const current=this.statements.assertGate();if(!row?.owned||current.schema!==target.schema||current.database!==target.database)throw new ServiceUnavailableException('Owned synthetic delivery context changed');
  if(!row.reader||!row.cursorAllowed)throw new NotFoundException();
  return {protocolVersion:1,items:row.items.slice(0,20).map(v=>({...v,recordedAtCairo:custodyCairo(new Date(v.recordedAt))})),nextBefore:row.items.length>20?row.items[19].orderId:null,...flags};
 }
}
@Controller('api')
class DeliveryTargetController {
 constructor(private readonly targets:DeliveryTargets){}
 @Get('delivery-capabilities') @Header('Cache-Control','no-store') capabilities(@Req() r:AuthRequest,@Query() q:unknown){return this.targets.capabilities(actor(r),q);}
 @Get('rider/delivery-history-targets') @Header('Cache-Control','no-store') history(@Req() r:AuthRequest,@Query() q:unknown){return this.targets.history(actor(r),q);}
}
@Module({imports:[DeliveryStatementModule],controllers:[DeliveryTargetController],providers:[DeliveryTargets]})
export class DeliveryTargetsModule{}
