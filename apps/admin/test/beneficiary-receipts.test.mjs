import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ApiError } from '../src/app/web-session.mjs';
import { BeneficiaryReceiptBook, beneficiaryAttempt } from '../src/app/beneficiary-receipts.mjs';
const time='2026-11-22T06:00:00.000Z';
const row=(extra={})=>({id:'attempt_1',flow:'PLATFORM_TO_MERCHANT',currency:'EGP',amountPiasters:1250,beneficiaryLabel:'محل تجريبي',merchantLabel:'محل تجريبي • فرع',state:'PROVIDER_CONFIRMED',version:4,createdAt:time,acknowledgedAt:null,acknowledgedByBeneficiary:false,canAcknowledge:true,isSandbox:true,verifiedFunds:false,financialPosting:false,...extra});
const page=(items=[row()],nextBefore=null)=>({items,nextBefore,isSandbox:true,verifiedFunds:false,financialPosting:false});
const ack=(id='attempt_1')=>({id,acknowledgedByBeneficiary:true,acknowledgedAt:time,isSandbox:true,verifiedFunds:false,financialPosting:false});
const session=request=>({actor:{id:'merchant_1',role:'MERCHANT'},request});

test('posted sandbox history requires a completed immutable beneficiary receipt and cannot acknowledge again',async()=>{
 const done=row({state:'EXECUTED',version:5,acknowledgedByBeneficiary:true,acknowledgedAt:time,canAcknowledge:false});assert.equal(beneficiaryAttempt(done).state,'EXECUTED');
 for(const change of [{version:4},{acknowledgedByBeneficiary:false,acknowledgedAt:null},{canAcknowledge:true},{financialPosting:true},{verifiedFunds:true}])assert.throws(()=>beneficiaryAttempt({...done,...change}),e=>e.status===502);
 let writes=0;const book=new BeneficiaryReceiptBook(session(async(_path,options)=>{if(options)writes++;return page([done]);}),'vendor_1');await book.load();await assert.rejects(book.acknowledge('attempt_1',true),e=>e.status===409);assert.equal(writes,0);assert.equal(book.pending,null);
});
test('beneficiary receipt requires consent and retries only the frozen uncertain command with no fabricated payment result',async()=>{
 let posts=0,saved;const api=session(async(path,options)=>{if(!options)return page([row(posts>1?{acknowledgedByBeneficiary:true,acknowledgedAt:time,canAcknowledge:false}:{})]);assert.equal(path,'finance/beneficiary/attempts/attempt_1/acknowledgement');posts++;if(posts===1){saved={...options,body:{...options.body}};throw new ApiError(0,'Synthetic disconnect');}assert.deepEqual(options,saved);return ack();});
 const book=new BeneficiaryReceiptBook(api,'vendor_1',()=> 'synthetic_retry_key');await book.load();await assert.rejects(book.acknowledge('attempt_1',false),e=>e.status===409);assert.equal(posts,0);
 await assert.rejects(book.acknowledge('attempt_1',true),e=>e.status===0);assert.equal(book.items.length,0);assert.equal(book.pending.key,'synthetic_retry_key');assert.deepEqual(book.pending.body,{expectedVersion:4,amountPiasters:1250,acknowledge:true});assert.throws(()=>{book.pending.body.amountPiasters=1;},TypeError);
 await assert.rejects(book.load(),e=>e.status===409);assert(book.pending);await book.retry();assert.equal(posts,2);assert.equal(book.pending,null);assert.equal(book.items[0].acknowledgedByBeneficiary,true);assert.equal(book.items[0].canAcknowledge,false);
});
test('receipt role loss and definitive failures erase private amounts and the pending command',async()=>{
 for(const status of [400,401,403,404,409,429,503]){const api=session(async(_path,options)=>{if(options)throw new ApiError(status,'Synthetic denial');return page();});const book=new BeneficiaryReceiptBook(api,'vendor_1',()=> 'synthetic_denial_key');await book.load();await assert.rejects(book.acknowledge('attempt_1',true),e=>e.status===status);assert.deepEqual(book.items,[]);assert.equal(book.pending,null);}
 let calls=0;const api=session(async()=>{calls++;return page();}),book=new BeneficiaryReceiptBook(api,'vendor_1');await book.load();api.actor={id:'other_merchant',role:'MERCHANT'};await assert.rejects(book.acknowledge('attempt_1',true),e=>e.status===401);assert.equal(calls,1);assert.deepEqual(book.items,[]);assert.equal(book.pending,null);
});
test('receipt metadata rejects live/foreign/malformed money and inconsistent acknowledgement states before display',async()=>{
 for(const extra of [{isSandbox:false},{verifiedFunds:true},{financialPosting:true},{currency:'USD'},{flow:'PLATFORM_TO_RIDER'},{amountPiasters:1.5},{amountPiasters:0},{amountPiasters:2147483648},{version:0},{state:'EXECUTED'},{createdAt:'invalid'},{beneficiaryLabel:''},{acknowledgedByBeneficiary:true},{state:'OUTCOME_UNKNOWN',canAcknowledge:true}])assert.throws(()=>beneficiaryAttempt(row(extra)),e=>e.status===502);
 const parsed=beneficiaryAttempt(row({rawEvidence:'private fixture',actorId:'private_actor'}));assert(!JSON.stringify(parsed).includes('private'));
 let valid=true;const book=new BeneficiaryReceiptBook(session(async()=>valid?page():page([row({currency:'USD'})])),'vendor_1');await book.load();valid=false;await assert.rejects(book.load(),e=>e.status===502);assert.deepEqual(book.items,[]);
});
test('receipt pages keep the authorized VendorOrder target and reject duplicates or oversized pages',async()=>{
 const paths=[];let duplicate=false;const api=session(async path=>{paths.push(path);return path.includes('&before=')?page([row({id:duplicate?'attempt_1':'attempt_2',canAcknowledge:false,state:'OUTCOME_UNKNOWN'})]):page([row()],'attempt_1');});const book=new BeneficiaryReceiptBook(api,'vendor_1');await book.load();await book.load(true);assert.equal(book.items.length,2);assert.deepEqual(paths,['finance/beneficiary/attempts?vendorOrderId=vendor_1','finance/beneficiary/attempts?vendorOrderId=vendor_1&before=attempt_1']);
 await book.load();duplicate=true;await assert.rejects(book.load(true),e=>e.status===502);assert.deepEqual(book.items,[]);
 const oversized=new BeneficiaryReceiptBook(session(async()=>page(Array.from({length:21},(_,n)=>row({id:'attempt_'+n})))),'vendor_1');await assert.rejects(oversized.load(),e=>e.status===502);assert.deepEqual(oversized.items,[]);
});
test('an in-flight receipt read cannot revive private amounts after target disposal or actor change',async()=>{
 for(const changeActor of [false,true]){let release;const waiting=new Promise(r=>{release=r;}),api=session(()=>waiting),book=new BeneficiaryReceiptBook(api,'vendor_1'),pending=book.load();const denied=assert.rejects(pending,e=>e.status===401);if(changeActor)api.actor={id:'other_actor',role:'MERCHANT'};else book.clear();release(page());await denied;assert.deepEqual(book.items,[]);assert.equal(book.pending,null);}
});
test('a malformed success response remains uncertain and cannot be relabeled as completed payout',async()=>{
 let valid=false;const api=session(async(_path,options)=>options?{...ack(),financialPosting:!valid}:page()),book=new BeneficiaryReceiptBook(api,'vendor_1',()=> 'synthetic_protocol_key');await book.load();await assert.rejects(book.acknowledge('attempt_1',true),e=>e.status===502);assert.equal(book.items.length,0);assert.equal(book.pending.key,'synthetic_protocol_key');valid=true;await book.retry();assert.equal(book.pending,null);
});
