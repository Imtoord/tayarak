import assert from 'node:assert/strict';
import {it} from 'node:test';
import {projectSandboxCustody as project,assessSandboxCustodyAppend as assess} from '../dist/finance/custody.js';
const binding=()=>({orderId:'order-a',vendorOrderId:'vendor-a',merchantBranchId:'branch-a',riderId:'rider-a',riderUserId:'user-rider',assignmentId:'assignment-a',acceptedAt:'2026-11-23T10:00:00.000Z'});
const declared=()=>({id:'declaration-a',version:1,kind:'MERCHANT_DECLARED',actorId:'user-merchant',actorRole:'MERCHANT',occurredAt:'2026-11-23T10:01:00.000Z',declarationId:null,binding:binding()});
const acknowledged=()=>({id:'ack-a',version:2,kind:'RIDER_ACKNOWLEDGED',actorId:'user-rider',actorRole:'RIDER',occurredAt:'2026-11-23T10:02:00.000Z',declarationId:'declaration-a',binding:binding()});
const current=version=>({binding:binding(),expectedVersion:version,wholeOrderFrozen:false,routeFrozen:false,pickupPrerequisitesSatisfied:true,nextPlannedPickupMatches:true});
it('requires independent merchant declaration before original Rider acknowledges the exact branch',()=>{
 assert.equal(project(binding(),[]).phase,'EMPTY');const d=project(binding(),[declared()]);assert.equal(d.phase,'DECLARED');assert.equal(d.reportedCustodian,'UNKNOWN');
 const a=project(binding(),[declared(),acknowledged()]);assert.equal(a.phase,'ACKNOWLEDGED');assert.equal(a.reportedCustodian,'RIDER');assert.equal(a.version,2);
 for(const k of ['custodyWriteEnabled','verifiedPayment','refundGranted','financiallyComplete'])assert.equal(a[k],false);
});
it('rejects acknowledgement without declaration or with a different declaration reference',()=>{
 assert.throws(()=>project(binding(),[acknowledged()]),RangeError);assert.throws(()=>project(binding(),[declared(),{...acknowledged(),declarationId:'other'}]),RangeError);
});
it('rejects self-confirmation, role substitution and another Rider user',()=>{
 for(const change of [{actorId:'user-rider'},{actorRole:'RIDER'}])assert.throws(()=>project(binding(),[{...declared(),...change}]),RangeError);
 for(const change of [{actorId:'user-merchant'},{actorId:'other-rider'},{actorRole:'MERCHANT'}])assert.throws(()=>project(binding(),[declared(),{...acknowledged(),...change}]),RangeError);
});
it('binds immutable order/vendor/branch/Rider/user/assignment/acceptance without cross-order aggregation',()=>{
 for(const k of Object.keys(binding())){const b=binding();b[k]=k==='acceptedAt'?'2026-11-23T09:00:00.000Z':'foreign';assert.throws(()=>project(binding(),[{...declared(),binding:b}]),RangeError);}
});
it('replays exact event identities once and rejects changed identities or replacement declarations',()=>{
 const d=declared(),a=acknowledged();assert.equal(project(binding(),[d,d,a,a]).version,2);
 assert.throws(()=>project(binding(),[d,{...d,actorId:'changed'}]),RangeError);assert.throws(()=>project(binding(),[d,{...d,id:'replacement',version:2}]),RangeError);
});
it('rejects gaps, reordered events and any new handover after acknowledgement',()=>{
 for(const events of [[{...declared(),version:2}],[acknowledged(),declared()],[declared(),acknowledged(),{...declared(),id:'new',version:3}]])assert.throws(()=>project(binding(),events),RangeError);
});
it('requires canonical UTC times at/after acceptance in nondecreasing event order',()=>{
 for(const time of ['2026-11-23T12:00:00+02:00','invalid','2026-11-23T10:01:00Z','2026-11-23T09:59:59.999Z'])assert.throws(()=>project(binding(),[{...declared(),occurredAt:time}]),RangeError);
 assert.throws(()=>project(binding(),[declared(),{...acknowledged(),occurredAt:'2026-11-23T10:00:30.000Z'}]),RangeError);
 assert.equal(project(binding(),[declared(),{...acknowledged(),occurredAt:declared().occurredAt}]).version,2);
});
it('freezes future appends under cancellation/route/funding/stop holds while preserving reported custody',()=>{
 for(const [k,v] of [['wholeOrderFrozen',true],['routeFrozen',true],['pickupPrerequisitesSatisfied',false],['nextPlannedPickupMatches',false]]){const c=current(1);c[k]=v;assert.equal(assess(binding(),[declared()],c).prerequisitesSatisfied,false);}
 const c=current(2);c.wholeOrderFrozen=true;const r=assess(binding(),[declared(),acknowledged()],c);assert.equal(r.reportedCustodian,'RIDER');assert.ok(r.holds.includes('WHOLE_ORDER_FROZEN'));assert.ok(r.holds.includes('ALREADY_ACKNOWLEDGED'));assert.equal(r.refundGranted,false);
});
it('requires explicit current binding/version/predicates and never turns an assessment into write authority',()=>{
 assert.equal(assess(binding(),[],current(0)).nextKind,'MERCHANT_DECLARED');assert.equal(assess(binding(),[declared()],current(1)).nextKind,'RIDER_ACKNOWLEDGED');assert.equal(assess(binding(),[],current(0)).custodyWriteEnabled,false);
 const c=current(0);c.binding={...binding(),riderId:'replacement'};assert.throws(()=>assess(binding(),[],c),RangeError);assert.throws(()=>assess(binding(),[],current(1)),RangeError);
 c.binding=binding();c.routeFrozen=undefined;assert.throws(()=>assess(binding(),[],c),RangeError);
});
it('preserves independent custody projections for thirty vendors with no store cap',()=>{
 const states=Array.from({length:30},(_,n)=>{const b={...binding(),vendorOrderId:'vendor-'+n,merchantBranchId:'branch-'+n};return project(b,[{...declared(),binding:b},{...acknowledged(),binding:b}]);});assert.equal(states.length,30);assert.ok(states.every(s=>s.phase==='ACKNOWLEDGED'));
});
it('keeps input history unchanged and returns frozen results/holds',()=>{
 const events=[declared()],before=JSON.stringify(events),r=assess(binding(),events,current(1));assert.equal(JSON.stringify(events),before);assert.ok(Object.isFrozen(r));assert.ok(Object.isFrozen(r.holds));assert.throws(()=>r.holds.push('changed'),TypeError);
});
