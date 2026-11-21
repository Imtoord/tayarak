import assert from 'node:assert/strict';
import { it } from 'node:test';
import { projectFunding, summarizeGoods, transferJournal, assertBalanced, compensatingLines } from '../dist/finance/funding.js';
const intent=(mode='RIDER_COD',vendorOrderId='vendor-a',expectedPiasters=10000)=>({orderId:'master-a',vendorOrderId,orderVersion:3,currency:'EGP',expectedPiasters,mode,isSandbox:true});
const fact=(flow,amountPiasters,id='transfer-a',vendorOrderId='vendor-a',extra={})=>({id,vendorOrderId,currency:'EGP',flow,amountPiasters,state:'VERIFIED',isSandbox:true,verification:{method:'AUDITED_FINANCE',reference:`event:${id}`},...extra});
const pending=(flow,amount,id='claim-a')=>fact(flow,amount,id,'vendor-a',{state:'CLAIMED',verification:undefined});
it('keeps default rider advances, customer reimbursement and delivery commission separate',()=>{
 const i=intent(),paid=fact('RIDER_TO_MERCHANT',10000);const s=projectFunding(i,[paid]);
 assert.equal(s.merchantDuePiasters,0);assert.equal(s.riderReimbursementDuePiasters,10000);assert.equal(s.customerCodGoodsDuePiasters,10000);assert.equal(s.platformGoodsLiabilityPiasters,0);assert.equal(s.goodsSettled,false);
 const done=projectFunding(i,[paid,fact('CUSTOMER_TO_RIDER',10000,'reimbursement')]);assert.equal(done.goodsSettled,true);assert.equal(done.customerCodGoodsDuePiasters,0);assert.equal(done.commissionPiasters,undefined);
});
it('customer-direct claims never eliminate the merchant shortfall or silently redirect rider cash',()=>{
 const i=intent('CUSTOMER_DIRECT');const claim=projectFunding(i,[pending('CUSTOMER_TO_MERCHANT',10000)]);
 assert.equal(claim.merchantDuePiasters,10000);assert.equal(claim.customerCodGoodsDuePiasters,0);assert.equal(claim.riderAdvanceRemainingPiasters,0);assert.equal(claim.hasUnverifiedClaims,true);assert.equal(claim.goodsSettled,false);
 assert.throws(()=>projectFunding(i,[fact('RIDER_TO_MERCHANT',10000)]));
 const partial=projectFunding(i,[fact('CUSTOMER_TO_MERCHANT',4000)]);assert.equal(partial.merchantDuePiasters,6000);assert.equal(partial.customerGoodsDuePiasters,6000);
 assert.equal(projectFunding(i,[fact('CUSTOMER_TO_MERCHANT',10000)]).goodsSettled,true);
});
it('platform collection is a liability until the actual intended merchant payout is verified',()=>{
 const i=intent('PLATFORM_MERCHANT'),collect=fact('CUSTOMER_TO_PLATFORM',10000);
 const held=projectFunding(i,[collect]);assert.equal(held.platformGoodsLiabilityPiasters,10000);assert.equal(held.merchantDuePiasters,10000);assert.equal(held.customerCodGoodsDuePiasters,0);assert.equal(held.riderAdvanceRemainingPiasters,0);
 assert.equal(projectFunding(i,[collect,fact('PLATFORM_TO_MERCHANT',10000,'payout')]).goodsSettled,true);
 assert.throws(()=>projectFunding(i,[fact('PLATFORM_TO_MERCHANT',10000)]));assert.throws(()=>projectFunding(i,[collect,fact('RIDER_TO_MERCHANT',10000,'duplicate-payer')]));
});
it('platform-funded rider reimbursement cannot be replaced by assumed COD or exceed verified advance/funding',()=>{
 const i=intent('PLATFORM_RIDER'),advance=fact('RIDER_TO_MERCHANT',10000),collect=fact('CUSTOMER_TO_PLATFORM',10000,'collection'),pay=fact('PLATFORM_TO_RIDER',10000,'rider-payout');
 assert.equal(projectFunding(i,[advance,collect]).riderReimbursementDuePiasters,10000);assert.equal(projectFunding(i,[advance,collect]).customerCodGoodsDuePiasters,0);
 assert.equal(projectFunding(i,[advance,collect,pay]).goodsSettled,true);
 for(const facts of [[pay],[collect,pay],[advance,pay],[advance,collect,fact('CUSTOMER_TO_RIDER',10000,'cod')]])assert.throws(()=>projectFunding(i,facts));
});
it('partial platform funds support only the covered payout and retain the exact remaining liability',()=>{
 const i=intent('PLATFORM_RIDER'),a=fact('RIDER_TO_MERCHANT',10000),c=fact('CUSTOMER_TO_PLATFORM',6000,'collect'),p=fact('PLATFORM_TO_RIDER',4000,'pay');
 const s=projectFunding(i,[a,c,p]);assert.equal(s.riderReimbursementDuePiasters,6000);assert.equal(s.platformGoodsLiabilityPiasters,2000);assert.equal(s.customerGoodsDuePiasters,4000);assert.equal(s.goodsSettled,false);
 assert.throws(()=>projectFunding(i,[a,c,fact('PLATFORM_TO_RIDER',6001,'overpay')]));
});
it('replays exact facts once and rejects changed IDs, reused verification, and overpayments',()=>{
 const i=intent('CUSTOMER_DIRECT'),a=fact('CUSTOMER_TO_MERCHANT',10000);
 assert.equal(projectFunding(i,[a,a]).merchantReceivedPiasters,10000);
 assert.throws(()=>projectFunding(i,[a,{...a,amountPiasters:1}]));
 assert.throws(()=>projectFunding(i,[a,{...a,id:'other',verification:{method:'SANDBOX_PROVIDER',reference:a.verification.reference}}]));
 assert.throws(()=>projectFunding(i,[a,fact('CUSTOMER_TO_MERCHANT',1,'overpayment')]));
});
it('screenshots, chat and unscoped merchant confirmation cannot verify platform money',()=>{
 for(const method of ['SCREENSHOT','CHAT','REFERENCE',undefined])assert.throws(()=>projectFunding(intent('CUSTOMER_DIRECT'),[fact('CUSTOMER_TO_MERCHANT',10000,'proof','vendor-a',{verification:{method,reference:'untrusted'}})]));
 assert.throws(()=>projectFunding(intent('PLATFORM_MERCHANT'),[fact('CUSTOMER_TO_PLATFORM',10000,'proof','vendor-a',{verification:{method:'AUDITED_MERCHANT',reference:'untrusted'}})]));
 assert.equal(projectFunding(intent('CUSTOMER_DIRECT'),[fact('CUSTOMER_TO_MERCHANT',10000,'merchant','vendor-a',{verification:{method:'AUDITED_MERCHANT',reference:'audited-receipt'}})]).goodsSettled,true);
});
it('rejected/pending payments have no financial effect; unresolved claims prevent a settled declaration',()=>{
 const i=intent('CUSTOMER_DIRECT'),paid=fact('CUSTOMER_TO_MERCHANT',10000);
 const rejected={...pending('CUSTOMER_TO_MERCHANT',1000),state:'REJECTED'};assert.equal(projectFunding(i,[paid,rejected]).goodsSettled,true);
 assert.equal(projectFunding(i,[paid,pending('CUSTOMER_TO_MERCHANT',1000)]).goodsSettled,false);
 assert.throws(()=>transferJournal(i,pending('CUSTOMER_TO_MERCHANT',1000)));
});
it('rejects foreign/currency/live facts, invalid versions, fractional and overflowing money',()=>{
 for(const value of [-1,1.5,NaN,Infinity,2147483648,Number.MAX_SAFE_INTEGER])assert.throws(()=>projectFunding(intent('RIDER_COD','vendor-a',value),[]));
 for(const change of [{currency:'USD'},{isSandbox:false},{orderVersion:-1},{mode:'UNKNOWN'},{vendorOrderId:''}])assert.throws(()=>projectFunding({...intent(),...change},[]));
 for(const change of [{currency:'USD'},{isSandbox:false},{vendorOrderId:'foreign'},{amountPiasters:0},{amountPiasters:0.5}])assert.throws(()=>projectFunding(intent(),[{...fact('RIDER_TO_MERCHANT',1),...change}]));
});
it('mixed vendors retain direct, rider and platform liabilities without double COD collection',()=>{
 const intents=[intent('CUSTOMER_DIRECT'),intent('RIDER_COD','vendor-b'),intent('PLATFORM_RIDER','vendor-c')];
 const facts=[fact('CUSTOMER_TO_MERCHANT',10000),fact('RIDER_TO_MERCHANT',10000,'advance-b','vendor-b'),fact('RIDER_TO_MERCHANT',10000,'advance-c','vendor-c'),fact('CUSTOMER_TO_PLATFORM',10000,'collect-c','vendor-c')];
 const s=summarizeGoods(intents,facts);assert.equal(s.customerCodGoodsDuePiasters,10000);assert.equal(s.riderReimbursementDuePiasters,20000);assert.equal(s.platformGoodsLiabilityPiasters,10000);assert.equal(s.goodsSettled,false);
 assert.equal(s.vendors[0].riderAdvanceRemainingPiasters,0);assert.equal(s.vendors[0].customerCodGoodsDuePiasters,0);
});
it('supports 30 vendors and rejects cross-master and reused funding references across vendors',()=>{
 const intents=Array.from({length:30},(_,n)=>intent('CUSTOMER_DIRECT',`v-${n}`)),facts=intents.map((i,n)=>fact('CUSTOMER_TO_MERCHANT',10000,`t-${n}`,i.vendorOrderId));
 const s=summarizeGoods(intents,facts);assert.equal(s.vendors.length,30);assert.equal(s.goodsSettled,true);assert.equal(s.customerCodGoodsDuePiasters,0);
 assert.throws(()=>summarizeGoods([...intents,{...intent('RIDER_COD','other'),orderId:'other-master'}],facts));assert.throws(()=>summarizeGoods([intents[0],intents[0]],[]));
 assert.throws(()=>summarizeGoods(intents,[facts[0],{...facts[1],verification:facts[0].verification}]));
 assert.throws(()=>summarizeGoods(intents,[fact('CUSTOMER_TO_MERCHANT',10000,'foreign','unrelated')]));
});
it('journals balance by book/vendor and never treat external rider or merchant cash as platform custody',()=>{
 const direct=intent('CUSTOMER_DIRECT'),a=fact('CUSTOMER_TO_MERCHANT',10000);const journal=transferJournal(direct,a);
 assertBalanced(journal.lines);assert.ok(journal.lines.every(line=>line.book==='EXTERNAL_MEMO'));assert.ok(!journal.lines.some(line=>/COMMISSION|REVENUE|PSP/.test(line.account)));
 assert.ok(Object.isFrozen(journal)&&Object.isFrozen(journal.lines)&&Object.isFrozen(journal.lines[0]));
 const i=intent('PLATFORM_RIDER'),advance=fact('RIDER_TO_MERCHANT',10000),collect=fact('CUSTOMER_TO_PLATFORM',10000,'collect'),pay=fact('PLATFORM_TO_RIDER',10000,'pay');
 const paid=transferJournal(i,pay,[advance,collect]);assert.equal(paid.lines.length,4);assertBalanced(paid.lines);assert.throws(()=>transferJournal(i,pay));
});
it('compensating entries preserve original journal and cannot turn cancellation into an actual refund',()=>{
 const original=transferJournal(intent('CUSTOMER_DIRECT'),fact('CUSTOMER_TO_MERCHANT',10000)).lines,copy=structuredClone(original),reverse=compensatingLines(original);
 assertBalanced(reverse);assert.deepEqual(original,copy);assert.ok(Object.isFrozen(reverse));assert.equal(reverse[0].side,'CREDIT');assert.equal(reverse[0].amountPiasters,10000);assertBalanced([...original,...reverse]);
});
it('balance checks reject cross-book/currency/vendor netting and invalid entry amounts',()=>{
 const lines=transferJournal(intent('CUSTOMER_DIRECT'),fact('CUSTOMER_TO_MERCHANT',10000)).lines;
 for(const change of [{book:'PLATFORM'},{vendorOrderId:'sibling'},{currency:'USD'},{amountPiasters:9999},{amountPiasters:-10000},{side:'UNKNOWN'}])assert.throws(()=>assertBalanced([lines[0],{...lines[1],...change}]));
 assert.throws(()=>assertBalanced([]));assert.throws(()=>assertBalanced([lines[0]]));
});

it('zero-priced goods need no fabricated transfer and do not settle a separate delivery fee',()=>{const s=projectFunding(intent('RIDER_COD','vendor-a',0),[]);assert.equal(s.goodsSettled,true);assert.equal(s.customerCodGoodsDuePiasters,0);assert.equal(s.deliveryFeeSettled,undefined);assert.throws(()=>transferJournal(intent('RIDER_COD','vendor-a',0),fact('RIDER_TO_MERCHANT',1)));});
