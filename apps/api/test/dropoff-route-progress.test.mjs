import assert from 'node:assert/strict';
import {it} from 'node:test';
import {projectDropoffRouteProgress as project,projectPickupRouteProgress} from '../dist/logistics/pickup-route-progress.js';
const now=1800000000000;
const road={provider:'synthetic-dropoff',profile:'test-motorcycle',isMock:true,obtainedAt:now-500};
function stop(key,orderId,kind,weightGrams,volumeCm3,index,vendorOrderId){return {key,orderId,kind,weightGrams,volumeCm3,lat:27+index*.001,lng:31,readyAt:now,deadline:now+600000,...(vendorOrderId?{vendorOrderId}:{})};}
function matrix(stops){return {...road,meters:stops.map((_,i)=>stops.map((_,j)=>i===j?0:100+i*20+j*11)),seconds:stops.map((_,i)=>stops.map((_,j)=>i===j?0:10+i*4+j))};}
function fixture(count=1){
 const vendorOrders=[...Array.from({length:count},(_,i)=>({id:'vendor-a-'+i,orderId:'master-a',status:'PICKED_UP',weightGrams:100,volumeCm3:10})),{id:'vendor-b-carried',orderId:'master-b',status:'PICKED_UP',weightGrams:70,volumeCm3:7},{id:'vendor-b-ready',orderId:'master-b',status:'READY',weightGrams:30,volumeCm3:3}];
 const stops=[stop('master-a','master-a','DROPOFF',count*100,count*10,0),{...stop('vendor-b-ready','master-b','PICKUP',30,3,1,'vendor-b-ready'),readyAt:now+120000},stop('master-b','master-b','DROPOFF',100,10,2)];
 return {plan:{stops,meters:999999,seconds:888888,arrivals:{obsolete:1},road:{...road,obtainedAt:now-999999}},routeFrozen:false,activeOrders:[{id:'master-a',status:'OUT_FOR_DELIVERY',hasCancellation:false},{id:'master-b',status:'PICKING_UP',hasCancellation:false}],vendorOrders,orderId:'master-a',matrix:matrix(stops),now,limits:{maxWeightGrams:10000,maxVolumeCm3:10000,maxReadyWaitSeconds:300}};
}
function onlyLast(){const f=fixture();f.activeOrders.pop();f.vendorOrders=f.vendorOrders.filter(v=>v.orderId===f.orderId);f.plan.stops=f.plan.stops.slice(0,1);f.matrix=matrix(f.plan.stops);return f;}
const deny=f=>assert.throws(()=>project(f),RangeError);
it('dropoff retires only the exact complete first master and preserves every sibling stop and carried branch',()=>{
 const f=fixture(),p=project(f);assert.deepEqual(p.remainingPlan.stops.map(s=>s.key),['vendor-b-ready','master-b']);assert.deepEqual(p.remainingOrderIds,['master-b']);assert.equal(p.projectedCarriedWeightGrams,70);assert.equal(p.projectedCarriedVolumeCm3,7);assert.equal(p.projectedDeliveryOrderId,'master-a');
 for(const key of ['deliveryWriteEnabled','physicalDeliveryVerified','orderCompletionEnabled','financialMovement','realDeliveryEnabled'])assert.equal(p[key],false);assert.equal(p.projectionOnly,true);
});
it('dropoff uses forward ordered road legs and fresh ETA instead of stale totals or symmetric estimates',()=>{
 const f=fixture();f.matrix.meters=[[0,111,900],[222,0,333],[444,555,0]];f.matrix.seconds=[[0,11,29],[31,0,17],[43,47,0]];
 const p=project(f);assert.equal(p.remainingPlan.meters,444);assert.equal(p.remainingPlan.seconds,28);assert.equal(p.remainingPlan.arrivals['vendor-b-ready'],now+11000);assert.equal(p.remainingPlan.arrivals['master-b'],now+28000);assert.equal(p.remainingPlan.arrivals.obsolete,undefined);assert.equal(p.remainingPlan.road.obtainedAt,f.matrix.obtainedAt);
});
it('dropoff handles1/4/30 picked vendor branches without splitting a master or imposing a vendor cap',()=>{
 for(const n of [1,4,30]){const f=fixture(n),p=project(f);assert.equal(p.projectedCarriedWeightGrams,70);assert.equal(p.projectedCarriedVolumeCm3,7);assert.equal(f.vendorOrders.length,n+2);assert.equal(p.remainingPlan.stops.at(-1).weightGrams,100);}
});
it('dropoff of the last complete master yields an explicit empty zero-leg plan without an invented return trip',()=>{
 const p=project(onlyLast());assert.deepEqual(p.remainingOrderIds,[]);assert.deepEqual(p.remainingPlan.stops,[]);assert.equal(p.remainingPlan.meters,0);assert.equal(p.remainingPlan.seconds,0);assert.equal(p.projectedCarriedWeightGrams,0);assert.equal(p.projectedCarriedVolumeCm3,0);assert.deepEqual(Object.keys(p.remainingPlan.arrivals),[]);assert.equal(p.orderCompletionEnabled,false);
});
it('dropoff refuses unpicked target goods and contradictory target parent phases',()=>{
 for(const change of [f=>f.vendorOrders[0].status='READY',f=>f.activeOrders[0].status='PICKING_UP',f=>f.activeOrders[0].status='CONFIRMED',f=>f.activeOrders[0].status='PENDING_CONFIRMATION']){const f=fixture();change(f);deny(f);}
});
it('dropoff never skips a different first stop or delivers another master out of order',()=>{
 for(const change of [f=>f.orderId='master-b',f=>f.orderId='foreign',f=>f.plan.stops.reverse(),f=>f.plan.stops.unshift(f.plan.stops.splice(1,1)[0])]){const f=fixture();change(f);deny(f);}
});
it('dropoff holds frozen, cancelled, closed or disputed masters including any sibling',()=>{
 for(const change of [f=>f.routeFrozen=true,f=>delete f.routeFrozen,f=>f.activeOrders[0].hasCancellation=true,f=>f.activeOrders[1].hasCancellation=true,f=>delete f.activeOrders[1].hasCancellation,...['CANCELLATION_REQUESTED','CANCELLED','DELIVERED','DISPUTED'].map(status=>f=>f.activeOrders[1].status=status)]){const f=fixture();change(f);deny(f);}
});
it('dropoff requires every native active master and vendor cargo row with exact unique coverage',()=>{
 for(const change of [f=>f.vendorOrders.pop(),f=>f.vendorOrders.shift(),f=>f.vendorOrders.push({...f.vendorOrders[0]}),f=>f.activeOrders.pop(),f=>f.activeOrders.push({...f.activeOrders[0]}),f=>f.activeOrders.push({id:'empty-master',status:'CONFIRMED',hasCancellation:false}),f=>f.vendorOrders[0].orderId='foreign']){const f=fixture();change(f);deny(f);}
});
it('dropoff refuses missing, repeated or forged sibling pickup and whole-master dropoff stops',()=>{
 for(const change of [f=>f.plan.stops.pop(),f=>f.plan.stops.splice(1,1),f=>f.plan.stops.push({...f.plan.stops[2]}),f=>f.plan.stops[0].weightGrams++,f=>f.plan.stops[2].volumeCm3++,f=>f.plan.stops[0].vendorOrderId='vendor-a-0',f=>f.plan.stops[1].key='other',f=>f.plan.stops[1].vendorOrderId='vendor-a-0']){const f=fixture();change(f);f.matrix=matrix(f.plan.stops);deny(f);}
});
it('dropoff checks capacity before retiring goods and cannot invent capacity by forgetting carried sibling goods',()=>{
 for(const change of [f=>f.limits.maxWeightGrams=100,f=>f.limits.maxVolumeCm3=10,f=>f.vendorOrders[1].status='READY',f=>f.vendorOrders[1].weightGrams=0,f=>f.vendorOrders[0].volumeCm3=0]){const f=fixture();change(f);deny(f);}
});
it('dropoff requires a fresh full reliable matrix in exactly the old stop order',()=>{
 for(const change of [f=>f.matrix.obtainedAt=now-15001,f=>f.matrix.obtainedAt=now+1001,f=>f.matrix.meters.pop(),f=>f.matrix.seconds[0].pop(),f=>f.matrix.seconds[0][1]=null,f=>f.matrix.meters[0][1]=0,f=>f.matrix.seconds[0][0]=1,f=>f.matrix.seconds[1][2]=NaN,f=>f.matrix.meters[1][2]=Infinity,f=>f.matrix.seconds[1][2]=.5]){const f=fixture();change(f);deny(f);}
});
it('dropoff rejects road provider, vehicle profile and synthetic-mode substitution without an adapter fallback',()=>{
 for(const change of [f=>delete f.plan.road,f=>f.matrix.provider='other',f=>f.matrix.profile='other',f=>f.matrix.isMock=false,f=>f.matrix.profile='',f=>delete f.matrix.isMock]){const f=fixture();change(f);deny(f);}
});
it('dropoff does not wait for obsolete readiness of a currently READY sibling but preserves real unready waits',()=>{
 const ready=fixture(),p=project(ready);assert.equal(p.remainingPlan.stops[0].readyAt,now);assert.ok(p.remainingPlan.seconds<120);
 const waiting=fixture();waiting.vendorOrders[2].status='PREPARING';const w=project(waiting);assert.equal(w.remainingPlan.arrivals['vendor-b-ready'],now+120000);assert.equal(w.remainingPlan.stops[0].readyAt,now+120000);waiting.limits.maxReadyWaitSeconds=30;deny(waiting);
});
it('dropoff respects readiness, and a late stop never blocks the rest of the route',()=>{
 for(const change of [f=>f.plan.stops[0].readyAt=now+1,f=>f.plan.stops[1].readyAt=f.plan.stops[1].deadline+1]){const f=fixture();change(f);deny(f);}
 for(const change of [f=>{f.plan.stops[0].readyAt=now-2;f.plan.stops[0].deadline=now-1;},f=>f.plan.stops[2].deadline=now+1]){const f=fixture();change(f);assert.equal(project(f).remainingPlan.stops.length,f.plan.stops.length-1);}
});
it('dropoff accepts exact shared-coordinate zero legs but never substitutes proximity for a road leg',()=>{
 const f=fixture();for(const s of f.plan.stops){s.lat=27;s.lng=31;}f.matrix.meters=f.plan.stops.map(()=>f.plan.stops.map(()=>0));f.matrix.seconds=structuredClone(f.matrix.meters);assert.equal(project(f).remainingPlan.meters,0);assert.equal(project(f).remainingPlan.seconds,0);f.plan.stops[1].lat+=.000001;deny(f);
});
it('dropoff output is deeply frozen and never aliases or mutates input stops, totals, matrices or road metadata',()=>{
 const f=fixture(),before=structuredClone(f),p=project(f);assert.deepEqual(f,before);assert.ok(Object.isFrozen(p)&&Object.isFrozen(p.remainingOrderIds)&&Object.isFrozen(p.remainingPlan)&&Object.isFrozen(p.remainingPlan.stops)&&p.remainingPlan.stops.every(Object.isFrozen)&&Object.isFrozen(p.remainingPlan.road)&&Object.isFrozen(p.remainingPlan.arrivals));
 assert.throws(()=>p.remainingPlan.stops.push(f.plan.stops[0]),TypeError);assert.throws(()=>{p.remainingPlan.stops[0].readyAt=0;},TypeError);f.plan.stops[1].lat=1;f.matrix.meters[0][1]=1;assert.notEqual(p.remainingPlan.stops[0].lat,1);assert.notEqual(p.remainingPlan.meters,1);
});
it('shared validation preserves the existing pickup output contract and its independent no-write markers',()=>{
 const f=onlyLast(),vendor=f.vendorOrders[0];vendor.status='READY';f.activeOrders[0].status='CONFIRMED';f.vendorOrderId=vendor.id;delete f.orderId;f.plan.stops.unshift(stop(vendor.id,vendor.orderId,'PICKUP',100,10,1,vendor.id));f.matrix=matrix(f.plan.stops);
 const p=projectPickupRouteProgress(f);assert.equal(p.projectedPickupKey,vendor.id);assert.equal(p.projectedCarriedWeightGrams,100);assert.equal(p.remainingPlan.stops.length,1);assert.equal(p.custodyWriteEnabled,false);assert.equal(p.physicalPickupRecorded,false);assert.deepEqual(Object.keys(p),['projectionOnly','custodyWriteEnabled','physicalPickupRecorded','financialMovement','projectedPickupKey','projectedCarriedWeightGrams','projectedCarriedVolumeCm3','remainingPlan']);
});
it('dropoff validates exact IDs, integer times/cargo/limits and prototype-shaped IDs without polluting arrivals',()=>{
 for(const change of [f=>f.orderId='',f=>f.now=NaN,f=>f.now=-1,f=>f.limits.maxWeightGrams=Infinity,f=>f.vendorOrders[0].weightGrams=.5,f=>f.plan.stops[0].lat=91,f=>f.plan.stops[0].lng=NaN,f=>f.plan.stops[0].readyAt=-1]){const f=fixture();change(f);deny(f);}
 const f=fixture();f.activeOrders[1].id='__proto__';for(const v of f.vendorOrders)if(v.orderId==='master-b')v.orderId='__proto__';for(const s of f.plan.stops)if(s.orderId==='master-b'){s.orderId='__proto__';if(s.kind==='DROPOFF')s.key='__proto__';}const p=project(f);assert.equal(typeof p.remainingPlan.arrivals.__proto__,'number');assert.equal(Object.getPrototypeOf(p.remainingPlan.arrivals),null);assert.equal({}.polluted,undefined);
});
