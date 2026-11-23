import assert from 'node:assert/strict';
import {it} from 'node:test';
import {projectPickupReadiness as project} from '../dist/finance/pickup-readiness.js';
const receipt=(mode='RIDER_COD',extra={})=>({id:'receipt-a',vendorOrderId:'vendor-a',currency:'EGP',amountPiasters:10000,flow:mode==='CUSTOMER_DIRECT'?'CUSTOMER_TO_MERCHANT':mode==='PLATFORM_MERCHANT'?'PLATFORM_TO_MERCHANT':'RIDER_TO_MERCHANT',source:mode==='PLATFORM_MERCHANT'?'OUTGOING_RECEIPT':'INCOMING_CONFIRMATION',riderId:['RIDER_COD','PLATFORM_RIDER'].includes(mode)?'rider-a':null,...extra});
const snapshot=(mode='RIDER_COD')=>({isSandbox:true,orderId:'master-a',orderStatus:'CONFIRMED',cancellationPending:false,assignment:{active:true,riderId:'rider-a',acceptedByRiderId:'rider-a',riderStatus:'ACTIVE',routeFrozen:false},branches:[{vendorOrderId:'vendor-a',status:'READY',goodsPiasters:10000,mode,consentRecorded:true,held:false,regulated:false,operational:true,receipts:[receipt(mode)]}]});
const branch=s=>project(s).branches[0];
it('recognizes all four funded merchant directions without authorizing custody or financial completion',()=>{
 for(const mode of ['RIDER_COD','CUSTOMER_DIRECT','PLATFORM_MERCHANT','PLATFORM_RIDER']){
  const result=project(snapshot(mode));assert.equal(result.branches[0].prerequisitesSatisfied,true);
  for(const k of ['pickupEnabled','physicalCustodyRecorded','financiallyComplete'])assert.equal(result[k],false);
  assert.equal(result.projectionOnly,true);
 }
});
it('consent or a pending claim cannot substitute for a canonical merchant receipt',()=>{
 const s=snapshot();s.branches[0].receipts=[];assert.equal(branch(s).merchantRemainingPiasters,10000);assert.deepEqual(branch(s).holds,['MERCHANT_PRINCIPAL_NOT_CONFIRMED']);
 for(const source of ['CLAIM','IMAGE','CHAT','AUDITED_FINANCE']){s.branches[0].receipts=[receipt('RIDER_COD',{source})];assert.throws(()=>project(s),RangeError);}
});
it('platform collection or Rider reimbursement cannot substitute for merchant payout',()=>{
 for(const mode of ['PLATFORM_MERCHANT','PLATFORM_RIDER'])for(const flow of ['CUSTOMER_TO_PLATFORM','PLATFORM_TO_RIDER','CUSTOMER_TO_RIDER']){
  const s=snapshot(mode);s.branches[0].receipts=[receipt(mode,{flow})];assert.throws(()=>project(s),RangeError);
 }
});
it('deduplicates exact canonical receipts, sums partial principal and rejects conflicts/overfunding',()=>{
 const s=snapshot();s.branches[0].receipts=[receipt('RIDER_COD',{amountPiasters:4000}),receipt('RIDER_COD',{amountPiasters:4000})];
 assert.equal(branch(s).merchantConfirmedPiasters,4000);assert.equal(branch(s).merchantRemainingPiasters,6000);
 s.branches[0].receipts.push(receipt('RIDER_COD',{id:'receipt-b',amountPiasters:6000}));assert.equal(branch(s).prerequisitesSatisfied,true);
 s.branches[0].receipts.push(receipt('RIDER_COD',{id:'receipt-c',amountPiasters:1}));assert.throws(()=>project(s),RangeError);
 s.branches[0].receipts=[receipt(),receipt('RIDER_COD',{amountPiasters:1})];assert.throws(()=>project(s),RangeError);
});
it('whole-master cancellation freezes every branch without erasing canonical payment history',()=>{
 for(const status of ['CONFIRMED','CANCELLATION_REQUESTED','CANCELLED','DISPUTED','DELIVERED']){
  const s=snapshot();s.orderStatus=status;s.cancellationPending=true;
  assert.equal(branch(s).prerequisitesSatisfied,false);assert.ok(branch(s).holds.includes('WHOLE_ORDER_FROZEN'));assert.equal(branch(s).merchantConfirmedPiasters,10000);
 }
});
it('requires active explicit accepted assignment while allowing inactive Rider to finish accepted work',()=>{
 const s=snapshot();s.assignment.riderStatus='INACTIVE';assert.equal(branch(s).prerequisitesSatisfied,true);
 s.assignment.active=false;assert.ok(branch(s).holds.includes('ASSIGNMENT_NOT_CURRENT_ACCEPTED'));
 s.assignment.active=true;s.assignment.acceptedByRiderId='rider-other';assert.equal(branch(s).prerequisitesSatisfied,false);
 s.assignment=null;assert.ok(branch(s).holds.includes('NO_ACCEPTED_ASSIGNMENT'));
});
it('holds changed original payer, frozen route, suspension and late financial conflicts',()=>{
 const s=snapshot();s.assignment.riderId='rider-b';s.assignment.acceptedByRiderId='rider-b';
 assert.ok(branch(s).holds.includes('ORIGINAL_PAYER_RIDER_MISMATCH'));
 s.assignment.routeFrozen=true;s.assignment.riderStatus='SUSPENDED';s.branches[0].held=true;
 const b=branch(s);for(const h of ['ROUTE_FROZEN','RIDER_SUSPENDED_REVIEW','FUNDING_REVIEW_HOLD'])assert.ok(b.holds.includes(h));assert.equal(b.merchantConfirmedPiasters,10000);
});
it('keeps zero-price goods consent, regulation and readiness guards',()=>{
 const s=snapshot();s.branches[0].goodsPiasters=0;s.branches[0].receipts=[];assert.equal(branch(s).prerequisitesSatisfied,true);
 s.branches[0].consentRecorded=false;s.branches[0].regulated=true;s.branches[0].status='PREPARING';
 for(const h of ['MISSING_FUNDING_CONSENT','REGULATED_GOODS_BLOCKED','VENDOR_NOT_READY'])assert.ok(branch(s).holds.includes(h));
});
it('never infers new physical pickup from delivered/returned/other historical states',()=>{
 for(const status of ['PENDING','ACCEPTED','PREPARING','PICKED_UP','RETURN_REQUESTED','RETURNED','CANCELLED','DISPUTED']){const s=snapshot();s.branches[0].status=status;assert.equal(branch(s).prerequisitesSatisfied,false);}
 for(const status of ['DRAFT','PENDING_CONFIRMATION','OUT_FOR_DELIVERY','DELIVERED']){const s=snapshot();s.orderStatus=status;assert.ok(branch(s).holds.includes('MASTER_NOT_PICKUP_OPEN'));}
});
it('keeps thirty mixed vendor branches independent without a vendor cap or cross-master freeze',()=>{
 const s=snapshot();s.branches=Array.from({length:30},(_,n)=>({...snapshot().branches[0],vendorOrderId:'vendor-'+n,receipts:[receipt('RIDER_COD',{id:'receipt-'+n,vendorOrderId:'vendor-'+n})]}));
 s.branches[7].held=true;const r=project(s);assert.equal(r.branches.length,30);assert.equal(r.branches.filter(b=>b.prerequisitesSatisfied).length,29);
 const unrelated=snapshot();unrelated.orderId='master-b';assert.equal(branch(unrelated).prerequisitesSatisfied,true);
 s.cancellationPending=true;assert.ok(project(s).branches.every(b=>!b.prerequisitesSatisfied));
});
it('rejects malformed scope, reused receipt identities, noninteger money and ambiguous facts',()=>{
 const cases=[s=>s.isSandbox=false,s=>s.orderStatus='UNKNOWN',s=>s.branches=[],s=>s.cancellationPending=undefined,s=>s.branches.push(s.branches[0]),s=>s.branches[0].held=undefined,s=>s.branches[0].mode='UNKNOWN',s=>s.branches[0].goodsPiasters=1.5,s=>s.branches[0].receipts[0].currency='USD',s=>s.branches[0].receipts[0].vendorOrderId='foreign',s=>s.branches[0].receipts[0].amountPiasters=0,s=>s.branches[0].receipts[0].amountPiasters=2147483648];
 for(const change of cases){const s=snapshot();change(s);assert.throws(()=>project(s),RangeError);}
 const s=snapshot();s.branches.push({...s.branches[0],vendorOrderId:'other',receipts:[receipt('RIDER_COD',{vendorOrderId:'other'})]});assert.throws(()=>project(s),RangeError);
});
it('does not mutate inputs and returns deep-frozen informational results',()=>{
 const s=snapshot(),before=JSON.stringify(s),r=project(s);assert.equal(JSON.stringify(s),before);
 assert.ok(Object.isFrozen(r));assert.ok(Object.isFrozen(r.branches));assert.ok(Object.isFrozen(r.branches[0]));assert.ok(Object.isFrozen(r.branches[0].holds));
 assert.throws(()=>r.branches[0].holds.push('changed'),TypeError);
});

it('holds inactive operational scope and missing historical acceptance explicitly',()=>{const s=snapshot();s.assignment.acceptedByRiderId=null;s.branches[0].operational=false;const b=branch(s);assert.ok(b.holds.includes('ASSIGNMENT_NOT_CURRENT_ACCEPTED'));assert.ok(b.holds.includes('OPERATIONAL_SCOPE_UNAVAILABLE'));});
