/** Unused pure sandbox statement contract. A future authorized, locked adapter
 * must supply the complete native master/vendor/custody snapshot. This module
 * cannot authenticate a caller, prove physical delivery or change money/state. */
import { projectSandboxCustody, type CustodyBinding, type CustodyEvent } from './custody';

export type DeliveryBinding = Readonly<{
 orderId:string;customerId:string;riderId:string;riderUserId:string;
 assignmentId:string;acceptedAt:string;routeId:string;vendorOrderIds:readonly string[];
}>;
export type DeliveryVendor = Readonly<{binding:CustodyBinding;events:readonly CustodyEvent[]}>;
export type DeliveryPickup = Readonly<{vendorOrderId:string;acknowledgementId:string;acknowledgedAt:string}>;
export type DeliveryEvent = Readonly<{
 id:string;version:number;kind:'RIDER_DELIVERY_DECLARED'|'CUSTOMER_DELIVERY_ACKNOWLEDGED';
 actorId:string;actorRole:'RIDER'|'CUSTOMER';occurredAt:string;declarationId:string|null;
 binding:DeliveryBinding;pickups:readonly DeliveryPickup[];
}>;
const bindingKeys=['orderId','customerId','riderId','riderUserId','assignmentId','acceptedAt','routeId','vendorOrderIds'] as const;
function exact(value:unknown,keys:readonly string[]){if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).length!==keys.length||keys.some(k=>!Object.hasOwn(value,k)))throw new RangeError('Exact delivery fields required');}
function id(value:unknown){if(typeof value!=='string'||!value||value.trim()!==value||value.length>128)throw new RangeError('Invalid delivery identity');}
function instant(value:unknown):number{if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)||!Number.isFinite(Date.parse(value))||new Date(value).toISOString()!==value)throw new RangeError('Canonical UTC delivery time required');return Date.parse(value);}
function bindingKey(b:DeliveryBinding){
 exact(b,bindingKeys);for(const key of ['orderId','customerId','riderId','riderUserId','assignmentId','routeId'] as const)id(b[key]);instant(b.acceptedAt);
 if(b.customerId===b.riderUserId||!Array.isArray(b.vendorOrderIds)||b.vendorOrderIds.length===0)throw new RangeError('Independent customer and complete nonempty master required');
 for(const value of b.vendorOrderIds)id(value);if(new Set(b.vendorOrderIds).size!==b.vendorOrderIds.length)throw new RangeError('Duplicate master vendor');
 return JSON.stringify(bindingKeys.map(k=>k==='vendorOrderIds'?[...b.vendorOrderIds].sort():b[k]));
}
function pickupKey(rows:readonly DeliveryPickup[]){
 if(!Array.isArray(rows))throw new RangeError('Exact pickup coverage required');const seen=new Set<string>();
 for(const row of rows){exact(row,['vendorOrderId','acknowledgementId','acknowledgedAt']);id(row.vendorOrderId);id(row.acknowledgementId);instant(row.acknowledgedAt);if(seen.has(row.vendorOrderId))throw new RangeError('Duplicate pickup coverage');seen.add(row.vendorOrderId);}
 return JSON.stringify([...rows].sort((a,b)=>a.vendorOrderId<b.vendorOrderId?-1:a.vendorOrderId>b.vendorOrderId?1:0).map(r=>[r.vendorOrderId,r.acknowledgementId,r.acknowledgedAt]));
}
function nativePickups(binding:DeliveryBinding,vendors:readonly DeliveryVendor[]){
 if(!Array.isArray(vendors)||vendors.length!==binding.vendorOrderIds.length)throw new RangeError('Every native vendor snapshot required');
 const remaining=new Set(binding.vendorOrderIds),branches=new Set<string>(),eventOwners=new Map<string,string>(),pickups:DeliveryPickup[]=[];
 for(const vendor of vendors as readonly DeliveryVendor[]){
  exact(vendor,['binding','events']);const b=vendor.binding;
  if(!b||!remaining.delete(b.vendorOrderId)||branches.has(b.merchantBranchId)||b.orderId!==binding.orderId||b.riderId!==binding.riderId||b.riderUserId!==binding.riderUserId||b.assignmentId!==binding.assignmentId||b.acceptedAt!==binding.acceptedAt)throw new RangeError('Exact original master/vendor/assignment scope required');
  id(b.merchantBranchId);branches.add(b.merchantBranchId);const custody=projectSandboxCustody(b,vendor.events);
  for(const event of vendor.events){id(event.id);const owner=eventOwners.get(event.id);if(owner!==undefined&&owner!==b.vendorOrderId)throw new RangeError('Native event identity reused across branches');eventOwners.set(event.id,b.vendorOrderId);}
  if(custody.phase==='ACKNOWLEDGED'){
   const ack=vendor.events.find(e=>e.id===custody.acknowledgementId)!;
   pickups.push({vendorOrderId:b.vendorOrderId,acknowledgementId:ack.id,acknowledgedAt:ack.occurredAt});
  }
 }
 if(remaining.size)throw new RangeError('Missing master vendor');
 pickups.sort((a,b)=>a.vendorOrderId<b.vendorOrderId?-1:a.vendorOrderId>b.vendorOrderId?1:0);
 return pickups;
}
export function projectSandboxDelivery(binding:DeliveryBinding,vendors:readonly DeliveryVendor[],events:readonly DeliveryEvent[]){
 const key=bindingKey(binding),pickups=nativePickups(binding,vendors),coverage=pickupKey(pickups),complete=pickups.length===binding.vendorOrderIds.length;
 if(!Array.isArray(events))throw new RangeError('Ordered delivery statements required');
 let version=0,declaration:DeliveryEvent|undefined,ack:DeliveryEvent|undefined,last=pickups.reduce((latest,p)=>Math.max(latest,instant(p.acknowledgedAt)),instant(binding.acceptedAt));
 const seen=new Map<string,string>();
 for(const event of events){
  exact(event,['id','version','kind','actorId','actorRole','occurredAt','declarationId','binding','pickups']);id(event.id);id(event.actorId);
  if(!complete||bindingKey(event.binding)!==key||pickupKey(event.pickups)!==coverage||!Number.isSafeInteger(event.version))throw new RangeError('Complete exact native pickup chain required');
  const time=instant(event.occurredAt),hash=JSON.stringify([event.version,event.kind,event.actorId,event.actorRole,event.occurredAt,event.declarationId,key,coverage]);
  const previous=seen.get(event.id);if(previous!==undefined){if(previous!==hash)throw new RangeError('Changed delivery event identity');continue;}
  if(event.version!==version+1||time<last)throw new RangeError('Delivery sequence or time changed');
  if(event.kind==='RIDER_DELIVERY_DECLARED'){
   if(version!==0||event.actorRole!=='RIDER'||event.actorId!==binding.riderUserId||event.declarationId!==null)throw new RangeError('Original Rider declaration required');declaration=event;
  }else if(event.kind==='CUSTOMER_DELIVERY_ACKNOWLEDGED'){
   if(version!==1||!declaration||event.actorRole!=='CUSTOMER'||event.actorId!==binding.customerId||event.actorId===declaration.actorId||event.declarationId!==declaration.id)throw new RangeError('Exact independent original customer acknowledgement required');ack=event;
  }else throw new RangeError('Unknown delivery statement');
  seen.set(event.id,hash);version=event.version;last=time;
 }
 return Object.freeze({orderId:binding.orderId,version,phase:ack?'ACKNOWLEDGED':declaration?'DECLARED':'EMPTY',
  riderDeclarationId:declaration?.id??null,customerAcknowledgementId:ack?.id??null,allPickupsAcknowledged:complete,
  vendorOrderIds:Object.freeze([...binding.vendorOrderIds].sort()),pickups:Object.freeze(pickups.map(p=>Object.freeze({...p}))),
  projectionOnly:true,statementOnly:true,deliveryWriteEnabled:false,orderCompletionEnabled:false,physicalDeliveryVerified:false,
  verifiedPayment:false,refundGranted:false,deliveryFeeRecognized:false,commissionRecognized:false,financiallyComplete:false,realDeliveryEnabled:false});
}
/** Informational prerequisite assessment, never authorization or a write token.
 * Current cancellation/freeze holds preserve every already-recorded statement. */
export function assessSandboxDeliveryAppend(binding:DeliveryBinding,vendors:readonly DeliveryVendor[],events:readonly DeliveryEvent[],current:Readonly<{
 binding:DeliveryBinding;expectedVersion:number;wholeOrderFrozen:boolean;routeFrozen:boolean;
 deliveryPrerequisitesSatisfied:boolean;nextPlannedDropoffMatches:boolean;
}>){
 const state=projectSandboxDelivery(binding,vendors,events);
 exact(current,['binding','expectedVersion','wholeOrderFrozen','routeFrozen','deliveryPrerequisitesSatisfied','nextPlannedDropoffMatches']);
 if(bindingKey(current.binding)!==bindingKey(binding)||current.expectedVersion!==state.version)throw new RangeError('Delivery scope/version changed');
 for(const key of ['wholeOrderFrozen','routeFrozen','deliveryPrerequisitesSatisfied','nextPlannedDropoffMatches'] as const)if(typeof current[key]!=='boolean')throw new RangeError('Explicit current delivery prerequisite required');
 const holds:string[]=[];
 if(!state.allPickupsAcknowledged)holds.push('ALL_MASTER_PICKUPS_REQUIRED');
 if(current.wholeOrderFrozen)holds.push('WHOLE_ORDER_FROZEN');if(current.routeFrozen)holds.push('ROUTE_FROZEN');
 if(!current.deliveryPrerequisitesSatisfied)holds.push('DELIVERY_PREREQUISITES_NOT_SATISFIED');if(!current.nextPlannedDropoffMatches)holds.push('NOT_NEXT_PLANNED_DROPOFF');
 if(state.phase==='ACKNOWLEDGED')holds.push('ALREADY_ACKNOWLEDGED');
 return Object.freeze({...state,nextKind:state.phase==='EMPTY'?'RIDER_DELIVERY_DECLARED':state.phase==='DECLARED'?'CUSTOMER_DELIVERY_ACKNOWLEDGED':null,prerequisitesSatisfied:holds.length===0,holds:Object.freeze(holds)});
}
