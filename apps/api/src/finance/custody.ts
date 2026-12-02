/** Pure two-party sandbox custody contract. No authentication, persistence,
 * physical action or money verification. Only a future locked/scoped storage
 * adapter may supply authoritative historical events and current predicates. */
export type CustodyBinding=Readonly<{orderId:string;vendorOrderId:string;merchantBranchId:string;riderId:string;riderUserId:string;assignmentId:string;acceptedAt:string}>;
export type CustodyEvent=Readonly<{id:string;version:number;kind:'MERCHANT_DECLARED'|'RIDER_ACKNOWLEDGED';actorId:string;actorRole:'MERCHANT'|'RIDER';occurredAt:string;declarationId:string|null;binding:CustodyBinding}>;
const keys=['orderId','vendorOrderId','merchantBranchId','riderId','riderUserId','assignmentId','acceptedAt'] as const;
function id(v:unknown){if(typeof v!=='string'||!v.trim()||v.length>128)throw new RangeError('Invalid custody identifier');}
function instant(v:unknown):number{if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v)||!Number.isFinite(Date.parse(v))||new Date(v).toISOString()!==v)throw new RangeError('Canonical UTC custody time required');return Date.parse(v);}
function bind(b:CustodyBinding){if(!b||Object.keys(b).length!==keys.length)throw new RangeError('Exact custody binding required');for(const k of keys){if(k==='acceptedAt')instant(b[k]);else id(b[k]);}}
function same(a:CustodyBinding,b:CustodyBinding){return keys.every(k=>a[k]===b[k]);}
export function projectSandboxCustody(binding:CustodyBinding,events:readonly CustodyEvent[]){
 bind(binding);if(!Array.isArray(events))throw new RangeError('Ordered custody events required');
 const seen=new Map<string,string>();let version=0,declaration:CustodyEvent|undefined,ack:CustodyEvent|undefined,last=instant(binding.acceptedAt);
 for(const e of events){
  id(e.id);id(e.actorId);bind(e.binding);
  if(!same(binding,e.binding)||!Number.isSafeInteger(e.version)||!['MERCHANT_DECLARED','RIDER_ACKNOWLEDGED'].includes(e.kind)||!['MERCHANT','RIDER'].includes(e.actorRole))throw new RangeError('Conflicting custody scope or kind');
  const time=instant(e.occurredAt),hash=JSON.stringify([e.version,e.kind,e.actorId,e.actorRole,e.occurredAt,e.declarationId,keys.map(k=>e.binding[k])]);
  const old=seen.get(e.id);if(old!==undefined){if(old!==hash)throw new RangeError('Changed custody event identity');continue;}
  if(e.version!==version+1||time<last)throw new RangeError('Custody sequence or time changed');
  if(e.kind==='MERCHANT_DECLARED'){
   if(version!==0||e.actorRole!=='MERCHANT'||e.actorId===binding.riderUserId||e.declarationId!==null)throw new RangeError('Independent initial merchant declaration required');
   declaration=e;
  }else{
   if(version!==1||!declaration||e.actorRole!=='RIDER'||e.actorId!==binding.riderUserId||e.actorId===declaration.actorId||e.declarationId!==declaration.id)throw new RangeError('Exact independent original Rider acknowledgement required');
   ack=e;
  }
  seen.set(e.id,hash);version=e.version;last=time;
 }
 return Object.freeze({orderId:binding.orderId,vendorOrderId:binding.vendorOrderId,version,phase:ack?'ACKNOWLEDGED':declaration?'DECLARED':'EMPTY',declarationId:declaration?.id??null,acknowledgementId:ack?.id??null,reportedCustodian:ack?'RIDER':'UNKNOWN',projectionOnly:true,custodyWriteEnabled:false,verifiedPayment:false,refundGranted:false,financiallyComplete:false});
}
/** Informational next-event prerequisites, never a write token. Cancellation
 * affects future append eligibility, never rewrites a committed custody fact. */
export function assessSandboxCustodyAppend(binding:CustodyBinding,events:readonly CustodyEvent[],current:Readonly<{binding:CustodyBinding;expectedVersion:number;wholeOrderFrozen:boolean;routeFrozen:boolean;pickupPrerequisitesSatisfied:boolean;nextPlannedPickupMatches:boolean}>){
 const state=projectSandboxCustody(binding,events);bind(current.binding);
 if(!same(binding,current.binding)||current.expectedVersion!==state.version)throw new RangeError('Custody binding/version changed');
 const holds:string[]=[];
 for(const k of ['wholeOrderFrozen','routeFrozen','pickupPrerequisitesSatisfied','nextPlannedPickupMatches'] as const)if(typeof current[k]!=='boolean')throw new RangeError('Explicit current custody prerequisite required');
 if(current.wholeOrderFrozen)holds.push('WHOLE_ORDER_FROZEN');
 if(current.routeFrozen)holds.push('ROUTE_FROZEN');
 if(!current.pickupPrerequisitesSatisfied)holds.push('PICKUP_PREREQUISITES_NOT_SATISFIED');
 if(!current.nextPlannedPickupMatches)holds.push('NOT_NEXT_PLANNED_PICKUP');
 if(state.phase==='ACKNOWLEDGED')holds.push('ALREADY_ACKNOWLEDGED');
 return Object.freeze({...state,nextKind:state.phase==='EMPTY'?'MERCHANT_DECLARED':state.phase==='DECLARED'?'RIDER_ACKNOWLEDGED':null,prerequisitesSatisfied:holds.length===0,holds:Object.freeze(holds)});
}
