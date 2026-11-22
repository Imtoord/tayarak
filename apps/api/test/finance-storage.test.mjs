import 'reflect-metadata';
import '../dist/env.js';
import assert from 'node:assert/strict';
import { before, after, it } from 'node:test';
import { randomBytes, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { PrismaClient } from '@prisma/client';
import { transferJournal, compensatingLines } from '../dist/finance/funding.js';
const target=new URL(process.env.TEST_DATABASE_URL??'file:///');
if(!target.pathname.endsWith('_test')||target.pathname===new URL(process.env.DATABASE_URL??'file:///').pathname)throw new Error('Separate _test database required');
// Fresh schema is owned by this test only. No immutable rows/triggers in public
// are erased or disabled to clean fixtures; finally drops only this schema.
const normal=new URL(process.env.DATABASE_URL??'file:///');
if(!['127.0.0.1','localhost'].includes(target.hostname)||!['127.0.0.1','localhost'].includes(normal.hostname)||!normal.pathname.endsWith('_dev'))throw new Error('Local isolated _dev/_test databases required for storage guard tests');
const schema=`finance_storage_test_${randomBytes(12).toString('hex')}`;
assert.match(schema,/^finance_storage_test_[a-f0-9]{24}$/);
const admin=new PrismaClient({datasources:{db:{url:target.href}}});target.searchParams.set('schema',schema);
const db=new PrismaClient({datasources:{db:{url:target.href}}});let actor,region,branch,created=false;
before(async()=>{
 await admin.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);created=true;
 execFileSync(process.execPath,['scripts/prisma.mjs','--test','migrate','deploy'],{cwd:new URL('..',import.meta.url),env:{...process.env,TEST_DATABASE_URL:target.href},stdio:'pipe',windowsHide:true,timeout:90000});
 actor=await db.user.create({data:{phone:'+19950000000001',displayName:'Synthetic finance storage test',role:'FINANCE',passwordHash:'NO_LOGIN_SYNTHETIC_FIXTURE'}});
 region=await db.region.create({data:{slug:schema,name:'Synthetic finance schema'}});
 const vendor=await db.vendor.create({data:{name:'Synthetic merchant',category:'GROCERY',branches:{create:{regionId:region.id,label:'Synthetic branch',addressText:'Synthetic',latitude:30,longitude:31}}},include:{branches:true}});branch=vendor.branches[0];
},{timeout:120000});
after(async()=>{await db.$disconnect();assert.match(schema,/^finance_storage_test_[a-f0-9]{24}$/);if(created)await admin.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);await admin.$disconnect();},{timeout:30000});
async function order(isSandbox=true){return db.order.create({data:{customerId:actor.id,regionId:region.id,isSandbox,destinationText:'Synthetic finance fixture',destinationLat:30,destinationLng:31,productsTotalPiasters:10000,idempotencyKey:randomUUID(),vendorOrders:{create:{branchId:branch.id,itemTotalPiasters:10000}}},include:{vendorOrders:true}});}
async function context(mode='RIDER_COD'){
 const o=await order();const intent=await db.sandboxFundingIntent.create({data:{vendorOrderId:o.vendorOrders[0].id,orderVersion:o.version,expectedPiasters:10000,mode,createdById:actor.id}});
 return {intent,dto:{orderId:o.id,vendorOrderId:intent.vendorOrderId,orderVersion:intent.orderVersion,currency:'EGP',expectedPiasters:intent.expectedPiasters,mode,isSandbox:true}};
}
function data(c,flow,amountPiasters=10000,extra={}){return {id:randomUUID(),intentId:c.intent.id,flow,amountPiasters,verificationMethod:'AUDITED_FINANCE',verificationReference:randomUUID(),recordedById:actor.id,...extra};}
const fact=(c,t)=>({id:t.id,vendorOrderId:c.intent.vendorOrderId,currency:'EGP',flow:t.flow,amountPiasters:t.amountPiasters,state:'VERIFIED',isSandbox:true,verification:{method:t.verificationMethod,reference:t.verificationReference}});
async function post(c,flow,amount=10000,mutate=lines=>lines,extra={}){
 return db.$transaction(async tx=>{
  const prior=await tx.sandboxFundingTransfer.findMany({where:{intentId:c.intent.id},orderBy:{recordedAt:'asc'}});
  const t=await tx.sandboxFundingTransfer.create({data:data(c,flow,amount,extra)});
  const plan=transferJournal(c.dto,fact(c,t),prior.map(p=>fact(c,p)));
  const journal=await tx.sandboxFinancialJournal.create({data:{intentId:c.intent.id,transferId:t.id,lines:{create:mutate(plan.lines.map(({book,account,side,amountPiasters})=>({book,account,side,amountPiasters})))}}});
  return {transfer:t,journal};
 },{timeout:15000});
}
async function reverse(c,journal,mutate=lines=>lines){return db.$transaction(async tx=>{const original=await tx.sandboxFinancialLine.findMany({where:{journalId:journal.id}});return tx.sandboxFinancialJournal.create({data:{intentId:c.intent.id,reversalOfId:journal.id,lines:{create:mutate(compensatingLines(original.map(l=>({...l,currency:'EGP',vendorOrderId:c.intent.vendorOrderId}))).map(({book,account,side,amountPiasters})=>({book,account,side,amountPiasters})))}}});});}
it('commits all supported goods flows and balanced books atomically in a dedicated schema',async()=>{
 const a=await context();await post(a,'RIDER_TO_MERCHANT');await post(a,'CUSTOMER_TO_RIDER');
 const b=await context('CUSTOMER_DIRECT');await post(b,'CUSTOMER_TO_MERCHANT');
 const c=await context('PLATFORM_MERCHANT');await post(c,'CUSTOMER_TO_PLATFORM');await post(c,'PLATFORM_TO_MERCHANT');
 const d=await context('PLATFORM_RIDER');await post(d,'RIDER_TO_MERCHANT');await post(d,'CUSTOMER_TO_PLATFORM');await post(d,'PLATFORM_TO_RIDER');
 assert.equal(await db.sandboxFinancialJournal.count(),8);assert.equal(await db.sandboxFundingTransfer.count(),8);
});
it('rejects dev/live, stale/changed snapshots, foreign currencies and invalid modes',async()=>{
 const o=await order(false),good=await order(),base={vendorOrderId:good.vendorOrders[0].id,orderVersion:good.version,expectedPiasters:10000,mode:'RIDER_COD',createdById:actor.id};
 for(const change of [{vendorOrderId:o.vendorOrders[0].id},{expectedPiasters:9999},{orderVersion:1},{currency:'USD'},{isSandbox:false},{mode:'UNKNOWN'}])await assert.rejects(db.sandboxFundingIntent.create({data:{...base,...change}}));
 const dev=new PrismaClient({datasources:{db:{url:process.env.DATABASE_URL}}});try{await assert.rejects(dev.sandboxFundingIntent.create({data:base}),/Dedicated test database required/);}finally{await dev.$disconnect();}
});
it('cannot commit a verified fact without its journal or an empty header',async()=>{
 const c=await context('CUSTOMER_DIRECT');await assert.rejects(db.sandboxFundingTransfer.create({data:data(c,'CUSTOMER_TO_MERCHANT')}),/atomic journal/);
 await assert.rejects(post(c,'CUSTOMER_TO_MERCHANT',10000,()=>[]),/balance/);assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:c.intent.id}}),0);
});
it('rejects unbalanced, cross-book and balanced counterfeit accounts/amounts at commit',async()=>{
 const c=await context('CUSTOMER_DIRECT');
 for(const mutate of [lines=>[lines[0]],lines=>lines.map((l,n)=>n?{...l,book:'PLATFORM'}:l),lines=>lines.map(l=>({...l,account:'FAKE_REVENUE'})),lines=>lines.map(l=>({...l,amountPiasters:1}))])await assert.rejects(post(c,'CUSTOMER_TO_MERCHANT',10000,mutate));
 assert.equal(await db.sandboxFinancialJournal.count({where:{intentId:c.intent.id}}),0);assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:c.intent.id}}),0);
});
it('protects every committed financial row and prohibits late journal line additions',async()=>{
 const c=await context('CUSTOMER_DIRECT'),p=await post(c,'CUSTOMER_TO_MERCHANT'),line=await db.sandboxFinancialLine.findFirst({where:{journalId:p.journal.id}});
 for(const operation of [()=>db.sandboxFundingIntent.update({where:{id:c.intent.id},data:{mode:'RIDER_COD'}}),()=>db.sandboxFundingIntent.delete({where:{id:c.intent.id}}),()=>db.sandboxFundingTransfer.update({where:{id:p.transfer.id},data:{amountPiasters:1}}),()=>db.sandboxFundingTransfer.delete({where:{id:p.transfer.id}}),()=>db.sandboxFinancialJournal.update({where:{id:p.journal.id},data:{createdAt:new Date()}}),()=>db.sandboxFinancialJournal.delete({where:{id:p.journal.id}}),()=>db.sandboxFinancialLine.update({where:{id:line.id},data:{amountPiasters:1}}),()=>db.sandboxFinancialLine.delete({where:{id:line.id}})])await assert.rejects(operation(),/append only/);
 await assert.rejects(db.sandboxFinancialLine.create({data:{journalId:p.journal.id,book:'EXTERNAL_MEMO',account:'RIDER_ADVANCES',side:'DEBIT',amountPiasters:1}}),/immutable header/);
});
it('allows one exact compensation, rejects altered/double/nested reversals and preserves payment facts',async()=>{
 const c=await context('CUSTOMER_DIRECT'),p=await post(c,'CUSTOMER_TO_MERCHANT');
 await assert.rejects(reverse(c,p.journal,lines=>lines.map(l=>({...l,amountPiasters:1}))),/exactly compensate/);
 const reversed=await reverse(c,p.journal);await assert.rejects(reverse(c,p.journal));await assert.rejects(reverse(c,reversed),/Original journal/);
 assert.equal((await db.sandboxFundingTransfer.findUnique({where:{id:p.transfer.id}})).amountPiasters,10000);assert.equal(await db.sandboxFinancialJournal.count({where:{intentId:c.intent.id}}),2);
});
it('rejects unfunded payouts, reimbursement before advance, contradictory directions and screenshot verification',async()=>{
 const c=await context('PLATFORM_RIDER'),b=await context('CUSTOMER_DIRECT');
 for(const entry of [data(c,'PLATFORM_TO_RIDER'),data(c,'PLATFORM_TO_MERCHANT'),data(c,'CUSTOMER_TO_PLATFORM',10001),data(c,'CUSTOMER_TO_PLATFORM',10000,{verificationMethod:'AUDITED_MERCHANT'}),data(b,'RIDER_TO_MERCHANT'),data(b,'CUSTOMER_TO_MERCHANT',10000,{verificationMethod:'SCREENSHOT'})])await assert.rejects(db.sandboxFundingTransfer.create({data:entry}));
 await post(c,'CUSTOMER_TO_PLATFORM');await assert.rejects(db.sandboxFundingTransfer.create({data:data(c,'PLATFORM_TO_RIDER')}),/unfunded reimbursement/);
});
it('serializes competing funding limits and enforces global verification-reference uniqueness',async()=>{
 const c=await context('CUSTOMER_DIRECT');const race=await Promise.allSettled([post(c,'CUSTOMER_TO_MERCHANT',7000),post(c,'CUSTOMER_TO_MERCHANT',7000)]);assert.equal(race.filter(r=>r.status==='fulfilled').length,1);assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:c.intent.id}}),1);
 const a=await context('CUSTOMER_DIRECT'),b=await context('CUSTOMER_DIRECT'),ref=randomUUID();const duplicate=await Promise.allSettled([post(a,'CUSTOMER_TO_MERCHANT',10000,undefined,{verificationReference:ref}),post(b,'CUSTOMER_TO_MERCHANT',10000,undefined,{verificationReference:ref,verificationMethod:'SANDBOX_PROVIDER'})]);assert.equal(duplicate.filter(r=>r.status==='fulfilled').length,1);assert.equal(await db.sandboxFundingTransfer.count({where:{verificationReference:ref}}),1);
});
it('rejects cross-intent journal links and forged transaction ownership',async()=>{
 const a=await context('CUSTOMER_DIRECT'),b=await context('CUSTOMER_DIRECT'),p=await post(a,'CUSTOMER_TO_MERCHANT');
 await assert.rejects(db.sandboxFinancialJournal.create({data:{intentId:b.intent.id,transferId:p.transfer.id}}),/intent mismatch/);
 await assert.rejects(db.sandboxFinancialJournal.create({data:{intentId:a.intent.id,reversalOfId:p.journal.id,createdTransactionId:0n}}),/Current transaction/);
});

it('freezes compensated intents and serializes collection correction versus dependent payout',async()=>{
 const c=await context('CUSTOMER_DIRECT'),p=await post(c,'CUSTOMER_TO_MERCHANT',5000);await reverse(c,p.journal);await assert.rejects(post(c,'CUSTOMER_TO_MERCHANT',5000),/requires reconciliation/);
 const platform=await context('PLATFORM_MERCHANT'),collection=await post(platform,'CUSTOMER_TO_PLATFORM');
 const race=await Promise.allSettled([reverse(platform,collection.journal),post(platform,'PLATFORM_TO_MERCHANT')]);
 assert.equal(race.filter(r=>r.status==='fulfilled').length,1);
 const journals=await db.sandboxFinancialJournal.findMany({where:{intentId:platform.intent.id}});assert.equal(journals.length,2);
 if(race[0].status==='fulfilled')assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:platform.intent.id,flow:'PLATFORM_TO_MERCHANT'}}),0);
 else assert.match(race[0].reason.message,/Multi-transfer correction/);
});
