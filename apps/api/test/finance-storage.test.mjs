import { grantSessionRole } from '../scripts/owned-finance-schema.mjs';
import 'reflect-metadata';
import '../dist/env.js';
import assert from 'node:assert/strict';
import { before, after, it } from 'node:test';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { PrismaClient } from '@prisma/client';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '../dist/app.module.js';
import { PrismaService } from '../dist/database/prisma.service.js';
import { hashToken } from '../dist/identity/password.js';
import { riderReservedCash, sandboxRiderGoodsPaid } from '../dist/finance/rider-cash.js';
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
const db=new PrismaClient({datasources:{db:{url:target.href}}});let actor,customer,region,branch,created=false,app,base;const tokens=new Map();const oldEnv={SANDBOX_PICKUP_READS_ENABLED:process.env.SANDBOX_PICKUP_READS_ENABLED,DATABASE_URL:process.env.DATABASE_URL,NODE_ENV:process.env.NODE_ENV,FINANCE_SANDBOX_ENABLED:process.env.FINANCE_SANDBOX_ENABLED,FINANCE_SANDBOX_WRITES_ENABLED:process.env.FINANCE_SANDBOX_WRITES_ENABLED,FINANCE_SANDBOX_MOCK_PROVIDER_ENABLED:process.env.FINANCE_SANDBOX_MOCK_PROVIDER_ENABLED,FINANCE_SANDBOX_MOCK_HMAC_KEY:process.env.FINANCE_SANDBOX_MOCK_HMAC_KEY,FINANCE_SANDBOX_OUTGOING_ENABLED:process.env.FINANCE_SANDBOX_OUTGOING_ENABLED};
before(async()=>{
 await admin.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);created=true;
 execFileSync(process.execPath,['scripts/prisma.mjs','--test','migrate','deploy'],{cwd:new URL('..',import.meta.url),env:{...process.env,TEST_DATABASE_URL:target.href},stdio:'pipe',windowsHide:true,timeout:90000});
 await grantSessionRole(admin,schema); // the API's deployment rights when DB_SESSION_ROLE is set
 actor=await db.user.create({data:{phone:'+19950000000001',displayName:'Synthetic finance storage test',role:'FINANCE',passwordHash:'NO_LOGIN_SYNTHETIC_FIXTURE'}});
 customer=await db.user.create({data:{phone:'+19950000000002',displayName:'Synthetic funding consent customer',role:'CUSTOMER',passwordHash:'NO_LOGIN_SYNTHETIC_FIXTURE'}});
 region=await db.region.create({data:{slug:schema,name:'Synthetic finance schema'}});
 const vendor=await db.vendor.create({data:{name:'Synthetic merchant',category:'GROCERY',branches:{create:{regionId:region.id,label:'Synthetic branch',addressText:'Synthetic',latitude:30,longitude:31}}},include:{branches:true}});branch=vendor.branches[0];
 await db.regionMembership.create({data:{userId:actor.id,regionId:region.id}});
 process.env.DATABASE_URL=target.href;process.env.NODE_ENV='test';process.env.FINANCE_SANDBOX_ENABLED='true';process.env.FINANCE_SANDBOX_WRITES_ENABLED='true';process.env.FINANCE_SANDBOX_MOCK_PROVIDER_ENABLED='true';process.env.FINANCE_SANDBOX_MOCK_HMAC_KEY=randomBytes(32).toString('hex');process.env.FINANCE_SANDBOX_OUTGOING_ENABLED='true';
 app=await NestFactory.create(AppModule,{logger:false});await app.listen(0,'127.0.0.1');base=await app.getUrl();
},{timeout:120000});
after(async()=>{if(app)await app.close();for(const [key,value]of Object.entries(oldEnv)){if(value===undefined)delete process.env[key];else process.env[key]=value;}await db.$disconnect();assert.match(schema,/^finance_storage_test_[a-f0-9]{24}$/);if(created)await admin.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);await admin.$disconnect();},{timeout:30000});
async function order(isSandbox=true){return db.order.create({data:{customerId:customer.id,regionId:region.id,status:'PENDING_CONFIRMATION',isSandbox,destinationText:'Synthetic finance fixture',destinationLat:30,destinationLng:31,productsTotalPiasters:10000,idempotencyKey:randomUUID(),vendorOrders:{create:{branchId:branch.id,itemTotalPiasters:10000}}},include:{vendorOrders:true}});}
async function context(mode='RIDER_COD',extra={}){
 const o=await order();const intent=await db.sandboxFundingIntent.create({data:{vendorOrderId:o.vendorOrders[0].id,orderVersion:o.version,expectedPiasters:10000,mode,createdById:actor.id,...extra}});
 await db.sandboxFundingConsent.create({data:{intentId:intent.id,customerId:customer.id,merchantBranchId:branch.id,rail:({RIDER_COD:'CASH_ON_DELIVERY',CUSTOMER_DIRECT:'SANDBOX_MANUAL',PLATFORM_MERCHANT:'SANDBOX_PSP',PLATFORM_RIDER:'SANDBOX_PSP'})[mode],termsVersion:'SANDBOX_GOODS_V1'}});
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
 const dev=new PrismaClient({datasources:{db:{url:normal.href}}});try{await assert.rejects(dev.sandboxFundingIntent.create({data:base}),/Dedicated test database required/);}finally{await dev.$disconnect();}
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

async function tokenFor(user){if(tokens.has(user.id))return tokens.get(user.id);const token=randomBytes(32).toString('base64url');await db.authSession.create({data:{mfaAt:new Date(),userId:user.id,tokenHash:hashToken(token),expiresAt:new Date(Date.now()+3600000)}});tokens.set(user.id,token);return token;}
async function api(user,path,method='GET',body,key=randomUUID()){const response=await fetch(base+'/api'+path,{method,signal:AbortSignal.timeout(15000),headers:{...(user?{Authorization:`Bearer ${await tokenFor(user)}`}:{ }),'Content-Type':'application/json','Idempotency-Key':key},...(body===undefined?{}:{body:JSON.stringify(body)})});return {status:response.status,cache:response.headers.get('cache-control'),body:await response.json()};}
async function viewer(role,regionId){return db.user.create({data:{phone:'+1995'+String(BigInt('0x'+randomBytes(5).toString('hex'))).padStart(13,'0').slice(-10),displayName:'Synthetic scoped finance viewer',role,passwordHash:'NO_LOGIN_SYNTHETIC_FIXTURE',...(regionId?{regions:{create:{regionId}}}:{})}});}
it('serves scoped finance projections with bounded stable pages and private metadata excluded',async()=>{
 const expected=new Set(),createdAt=new Date();for(let n=0;n<26;n++)expected.add((await context('CUSTOMER_DIRECT',{createdAt})).intent.id);
 const root='/finance/arrangements?regionId='+region.id;let url=root,seen=new Set(),pages=0;
 while(url){const result=await api(actor,url);assert.equal(result.status,200);assert.equal(result.cache,'no-store');assert.ok(result.body.items.length<=20);for(const row of result.body.items){assert.ok(!seen.has(row.id));seen.add(row.id);assert.equal(row.financiallyComplete,false);assert.equal(row.feeSettlement,'NOT_IMPLEMENTED');assert.equal(row.regionId,region.id);}assert.ok(!/verificationReference|passwordHash|destinationText|createdTransactionId|recordedById|phone/.test(JSON.stringify(result.body)));url=result.body.nextBefore?root+'&before='+encodeURIComponent(result.body.nextBefore):null;assert.ok(++pages<10);}
 assert.ok(pages>=2);assert.ok([...expected].every(id=>seen.has(id)));
 assert.equal((await api(actor,root+'&before=missing')).status,404);assert.equal((await api(actor,root+'&before=')).status,400);
});
it('loads paginated exact journals and marks compensated goods held without declaring a refund or financial completion',async()=>{
 const c=await context('CUSTOMER_DIRECT');for(let n=0;n<25;n++)await post(c,'CUSTOMER_TO_MERCHANT',1);
 const first=await api(actor,'/finance/arrangements/'+c.intent.id);assert.equal(first.status,200);assert.equal(first.body.journals.length,20);assert.equal(first.body.intent.transferCount,25);assert.equal(first.body.intent.merchantDuePiasters,9975);assert.ok(first.body.nextBefore);
 const older=await api(actor,'/finance/arrangements/'+c.intent.id+'?before='+first.body.nextBefore);assert.equal(older.status,200);assert.equal(older.body.journals.length,5);assert.equal(older.body.nextBefore,null);assert.equal(new Set([...first.body.journals,...older.body.journals].map(j=>j.id)).size,25);
 const held=await context('CUSTOMER_DIRECT'),paid=await post(held,'CUSTOMER_TO_MERCHANT');await reverse(held,paid.journal);
 const view=await api(actor,'/finance/arrangements/'+held.intent.id);assert.equal(view.status,200);assert.equal(view.body.intent.reconciliationHold,true);assert.equal(view.body.intent.goodsSettled,false);assert.equal(view.body.intent.projectionBasis,'HELD_UNRECONCILED');assert.equal(view.body.intent.platformGoodsLiabilityPiasters,null);assert.equal(view.body.intent.customerCodGoodsDuePiasters,null);assert.equal(view.body.intent.financiallyComplete,false);assert.equal(view.body.journals.length,2);assert.ok(!JSON.stringify(view.body).includes(paid.transfer.verificationReference));
 assert.equal((await api(actor,'/finance/arrangements/'+c.intent.id+'?before='+view.body.journals[0].id)).status,404);
});
it('enforces current role/region/account and production/test gates on finance reads',async()=>{
 const c=await context(),foreign=await db.region.create({data:{slug:'foreign-'+randomUUID(),name:'Synthetic foreign finance region'}});
 const other=await viewer('FINANCE',foreign.id),global=await viewer('SUPER_ADMIN'),scoped=await viewer('ADMIN',region.id),noGrant=await viewer('ADMIN');
 const list='/finance/arrangements?regionId='+region.id,detail='/finance/arrangements/'+c.intent.id;
 assert.equal((await api(null,list)).status,401);
 for(const role of ['CUSTOMER','MERCHANT','RIDER','SUPPORT']){const user=await viewer(role,region.id);assert.equal((await api(user,list)).status,403);assert.equal((await api(user,detail)).status,403);}
 for(const user of [other,noGrant]){assert.equal((await api(user,list)).status,404);assert.equal((await api(user,detail)).status,404);}
 assert.equal((await api(global,detail)).status,200);assert.equal((await api(scoped,list)).status,200);
 await db.regionMembership.delete({where:{userId_regionId:{userId:actor.id,regionId:region.id}}});try{assert.equal((await api(actor,list)).status,404);assert.equal((await api(actor,detail)).status,404);}finally{await db.regionMembership.create({data:{userId:actor.id,regionId:region.id}});}
 await db.user.update({where:{id:actor.id},data:{role:'SUPPORT'}});try{assert.equal((await api(actor,list)).status,403);}finally{await db.user.update({where:{id:actor.id},data:{role:'FINANCE'}});}
 await db.user.update({where:{id:actor.id},data:{isActive:false}});try{assert.equal((await api(actor,detail)).status,401);}finally{await db.user.update({where:{id:actor.id},data:{isActive:true}});}
 process.env.FINANCE_SANDBOX_ENABLED='false';try{assert.equal((await api(actor,list)).status,503);}finally{process.env.FINANCE_SANDBOX_ENABLED='true';}
 process.env.NODE_ENV='production';try{assert.equal((await api(actor,detail)).status,503);}finally{process.env.NODE_ENV='test';}
 process.env.DATABASE_URL=normal.href;try{assert.equal((await api(actor,detail)).status,503);}finally{process.env.DATABASE_URL=target.href;}
});

it('rechecks finance grant after a consistent financial snapshot and never publishes revoked balances',{timeout:30000},async()=>{
 const c=await context('CUSTOMER_DIRECT'),service=app.get(PrismaService),original=service.$transaction.bind(service);let release,entered;
 const arrived=new Promise(resolve=>{entered=resolve;}),waiting=new Promise(resolve=>{release=resolve;});
 service.$transaction=async(...args)=>{const value=await original(...args);entered();await waiting;return value;};
 try{const pending=api(actor,'/finance/arrangements/'+c.intent.id);await arrived;await db.regionMembership.delete({where:{userId_regionId:{userId:actor.id,regionId:region.id}}});release();const result=await pending;assert.equal(result.status,404);assert.equal(result.body.intent,undefined);}
 finally{release();service.$transaction=original;await db.regionMembership.upsert({where:{userId_regionId:{userId:actor.id,regionId:region.id}},create:{userId:actor.id,regionId:region.id},update:{}});}
});

const proposal=(o,mode='RIDER_COD',amount=10000)=>({mode,rail:({RIDER_COD:'CASH_ON_DELIVERY',CUSTOMER_DIRECT:'SANDBOX_MANUAL',PLATFORM_MERCHANT:'SANDBOX_PSP',PLATFORM_RIDER:'SANDBOX_PSP'})[mode],expectedOrderVersion:o.version,expectedGoodsPiasters:amount,termsVersion:'SANDBOX_GOODS_V1',consent:true});
it('atomically records only the owning customer consent, replays it without funds and exposes exact terms/snapshot',async()=>{
 const o=await order(),id=o.vendorOrders[0].id,path='/vendor-orders/'+id+'/funding-arrangement',body=proposal(o),key=randomUUID();
 const before=await api(customer,path);assert.equal(before.status,200);assert.equal(before.body.intent,null);assert.equal(before.body.options.length,4);assert.equal(before.body.merchant.id,branch.id);assert.equal(before.body.options.find(o=>o.mode==='CUSTOMER_DIRECT').customerGoodsPayee,'MERCHANT');assert.equal(before.body.options.find(o=>o.mode==='PLATFORM_RIDER').riderReimbursedBy,'PLATFORM');assert.equal(before.body.snapshot.goodsPiasters,10000);
 const result=await api(customer,path,'POST',body,key);assert.equal(result.status,201);assert.equal(result.body.status,'CONSENT_RECORDED');assert.equal(result.body.verifiedFunds,false);assert.equal(result.body.transfersEnabled,false);assert.equal(result.body.consent.termsVersion,'SANDBOX_GOODS_V1');
 const replay=await api(customer,path,'POST',body,key);assert.equal(replay.status,201);assert.deepEqual(replay.body,result.body);assert.equal((await api(customer,path,'POST',body)).status,409);assert.equal((await api(customer,path,'POST',{...body,mode:'CUSTOMER_DIRECT',rail:'SANDBOX_MANUAL'},key)).status,409);
 assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:result.body.id}}),0);assert.equal(await db.sandboxFinancialJournal.count({where:{intentId:result.body.id}}),0);assert.equal(await db.auditLog.count({where:{entityId:result.body.id,action:'SANDBOX_FUNDING_CONSENT_RECORDED'}}),1);
 const saved=await api(customer,path);assert.equal(saved.body.intent.id,result.body.id);assert.equal(saved.cache,'no-store');assert.ok(!/customerId|merchantBranchId|verificationReference|phone/.test(JSON.stringify(saved.body)));
 assert.equal((await api(customer,'/orders/'+o.id+'/cancellation-requests','POST',{reason:'Synthetic cancellation after consent'})).status,201);assert.equal((await api(customer,path,'POST',body,key)).status,201);
});
it('rejects invalid consent/rails/versions, foreign actors, cancellation and sandbox write gates',async()=>{
 const o=await order(),path='/vendor-orders/'+o.vendorOrders[0].id+'/funding-arrangement',body=proposal(o),other=await viewer('CUSTOMER');
 assert.equal((await api(null,path,'POST',body)).status,401);assert.equal((await api(other,path,'POST',body)).status,404);assert.equal((await api(other,path)).status,404);
 for(const user of [actor,await viewer('SUPER_ADMIN'),await viewer('MERCHANT',region.id),await viewer('RIDER')]){assert.equal((await api(user,path,'POST',body)).status,403);assert.equal((await api(user,path)).status,403);}
 for(const patch of [{consent:false},{termsVersion:'UNREVIEWED'},{rail:'BANK_TRANSFER'},{mode:'UNKNOWN'},{expectedOrderVersion:-1},{distance:1}])assert.equal((await api(customer,path,'POST',{...body,...patch})).status,400);
 for(const patch of [{expectedGoodsPiasters:1},{expectedOrderVersion:o.version+1}])assert.equal((await api(customer,path,'POST',{...body,...patch})).status,409);
 process.env.FINANCE_SANDBOX_WRITES_ENABLED='false';try{assert.equal((await api(customer,path,'POST',body)).status,503);assert.equal((await api(customer,path)).status,200);}finally{process.env.FINANCE_SANDBOX_WRITES_ENABLED='true';}
 await db.cancellationRequest.create({data:{orderId:o.id,reason:'Synthetic pre-consent cancellation',requestedById:customer.id,idempotencyKey:randomUUID()}});assert.equal((await api(customer,path,'POST',body)).status,409);assert.equal(await db.sandboxFundingIntent.count({where:{vendorOrderId:o.vendorOrders[0].id}}),0);
});
it('requires immutable current-customer consent before verified facts and rejects consent rewrites',async()=>{
 const o=await order(),intent=await db.sandboxFundingIntent.create({data:{vendorOrderId:o.vendorOrders[0].id,mode:'CUSTOMER_DIRECT',orderVersion:o.version,expectedPiasters:10000,createdById:actor.id}}),c={intent};
 await assert.rejects(db.sandboxFundingTransfer.create({data:data(c,'CUSTOMER_TO_MERCHANT')}),/consent required/);
 const base={intentId:intent.id,customerId:customer.id,merchantBranchId:branch.id,rail:'SANDBOX_MANUAL',termsVersion:'SANDBOX_GOODS_V1'};
 for(const patch of [{customerId:actor.id},{merchantBranchId:'foreign'},{rail:'CASH_ON_DELIVERY'},{termsVersion:'WRONG'}])await assert.rejects(db.sandboxFundingConsent.create({data:{...base,...patch}}));
 const consent=await db.sandboxFundingConsent.create({data:{...base,acceptedAt:new Date('2099-01-01T00:00:00Z')}});assert.notEqual(consent.acceptedAt.getUTCFullYear(),2099);
 await assert.rejects(db.sandboxFundingConsent.update({where:{intentId:intent.id},data:{rail:'CASH_ON_DELIVERY'}}),/append only/);await assert.rejects(db.sandboxFundingConsent.delete({where:{intentId:intent.id}}),/append only/);
});
it('preserves unlimited mixed-vendor consent and serializes simultaneous proposals without duplicate arrangements',async()=>{
 const branches=[];for(let n=0;n<30;n++)branches.push(await db.vendorBranch.create({data:{vendorId:branch.vendorId,regionId:region.id,label:'Synthetic consent branch',addressText:'Synthetic',latitude:30,longitude:31}}));
 const o=await db.order.create({data:{customerId:customer.id,regionId:region.id,isSandbox:true,status:'PENDING_CONFIRMATION',destinationText:'Synthetic',destinationLat:30,destinationLng:31,productsTotalPiasters:3000,idempotencyKey:randomUUID(),vendorOrders:{create:branches.map(b=>({branchId:b.id,itemTotalPiasters:100}))}},include:{vendorOrders:true}});
 const modes=['RIDER_COD','CUSTOMER_DIRECT','PLATFORM_MERCHANT','PLATFORM_RIDER'];for(let n=0;n<30;n++){const r=await api(customer,'/vendor-orders/'+o.vendorOrders[n].id+'/funding-arrangement','POST',proposal(o,modes[n%4],100));assert.equal(r.status,201,JSON.stringify(r.body));}
 // Abuse protection is per actor/intent, not a hidden ten-vendor cap.
 const intents=await db.sandboxFundingIntent.findMany({where:{vendorOrder:{orderId:o.id}}});
 for(const intent of intents.filter(i=>i.mode!=='RIDER_COD')){const flow=intent.mode==='CUSTOMER_DIRECT'?'CUSTOMER_TO_MERCHANT':'CUSTOMER_TO_PLATFORM';assert.equal((await api(customer,'/finance/arrangements/'+intent.id+'/claims','POST',{flow,amountPiasters:100,evidenceToken:'sandbox_'+randomUUID()})).status,201);}
 assert.equal(await db.sandboxFundingIntent.count({where:{vendorOrder:{orderId:o.id}}}),30);assert.equal(await db.sandboxFundingTransfer.count({where:{intent:{vendorOrder:{orderId:o.id}}}}),0);
 const next=await order(),path='/vendor-orders/'+next.vendorOrders[0].id+'/funding-arrangement',body=proposal(next);const result=await Promise.all([api(customer,path,'POST',body),api(customer,path,'POST',body)]);assert.deepEqual(result.map(r=>r.status).sort(),[201,409]);
});

it('refuses funding changes after assignment or merchant payout and keeps cancellation history intact',async()=>{
 const riderUser=await viewer('RIDER'),rider=await db.rider.create({data:{userId:riderUser.id,regionId:region.id,vehicleType:'MOTORCYCLE',status:'ACTIVE'}});
 const assigned=await order(),paid=await order();await db.dispatchRoute.create({data:{riderId:rider.id,plan:{synthetic:true},assignments:{create:{orderId:assigned.id}}}});
 await db.merchantPayment.create({data:{vendorOrderId:paid.vendorOrders[0].id,riderId:rider.id,amountPiasters:10000,status:'PAID',paidAt:new Date(),idempotencyKey:randomUUID()}});
 for(const o of [assigned,paid]){const r=await api(customer,'/vendor-orders/'+o.vendorOrders[0].id+'/funding-arrangement','POST',proposal(o,'CUSTOMER_DIRECT'));assert.equal(r.status,409);assert.equal(await db.sandboxFundingIntent.count({where:{vendorOrderId:o.vendorOrders[0].id}}),0);}
 const cancelled=await order();await db.order.update({where:{id:cancelled.id},data:{status:'CANCELLED'}});assert.equal((await api(customer,'/vendor-orders/'+cancelled.vendorOrders[0].id+'/funding-arrangement','POST',proposal(cancelled))).status,409);
});

const claimBody=(flow='CUSTOMER_TO_MERCHANT',amountPiasters=1000)=>({flow,amountPiasters,evidenceToken:'sandbox_'+randomUUID()});
it('records payer claims without monetary effect, strips private evidence and replays exact commands',async()=>{
 const c=await context('CUSTOMER_DIRECT'),url='/finance/arrangements/'+c.intent.id+'/claims',body=claimBody(),key=randomUUID();
 const first=await api(customer,url,'POST',body,key);assert.equal(first.status,201,JSON.stringify(first.body));assert.equal(first.body.state,'SUBMITTED');assert.equal(typeof first.body.createdAtCairo,'string');assert.equal(first.body.verifiedFunds,false);
 assert.deepEqual((await api(customer,url,'POST',body,key)).body,first.body);assert.equal((await api(customer,url,'POST',body)).status,409);
 const list=await api(customer,url);assert.equal(list.status,200);assert.equal(list.cache,'no-store');assert.equal(list.body.items.length,1);assert.ok(!/evidence|submittedById|payerUserId|riderId|merchantBranchId/.test(JSON.stringify(list.body)));
 const other=await viewer('CUSTOMER');assert.equal((await api(other,url)).status,404);assert.equal((await api(actor,url,'POST',claimBody())).status,403);
 assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:c.intent.id}}),0);assert.equal(await db.sandboxFinancialJournal.count({where:{intentId:c.intent.id}}),0);
 const view=await api(actor,'/finance/arrangements/'+c.intent.id);assert.equal(view.body.intent.openClaimCount,1);assert.equal(view.body.intent.merchantDuePiasters,10000);assert.equal(view.body.intent.goodsSettled,false);
 await post(c,'CUSTOMER_TO_MERCHANT');const paidView=await api(actor,'/finance/arrangements/'+c.intent.id);assert.equal(paidView.body.intent.merchantDuePiasters,0);assert.equal(paidView.body.intent.goodsSettled,false);
 assert.equal((await api(customer,'/finance/claims/'+first.body.id+'/review','POST',{expectedVersion:1,state:'WITHDRAWN'})).status,201);assert.equal((await api(actor,'/finance/arrangements/'+c.intent.id)).body.intent.goodsSettled,true);
});
it('serializes versioned claim review, forbids verification and preserves immutable events',async()=>{
 const c=await context('CUSTOMER_DIRECT'),claim=(await api(customer,'/finance/arrangements/'+c.intent.id+'/claims','POST',claimBody())).body,url='/finance/claims/'+claim.id+'/review';
 assert.equal((await api(actor,url,'POST',{expectedVersion:1,state:'VERIFIED'})).status,409);assert.equal((await api(customer,url,'POST',{expectedVersion:1,state:'REJECTED'})).status,403);
 const race=await Promise.all(['REJECTED','VERIFICATION_PENDING'].map(state=>api(actor,url,'POST',{expectedVersion:1,state})));assert.deepEqual(race.map(r=>r.status).sort(),[201,409]);
 const state=(await db.sandboxFundingClaimEvent.findFirst({where:{claimId:claim.id},orderBy:{version:'desc'}}));
 if(state.state==='VERIFICATION_PENDING')assert.equal((await api(customer,url,'POST',{expectedVersion:2,state:'WITHDRAWN'})).status,201);
 await assert.rejects(db.sandboxFundingClaim.update({where:{id:claim.id},data:{amountPiasters:2}}),/append only/);await assert.rejects(db.sandboxFundingClaimEvent.deleteMany({where:{claimId:claim.id}}),/append only/);
 assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:c.intent.id}}),0);
});
it('binds rider cash claims to accepted assignment and limits merchant access to incoming branch funds',async()=>{
 const c=await context('RIDER_COD'),o=await db.vendorOrder.findUnique({where:{id:c.intent.vendorOrderId}}),rUser=await viewer('RIDER'),stranger=await viewer('RIDER'),r=await db.rider.create({data:{userId:rUser.id,regionId:region.id,vehicleType:'MOTORCYCLE',status:'ACTIVE'}});
 const url='/finance/arrangements/'+c.intent.id+'/claims';assert.equal((await api(rUser,url,'POST',claimBody('RIDER_TO_MERCHANT'))).status,404);
 await db.dispatchRoute.create({data:{riderId:r.id,plan:{synthetic:true},assignments:{create:{orderId:o.orderId}}}});
 const posted=await api(rUser,url,'POST',claimBody('RIDER_TO_MERCHANT'));assert.equal(posted.status,201);assert.equal((await api(stranger,url)).status,404);assert.equal((await api(customer,url,'POST',claimBody('CUSTOMER_TO_RIDER'))).status,201);
 const merchant=await viewer('MERCHANT');await db.branchMembership.create({data:{userId:merchant.id,branchId:branch.id}});const m=await api(merchant,url);assert.equal(m.status,200);assert.equal(m.body.items.length,1);const alias='/vendor-orders/'+c.intent.vendorOrderId+'/funding-claims';const aliased=await api(merchant,alias);assert.equal(aliased.status,200);assert.deepEqual(aliased.body,m.body);assert.equal((await api(stranger,alias)).status,404);assert.equal(m.body.items[0].flow,'RIDER_TO_MERCHANT');
 await db.branchMembership.deleteMany({where:{userId:merchant.id}});assert.equal((await api(merchant,url)).status,404);assert.equal((await api(merchant,alias)).status,404);
 await db.dispatchAssignment.update({where:{orderId:o.orderId},data:{active:false}});assert.equal((await api(rUser,url)).status,404);assert.equal((await api(customer,url,'POST',claimBody('CUSTOMER_TO_RIDER'))).status,409);
});
it('blocks missing consent, foreign payer/direction and atomic-state bypass at the database',async()=>{
 const c=await context('CUSTOMER_DIRECT'),base={intentId:c.intent.id,submittedById:customer.id,payerUserId:customer.id,merchantBranchId:branch.id,flow:'CUSTOMER_TO_MERCHANT',amountPiasters:100,evidenceDigest:'a'.repeat(64)};
 await assert.rejects(db.sandboxFundingClaim.create({data:base}),/Atomic claim state/);
 for(const patch of [{payerUserId:actor.id},{flow:'PLATFORM_TO_MERCHANT'},{amountPiasters:10001},{riderId:'unrelated'},{evidenceDigest:'raw-bank-reference'}])await assert.rejects(db.sandboxFundingClaim.create({data:{...base,...patch,events:{create:{version:1,state:'SUBMITTED',actorId:customer.id}}}}));
 const o=await order(),draft=await db.sandboxFundingIntent.create({data:{vendorOrderId:o.vendorOrders[0].id,orderVersion:o.version,expectedPiasters:10000,mode:'CUSTOMER_DIRECT',createdById:customer.id}});assert.equal((await api(customer,'/finance/arrangements/'+draft.id+'/claims','POST',claimBody())).status,404);
});

it('paginates claim metadata without sibling cursors and enforces actor rate/gate limits without blocking replay',async()=>{
 const c=await context('CUSTOMER_DIRECT');for(let n=0;n<25;n++)await db.sandboxFundingClaim.create({data:{intentId:c.intent.id,submittedById:customer.id,payerUserId:customer.id,merchantBranchId:branch.id,flow:'CUSTOMER_TO_MERCHANT',amountPiasters:1,evidenceDigest:randomBytes(32).toString('hex'),events:{create:{version:1,state:'SUBMITTED',actorId:customer.id}}}});
 const url='/finance/arrangements/'+c.intent.id+'/claims',first=await api(customer,url),second=await api(customer,url+'?before='+first.body.nextBefore);assert.equal(first.body.items.length,20);assert.equal(second.body.items.length,5);assert.equal(new Set([...first.body.items,...second.body.items].map(c=>c.id)).size,25);
 const other=await viewer('CUSTOMER'),o=await db.order.create({data:{customerId:other.id,regionId:region.id,isSandbox:true,status:'PENDING_CONFIRMATION',destinationText:'Synthetic',destinationLat:30,destinationLng:31,productsTotalPiasters:10000,idempotencyKey:randomUUID(),vendorOrders:{create:{branchId:branch.id,itemTotalPiasters:10000}}},include:{vendorOrders:true}});
 const proposed=await api(other,'/vendor-orders/'+o.vendorOrders[0].id+'/funding-arrangement','POST',proposal(o,'CUSTOMER_DIRECT'));assert.equal(proposed.status,201);const target='/finance/arrangements/'+proposed.body.id+'/claims',body=claimBody(),key=randomUUID();
 assert.equal((await api(other,target,'POST',body,key)).status,201);for(let n=1;n<10;n++)assert.equal((await api(other,target,'POST',claimBody())).status,201);assert.equal((await api(other,target,'POST',claimBody())).status,429);assert.equal((await api(other,target,'POST',body,key)).status,201);
 assert.equal((await api(other,target+'?before='+first.body.items[0].id)).status,404);
 process.env.FINANCE_SANDBOX_WRITES_ENABLED='false';try{assert.equal((await api(other,target,'POST',claimBody())).status,503);assert.equal((await api(other,target)).status,200);}finally{process.env.FINANCE_SANDBOX_WRITES_ENABLED='true';}
});

it('pages only current accepted rider funding and fences revocation after the snapshot',{timeout:30000},async()=>{
 const user=await viewer('RIDER'),other=await viewer('RIDER'),rider=await db.rider.create({data:{userId:user.id,regionId:region.id,vehicleType:'MOTORCYCLE'}});await db.rider.create({data:{userId:other.id,regionId:region.id,vehicleType:'MOTORCYCLE'}});
 const list='/finance/rider/arrangements';assert.equal((await api(user,list)).status,200);assert.equal((await api(user,list)).body.items.length,0);assert.equal((await api(customer,list)).status,403);
 const ids=Array.from({length:21},()=>randomUUID());await db.vendorBranch.createMany({data:ids.map(id=>({id,vendorId:branch.vendorId,regionId:region.id,label:'Synthetic rider funding branch',addressText:'Synthetic',latitude:30,longitude:31}))});
 const o=await db.order.create({data:{customerId:customer.id,regionId:region.id,isSandbox:true,status:'PENDING_CONFIRMATION',destinationText:'Synthetic',destinationLat:30,destinationLng:31,productsTotalPiasters:2100,idempotencyKey:randomUUID(),vendorOrders:{create:ids.map(branchId=>({branchId,itemTotalPiasters:100}))}},include:{vendorOrders:true}});
 for(const v of o.vendorOrders)await db.sandboxFundingIntent.create({data:{vendorOrderId:v.id,orderVersion:o.version,expectedPiasters:100,mode:'RIDER_COD',createdById:customer.id,consent:{create:{customerId:customer.id,merchantBranchId:v.branchId,rail:'CASH_ON_DELIVERY',termsVersion:'SANDBOX_GOODS_V1'}}}});
 await db.dispatchRoute.create({data:{riderId:rider.id,plan:{synthetic:true},assignments:{create:{orderId:o.id}}}});
 const first=await api(user,list);assert.equal(first.status,200);assert.equal(first.cache,'no-store');assert.equal(first.body.items.length,20);assert.equal(first.body.paymentInstructions,false);assert.ok(!/destination|latitude|longitude|customerId|riderId|evidence/.test(JSON.stringify(first.body)));
 const second=await api(user,list+'?before='+first.body.nextBefore);assert.equal(second.body.items.length,1);assert.equal(new Set([...first.body.items,...second.body.items].map(i=>i.id)).size,21);
 assert.equal((await api(other,list)).body.items.length,0);assert.equal((await api(other,list+'?before='+first.body.nextBefore)).status,404);
 const intent=first.body.items[0];const claim=(await api(user,'/finance/arrangements/'+intent.id+'/claims','POST',claimBody('RIDER_TO_MERCHANT',100))).body;assert.equal(claim.canWithdraw,true);assert.equal((await api(customer,'/finance/arrangements/'+intent.id+'/claims')).body.items[0].canWithdraw,false);
 const service=app.get(PrismaService),original=service.$transaction.bind(service);let release,entered;const arrived=new Promise(resolve=>{entered=resolve;}),waiting=new Promise(resolve=>{release=resolve;});service.$transaction=async(...args)=>{const value=await original(...args);entered();await waiting;return value;};
 try{const pending=api(user,list);await arrived;await db.dispatchAssignment.update({where:{orderId:o.id},data:{active:false}});release();const denied=await pending;assert.equal(denied.status,404);assert.equal(denied.body.items,undefined);}finally{release();service.$transaction=original;}
 assert.equal((await api(user,list)).body.items.length,0);assert.equal((await api(user,'/finance/arrangements/'+intent.id+'/claims')).status,404);
});

it('prevents financial consent retargeting through mutable parent identities while preserving cancellation',async()=>{
 const c=await context('CUSTOMER_DIRECT'),vendor=await db.vendorOrder.findUnique({where:{id:c.intent.vendorOrderId}}),other=await viewer('CUSTOMER'),branch2=await db.vendorBranch.create({data:{vendorId:branch.vendorId,regionId:region.id,label:'Synthetic alternative',addressText:'Synthetic',latitude:30,longitude:31}});
 for(const data of [{branchId:branch2.id},{itemTotalPiasters:1}])await assert.rejects(db.vendorOrder.update({where:{id:vendor.id},data}),/identity\/snapshot is immutable/);
 for(const data of [{customerId:other.id},{isSandbox:false}])await assert.rejects(db.order.update({where:{id:vendor.orderId},data}),/order identity is immutable/);
 const cancel=await api(customer,'/orders/'+vendor.orderId+'/cancellation-requests','POST',{reason:'Synthetic cancellation with protected identities'});assert.equal(cancel.status,201);assert.equal((await db.sandboxFundingConsent.findUnique({where:{intentId:c.intent.id}})).customerId,customer.id);
});

async function directFixture(amount=10000){
 const c=await context('CUSTOMER_DIRECT'),merchant=await viewer('MERCHANT');await db.branchMembership.create({data:{userId:merchant.id,branchId:branch.id}});
 const submitted=await api(customer,'/finance/arrangements/'+c.intent.id+'/claims','POST',claimBody('CUSTOMER_TO_MERCHANT',amount));assert.equal(submitted.status,201);return {...c,claim:submitted.body,merchant};
}
const ackBody=f=>({expectedVersion:f.claim.version,amountPiasters:f.claim.amountPiasters,acknowledge:true});
const ackPath=f=>'/finance/claims/'+f.claim.id+'/acknowledgement';
const confirmPath=f=>'/finance/claims/'+f.claim.id+'/sandbox-confirmation';
function signed(f,extra={}){
 const event={version:1,provider:'TAYARAK_SIGNED_MOCK_V1',eventId:'sandbox_event_'+randomBytes(12).toString('hex'),intentId:f.intent.id,claimId:f.claim.id,purpose:'GOODS_PRINCIPAL',flow:'CUSTOMER_TO_MERCHANT',amountPiasters:f.claim.amountPiasters,currency:'EGP',payerKind:'CUSTOMER',payerId:customer.id,payeeKind:'MERCHANT_BRANCH',payeeId:branch.id,outcome:'CONFIRMED',occurredAt:new Date().toISOString(),isSandbox:true,...extra};
 const eventBody=JSON.stringify(event),signature='v1='+createHmac('sha256',Buffer.from(process.env.FINANCE_SANDBOX_MOCK_HMAC_KEY,'hex')).update(eventBody).digest('hex');return {expectedVersion:f.claim.version,eventBody,signature};
}
it('requires independent exact merchant acknowledgement and atomically confirms signed direct goods once',async()=>{
 const f=await directFixture(),body=signed(f);assert.equal((await api(actor,confirmPath(f),'POST',body)).status,409);
 for(const user of [customer,actor,await viewer('RIDER')])assert.equal((await api(user,ackPath(f),'POST',ackBody(f))).status,403);
 const stranger=await viewer('MERCHANT');assert.equal((await api(stranger,ackPath(f),'POST',ackBody(f))).status,404);
 for(const [extra,status] of [[{acknowledge:false},400],[{amountPiasters:1},409],[{expectedVersion:2},409]])assert.equal((await api(f.merchant,ackPath(f),'POST',{...ackBody(f),...extra})).status,status);
 const key=randomUUID(),ack=await api(f.merchant,ackPath(f),'POST',ackBody(f),key);assert.equal(ack.status,201,JSON.stringify(ack.body));assert.equal(ack.body.verifiedFunds,false);assert.deepEqual((await api(f.merchant,ackPath(f),'POST',ackBody(f),key)).body,ack.body);
 assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:f.intent.id}}),0);
 const result=await api(actor,confirmPath(f),'POST',body);assert.equal(result.status,201,JSON.stringify(result.body));assert.equal(result.body.state,'CONFIRMED');assert.equal(result.body.verifiedFunds,true);assert.equal(result.cache,'no-store');
 const replay=await api(actor,confirmPath(f),'POST',body);assert.deepEqual(replay.body,result.body);
 assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:f.intent.id}}),1);assert.equal(await db.sandboxFinancialJournal.count({where:{intentId:f.intent.id}}),1);
 const view=(await api(actor,'/finance/arrangements/'+f.intent.id)).body.intent;assert.equal(view.goodsSettled,true);assert.equal(view.openClaimCount,0);assert.equal(view.financiallyComplete,false);assert.equal(view.merchantDuePiasters,0);
 const listed=(await api(customer,'/finance/arrangements/'+f.intent.id+'/claims')).body.items[0];assert.equal(listed.canWithdraw,false);assert.equal(listed.verifiedFunds,true);assert(!/actorId|payloadDigest|eventId|payerUserId/.test(JSON.stringify(listed)));
 assert.equal((await api(customer,'/finance/claims/'+f.claim.id+'/review','POST',{expectedVersion:2,state:'WITHDRAWN'})).status,409);
 // A cancellation request remains available after confirmed goods; no refund is invented.
 const vendor=await db.vendorOrder.findUnique({where:{id:f.intent.vendorOrderId}});assert.equal((await api(customer,'/orders/'+vendor.orderId+'/cancellation-requests','POST',{reason:'Synthetic after confirmation'})).status,201);
 assert.deepEqual((await api(actor,confirmPath(f),'POST',body)).body,result.body);assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:f.intent.id}}),1);
});
it('denies altered signed identities/amounts, fake signatures, foreign finance and wrong collection payees',async()=>{
 const f=await directFixture();assert.equal((await api(f.merchant,ackPath(f),'POST',ackBody(f))).status,201);
 for(const extra of [{payerId:'another-customer'},{payeeId:'another-branch'},{intentId:'another-intent'},{claimId:'another-claim'},{amountPiasters:9999}])assert.equal((await api(actor,confirmPath(f),'POST',signed(f,extra))).status,409);
 const bad=signed(f);bad.signature='v1'+'0'.repeat(64);assert.equal((await api(actor,confirmPath(f),'POST',bad)).status,400);
 for(const user of [customer,f.merchant,await viewer('SUPPORT')])assert.equal((await api(user,confirmPath(f),'POST',signed(f))).status,403);
 assert.equal((await api(await viewer('FINANCE'),confirmPath(f),'POST',signed(f))).status,404);
 const unsupported=await context('PLATFORM_MERCHANT'),u={...unsupported,merchant:f.merchant,claim:(await api(customer,'/finance/arrangements/'+unsupported.intent.id+'/claims','POST',claimBody('CUSTOMER_TO_PLATFORM',1000))).body};
 assert.equal((await api(f.merchant,ackPath(u),'POST',ackBody(u))).status,403);assert.equal((await api(actor,confirmPath(u),'POST',signed(u))).status,409);
 assert.equal(await db.sandboxFundingConfirmation.count({where:{claimId:f.claim.id}}),0);
});
it('fences revoked merchant authority, cancellation, withdrawal and correction before new confirmation',async()=>{
 for(const change of ['grant','cancel','withdraw','hold']){
  const f=await directFixture(1000);assert.equal((await api(f.merchant,ackPath(f),'POST',ackBody(f))).status,201);
  if(change==='grant')await db.branchMembership.delete({where:{userId_branchId:{userId:f.merchant.id,branchId:branch.id}}});
  if(change==='cancel'){const v=await db.vendorOrder.findUnique({where:{id:f.intent.vendorOrderId}});assert.equal((await api(customer,'/orders/'+v.orderId+'/cancellation-requests','POST',{reason:'Synthetic before confirmation'})).status,201);}
  if(change==='withdraw')assert.equal((await api(customer,'/finance/claims/'+f.claim.id+'/review','POST',{expectedVersion:1,state:'WITHDRAWN'})).status,201);
  if(change==='hold'){const prior=await post(f,'CUSTOMER_TO_MERCHANT',1000);await reverse(f,prior.journal);}
  assert.equal((await api(actor,confirmPath(f),'POST',signed(f))).status,409,change);assert.equal(await db.sandboxFundingConfirmation.count({where:{claimId:f.claim.id}}),0);
 }
});
it('serializes confirmation versus withdrawal and competing partial claims without overfunding',async()=>{
 const f=await directFixture();await api(f.merchant,ackPath(f),'POST',ackBody(f));
 const race=await Promise.all([api(actor,confirmPath(f),'POST',signed(f)),api(customer,'/finance/claims/'+f.claim.id+'/review','POST',{expectedVersion:1,state:'WITHDRAWN'})]);assert.deepEqual(race.map(r=>r.status).sort(),[201,409]);
 const base=await directFixture(7000),second=(await api(customer,'/finance/arrangements/'+base.intent.id+'/claims','POST',claimBody('CUSTOMER_TO_MERCHANT',7000))).body,b={...base,claim:second};
 await api(base.merchant,ackPath(base),'POST',ackBody(base));await api(base.merchant,ackPath(b),'POST',ackBody(b));
 const results=await Promise.all([api(actor,confirmPath(base),'POST',signed(base)),api(actor,confirmPath(b),'POST',signed(b))]);assert.deepEqual(results.map(r=>r.status).sort(),[201,409]);assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:base.intent.id}}),1);assert.equal(await db.sandboxFundingConfirmation.count({where:{claim:{intentId:base.intent.id}}}),1);
});
it('protects acknowledgement/confirmation rows and rejects orphan confirmed events or reused provider events',async()=>{
 const f=await directFixture();await api(f.merchant,ackPath(f),'POST',ackBody(f));await assert.rejects(db.sandboxFundingAcknowledgement.delete({where:{claimId:f.claim.id}}),/append only/);
 await assert.rejects(db.sandboxFundingClaimEvent.create({data:{claimId:f.claim.id,version:2,state:'CONFIRMED',actorId:actor.id}}),/Atomic confirmation receipt/);
 const body=signed(f),confirmed=await api(actor,confirmPath(f),'POST',body);assert.equal(confirmed.status,201,JSON.stringify(confirmed.body));await assert.rejects(db.sandboxFundingConfirmation.update({where:{claimId:f.claim.id},data:{payloadDigest:'0'.repeat(64)}}),/append only/);
 const g=await directFixture();await api(g.merchant,ackPath(g),'POST',ackBody(g));assert.equal((await api(actor,confirmPath(g),'POST',signed(g,{eventId:JSON.parse(body.eventBody).eventId}))).status,409);
 assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:g.intent.id}}),0);
});

it('requires atomic receipt/event/journal linkage and current independent merchant even for raw DB writes',async()=>{
 const f=await directFixture();
 await assert.rejects(db.sandboxFundingAcknowledgement.create({data:{claimId:f.claim.id,actorId:customer.id,claimVersion:1}}),/Independent current (merchant|payee)/);
 await api(f.merchant,ackPath(f),'POST',ackBody(f));
 const eventId='sandbox_event_'+randomBytes(12).toString('hex');
 await assert.rejects(db.$transaction(async tx=>{
  const t=await tx.sandboxFundingTransfer.create({data:data(f,'CUSTOMER_TO_MERCHANT',10000,{verificationMethod:'SANDBOX_PROVIDER',verificationReference:'mock:'+eventId})});
  const plan=transferJournal(f.dto,fact(f,t));await tx.sandboxFinancialJournal.create({data:{intentId:f.intent.id,transferId:t.id,lines:{create:plan.lines.map(({book,account,side,amountPiasters})=>({book,account,side,amountPiasters}))}}});
  await tx.sandboxFundingConfirmation.create({data:{claimId:f.claim.id,transferId:t.id,provider:'TAYARAK_SIGNED_MOCK_V1',eventId,payloadDigest:'a'.repeat(64),claimVersion:1,recordedById:actor.id,eventOccurredAt:new Date()}});
 }),/Atomic confirmed claim event required/);
 assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:f.intent.id}}),0);assert.equal(await db.sandboxFinancialJournal.count({where:{intentId:f.intent.id}}),0);
});
it('confirms after pending review, replays concurrent identical events and bounds repeat attempts per claim',async()=>{
 const f=await directFixture();assert.equal((await api(actor,'/finance/claims/'+f.claim.id+'/review','POST',{state:'VERIFICATION_PENDING',expectedVersion:1})).status,201);f.claim.version=2;
 await api(f.merchant,ackPath(f),'POST',ackBody(f));const body=signed(f),results=await Promise.all([api(actor,confirmPath(f),'POST',body),api(actor,confirmPath(f),'POST',body)]);assert.deepEqual(results.map(r=>r.status),[201,201]);assert.deepEqual(results[0].body,results[1].body);assert.equal(results[0].body.version,3);
 for(let n=2;n<20;n++)assert.equal((await api(actor,confirmPath(f),'POST',body)).status,201);
 assert.equal((await api(actor,confirmPath(f),'POST',body)).status,429);assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:f.intent.id}}),1);
});

it('serializes new direct confirmation with whole-order cancellation without inventing refunds',async()=>{
 const f=await directFixture();await api(f.merchant,ackPath(f),'POST',ackBody(f));const v=await db.vendorOrder.findUnique({where:{id:f.intent.vendorOrderId}});
 const [confirmed,cancel]=await Promise.all([api(actor,confirmPath(f),'POST',signed(f)),api(customer,'/orders/'+v.orderId+'/cancellation-requests','POST',{reason:'Synthetic confirmation cancellation race'})]);
 assert.equal(cancel.status,201);assert([201,409].includes(confirmed.status));const count=await db.sandboxFundingTransfer.count({where:{intentId:f.intent.id}});assert.equal(count,confirmed.status===201?1:0);
 assert.equal((await db.order.findUnique({where:{id:v.orderId}})).status,'CANCELLATION_REQUESTED');assert.equal(await db.sandboxFundingConfirmation.count({where:{claimId:f.claim.id}}),count);
});

async function riderFixture(mode='RIDER_COD',amount=10000){
 const c=await context(mode),user=await viewer('RIDER'),merchant=await viewer('MERCHANT');
 const rider=await db.rider.create({data:{userId:user.id,regionId:region.id,vehicleType:'MOTORCYCLE',status:'INACTIVE',online:false,cashLimitPiasters:100000}});
 const policy={regionId:region.id,vehicleType:'MOTORCYCLE',maxOrders:30,maxWeightGrams:10000,maxVolumeCm3:10000,cargoClasses:['GENERAL'],maxCashPiasters:100000,maxDetourSeconds:600,maxDetourBps:10000,maxReadyWaitSeconds:300,maxDeliverySeconds:7200,offerTtlSeconds:30,groupSize:2,quoteTtlSeconds:120,locationMaxAgeSeconds:60,routeMaxAgeSeconds:120};
 await db.vehiclePolicy.upsert({where:{regionId_vehicleType:{regionId:region.id,vehicleType:'MOTORCYCLE'}},create:policy,update:{}});
 await db.branchMembership.create({data:{userId:merchant.id,branchId:branch.id}});const v=await db.vendorOrder.findUnique({where:{id:c.intent.vendorOrderId}});
 const route=await db.dispatchRoute.create({data:{riderId:rider.id,plan:{synthetic:true},assignments:{create:{orderId:v.orderId}}}});
 const claim=await api(user,'/finance/arrangements/'+c.intent.id+'/claims','POST',claimBody('RIDER_TO_MERCHANT',amount));assert.equal(claim.status,201,JSON.stringify(claim.body));
 return {...c,user,rider,merchant,route,orderId:v.orderId,claim:claim.body};
}
const riderSigned=(f,claim=f.claim,extra={})=>signed({...f,claim},{flow:claim.flow,payerKind:claim.flow==='RIDER_TO_MERCHANT'?'RIDER':'CUSTOMER',payerId:claim.flow==='RIDER_TO_MERCHANT'?f.rider.id:customer.id,payeeKind:claim.flow==='CUSTOMER_TO_RIDER'?'RIDER':'MERCHANT_BRANCH',payeeId:claim.flow==='CUSTOMER_TO_RIDER'?f.rider.id:branch.id,...extra});
async function advance(f){assert.equal((await api(f.merchant,ackPath(f),'POST',ackBody(f))).status,201);const response=await api(actor,confirmPath(f),'POST',riderSigned(f));assert.equal(response.status,201,JSON.stringify(response.body));return response;}
async function repayment(f,amount=10000){const result=await api(customer,'/finance/arrangements/'+f.intent.id+'/claims','POST',claimBody('CUSTOMER_TO_RIDER',amount));assert.equal(result.status,201);return {...f,claim:result.body};}
it('confirms accepted-rider merchant advances and independent COD recovery without mixing fees or ownership',async()=>{
 const f=await riderFixture();assert.equal((await api(actor,confirmPath(f),'POST',riderSigned(f,{...f.claim},{payerId:f.user.id}))).status,409);
 await advance(f);assert.equal(await sandboxRiderGoodsPaid(db,f.orderId),true);
 const view=(await api(actor,'/finance/arrangements/'+f.intent.id)).body.intent;assert.equal(view.riderReimbursementDuePiasters,10000);assert.equal(view.customerGoodsDuePiasters,10000);assert.equal(view.platformGoodsLiabilityPiasters,0);assert.equal(view.goodsSettled,false);
 const rep=await repayment(f),url='/finance/arrangements/'+f.intent.id+'/claims';assert.equal((await api(f.merchant,ackPath(rep),'POST',ackBody(rep))).status,403);assert.equal((await api(customer,ackPath(rep),'POST',ackBody(rep))).status,403);
 const riderView=(await api(f.user,url)).body.items.find(c=>c.id===rep.claim.id);assert.equal(riderView.canAcknowledge,true);assert.equal((await api(f.user,ackPath(rep),'POST',ackBody(rep))).body.verifiedFunds,false);
 assert.equal(await db.auditLog.count({where:{actorId:f.user.id,action:'SANDBOX_PAYEE_ACKNOWLEDGED',entityId:rep.claim.id}}),1);
 const body=riderSigned(f,rep.claim),result=await api(actor,confirmPath(rep),'POST',body);assert.equal(result.status,201,JSON.stringify(result.body));assert.deepEqual((await api(actor,confirmPath(rep),'POST',body)).body,result.body);
 const settled=(await api(actor,'/finance/arrangements/'+f.intent.id)).body.intent;assert.equal(settled.goodsSettled,true);assert.equal(settled.financiallyComplete,false);assert.equal(settled.riderReimbursementDuePiasters,0);assert.equal(settled.customerGoodsDuePiasters,0);assert.equal(settled.deliveryFeePiasters,undefined);
 const journals=await db.sandboxFinancialLine.findMany({where:{journal:{intentId:f.intent.id}}});assert(journals.every(l=>l.book==='EXTERNAL_MEMO'));assert.equal(journals.length,4);
});
it('rejects repayment before a bound advance, over-recovery and unsupported platform recovery',async()=>{
 const f=await riderFixture('RIDER_COD',6000),rep=await repayment(f,7000);assert.equal((await api(f.user,ackPath(rep),'POST',ackBody(rep))).status,201);
 assert.equal((await api(actor,confirmPath(rep),'POST',riderSigned(f,rep.claim))).status,409);await advance(f);assert.equal((await api(actor,confirmPath(rep),'POST',riderSigned(f,rep.claim))).status,409);
 const a=await repayment(f,4000),b=await repayment(f,4000);for(const r of [a,b])assert.equal((await api(f.user,ackPath(r),'POST',ackBody(r))).status,201);
 const race=await Promise.all([a,b].map(r=>api(actor,confirmPath(r),'POST',riderSigned(f,r.claim))));assert.deepEqual(race.map(r=>r.status).sort(),[201,409]);
 const platform=await riderFixture('PLATFORM_RIDER');await advance(platform);assert.equal((await api(customer,'/finance/arrangements/'+platform.intent.id+'/claims','POST',claimBody('CUSTOMER_TO_RIDER'))).status,409);
});
it('preserves financial rider identity and blocks paid-goods route/assignment handoff after confirmation',async()=>{
 const f=await riderFixture();await advance(f);const stranger=await viewer('RIDER'),rider2=await db.rider.create({data:{userId:stranger.id,regionId:region.id,vehicleType:'CAR'}}),route2=await db.dispatchRoute.create({data:{riderId:rider2.id,plan:{synthetic:true}}});
 await assert.rejects(db.rider.update({where:{id:f.rider.id},data:{userId:(await viewer('RIDER')).id}}),/Financial rider identity/);
 await assert.rejects(db.dispatchAssignment.update({where:{orderId:f.orderId},data:{routeId:route2.id}}),/custody review/);await assert.rejects(db.dispatchAssignment.delete({where:{orderId:f.orderId}}),/custody review/);await assert.rejects(db.dispatchRoute.update({where:{id:f.route.id},data:{riderId:(await db.rider.create({data:{userId:(await viewer('RIDER')).id,regionId:region.id,vehicleType:'CAR'}})).id}}),/route owner/);
 const rep=await repayment(f);assert.equal((await api(stranger,ackPath(rep),'POST',ackBody(rep))).status,404);
 await db.dispatchAssignment.update({where:{orderId:f.orderId},data:{active:false}});assert.equal((await api(actor,confirmPath(rep),'POST',riderSigned(f,rep.claim))).status,409);assert.equal(await riderReservedCash(db,f.rider.id,[]),10000);
});
it('carries exact unrecovered rider principal across closed assignments and never credits claims or corrections as cash',async()=>{
 const f=await riderFixture(),active=[{id:f.orderId,productsTotalPiasters:10000}];assert.equal(await riderReservedCash(db,f.rider.id,active),10000);await advance(f);
 const rep=await repayment(f,4000);await api(f.user,ackPath(rep),'POST',ackBody(rep));assert.equal(await riderReservedCash(db,f.rider.id,active),10000);
 await api(actor,confirmPath(rep),'POST',riderSigned(f,rep.claim));await db.dispatchAssignment.update({where:{orderId:f.orderId},data:{active:false}});assert.equal(await riderReservedCash(db,f.rider.id,[]),6000);
 assert.equal(await riderReservedCash(db,(await db.rider.create({data:{userId:(await viewer('RIDER')).id,regionId:region.id,vehicleType:'CAR'}})).id,[]),0);
 const held=await riderFixture();await advance(held);const journal=await db.sandboxFinancialJournal.findFirst({where:{intentId:held.intent.id}});await reverse(held,journal);await db.dispatchAssignment.update({where:{orderId:held.orderId},data:{active:false}});assert.equal(await riderReservedCash(db,held.rider.id,[]),10000);
 const unbound=await riderFixture();await post(unbound,'RIDER_TO_MERCHANT');await assert.rejects(riderReservedCash(db,unbound.rider.id,[]),/Unbound rider funds/);
});
it('enforces current accepted assignment and cash policy on new advances while existing offline work remains finishable',async()=>{
 const f=await riderFixture();await api(f.merchant,ackPath(f),'POST',ackBody(f));await db.rider.update({where:{id:f.rider.id},data:{cashLimitPiasters:9999}});assert.equal((await api(actor,confirmPath(f),'POST',riderSigned(f))).status,409);
 await db.rider.update({where:{id:f.rider.id},data:{cashLimitPiasters:10000,status:'SUSPENDED',online:false}});assert.equal((await api(actor,confirmPath(f),'POST',riderSigned(f))).status,201);
 const other=await riderFixture();await api(other.merchant,ackPath(other),'POST',ackBody(other));await db.dispatchAssignment.update({where:{orderId:other.orderId},data:{active:false}});assert.equal((await api(actor,confirmPath(other),'POST',riderSigned(other))).status,409);
});

it('serializes accepted-rider payment against assignment closure and reserves all concurrent master orders',async()=>{
 const f=await riderFixture();await api(f.merchant,ackPath(f),'POST',ackBody(f));const extra=await order();await db.dispatchAssignment.create({data:{orderId:extra.id,routeId:f.route.id}});await db.rider.update({where:{id:f.rider.id},data:{cashLimitPiasters:10000}});
 assert.equal((await api(actor,confirmPath(f),'POST',riderSigned(f))).status,409);await db.rider.update({where:{id:f.rider.id},data:{cashLimitPiasters:20000}});
 const [confirmation]=await Promise.all([api(actor,confirmPath(f),'POST',riderSigned(f)),db.dispatchAssignment.update({where:{orderId:f.orderId},data:{active:false}})]);assert([201,409].includes(confirmation.status));assert.equal(await db.sandboxFundingConfirmation.count({where:{claimId:f.claim.id}}),confirmation.status===201?1:0);
 assert.equal(await riderReservedCash(db,f.rider.id,[{id:extra.id,productsTotalPiasters:10000}]),confirmation.status===201?20000:10000);
});
it('serializes raw assignment handoff with the first canonical rider advance',async()=>{
 const f=await riderFixture();await api(f.merchant,ackPath(f),'POST',ackBody(f));const other=await db.rider.create({data:{userId:(await viewer('RIDER')).id,regionId:region.id,vehicleType:'CAR'}}),route=await db.dispatchRoute.create({data:{riderId:other.id,plan:{synthetic:true}}});
 const [confirmation,handoff]=await Promise.allSettled([api(actor,confirmPath(f),'POST',riderSigned(f)),db.dispatchAssignment.update({where:{orderId:f.orderId},data:{routeId:route.id}})]);
 assert.equal(confirmation.status,'fulfilled');assert([201,409].includes(confirmation.value.status));const assignment=await db.dispatchAssignment.findUnique({where:{orderId:f.orderId}});
 if(confirmation.value.status===201){assert.equal(handoff.status,'rejected');assert.equal(assignment.routeId,f.route.id);}else{assert.equal(handoff.status,'fulfilled');assert.equal(assignment.routeId,route.id);}
});

async function collectionFixture(mode='PLATFORM_MERCHANT',amount=10000,existing){
 const c=existing??await context(mode),payee=await viewer('FINANCE',region.id),submitted=await api(customer,'/finance/arrangements/'+c.intent.id+'/claims','POST',claimBody('CUSTOMER_TO_PLATFORM',amount));assert.equal(submitted.status,201);return {...c,claim:submitted.body,payee};
}
const platformSigned=f=>signed(f,{flow:'CUSTOMER_TO_PLATFORM',payerKind:'CUSTOMER',payerId:customer.id,payeeKind:'PLATFORM',payeeId:'TAYARAK_SANDBOX_PLATFORM'});
it('records independently acknowledged platform collections as liabilities without payouts or revenue',async()=>{
 const f=await collectionFixture();const hint=(await api(f.payee,'/finance/arrangements/'+f.intent.id+'/claims')).body.items[0];assert.equal(hint.canAcknowledge,true);
 const ack=await api(f.payee,ackPath(f),'POST',ackBody(f));assert.equal(ack.status,201,JSON.stringify(ack.body));assert.equal(ack.body.acknowledgedByMerchant,false);assert.equal(ack.body.acknowledgedByPayee,true);assert.equal(ack.body.verifiedFunds,false);assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:f.intent.id}}),0);
 const body=platformSigned(f),confirmed=await api(actor,confirmPath(f),'POST',body);assert.equal(confirmed.status,201,JSON.stringify(confirmed.body));assert.deepEqual((await api(actor,confirmPath(f),'POST',body)).body,confirmed.body);
 const view=(await api(actor,'/finance/arrangements/'+f.intent.id)).body.intent;assert.equal(view.claimWorkflow,'CANONICAL_SANDBOX_INCOMING_ONLY');assert.equal(view.platformGoodsLiabilityPiasters,10000);assert.equal(view.merchantDuePiasters,10000);assert.equal(view.customerGoodsDuePiasters,0);assert.equal(view.goodsSettled,false);assert.equal(view.financiallyComplete,false);
 const lines=await db.sandboxFinancialLine.findMany({where:{journal:{intentId:f.intent.id}}});assert.equal(lines.length,2);assert(lines.every(l=>l.book==='PLATFORM'));assert.deepEqual(lines.map(l=>l.account).sort(),['GOODS_FUNDS_HELD','SANDBOX_PSP_CLEARING']);assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:f.intent.id,flow:{in:['PLATFORM_TO_MERCHANT','PLATFORM_TO_RIDER']}}}),0);
});
it('requires separate currently scoped finance actors for platform acknowledgement and confirmation',async()=>{
 const f=await collectionFixture();const stranger=await viewer('FINANCE');assert.equal((await api(stranger,ackPath(f),'POST',ackBody(f))).status,404);
 for(const user of [customer,await viewer('MERCHANT'),await viewer('RIDER'),await viewer('SUPPORT')])assert.equal((await api(user,ackPath(f),'POST',ackBody(f))).status,403);
 assert.equal((await api(f.payee,ackPath(f),'POST',ackBody(f))).status,201);assert.equal((await api(f.payee,confirmPath(f),'POST',platformSigned(f))).status,409);
 await db.regionMembership.delete({where:{userId_regionId:{userId:f.payee.id,regionId:region.id}}});assert.equal((await api(actor,confirmPath(f),'POST',platformSigned(f))).status,409);assert.equal(await db.sandboxFundingConfirmation.count({where:{claimId:f.claim.id}}),0);
});
it('caps concurrent platform collections separately from already verified rider merchant advances',async()=>{
 const f=await collectionFixture('PLATFORM_MERCHANT',7000),second=await collectionFixture('PLATFORM_MERCHANT',7000,f);
 for(const c of [f,second])assert.equal((await api(c.payee,ackPath(c),'POST',ackBody(c))).status,201);
 const race=await Promise.all([f,second].map(c=>api(actor,confirmPath(c),'POST',platformSigned(c))));assert.deepEqual(race.map(r=>r.status).sort(),[201,409]);assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:f.intent.id}}),1);
 const rider=await riderFixture('PLATFORM_RIDER',6000);await advance(rider);const collected=await collectionFixture('PLATFORM_RIDER',10000,rider);await api(collected.payee,ackPath(collected),'POST',ackBody(collected));assert.equal((await api(actor,confirmPath(collected),'POST',platformSigned(collected))).status,201);
 const view=(await api(actor,'/finance/arrangements/'+rider.intent.id)).body.intent;assert.equal(view.platformGoodsLiabilityPiasters,10000);assert.equal(view.riderReimbursementDuePiasters,6000);assert.equal(view.merchantDuePiasters,4000);assert.equal(await riderReservedCash(db,rider.rider.id,[{id:rider.orderId,productsTotalPiasters:10000}]),10000);
});
it('blocks new platform confirmation after cancellation or withdrawal and rejects the wrong signed payee',async()=>{
 for(const mode of ['cancel','withdraw']){const f=await collectionFixture();await api(f.payee,ackPath(f),'POST',ackBody(f));
 if(mode==='cancel'){const v=await db.vendorOrder.findUnique({where:{id:f.intent.vendorOrderId}});assert.equal((await api(customer,'/orders/'+v.orderId+'/cancellation-requests','POST',{reason:'Synthetic platform cancellation'})).status,201);}else{assert.equal((await api(customer,'/finance/claims/'+f.claim.id+'/review','POST',{expectedVersion:1,state:'WITHDRAWN'})).status,201);}
 assert.equal((await api(actor,confirmPath(f),'POST',platformSigned(f))).status,409);assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:f.intent.id}}),0);}
 const f=await collectionFixture();await api(f.payee,ackPath(f),'POST',ackBody(f));const wrong=signed(f,{flow:'CUSTOMER_TO_PLATFORM',payeeKind:'PLATFORM',payeeId:branch.id});assert.equal((await api(actor,confirmPath(f),'POST',wrong)).status,400);
});

const instructionPath=f=>'/finance/arrangements/'+f.intent.id+'/instructions';
const instructionReview=id=>'/finance/instructions/'+id+'/review';
async function fundedInstructions(existing){const f=await collectionFixture('PLATFORM_MERCHANT',10000,existing);await api(f.payee,ackPath(f),'POST',ackBody(f));const confirmed=await api(actor,confirmPath(f),'POST',platformSigned(f));assert.equal(confirmed.status,201);return f;}
async function instructionBody(f,amount=6000){const page=await api(actor,instructionPath(f));assert.equal(page.status,200,JSON.stringify(page.body));assert(page.body.budget);return {flow:page.body.budget.flow,amountPiasters:amount,expectedTransferCount:page.body.budget.transferCount,acknowledge:true};}
it('reserves exact funded instructions without financial posting and requires independent versioned approval',async()=>{
 const f=await fundedInstructions(),body=await instructionBody(f),key=randomUUID(),created=await api(actor,instructionPath(f),'POST',body,key);assert.equal(created.status,201,JSON.stringify(created.body));assert.equal(new Date(created.body.expiresAt)-new Date(created.body.createdAt),20*60*1000);assert.equal(created.body.state,'PROPOSED');assert.equal(created.body.executable,false);assert.equal(created.body.verifiedFunds,false);assert.equal(created.body.canApprove,false);assert.equal(created.cache,'no-store');
 assert.deepEqual((await api(actor,instructionPath(f),'POST',body,key)).body,created.body);const list=await api(f.payee,instructionPath(f));assert.equal(list.body.budget.fundsAvailablePiasters,4000);assert.equal(list.body.items[0].canApprove,true);assert(!/createdById|beneficiaryId|party_id/.test(JSON.stringify(list.body)));
 const review=instructionReview(created.body.id);assert.equal((await api(actor,review,'POST',{state:'APPROVED',expectedVersion:1})).status,403);const approve=await api(f.payee,review,'POST',{state:'APPROVED',expectedVersion:1});assert.equal(approve.status,201,JSON.stringify(approve.body));assert.equal(approve.body.version,2);assert.equal(approve.body.state,'APPROVED');assert.equal(approve.body.executable,false);
 assert.equal((await api(actor,'/finance/arrangements/'+f.intent.id)).body.intent.platformGoodsLiabilityPiasters,10000);assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:f.intent.id}}),1);assert.equal(await db.sandboxFinancialJournal.count({where:{intentId:f.intent.id}}),1);
 assert.equal((await api(actor,review,'POST',{state:'EXECUTED',expectedVersion:2})).status,409);assert.equal((await api(actor,review,'POST',{state:'CANCELLED',expectedVersion:2})).status,201);assert.equal((await api(actor,instructionPath(f))).body.budget.maximumPiasters,10000);
});
it('serializes competing reservations, rejects client beneficiary overrides and preserves scoped cursors',async()=>{
 const f=await fundedInstructions(),body=await instructionBody(f,7000);assert.equal((await api(actor,instructionPath(f),'POST',{...body,beneficiaryId:'attacker'})).status,400);assert.equal((await api(actor,instructionPath(f),'POST',{...body,expectedTransferCount:0})).status,409);
 for(const viewerRole of ['CUSTOMER','MERCHANT','RIDER','SUPPORT'])assert.equal((await api(await viewer(viewerRole),instructionPath(f))).status,403);assert.equal((await api(await viewer('FINANCE'),instructionPath(f))).status,404);
 const race=await Promise.all([api(actor,instructionPath(f),'POST',body),api(f.payee,instructionPath(f),'POST',body)]);assert.deepEqual(race.map(r=>r.status).sort(),[201,409]);assert.equal(await db.sandboxFundingInstruction.count({where:{intentId:f.intent.id}}),1);const other=await fundedInstructions();assert.equal((await api(actor,instructionPath(other)+'?before='+race.find(r=>r.status===201).body.id)).status,404);
});
it('blocks unfunded, held, cancelled and unbound instruction contexts without inventing available money',async()=>{
 const empty=await collectionFixture();assert.equal((await api(actor,instructionPath(empty),'POST',{flow:'PLATFORM_TO_MERCHANT',amountPiasters:1,expectedTransferCount:0,acknowledge:true})).status,409);
 for(const change of ['cancel','hold','unbound']){const f=await fundedInstructions(),body=await instructionBody(f);if(change==='cancel'){const v=await db.vendorOrder.findUnique({where:{id:f.intent.vendorOrderId}});await api(customer,'/orders/'+v.orderId+'/cancellation-requests','POST',{reason:'Synthetic instruction cancellation'});}if(change==='hold'){const j=await db.sandboxFinancialJournal.findFirst({where:{intentId:f.intent.id}});await reverse(f,j);}if(change==='unbound')await post(f,'PLATFORM_TO_MERCHANT',1000);
 assert.equal((await api(actor,instructionPath(f),'POST',body)).status,409);const page=await api(actor,instructionPath(f));assert.equal(page.status,200);assert.equal(page.body.budget,null);assert.equal(await db.sandboxFundingInstruction.count({where:{intentId:f.intent.id}}),0);}
});
it('binds platform rider instructions only to canonical actual advances and refuses excess reimbursement reservation',async()=>{
 const f=await riderFixture('PLATFORM_RIDER',6000);await advance(f);const collection=await fundedInstructions(f),body=await instructionBody(collection,6000);assert.equal(body.flow,'PLATFORM_TO_RIDER');const created=await api(actor,instructionPath(collection),'POST',body);assert.equal(created.status,201,JSON.stringify(created.body));assert.equal(created.body.beneficiaryKind,'RIDER');assert.equal(created.body.beneficiaryLabel,f.user.displayName);
 const page=await api(actor,instructionPath(collection));assert.equal(page.body.budget.fundsAvailablePiasters,4000);assert.equal(page.body.budget.maximumPiasters,0);assert.equal((await api(actor,instructionPath(collection),'POST',{...body,amountPiasters:1})).status,409);assert.equal(await riderReservedCash(db,f.rider.id,[{id:f.orderId,productsTotalPiasters:10000}]),10000);
});
it('expires only unexecuted reservations using a mocked owned-schema clock, preserving liability and immutable history',async()=>{
 const f=await fundedInstructions(),created=await api(actor,instructionPath(f),'POST',await instructionBody(f,10000));assert.equal(created.status,201);assert.equal((await api(actor,instructionPath(f))).body.budget.maximumPiasters,0);
 assert.equal((await db.$queryRaw`SELECT current_schema() AS schema`)[0].schema,schema);
 try{await db.$executeRawUnsafe("CREATE OR REPLACE FUNCTION sandbox_instruction_now() RETURNS timestamptz LANGUAGE sql VOLATILE AS $$ SELECT statement_timestamp()+interval '21 minutes' $$");const page=await api(actor,instructionPath(f));assert.equal(page.body.items[0].state,'EXPIRED');assert.equal(page.body.budget.maximumPiasters,10000);assert.equal((await api(f.payee,instructionReview(created.body.id),'POST',{state:'APPROVED',expectedVersion:1})).status,409);assert.equal((await api(actor,'/finance/arrangements/'+f.intent.id)).body.intent.platformGoodsLiabilityPiasters,10000);}finally{await db.$executeRawUnsafe('CREATE OR REPLACE FUNCTION sandbox_instruction_now() RETURNS timestamptz LANGUAGE sql VOLATILE AS $$ SELECT statement_timestamp() $$');}
 await assert.rejects(db.sandboxFundingInstruction.update({where:{id:created.body.id},data:{amountPiasters:1}}),/append only/);await assert.rejects(db.sandboxFundingInstructionEvent.deleteMany({where:{instructionId:created.body.id}}),/append only/);
});
it('enforces raw instruction beneficiary/snapshot/atomic-event guards and current creator authority',async()=>{
 const f=await fundedInstructions(),budget=(await db.$queryRaw`SELECT * FROM sandbox_instruction_budget(${f.intent.id})`)[0];const base={intentId:f.intent.id,flow:budget.flow,amountPiasters:1000,beneficiaryKind:budget.kind,beneficiaryId:budget.party_id,beneficiaryLabel:budget.label,fundsAvailableSnapshotPiasters:Number(budget.funds),expectedTransferCount:budget.transfer_count,createdById:actor.id};
 await assert.rejects(db.sandboxFundingInstruction.create({data:{...base,beneficiaryId:'attacker'}}),/Exact funded beneficiary/);await assert.rejects(db.sandboxFundingInstruction.create({data:base}),/Atomic initial instruction event/);
 const creator=await viewer('FINANCE',region.id),created=await api(creator,instructionPath(f),'POST',await instructionBody(f));assert.equal(created.status,201);await db.regionMembership.delete({where:{userId_regionId:{userId:creator.id,regionId:region.id}}});assert.equal((await api(f.payee,instructionReview(created.body.id),'POST',{state:'APPROVED',expectedVersion:1})).status,409);assert.equal((await api(f.payee,instructionReview(created.body.id),'POST',{state:'CANCELLED',expectedVersion:1})).status,201);
});

it('pages instruction history and bounds actor-per-intent proposals while preserving exact-key replay',async()=>{
 const f=await fundedInstructions(),body=await instructionBody(f,1),key=randomUUID(),first=await api(actor,instructionPath(f),'POST',body,key);assert.equal(first.status,201);
 for(let n=1;n<20;n++)assert.equal((await api(actor,instructionPath(f),'POST',body)).status,201);
 assert.equal((await api(actor,instructionPath(f),'POST',body)).status,429);assert.deepEqual((await api(actor,instructionPath(f),'POST',body,key)).body,first.body);assert.equal((await api(f.payee,instructionPath(f),'POST',body)).status,201);
 const page=await api(actor,instructionPath(f));assert.equal(page.body.items.length,20);assert(page.body.nextBefore);const older=await api(actor,instructionPath(f)+'?before='+page.body.nextBefore);assert.equal(older.body.items.length,1);assert(!page.body.items.some(r=>r.id===older.body.items[0].id));assert.equal(older.body.nextBefore,null);
});
it('serializes instruction approval versus cancellation and fences permission loss after a held list snapshot',async()=>{
 const f=await fundedInstructions(),created=await api(actor,instructionPath(f),'POST',await instructionBody(f)),review=instructionReview(created.body.id),race=await Promise.all([api(f.payee,review,'POST',{state:'APPROVED',expectedVersion:1}),api(actor,review,'POST',{state:'CANCELLED',expectedVersion:1})]);assert.deepEqual(race.map(r=>r.status).sort(),[201,409]);
 const service=app.get(PrismaService),original=service.$transaction.bind(service);let release,entered;const arrived=new Promise(r=>{entered=r;}),waiting=new Promise(r=>{release=r;});service.$transaction=async(...args)=>{const value=await original(...args);entered();await waiting;return value;};
 try{const pending=api(actor,instructionPath(f));await arrived;await db.regionMembership.delete({where:{userId_regionId:{userId:actor.id,regionId:region.id}}});release();const denied=await pending;assert.equal(denied.status,404);assert.equal(denied.body.items,undefined);}finally{release();service.$transaction=original;await db.regionMembership.upsert({where:{userId_regionId:{userId:actor.id,regionId:region.id}},create:{userId:actor.id,regionId:region.id},update:{}});}
});

const startPath=id=>'/finance/instructions/'+id+'/start-attempt';
async function approvedMockInstruction(){const f=await fundedInstructions(),row=await api(actor,instructionPath(f),'POST',await instructionBody(f,10000));assert.equal(row.status,201);const approved=await api(f.payee,instructionReview(row.body.id),'POST',{expectedVersion:1,state:'APPROVED'});assert.equal(approved.status,201);return {...f,instruction:approved.body};}
it('records one immutable mock attempt with permanent reservation, no bank request and no monetary posting',async()=>{
 const f=await approvedMockInstruction(),body={expectedVersion:2,acknowledge:true},key=randomUUID(),results=await Promise.all([api(actor,startPath(f.instruction.id),'POST',body,key),api(actor,startPath(f.instruction.id),'POST',body,key)]);assert.deepEqual(results.map(r=>r.status),[201,201]);assert.deepEqual(results[0].body,results[1].body);const result=results[0].body;assert.equal(result.state,'EXECUTION_PENDING');assert.equal(result.version,3);assert.equal(result.providerRequestSent,false);assert.equal(result.executable,false);assert.equal(result.verifiedFunds,false);assert.equal(result.canCancel,false);assert(!/nonce|createdTransactionId|initiatedById/.test(JSON.stringify(result)));
 const attempt=await db.sandboxFundingExecutionAttempt.findUnique({where:{instructionId:f.instruction.id}});assert.match(attempt.nonce,/^[a-f0-9]{64}$/);await assert.rejects(db.sandboxFundingExecutionAttempt.update({where:{id:attempt.id},data:{nonce:'0'.repeat(64)}}),/append only/);
 assert.equal((await db.$queryRaw`SELECT current_schema() AS schema`)[0].schema,schema);
 try{await db.$executeRawUnsafe("CREATE OR REPLACE FUNCTION sandbox_instruction_now() RETURNS timestamptz LANGUAGE sql VOLATILE AS $$ SELECT statement_timestamp()+interval '21 minutes' $$");const page=await api(actor,instructionPath(f));assert.equal(page.body.items[0].state,'EXECUTION_PENDING');assert.equal(page.body.budget.maximumPiasters,0);assert.equal((await api(actor,instructionReview(f.instruction.id),'POST',{expectedVersion:3,state:'CANCELLED'})).status,409);}finally{await db.$executeRawUnsafe('CREATE OR REPLACE FUNCTION sandbox_instruction_now() RETURNS timestamptz LANGUAGE sql VOLATILE AS $$ SELECT statement_timestamp() $$');}
 assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:f.intent.id}}),1);assert.equal(await db.sandboxFinancialJournal.count({where:{intentId:f.intent.id}}),1);assert.equal((await api(actor,'/finance/arrangements/'+f.intent.id)).body.intent.platformGoodsLiabilityPiasters,10000);
});
it('requires outgoing gate, current independent maker/approver and live uncancelled mock-start budget',async()=>{
 const f=await approvedMockInstruction(),body={expectedVersion:2,acknowledge:true};process.env.FINANCE_SANDBOX_OUTGOING_ENABLED='false';try{assert.equal((await api(actor,startPath(f.instruction.id),'POST',body)).status,503);}finally{process.env.FINANCE_SANDBOX_OUTGOING_ENABLED='true';}
 assert.equal((await api(actor,startPath(f.instruction.id),'POST',{...body,nonce:'a'.repeat(64)})).status,400);assert.equal((await api(actor,startPath(f.instruction.id),'POST',{...body,acknowledge:false})).status,409);
 await db.regionMembership.delete({where:{userId_regionId:{userId:f.payee.id,regionId:region.id}}});assert.equal((await api(actor,startPath(f.instruction.id),'POST',body)).status,409);assert.equal(await db.sandboxFundingExecutionAttempt.count({where:{instructionId:f.instruction.id}}),0);
 const cancelled=await approvedMockInstruction(),v=await db.vendorOrder.findUnique({where:{id:cancelled.intent.vendorOrderId}});await api(customer,'/orders/'+v.orderId+'/cancellation-requests','POST',{reason:'Synthetic pre-attempt cancellation'});assert.equal((await api(actor,startPath(cancelled.instruction.id),'POST',body)).status,409);
});
it('serializes mock-start versus cancellation without releasing a started attempt reservation',async()=>{
 const f=await approvedMockInstruction(),responses=await Promise.all([api(actor,startPath(f.instruction.id),'POST',{expectedVersion:2,acknowledge:true}),api(f.payee,instructionReview(f.instruction.id),'POST',{expectedVersion:2,state:'CANCELLED'})]);assert.deepEqual(responses.map(r=>r.status).sort(),[201,409]);const started=responses[0].status===201;assert.equal(await db.sandboxFundingExecutionAttempt.count({where:{instructionId:f.instruction.id}}),started?1:0);assert.equal((await api(actor,instructionPath(f))).body.budget.maximumPiasters,started?0:10000);
});
it('enforces atomic approved attempt/state linkage and transaction identity even for raw DB writes',async()=>{
 const f=await approvedMockInstruction(),data={instructionId:f.instruction.id,initiatedById:actor.id,approvedVersion:2,nonce:randomBytes(32).toString('hex')};
 await assert.rejects(db.sandboxFundingExecutionAttempt.create({data}),/Atomic mock attempt state/);await assert.rejects(db.sandboxFundingExecutionAttempt.create({data:{...data,createdTransactionId:0n}}),/Current independently approved/);
 await assert.rejects(db.sandboxFundingInstructionEvent.create({data:{instructionId:f.instruction.id,version:3,state:'EXECUTION_PENDING',actorId:actor.id}}),/Atomic approved mock attempt/);assert.equal(await db.sandboxFundingExecutionAttempt.count({where:{instructionId:f.instruction.id}}),0);
});

const observationPath=f=>'/finance/attempts/'+f.attempt.id+'/observations';
async function observationFixture(existing){
 const f=existing??await approvedMockInstruction(),started=await api(actor,startPath(f.instruction.id),'POST',{expectedVersion:2,acknowledge:true});assert.equal(started.status,201,JSON.stringify(started.body));
 const attempt=await db.sandboxFundingExecutionAttempt.findUnique({where:{id:started.body.attemptId},include:{instruction:true}});return {...f,attempt};
}
function outgoingSigned(f,changes={}){
 const a=f.attempt,h=a.instruction,event={version:1,provider:a.provider,eventId:'sandbox_outgoing_'+randomBytes(16).toString('hex'),instructionId:h.id,attemptId:a.id,attemptNonce:a.nonce,purpose:'GOODS_PRINCIPAL',flow:h.flow,amountPiasters:h.amountPiasters,currency:'EGP',payerKind:'PLATFORM',payerId:'TAYARAK_SANDBOX_PLATFORM',payeeKind:h.beneficiaryKind,payeeId:h.beneficiaryId,outcome:'UNKNOWN',occurredAt:new Date().toISOString(),isSandbox:true,...changes};
 const eventBody=JSON.stringify(event);return {eventBody,signature:'outgoing-v1='+createHmac('sha256',Buffer.from(process.env.FINANCE_SANDBOX_MOCK_HMAC_KEY,'hex')).update(eventBody).digest('hex')};
}
it('durably consumes exact signed outgoing observations once without posting, releasing or leaking private evidence',async()=>{
 const f=await observationFixture(),body=outgoingSigned(f),key=randomUUID(),race=await Promise.all([api(actor,observationPath(f),'POST',body,key),api(actor,observationPath(f),'POST',body,key)]);assert.deepEqual(race.map(r=>r.status),[201,201]);assert.deepEqual(race[0].body,race[1].body);assert.equal(race[0].body.verifiedFunds,false);assert.equal(race[0].body.financialPosting,false);assert.equal(race[0].body.reservationReleased,undefined);
 const otherKey=await api(f.payee,observationPath(f),'POST',body);assert.equal(otherKey.status,201);assert.equal(otherKey.body.id,race[0].body.id);assert.equal(await db.sandboxFundingOutgoingObservation.count({where:{attemptId:f.attempt.id}}),1);
 const page=await api(actor,observationPath(f));assert.equal(page.cache,'no-store');assert.equal(page.body.summary.observedOutcome,'UNKNOWN');assert.equal(page.body.summary.observationCount,1);assert(!/eventId|payloadDigest|recordedById|Nonce|Transaction|signature|provider/.test(JSON.stringify(page.body)));
 assert.equal((await api(actor,instructionPath(f))).body.budget,null);const projection=(await api(actor,'/finance/arrangements/'+f.intent.id)).body.intent;assert.equal(projection.reconciliationHoldReason,'OUTGOING_OBSERVATION_UNRECONCILED');assert.equal(projection.platformGoodsLiabilityPiasters,null);assert.equal(projection.financiallyComplete,false);
 assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:f.intent.id}}),1);assert.equal(await db.sandboxFinancialJournal.count({where:{intentId:f.intent.id}}),1);assert.equal(await db.auditLog.count({where:{action:'SANDBOX_OUTGOING_OBSERVATION_RECORDED',entityId:race[0].body.id}}),1);
});
it('retains contradictory provider evidence without overwriting success, refunding or freeing reservation',async()=>{
 const f=await observationFixture();for(const outcome of ['CONFIRMED','UNKNOWN','REJECTED_NO_FUNDS_MOVED','UNKNOWN'])assert.equal((await api(actor,observationPath(f),'POST',outgoingSigned(f,{outcome}))).status,201);
 const page=await api(actor,observationPath(f));assert.equal(page.body.items.length,4);assert.equal(page.body.summary.observedOutcome,'CONFLICTING_PROOFS');assert.equal(page.body.summary.reservationReleased,false);
 const instructions=await api(actor,instructionPath(f));assert.equal(instructions.body.items[0].state,'HELD_PROVIDER_CONFLICT');assert.equal(instructions.body.items[0].canCancel,false);assert.equal(instructions.body.items[0].observationSummary.observedOutcome,'CONFLICTING_PROOFS');assert.equal(instructions.body.budget,null);
 assert.equal((await api(actor,'/finance/arrangements/'+f.intent.id)).body.intent.reconciliationHoldReason,'CONFLICTING_OUTGOING_PROOFS');assert.equal((await api(actor,instructionReview(f.instruction.id),'POST',{state:'CANCELLED',expectedVersion:3})).status,409);
 const noFunds=await observationFixture();for(const outcome of ['REJECTED_NO_FUNDS_MOVED','UNKNOWN'])assert.equal((await api(actor,observationPath(noFunds),'POST',outgoingSigned(noFunds,{outcome}))).status,201);assert.equal((await api(actor,observationPath(noFunds))).body.summary.observedOutcome,'NO_FUNDS_REPORTED');assert.equal((await api(actor,instructionPath(noFunds))).body.budget.maximumPiasters,10000);
});
it('checks signatures and every immutable attempt field and rejects global event substitution',async()=>{
 const f=await observationFixture(),g=await observationFixture();
 for(const change of [{attemptNonce:'0'.repeat(64)},{instructionId:g.instruction.id},{attemptId:g.attempt.id},{amountPiasters:9999},{payeeId:customer.id},{occurredAt:new Date(f.attempt.createdAt.valueOf()-31000).toISOString()}])assert.equal((await api(actor,observationPath(f),'POST',outgoingSigned(f,change))).status,409);
 const bad=outgoingSigned(f);bad.signature='outgoing-v1='+'0'.repeat(64);assert.equal((await api(actor,observationPath(f),'POST',bad)).status,400);
 const body=outgoingSigned(f,{outcome:'CONFIRMED'}),event=JSON.parse(body.eventBody);assert.equal((await api(actor,observationPath(f),'POST',body)).status,201);const changed=await api(actor,observationPath(f),'POST',outgoingSigned(f,{eventId:event.eventId,outcome:'REJECTED_NO_FUNDS_MOVED'}));assert.equal(changed.status,201);assert.equal(changed.body.quarantined,true);const rebound=await api(actor,observationPath(g),'POST',outgoingSigned(g,{eventId:event.eventId}));assert.equal(rebound.status,201);assert.equal(rebound.body.quarantined,true);
 assert.equal(await db.sandboxFundingOutgoingObservation.count({where:{attemptId:f.attempt.id}}),1);assert.equal(await db.sandboxFundingOutgoingObservation.count({where:{attemptId:g.attempt.id}}),0);
});
it('records late operational results after cancellation and maker revocation but enforces current observer authority and gates',async()=>{
 const f=await observationFixture(),v=await db.vendorOrder.findUnique({where:{id:f.intent.vendorOrderId}});assert.equal((await api(customer,'/orders/'+v.orderId+'/cancellation-requests','POST',{reason:'Synthetic post-attempt cancellation'})).status,201);await db.regionMembership.delete({where:{userId_regionId:{userId:f.payee.id,regionId:region.id}}});
 const body=outgoingSigned(f,{outcome:'CONFIRMED'}),key=randomUUID();assert.equal((await api(actor,observationPath(f),'POST',body,key)).status,201);assert.equal((await api(f.payee,observationPath(f))).status,404);
 for(const role of ['CUSTOMER','MERCHANT','RIDER','SUPPORT'])assert.equal((await api(await viewer(role),observationPath(f),'POST',body)).status,403);assert.equal((await api(await viewer('FINANCE'),observationPath(f),'POST',body)).status,404);
 process.env.FINANCE_SANDBOX_OUTGOING_ENABLED='false';try{assert.equal((await api(actor,observationPath(f),'POST',body,key)).status,503);assert.equal((await api(actor,observationPath(f))).status,200);}finally{process.env.FINANCE_SANDBOX_OUTGOING_ENABLED='true';}
 await db.regionMembership.delete({where:{userId_regionId:{userId:actor.id,regionId:region.id}}});try{assert.equal((await api(actor,observationPath(f),'POST',body,key)).status,404);}finally{await db.regionMembership.create({data:{userId:actor.id,regionId:region.id}});}
});
it('bounds invalid observation attempts and preserves exact committed replay after the rate limit',async()=>{
 const f=await observationFixture(),body=outgoingSigned(f),key=randomUUID(),first=await api(actor,observationPath(f),'POST',body,key);assert.equal(first.status,201);
 for(let n=1;n<20;n++)assert.equal((await api(actor,observationPath(f),'POST',{...body,signature:'invalid'})).status,400);assert.equal((await api(actor,observationPath(f),'POST',outgoingSigned(f))).status,429);assert.deepEqual((await api(actor,observationPath(f),'POST',body,key)).body,first.body);
});
it('protects raw observation bindings, immutable evidence and in-flight compensation in PostgreSQL',async()=>{
 const f=await observationFixture(),event=JSON.parse(outgoingSigned(f).eventBody),data={attemptId:f.attempt.id,eventId:event.eventId,payloadDigest:randomBytes(32).toString('hex'),provider:event.provider,attemptNonce:event.attemptNonce,flow:event.flow,amountPiasters:event.amountPiasters,currency:event.currency,payeeKind:event.payeeKind,payeeId:event.payeeId,outcome:event.outcome,occurredAt:new Date(event.occurredAt),recordedById:actor.id};
 for(const change of [{attemptNonce:'0'.repeat(64)},{amountPiasters:1},{payeeId:customer.id},{flow:'PLATFORM_TO_RIDER'},{createdTransactionId:0n},{recordedById:customer.id}])await assert.rejects(db.sandboxFundingOutgoingObservation.create({data:{...data,...change}}));
 const recorded=await api(actor,observationPath(f),'POST',outgoingSigned(f));assert.equal(recorded.status,201);await assert.rejects(db.sandboxFundingOutgoingObservation.update({where:{id:recorded.body.id},data:{outcome:'CONFIRMED'}}),/append only/);await assert.rejects(db.sandboxFundingOutgoingObservation.delete({where:{id:recorded.body.id}}),/append only/);
 const original=await db.sandboxFinancialJournal.findFirst({where:{intentId:f.intent.id}});await assert.rejects(reverse(f,original),/Outgoing attempt requires reconciliation/);
});
it('pages scoped observation history and fences grant loss after its repeatable snapshot',async()=>{
 const f=await observationFixture();for(let n=0;n<21;n++)assert.equal((await api(n===20?f.payee:actor,observationPath(f),'POST',outgoingSigned(f))).status,201);
 const page=await api(actor,observationPath(f));assert.equal(page.body.items.length,20);assert.equal(page.body.summary.observationCount,21);assert(page.body.nextBefore);const older=await api(actor,observationPath(f)+'?before='+page.body.nextBefore);assert.equal(older.body.items.length,1);assert(!page.body.items.some(r=>r.id===older.body.items[0].id));
 const g=await observationFixture();assert.equal((await api(actor,observationPath(g)+'?before='+page.body.nextBefore)).status,404);
 const service=app.get(PrismaService),original=service.$transaction.bind(service);let release,entered;const arrived=new Promise(r=>{entered=r;}),waiting=new Promise(r=>{release=r;});service.$transaction=async(...args)=>{const value=await original(...args);entered();await waiting;return value;};
 try{const pending=api(actor,observationPath(f));await arrived;await db.regionMembership.delete({where:{userId_regionId:{userId:actor.id,regionId:region.id}}});release();const denied=await pending;assert.equal(denied.status,404);assert.equal(denied.body.items,undefined);}finally{release();service.$transaction=original;await db.regionMembership.upsert({where:{userId_regionId:{userId:actor.id,regionId:region.id}},create:{userId:actor.id,regionId:region.id},update:{}});}
});
it('binds rider outgoing observations to the original profile and never credits reported reimbursement as usable cash',async()=>{
 const rider=await riderFixture('PLATFORM_RIDER',6000);await advance(rider);const f=await fundedInstructions(rider),row=await api(actor,instructionPath(f),'POST',await instructionBody(f,6000));assert.equal(row.status,201);assert.equal((await api(f.payee,instructionReview(row.body.id),'POST',{expectedVersion:1,state:'APPROVED'})).status,201);const started=await observationFixture({...f,instruction:row.body});
 const before=await riderReservedCash(db,rider.rider.id,[{id:rider.orderId,productsTotalPiasters:10000}]);assert.equal((await api(actor,observationPath(started),'POST',outgoingSigned(started,{outcome:'CONFIRMED'}))).status,201);assert.equal(await riderReservedCash(db,rider.rider.id,[{id:rider.orderId,productsTotalPiasters:10000}]),before);assert.equal(before,10000);assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:f.intent.id,flow:'PLATFORM_TO_RIDER'}}),0);
 assert.equal((await api(actor,observationPath(started),'POST',outgoingSigned(started,{payeeId:rider.user.id}))).status,409);
});
it('serializes first mock start against arithmetic compensation so ambiguous outgoing money cannot be erased',async()=>{
 const f=await approvedMockInstruction(),journal=await db.sandboxFinancialJournal.findFirst({where:{intentId:f.intent.id}}),results=await Promise.allSettled([api(actor,startPath(f.instruction.id),'POST',{expectedVersion:2,acknowledge:true}),reverse(f,journal)]);
 const started=results[0].status==='fulfilled'&&results[0].value.status===201,reversed=results[1].status==='fulfilled';assert.notEqual(started,reversed);assert.equal(await db.sandboxFundingExecutionAttempt.count({where:{instructionId:f.instruction.id}}),started?1:0);assert.equal(await db.sandboxFinancialJournal.count({where:{intentId:f.intent.id}}),reversed?2:1);
});
it('atomically derives versioned no-funds outcomes and releases only the control reservation without a refund or payout',async()=>{
 const f=await observationFixture(),body=outgoingSigned(f,{outcome:'REJECTED_NO_FUNDS_MOVED'}),key=randomUUID(),first=await api(actor,observationPath(f),'POST',body,key);assert.equal(first.status,201);
 const page=await api(actor,instructionPath(f));assert.equal(page.body.items[0].state,'REJECTED_NO_FUNDS_MOVED');assert.equal(page.body.items[0].version,4);assert.equal(page.body.items[0].canStartAttempt,false);assert.equal(page.body.items[0].canCancel,false);assert.equal(page.body.budget.maximumPiasters,10000);assert.equal(page.body.items[0].observationSummary.reservationReleased,true);
 const state=await db.sandboxFundingInstructionEvent.findFirst({where:{instructionId:f.instruction.id},orderBy:{version:'desc'}});assert.equal(state.observationId,first.body.id);assert.equal(await db.sandboxFundingInstructionEvent.count({where:{instructionId:f.instruction.id}}),4);assert.deepEqual((await api(actor,observationPath(f),'POST',body,key)).body,first.body);assert.equal((await api(f.payee,observationPath(f),'POST',body)).body.id,first.body.id);assert.equal(await db.sandboxFundingInstructionEvent.count({where:{instructionId:f.instruction.id}}),4);
 const projection=(await api(actor,'/finance/arrangements/'+f.intent.id)).body.intent;assert.equal(projection.reconciliationHold,false);assert.equal(projection.platformGoodsLiabilityPiasters,10000);assert.equal(projection.merchantDuePiasters,10000);assert.equal(projection.financiallyComplete,false);assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:f.intent.id}}),1);assert.equal(await db.sandboxFinancialJournal.count({where:{intentId:f.intent.id}}),1);
});
it('keeps unknown and confirmed outcomes reserved after expiry and prevents human overrides or repeated attempts',async()=>{
 for(const outcome of ['UNKNOWN','CONFIRMED']){const f=await observationFixture();assert.equal((await api(actor,observationPath(f),'POST',outgoingSigned(f,{outcome}))).status,201);assert.equal((await api(actor,instructionPath(f))).body.items[0].state,outcome==='UNKNOWN'?'OUTCOME_UNKNOWN':'PROVIDER_CONFIRMED');
  assert.equal((await db.$queryRaw`SELECT current_schema() AS schema`)[0].schema,schema);try{await db.$executeRawUnsafe("CREATE OR REPLACE FUNCTION sandbox_instruction_now() RETURNS timestamptz LANGUAGE sql VOLATILE AS $$ SELECT statement_timestamp()+interval '21 minutes' $$");const page=await api(actor,instructionPath(f));assert.equal(page.body.items[0].observationSummary.reservationReleased,false);assert.equal(page.body.items[0].canCancel,false);assert.equal(page.body.budget,null);}finally{await db.$executeRawUnsafe('CREATE OR REPLACE FUNCTION sandbox_instruction_now() RETURNS timestamptz LANGUAGE sql VOLATILE AS $$ SELECT statement_timestamp() $$');}
  for(const state of ['CANCELLED','REJECTED','APPROVED'])assert.equal((await api(actor,instructionReview(f.instruction.id),'POST',{state,expectedVersion:4})).status,409);assert.equal((await api(actor,startPath(f.instruction.id),'POST',{expectedVersion:4,acknowledge:true})).status,409);
 }
});
it('serializes concurrent unknown/no-funds evidence and never downgrades a definitive outcome',async()=>{
 const f=await observationFixture(),race=await Promise.all(['UNKNOWN','REJECTED_NO_FUNDS_MOVED'].map(outcome=>api(actor,observationPath(f),'POST',outgoingSigned(f,{outcome}))));assert.deepEqual(race.map(r=>r.status),[201,201]);const page=await api(actor,instructionPath(f));assert.equal(page.body.items[0].state,'REJECTED_NO_FUNDS_MOVED');assert.equal(page.body.items[0].version,5);assert.equal(page.body.budget.maximumPiasters,10000);assert.equal(await db.sandboxFundingInstructionEvent.count({where:{instructionId:f.instruction.id,observationId:{not:null}}}),2);
});
it('retains late contradictory success after release and blocks starting a newly reserved replacement',async()=>{
 const f=await observationFixture();assert.equal((await api(actor,observationPath(f),'POST',outgoingSigned(f,{outcome:'REJECTED_NO_FUNDS_MOVED'}))).status,201);
 const replacement=await api(actor,instructionPath(f),'POST',await instructionBody(f,10000));assert.equal(replacement.status,201);assert.equal((await api(f.payee,instructionReview(replacement.body.id),'POST',{state:'APPROVED',expectedVersion:1})).status,201);
 assert.equal((await api(actor,observationPath(f),'POST',outgoingSigned(f,{outcome:'CONFIRMED'}))).status,201);assert.equal((await api(actor,startPath(replacement.body.id),'POST',{expectedVersion:2,acknowledge:true})).status,409);assert.equal((await api(actor,'/finance/arrangements/'+f.intent.id)).body.intent.reconciliationHoldReason,'CONFLICTING_OUTGOING_PROOFS');
 assert.equal((await api(actor,observationPath(f),'POST',outgoingSigned(f,{outcome:'UNKNOWN'}))).status,201);const page=await api(actor,instructionPath(f));assert.equal(page.body.items.find(i=>i.id===f.instruction.id).state,'HELD_PROVIDER_CONFLICT');assert.equal(page.body.budget,null);assert.equal(await db.sandboxFundingExecutionAttempt.count({where:{instructionId:replacement.body.id}}),0);
});
it('rejects orphan observations, unlinked or counterfeit outcome transitions and actor/transaction substitution in SQL',async()=>{
 const f=await observationFixture(),event=JSON.parse(outgoingSigned(f,{outcome:'UNKNOWN'}).eventBody),data={attemptId:f.attempt.id,eventId:event.eventId,payloadDigest:randomBytes(32).toString('hex'),provider:event.provider,attemptNonce:event.attemptNonce,flow:event.flow,amountPiasters:event.amountPiasters,currency:event.currency,payeeKind:event.payeeKind,payeeId:event.payeeId,outcome:event.outcome,occurredAt:new Date(event.occurredAt),recordedById:actor.id};
 await assert.rejects(db.sandboxFundingOutgoingObservation.create({data}),/Atomic outgoing observation state/);await assert.rejects(db.sandboxFundingInstructionEvent.create({data:{instructionId:f.instruction.id,version:4,state:'REJECTED_NO_FUNDS_MOVED',actorId:actor.id}}),/Linked outgoing evidence/);
 for(const change of [{state:'REJECTED_NO_FUNDS_MOVED'},{actorId:f.payee.id},{version:5}])await assert.rejects(db.$transaction(async tx=>{const o=await tx.sandboxFundingOutgoingObservation.create({data});await tx.sandboxFundingInstructionEvent.create({data:{instructionId:f.instruction.id,version:4,state:'OUTCOME_UNKNOWN',actorId:actor.id,observationId:o.id,...change}});}));
 assert.equal(await db.sandboxFundingOutgoingObservation.count({where:{attemptId:f.attempt.id}}),0);assert.equal(await db.sandboxFundingInstructionEvent.count({where:{instructionId:f.instruction.id}}),3);
});
it('does not invent provider conflict between different partial attempts of the same intent',async()=>{
 const f=await fundedInstructions(),attempts=[];for(let n=0;n<2;n++){const row=await api(actor,instructionPath(f),'POST',await instructionBody(f,5000));assert.equal(row.status,201);assert.equal((await api(f.payee,instructionReview(row.body.id),'POST',{expectedVersion:1,state:'APPROVED'})).status,201);attempts.push(await observationFixture({...f,instruction:row.body}));}
 assert.equal((await api(actor,observationPath(attempts[0]),'POST',outgoingSigned(attempts[0],{outcome:'REJECTED_NO_FUNDS_MOVED'}))).status,201);assert.equal((await api(actor,observationPath(attempts[1]),'POST',outgoingSigned(attempts[1],{outcome:'CONFIRMED'}))).status,201);const view=(await api(actor,'/finance/arrangements/'+f.intent.id)).body.intent;assert.equal(view.reconciliationHoldReason,'OUTGOING_OBSERVATION_UNRECONCILED');assert.equal((await api(actor,instructionPath(f))).body.budget,null);
});
it('preserves late contradictory evidence after an allowed no-funds correction and never presents the correction as a refund',async()=>{
 const f=await observationFixture();assert.equal((await api(actor,observationPath(f),'POST',outgoingSigned(f,{outcome:'REJECTED_NO_FUNDS_MOVED'}))).status,201);const journal=await db.sandboxFinancialJournal.findFirst({where:{intentId:f.intent.id}});await reverse(f,journal);assert.equal((await api(actor,'/finance/arrangements/'+f.intent.id)).body.intent.reconciliationHoldReason,'COMPENSATION_UNRECONCILED');
 assert.equal((await api(actor,observationPath(f),'POST',outgoingSigned(f,{outcome:'CONFIRMED'}))).status,201);const projection=(await api(actor,'/finance/arrangements/'+f.intent.id)).body.intent;assert.equal(projection.reconciliationHoldReason,'CONFLICTING_OUTGOING_PROOFS');assert.equal(projection.platformGoodsLiabilityPiasters,null);assert.equal(projection.financiallyComplete,false);assert.equal((await api(actor,instructionPath(f))).body.budget,null);assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:f.intent.id}}),1);assert.equal(await db.sandboxFinancialJournal.count({where:{intentId:f.intent.id}}),2);
});
it('quarantines changed signed provider event IDs, retaining original evidence and restoring both holds after a no-funds release',async()=>{
 const f=await observationFixture(),original=outgoingSigned(f,{outcome:'REJECTED_NO_FUNDS_MOVED'}),event=JSON.parse(original.eventBody);assert.equal((await api(actor,observationPath(f),'POST',original)).status,201);assert.equal((await api(actor,instructionPath(f))).body.budget.maximumPiasters,10000);
 const changed=outgoingSigned(f,{eventId:event.eventId,outcome:'CONFIRMED'}),key=randomUUID(),race=await Promise.all([api(actor,observationPath(f),'POST',changed,key),api(actor,observationPath(f),'POST',changed,key)]);assert.deepEqual(race.map(r=>r.status),[201,201]);assert.deepEqual(race[0].body,race[1].body);assert.equal(race[0].body.accepted,false);assert.equal(race[0].body.quarantined,true);assert.equal(race[0].body.verifiedFunds,false);assert(!/observationId|attemptId|payloadDigest|recordedById|Nonce|Transaction|signature|provider|eventId/.test(JSON.stringify(race[0].body)));
 assert.deepEqual((await api(f.payee,observationPath(f),'POST',changed)).body,race[0].body);assert.equal(await db.sandboxFundingOutgoingConflict.count({where:{attemptId:f.attempt.id}}),1);assert.equal(await db.sandboxFundingOutgoingObservation.count({where:{attemptId:f.attempt.id}}),1);assert.equal((await db.sandboxFundingOutgoingObservation.findUnique({where:{eventId:event.eventId}})).outcome,'REJECTED_NO_FUNDS_MOVED');
 const page=await api(actor,instructionPath(f));assert.equal(page.body.items[0].state,'HELD_PROVIDER_CONFLICT');assert.equal(page.body.items[0].observationSummary.reservationReleased,false);assert.equal(page.body.items[0].observationSummary.conflictingEvidenceCount,1);assert.equal(page.body.budget,null);assert.equal((await api(actor,'/finance/arrangements/'+f.intent.id)).body.intent.reconciliationHoldReason,'CONFLICTING_OUTGOING_PROOFS');assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:f.intent.id}}),1);assert.equal(await db.auditLog.count({where:{entityId:race[0].body.id,action:'SANDBOX_OUTGOING_EVIDENCE_QUARANTINED'}}),1);
});
it('holds every implicated attempt without requiring or leaking another region scope for a signed event collision',async()=>{
 const f=await observationFixture(),savedRegion=region,savedBranch=branch,otherRegion=await db.region.create({data:{slug:randomUUID(),name:'Synthetic isolated collision region'}}),otherBranch=await db.vendorBranch.create({data:{vendorId:branch.vendorId,regionId:otherRegion.id,label:'Synthetic second region branch',addressText:'Synthetic',latitude:30,longitude:31}});await db.regionMembership.create({data:{userId:actor.id,regionId:otherRegion.id}});let g;
 try{region=otherRegion;branch=otherBranch;g=await observationFixture();}finally{region=savedRegion;branch=savedBranch;}
 const original=outgoingSigned(f,{outcome:'REJECTED_NO_FUNDS_MOVED'}),event=JSON.parse(original.eventBody);assert.equal((await api(actor,observationPath(f),'POST',original)).status,201);
 const observer=await viewer('FINANCE',otherRegion.id);assert.equal((await api(observer,observationPath(f))).status,404);const reported=await api(observer,observationPath(g),'POST',outgoingSigned(g,{eventId:event.eventId,outcome:'UNKNOWN'}));assert.equal(reported.status,201);assert.equal(reported.body.quarantined,true);assert(!JSON.stringify(reported.body).includes(f.attempt.id));assert(!JSON.stringify(reported.body).includes(f.intent.id));
 for(const fixture of [f,g]){const page=await api(actor,instructionPath(fixture));assert.equal(page.body.items[0].state,'HELD_PROVIDER_CONFLICT');assert.equal(page.body.budget,null);assert.equal((await api(actor,'/finance/arrangements/'+fixture.intent.id)).body.intent.reconciliationHoldReason,'CONFLICTING_OUTGOING_PROOFS');assert.equal((await api(actor,observationPath(fixture))).body.summary.conflictingEvidenceCount,1);}
 assert.equal(await db.sandboxFundingOutgoingObservation.count({where:{attemptId:g.attempt.id}}),0);assert.equal((await api(await viewer('FINANCE'),observationPath(g),'POST',outgoingSigned(g,{eventId:event.eventId}))).status,404);
});
it('does not create quarantine holds for forged signatures, stale bodies or incorrect attempt bindings',async()=>{
 const f=await observationFixture(),original=outgoingSigned(f,{outcome:'REJECTED_NO_FUNDS_MOVED'}),event=JSON.parse(original.eventBody);assert.equal((await api(actor,observationPath(f),'POST',original)).status,201);
 const bad=outgoingSigned(f,{eventId:event.eventId,outcome:'CONFIRMED'});bad.signature='outgoing-v1='+'0'.repeat(64);assert.equal((await api(actor,observationPath(f),'POST',bad)).status,400);assert.equal((await api(actor,observationPath(f),'POST',outgoingSigned(f,{eventId:event.eventId,occurredAt:new Date(Date.now()-301000).toISOString()}))).status,400);assert.equal((await api(actor,observationPath(f),'POST',outgoingSigned(f,{eventId:event.eventId,amountPiasters:1}))).status,409);assert.equal(await db.sandboxFundingOutgoingConflict.count({where:{attemptId:f.attempt.id}}),0);assert.equal((await api(actor,instructionPath(f))).body.budget.maximumPiasters,10000);
});
it('keeps quarantined evidence immutable, checks exact raw bindings and forbids correction or later no-funds clearing a collision',async()=>{
 const f=await observationFixture(),body=outgoingSigned(f,{outcome:'REJECTED_NO_FUNDS_MOVED'}),event=JSON.parse(body.eventBody),accepted=await api(actor,observationPath(f),'POST',body);assert.equal(accepted.status,201);const other=JSON.parse(outgoingSigned(f,{eventId:event.eventId,outcome:'CONFIRMED'}).eventBody),data={observationId:accepted.body.id,attemptId:f.attempt.id,payloadDigest:randomBytes(32).toString('hex'),provider:other.provider,attemptNonce:other.attemptNonce,flow:other.flow,amountPiasters:other.amountPiasters,currency:other.currency,payeeKind:other.payeeKind,payeeId:other.payeeId,outcome:other.outcome,occurredAt:new Date(other.occurredAt),recordedById:actor.id};
 const original=await db.sandboxFundingOutgoingObservation.findUnique({where:{id:accepted.body.id}});for(const change of [{attemptNonce:'0'.repeat(64)},{amountPiasters:1},{createdTransactionId:0n},{recordedById:customer.id},{payloadDigest:original.payloadDigest}])await assert.rejects(db.sandboxFundingOutgoingConflict.create({data:{...data,...change}}));
 const quarantined=await api(actor,observationPath(f),'POST',outgoingSigned(f,{eventId:event.eventId,outcome:'CONFIRMED'}));assert.equal(quarantined.status,201);await assert.rejects(db.sandboxFundingOutgoingConflict.update({where:{id:quarantined.body.id},data:{outcome:'UNKNOWN'}}),/append only/);await assert.rejects(db.sandboxFundingOutgoingConflict.delete({where:{id:quarantined.body.id}}),/append only/);
 assert.equal((await api(actor,observationPath(f),'POST',outgoingSigned(f,{outcome:'REJECTED_NO_FUNDS_MOVED'}))).status,201);assert.equal((await api(actor,instructionPath(f))).body.items[0].state,'HELD_PROVIDER_CONFLICT');assert.equal((await api(actor,instructionPath(f))).body.budget,null);const journal=await db.sandboxFinancialJournal.findFirst({where:{intentId:f.intent.id}});await assert.rejects(reverse(f,journal),/Outgoing attempt requires reconciliation/);
});
it('serializes event collision quarantine against a replacement start without losing the hold or posting money',async()=>{
 const f=await observationFixture(),original=outgoingSigned(f,{outcome:'REJECTED_NO_FUNDS_MOVED'}),event=JSON.parse(original.eventBody);assert.equal((await api(actor,observationPath(f),'POST',original)).status,201);const replacement=await api(actor,instructionPath(f),'POST',await instructionBody(f,10000));assert.equal(replacement.status,201);assert.equal((await api(f.payee,instructionReview(replacement.body.id),'POST',{state:'APPROVED',expectedVersion:1})).status,201);
 const [quarantine,start]=await Promise.all([api(actor,observationPath(f),'POST',outgoingSigned(f,{eventId:event.eventId,outcome:'CONFIRMED'})),api(actor,startPath(replacement.body.id),'POST',{expectedVersion:2,acknowledge:true})]);assert.equal(quarantine.status,201);assert.equal(quarantine.body.quarantined,true);assert([201,409].includes(start.status));assert.equal(await db.sandboxFundingExecutionAttempt.count({where:{instructionId:replacement.body.id}}),start.status===201?1:0);assert.equal((await api(actor,instructionPath(f))).body.budget,null);assert.equal((await api(actor,'/finance/arrangements/'+f.intent.id)).body.intent.reconciliationHoldReason,'CONFLICTING_OUTGOING_PROOFS');assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:f.intent.id}}),1);
});
it('orders parent locks for simultaneous cross-attempt collisions and preserves both original canonical events',async()=>{
 const f=await observationFixture(),g=await observationFixture(),first=outgoingSigned(f,{outcome:'REJECTED_NO_FUNDS_MOVED'}),second=outgoingSigned(g,{outcome:'REJECTED_NO_FUNDS_MOVED'});for(const [fixture,body]of [[f,first],[g,second]])assert.equal((await api(actor,observationPath(fixture),'POST',body)).status,201);
 const race=await Promise.all([api(actor,observationPath(f),'POST',outgoingSigned(f,{eventId:JSON.parse(second.eventBody).eventId})),api(actor,observationPath(g),'POST',outgoingSigned(g,{eventId:JSON.parse(first.eventBody).eventId}))]);assert.deepEqual(race.map(r=>r.status),[201,201]);assert(race.every(r=>r.body.quarantined===true));
 for(const fixture of [f,g]){assert.equal(await db.sandboxFundingOutgoingObservation.count({where:{attemptId:fixture.attempt.id}}),1);const summary=(await api(actor,observationPath(fixture))).body.summary;assert.equal(summary.conflictingEvidenceCount,2);assert.equal(summary.reservationReleased,false);assert.equal((await api(actor,instructionPath(fixture))).body.budget,null);}
});

const beneficiaryList=f=>'/finance/beneficiary/attempts?vendorOrderId='+f.intent.vendorOrderId;
const beneficiaryDetail=f=>'/finance/beneficiary/attempts/'+f.attempt.id;
const beneficiaryAck=f=>beneficiaryDetail(f)+'/acknowledgement';
const beneficiaryBody=(f,version=4)=>({expectedVersion:version,amountPiasters:f.attempt.instruction.amountPiasters,acknowledge:true});
const assessmentPath=f=>'/finance/attempts/'+f.attempt.id+'/posting-assessment';
async function beneficiaryFixture(outcome='CONFIRMED'){
 const f=await observationFixture(),merchant=await viewer('MERCHANT');await db.branchMembership.create({data:{userId:merchant.id,branchId:f.attempt.instruction.beneficiaryId}});const proof=outgoingSigned(f,{outcome});assert.equal((await api(actor,observationPath(f),'POST',proof)).status,201);return {...f,merchant,proof};
}
async function acknowledgedPostingFixture(){const f=await beneficiaryFixture();assert.equal((await api(f.merchant,beneficiaryAck(f),'POST',beneficiaryBody(f))).status,201);return f;}
const completionPath=f=>'/finance/attempts/'+f.attempt.id+'/sandbox-completion';
const completionBody={expectedVersion:4,acknowledge:true};
const reviewPath=f=>'/finance/arrangements/'+f.intent.id+'/review-history';
const reviewBody=(expectedVersion=0,state='OPENED',expectedReason='OUTGOING_RESULT_UNKNOWN')=>({expectedVersion,expectedReason,state,acknowledge:true});
it('preserves current-scope exact committed legacy review retries without allowing new unbound-reason commands',async()=>{
 const f=await beneficiaryFixture('UNKNOWN'),key=randomUUID(),body={expectedVersion:0,state:'OPENED',acknowledge:true},row=await db.sandboxFinanceReviewEvent.create({data:{intentId:f.intent.id,version:1,state:'OPENED',reason:'OUTGOING_RESULT_UNKNOWN',actorId:f.payee.id}}),result={version:row.version,state:row.state,reason:row.reason,createdAt:row.createdAt.toISOString(),isSandbox:true,financialEffect:false,holdReleased:false};
 const fingerprint=createHash('sha256').update('finance-review:'+f.intent.id+'{"acknowledge":true,"expectedVersion":0,"state":"OPENED"}').digest('hex');await db.mutationReceipt.create({data:{actorId:f.payee.id,key,fingerprint,result}});
 const replay=await api(f.payee,reviewPath(f),'POST',body,key);assert.equal(replay.status,201);assert.deepEqual(replay.body,result);assert.equal((await api(f.payee,reviewPath(f),'POST',body)).status,400);assert.equal((await api(f.payee,reviewPath(f),'POST',reviewBody(),key)).status,409);assert.equal(await db.sandboxFinanceReviewEvent.count({where:{intentId:f.intent.id}}),1);
 await db.regionMembership.delete({where:{userId_regionId:{userId:f.payee.id,regionId:region.id}}});const denied=await api(f.payee,reviewPath(f),'POST',body,key);assert.equal(denied.status,404);assert.equal(denied.body.reason,undefined);
});
it('binds review commands to the displayed current exception reason even if the case version has not changed',async()=>{
 const f=await beneficiaryFixture('UNKNOWN'),key=randomUUID(),old=await api(actor,reviewPath(f));assert.equal(old.body.latestVersion,0);assert.deepEqual(old.body.allowedStates,['OPENED']);assert.equal(old.body.currentReason,'OUTGOING_RESULT_UNKNOWN');
 assert.equal((await api(actor,reviewPath(f),'POST',{expectedVersion:0,state:'OPENED',acknowledge:true})).status,400);
 assert.equal((await api(actor,observationPath(f),'POST',outgoingSigned(f,{outcome:'CONFIRMED'}))).status,201);assert.equal((await api(actor,observationPath(f),'POST',outgoingSigned(f,{outcome:'REJECTED_NO_FUNDS_MOVED'}))).status,201);
 assert.equal((await api(actor,reviewPath(f),'POST',reviewBody(),key)).status,409);assert.equal(await db.sandboxFinanceReviewEvent.count({where:{intentId:f.intent.id}}),0);assert.equal(await db.mutationReceipt.count({where:{actorId:actor.id,key}}),0);
 const current=await api(actor,reviewPath(f));assert.equal(current.body.latestVersion,0);assert.equal(current.body.currentReason,'PROVIDER_EVIDENCE_CONFLICT');const saved=await api(actor,reviewPath(f),'POST',reviewBody(0,'OPENED',current.body.currentReason),key);assert.equal(saved.status,201);assert.equal(saved.body.reason,'PROVIDER_EVIDENCE_CONFLICT');assert.equal(saved.body.financialEffect,false);assert.equal((await api(actor,'/finance/arrangements/'+f.intent.id)).body.intent.reconciliationHold,true);
});
it('records one immutable finance exception intake with exact-key replay and no money, receipt or hold release',async()=>{
 const f=await beneficiaryFixture('UNKNOWN'),key=randomUUID(),before={transfers:await db.sandboxFundingTransfer.count({where:{intentId:f.intent.id}}),journals:await db.sandboxFinancialJournal.count({where:{intentId:f.intent.id}})},race=await Promise.all([api(actor,reviewPath(f),'POST',reviewBody(),key),api(actor,reviewPath(f),'POST',reviewBody(),key)]);assert.deepEqual(race.map(r=>r.status),[201,201],JSON.stringify(race));assert.deepEqual(race[0].body,race[1].body);assert.equal(race[0].body.reason,'OUTGOING_RESULT_UNKNOWN');assert.equal(race[0].body.version,1);assert.equal(race[0].body.state,'OPENED');assert.equal(race[0].body.financialEffect,false);assert.equal(race[0].body.holdReleased,false);assert.equal(race[0].cache,'no-store');assert(!/actorId|Transaction|proof|nonce|eventId|customerId|phone|destination/.test(JSON.stringify(race[0].body)));assert.equal(await db.auditLog.count({where:{action:'SANDBOX_FINANCE_EXCEPTION_REVIEWED',entityId:f.intent.id}}),1);
 assert.deepEqual({transfers:await db.sandboxFundingTransfer.count({where:{intentId:f.intent.id}}),journals:await db.sandboxFinancialJournal.count({where:{intentId:f.intent.id}})},before);const read=await api(actor,reviewPath(f));assert.equal(read.status,200);assert.equal(read.body.items.length,1);assert.equal(read.body.currentReason,'OUTGOING_RESULT_UNKNOWN');assert.equal(read.body.id,f.intent.id);assert.equal(read.body.latestVersion,1);assert.equal(read.body.reviewEnabled,true);assert(!read.body.allowedStates.includes('REVIEWED_STILL_HELD'));assert((await api(f.payee,reviewPath(f))).body.allowedStates.includes('REVIEWED_STILL_HELD'));assert.equal((await api(actor,'/finance/arrangements/'+f.intent.id)).body.intent.reconciliationHold,true);
});
it('requires current scoped finance review authority, strict inputs and explicit metadata-only states',async()=>{
 const f=await beneficiaryFixture('UNKNOWN');for(const user of [customer,f.merchant,await viewer('RIDER'),await viewer('SUPPORT')]){assert.equal((await api(user,reviewPath(f))).status,403);assert.equal((await api(user,reviewPath(f),'POST',reviewBody())).status,403);}assert.equal((await api(await viewer('FINANCE'),reviewPath(f))).status,404);
 for(const body of [{...reviewBody(),reason:'PROVIDER_EVIDENCE_CONFLICT'},{...reviewBody(),amountPiasters:1},{...reviewBody(),actorId:actor.id}])assert.equal((await api(actor,reviewPath(f),'POST',body)).status,400);
 for(const body of [reviewBody(1),reviewBody(0,'RESOLVED'),{...reviewBody(),acknowledge:false},reviewBody(0,'REVIEWED_STILL_HELD')])assert.equal((await api(actor,reviewPath(f),'POST',body)).status,409);
 assert.equal((await api(actor,reviewPath(f)+'?before=invalid')).status,400);assert.equal((await api(actor,reviewPath(f)+'?regionId='+region.id)).status,400);assert.equal((await api(actor,reviewPath(f)+'?before=1')).status,404);assert.equal(await db.sandboxFinanceReviewEvent.count({where:{intentId:f.intent.id}}),0);
});
it('serializes finance review versions and requires a different opener for reviewed-still-held metadata',async()=>{
 const f=await beneficiaryFixture('UNKNOWN');assert.equal((await api(actor,reviewPath(f),'POST',reviewBody())).status,201);const race=await Promise.all([api(actor,reviewPath(f),'POST',reviewBody(1,'INVESTIGATING')),api(f.payee,reviewPath(f),'POST',reviewBody(1,'AWAITING_EVIDENCE'))]);assert.deepEqual(race.map(r=>r.status).sort(),[201,409]);assert.equal((await api(actor,reviewPath(f),'POST',reviewBody(2,'REVIEWED_STILL_HELD'))).status,409);assert.equal((await api(f.payee,reviewPath(f),'POST',reviewBody(2,'REVIEWED_STILL_HELD'))).status,201);assert.equal((await api(actor,reviewPath(f))).body.items[0].version,3);assert.equal((await api(actor,'/finance/arrangements/'+f.intent.id)).body.intent.reconciliationHold,true);assert.equal(await db.sandboxFundingOutgoingReceipt.count({where:{attemptId:f.attempt.id}}),0);
});
it('derives current exception categories from evidence, correction, binding, stale beneficiary and cancelled goods without inventing resolution',async()=>{
 const clean=await fundedInstructions();assert.equal((await api(actor,reviewPath(clean),'POST',reviewBody())).status,409);
 const conflict=await beneficiaryFixture('UNKNOWN');assert.equal((await api(actor,observationPath(conflict),'POST',outgoingSigned(conflict,{outcome:'CONFIRMED'}))).status,201);assert.equal((await api(actor,observationPath(conflict),'POST',outgoingSigned(conflict,{outcome:'REJECTED_NO_FUNDS_MOVED'}))).status,201);assert.equal((await api(actor,reviewPath(conflict),'POST',reviewBody(0,'OPENED','PROVIDER_EVIDENCE_CONFLICT'))).body.reason,'PROVIDER_EVIDENCE_CONFLICT');
 const corrected=await fundedInstructions(),journal=await db.sandboxFinancialJournal.findFirstOrThrow({where:{intentId:corrected.intent.id}});await reverse(corrected,journal);assert.equal((await api(actor,reviewPath(corrected),'POST',reviewBody(0,'OPENED','COMPENSATION_UNRECONCILED'))).body.reason,'COMPENSATION_UNRECONCILED');
 const unbound=await fundedInstructions();await post(unbound,'PLATFORM_TO_MERCHANT',1);assert.equal((await api(actor,reviewPath(unbound),'POST',reviewBody(0,'OPENED','UNBOUND_FINANCIAL_FACTS'))).body.reason,'UNBOUND_FINANCIAL_FACTS');
 const legacy=await fundedInstructions(),legacyUser=await viewer('RIDER'),legacyRider=await db.rider.create({data:{userId:legacyUser.id,regionId:region.id,vehicleType:'CAR'}});await db.merchantPayment.create({data:{vendorOrderId:legacy.intent.vendorOrderId,riderId:legacyRider.id,amountPiasters:10000,status:'PAID',paidAt:new Date(),idempotencyKey:randomUUID()}});assert.equal((await api(actor,reviewPath(legacy),'POST',reviewBody(0,'OPENED','LEGACY_MERCHANT_PAYMENT'))).body.reason,'LEGACY_MERCHANT_PAYMENT');
 const stale=await acknowledgedPostingFixture();await db.branchMembership.delete({where:{userId_branchId:{userId:stale.merchant.id,branchId:branch.id}}});assert.equal((await api(actor,reviewPath(stale),'POST',reviewBody(0,'OPENED','BENEFICIARY_AUTHORITY_CHANGED'))).body.reason,'BENEFICIARY_AUTHORITY_CHANGED');
 const cancelled=await fundedInstructions(),v=await db.vendorOrder.findUniqueOrThrow({where:{id:cancelled.intent.vendorOrderId}});assert.equal((await api(customer,'/orders/'+v.orderId+'/cancellation-requests','POST',{reason:'Synthetic finance case only'})).status,201);assert.equal((await api(actor,reviewPath(cancelled),'POST',reviewBody(0,'OPENED','CANCELLED_GOODS_REVIEW'))).body.reason,'CANCELLED_GOODS_REVIEW');assert.equal((await api(actor,'/finance/arrangements/'+cancelled.intent.id)).body.intent.financiallyComplete,false);
});
it('keeps review metadata independent of provider/write gates and exact current exception facts',async()=>{
 const f=await beneficiaryFixture('UNKNOWN');process.env.FINANCE_SANDBOX_OUTGOING_ENABLED='false';process.env.FINANCE_SANDBOX_MOCK_PROVIDER_ENABLED='false';try{assert.equal((await api(actor,reviewPath(f),'POST',reviewBody())).status,201);process.env.FINANCE_SANDBOX_WRITES_ENABLED='false';try{const disabled=await api(actor,reviewPath(f));assert.equal(disabled.status,200);assert.equal(disabled.body.reviewEnabled,false);assert.deepEqual(disabled.body.allowedStates,[]);assert.equal((await api(actor,reviewPath(f),'POST',reviewBody(1,'INVESTIGATING'))).status,503);}finally{process.env.FINANCE_SANDBOX_WRITES_ENABLED='true';}}finally{process.env.FINANCE_SANDBOX_OUTGOING_ENABLED='true';process.env.FINANCE_SANDBOX_MOCK_PROVIDER_ENABLED='true';}
 assert.equal((await api(actor,observationPath(f),'POST',outgoingSigned(f,{outcome:'CONFIRMED'}))).status,201);assert.equal((await api(f.merchant,beneficiaryAck(f),'POST',beneficiaryBody(f,5))).status,201);assert.equal((await api(f.payee,completionPath(f),'POST',{expectedVersion:5,acknowledge:true})).status,201);const read=await api(actor,reviewPath(f));assert.equal(read.body.currentReason,null);assert.equal(read.body.items[0].state,'OPENED');assert.deepEqual(read.body.allowedStates,[]);assert.equal((await api(actor,reviewPath(f),'POST',reviewBody(1,'INVESTIGATING'))).status,409);assert.equal((await api(actor,'/finance/arrangements/'+f.intent.id)).body.intent.reconciliationHold,false);
});
it('guards raw finance review context, actor, transaction, reason, version and immutable history',async()=>{
 const f=await beneficiaryFixture('UNKNOWN'),data={intentId:f.intent.id,version:1,state:'OPENED',reason:'OUTGOING_RESULT_UNKNOWN',actorId:actor.id};for(const change of [{actorId:customer.id},{createdTransactionId:0n},{reason:'PROVIDER_EVIDENCE_CONFLICT'},{version:2},{state:'RESOLVED'}])await assert.rejects(db.sandboxFinanceReviewEvent.create({data:{...data,...change}}));const row=await db.sandboxFinanceReviewEvent.create({data});await assert.rejects(db.sandboxFinanceReviewEvent.update({where:{intentId_version:{intentId:f.intent.id,version:row.version}},data:{state:'INVESTIGATING'}}),/append only/);await assert.rejects(db.sandboxFinanceReviewEvent.delete({where:{intentId_version:{intentId:f.intent.id,version:row.version}}}),/append only/);assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:f.intent.id}}),1);
});
it('bounds finance review activity per actor-arrangement while retaining stable history and exact-key replay',async()=>{
 const f=await beneficiaryFixture('UNKNOWN'),key=randomUUID(),first=await api(actor,reviewPath(f),'POST',reviewBody(),key);assert.equal(first.status,201);for(let version=1;version<20;version++)assert.equal((await api(actor,reviewPath(f),'POST',reviewBody(version,version%2?'INVESTIGATING':'AWAITING_EVIDENCE'))).status,201);assert.equal((await api(actor,reviewPath(f),'POST',reviewBody(20,'AWAITING_BUSINESS_DECISION'))).status,429);assert.deepEqual((await api(actor,reviewPath(f),'POST',reviewBody(),key)).body,first.body);assert.equal((await api(f.payee,reviewPath(f),'POST',reviewBody(20,'AWAITING_BUSINESS_DECISION'))).status,201);
 const page=await api(actor,reviewPath(f));assert.equal(page.body.items.length,20);assert.equal(page.body.nextBefore,2);const older=await api(actor,reviewPath(f)+'?before=2');assert.equal(older.body.items.length,1);assert.equal(older.body.items[0].version,1);assert.equal(older.body.nextBefore,null);assert.equal(older.body.latestVersion,21);assert.equal(older.body.latestState,'AWAITING_BUSINESS_DECISION');assert.equal((await api(actor,reviewPath(f)+'?before=999')).status,404);const g=await beneficiaryFixture('UNKNOWN');assert.equal((await api(actor,reviewPath(g),'POST',reviewBody())).status,201);
});
it('rechecks finance review authority after a history snapshot before publishing current exceptions',async()=>{
 const f=await beneficiaryFixture('UNKNOWN');await api(f.payee,reviewPath(f),'POST',reviewBody());const service=app.get(PrismaService),original=service.$transaction.bind(service);let release,entered;const arrived=new Promise(r=>{entered=r;}),waiting=new Promise(r=>{release=r;});service.$transaction=async(...args)=>{const value=await original(...args);entered();await waiting;return value;};try{const pending=api(f.payee,reviewPath(f));await arrived;await db.regionMembership.delete({where:{userId_regionId:{userId:f.payee.id,regionId:region.id}}});release();const denied=await pending;assert.equal(denied.status,404);assert.equal(denied.body.items,undefined);}finally{release();service.$transaction=original;}
});
it('atomically posts one exact signed-mock merchant movement with balanced books and concurrent exact-key replay',async()=>{
 const f=await acknowledgedPostingFixture(),key=randomUUID(),race=await Promise.all([api(f.payee,completionPath(f),'POST',completionBody,key),api(f.payee,completionPath(f),'POST',completionBody,key)]);assert.deepEqual(race.map(r=>r.status),[201,201],JSON.stringify(race));assert.deepEqual(race[0].body,race[1].body);assert.equal(race[0].body.state,'EXECUTED');assert.equal(race[0].body.version,5);assert.equal(race[0].body.financialPosting,true);assert.equal(race[0].body.verifiedFunds,true);assert.equal(race[0].body.providerRequestSent,false);assert.equal(race[0].cache,'no-store');
 const receipt=await db.sandboxFundingOutgoingReceipt.findUniqueOrThrow({where:{attemptId:f.attempt.id},include:{transfer:{include:{journal:{include:{lines:true}}}}}});assert.equal(receipt.transfer.amountPiasters,10000);assert.equal(receipt.transfer.flow,'PLATFORM_TO_MERCHANT');assert.equal(receipt.transfer.journal.lines.length,4);for(const book of ['PLATFORM','EXTERNAL_MEMO'])assert.equal(receipt.transfer.journal.lines.filter(l=>l.book===book).reduce((n,l)=>n+(l.side==='DEBIT'?1:-1)*l.amountPiasters,0),0);
 assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:f.intent.id}}),2);assert.equal(await db.auditLog.count({where:{action:'SANDBOX_OUTGOING_POSTED',entityId:f.attempt.id}}),1);assert.equal((await api(f.payee,completionPath(f),'POST',completionBody)).status,409);assert.equal((await api(f.payee,completionPath(f),'POST',{...completionBody,expectedVersion:5},key)).status,409);
 const projected=(await api(f.payee,'/finance/arrangements/'+f.intent.id)).body.intent;assert.equal(projected.reconciliationHold,false);assert.equal(projected.platformGoodsLiabilityPiasters,0);assert.equal(projected.merchantDuePiasters,0);assert.equal(projected.financiallyComplete,false);assert.equal((await api(f.payee,instructionPath(f))).body.items[0].state,'EXECUTED');assert.equal((await api(f.payee,assessmentPath(f))).body.reasons.includes('ALREADY_POSTED'),true);
 await assert.rejects(db.sandboxFundingOutgoingReceipt.update({where:{attemptId:f.attempt.id},data:{instructionVersion:6}}),/append only/);await assert.rejects(db.sandboxFundingOutgoingReceipt.delete({where:{attemptId:f.attempt.id}}),/append only/);
});
it('rejects outgoing posting without current independent finance, exact version, beneficiary receipt and sandbox gates',async()=>{
 const f=await acknowledgedPostingFixture();for(const user of [customer,f.merchant,await viewer('RIDER'),await viewer('SUPPORT')])assert.equal((await api(user,completionPath(f),'POST',completionBody)).status,403);assert.equal((await api(actor,completionPath(f),'POST',completionBody)).status,409);assert.equal((await api(await viewer('FINANCE'),completionPath(f),'POST',completionBody)).status,404);
 for(const body of [{...completionBody,expectedVersion:5},{...completionBody,acknowledge:false},{...completionBody,amountPiasters:1}])assert([400,409].includes((await api(f.payee,completionPath(f),'POST',body)).status));
 process.env.FINANCE_SANDBOX_OUTGOING_ENABLED='false';try{assert.equal((await api(f.payee,completionPath(f),'POST',completionBody)).status,503);}finally{process.env.FINANCE_SANDBOX_OUTGOING_ENABLED='true';}
 const g=await beneficiaryFixture();assert.equal((await api(g.payee,completionPath(g),'POST',completionBody)).status,409);
 await db.branchMembership.delete({where:{userId_branchId:{userId:f.merchant.id,branchId:branch.id}}});assert.equal((await api(f.payee,completionPath(f),'POST',completionBody)).status,409);assert.equal(await db.sandboxFundingOutgoingReceipt.count({where:{attemptId:f.attempt.id}}),0);
});
it('posts partial original-Rider reimbursement after closure and cancellation without COD, fees or active-reservation credit',async()=>{
 const rider=await riderFixture('PLATFORM_RIDER',6000);await advance(rider);const funded=await fundedInstructions(rider),row=await api(actor,instructionPath(funded),'POST',await instructionBody(funded,3000));assert.equal(row.status,201);assert.equal((await api(funded.payee,instructionReview(row.body.id),'POST',{expectedVersion:1,state:'APPROVED'})).status,201);const f=await observationFixture({...funded,instruction:row.body});assert.equal((await api(actor,observationPath(f),'POST',outgoingSigned(f,{outcome:'CONFIRMED'}))).status,201);assert.equal((await api(rider.user,beneficiaryAck(f),'POST',beneficiaryBody(f))).status,201);await db.dispatchAssignment.update({where:{orderId:rider.orderId},data:{active:false}});await db.rider.update({where:{id:rider.rider.id},data:{status:'SUSPENDED',online:false}});assert.equal((await api(customer,'/orders/'+rider.orderId+'/cancellation-requests','POST',{reason:'Synthetic canonical historical recovery'})).status,201);
 assert.equal((await api(f.payee,completionPath(f),'POST',completionBody)).status,201);assert.equal(await riderReservedCash(db,rider.rider.id,[]),3000);assert.equal(await riderReservedCash(db,rider.rider.id,[{id:rider.orderId,productsTotalPiasters:10000}]),10000);const other=await viewer('RIDER'),otherRider=await db.rider.create({data:{userId:other.id,regionId:region.id,vehicleType:'CAR'}});assert.equal(await riderReservedCash(db,otherRider.id,[]),0);
 const projected=(await api(f.payee,'/finance/arrangements/'+f.intent.id)).body.intent;assert.equal(projected.riderReimbursementDuePiasters,3000);assert.equal(projected.platformGoodsLiabilityPiasters,7000);assert.equal(projected.customerCodGoodsDuePiasters,0);assert.equal(projected.financiallyComplete,false);
 assert.equal((await api(actor,observationPath(f),'POST',outgoingSigned(f,{outcome:'REJECTED_NO_FUNDS_MOVED'}))).status,201);assert.equal(await riderReservedCash(db,rider.rider.id,[]),6000);assert.equal((await api(f.payee,'/finance/arrangements/'+f.intent.id)).body.intent.platformGoodsLiabilityPiasters,null);assert.equal(await db.sandboxFundingOutgoingReceipt.count({where:{attemptId:f.attempt.id}}),1);
});
it('retains later benign and conflicting results after posting without duplicate or erased journal history',async()=>{
 const f=await acknowledgedPostingFixture(),key=randomUUID(),posted=await api(f.payee,completionPath(f),'POST',completionBody,key);assert.equal(posted.status,201,JSON.stringify(posted.body));for(const outcome of ['UNKNOWN','CONFIRMED']){assert.equal((await api(actor,observationPath(f),'POST',outgoingSigned(f,{outcome}))).status,201);assert.equal((await api(f.payee,instructionPath(f))).body.items[0].state,'EXECUTED');assert.equal((await api(f.payee,'/finance/arrangements/'+f.intent.id)).body.intent.reconciliationHold,false);}
 assert.equal((await api(actor,observationPath(f),'POST',outgoingSigned(f,{eventId:JSON.parse(f.proof.eventBody).eventId,outcome:'UNKNOWN'}))).body.quarantined,true);assert.equal((await api(f.payee,instructionPath(f))).body.items[0].state,'HELD_PROVIDER_CONFLICT');const projection=(await api(f.payee,'/finance/arrangements/'+f.intent.id)).body.intent;assert.equal(projection.reconciliationHoldReason,'CONFLICTING_OUTGOING_PROOFS');assert.equal(projection.platformGoodsLiabilityPiasters,null);assert.deepEqual((await api(f.payee,completionPath(f),'POST',completionBody,key)).body,posted.body);assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:f.intent.id}}),2);assert.equal(await db.sandboxFinancialJournal.count({where:{intentId:f.intent.id}}),2);
});
it('posts two independently acknowledged partial attempts without double reservation subtraction and preserves their remaining budget',async()=>{
 const funded=await fundedInstructions(),attempts=[];for(const amount of [6000,2000]){const row=await api(actor,instructionPath(funded),'POST',await instructionBody(funded,amount));assert.equal(row.status,201);assert.equal((await api(funded.payee,instructionReview(row.body.id),'POST',{expectedVersion:1,state:'APPROVED'})).status,201);attempts.push(await observationFixture({...funded,instruction:row.body}));}const merchant=await viewer('MERCHANT');await db.branchMembership.create({data:{userId:merchant.id,branchId:branch.id}});
 for(const f of attempts){assert.equal((await api(actor,observationPath(f),'POST',outgoingSigned(f,{outcome:'CONFIRMED'}))).status,201);assert.equal((await api(merchant,beneficiaryAck(f),'POST',beneficiaryBody(f))).status,201);}
 for(const f of attempts){const read=await api(f.payee,assessmentPath(f));assert.equal(read.body.prerequisitesSatisfied,true,JSON.stringify(read.body));assert.equal((await api(f.payee,completionPath(f),'POST',completionBody)).status,201);}
 const page=await api(funded.payee,instructionPath(funded));assert.equal(page.body.budget.maximumPiasters,2000);const projection=(await api(funded.payee,'/finance/arrangements/'+funded.intent.id)).body.intent;assert.equal(projection.platformGoodsLiabilityPiasters,2000);assert.equal(projection.merchantDuePiasters,2000);assert.equal(projection.goodsSettled,false);
});
it('rejects raw outgoing orphan transfers and counterfeit receipt/event links atomically',async()=>{
 const f=await acknowledgedPostingFixture();await assert.rejects(post(f,'PLATFORM_TO_MERCHANT',10000,lines=>lines,{verificationMethod:'SANDBOX_PROVIDER',verificationReference:'mock:'+JSON.parse(f.proof.eventBody).eventId,recordedById:f.payee.id}),/Canonical outgoing receipt/);
 await assert.rejects(db.sandboxFundingInstructionEvent.create({data:{instructionId:f.instruction.id,version:5,state:'EXECUTED',actorId:f.payee.id}}),/Linked outgoing evidence/);
 const transfer=await db.sandboxFundingTransfer.findFirstOrThrow({where:{intentId:f.intent.id}});await assert.rejects(db.sandboxFundingOutgoingReceipt.create({data:{attemptId:f.attempt.id,transferId:transfer.id,instructionVersion:4,recordedById:f.payee.id}}));assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:f.intent.id}}),1);assert.equal(await db.sandboxFundingOutgoingReceipt.count({where:{attemptId:f.attempt.id}}),0);
});
it('serializes canonical completion against quarantine and preserves a possible posted movement under a durable hold',async()=>{
 const f=await acknowledgedPostingFixture(),race=await Promise.all([api(f.payee,completionPath(f),'POST',completionBody),api(actor,observationPath(f),'POST',outgoingSigned(f,{eventId:JSON.parse(f.proof.eventBody).eventId,outcome:'UNKNOWN'}))]);assert([201,409].includes(race[0].status),JSON.stringify(race));assert.equal(race[1].status,201);assert.equal(race[1].body.quarantined,true);assert.equal(await db.sandboxFundingOutgoingReceipt.count({where:{attemptId:f.attempt.id}}),race[0].status===201?1:0);const projection=(await api(f.payee,'/finance/arrangements/'+f.intent.id)).body.intent;assert.equal(projection.reconciliationHoldReason,'CONFLICTING_OUTGOING_PROOFS');assert.equal(projection.platformGoodsLiabilityPiasters,null);assert.equal(projection.financiallyComplete,false);
});
async function rawOutgoing(f,change={},eventChange={},withEvent=true){return db.$transaction(async tx=>{
 const h=f.attempt.instruction,prior=await tx.sandboxFundingTransfer.findMany({where:{intentId:f.intent.id}}),proof=await tx.sandboxFundingBeneficiaryAcknowledgement.findUniqueOrThrow({where:{attemptId:f.attempt.id},include:{providerObservation:true}});
 const transfer=await tx.sandboxFundingTransfer.create({data:{...data(f,h.flow,h.amountPiasters),verificationMethod:'SANDBOX_PROVIDER',verificationReference:'mock:'+proof.providerObservation.eventId,recordedById:f.payee.id}}),plan=transferJournal(f.dto,fact(f,transfer),prior.map(t=>fact(f,t)));
 await tx.sandboxFinancialJournal.create({data:{intentId:f.intent.id,transferId:transfer.id,lines:{create:plan.lines.map(({book,account,side,amountPiasters})=>({book,account,side,amountPiasters}))}}});
 const receipt=await tx.sandboxFundingOutgoingReceipt.create({data:{attemptId:f.attempt.id,transferId:transfer.id,instructionVersion:4,recordedById:f.payee.id,...change}});
 if(withEvent)await tx.sandboxFundingInstructionEvent.create({data:{instructionId:h.id,version:5,state:'EXECUTED',actorId:f.payee.id,outgoingReceiptAttemptId:f.attempt.id,...eventChange}});return receipt;
},{timeout:15000});}
it('enforces raw outgoing receipt transaction, independent actor, version and linked executed event without orphaned facts',async()=>{
 const f=await acknowledgedPostingFixture();for(const change of [{instructionVersion:5},{recordedById:actor.id},{recordedById:customer.id},{createdTransactionId:0n}])await assert.rejects(rawOutgoing(f,change));
 await assert.rejects(rawOutgoing(f,{}, {},false),/Atomic executed outgoing event/);for(const event of [{state:'OUTCOME_UNKNOWN'},{actorId:actor.id},{version:6}])await assert.rejects(rawOutgoing(f,{},event));assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:f.intent.id}}),1);assert.equal(await db.sandboxFundingOutgoingReceipt.count({where:{attemptId:f.attempt.id}}),0);
 await rawOutgoing(f);assert.equal(await db.sandboxFundingOutgoingReceipt.count({where:{attemptId:f.attempt.id}}),1);
});
it('serializes different-key completion contenders and denies exact committed receipts after finance revocation',async()=>{
 const f=await acknowledgedPostingFixture(),keys=[randomUUID(),randomUUID()],race=await Promise.all(keys.map(k=>api(f.payee,completionPath(f),'POST',completionBody,k)));assert.deepEqual(race.map(r=>r.status).sort(),[201,409]);assert.equal(await db.sandboxFundingOutgoingReceipt.count({where:{attemptId:f.attempt.id}}),1);const key=keys[race.findIndex(r=>r.status===201)];await db.regionMembership.delete({where:{userId_regionId:{userId:f.payee.id,regionId:region.id}}});const denied=await api(f.payee,completionPath(f),'POST',completionBody,key);assert.equal(denied.status,404);assert.equal(denied.body.transferId,undefined);
});
it('refreshes benign changed instruction versions and refuses held or unbound completion without consuming the key',async()=>{
 const f=await acknowledgedPostingFixture(),key=randomUUID();assert.equal((await api(actor,observationPath(f),'POST',outgoingSigned(f,{outcome:'UNKNOWN'}))).status,201);assert.equal((await api(f.payee,completionPath(f),'POST',completionBody,key)).status,409);assert.equal(await db.mutationReceipt.count({where:{actorId:f.payee.id,key}}),0);assert.equal((await api(f.payee,completionPath(f),'POST',{expectedVersion:5,acknowledge:true},key)).status,201);
 const g=await acknowledgedPostingFixture();await post(g,'PLATFORM_TO_MERCHANT',1);assert.equal((await api(g.payee,completionPath(g),'POST',completionBody)).status,409);const held=await acknowledgedPostingFixture();assert.equal((await api(actor,observationPath(held),'POST',outgoingSigned(held,{outcome:'REJECTED_NO_FUNDS_MOVED'}))).status,201);assert.equal((await api(held.payee,completionPath(held),'POST',{expectedVersion:5,acknowledge:true})).status,409);
});
it('aborts an old serializable Rider cash snapshot after read-committed late quarantine reinstates the full historical advance',async()=>{
 const rider=await riderFixture('PLATFORM_RIDER',6000);await advance(rider);const funded=await fundedInstructions(rider),row=await api(actor,instructionPath(funded),'POST',await instructionBody(funded,6000));assert.equal(row.status,201);assert.equal((await api(funded.payee,instructionReview(row.body.id),'POST',{expectedVersion:1,state:'APPROVED'})).status,201);const f=await observationFixture({...funded,instruction:row.body}),body=outgoingSigned(f,{outcome:'CONFIRMED'});assert.equal((await api(actor,observationPath(f),'POST',body)).status,201);assert.equal((await api(rider.user,beneficiaryAck(f),'POST',beneficiaryBody(f))).status,201);await db.dispatchAssignment.update({where:{orderId:rider.orderId},data:{active:false}});assert.equal((await api(f.payee,completionPath(f),'POST',completionBody)).status,201);assert.equal(await riderReservedCash(db,rider.rider.id,[]),0);const completedAssessment=(await api(f.payee,assessmentPath(f))).body;assert(completedAssessment.reasons.includes('ALREADY_POSTED'));assert(!completedAssessment.reasons.includes('BENEFICIARY_DIRECTION_MISMATCH'));assert.equal(completedAssessment.beneficiaryDuePiasters,0);
 let release,entered;const arrived=new Promise(r=>{entered=r;}),waiting=new Promise(r=>{release=r;});const stale=db.$transaction(async tx=>{assert.equal(await riderReservedCash(tx,rider.rider.id,[]),0);entered();await waiting;return tx.$queryRaw`SELECT id FROM "Rider" WHERE id=${rider.rider.id} FOR UPDATE`;},{isolationLevel:'Serializable',timeout:15000});const rejected=assert.rejects(stale,e=>e.code==='P2034'||e.code==='P2010'&&e.meta?.code==='40001');
 try{await arrived;const incoming=JSON.parse(outgoingSigned(f,{eventId:JSON.parse(body.eventBody).eventId,outcome:'UNKNOWN'}).eventBody),original=await db.sandboxFundingOutgoingObservation.findFirstOrThrow({where:{attemptId:f.attempt.id}});await db.sandboxFundingOutgoingConflict.create({data:{observationId:original.id,attemptId:f.attempt.id,payloadDigest:randomBytes(32).toString('hex'),provider:incoming.provider,attemptNonce:incoming.attemptNonce,flow:incoming.flow,amountPiasters:incoming.amountPiasters,currency:'EGP',payeeKind:incoming.payeeKind,payeeId:incoming.payeeId,outcome:incoming.outcome,occurredAt:new Date(incoming.occurredAt),recordedById:actor.id}});}finally{release();}await rejected;assert.equal(await riderReservedCash(db,rider.rider.id,[]),6000);
});
it('assesses exact acknowledged outgoing prerequisites without money, receipts, audits or technical fence mutations',async()=>{
 const f=await acknowledgedPostingFixture(),before={transfers:await db.sandboxFundingTransfer.count(),journals:await db.sandboxFinancialJournal.count(),receipts:await db.mutationReceipt.count(),audits:await db.auditLog.count(),fence:(await db.sandboxFinanceMutationFence.findUniqueOrThrow({where:{intentId:f.intent.id}})).revision};
 for(let n=0;n<2;n++){const read=await api(f.payee,assessmentPath(f));assert.equal(read.status,200,JSON.stringify(read.body));assert.equal(read.cache,'no-store');assert.equal(read.body.prerequisitesSatisfied,true);assert.deepEqual(read.body.reasons,[]);assert.equal(read.body.state,'PROVIDER_CONFIRMED');assert.equal(read.body.amountPiasters,10000);assert.equal(read.body.platformFundsPiasters,10000);assert.equal(read.body.beneficiaryDuePiasters,10000);assert.equal(read.body.otherReservationsPiasters,0);assert.equal(read.body.availableForAttemptPiasters,10000);for(const field of ['verifiedFunds','financialPosting','canPost','providerRequestSent'])assert.equal(read.body[field],false);assert.equal(read.body.outgoingPostingImplemented,true);assert.equal(read.body.completionEnabled,true);assert.equal(read.body.isSandbox,true);assert(Number.isFinite(Date.parse(read.body.assessedAt)));assert(!/providerObservationId|actorId|nonce|payloadDigest|signature|eventId|customerId|orderId|destination|phone|Transaction|revision/.test(JSON.stringify(read.body)));}
 assert.deepEqual({transfers:await db.sandboxFundingTransfer.count(),journals:await db.sandboxFinancialJournal.count(),receipts:await db.mutationReceipt.count(),audits:await db.auditLog.count(),fence:(await db.sandboxFinanceMutationFence.findUniqueOrThrow({where:{intentId:f.intent.id}})).revision},before);
 assert.equal((await api(f.payee,assessmentPath(f),'POST',{acknowledge:true})).status,404);
});
it('requires independent current finance scope for outgoing assessment and refuses beneficiary or amount query overrides',async()=>{
 const f=await acknowledgedPostingFixture();assert.equal((await api(null,assessmentPath(f))).status,401);
 for(const user of [customer,f.merchant,await viewer('RIDER'),await viewer('SUPPORT')])assert.equal((await api(user,assessmentPath(f))).status,403);
 assert.equal((await api(await viewer('FINANCE'),assessmentPath(f))).status,404);assert.equal((await api(await viewer('SUPER_ADMIN'),assessmentPath(f))).body.prerequisitesSatisfied,true);
 const observer=await api(actor,assessmentPath(f));assert.equal(observer.status,200);assert(observer.body.reasons.includes('INDEPENDENT_FINANCE_REVIEWER_REQUIRED'));assert.equal(observer.body.prerequisitesSatisfied,false);
 for(const suffix of ['?amountPiasters=1','?beneficiaryId=attacker','?expectedVersion=4','?regionId='+region.id])assert.equal((await api(f.payee,assessmentPath(f)+suffix)).status,400);
 assert.equal((await api(f.payee,'/finance/attempts/missing/posting-assessment')).status,404);
});
it('keeps posting assessment read-only when outgoing/provider/write gates are disabled and fails closed outside sandbox reads',async()=>{
 const f=await acknowledgedPostingFixture(),names=['FINANCE_SANDBOX_OUTGOING_ENABLED','FINANCE_SANDBOX_WRITES_ENABLED','FINANCE_SANDBOX_MOCK_PROVIDER_ENABLED'],saved=names.map(k=>process.env[k]);
 try{for(const key of names)process.env[key]='false';const read=await api(f.payee,assessmentPath(f));assert.equal(read.status,200);assert.equal(read.body.prerequisitesSatisfied,true);assert.equal(read.body.canPost,false);assert.equal(read.body.completionEnabled,false);}finally{names.forEach((k,n)=>process.env[k]=saved[n]);}
 process.env.FINANCE_SANDBOX_ENABLED='false';try{assert.equal((await api(f.payee,assessmentPath(f))).status,503);}finally{process.env.FINANCE_SANDBOX_ENABLED='true';}
 process.env.NODE_ENV='production';try{assert.equal((await api(f.payee,assessmentPath(f))).status,503);}finally{process.env.NODE_ENV='test';}
 process.env.DATABASE_URL=normal.href;try{assert.equal((await api(f.payee,assessmentPath(f))).status,503);}finally{process.env.DATABASE_URL=target.href;}
});
it('explains missing beneficiary acknowledgement and non-success outgoing outcomes without releasing holds',async()=>{
 for(const outcome of ['UNKNOWN','REJECTED_NO_FUNDS_MOVED','CONFIRMED']){const f=await beneficiaryFixture(outcome),read=await api(f.payee,assessmentPath(f));assert.equal(read.status,200);assert.equal(read.body.prerequisitesSatisfied,false);assert(read.body.reasons.includes('BENEFICIARY_ACKNOWLEDGEMENT_REQUIRED'));assert.equal(read.body.reasons.includes('PROVIDER_SUCCESS_REQUIRED'),outcome!=='CONFIRMED');assert.equal(read.body.canPost,false);assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:f.intent.id}}),1);}
});
it('invalidates assessment after beneficiary authority revocation and preserves the immutable receipt',async()=>{
 const f=await acknowledgedPostingFixture();await db.branchMembership.delete({where:{userId_branchId:{userId:f.merchant.id,branchId:branch.id}}});let read=await api(f.payee,assessmentPath(f));assert.equal(read.status,200);assert(read.body.reasons.includes('BENEFICIARY_AUTHORITY_CHANGED'));assert.equal(read.body.prerequisitesSatisfied,false);assert.equal(await db.sandboxFundingBeneficiaryAcknowledgement.count({where:{attemptId:f.attempt.id}}),1);
 await db.branchMembership.create({data:{userId:f.merchant.id,branchId:branch.id}});assert.equal((await api(f.payee,assessmentPath(f))).body.prerequisitesSatisfied,true);
 await db.user.update({where:{id:f.merchant.id},data:{isActive:false}});read=await api(f.payee,assessmentPath(f));assert(read.body.reasons.includes('BENEFICIARY_AUTHORITY_CHANGED'));
});
it('preserves valid historical assessment after cancellation and original maker revocation without authorizing a new send',async()=>{
 const f=await acknowledgedPostingFixture(),v=await db.vendorOrder.findUniqueOrThrow({where:{id:f.intent.vendorOrderId}});assert.equal((await api(customer,'/orders/'+v.orderId+'/cancellation-requests','POST',{reason:'Synthetic assessment after movement'})).status,201);
 await db.regionMembership.delete({where:{userId_regionId:{userId:actor.id,regionId:region.id}}});try{const read=await api(f.payee,assessmentPath(f));assert.equal(read.status,200);assert.equal(read.body.prerequisitesSatisfied,true);assert.equal(read.body.canPost,false);assert.equal((await api(actor,assessmentPath(f))).status,404);}finally{await db.regionMembership.create({data:{userId:actor.id,regionId:region.id}});}
 assert.equal((await api(f.payee,instructionPath(f))).body.budget,null);assert.equal((await api(f.payee,'/finance/arrangements/'+f.intent.id)).body.intent.financiallyComplete,false);
});
it('retains an exact acknowledgement after benign later observations and blocks canonical contradictions and quarantine',async()=>{
 for(const kind of ['UNKNOWN','CONFIRMED','CONTRADICTION','QUARANTINE']){const f=await acknowledgedPostingFixture();const changes=kind==='QUARANTINE'?{eventId:JSON.parse(f.proof.eventBody).eventId,outcome:'UNKNOWN'}:{outcome:kind==='CONTRADICTION'?'REJECTED_NO_FUNDS_MOVED':kind};assert.equal((await api(actor,observationPath(f),'POST',outgoingSigned(f,changes))).status,201);const read=await api(f.payee,assessmentPath(f));assert.equal(read.status,200);const held=['CONTRADICTION','QUARANTINE'].includes(kind);assert.equal(read.body.prerequisitesSatisfied,!held);assert.equal(read.body.reasons.includes('CONFLICTING_OUTGOING_PROOFS'),held);if(held)assert.equal(read.body.availableForAttemptPiasters,null);assert.equal(await db.sandboxFundingBeneficiaryAcknowledgement.count({where:{attemptId:f.attempt.id}}),1);assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:f.intent.id}}),1);}
});
it('treats unbound storage facts and arithmetic corrections as assessment blockers with unavailable balance fields',async()=>{
 const f=await acknowledgedPostingFixture();await post(f,'PLATFORM_TO_MERCHANT',1000);const read=await api(f.payee,assessmentPath(f));assert.equal(read.status,200,JSON.stringify(read.body));assert(read.body.reasons.includes('UNBOUND_FINANCIAL_FACTS'));assert.equal(read.body.prerequisitesSatisfied,false);assert.equal(read.body.platformFundsPiasters,null);assert.equal(read.body.beneficiaryDuePiasters,null);
 const g=await beneficiaryFixture('REJECTED_NO_FUNDS_MOVED'),journal=await db.sandboxFinancialJournal.findFirstOrThrow({where:{intentId:g.intent.id}});await reverse(g,journal);const corrected=await api(g.payee,assessmentPath(g));assert(corrected.body.reasons.includes('COMPENSATION_UNRECONCILED'));assert.equal(corrected.body.availableForAttemptPiasters,null);
});
it('assesses historical partial Rider reimbursement against the original canonical profile without reducing reserved cash',async()=>{
 const rider=await riderFixture('PLATFORM_RIDER',6000);await advance(rider);const funded=await fundedInstructions(rider),row=await api(actor,instructionPath(funded),'POST',await instructionBody(funded,3000));assert.equal(row.status,201);assert.equal((await api(funded.payee,instructionReview(row.body.id),'POST',{expectedVersion:1,state:'APPROVED'})).status,201);const f=await observationFixture({...funded,instruction:row.body});assert.equal((await api(actor,observationPath(f),'POST',outgoingSigned(f,{outcome:'CONFIRMED'}))).status,201);assert.equal((await api(rider.user,beneficiaryAck(f),'POST',beneficiaryBody(f))).status,201);
 await db.dispatchAssignment.update({where:{orderId:rider.orderId},data:{active:false}});await db.rider.update({where:{id:rider.rider.id},data:{status:'SUSPENDED',online:false}});const read=await api(f.payee,assessmentPath(f));assert.equal(read.status,200,JSON.stringify(read.body));assert.equal(read.body.prerequisitesSatisfied,true);assert.equal(read.body.amountPiasters,3000);assert.equal(read.body.beneficiaryDuePiasters,6000);assert.equal(read.body.platformFundsPiasters,10000);assert.equal(read.body.availableForAttemptPiasters,6000);assert.equal(await riderReservedCash(db,rider.rider.id,[]),6000);
});
it('subtracts other pending reservations without double-counting its own attempt and releases only explicit no-funds controls',async()=>{
 const funded=await fundedInstructions(),attempts=[];for(const amount of [6000,4000]){const row=await api(actor,instructionPath(funded),'POST',await instructionBody(funded,amount));assert.equal(row.status,201);assert.equal((await api(funded.payee,instructionReview(row.body.id),'POST',{expectedVersion:1,state:'APPROVED'})).status,201);attempts.push(await observationFixture({...funded,instruction:row.body}));}
 const [f,g]=attempts,merchant=await viewer('MERCHANT');await db.branchMembership.create({data:{userId:merchant.id,branchId:branch.id}});assert.equal((await api(actor,observationPath(f),'POST',outgoingSigned(f,{outcome:'CONFIRMED'}))).status,201);assert.equal((await api(merchant,beneficiaryAck(f),'POST',beneficiaryBody(f))).status,201);
 let read=await api(f.payee,assessmentPath(f));assert.equal(read.body.prerequisitesSatisfied,true);assert.equal(read.body.otherReservationsPiasters,4000);assert.equal(read.body.availableForAttemptPiasters,6000);
 assert.equal((await api(actor,observationPath(g),'POST',outgoingSigned(g,{outcome:'UNKNOWN'}))).status,201);read=await api(f.payee,assessmentPath(f));assert.equal(read.body.otherReservationsPiasters,4000);assert.equal(read.body.prerequisitesSatisfied,true);
 assert.equal((await api(actor,observationPath(g),'POST',outgoingSigned(g,{outcome:'REJECTED_NO_FUNDS_MOVED'}))).status,201);read=await api(f.payee,assessmentPath(f));assert.equal(read.body.otherReservationsPiasters,0);assert.equal(read.body.availableForAttemptPiasters,10000);assert.equal(read.body.amountPiasters,6000);
 assert.equal((await api(actor,observationPath(g),'POST',outgoingSigned(g,{outcome:'CONFIRMED'}))).status,201);read=await api(f.payee,assessmentPath(f));assert.equal(read.body.prerequisitesSatisfied,false);assert(read.body.reasons.includes('CONFLICTING_OUTGOING_PROOFS'));assert.equal(read.body.platformFundsPiasters,null);
});
it('rechecks finance scope after posting assessment snapshot before returning private amounts',async()=>{
 const f=await acknowledgedPostingFixture(),service=app.get(PrismaService),original=service.$transaction.bind(service);let release,entered;const arrived=new Promise(r=>{entered=r;}),waiting=new Promise(r=>{release=r;});service.$transaction=async(...args)=>{const value=await original(...args);entered();await waiting;return value;};
 try{const pending=api(f.payee,assessmentPath(f));await arrived;await db.regionMembership.delete({where:{userId_regionId:{userId:f.payee.id,regionId:region.id}}});release();const denied=await pending;assert.equal(denied.status,404);assert.equal(denied.body.amountPiasters,undefined);}finally{release();service.$transaction=original;}
});
it('records one exact independent beneficiary receipt without posting or exposing private provider identities',async()=>{
 const f=await beneficiaryFixture(),page=await api(f.merchant,beneficiaryList(f));assert.equal(page.status,200,JSON.stringify(page.body));assert.equal(page.cache,'no-store');assert.equal(page.body.items.length,1);assert.equal(page.body.items[0].canAcknowledge,true);assert.equal(page.body.items[0].amountPiasters,10000);assert.equal(page.body.items[0].merchantLabel,f.attempt.instruction.beneficiaryLabel);assert.equal(page.body.items[0].createdAtCairo,new Intl.DateTimeFormat('ar-EG-u-nu-latn',{timeZone:'Africa/Cairo',dateStyle:'short',timeStyle:'short'}).format(f.attempt.createdAt));assert(!/providerObservationId|actorId|Nonce|payloadDigest|signature|eventId|destination|phone/.test(JSON.stringify(page.body)));
 const key=randomUUID(),body=beneficiaryBody(f),race=await Promise.all([api(f.merchant,beneficiaryAck(f),'POST',body,key),api(f.merchant,beneficiaryAck(f),'POST',body,key)]);assert.deepEqual(race.map(r=>r.status),[201,201]);assert.deepEqual(race[0].body,race[1].body);assert.equal(race[0].body.acknowledgedByBeneficiary,true);assert.equal(race[0].body.verifiedFunds,false);assert.equal(race[0].body.financialPosting,false);assert.equal(await db.sandboxFundingBeneficiaryAcknowledgement.count({where:{attemptId:f.attempt.id}}),1);assert.equal(await db.auditLog.count({where:{action:'SANDBOX_OUTGOING_BENEFICIARY_ACKNOWLEDGED',entityId:f.attempt.id}}),1);
 const detail=await api(f.merchant,beneficiaryDetail(f));assert.equal(detail.body.canAcknowledge,false);assert.equal(detail.body.state,'PROVIDER_CONFIRMED');const finance=(await api(actor,instructionPath(f))).body;assert.equal(finance.items[0].beneficiaryAcknowledged,true);assert.equal(finance.items[0].observationSummary.observedOutcome,'CONFIRMED_BENEFICIARY_ACKNOWLEDGED');assert.equal(finance.budget,null);assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:f.intent.id}}),1);assert.equal(await db.sandboxFinancialJournal.count({where:{intentId:f.intent.id}}),1);
});
it('enforces beneficiary role, exact branch/current authority, inputs and separate read/write gates',async()=>{
 const f=await beneficiaryFixture(),body=beneficiaryBody(f);for(const user of [customer,actor,await viewer('SUPPORT'),await viewer('ADMIN')])assert.equal((await api(user,beneficiaryAck(f),'POST',body)).status,403);for(const user of [await viewer('MERCHANT'),await viewer('RIDER')])assert.equal((await api(user,beneficiaryDetail(f))).status,404);
 assert.equal((await api(f.merchant,'/finance/beneficiary/attempts')).status,400);assert.equal((await api(f.merchant,beneficiaryList(f)+'&actorId=attacker')).status,400);
 for(const [change,status]of [[{amountPiasters:1},409],[{expectedVersion:5},409],[{acknowledge:false},400],[{providerObservationId:'attacker'},400]])assert.equal((await api(f.merchant,beneficiaryAck(f),'POST',{...body,...change})).status,status);
 process.env.FINANCE_SANDBOX_OUTGOING_ENABLED='false';try{assert.equal((await api(f.merchant,beneficiaryAck(f),'POST',body)).status,503);const read=await api(f.merchant,beneficiaryList(f));assert.equal(read.status,200);assert.equal(read.body.items[0].canAcknowledge,false);}finally{process.env.FINANCE_SANDBOX_OUTGOING_ENABLED='true';}
 await db.branchMembership.delete({where:{userId_branchId:{userId:f.merchant.id,branchId:branch.id}}});assert.equal((await api(f.merchant,beneficiaryAck(f),'POST',body)).status,404);assert.equal(await db.sandboxFundingBeneficiaryAcknowledgement.count({where:{attemptId:f.attempt.id}}),0);
});
it('refuses receipt acknowledgement for unknown, no-funds, canonical conflicting or quarantined provider results',async()=>{
 for(const kind of ['UNKNOWN','REJECTED_NO_FUNDS_MOVED','CONFLICT','QUARANTINE']){
  const f=await beneficiaryFixture(['CONFLICT','QUARANTINE'].includes(kind)?'CONFIRMED':kind);
  if(kind==='CONFLICT')assert.equal((await api(actor,observationPath(f),'POST',outgoingSigned(f,{outcome:'REJECTED_NO_FUNDS_MOVED'}))).status,201);
  if(kind==='QUARANTINE')assert.equal((await api(actor,observationPath(f),'POST',outgoingSigned(f,{eventId:JSON.parse(f.proof.eventBody).eventId,outcome:'UNKNOWN'}))).status,201);
  const detail=await api(f.merchant,beneficiaryDetail(f));assert.equal(detail.body.canAcknowledge,false);assert.equal((await api(f.merchant,beneficiaryAck(f),'POST',beneficiaryBody(f,detail.body.version))).status,409);assert.equal(await db.sandboxFundingBeneficiaryAcknowledgement.count({where:{attemptId:f.attempt.id}}),0);
 }
});
it('lets the original offline suspended advancing Rider acknowledge historical reimbursement after assignment closure without cash credit',async()=>{
 const rider=await riderFixture('PLATFORM_RIDER',6000);await advance(rider);const funded=await fundedInstructions(rider),row=await api(actor,instructionPath(funded),'POST',await instructionBody(funded,6000));assert.equal(row.status,201);assert.equal((await api(funded.payee,instructionReview(row.body.id),'POST',{expectedVersion:1,state:'APPROVED'})).status,201);const f=await observationFixture({...funded,instruction:row.body});assert.equal((await api(actor,observationPath(f),'POST',outgoingSigned(f,{outcome:'CONFIRMED'}))).status,201);
 await db.dispatchAssignment.update({where:{orderId:rider.orderId},data:{active:false}});await db.rider.update({where:{id:rider.rider.id},data:{status:'SUSPENDED',online:false}});const page=await api(rider.user,'/finance/beneficiary/attempts');assert.equal(page.status,200,JSON.stringify(page.body));assert(page.body.items.some(i=>i.id===f.attempt.id&&i.canAcknowledge));assert.equal(await riderReservedCash(db,rider.rider.id,[]),6000);
 assert.equal((await api(rider.user,beneficiaryAck(f),'POST',beneficiaryBody(f))).status,201);assert.equal(await riderReservedCash(db,rider.rider.id,[]),6000);assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:f.intent.id,flow:'PLATFORM_TO_RIDER'}}),0);assert.equal((await api(await viewer('RIDER'),beneficiaryDetail(f))).status,404);assert.equal((await api(rider.user,beneficiaryList(f))).status,400);
});
it('preserves receipt capture after operational cancellation but never treats it as a refund or completed outgoing payment',async()=>{
 const f=await beneficiaryFixture(),v=await db.vendorOrder.findUnique({where:{id:f.intent.vendorOrderId}});assert.equal((await api(customer,'/orders/'+v.orderId+'/cancellation-requests','POST',{reason:'Synthetic post-provider beneficiary receipt'})).status,201);assert.equal((await api(f.merchant,beneficiaryAck(f),'POST',beneficiaryBody(f))).status,201);assert.equal((await api(f.merchant,beneficiaryDetail(f))).body.financialPosting,false);assert.equal((await api(actor,'/finance/arrangements/'+f.intent.id)).body.intent.financiallyComplete,false);assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:f.intent.id}}),1);
});
it('requires independent historical maker/observer identity even if a finance account later becomes authorized merchant staff',async()=>{
 for(const previousRole of ['maker','observer']){
  const f=await fundedInstructions(),maker=await viewer('FINANCE',region.id),observer=await viewer('FINANCE',region.id),row=await api(maker,instructionPath(f),'POST',await instructionBody(f,10000));assert.equal(row.status,201);assert.equal((await api(f.payee,instructionReview(row.body.id),'POST',{state:'APPROVED',expectedVersion:1})).status,201);const attempt=await observationFixture({...f,instruction:row.body});assert.equal((await api(observer,observationPath(attempt),'POST',outgoingSigned(attempt,{outcome:'CONFIRMED'}))).status,201);
  const changed=previousRole==='maker'?maker:observer;await db.user.update({where:{id:changed.id},data:{role:'MERCHANT'}});await db.branchMembership.create({data:{userId:changed.id,branchId:branch.id}});assert.equal((await api(changed,beneficiaryDetail(attempt))).body.canAcknowledge,false);assert.equal((await api(changed,beneficiaryAck(attempt),'POST',beneficiaryBody(attempt))).status,403);assert.equal(await db.sandboxFundingBeneficiaryAcknowledgement.count({where:{attemptId:attempt.attempt.id}}),0);
 }
});
it('guards exact proof/amount/version/actor/transaction and immutable beneficiary acknowledgements at the database boundary',async()=>{
 const f=await beneficiaryFixture(),g=await beneficiaryFixture(),proof=await db.sandboxFundingOutgoingObservation.findFirst({where:{attemptId:f.attempt.id,outcome:'CONFIRMED'}}),foreign=await db.sandboxFundingOutgoingObservation.findFirst({where:{attemptId:g.attempt.id,outcome:'CONFIRMED'}}),data={attemptId:f.attempt.id,actorId:f.merchant.id,instructionVersion:4,amountPiasters:10000,providerObservationId:proof.id};
 for(const change of [{actorId:actor.id},{actorId:customer.id},{instructionVersion:5},{amountPiasters:1},{providerObservationId:foreign.id},{createdTransactionId:0n}])await assert.rejects(db.sandboxFundingBeneficiaryAcknowledgement.create({data:{...data,...change}}));
 assert.equal((await api(f.merchant,beneficiaryAck(f),'POST',beneficiaryBody(f))).status,201);await assert.rejects(db.sandboxFundingBeneficiaryAcknowledgement.update({where:{attemptId:f.attempt.id},data:{amountPiasters:1}}),/append only/);await assert.rejects(db.sandboxFundingBeneficiaryAcknowledgement.delete({where:{attemptId:f.attempt.id}}),/append only/);
});
it('serializes beneficiary receipt versus provider quarantine without releasing or posting uncertain funds',async()=>{
 const f=await beneficiaryFixture(),race=await Promise.all([api(f.merchant,beneficiaryAck(f),'POST',beneficiaryBody(f)),api(actor,observationPath(f),'POST',outgoingSigned(f,{eventId:JSON.parse(f.proof.eventBody).eventId,outcome:'REJECTED_NO_FUNDS_MOVED'}))]);assert([201,409].includes(race[0].status));assert.equal(race[1].status,201);assert.equal(race[1].body.quarantined,true);assert.equal(await db.sandboxFundingBeneficiaryAcknowledgement.count({where:{attemptId:f.attempt.id}}),race[0].status===201?1:0);assert.equal((await api(f.merchant,beneficiaryDetail(f))).body.state,'HELD_PROVIDER_CONFLICT');assert.equal((await api(actor,instructionPath(f))).body.budget,null);assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:f.intent.id}}),1);
});
it('paginates scoped beneficiary history without vendor/order overrides or private provider metadata',async()=>{
 const f=await fundedInstructions(),merchant=await viewer('MERCHANT');await db.branchMembership.create({data:{userId:merchant.id,branchId:branch.id}});
 for(let n=0;n<21;n++){const maker=n===20?f.payee:actor,reviewer=n===20?actor:f.payee,row=await api(maker,instructionPath(f),'POST',await instructionBody(f,1));assert.equal(row.status,201);assert.equal((await api(reviewer,instructionReview(row.body.id),'POST',{expectedVersion:1,state:'APPROVED'})).status,201);assert.equal((await api(actor,startPath(row.body.id),'POST',{expectedVersion:2,acknowledge:true})).status,201);}
 const page=await api(merchant,beneficiaryList(f));assert.equal(page.status,200,JSON.stringify(page.body));assert.equal(page.body.items.length,20);assert(page.body.nextBefore);const older=await api(merchant,beneficiaryList(f)+'&before='+page.body.nextBefore);assert.equal(older.body.items.length,1);assert.equal(older.body.nextBefore,null);assert(!page.body.items.some(r=>r.id===older.body.items[0].id));assert(page.body.items.every(r=>!r.canAcknowledge));assert(!/providerObservationId|Nonce|signature|eventId|actorId|orderId|destination|phone/.test(JSON.stringify(page.body)));
 const g=await fundedInstructions();assert.equal((await api(merchant,beneficiaryList(g)+'&before='+page.body.nextBefore)).status,404);
});
it('fences beneficiary branch revocation after a repeatable history snapshot and before returning private amounts',async()=>{
 const f=await beneficiaryFixture(),service=app.get(PrismaService),original=service.$transaction.bind(service);let release,entered;const arrived=new Promise(r=>{entered=r;}),waiting=new Promise(r=>{release=r;});service.$transaction=async(...args)=>{const value=await original(...args);entered();await waiting;return value;};
 try{const pending=api(f.merchant,beneficiaryList(f));await arrived;await db.branchMembership.delete({where:{userId_branchId:{userId:f.merchant.id,branchId:branch.id}}});release();const denied=await pending;assert.equal(denied.status,404);assert.equal(denied.body.items,undefined);}finally{release();service.$transaction=original;await db.branchMembership.create({data:{userId:f.merchant.id,branchId:branch.id}});}
});
it('aborts a stale serializable mock start after a committed read-committed compensation',async()=>{
 const f=await approvedMockInstruction(),journal=await db.sandboxFinancialJournal.findFirst({where:{intentId:f.intent.id}});let release,entered;const arrived=new Promise(r=>{entered=r;}),waiting=new Promise(r=>{release=r;});
 const stale=db.$transaction(async tx=>{
  await tx.$queryRaw`SELECT id FROM "Order" WHERE id=${(await db.vendorOrder.findUnique({where:{id:f.intent.vendorOrderId}})).orderId}`;entered();await waiting;
  const attempt=await tx.sandboxFundingExecutionAttempt.create({data:{instructionId:f.instruction.id,initiatedById:actor.id,approvedVersion:2,nonce:randomBytes(32).toString('hex')}});
  await tx.sandboxFundingInstructionEvent.create({data:{instructionId:f.instruction.id,version:3,state:'EXECUTION_PENDING',actorId:actor.id}});return attempt.id;
 },{isolationLevel:'Serializable',timeout:15000});
 const result=assert.rejects(stale,e=>e.code==='P2034'||e.code==='P2010'&&e.meta?.code==='40001');
 try{await arrived;await reverse(f,journal);}finally{release();}await result;
 assert.equal(await db.sandboxFundingExecutionAttempt.count({where:{instructionId:f.instruction.id}}),0);assert.equal(await db.sandboxFinancialJournal.count({where:{intentId:f.intent.id}}),2);
});
it('aborts stale assignment handoff after a canonical Rider advance commits',async()=>{
 const f=await riderFixture(),nextUser=await viewer('RIDER'),nextRider=await db.rider.create({data:{userId:nextUser.id,regionId:region.id,vehicleType:'CAR'}}),route=await db.dispatchRoute.create({data:{riderId:nextRider.id,plan:{synthetic:true}}});let release,entered;const arrived=new Promise(r=>{entered=r;}),waiting=new Promise(r=>{release=r;});
 const stale=db.$transaction(async tx=>{await tx.$queryRaw`SELECT id FROM "Order" WHERE id=${f.orderId}`;entered();await waiting;return tx.dispatchAssignment.update({where:{orderId:f.orderId},data:{routeId:route.id}});},{isolationLevel:'Serializable',timeout:15000});
 const result=assert.rejects(stale,e=>e.code==='P2034'||e.code==='P2010'&&e.meta?.code==='40001');try{await arrived;await advance(f);}finally{release();}await result;
 assert.equal((await db.dispatchAssignment.findUnique({where:{orderId:f.orderId}})).routeId,f.route.id);assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:f.intent.id}}),1);
});
it('aborts a stale original-Rider claim receipt after direct assignment handoff commits',async()=>{
 const f=await riderFixture(),nextUser=await viewer('RIDER'),nextRider=await db.rider.create({data:{userId:nextUser.id,regionId:region.id,vehicleType:'CAR'}}),route=await db.dispatchRoute.create({data:{riderId:nextRider.id,plan:{synthetic:true}}});let release,entered;const arrived=new Promise(r=>{entered=r;}),waiting=new Promise(r=>{release=r;});
 const stale=db.$transaction(async tx=>{await tx.$queryRaw`SELECT id FROM "Order" WHERE id=${f.orderId}`;entered();await waiting;return tx.sandboxFundingAcknowledgement.create({data:{claimId:f.claim.id,actorId:f.merchant.id,claimVersion:1}});},{isolationLevel:'Serializable',timeout:15000});
 const result=assert.rejects(stale,e=>e.code==='P2034'||e.code==='P2010'&&e.meta?.code==='40001');try{await arrived;await db.dispatchAssignment.update({where:{orderId:f.orderId},data:{routeId:route.id}});}finally{release();}await result;
 assert.equal(await db.sandboxFundingAcknowledgement.count({where:{claimId:f.claim.id}}),0);assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:f.intent.id}}),0);
});
it('keeps mutable serialization metadata monotonic and transactional without exposing it or changing financial history',async()=>{
 const f=await context('PLATFORM_MERCHANT'),before=await db.sandboxFinanceMutationFence.findUniqueOrThrow({where:{intentId:f.intent.id}});await assert.rejects(post(f,'CUSTOMER_TO_PLATFORM',10001),/Overpayment/);assert.equal((await db.sandboxFinanceMutationFence.findUniqueOrThrow({where:{intentId:f.intent.id}})).revision,before.revision);
 await post(f,'CUSTOMER_TO_PLATFORM',10000);const after=await db.sandboxFinanceMutationFence.findUniqueOrThrow({where:{intentId:f.intent.id}});assert(after.revision>before.revision);await assert.rejects(db.sandboxFinanceMutationFence.update({where:{intentId:f.intent.id},data:{revision:0n}}),/Monotonic/);await assert.rejects(db.sandboxFinanceMutationFence.delete({where:{intentId:f.intent.id}}),/append only/);assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:f.intent.id}}),1);assert.equal(await db.sandboxFinancialJournal.count({where:{intentId:f.intent.id}}),1);assert(!/mutationFence|revision/.test(JSON.stringify((await api(actor,'/finance/arrangements/'+f.intent.id)).body)));
});
it('retries a stale API start against current correction state and returns409 without consuming the key',async()=>{
 const f=await approvedMockInstruction(),v=await db.vendorOrder.findUnique({where:{id:f.intent.vendorOrderId}}),journal=await db.sandboxFinancialJournal.findFirst({where:{intentId:f.intent.id}}),key=randomUUID(),service=app.get(PrismaService),original=service.$transaction.bind(service);let release,entered,first=true,transactions=0;const arrived=new Promise(r=>{entered=r;}),waiting=new Promise(r=>{release=r;});
 service.$transaction=async(work,options)=>{
  if(options?.isolationLevel==='Serializable'){transactions++;if(first){first=false;return original(async tx=>{await tx.$queryRaw`SELECT id FROM "Order" WHERE id=${v.orderId}`;entered();await waiting;return work(tx);},options);}}
  return original(work,options);
 };
 try{const request=api(actor,startPath(f.instruction.id),'POST',{expectedVersion:2,acknowledge:true},key);await arrived;await reverse(f,journal);release();const response=await request;assert.equal(response.status,409,JSON.stringify(response.body));assert(transactions>=2);assert.equal(await db.sandboxFundingExecutionAttempt.count({where:{instructionId:f.instruction.id}}),0);assert.equal(await db.mutationReceipt.count({where:{actorId:actor.id,key}}),0);}finally{release();service.$transaction=original;}
});


// Read-only pickup adapter cases reuse this nonce-owned financial schema;
// never seed canonical evidence into public or bypass immutable triggers.
const pickupPath=f=>'/rider/orders/'+f.orderId+'/sandbox-pickup-readiness';
async function pickupFixture(existing,acceptance=true){
 process.env.SANDBOX_PICKUP_READS_ENABLED='true';
 const f=existing??await riderFixture();
 const vendor=await db.vendorOrder.findUniqueOrThrow({where:{id:f.intent.vendorOrderId}});
 const user=f.user??await viewer('RIDER');
 const rider=f.rider??await db.rider.create({data:{userId:user.id,regionId:region.id,vehicleType:'MOTORCYCLE',status:'INACTIVE'}});
 const route=f.route??await db.dispatchRoute.create({data:{riderId:rider.id,plan:{synthetic:true},assignments:{create:{orderId:vendor.orderId}}}});
 await db.order.update({where:{id:vendor.orderId},data:{status:'CONFIRMED'}});
 await db.vendorOrder.update({where:{id:vendor.id},data:{status:'READY'}});
 if(acceptance)await db.dispatchJob.create({data:{orderId:vendor.orderId,regionId:region.id,state:'ASSIGNED',reason:'Synthetic explicit acceptance fixture',events:{create:{action:'RIDER_ACCEPTED_ASSIGNMENT',actorId:user.id,detail:{riderId:rider.id,routeId:route.id}}}}});
 return {...f,user,rider,route,orderId:vendor.orderId};
}
it('reads only canonical merchant receipt prerequisites and never enables custody or financial completion',async()=>{
 const f=await pickupFixture();let result=await api(f.user,pickupPath(f));assert.equal(result.status,200,JSON.stringify(result.body));assert.equal(result.body.branches[0].merchantConfirmedPiasters,0);assert.equal(result.body.branches[0].prerequisitesSatisfied,false);
 await advance(f);result=await api(f.user,pickupPath(f));assert.equal(result.status,200,JSON.stringify(result.body));assert.equal(result.body.branches[0].merchantConfirmedPiasters,10000);assert.equal(result.body.branches[0].prerequisitesSatisfied,true);
 for(const k of ['pickupEnabled','physicalCustodyRecorded','financiallyComplete'])assert.equal(result.body[k],false);
 assert.equal(result.body.destinationText,undefined);assert.equal(result.body.receipts,undefined);assert.equal(result.body.branches[0].receipts,undefined);
 const r=await fetch(base+'/api'+pickupPath(f),{headers:{Authorization:'Bearer '+await tokenFor(f.user)}});assert.equal(r.headers.get('cache-control'),'no-store');
});
it('keeps pickup reads off by default and scopes current Rider, assignment, sandbox, role and region',async()=>{
 const f=await pickupFixture();
 for(const u of [customer,actor,f.merchant])assert.equal((await api(u,pickupPath(f))).status,403);
 assert.equal((await api(await viewer('RIDER'),pickupPath(f))).status,404);
 assert.equal((await api(f.user,'/rider/orders/missing/sandbox-pickup-readiness')).status,404);
 const live=await order(false);assert.equal((await api(f.user,'/rider/orders/'+live.id+'/sandbox-pickup-readiness')).status,404);
 process.env.SANDBOX_PICKUP_READS_ENABLED='false';try{assert.equal((await api(f.user,pickupPath(f))).status,503);}finally{process.env.SANDBOX_PICKUP_READS_ENABLED='true';}
 process.env.NODE_ENV='production';try{assert.equal((await api(f.user,pickupPath(f))).status,503);}finally{process.env.NODE_ENV='test';}
 await db.dispatchAssignment.update({where:{orderId:f.orderId},data:{active:false}});assert.equal((await api(f.user,pickupPath(f))).status,404);
});
it('does not infer explicit acceptance or operational readiness from assignment presence and paid merchant',async()=>{
 const f=await pickupFixture(undefined,false);await advance(f);let r=await api(f.user,pickupPath(f));assert.equal(r.status,200);assert.ok(r.body.branches[0].holds.includes('ASSIGNMENT_NOT_CURRENT_ACCEPTED'));
 await db.vendorBranch.update({where:{id:branch.id},data:{isActive:false}});try{r=await api(f.user,pickupPath(f));assert.ok(r.body.branches[0].holds.includes('OPERATIONAL_SCOPE_UNAVAILABLE'));}finally{await db.vendorBranch.update({where:{id:branch.id},data:{isActive:true}});}
});
it('retains canonical paid history but freezes every pickup after cancellation or compensated financial evidence',async()=>{
 const f=await pickupFixture();await advance(f);const c=await api(customer,'/orders/'+f.orderId+'/cancellation-requests','POST',{reason:'Synthetic pickup freeze'});assert.equal(c.status,201,JSON.stringify(c.body));
 const r=await api(f.user,pickupPath(f));assert.equal(r.status,200);assert.equal(r.body.branches[0].merchantConfirmedPiasters,10000);assert.ok(r.body.branches[0].holds.includes('WHOLE_ORDER_FROZEN'));assert.equal(r.body.branches[0].prerequisitesSatisfied,false);
 const g=await pickupFixture();await advance(g);const journal=await db.sandboxFinancialJournal.findFirstOrThrow({where:{intentId:g.intent.id}});await reverse(g,journal);
 const held=await api(g.user,pickupPath(g));assert.equal(held.status,200);assert.equal(held.body.branches[0].merchantConfirmedPiasters,10000);assert.ok(held.body.branches[0].holds.includes('FUNDING_REVIEW_HOLD'));
});
it('uses direct canonical merchant confirmations but never treats raw audited facts as pickup evidence',async()=>{
 const direct=await directFixture();await api(direct.merchant,ackPath(direct),'POST',ackBody(direct));assert.equal((await api(actor,confirmPath(direct),'POST',signed(direct))).status,201);
 const f=await pickupFixture(direct),r=await api(f.user,pickupPath(f));assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.branches[0].prerequisitesSatisfied,true);
 const c=await context('CUSTOMER_DIRECT');await post(c,'CUSTOMER_TO_MERCHANT',10000);const g=await pickupFixture(c),held=await api(g.user,pickupPath(g));assert.equal(held.status,200);assert.equal(held.body.branches[0].merchantConfirmedPiasters,0);assert.ok(held.body.branches[0].holds.includes('FUNDING_REVIEW_HOLD'));
});
it('holds platform-funded Rider pickup until a canonical funded reimbursement route exists',async()=>{
 const f=await pickupFixture(await riderFixture('PLATFORM_RIDER'));await advance(f);const r=await api(f.user,pickupPath(f));assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.branches[0].merchantConfirmedPiasters,10000);assert.ok(r.body.branches[0].holds.includes('FUNDING_REVIEW_HOLD'));assert.equal(r.body.branches[0].prerequisitesSatisfied,false);
});
it('withholds pickup snapshots after current role revocation or assignment closure during publication',async()=>{
 for(const kind of ['role','assignment']){
  const f=await pickupFixture(),service=app.get(PrismaService),original=service.$transaction.bind(service);let release,entered;const arrived=new Promise(r=>entered=r),wait=new Promise(r=>release=r);
  service.$transaction=async(...args)=>{const result=await original(...args);entered();await wait;return result;};
  try{const pending=api(f.user,pickupPath(f));await arrived;if(kind==='role')await db.user.update({where:{id:f.user.id},data:{role:'SUPPORT'}});else await db.dispatchAssignment.update({where:{orderId:f.orderId},data:{active:false}});release();const r=await pending;assert.equal(r.status,404);assert.equal(r.body.branches,undefined);}
  finally{release();service.$transaction=original;}
 }
});
it('loads all thirty vendor branches without revealing customer destinations or treating missing consent as funding',async()=>{
 const f=await pickupFixture();for(let n=1;n<30;n++){const b=await db.vendorBranch.create({data:{vendorId:branch.vendorId,regionId:region.id,label:'Synthetic pickup '+n,addressText:'Synthetic only',latitude:30,longitude:31}});await db.vendorOrder.create({data:{orderId:f.orderId,branchId:b.id,itemTotalPiasters:0,status:'READY'}});}
 const r=await api(f.user,pickupPath(f));assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.branches.length,30);assert.equal(r.body.branches.filter(b=>b.holds.includes('MISSING_FUNDING_CONSENT')).length,29);assert.equal(JSON.stringify(r.body).includes('destination'),false);
});

it('requires actual canonical platform merchant posting and preserves the paid fact under late conflicting evidence',async()=>{
 const pending=await pickupFixture(await acknowledgedPostingFixture());let r=await api(pending.user,pickupPath(pending));assert.equal(r.status,200);assert.equal(r.body.branches[0].merchantConfirmedPiasters,0);assert.ok(r.body.branches[0].holds.includes('FUNDING_REVIEW_HOLD'));
 assert.equal((await api(pending.payee,completionPath(pending),'POST',completionBody)).status,201);
 r=await api(pending.user,pickupPath(pending));assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.branches[0].prerequisitesSatisfied,true);assert.equal(r.body.branches[0].merchantConfirmedPiasters,10000);
 assert.equal((await api(actor,observationPath(pending),'POST',outgoingSigned(pending,{outcome:'REJECTED_NO_FUNDS_MOVED'}))).status,201);
 r=await api(pending.user,pickupPath(pending));assert.equal(r.status,200);assert.equal(r.body.branches[0].merchantConfirmedPiasters,10000);assert.ok(r.body.branches[0].holds.includes('FUNDING_REVIEW_HOLD'));assert.equal(r.body.branches[0].prerequisitesSatisfied,false);
});
