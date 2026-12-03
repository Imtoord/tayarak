import assert from 'node:assert/strict';
import { it } from 'node:test';
import { projectPickupRouteProgress } from '../dist/logistics/pickup-route-progress.js';

const now=1800000000000;
function matrix(stops){return {provider:'synthetic-progress',profile:'test-motorcycle',isMock:true,obtainedAt:now,
 meters:stops.map((_,i)=>stops.map((_,j)=>i===j?0:77)),seconds:stops.map((_,i)=>stops.map((_,j)=>i===j?0:11))};}
function fixture(count=2){
 const vendorOrders=Array.from({length:count},(_,i)=>({id:`vendor${i}`,orderId:'masterA',status:'READY',weightGrams:100,volumeCm3:200}));
 const pickups=vendorOrders.map((v,i)=>({key:v.id,vendorOrderId:v.id,orderId:v.orderId,kind:'PICKUP',lat:27+i*.001,lng:31,weightGrams:v.weightGrams,volumeCm3:v.volumeCm3,readyAt:now-1000,deadline:now+3600000}));
 const drop={key:'masterA',orderId:'masterA',kind:'DROPOFF',lat:27.1,lng:31.1,weightGrams:count*100,volumeCm3:count*200,readyAt:now,deadline:now+3600000};
 const stops=[...pickups,drop];return {plan:{stops,meters:999999,seconds:888888,arrivals:{obsolete:1},road:{provider:'synthetic-progress',profile:'test-motorcycle',isMock:true,obtainedAt:now-999999}},routeFrozen:false,activeOrders:[{id:'masterA',status:'CONFIRMED',hasCancellation:false}],vendorOrders,vendorOrderId:'vendor0',matrix:matrix(stops),now,limits:{maxWeightGrams:10000,maxVolumeCm3:20000,maxReadyWaitSeconds:60}};
}
function refresh(f){f.matrix=matrix(f.plan.stops);return f;}
function deny(f,pattern){assert.throws(()=>projectPickupRouteProgress(f),pattern??RangeError);}

it('projects only the first ready pickup away and recomputes road totals rather than retaining stale metrics',()=>{
 const f=fixture(1),before=structuredClone(f),p=projectPickupRouteProgress(f);
 assert.deepEqual(p.remainingPlan.stops,[f.plan.stops[1]]);assert.equal(p.remainingPlan.meters,77);assert.equal(p.remainingPlan.seconds,11);assert.equal(p.remainingPlan.arrivals.masterA,now+11000);assert.equal(p.remainingPlan.arrivals.obsolete,undefined);
 assert.equal(p.projectedPickupKey,'vendor0');assert.equal(p.projectedCarriedWeightGrams,100);assert.equal(p.projectedCarriedVolumeCm3,200);assert.equal(p.projectionOnly,true);for(const k of ['custodyWriteEnabled','physicalPickupRecorded','financialMovement'])assert.equal(p[k],false);assert.deepEqual(f,before);
});
it('keeps thirty vendors and all remaining stops without an arbitrary store cap',()=>{
 const f=fixture(30),p=projectPickupRouteProgress(f);assert.equal(p.remainingPlan.stops.length,30);assert.deepEqual(p.remainingPlan.stops.map(s=>s.key),f.plan.stops.slice(1).map(s=>s.key));assert.equal(p.remainingPlan.meters,30*77);assert.equal(p.remainingPlan.seconds,30*11);
});
it('preserves shared-master dropoffs and includes all goods already carried for another master in capacity',()=>{
 const f=fixture(2);f.activeOrders.push({id:'masterB',status:'OUT_FOR_DELIVERY',hasCancellation:false});f.vendorOrders.push({id:'pickedB',orderId:'masterB',status:'PICKED_UP',weightGrams:500,volumeCm3:600});
 const drop={...f.plan.stops.at(-1),key:'masterB',orderId:'masterB',weightGrams:500,volumeCm3:600};f.plan.stops.splice(1,0,drop);refresh(f);
 const p=projectPickupRouteProgress(f);assert.deepEqual(p.remainingPlan.stops.map(s=>s.key),['masterB','vendor1','masterA']);assert.equal(p.projectedCarriedWeightGrams,600);assert.equal(p.projectedCarriedVolumeCm3,800);
 f.limits.maxWeightGrams=599;deny(f,/cargo/);
});
it('retains pickups from another accepted master in exactly their existing order',()=>{
 const f=fixture(2),other=fixture(1);other.vendorOrders[0].id='vendorB';other.vendorOrders[0].orderId='masterB';other.plan.stops[0]={...other.plan.stops[0],key:'vendorB',vendorOrderId:'vendorB',orderId:'masterB',lat:27.05};other.plan.stops[1]={...other.plan.stops[1],key:'masterB',orderId:'masterB',lat:27.15};
 f.activeOrders.push({id:'masterB',status:'CONFIRMED',hasCancellation:false});f.vendorOrders.push(other.vendorOrders[0]);f.plan.stops.splice(1,0,...other.plan.stops);refresh(f);
 assert.deepEqual(projectPickupRouteProgress(f).remainingPlan.stops.map(s=>s.key),['vendorB','masterB','vendor1','masterA']);
});
it('carries previous pickups of the same master without repeating their pickup or reducing its full dropoff cargo',()=>{
 const f=fixture(3);f.vendorOrders[0].status='PICKED_UP';f.activeOrders[0].status='PICKING_UP';f.plan.stops.shift();f.vendorOrderId='vendor1';refresh(f);
 const p=projectPickupRouteProgress(f);assert.equal(p.projectedCarriedWeightGrams,200);assert.equal(p.remainingPlan.stops.at(-1).weightGrams,300);assert.equal(p.remainingPlan.stops.some(s=>s.key==='vendor0'),false);
});
it('refuses a frozen route or cancellation/closed/disputed master without silently omitting its siblings',()=>{
 for(const change of [f=>f.routeFrozen=true,f=>delete f.routeFrozen,f=>f.activeOrders[0].hasCancellation=true,f=>delete f.activeOrders[0].hasCancellation,...['CANCELLATION_REQUESTED','CANCELLED','DISPUTED','DELIVERED'].map(status=>f=>f.activeOrders[0].status=status)]){const f=fixture();change(f);deny(f);}
});
it('refuses another target, already picked/unready target, or a dropoff before the exact next pickup',()=>{
 for(const change of [f=>f.vendorOrderId='vendor1',f=>f.vendorOrderId='unknown',f=>f.vendorOrders[0].status='PICKED_UP',f=>f.vendorOrders[0].status='PREPARING',f=>f.activeOrders[0].status='PENDING_CONFIRMATION',f=>f.plan.stops.unshift(f.plan.stops.pop())]){const f=fixture();change(f);deny(f);}
});
it('rejects missing, repeated, foreign or misbound vendor and master stops',()=>{
 for(const change of [f=>f.plan.stops.splice(1,1),f=>f.plan.stops.pop(),f=>f.plan.stops.splice(1,0,{...f.plan.stops[1]}),f=>f.plan.stops.push({...f.plan.stops.at(-1)}),f=>f.plan.stops[1].orderId='foreign',f=>f.plan.stops[1].vendorOrderId='foreign',f=>f.plan.stops[1].key='wrong',f=>f.plan.stops.at(-1).vendorOrderId='vendor0',f=>f.vendorOrders.push({...f.vendorOrders[0]}),f=>f.activeOrders.push({...f.activeOrders[0]}),f=>f.vendorOrders.pop(),f=>f.activeOrders.push({id:'uncovered',status:'CONFIRMED',hasCancellation:false})]){const f=fixture();change(f);refresh(f);deny(f);}
});
it('does not allow any master dropoff before all of its still outstanding pickups',()=>{
 const f=fixture(3);f.plan.stops.splice(1,0,f.plan.stops.pop());refresh(f);deny(f,/dropoff/);
});
it('rejects unknown/changed cargo and both weight and volume overflow including a later sibling pickup',()=>{
 for(const change of [f=>f.plan.stops[0].weightGrams++,f=>f.plan.stops.at(-1).volumeCm3--,f=>f.vendorOrders[1].weightGrams=0,f=>f.vendorOrders[1].volumeCm3=1.5,f=>f.vendorOrders[1].status='RETURNED',f=>f.limits.maxWeightGrams=199,f=>f.limits.maxVolumeCm3=399,f=>f.limits.maxWeightGrams=0]){const f=fixture(2);change(f);deny(f);}
});
it('computes bounded readiness waits and keeps late stops on the unchanged sequence',()=>{
 const f=fixture();f.vendorOrders[1].status='PREPARING';f.plan.stops[1].readyAt=now+25000;const p=projectPickupRouteProgress(f);assert.equal(p.remainingPlan.arrivals.vendor1,now+25000);assert.equal(p.remainingPlan.seconds,36);
 f.limits.maxReadyWaitSeconds=13;deny(f,/readiness/);f.limits.maxReadyWaitSeconds=60;f.plan.stops.at(-1).deadline=now+35000;assert.equal(projectPickupRouteProgress(f).remainingPlan.arrivals.masterA,now+36000);
});
it('uses current READY facts to remove an obsolete predicted wait without mutating the old plan',()=>{
 const f=fixture();f.plan.stops[1].readyAt=now+90000;const before=structuredClone(f),p=projectPickupRouteProgress(f);
 assert.equal(p.remainingPlan.seconds,22);assert.equal(p.remainingPlan.stops[0].readyAt,now);assert.deepEqual(f,before);
});
it('requires the same approved road profile, provider/mock boundary and freshly obtained matrix',()=>{
 for(const change of [f=>f.matrix.profile='car',f=>f.matrix.provider='guessed',f=>f.matrix.isMock=false,f=>delete f.matrix.isMock,f=>f.matrix.obtainedAt=now-15001,f=>f.matrix.obtainedAt=now+1001,f=>f.matrix.obtainedAt=NaN,f=>f.plan.road=null]){const f=fixture();change(f);deny(f);}
 const boundary=fixture();boundary.matrix.obtainedAt=now-15000;assert.equal(projectPickupRouteProgress(boundary).projectionOnly,true);
});
it('rejects incomplete, fractional, negative, overflowing or unreachable road matrices rather than guessing legs',()=>{
 for(const change of [f=>f.matrix.meters.pop(),f=>f.matrix.seconds[0].pop(),f=>f.matrix.meters[0][1]=1.1,f=>f.matrix.seconds[0][1]=-1,f=>f.matrix.seconds[0][0]=1,f=>f.matrix.meters[0][1]=0,f=>f.matrix.meters[0][1]=2147483648,f=>f.matrix.seconds[0][1]=Infinity,f=>{f.matrix.meters[0][1]=2147483647;f.matrix.meters[1][2]=1;}]){const f=fixture();change(f);deny(f);}
});
it('accepts true shared coordinates with zero road legs but never infers proximity for distinct points',()=>{
 const f=fixture(1);f.plan.stops[1].lat=f.plan.stops[0].lat;f.plan.stops[1].lng=f.plan.stops[0].lng;f.matrix.meters=[[0,0],[0,0]];f.matrix.seconds=[[0,0],[0,0]];
 const p=projectPickupRouteProgress(f);assert.equal(p.remainingPlan.meters,0);assert.equal(p.remainingPlan.seconds,0);f.plan.stops[1].lng+=.001;deny(f,/road leg/);
});
it('keeps all projection output deeply frozen and never mutates original plans, cargo or road inputs',()=>{
 const f=fixture();f.plan.stops[1].untrusted={privateText:'Synthetic extra field'};const before=structuredClone(f),p=projectPickupRouteProgress(f);for(const obj of [p,p.remainingPlan,p.remainingPlan.stops,p.remainingPlan.stops[0],p.remainingPlan.arrivals,p.remainingPlan.road])assert.ok(Object.isFrozen(obj));assert.equal(p.remainingPlan.stops[0].untrusted,undefined);
 assert.throws(()=>p.remainingPlan.stops.push({}),TypeError);assert.throws(()=>p.remainingPlan.stops[0].lat=0,TypeError);assert.deepEqual(f,before);
});
it('uses the actual forward ordered road legs without symmetric or straight-line substitution',()=>{
 const f=fixture();f.matrix.meters[0][1]=100;f.matrix.meters[1][0]=999;f.matrix.meters[1][2]=200;f.matrix.meters[2][1]=888;f.matrix.seconds[0][1]=7;f.matrix.seconds[1][0]=99;f.matrix.seconds[1][2]=9;f.matrix.seconds[2][1]=88;
 const p=projectPickupRouteProgress(f);assert.equal(p.remainingPlan.meters,300);assert.equal(p.remainingPlan.seconds,16);assert.equal(p.remainingPlan.arrivals.vendor1,now+7000);assert.equal(p.remainingPlan.arrivals.masterA,now+16000);
});
it('handles prototype-shaped opaque identifiers without polluting the arrival record',()=>{
 const f=fixture(1);f.activeOrders[0].id='__proto__';f.vendorOrders[0].orderId='__proto__';f.plan.stops[0].orderId='__proto__';f.plan.stops[1].orderId='__proto__';f.plan.stops[1].key='__proto__';
 const p=projectPickupRouteProgress(f);assert.equal(p.remainingPlan.arrivals.__proto__,now+11000);assert.equal(Object.getPrototypeOf(p.remainingPlan.arrivals),null);assert.equal(Object.hasOwn(p.remainingPlan.arrivals,'__proto__'),true);
});
it('holds contradictory parent phases rather than inventing or forgetting carried custody',()=>{
 for(const change of [f=>f.activeOrders[0].status='OUT_FOR_DELIVERY',f=>{f.vendorOrders[1].status='PICKED_UP';f.plan.stops.splice(1,1);}]){const f=fixture();change(f);refresh(f);deny(f,/phase/);}
 const starting=fixture();starting.activeOrders[0].status='PICKING_UP';assert.equal(projectPickupRouteProgress(starting).physicalPickupRecorded,false);
});
it('rejects malformed scope, invalid coordinates and unsafe times or limits before projecting a route',()=>{
 for(const change of [f=>f.activeOrders[0]=null,f=>f.vendorOrders[0]=null,f=>f.plan.stops[1]=null,f=>f.plan.stops[1].lat=91,f=>f.plan.stops[1].lng=NaN,f=>f.plan.stops[1].readyAt=now+3600001,f=>f.now=Number.MAX_SAFE_INTEGER,f=>f.now=1.5,f=>f.limits.maxReadyWaitSeconds=-1,f=>f.plan.stops[1].key=' ',f=>f.matrix.profile=f.plan.road.profile=' ']){const f=fixture();change(f);deny(f);}
});
