import assert from 'node:assert/strict';
import {it} from 'node:test';
import {projectSandboxDelivery as project,assessSandboxDeliveryAppend as assess} from '../dist/finance/delivery.js';

const acceptedAt='2026-11-30T10:00:00.000Z',pickedAt='2026-11-30T10:02:00.000Z';
function fixture(n=1){
 const binding={orderId:'master-a',customerId:'customer-a',riderId:'rider-a',riderUserId:'rider-user',assignmentId:'assignment-a',acceptedAt,routeId:'route-a',vendorOrderIds:Array.from({length:n},(_,i)=>'vendor-'+i)};
 const vendors=binding.vendorOrderIds.map((vendorOrderId,i)=>{
  const b={orderId:binding.orderId,vendorOrderId,merchantBranchId:'branch-'+i,riderId:binding.riderId,riderUserId:binding.riderUserId,assignmentId:binding.assignmentId,acceptedAt};
  return {binding:b,events:[{id:'pickup-declaration-'+i,version:1,kind:'MERCHANT_DECLARED',actorId:'merchant-'+i,actorRole:'MERCHANT',occurredAt:'2026-11-30T10:01:00.000Z',declarationId:null,binding:b},{id:'pickup-ack-'+i,version:2,kind:'RIDER_ACKNOWLEDGED',actorId:binding.riderUserId,actorRole:'RIDER',occurredAt:pickedAt,declarationId:'pickup-declaration-'+i,binding:b}]};
 });
 const pickups=vendors.map(v=>({vendorOrderId:v.binding.vendorOrderId,acknowledgementId:v.events[1].id,acknowledgedAt:pickedAt}));
 const rider={id:'delivery-rider',version:1,kind:'RIDER_DELIVERY_DECLARED',actorId:binding.riderUserId,actorRole:'RIDER',occurredAt:'2026-11-30T10:03:00.000Z',declarationId:null,binding,pickups};
 const customer={id:'delivery-customer',version:2,kind:'CUSTOMER_DELIVERY_ACKNOWLEDGED',actorId:binding.customerId,actorRole:'CUSTOMER',occurredAt:'2026-11-30T10:04:00.000Z',declarationId:rider.id,binding,pickups};
 return {binding,vendors,rider,customer};
}
const current=(binding,expectedVersion)=>({binding,expectedVersion,wholeOrderFrozen:false,routeFrozen:false,deliveryPrerequisitesSatisfied:true,nextPlannedDropoffMatches:true});
const flags=['deliveryWriteEnabled','orderCompletionEnabled','physicalDeliveryVerified','verifiedPayment','refundGranted','deliveryFeeRecognized','commissionRecognized','financiallyComplete','realDeliveryEnabled'];
it('delivery statements progress independently without completing an order or recognizing any money, fee, refund or commission',()=>{
 const {binding:b,vendors:v,rider:r,customer:c}=fixture();
 for(const [events,phase,version] of [[[],'EMPTY',0],[[r],'DECLARED',1],[[r,c],'ACKNOWLEDGED',2]]){
  const state=project(b,v,events);assert.equal(state.phase,phase);assert.equal(state.version,version);assert.equal(state.allPickupsAcknowledged,true);assert.equal(state.projectionOnly,true);assert.equal(state.statementOnly,true);for(const key of flags)assert.equal(state[key],false);
 }
 assert.equal(assess(b,v,[],current(b,0)).nextKind,'RIDER_DELIVERY_DECLARED');assert.equal(assess(b,v,[r],current(b,1)).nextKind,'CUSTOMER_DELIVERY_ACKNOWLEDGED');assert.equal(assess(b,v,[r,c],current(b,2)).nextKind,null);
});
it('delivery covers every native branch in1/4/30-vendor masters without using vendor ordering as authority',()=>{
 for(const n of [1,4,30]){const {binding:b,vendors:v,rider:r,customer:c}=fixture(n);const state=project({...b,vendorOrderIds:b.vendorOrderIds.toReversed()},v.toReversed(),[{...r,pickups:r.pickups.toReversed()},c]);assert.equal(state.phase,'ACKNOWLEDGED');assert.equal(state.pickups.length,n);assert.equal(new Set(state.vendorOrderIds).size,n);}
});
it('delivery rejects missing, duplicated, foreign or inconsistent native master/vendor/branch snapshots',()=>{
 const {binding:b,vendors:v,rider:r}=fixture(4);
 for(const rows of [v.slice(1),[v[0],v[0],...v.slice(2)],[...v.slice(0,3),{...v[3],binding:{...v[3].binding,vendorOrderId:'foreign'}}],[...v.slice(0,3),{...v[3],binding:{...v[3].binding,merchantBranchId:v[0].binding.merchantBranchId}}]])assert.throws(()=>project(b,rows,[r]),RangeError);
 for(const key of ['orderId','riderId','riderUserId','assignmentId','acceptedAt']){const rows=structuredClone(v);rows[0].binding[key]=key==='acceptedAt'?'2026-11-30T09:00:00.000Z':'foreign';assert.throws(()=>project(b,rows,[]),RangeError);}
});
it('delivery requires actual independent per-branch pickup chains rather than statuses, references or caller readiness hints',()=>{
 const {binding:b,vendors:v,rider:r}=fixture(4),partial=structuredClone(v);partial[0].events.pop();
 const state=project(b,partial,[]);assert.equal(state.allPickupsAcknowledged,false);assert.deepEqual(assess(b,partial,[],current(b,0)).holds,['ALL_MASTER_PICKUPS_REQUIRED']);assert.throws(()=>project(b,partial,[r]),RangeError);
 const counterfeit=structuredClone(v);counterfeit[0].events[1].actorId='foreign';assert.throws(()=>project(b,counterfeit,[]),RangeError);
 const reused=structuredClone(v);reused[1].events[0].id=reused[0].events[0].id;reused[1].events[1].declarationId=reused[0].events[0].id;assert.throws(()=>project(b,reused,[]),RangeError);
});
it('delivery binds the original customer, Rider, assignment, route, acceptance and complete vendor set',()=>{
 const {binding:b,vendors:v,rider:r}=fixture();
 for(const key of Object.keys(b)){const changed={...b,[key]:key==='vendorOrderIds'?['foreign']:key==='acceptedAt'?'2026-11-30T09:00:00.000Z':'foreign'};assert.throws(()=>project(b,v,[{...r,binding:changed}]),RangeError);}
 assert.throws(()=>project({...b,customerId:b.riderUserId},v,[]),RangeError);
});
it('delivery refuses self confirmation, role substitution, another customer and an acknowledgement without its exact Rider declaration',()=>{
 const {binding:b,vendors:v,rider:r,customer:c}=fixture();
 for(const change of [{actorId:b.customerId},{actorId:'other-rider'},{actorRole:'CUSTOMER'},{declarationId:'foreign'}])assert.throws(()=>project(b,v,[{...r,...change}]),RangeError);
 for(const change of [{actorId:b.riderUserId},{actorId:'other-customer'},{actorRole:'RIDER'},{declarationId:null},{declarationId:'other-declaration'}])assert.throws(()=>project(b,v,[r,{...c,...change}]),RangeError);
 assert.throws(()=>project(b,v,[c]),RangeError);
});
it('delivery replays exact event identities once and rejects changed identity or a replacement declaration',()=>{
 const {binding:b,vendors:v,rider:r,customer:c}=fixture();assert.equal(project(b,v,[r,r,c,c,r]).version,2);
 for(const change of [{occurredAt:'2026-11-30T10:03:01.000Z'},{actorId:'foreign'},{kind:'OTHER'},{pickups:[]}])assert.throws(()=>project(b,v,[r,{...r,...change}]),RangeError);
 assert.throws(()=>project(b,v,[r,{...r,id:'replacement',version:2}]),RangeError);
});
it('delivery rejects gaps, reordered events, unknown fields and further handovers after customer acknowledgement',()=>{
 const {binding:b,vendors:v,rider:r,customer:c}=fixture();
 for(const events of [[{...r,version:2}],[c,r],[r,{...c,version:3}],[r,c,{...r,id:'third',version:3}],[{...r,amountPiasters:1}],[{...r,kind:'MERCHANT_DECLARED'}]])assert.throws(()=>project(b,v,events),RangeError);
});
it('delivery requires canonical UTC times after all native pickups and monotone customer time',()=>{
 const {binding:b,vendors:v,rider:r,customer:c}=fixture();
 for(const occurredAt of ['2026-11-30T10:03:00Z','2026-11-30T12:03:00.000+02:00','invalid',0,'2026-11-30T10:01:59.999Z'])assert.throws(()=>project(b,v,[{...r,occurredAt}]),RangeError);
 assert.throws(()=>project(b,v,[r,{...c,occurredAt:'2026-11-30T10:02:59.999Z'}]),RangeError);
 assert.equal(project(b,v,[r,{...c,occurredAt:r.occurredAt}]).version,2);
});
it('delivery requires exact immutable pickup event/time coverage on both statements',()=>{
 const {binding:b,vendors:v,rider:r,customer:c}=fixture(4);
 for(const pickups of [r.pickups.slice(1),[...r.pickups,r.pickups[0]],r.pickups.map((p,i)=>i?p:{...p,acknowledgementId:'foreign'}),r.pickups.map((p,i)=>i?p:{...p,acknowledgedAt:'2026-11-30T10:02:01.000Z'}),r.pickups.map((p,i)=>i?p:{...p,verifiedPayment:true})]){assert.throws(()=>project(b,v,[{...r,pickups}]),RangeError);assert.throws(()=>project(b,v,[r,{...c,pickups}]),RangeError);}
});
it('delivery current cancellation, route, eligibility and next-dropoff holds preserve recorded history without refund promises',()=>{
 const {binding:b,vendors:v,rider:r,customer:c}=fixture();
 for(const [key,value,hold] of [['wholeOrderFrozen',true,'WHOLE_ORDER_FROZEN'],['routeFrozen',true,'ROUTE_FROZEN'],['deliveryPrerequisitesSatisfied',false,'DELIVERY_PREREQUISITES_NOT_SATISFIED'],['nextPlannedDropoffMatches',false,'NOT_NEXT_PLANNED_DROPOFF']]){const state=assess(b,v,[r],{...current(b,1),[key]:value});assert.equal(state.prerequisitesSatisfied,false);assert.ok(state.holds.includes(hold));assert.equal(state.phase,'DECLARED');assert.equal(state.refundGranted,false);assert.throws(()=>assess(b,v,[r],{...current(b,1),[key]:'true'}),RangeError);}
 const done=assess(b,v,[r,c],{...current(b,2),wholeOrderFrozen:true});assert.equal(done.phase,'ACKNOWLEDGED');assert.deepEqual(done.holds,['WHOLE_ORDER_FROZEN','ALREADY_ACKNOWLEDGED']);
 assert.throws(()=>assess(b,v,[r],current(b,0)),RangeError);assert.throws(()=>assess(b,v,[r],{...current(b,1),binding:{...b,routeId:'foreign'}}),RangeError);
});
it('delivery outputs are deeply immutable, deterministic and never mutate or alias native inputs',()=>{
 const f=fixture(4),before=JSON.stringify(f),state=assess(f.binding,f.vendors,[f.rider,f.customer],current(f.binding,2));assert.equal(JSON.stringify(f),before);
 assert.ok(Object.isFrozen(state)&&Object.isFrozen(state.pickups)&&state.pickups.every(Object.isFrozen)&&Object.isFrozen(state.vendorOrderIds)&&Object.isFrozen(state.holds));
 assert.throws(()=>{state.pickups[0].acknowledgementId='changed';},TypeError);assert.throws(()=>state.vendorOrderIds.push('extra'),TypeError);
 f.rider.pickups[0].acknowledgementId='changed-input';assert.notEqual(state.pickups[0].acknowledgementId,'changed-input');
 assert.deepEqual(project(f.binding,f.vendors,[]),project(f.binding,f.vendors,[]));
});
it('delivery handles prototype-shaped identities and more native pickups than the JavaScript argument limit without a total cap',{timeout:120000},()=>{
 const special=fixture();special.binding.orderId='__proto__';special.vendors[0].binding.orderId='__proto__';assert.equal(project(special.binding,special.vendors,[special.rider,special.customer]).phase,'ACKNOWLEDGED');assert.equal({}.polluted,undefined);
 const large=fixture(130000),state=project(large.binding,large.vendors,[]);assert.equal(state.allPickupsAcknowledged,true);assert.equal(state.pickups.length,130000);
});
