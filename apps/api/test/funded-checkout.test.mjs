import 'reflect-metadata';
import '../dist/env.js';
import assert from 'node:assert/strict';
import { before, after, it } from 'node:test';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { PrismaClient } from '@prisma/client';
import { AppModule } from '../dist/app.module.js';
import { projectSandboxCustody } from '../dist/finance/custody.js';
import { projectSandboxDelivery } from '../dist/finance/delivery.js';
import { readOwnedDeliveryFacts } from '../dist/finance/delivery-native-facts.js';
import { projectPickupRouteProgress, projectDropoffRouteProgress } from '../dist/logistics/pickup-route-progress.js';
import { OrdersService } from '../dist/commerce/orders.js';
import { PrismaService } from '../dist/database/prisma.service.js';
import { RoadRouting } from '../dist/logistics/routing.js';
import { hashToken } from '../dist/identity/password.js';
import { openOwnedFinanceSchema } from '../scripts/owned-finance-schema.mjs';

const names = ['SANDBOX_DELIVERY_COMPLETION_ENABLED','SANDBOX_DELIVERY_COMPLETION_WRITES_ENABLED','SANDBOX_DELIVERY_STATEMENTS_ENABLED','SANDBOX_DELIVERY_STATEMENTS_WRITES_ENABLED','DATABASE_URL','NODE_ENV','PHASE2_TEST_CHECKOUT','CUSTOMER_SANDBOX_JOURNEY_ENABLED','CUSTOMER_SANDBOX_CHECKOUT_ENABLED','FINANCE_SANDBOX_ENABLED','FINANCE_SANDBOX_WRITES_ENABLED','SANDBOX_CUSTODY_DECLARATIONS_ENABLED','SANDBOX_CUSTODY_HISTORY_ENABLED','SANDBOX_PICKUP_ACKNOWLEDGEMENTS_ENABLED','FINANCE_SANDBOX_MOCK_PROVIDER_ENABLED','FINANCE_SANDBOX_MOCK_HMAC_KEY','FINANCE_SANDBOX_OUTGOING_ENABLED','ROUTES_PROVIDER','DISPATCH_WORKER_ENABLED','LOGISTICS_DISPATCH_ENABLED'];
const saved = Object.fromEntries(names.map(k => [k, process.env[k]]));
let lab, db, app, base, region, admin; const products = [], branches = [], tokens = new Map();
async function user(role = 'CUSTOMER') {
  const row = await db.user.create({ data: { phone: '+1998' + randomBytes(5).readUIntBE(0,5).toString().padStart(12,'0'), displayName: 'Synthetic checkout fixture', role, passwordHash: 'NO_LOGIN_SYNTHETIC' } });
  const token = randomBytes(32).toString('base64url'); tokens.set(row.id, token);
  await db.authSession.create({ data: { userId: row.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now()+3600000) } }); return row;
}
async function api(actor, path, method = 'GET', body, key = randomUUID()) {
  const r = await fetch(base+'/api'+path,{method,headers:{...(actor?{Authorization:`Bearer ${tokens.get(actor.id)}`} : {}),'Content-Type':'application/json','Idempotency-Key':key},...(body===undefined?{}:{body:JSON.stringify(body)})});
  return {status:r.status,body:await r.json()};
}
async function fixture(n=1, vehicle='MOTORCYCLE') {
  const buyer = await user(); let cart = (await api(buyer,'/cart','POST',{regionId:region.id})).body;
  for(const p of products.slice(0,n)){const r=await api(buyer,`/cart/items/${p.id}`,'PUT',{qty:1,expectedVersion:cart.version});assert.equal(r.status,200);cart=r.body;}
  const quote=await api(buyer,'/customer/sandbox-journey/quotes','POST',{cartVersion:cart.version,vehicleType:vehicle,destinationText:'Synthetic checkout destination',destinationLat:27.008,destinationLng:31.008,locationConsent:true});assert.equal(quote.status,201);
  const review=await api(buyer,`/customer/sandbox-journey/checkout-review?quoteId=${quote.body.id}`);assert.equal(review.status,200);
  const command={cartVersion:cart.version,quoteId:quote.body.id,reviewVersion:review.body.reviewVersion,termsVersion:review.body.termsVersion,consent:true,
    branches:review.body.branches.map((b,i)=>({branchId:b.branchId,mode:review.body.options[i%4].mode,rail:review.body.options[i%4].rail,expectedGoodsPiasters:b.goodsPiasters}))};
  return {buyer,cart,quote:quote.body,review:review.body,command};
}
const checkout=(f,key=randomUUID(),command=f.command)=>api(f.buyer,'/customer/sandbox-journey/checkout','POST',command,key);
before(async()=>{
  lab=await openOwnedFinanceSchema({allow:true,developmentUrl:saved.DATABASE_URL,testUrl:process.env.TEST_DATABASE_URL,environment:'test'});
  process.env.SANDBOX_DELIVERY_COMPLETION_ENABLED='false';process.env.SANDBOX_DELIVERY_COMPLETION_WRITES_ENABLED='false';process.env.DATABASE_URL=lab.databaseUrl;process.env.NODE_ENV='test';process.env.ROUTES_PROVIDER='disabled';process.env.SANDBOX_CUSTODY_DECLARATIONS_ENABLED='false';process.env.SANDBOX_DELIVERY_STATEMENTS_ENABLED='false';process.env.SANDBOX_DELIVERY_STATEMENTS_WRITES_ENABLED='false';
  for(const k of ['PHASE2_TEST_CHECKOUT','CUSTOMER_SANDBOX_JOURNEY_ENABLED','CUSTOMER_SANDBOX_CHECKOUT_ENABLED','FINANCE_SANDBOX_ENABLED','FINANCE_SANDBOX_WRITES_ENABLED'])process.env[k]='true';
  for(const k of ['FINANCE_SANDBOX_MOCK_PROVIDER_ENABLED','FINANCE_SANDBOX_OUTGOING_ENABLED','DISPATCH_WORKER_ENABLED','LOGISTICS_DISPATCH_ENABLED'])process.env[k]='false';
  db=new PrismaClient();region=await db.region.create({data:{slug:'checkout-'+randomUUID(),name:'Synthetic owned checkout'}});admin=await user('ADMIN');await db.regionMembership.create({data:{userId:admin.id,regionId:region.id}});
  for(let i=0;i<30;i++){const vendor=await db.vendor.create({data:{name:`Synthetic vendor${i}`,category:'GROCERY'}});const branch=await db.vendorBranch.create({data:{vendorId:vendor.id,regionId:region.id,label:`Synthetic branch${i}`,addressText:'Synthetic only',latitude:27.001+i*.0001,longitude:31.001+i*.0001,readyInSeconds:0}});branches.push(branch);products.push(await db.product.create({data:{branchId:branch.id,name:'Synthetic product',pricePiasters:101+i,stockQuantity:10000,isApproved:true,weightGrams:100,volumeCm3:100,cargoClass:'GENERAL'}}));}
  app=await NestFactory.create(AppModule,{logger:false});app.get(RoadRouting).provider={matrix:async(points,vehicle)=>{const seconds=points.map(a=>points.map(b=>a.lat===b.lat&&a.lng===b.lng?0:60));return {seconds,meters:seconds.map(r=>r.map(n=>n*5)),provider:'SYNTHETIC_CHECKOUT_NOT_ROADS',profile:`test-${vehicle}`,isMock:true,obtainedAt:Date.now()};}};
  await app.listen(0,'127.0.0.1');base=await app.getUrl();
  const policy={expectedVersion:0,maxOrders:3,maxWeightGrams:100000,maxVolumeCm3:100000,cargoClasses:['GENERAL'],incompatibleCargoPairs:[],maxCashPiasters:10000000,maxDetourSeconds:7200,maxDetourBps:10000,maxReadyWaitSeconds:300,maxDeliverySeconds:14400,offerTtlSeconds:300,groupSize:2,quoteTtlSeconds:300,locationMaxAgeSeconds:300,routeMaxAgeSeconds:300,reason:'Synthetic checkout policy'};
  for(const kind of ['BICYCLE','MOTORCYCLE','TUKTUK','CAR']){assert.equal((await api(admin,`/admin/regions/${region.id}/vehicles/${kind}/policy`,'PUT',policy)).status,200);assert.equal((await api(admin,`/admin/regions/${region.id}/vehicles/${kind}/tariffs`,'POST',{basePiasters:1000,perStartedKmPiasters:100,extraPickupPiasters:100,minPiasters:1000,commissionBps:2000,reason:'Synthetic only'})).status,201);}
},{timeout:120000});
after(async()=>{if(app)await app.close();if(db)await db.$disconnect();if(lab)await lab.close();for(const [k,v]of Object.entries(saved)){if(v===undefined)delete process.env[k];else process.env[k]=v;}},{timeout:30000});

it('keeps quote review read-only, scoped and disabled outside explicit owned test/write/preview gates',async()=>{
  const f=await fixture(), before=await Promise.all([db.auditLog.count(),db.mutationReceipt.count(),db.sandboxFundingIntent.count(),db.order.count()]);
  assert.equal((await api(f.buyer,`/customer/sandbox-journey/checkout-review?quoteId=${f.quote.id}`)).status,200);
  assert.deepEqual(await Promise.all([db.auditLog.count(),db.mutationReceipt.count(),db.sandboxFundingIntent.count(),db.order.count()]),before);
  const response=await fetch(base+`/api/customer/sandbox-journey/checkout-review?quoteId=${f.quote.id}`,{headers:{Authorization:`Bearer ${tokens.get(f.buyer.id)}`}});assert.equal(response.headers.get('cache-control'),'no-store');
  assert.equal((await api(null,`/customer/sandbox-journey/checkout-review?quoteId=${f.quote.id}`)).status,401);
  assert.equal((await api(await user('MERCHANT'),`/customer/sandbox-journey/checkout-review?quoteId=${f.quote.id}`)).status,403);
  assert.equal((await api(await user(),`/customer/sandbox-journey/checkout-review?quoteId=${f.quote.id}`)).status,409);
  assert.equal((await api(f.buyer,`/customer/sandbox-journey/checkout-review?quoteId=${f.quote.id}&price=1`)).status,400);
  for(const [k,v]of [['CUSTOMER_SANDBOX_CHECKOUT_ENABLED','false'],['PHASE2_TEST_CHECKOUT','false'],['FINANCE_SANDBOX_WRITES_ENABLED','false'],['CUSTOMER_SANDBOX_JOURNEY_ENABLED','false'],['NODE_ENV','production'],['ROUTES_PROVIDER','graphhopper'],['DATABASE_URL',process.env.TEST_DATABASE_URL]]){
    const old=process.env[k];try{process.env[k]=v;assert.equal((await checkout(f)).status,503);}finally{process.env[k]=old;}
  }
  const ownership=(await db.$queryRaw`SELECT obj_description(oid, 'pg_namespace') AS nonce FROM pg_namespace WHERE nspname=current_schema()`)[0].nonce;assert.match(ownership,/^tayarak-owned-finance-lab:[a-f0-9]{64}$/);
  try{await db.$executeRawUnsafe(`COMMENT ON SCHEMA "${lab.schema}" IS NULL`);assert.equal((await checkout(f)).status,503);}finally{await db.$executeRawUnsafe(`COMMENT ON SCHEMA "${lab.schema}" IS '${ownership}'`);}
  assert.equal(await db.order.count({where:{customerId:f.buyer.id}}),0);
});
it('atomically binds all four vehicles and1/4/30 branches to exact mixed immutable funding consents without transferring money',{timeout:120000},async()=>{
  for(const vehicle of ['BICYCLE','MOTORCYCLE','TUKTUK','CAR'])for(const n of [1,4,30]){
    const f=await fixture(n,vehicle), result=await checkout(f);assert.equal(result.status,201);const o=result.body;
    assert.equal(o.vendorOrders.length,n);assert.equal(o.fundingConsents.length,n);assert.equal(o.verifiedFunds,false);assert.equal(o.providerRequestSent,false);assert.equal(o.realCheckoutEnabled,false);
    assert.equal(o.deliveryQuote.grandTotalPiasters,f.quote.grandTotalPiasters);assert.equal(o.deliveryQuote.vehicleType,vehicle);
    const intents=await db.sandboxFundingIntent.findMany({where:{vendorOrder:{orderId:o.id}},include:{consent:true}});assert.equal(intents.length,n);
    for(const intent of intents){const vendor=o.vendorOrders.find(v=>v.id===intent.vendorOrderId),choice=f.command.branches.find(c=>c.branchId===vendor.branchId);assert.equal(intent.mode,choice.mode);assert.equal(intent.expectedPiasters,vendor.itemTotalPiasters);assert.equal(intent.consent.customerId,f.buyer.id);assert.equal(intent.consent.rail,choice.rail);assert.equal(intent.consent.termsVersion,f.review.termsVersion);}
    assert.equal((await db.cart.findUniqueOrThrow({where:{customerId:f.buyer.id},include:{items:true}})).items.length,0);
    assert.equal(await db.dispatchJob.count({where:{orderId:o.id}}),1);assert.equal(await db.sandboxFundingTransfer.count(),0);assert.equal(await db.sandboxFinancialJournal.count(),0);
  }
});
it('records zero-goods branch consent without fabricating a transfer or erasing the separate delivery fee',async()=>{
  const old=await db.product.findUniqueOrThrow({where:{id:products[0].id}});try{await db.product.update({where:{id:old.id},data:{pricePiasters:0,version:{increment:1}}});const f=await fixture(),r=await checkout(f);assert.equal(r.status,201);assert.equal(r.body.fundingConsents[0].goodsPiasters,0);assert.equal(r.body.deliveryQuote.grandTotalPiasters,r.body.deliveryQuote.deliveryFeePiasters);assert.ok(r.body.deliveryQuote.deliveryFeePiasters>0);assert.equal(await db.sandboxFundingTransfer.count(),0);}finally{await db.product.update({where:{id:old.id},data:{pricePiasters:old.pricePiasters,version:{increment:1}}});}
});
it('rejects missing/duplicate/foreign/stale branch consent and arbitrary client pricing without consuming stock or keys',async()=>{
  const f=await fixture(4), before=await db.product.findMany({where:{id:{in:products.slice(0,4).map(p=>p.id)}},select:{id:true,stockQuantity:true},orderBy:{id:'asc'}}),key=randomUUID();
  for(const change of [{consent:false},{termsVersion:'OTHER'},{reviewVersion:'OTHER'},{grandTotalPiasters:1},{destinationLat:1},{branches:[]},{branches:[f.command.branches[0],f.command.branches[0]]},{branches:f.command.branches.slice(1)},{branches:f.command.branches.map((b,i)=>i?b:{...b,expectedGoodsPiasters:b.expectedGoodsPiasters+1})},{branches:f.command.branches.map((b,i)=>i?b:{...b,rail:'REAL_BANK'})},{branches:f.command.branches.map((b,i)=>i?b:{...b,branchId:branches[9].id})}]){
    assert.ok([400,409].includes((await checkout(f,key,{...f.command,...change})).status));assert.equal(await db.mutationReceipt.count({where:{actorId:f.buyer.id,key}}),0);assert.equal(await db.order.count({where:{customerId:f.buyer.id}}),0);
  }
  assert.deepEqual(await db.product.findMany({where:{id:{in:products.slice(0,4).map(p=>p.id)}},select:{id:true,stockQuantity:true},orderBy:{id:'asc'}}),before);
  assert.equal((await checkout(f,key)).status,201);
});
it('rejects expired, consumed, changed-cart and foreign quote bindings without creating additional arrangements',async()=>{
  const f=await fixture(), stored=await db.deliveryQuote.findUniqueOrThrow({where:{id:f.quote.id}});const {id,...copy}=stored;
  const expired=await db.deliveryQuote.create({data:{...copy,createdAt:new Date(Date.now()-300000),expiresAt:new Date(Date.now()-1000)}});
  assert.equal((await checkout(f,randomUUID(),{...f.command,quoteId:expired.id})).status,409);
  const malformed=await db.deliveryQuote.create({data:{...copy,snapshot:[]}});assert.equal((await checkout(f,randomUUID(),{...f.command,quoteId:malformed.id})).status,409);
  const other=await fixture();assert.equal((await checkout(other,randomUUID(),{...other.command,quoteId:f.quote.id})).status,404);
  assert.equal((await checkout(f)).status,201);assert.equal((await checkout(f)).status,409);
  assert.equal(await db.sandboxFundingIntent.count({where:{vendorOrder:{order:{customerId:f.buyer.id}}}}),1);
  const changed=await fixture();assert.equal((await api(changed.buyer,`/cart/items/${products[0].id}`,'PUT',{qty:2,expectedVersion:changed.cart.version})).status,200);assert.equal((await checkout(changed)).status,409);
});
it('deduplicates concurrent identical checkout and rejects operation/body key reuse without a second stock deduction',async()=>{
  const f=await fixture(4),key=randomUUID(),results=await Promise.all([checkout(f,key),checkout(f,key)]);assert.equal(results[0].status,201);assert.deepEqual(results[0],results[1]);assert.deepEqual(await checkout(f,key),results[0]);
  assert.equal(await db.order.count({where:{customerId:f.buyer.id}}),1);assert.equal(await db.sandboxFundingConsent.count({where:{customerId:f.buyer.id}}),4);
  assert.equal((await checkout(f,key,{...f.command,consent:false})).status,400);
  const alternative=f.review.options.find(o=>o.mode!==f.command.branches[0].mode);assert.equal((await checkout(f,key,{...f.command,branches:f.command.branches.map((b,i)=>i?b:{...b,mode:alternative.mode,rail:alternative.rail})})).status,409);
  const q=await db.deliveryQuote.findUniqueOrThrow({where:{id:f.quote.id}}),d=q.snapshot.destination;
  assert.equal((await api(f.buyer,'/orders','POST',{cartVersion:f.cart.version,quoteId:f.quote.id,destinationText:d.destinationText,destinationLat:d.lat,destinationLng:d.lng},key)).status,409);
});
it('rolls back order, all immutable consents, stock and cart on a real second-branch PostgreSQL failure, then retries once',async()=>{
  const f=await fixture(4),key=randomUUID(),before=await db.product.findUniqueOrThrow({where:{id:products[0].id}});assert.match(branches[1].id,/^[a-z0-9]+$/);
  await db.$executeRawUnsafe(`CREATE FUNCTION "${lab.schema}".reject_checkout_fixture() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW."merchantBranchId"=TG_ARGV[0] THEN RAISE EXCEPTION 'Synthetic checkout rollback test'; END IF; RETURN NEW; END $$`);
  await db.$executeRawUnsafe(`CREATE TRIGGER reject_checkout_fixture BEFORE INSERT ON "${lab.schema}"."SandboxFundingConsent" FOR EACH ROW EXECUTE FUNCTION "${lab.schema}".reject_checkout_fixture('${branches[1].id}')`);
  try{assert.equal((await checkout(f,key)).status,500);assert.equal(await db.order.count({where:{customerId:f.buyer.id}}),0);assert.equal(await db.sandboxFundingIntent.count({where:{createdById:f.buyer.id}}),0);assert.equal(await db.mutationReceipt.count({where:{actorId:f.buyer.id,key}}),0);assert.equal((await db.product.findUniqueOrThrow({where:{id:before.id}})).stockQuantity,before.stockQuantity);assert.equal((await db.cart.findUniqueOrThrow({where:{customerId:f.buyer.id},include:{items:true}})).items.length,4);}finally{await db.$executeRawUnsafe(`DROP TRIGGER reject_checkout_fixture ON "${lab.schema}"."SandboxFundingConsent"`);await db.$executeRawUnsafe(`DROP FUNCTION "${lab.schema}".reject_checkout_fixture()`);}
  const result=await checkout(f,key);assert.equal(result.status,201);assert.equal(result.body.fundingConsents.length,4);
});
it('serializes different-key contenders to one complete order and one consent per branch',async()=>{
  const f=await fixture(4),results=await Promise.all([checkout(f),checkout(f)]);assert.deepEqual(results.map(r=>r.status).sort(),[201,409]);assert.equal(await db.order.count({where:{customerId:f.buyer.id}}),1);assert.equal(await db.sandboxFundingConsent.count({where:{customerId:f.buyer.id}}),4);
});
it('rechecks current customer before mutation and withholds a committed receipt after gate closure without rewriting facts',async()=>{
  const f=await fixture(),mutations=app.get(OrdersService).mutations,original=mutations.run.bind(mutations);let entered,release;let arrived=new Promise(r=>{entered=r;}),wait=new Promise(r=>{release=r;});
  mutations.run=async(...args)=>{if(args[2]==='order:create:sandbox-funded'){entered();await wait;}return original(...args);};
  const key=randomUUID();try{const pending=checkout(f,key);await arrived;await db.user.update({where:{id:f.buyer.id},data:{role:'SUPPORT'}});release();assert.equal((await pending).status,403);assert.equal(await db.sandboxFundingIntent.count({where:{createdById:f.buyer.id}}),0);}finally{release();mutations.run=original;await db.user.update({where:{id:f.buyer.id},data:{role:'CUSTOMER'}});}
  arrived=new Promise(r=>{entered=r;});wait=new Promise(r=>{release=r;});mutations.run=async(...args)=>{const result=await original(...args);if(args[2]==='order:create:sandbox-funded'){entered();await wait;}return result;};
  try{const pending=checkout(f,key);await arrived;process.env.CUSTOMER_SANDBOX_CHECKOUT_ENABLED='false';release();assert.equal((await pending).status,503);assert.equal(await db.order.count({where:{customerId:f.buyer.id}}),1);assert.equal(await db.sandboxFundingIntent.count({where:{createdById:f.buyer.id}}),1);}finally{release();mutations.run=original;process.env.CUSTOMER_SANDBOX_CHECKOUT_ENABLED='true';}
  assert.equal((await checkout(f,key)).status,201);assert.equal(await db.order.count({where:{customerId:f.buyer.id}}),1);
});
it('rechecks quote-review customer authority after a consistent snapshot before exposing private branches and amounts',async()=>{
  const f=await fixture(),service=app.get(PrismaService),original=service.$transaction.bind(service);let entered,release;const arrived=new Promise(r=>{entered=r;}),wait=new Promise(r=>{release=r;});
  service.$transaction=async(...args)=>{const result=await original(...args);entered();await wait;return result;};
  try{const pending=api(f.buyer,`/customer/sandbox-journey/checkout-review?quoteId=${f.quote.id}`);await arrived;await db.user.update({where:{id:f.buyer.id},data:{role:'SUPPORT'}});release();const r=await pending;assert.equal(r.status,403);assert.equal(r.body.branches,undefined);}finally{release();service.$transaction=original;await db.user.update({where:{id:f.buyer.id},data:{role:'CUSTOMER'}});}
});
it('keeps the current-customer check after the last asynchronous owned-schema probe before private publication',async()=>{
  for(const kind of ['review','checkout']){
    const f=await fixture(),service=app.get(PrismaService),original=service.$queryRaw;let calls=0,entered,release;
    const arrived=new Promise(r=>{entered=r;}),wait=new Promise(r=>{release=r;});
    service.$queryRaw=async function(...args){const result=await original.apply(this,args);const sql=Array.isArray(args[0])?args[0].join(''):String(args[0]?.sql??'');if(sql.includes('current_schema()')&&++calls===3){entered();await wait;}return result;};
    const key=randomUUID();
    try{const pending=kind==='review'?api(f.buyer,`/customer/sandbox-journey/checkout-review?quoteId=${f.quote.id}`):checkout(f,key);await arrived;await db.user.update({where:{id:f.buyer.id},data:{role:'SUPPORT'}});release();const result=await pending;assert.equal(result.status,403);assert.equal(result.body.branches,undefined);assert.equal(result.body.fundingConsents,undefined);}
    finally{release();service.$queryRaw=original;await db.user.update({where:{id:f.buyer.id},data:{role:'CUSTOMER'}});}
    if(kind==='checkout'){assert.equal((await checkout(f,key)).status,201);assert.equal(await db.order.count({where:{customerId:f.buyer.id}}),1);}
  }
});
it('advertises only current owned sandbox checkout capability and rechecks customer after its hint probe',async()=>{
  const f=await fixture(),path='/customer/sandbox-journey/capabilities';let view=await api(f.buyer,path);assert.equal(view.status,200);assert.equal(view.body.checkoutEnabled,false);assert.equal(view.body.sandboxCheckoutEnabled,true);
  try{process.env.CUSTOMER_SANDBOX_CHECKOUT_ENABLED='false';view=await api(f.buyer,path);assert.equal(view.status,200);assert.equal(view.body.quoteEnabled,true);assert.equal(view.body.sandboxCheckoutEnabled,false);}finally{process.env.CUSTOMER_SANDBOX_CHECKOUT_ENABLED='true';}
  const service=app.get(PrismaService),original=service.$queryRaw;let entered,release;const arrived=new Promise(r=>{entered=r;}),wait=new Promise(r=>{release=r;});
  service.$queryRaw=async function(...args){const result=await original.apply(this,args);entered();await wait;return result;};
  try{const pending=api(f.buyer,path);await arrived;await db.user.update({where:{id:f.buyer.id},data:{role:'SUPPORT'}});release();const result=await pending;assert.equal(result.status,403);assert.equal(result.body.sandboxCheckoutEnabled,undefined);}finally{release();service.$queryRaw=original;await db.user.update({where:{id:f.buyer.id},data:{role:'CUSTOMER'}});}
});


it('keeps raw SQL and ORM operations inside the same interactive transaction after authority probes',async()=>{
  const service=app.get(PrismaService),id=randomUUID();
  const ids=await service.$transaction(async tx=>{
    await tx.$executeRaw`INSERT INTO "AuditLog"(id,action,"entityKind","entityId","detailJson") VALUES(${id},'SYNTHETIC_TRANSACTION_PROBE','OwnedTest',${id},jsonb_build_object('transactionId',txid_current()::text))`;
    const row=await tx.auditLog.findUniqueOrThrow({where:{id}}),raw=await tx.$queryRaw`SELECT txid_current()::text AS id`;
    return {orm:row.detailJson.transactionId,raw:raw[0].id};
  });
  assert.equal(ids.raw,ids.orm,'test interception must preserve Prisma interactive-transaction receiver');
});

// Only this factory-owned nonce schema stores synthetic custody history.
// D3i exercises atomic Rider ACK storage directly; no ACK controller or live
// payment sender is enabled.
async function custodyFixture(paid=true,mode='CUSTOMER_DIRECT',options={}){
  if(!options.riderFixture)await db.rider.updateMany({where:{regionId:region.id},data:{online:false}});
  const f=await fixture(options.vendors??1,options.vehicle??'MOTORCYCLE');for(const choice of f.command.branches.slice(0,options.vendors??1)){choice.mode=mode;choice.rail=({RIDER_COD:'CASH_ON_DELIVERY',CUSTOMER_DIRECT:'SANDBOX_MANUAL',PLATFORM_MERCHANT:'SANDBOX_PSP',PLATFORM_RIDER:'SANDBOX_PSP'})[mode];}
  const created=await checkout(f);assert.equal(created.status,201,JSON.stringify(created.body));
  let link=created.body.fundingConsents[0];const merchant=await user('MERCHANT');
  await db.branchMembership.createMany({data:created.body.fundingConsents.map(child=>({userId:merchant.id,branchId:child.branchId}))});
  for(const child of created.body.fundingConsents){let version=0;for(const status of ['ACCEPTED','PREPARING','READY']){const r=await api(merchant,`/vendor-orders/${child.vendorOrderId}/status`,'PATCH',{status,expectedVersion:version,reason:'Synthetic custody preparation'});assert.equal(r.status,200,JSON.stringify(r.body));version=r.body.version;}}
  const riderUser=options.riderFixture?.riderUser??await user('RIDER');
  const profile=options.riderFixture?{status:200,body:await db.rider.findUniqueOrThrow({where:{id:options.riderFixture.riderId}})}:await api(admin,'/admin/riders','PUT',{userId:riderUser.id,regionId:region.id,vehicleType:options.vehicle??'MOTORCYCLE',status:'ACTIVE',capacityWeightGrams:100000,capacityVolumeCm3:100000,cargoClasses:['GENERAL'],maxOrdersOverride:null,cashLimitPiasters:1000000,expectedVersion:0,reason:'Synthetic custody Rider'});assert.equal(profile.status,200,JSON.stringify(profile.body));
  assert.equal((await api(riderUser,'/rider/availability','POST',{online:true,locationConsent:true})).status,201);assert.equal((await api(riderUser,'/rider/location','POST',{latitude:27,longitude:31})).status,201);
  const job=await api(admin,`/admin/dispatch/orders/${created.body.id}/match`,'POST',{reason:'Synthetic custody matching'});assert.equal(job.status,201,JSON.stringify(job.body));const offer=job.body.offers.find(o=>o.riderId===profile.body.id&&o.state==='OFFERED');assert.ok(offer,JSON.stringify(job.body));assert.equal((await api(riderUser,`/dispatch/offers/${offer.id}/accept`,'POST',{})).status,201);
  if(options.vendors>1){const assigned=await db.dispatchAssignment.findUniqueOrThrow({where:{orderId:created.body.id},include:{route:true}});link=created.body.fundingConsents.find(child=>child.vendorOrderId===assigned.route.plan.stops[0].vendorOrderId);assert.ok(link,'Fixture must use the server-selected first pickup');}
  process.env.FINANCE_SANDBOX_MOCK_PROVIDER_ENABLED='true';process.env.FINANCE_SANDBOX_MOCK_HMAC_KEY=randomBytes(32).toString('hex');
  let collector;
  if(mode.startsWith('PLATFORM_')){collector=await user('FINANCE');await db.regionMembership.create({data:{userId:collector.id,regionId:region.id}});}
  async function incoming(payer,payee,flow){
    const claim=await api(payer,`/finance/arrangements/${link.intentId}/claims`,'POST',{flow,amountPiasters:link.goodsPiasters,evidenceToken:'sandbox_'+randomUUID()});assert.equal(claim.status,201,JSON.stringify(claim.body));
    assert.equal((await api(payee,`/finance/claims/${claim.body.id}/acknowledgement`,'POST',{expectedVersion:claim.body.version,amountPiasters:link.goodsPiasters,acknowledge:true})).status,201);
    if(!paid)return;
    const event={version:1,provider:'TAYARAK_SIGNED_MOCK_V1',eventId:'sandbox_event_'+randomBytes(12).toString('hex'),intentId:link.intentId,claimId:claim.body.id,purpose:'GOODS_PRINCIPAL',flow,amountPiasters:link.goodsPiasters,currency:'EGP',payerKind:flow==='RIDER_TO_MERCHANT'?'RIDER':'CUSTOMER',payerId:flow==='RIDER_TO_MERCHANT'?profile.body.id:f.buyer.id,payeeKind:flow==='CUSTOMER_TO_PLATFORM'?'PLATFORM':'MERCHANT_BRANCH',payeeId:flow==='CUSTOMER_TO_PLATFORM'?'TAYARAK_SANDBOX_PLATFORM':link.branchId,outcome:'CONFIRMED',occurredAt:new Date().toISOString(),isSandbox:true};const eventBody=JSON.stringify(event),signature='v1='+createHmac('sha256',Buffer.from(process.env.FINANCE_SANDBOX_MOCK_HMAC_KEY,'hex')).update(eventBody).digest('hex');const confirmed=await api(admin,`/finance/claims/${claim.body.id}/sandbox-confirmation`,'POST',{expectedVersion:claim.body.version,eventBody,signature});assert.equal(confirmed.status,201,JSON.stringify(confirmed.body));
  }
  if(mode==='CUSTOMER_DIRECT')await incoming(f.buyer,merchant,'CUSTOMER_TO_MERCHANT');
  if(mode==='RIDER_COD'||mode==='PLATFORM_RIDER')await incoming(riderUser,merchant,'RIDER_TO_MERCHANT');
  if(mode.startsWith('PLATFORM_')&&options.collectPlatform!==false)await incoming(f.buyer,collector,'CUSTOMER_TO_PLATFORM');
  if(mode==='PLATFORM_MERCHANT'&&paid){
    process.env.FINANCE_SANDBOX_OUTGOING_ENABLED='true';
    const path=`/finance/arrangements/${link.intentId}/instructions`,page=await api(admin,path);assert.equal(page.status,200,JSON.stringify(page.body));
    const instruction=await api(admin,path,'POST',{flow:'PLATFORM_TO_MERCHANT',amountPiasters:link.goodsPiasters,expectedTransferCount:page.body.budget.transferCount,acknowledge:true});assert.equal(instruction.status,201,JSON.stringify(instruction.body));
    assert.equal((await api(collector,`/finance/instructions/${instruction.body.id}/review`,'POST',{expectedVersion:1,state:'APPROVED'})).status,201);
    const started=await api(admin,`/finance/instructions/${instruction.body.id}/start-attempt`,'POST',{expectedVersion:2,acknowledge:true});assert.equal(started.status,201,JSON.stringify(started.body));assert.equal(started.body.providerRequestSent,false);
    const attempt=await db.sandboxFundingExecutionAttempt.findUniqueOrThrow({where:{id:started.body.attemptId},include:{instruction:true}}),h=attempt.instruction;
    const event={version:1,provider:attempt.provider,eventId:'sandbox_outgoing_'+randomBytes(16).toString('hex'),instructionId:h.id,attemptId:attempt.id,attemptNonce:attempt.nonce,purpose:'GOODS_PRINCIPAL',flow:h.flow,amountPiasters:h.amountPiasters,currency:'EGP',payerKind:'PLATFORM',payerId:'TAYARAK_SANDBOX_PLATFORM',payeeKind:h.beneficiaryKind,payeeId:h.beneficiaryId,outcome:'CONFIRMED',occurredAt:new Date().toISOString(),isSandbox:true};const eventBody=JSON.stringify(event),signature='outgoing-v1='+createHmac('sha256',Buffer.from(process.env.FINANCE_SANDBOX_MOCK_HMAC_KEY,'hex')).update(eventBody).digest('hex');
    assert.equal((await api(admin,`/finance/attempts/${attempt.id}/observations`,'POST',{eventBody,signature})).status,201);
    assert.equal((await api(merchant,`/finance/beneficiary/attempts/${attempt.id}/acknowledgement`,'POST',{expectedVersion:4,amountPiasters:link.goodsPiasters,acknowledge:true})).status,201);
    if(options.completeOutgoing!==false){const posted=await api(collector,`/finance/attempts/${attempt.id}/sandbox-completion`,'POST',{expectedVersion:4,acknowledge:true});assert.equal(posted.status,201,JSON.stringify(posted.body));assert.equal(posted.body.providerRequestSent,false);}
  }
  const a=await db.dispatchAssignment.findUniqueOrThrow({where:{orderId:created.body.id},include:{route:true}}),v=await db.vendorOrder.findUniqueOrThrow({where:{id:link.vendorOrderId}});
  const data={protocolVersion:1,version:1,kind:'MERCHANT_DECLARED',orderId:created.body.id,vendorOrderId:link.vendorOrderId,merchantBranchId:link.branchId,riderId:profile.body.id,riderUserId:riderUser.id,assignmentId:a.id,assignmentAcceptedAt:a.acceptedAt,routeId:a.routeId,routeVersion:a.route.version,vendorOrderVersion:v.version,intentId:link.intentId,actorId:merchant.id,actorRole:'MERCHANT'};
  return {...f,orderId:created.body.id,link,merchant,riderUser,riderId:profile.body.id,assignment:a,data,
    fundingConsents:created.body.fundingConsents,fundBranch:async child=>{assert.equal(mode,'CUSTOMER_DIRECT');assert.ok(created.body.fundingConsents.some(c=>c.vendorOrderId===child.vendorOrderId));const original=link;try{link=child;await incoming(f.buyer,merchant,'CUSTOMER_TO_MERCHANT');}finally{link=original;}}};
}
it('stores one immutable owned merchant declaration with trusted time/audit and no physical or monetary transition',async()=>{
  const f=await custodyFixture(),moneyBefore=await Promise.all([db.sandboxFundingTransfer.count({where:{intentId:f.link.intentId}}),db.sandboxFinancialJournal.count({where:{intentId:f.link.intentId}})]),riderBefore=await db.rider.findUniqueOrThrow({where:{id:f.riderId}}),stock=await db.product.findUniqueOrThrow({where:{id:products[0].id}});
  const row=await db.sandboxCustodyEvent.create({data:f.data});assert.equal(row.kind,'MERCHANT_DECLARED');assert.equal(row.version,1);assert.equal(row.declarationId,null);assert.ok(row.occurredAt>=f.assignment.acceptedAt);
  const binding={orderId:row.orderId,vendorOrderId:row.vendorOrderId,merchantBranchId:row.merchantBranchId,riderId:row.riderId,riderUserId:row.riderUserId,assignmentId:row.assignmentId,acceptedAt:row.assignmentAcceptedAt.toISOString()};const projection=projectSandboxCustody(binding,[{id:row.id,version:row.version,kind:row.kind,actorId:row.actorId,actorRole:row.actorRole,occurredAt:row.occurredAt.toISOString(),declarationId:row.declarationId,binding}]);assert.equal(projection.phase,'DECLARED');assert.equal(projection.reportedCustodian,'UNKNOWN');assert.equal(projection.custodyWriteEnabled,false);
  assert.equal(await db.auditLog.count({where:{entityKind:'SandboxCustodyEvent',entityId:row.id,action:'SANDBOX_CUSTODY_DECLARED',actorId:f.merchant.id}}),1);
  assert.deepEqual(await Promise.all([db.sandboxFundingTransfer.count({where:{intentId:f.link.intentId}}),db.sandboxFinancialJournal.count({where:{intentId:f.link.intentId}})]),moneyBefore);
  const vendor=await db.vendorOrder.findUniqueOrThrow({where:{id:f.link.vendorOrderId}});assert.equal(vendor.status,'READY');assert.equal(vendor.version,f.data.vendorOrderVersion+1);assert.equal((await db.order.findUniqueOrThrow({where:{id:f.orderId}})).status,'CONFIRMED');assert.equal((await db.dispatchRoute.findUniqueOrThrow({where:{id:f.data.routeId}})).version,f.data.routeVersion);assert.equal((await db.rider.findUniqueOrThrow({where:{id:f.riderId}})).operationVersion,riderBefore.operationVersion+1);assert.equal((await db.product.findUniqueOrThrow({where:{id:products[0].id}})).stockQuantity,stock.stockQuantity);
  await assert.rejects(db.sandboxCustodyEvent.update({where:{id:row.id},data:{actorRole:'RIDER'}}),/append only/);await assert.rejects(db.sandboxCustodyEvent.delete({where:{id:row.id}}),/append only/);
});
it('refuses incomplete Rider acknowledgement, forged time/transaction, stale scope and unverified merchant funds before custody writes',async()=>{
  const f=await custodyFixture();
  for(const change of [{kind:'RIDER_ACKNOWLEDGED',version:2,actorRole:'RIDER',actorId:f.riderUser.id},{occurredAt:new Date('2000-01-01T00:00:00.000Z')},{createdTransactionId:1n},{routeVersion:f.data.routeVersion+1},{vendorOrderVersion:f.data.vendorOrderVersion+1},{actorId:f.riderUser.id},{assignmentAcceptedAt:new Date(0)}])await assert.rejects(db.sandboxCustodyEvent.create({data:{...f.data,...change}}),/Owned synthetic|Current scoped/);
  assert.equal(await db.sandboxCustodyEvent.count({where:{orderId:f.orderId}}),0);assert.equal((await db.vendorOrder.findUniqueOrThrow({where:{id:f.link.vendorOrderId}})).version,f.data.vendorOrderVersion);
  const unpaid=await custodyFixture(false);await assert.rejects(db.sandboxCustodyEvent.create({data:unpaid.data}),/Exact canonical merchant principal/);assert.equal(await db.sandboxCustodyEvent.count({where:{orderId:unpaid.orderId}}),0);
});
it('holds declarations after whole cancellation or changed current merchant grant and schema ownership',async()=>{
  const f=await custodyFixture();await db.branchMembership.delete({where:{userId_branchId:{userId:f.merchant.id,branchId:f.link.branchId}}});await assert.rejects(db.sandboxCustodyEvent.create({data:f.data}),/Current scoped/);await db.branchMembership.create({data:{userId:f.merchant.id,branchId:f.link.branchId}});
  const nonce=(await db.$queryRaw`SELECT obj_description(oid,'pg_namespace') AS nonce FROM pg_namespace WHERE nspname=current_schema()`)[0].nonce;assert.match(nonce,/^tayarak-owned-finance-lab:[a-f0-9]{64}$/);assert.match(lab.schema,/^tayarak_finance_demo_[a-f0-9]{24}$/);
  try{await db.$executeRawUnsafe(`COMMENT ON SCHEMA "${lab.schema}" IS 'CHANGED_SYNTHETIC_OWNER'`);await assert.rejects(db.sandboxCustodyEvent.create({data:f.data}),/Owned synthetic/);}finally{await db.$executeRawUnsafe(`COMMENT ON SCHEMA "${lab.schema}" IS '${nonce}'`);}
  assert.equal((await api(f.buyer,`/orders/${f.orderId}/cancellation-requests`,'POST',{reason:'Synthetic declaration cancellation'})).status,201);await assert.rejects(db.sandboxCustodyEvent.create({data:f.data}),/Current scoped/);assert.equal(await db.sandboxCustodyEvent.count({where:{orderId:f.orderId}}),0);
});
it('freezes declared direct-funded assignment/route/Rider/vendor bindings without inventing physical custody',async()=>{
  const f=await custodyFixture();await db.sandboxCustodyEvent.create({data:f.data});const otherUser=await user('RIDER'),other=await db.rider.create({data:{userId:otherUser.id,regionId:region.id,vehicleType:'MOTORCYCLE',status:'ACTIVE',online:true,locationConsentAt:new Date(),locationAt:new Date(),latitude:27,longitude:31,capacityWeightGrams:100000,capacityVolumeCm3:100000,cargoClasses:['GENERAL'],cashLimitPiasters:1000000}}),otherRoute=await db.dispatchRoute.create({data:{riderId:other.id,plan:{synthetic:true}}}),replacementUser=await user('RIDER');
  await assert.rejects(db.dispatchAssignment.update({where:{id:f.data.assignmentId},data:{routeId:otherRoute.id}}),/Declared custody assignment/);await assert.rejects(db.dispatchAssignment.delete({where:{id:f.data.assignmentId}}),/Declared custody assignment/);await assert.rejects(db.dispatchAssignment.update({where:{id:f.data.assignmentId},data:{acceptedAt:new Date()}}),/Declared custody assignment/);
  await assert.rejects(db.dispatchRoute.update({where:{id:f.data.routeId},data:{riderId:other.id}}),/Declared custody route/);await assert.rejects(db.rider.update({where:{id:f.riderId},data:{userId:replacementUser.id}}),/Declared custody Rider/);await assert.rejects(db.vendorOrder.update({where:{id:f.link.vendorOrderId},data:{branchId:branches[1].id}}),/Declared custody vendor/);await assert.rejects(db.vendorOrder.update({where:{id:f.link.vendorOrderId},data:{itemTotalPiasters:102}}),/Declared custody vendor/);
  await db.dispatchAssignment.update({where:{id:f.data.assignmentId},data:{active:false}});assert.equal(await db.sandboxCustodyEvent.count({where:{orderId:f.orderId}}),1);assert.equal((await db.vendorOrder.findUniqueOrThrow({where:{id:f.link.vendorOrderId}})).status,'READY');
  const job=await db.dispatchJob.findUniqueOrThrow({where:{orderId:f.orderId}});const denied=await api(admin,`/admin/dispatch/jobs/${job.id}/manual-assign`,'POST',{riderId:other.id,reason:'Synthetic declared-custody reassignment',expectedVersion:job.version});assert.equal(denied.status,409,JSON.stringify(denied.body));assert.equal(denied.body.message,'Paid or collected goods require reviewed chain of custody');
});

it('aborts stale serializable all-mode handoff and identity writers after a read-committed declaration',async()=>{
  for(const kind of ['assignment','route','rider','vendor']){
    const f=await custodyFixture(),otherUser=await user('RIDER');let target;
    if(kind==='assignment'||kind==='route'){const r=await db.rider.create({data:{userId:otherUser.id,regionId:region.id,vehicleType:'MOTORCYCLE'}});target=kind==='assignment'?(await db.dispatchRoute.create({data:{riderId:r.id,plan:{synthetic:true}}})).id:r.id;}else target=kind==='rider'?otherUser.id:branches[1].id;
    let entered,release;const arrived=new Promise(r=>entered=r),wait=new Promise(r=>release=r);
    const stale=db.$transaction(async tx=>{await tx.sandboxCustodyEvent.count({where:{orderId:f.orderId}});entered();await wait;
      if(kind==='assignment')await tx.dispatchAssignment.update({where:{id:f.data.assignmentId},data:{routeId:target}});
      else if(kind==='route')await tx.dispatchRoute.update({where:{id:f.data.routeId},data:{riderId:target}});
      else if(kind==='rider')await tx.rider.update({where:{id:f.riderId},data:{userId:target}});
      else await tx.vendorOrder.update({where:{id:f.link.vendorOrderId},data:{branchId:target}});
    },{isolationLevel:'Serializable',timeout:15000});
    try{await arrived;await db.$transaction(tx=>tx.sandboxCustodyEvent.create({data:f.data}),{isolationLevel:'ReadCommitted'});release();await assert.rejects(stale,e=>e.code==='P2034'||e.code==='P2010'&&['40001','40P01'].includes(String(e.meta?.code)));}
    finally{release();await stale.catch(()=>{});}
    assert.equal((await db.dispatchAssignment.findUniqueOrThrow({where:{id:f.data.assignmentId}})).routeId,f.data.routeId);assert.equal((await db.dispatchRoute.findUniqueOrThrow({where:{id:f.data.routeId}})).riderId,f.riderId);assert.equal((await db.rider.findUniqueOrThrow({where:{id:f.riderId}})).userId,f.riderUser.id);assert.equal((await db.vendorOrder.findUniqueOrThrow({where:{id:f.link.vendorOrderId}})).branchId,f.link.branchId);
  }
});

it('binds merchant declarations to canonical principal in all four funding arrangements without any money writes',async()=>{
  for(const mode of ['RIDER_COD','CUSTOMER_DIRECT','PLATFORM_RIDER','PLATFORM_MERCHANT']){
    const f=await custodyFixture(true,mode),before=await db.sandboxFundingTransfer.count({where:{intentId:f.link.intentId}});const row=await db.sandboxCustodyEvent.create({data:f.data});assert.equal(row.kind,'MERCHANT_DECLARED');assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:f.link.intentId}}),before);assert.equal((await db.vendorOrder.findUniqueOrThrow({where:{id:f.link.vendorOrderId}})).status,'READY');
  }
});
it('does not promote unposted platform success or unfunded Rider reimbursement into custody prerequisites',async()=>{
  const pending=await custodyFixture(true,'PLATFORM_MERCHANT',{completeOutgoing:false});await assert.rejects(db.sandboxCustodyEvent.create({data:pending.data}),/Canonical funding review hold|Exact canonical merchant principal/);
  const unbacked=await custodyFixture(true,'PLATFORM_RIDER',{collectPlatform:false});await assert.rejects(db.sandboxCustodyEvent.create({data:unbacked.data}),/Canonical platform funding/);assert.equal(await db.sandboxCustodyEvent.count({where:{orderId:{in:[pending.orderId,unbacked.orderId]}}}),0);
});

it('refuses custody declarations in both ordinary public dev/test schemas before touching any supplied foreign identity',async()=>{
  const f=await custodyFixture();
  for(const url of [saved.DATABASE_URL,process.env.TEST_DATABASE_URL]){const publicDb=new PrismaClient({datasourceUrl:url});try{await assert.rejects(publicDb.sandboxCustodyEvent.create({data:f.data}),/Owned synthetic/);assert.equal(await publicDb.sandboxCustodyEvent.count(),0);}finally{await publicDb.$disconnect();}}
});

it('serializes merchant declaration versus whole-order cancellation without erasing paid facts or recording pickup',async()=>{
  const f=await custodyFixture(),before=await db.sandboxFundingTransfer.count({where:{intentId:f.link.intentId}});
  const [declaration,cancellation]=await Promise.allSettled([db.sandboxCustodyEvent.create({data:f.data}),api(f.buyer,`/orders/${f.orderId}/cancellation-requests`,'POST',{reason:'Synthetic declaration-cancellation race'})]);
  assert.equal(cancellation.status,'fulfilled');assert.equal(cancellation.value.status,201,JSON.stringify(cancellation.value.body));
  const count=await db.sandboxCustodyEvent.count({where:{orderId:f.orderId}});assert.equal(count,declaration.status==='fulfilled'?1:0);if(declaration.status==='fulfilled')assert.equal(declaration.value.kind,'MERCHANT_DECLARED');
  assert.equal((await db.order.findUniqueOrThrow({where:{id:f.orderId}})).status,'CANCELLATION_REQUESTED');assert.notEqual((await db.vendorOrder.findUniqueOrThrow({where:{id:f.link.vendorOrderId}})).status,'PICKED_UP');assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:f.link.intentId}}),before);await assert.rejects(db.sandboxCustodyEvent.create({data:f.data}),/Current scoped/);
});


const custodyPath=f=>`/vendor-orders/${f.link.vendorOrderId}/sandbox-custody-declaration`;
const declarationBody=f=>({protocolVersion:1,expectedVendorVersion:f.data.vendorOrderVersion,expectedRouteVersion:f.data.routeVersion,confirm:true});
it('custody facade is explicitly off and exposes no current or foreign private statement before its gates',async()=>{
 const f=await custodyFixture(),path=custodyPath(f),key=randomUUID();process.env.SANDBOX_CUSTODY_DECLARATIONS_ENABLED='false';
 assert.equal((await api(f.merchant,path)).status,503);assert.equal((await api(f.merchant,path,'POST',declarationBody(f),key)).status,503);assert.equal(await db.sandboxCustodyEvent.count({where:{orderId:f.orderId}}),0);assert.equal(await db.mutationReceipt.count({where:{actorId:f.merchant.id,key}}),0);
 process.env.SANDBOX_CUSTODY_DECLARATIONS_ENABLED='true';const original=process.env.DATABASE_URL;try{process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;assert.equal((await api(f.merchant,path)).status,503);}finally{process.env.DATABASE_URL=original;}
});
it('custody facade returns current own-branch readiness/history without other party identities or proof data',async()=>{
 const f=await custodyFixture(),path=custodyPath(f);process.env.SANDBOX_CUSTODY_DECLARATIONS_ENABLED='true';const r=await api(f.merchant,path);assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.canDeclareHint,true);assert.equal(r.body.declaration,null);assert.equal(r.body.snapshot.goodsPiasters,f.link.goodsPiasters);assert.equal(r.body.snapshot.vendorOrderVersion,f.data.vendorOrderVersion);assert.equal(r.body.physicalPickupRecorded,false);assert.equal(r.body.financialMovement,false);
 assert.ok(!/riderUserId|actorId|destination|signature|nonce|createdTransactionId/.test(JSON.stringify(r.body)));
 const raw=await fetch(base+'/api'+path,{headers:{Authorization:'Bearer '+tokens.get(f.merchant.id)}});assert.equal(raw.headers.get('cache-control'),'no-store');
 for(const actor of [f.buyer,f.riderUser,admin]){assert.equal((await api(actor,path)).status,403);assert.equal((await api(actor,path,'POST',declarationBody(f))).status,403);}
 const foreign=await user('MERCHANT');const denied=await api(foreign,path);assert.equal(denied.status,404);assert.equal(denied.body.snapshot,undefined);assert.equal((await api(foreign,path,'POST',declarationBody(f))).status,404);
});
it('custody facade derives every binding from the server and replays only the same actor/key/body once',async()=>{
 const f=await custodyFixture(),path=custodyPath(f),body=declarationBody(f),key=randomUUID();process.env.SANDBOX_CUSTODY_DECLARATIONS_ENABLED='true';const before=await db.sandboxFundingTransfer.count({where:{intentId:f.link.intentId}});
 const first=await api(f.merchant,path,'POST',body,key);assert.equal(first.status,201,JSON.stringify(first.body));assert.equal(first.body.kind,'MERCHANT_DECLARED');assert.equal(first.body.reportedCustodian,'UNKNOWN');assert.equal(first.body.physicalPickupRecorded,false);assert.equal(first.body.realCustodyEnabled,false);assert.equal(first.body.riderAcknowledgementEnabled,false);
 const row=await db.sandboxCustodyEvent.findUniqueOrThrow({where:{id:first.body.id}});for(const k of ['orderId','vendorOrderId','merchantBranchId','riderId','riderUserId','assignmentId','routeId','intentId','actorId'])assert.equal(row[k],f.data[k]);
 const replay=await api(f.merchant,path,'POST',body,key);assert.equal(replay.status,201);assert.deepEqual(replay.body,first.body);assert.equal((await api(f.merchant,path,'POST',{...body,expectedRouteVersion:body.expectedRouteVersion+1},key)).status,409);assert.equal((await api(f.merchant,path,'POST',body)).status,409);
 const read=await api(f.merchant,path);assert.equal(read.body.canDeclareHint,false);assert.equal(read.body.declaration.id,first.body.id);assert.equal(read.body.declaration.authoredByMe,true);assert.equal(read.body.snapshot.vendorOrderVersion,f.data.vendorOrderVersion+1);
 const colleague=await user('MERCHANT');await db.branchMembership.create({data:{userId:colleague.id,branchId:f.link.branchId}});assert.equal((await api(colleague,path)).body.declaration.authoredByMe,false);
 assert.equal(await db.sandboxCustodyEvent.count({where:{orderId:f.orderId}}),1);assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:f.link.intentId}}),before);
});
it('custody facade refuses untrusted identity/money fields and invalid confirmation without consuming the key',async()=>{
 const f=await custodyFixture(),path=custodyPath(f),body=declarationBody(f),key=randomUUID();process.env.SANDBOX_CUSTODY_DECLARATIONS_ENABLED='true';
 for(const change of [{actorId:admin.id},{riderId:f.riderId},{intentId:f.link.intentId},{goodsPiasters:0},{distance:0},{confirm:false},{confirm:'true'},{protocolVersion:2},{expectedVendorVersion:1.5},{expectedVendorVersion:-1}])assert.equal((await api(f.merchant,path,'POST',{...body,...change},key)).status,400);
 assert.equal(await db.mutationReceipt.count({where:{actorId:f.merchant.id,key}}),0);assert.equal((await api(f.merchant,path,'POST',body,key)).status,201);
});
it('custody facade holds stale or unverified funding and cancellation even with freshly refreshed versions',async()=>{
 process.env.SANDBOX_CUSTODY_DECLARATIONS_ENABLED='true';const f=await custodyFixture(),path=custodyPath(f);assert.equal((await api(f.merchant,path,'POST',{...declarationBody(f),expectedVendorVersion:f.data.vendorOrderVersion+1})).status,409);
 const unpaid=await custodyFixture(false),u=await api(unpaid.merchant,custodyPath(unpaid));assert.equal(u.status,200);assert.equal(u.body.canDeclareHint,false);assert.ok(u.body.holds.includes('MERCHANT_PRINCIPAL_NOT_CONFIRMED'));assert.equal((await api(unpaid.merchant,custodyPath(unpaid),'POST',declarationBody(unpaid))).status,409);
 assert.equal((await api(f.buyer,`/orders/${f.orderId}/cancellation-requests`,'POST',{reason:'Synthetic facade freeze'})).status,201);const closed=await api(f.merchant,path);assert.equal(closed.status,200);assert.equal(closed.body.canDeclareHint,false);const b={protocolVersion:1,expectedVendorVersion:closed.body.snapshot.vendorOrderVersion,expectedRouteVersion:closed.body.snapshot.routeVersion,confirm:true};assert.equal((await api(f.merchant,path,'POST',b)).status,409);assert.equal(await db.sandboxCustodyEvent.count({where:{orderId:{in:[f.orderId,unpaid.orderId]}}}),0);
});
it('custody facade serializes same-key and competing-key submissions to one immutable declaration',async()=>{
 process.env.SANDBOX_CUSTODY_DECLARATIONS_ENABLED='true';for(const same of [true,false]){const f=await custodyFixture(),body=declarationBody(f),key=randomUUID(),path=custodyPath(f);const results=await Promise.all([api(f.merchant,path,'POST',body,key),api(f.merchant,path,'POST',body,same?key:randomUUID())]);assert.deepEqual(results.map(r=>r.status).sort(),same?[201,201]:[201,409]);if(same)assert.deepEqual(results[0].body,results[1].body);assert.equal(await db.sandboxCustodyEvent.count({where:{orderId:f.orderId}}),1);assert.equal((await db.vendorOrder.findUniqueOrThrow({where:{id:f.link.vendorOrderId}})).version,f.data.vendorOrderVersion+1);}
});
it('custody facade declares all four canonically funded arrangements without posting or advancing pickup',async()=>{
 process.env.SANDBOX_CUSTODY_DECLARATIONS_ENABLED='true';
 for(const mode of ['RIDER_COD','CUSTOMER_DIRECT','PLATFORM_MERCHANT','PLATFORM_RIDER']){
  const f=await custodyFixture(true,mode),path=custodyPath(f),before=await db.sandboxFundingTransfer.count({where:{intentId:f.link.intentId}});
  const ready=await api(f.merchant,path);assert.equal(ready.status,200);assert.deepEqual(ready.body.holds,[]);assert.equal(ready.body.canDeclareHint,true);
  const declared=await api(f.merchant,path,'POST',declarationBody(f));assert.equal(declared.status,201,JSON.stringify(declared.body));assert.equal(declared.body.physicalPickupRecorded,false);assert.equal(declared.body.financialMovement,false);
  assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:f.link.intentId}}),before);assert.equal((await db.vendorOrder.findUniqueOrThrow({where:{id:f.link.vendorOrderId}})).status,'READY');assert.equal((await db.order.findUniqueOrThrow({where:{id:f.orderId}})).status,'CONFIRMED');
 }
});
it('custody facade withholds read snapshots after role, branch grant or schema ownership revocation',async()=>{
 process.env.SANDBOX_CUSTODY_DECLARATIONS_ENABLED='true';for(const kind of ['role','grant','owner']){
  const f=await custodyFixture(),service=app.get(PrismaService),original=service.$transaction;let entered,release;const arrived=new Promise(r=>entered=r),wait=new Promise(r=>release=r);let nonce;
  service.$transaction=async function(...args){const result=await original.apply(this,args);entered();await wait;return result;};
  try{const pending=api(f.merchant,custodyPath(f));await arrived;if(kind==='role')await db.user.update({where:{id:f.merchant.id},data:{role:'SUPPORT'}});else if(kind==='grant')await db.branchMembership.delete({where:{userId_branchId:{userId:f.merchant.id,branchId:f.link.branchId}}});else{nonce=(await db.$queryRaw`SELECT obj_description(oid,'pg_namespace') AS nonce FROM pg_namespace WHERE nspname=current_schema()`)[0].nonce;assert.match(nonce,/^tayarak-owned-finance-lab:[a-f0-9]{64}$/);await db.$executeRawUnsafe(`COMMENT ON SCHEMA "${lab.schema}" IS 'CHANGED_SYNTHETIC_OWNER'`);}release();const r=await pending;assert.equal(r.status,kind==='owner'?503:404);assert.equal(r.body.snapshot,undefined);assert.equal(r.body.declaration,undefined);}
  finally{release();service.$transaction=original;if(nonce)await db.$executeRawUnsafe(`COMMENT ON SCHEMA "${lab.schema}" IS '${nonce}'`);}
 }
});
it('custody facade closes a write hint after its snapshot without hiding authorized read-only history',async()=>{
 process.env.SANDBOX_CUSTODY_DECLARATIONS_ENABLED='true';const f=await custodyFixture(),service=app.get(PrismaService),original=service.$transaction;
 service.$transaction=async function(...args){const r=await original.apply(this,args);process.env.FINANCE_SANDBOX_WRITES_ENABLED='false';return r;};
 try{const r=await api(f.merchant,custodyPath(f));assert.equal(r.status,200);assert.equal(r.body.canDeclareHint,false);}finally{service.$transaction=original;process.env.FINANCE_SANDBOX_WRITES_ENABLED='true';}
});
it('custody facade preserves a committed uncertain503 receipt and exact retry without duplicate counters',async()=>{
 process.env.SANDBOX_CUSTODY_DECLARATIONS_ENABLED='true';const f=await custodyFixture(),service=app.get(PrismaService),original=service.$transaction,body=declarationBody(f),key=randomUUID(),path=custodyPath(f);
 service.$transaction=async function(...args){const r=await original.apply(this,args);process.env.FINANCE_SANDBOX_WRITES_ENABLED='false';return r;};
 try{const r=await api(f.merchant,path,'POST',body,key);assert.equal(r.status,503);assert.equal(r.body.id,undefined);}finally{service.$transaction=original;}
 try{assert.equal(await db.sandboxCustodyEvent.count({where:{orderId:f.orderId}}),1);assert.equal((await api(f.merchant,path)).body.declaration.kind,'MERCHANT_DECLARED');}finally{process.env.FINANCE_SANDBOX_WRITES_ENABLED='true';}
 const retry=await api(f.merchant,path,'POST',body,key);assert.equal(retry.status,201,JSON.stringify(retry.body));assert.equal(await db.sandboxCustodyEvent.count({where:{orderId:f.orderId}}),1);assert.equal((await db.vendorOrder.findUniqueOrThrow({where:{id:f.link.vendorOrderId}})).version,f.data.vendorOrderVersion+1);
});
it('custody facade rechecks current membership inside the mutation before any declaration or key receipt',async()=>{
 process.env.SANDBOX_CUSTODY_DECLARATIONS_ENABLED='true';const f=await custodyFixture(),{CustodyDeclarations}=await import('../dist/finance/custody-declarations.js'),mutations=app.get(CustodyDeclarations).mutations,original=mutations.run,key=randomUUID();let entered,release;const arrived=new Promise(r=>entered=r),wait=new Promise(r=>release=r);
 mutations.run=async function(...args){entered();await wait;return original.apply(this,args);};
 try{const pending=api(f.merchant,custodyPath(f),'POST',declarationBody(f),key);await arrived;await db.branchMembership.delete({where:{userId_branchId:{userId:f.merchant.id,branchId:f.link.branchId}}});release();assert.equal((await pending).status,404);}finally{release();mutations.run=original;}
 assert.equal(await db.sandboxCustodyEvent.count({where:{orderId:f.orderId}}),0);assert.equal(await db.mutationReceipt.count({where:{actorId:f.merchant.id,key}}),0);
});
it('custody facade withholds a committed declaration after role revocation but retains exact historical retry',async()=>{
 process.env.SANDBOX_CUSTODY_DECLARATIONS_ENABLED='true';const f=await custodyFixture(),service=app.get(PrismaService),original=service.$transaction,key=randomUUID(),body=declarationBody(f),path=custodyPath(f);
 service.$transaction=async function(...args){const r=await original.apply(this,args);await db.user.update({where:{id:f.merchant.id},data:{role:'SUPPORT'}});return r;};
 try{const r=await api(f.merchant,path,'POST',body,key);assert.equal(r.status,404);assert.equal(r.body.id,undefined);}finally{service.$transaction=original;await db.user.update({where:{id:f.merchant.id},data:{role:'MERCHANT'}});}
 const r=await api(f.merchant,path,'POST',body,key);assert.equal(r.status,201,JSON.stringify(r.body));assert.equal(await db.sandboxCustodyEvent.count({where:{orderId:f.orderId}}),1);
});

async function prepareOwnedPickupAck(f,declaration){
 const assignment=await db.dispatchAssignment.findUniqueOrThrow({where:{id:f.data.assignmentId},include:{route:{include:{rider:true,assignments:{where:{active:true}}}}}}),route=assignment.route,rider=route.rider;
 const orders=await db.order.findMany({where:{id:{in:route.assignments.map(a=>a.orderId)}},include:{vendorOrders:{include:{items:true}},cancellations:{select:{id:true}}}}),vendor=orders.flatMap(o=>o.vendorOrders).find(v=>v.id===f.link.vendorOrderId);
 const policy=await db.vehiclePolicy.findUniqueOrThrow({where:{regionId_vehicleType:{regionId:rider.regionId,vehicleType:rider.vehicleType}}}),plan=route.plan;
 const matrix=await app.get(RoadRouting).matrix(plan.stops.map(s=>({lat:s.lat,lng:s.lng})),rider.vehicleType),[{projectedAt}]=await db.$queryRaw`SELECT clock_timestamp()::timestamptz(3) AS "projectedAt"`;
 const projected=projectPickupRouteProgress({plan,routeFrozen:route.isFrozen,activeOrders:orders.map(o=>({id:o.id,status:o.status,hasCancellation:o.cancellations.length>0})),vendorOrders:orders.flatMap(o=>o.vendorOrders.map(v=>({id:v.id,orderId:o.id,status:v.status,weightGrams:v.items.reduce((n,i)=>n+i.qty*i.weightGramsSnapshot,0),volumeCm3:v.items.reduce((n,i)=>n+i.qty*i.volumeCm3Snapshot,0)}))),vendorOrderId:vendor.id,matrix,now:projectedAt.valueOf(),limits:{maxWeightGrams:Math.min(policy.maxWeightGrams,rider.capacityWeightGrams),maxVolumeCm3:Math.min(policy.maxVolumeCm3,rider.capacityVolumeCm3),maxReadyWaitSeconds:policy.maxReadyWaitSeconds}});
 return {...f.data,id:randomUUID(),version:2,kind:'RIDER_ACKNOWLEDGED',actorId:f.riderUser.id,actorRole:'RIDER',declarationId:declaration.id,routeVersion:route.version,vendorOrderVersion:vendor.version,routeBefore:plan,routeAfter:JSON.parse(JSON.stringify(projected.remainingPlan)),roadMatrix:matrix,routeProjectedAt:projectedAt,policyVersion:policy.version,riderOperationVersion:rider.operationVersion};
}
it('owned Rider pickup atomically records original independent acknowledgement and route/status effects in all four arrangements',async()=>{
 for(const mode of ['RIDER_COD','CUSTOMER_DIRECT','PLATFORM_MERCHANT','PLATFORM_RIDER']){
  const f=await custodyFixture(true,mode),declaration=await db.sandboxCustodyEvent.create({data:f.data}),data=await prepareOwnedPickupAck(f,declaration);
  const before={order:await db.order.findUniqueOrThrow({where:{id:f.orderId}}),quote:await db.deliveryQuote.findUniqueOrThrow({where:{id:f.quote.id}}),stock:await db.product.findMany({where:{id:{in:products.map(p=>p.id)}},select:{id:true,stockQuantity:true},orderBy:{id:'asc'}}),transfers:await db.sandboxFundingTransfer.count({where:{intentId:f.link.intentId}}),journals:await db.sandboxFinancialJournal.count({where:{intentId:f.link.intentId}})};
  const ack=await db.sandboxCustodyEvent.create({data});assert.equal(ack.kind,'RIDER_ACKNOWLEDGED');assert.equal(ack.actorId,f.riderUser.id);assert.equal(ack.declarationId,declaration.id);assert.deepEqual(ack.routeBefore,data.routeBefore);assert.deepEqual(ack.routeAfter,data.routeAfter);
  const child=await db.vendorOrder.findUniqueOrThrow({where:{id:f.link.vendorOrderId}}),parent=await db.order.findUniqueOrThrow({where:{id:f.orderId}}),route=await db.dispatchRoute.findUniqueOrThrow({where:{id:data.routeId}}),rider=await db.rider.findUniqueOrThrow({where:{id:f.riderId}});
  assert.equal(parent.updatedAt.valueOf(),ack.occurredAt.valueOf(),'Atomic master metadata must use the same trusted transaction time');
  assert.equal(child.status,'PICKED_UP');assert.equal(child.version,data.vendorOrderVersion+1);assert.equal(parent.status,'OUT_FOR_DELIVERY');assert.equal(parent.version,before.order.version+1);assert.equal(parent.productsTotalPiasters,before.order.productsTotalPiasters);assert.equal(parent.deliveryFeePiasters,before.order.deliveryFeePiasters);assert.equal(parent.commissionPiasters,before.order.commissionPiasters);assert.equal(route.version,data.routeVersion+1);assert.equal(route.plan.stops.length,1);assert.equal(route.plan.stops[0].kind,'DROPOFF');assert.equal(rider.operationVersion,data.riderOperationVersion+1);
  assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:f.link.intentId}}),before.transfers);assert.equal(await db.sandboxFinancialJournal.count({where:{intentId:f.link.intentId}}),before.journals);assert.equal(await db.sandboxCustodyEvent.count({where:{orderId:f.orderId}}),2);assert.equal(await db.auditLog.count({where:{entityId:ack.id,action:'SANDBOX_CUSTODY_ACKNOWLEDGED'}}),1);
  assert.deepEqual(await db.deliveryQuote.findUniqueOrThrow({where:{id:f.quote.id}}),before.quote);assert.deepEqual(await db.product.findMany({where:{id:{in:products.map(p=>p.id)}},select:{id:true,stockQuantity:true},orderBy:{id:'asc'}}),before.stock);
  const geometry=process.env.ROUTE_GEOMETRY_ENABLED;try{process.env.ROUTE_GEOMETRY_ENABLED='false';const view=await api(f.riderUser,'/rider/route');assert.equal(view.status,200);assert.equal(view.body.route.mode,'SANDBOX');assert.equal(view.body.route.stops.length,1);assert.equal(view.body.route.stops[0].kind,'DROPOFF');assert.equal(view.body.route.stops.some(s=>s.key===f.link.vendorOrderId),false);}finally{if(geometry===undefined)delete process.env.ROUTE_GEOMETRY_ENABLED;else process.env.ROUTE_GEOMETRY_ENABLED=geometry;}
  await assert.rejects(db.sandboxCustodyEvent.create({data:{...data,id:randomUUID()}}));assert.equal(await db.sandboxCustodyEvent.count({where:{orderId:f.orderId}}),2);
  const previous=process.env.SANDBOX_PICKUP_READS_ENABLED;try{process.env.SANDBOX_PICKUP_READS_ENABLED='true';const legacy=await api(f.riderUser,`/rider/orders/${f.orderId}/sandbox-pickup-readiness`);assert.equal(legacy.status,409);assert.equal(legacy.body.physicalCustodyRecorded,undefined);}finally{if(previous===undefined)delete process.env.SANDBOX_PICKUP_READS_ENABLED;else process.env.SANDBOX_PICKUP_READS_ENABLED=previous;}
 }
});
it('owned Rider pickup rejects altered actor/bindings, stale policy/counters and untrusted route progress before any effects',async()=>{
 const f=await custodyFixture(),declaration=await db.sandboxCustodyEvent.create({data:f.data}),data=await prepareOwnedPickupAck(f,declaration);
 const changes=[{actorId:f.merchant.id},{actorRole:'MERCHANT'},{declarationId:randomUUID()},{vendorOrderVersion:data.vendorOrderVersion+1},{routeVersion:data.routeVersion+1},{policyVersion:data.policyVersion+1},{riderOperationVersion:data.riderOperationVersion+1},{routeAfter:undefined},{routeAfter:{...data.routeAfter,meters:0}},{routeAfter:{...data.routeAfter,stops:data.routeBefore.stops}},{roadMatrix:{...data.roadMatrix,isMock:false}},{roadMatrix:{...data.roadMatrix,meters:[[0]]}},{routeBefore:{...data.routeBefore,syntheticForeignField:true}},{occurredAt:new Date(0)},{createdTransactionId:0n},{routeProjectedAt:new Date(0)}];
 for(const change of changes)await assert.rejects(db.sandboxCustodyEvent.create({data:{...data,...change,id:randomUUID()}}));
 assert.equal(await db.sandboxCustodyEvent.count({where:{orderId:f.orderId}}),1);assert.equal((await db.vendorOrder.findUniqueOrThrow({where:{id:f.link.vendorOrderId}})).status,'READY');assert.equal((await db.dispatchRoute.findUniqueOrThrow({where:{id:data.routeId}})).version,data.routeVersion);assert.equal((await db.rider.findUniqueOrThrow({where:{id:f.riderId}})).operationVersion,data.riderOperationVersion);
});
it('owned Rider pickup preserves cancellation availability and blocks acknowledgement after a whole-master request',async()=>{
 const f=await custodyFixture(),declaration=await db.sandboxCustodyEvent.create({data:f.data}),data=await prepareOwnedPickupAck(f,declaration);
 assert.equal((await api(f.buyer,`/orders/${f.orderId}/cancellation-requests`,'POST',{reason:'Synthetic pre-pickup cancellation'})).status,201);await assert.rejects(db.sandboxCustodyEvent.create({data}));assert.equal(await db.sandboxCustodyEvent.count({where:{orderId:f.orderId}}),1);assert.equal((await db.vendorOrder.findUniqueOrThrow({where:{id:f.link.vendorOrderId}})).status,'READY');
});
async function declaredPickup(mode='CUSTOMER_DIRECT',options={}){
 const f=await custodyFixture(true,mode,options),declaration=await db.sandboxCustodyEvent.create({data:f.data});return {f,data:await prepareOwnedPickupAck(f,declaration)};
}
async function additionalPickupOffer(f){
 const next=await fixture(),created=await checkout(next);assert.equal(created.status,201,JSON.stringify(created.body));
 const job=await api(admin,`/admin/dispatch/orders/${created.body.id}/match`,'POST',{reason:'Separately accepted synthetic master'});assert.equal(job.status,201,JSON.stringify(job.body));const offer=job.body.offers.find(o=>o.riderId===f.riderId&&o.state==='OFFERED');assert.ok(offer,JSON.stringify(job.body));return {orderId:created.body.id,offer};
}
it('owned Rider pickup preserves immutable facts, forbids unreviewed closure/rewind, and still accepts full cancellation afterward',async()=>{
 const {f,data}=await declaredPickup(),ack=await db.sandboxCustodyEvent.create({data}),route=await db.dispatchRoute.findUniqueOrThrow({where:{id:data.routeId}}),child=await db.vendorOrder.findUniqueOrThrow({where:{id:f.link.vendorOrderId}}),item=await db.orderItem.findFirstOrThrow({where:{vendorOrderId:child.id}});
 await assert.rejects(db.sandboxCustodyEvent.update({where:{id:ack.id},data:{actorId:f.merchant.id}}));await assert.rejects(db.sandboxCustodyEvent.delete({where:{id:ack.id}}));
 await assert.rejects(db.vendorOrder.update({where:{id:child.id},data:{status:'READY'}}));await assert.rejects(db.vendorOrder.update({where:{id:child.id},data:{version:child.version-1}}));await assert.rejects(db.orderItem.update({where:{id:item.id},data:{weightGramsSnapshot:item.weightGramsSnapshot+1}}));await assert.rejects(db.orderItem.delete({where:{id:item.id}}));
 const {id:ignored,...copy}=item;await assert.rejects(db.orderItem.create({data:{...copy,id:randomUUID()}}));
 await assert.rejects(db.dispatchAssignment.update({where:{id:f.data.assignmentId},data:{active:false}}));await assert.rejects(db.dispatchRoute.update({where:{id:route.id},data:{plan:data.routeBefore,version:{increment:1}}}));await assert.rejects(db.dispatchRoute.update({where:{id:route.id},data:{version:route.version-1}}));await assert.rejects(db.rider.update({where:{id:f.riderId},data:{operationVersion:data.riderOperationVersion}}));
 const cancel=await api(f.buyer,`/orders/${f.orderId}/cancellation-requests`,'POST',{reason:'Synthetic cancellation after recorded pickup'});assert.equal(cancel.status,201,JSON.stringify(cancel.body));assert.equal((await db.vendorOrder.findUniqueOrThrow({where:{id:child.id}})).status,'PICKED_UP');assert.equal((await db.dispatchRoute.findUniqueOrThrow({where:{id:route.id}})).isFrozen,true);assert.equal(await db.sandboxCustodyEvent.count({where:{orderId:f.orderId}}),2);assert.equal(await db.refundRecord.count({where:{returnCase:{vendorOrder:{orderId:f.orderId}}}}),0);
});
it('owned Rider pickup rechecks current merchant/Rider authority and nonce ownership without consuming history',async()=>{
 for(const kind of ['merchant-role','merchant-active','grant','rider-role','rider-active','suspended','owner']){
  const {f,data}=await declaredPickup();let nonce;
  try{
   if(kind==='merchant-role')await db.user.update({where:{id:f.merchant.id},data:{role:'SUPPORT'}});
   else if(kind==='merchant-active')await db.user.update({where:{id:f.merchant.id},data:{isActive:false}});
   else if(kind==='grant')await db.branchMembership.delete({where:{userId_branchId:{userId:f.merchant.id,branchId:f.link.branchId}}});
   else if(kind==='rider-role')await db.user.update({where:{id:f.riderUser.id},data:{role:'SUPPORT'}});
   else if(kind==='rider-active')await db.user.update({where:{id:f.riderUser.id},data:{isActive:false}});
   else if(kind==='suspended')await db.rider.update({where:{id:f.riderId},data:{status:'SUSPENDED'}});
   else{nonce=(await db.$queryRaw`SELECT obj_description(oid,'pg_namespace') AS nonce FROM pg_namespace WHERE nspname=current_schema()`)[0].nonce;assert.match(nonce,/^tayarak-owned-finance-lab:[a-f0-9]{64}$/);await db.$executeRawUnsafe(`COMMENT ON SCHEMA "${lab.schema}" IS 'CHANGED_SYNTHETIC_OWNER'`);}
   await assert.rejects(db.sandboxCustodyEvent.create({data}));
  }finally{if(nonce)await db.$executeRawUnsafe(`COMMENT ON SCHEMA "${lab.schema}" IS '${nonce}'`);}
  assert.equal(await db.sandboxCustodyEvent.count({where:{orderId:f.orderId}}),1);assert.equal((await db.vendorOrder.findUniqueOrThrow({where:{id:f.link.vendorOrderId}})).status,'READY');
 }
});
it('owned Rider pickup lets the original inactive/offline contractor finish accepted work without enabling GPS or new work',async()=>{
 const f=await custodyFixture(),declaration=await db.sandboxCustodyEvent.create({data:f.data});assert.equal((await api(f.riderUser,'/rider/availability','POST',{online:false,locationConsent:false})).status,201);await db.rider.update({where:{id:f.riderId},data:{status:'INACTIVE'}});const data=await prepareOwnedPickupAck(f,declaration),row=await db.sandboxCustodyEvent.create({data});assert.equal(row.actorId,f.riderUser.id);const rider=await db.rider.findUniqueOrThrow({where:{id:f.riderId}});assert.equal(rider.status,'INACTIVE');assert.equal(rider.online,false);assert.equal(rider.locationConsentAt,null);assert.equal(rider.latitude,null);assert.equal(rider.longitude,null);assert.equal(rider.locationAt,null);assert.equal((await db.vendorOrder.findUniqueOrThrow({where:{id:f.link.vendorOrderId}})).status,'PICKED_UP');
});
it('owned Rider pickup serializes duplicate acknowledgement and whole-cancellation races with no double effects',async()=>{
 const first=await declaredPickup(),attempts=await Promise.allSettled([db.sandboxCustodyEvent.create({data:first.data}),db.sandboxCustodyEvent.create({data:{...first.data,id:randomUUID()}})]);assert.equal(attempts.filter(x=>x.status==='fulfilled').length,1);assert.equal(await db.sandboxCustodyEvent.count({where:{orderId:first.f.orderId}}),2);assert.equal((await db.vendorOrder.findUniqueOrThrow({where:{id:first.f.link.vendorOrderId}})).version,first.data.vendorOrderVersion+1);
 const {f,data}=await declaredPickup(),results=await Promise.allSettled([db.sandboxCustodyEvent.create({data}),api(f.buyer,`/orders/${f.orderId}/cancellation-requests`,'POST',{reason:'Race synthetic acknowledgement and cancellation'})]);assert.equal(results[1].status,'fulfilled');assert.equal(results[1].value.status,201);const count=await db.sandboxCustodyEvent.count({where:{orderId:f.orderId}});assert.equal(count,results[0].status==='fulfilled'?2:1);assert.equal((await db.dispatchRoute.findUniqueOrThrow({where:{id:data.routeId}})).isFrozen,true);assert.equal(await db.refundRecord.count({where:{returnCase:{vendorOrder:{orderId:f.orderId}}}}),0);
});
it('owned Rider pickup aborts a stale serializable acknowledgement after a separately accepted master changes its batch',async()=>{
 const {f,data}=await declaredPickup();let entered,release;const arrived=new Promise(r=>entered=r),wait=new Promise(r=>release=r);
 const pending=db.$transaction(async tx=>{await tx.sandboxCustodyEvent.count({where:{orderId:f.orderId}});entered();await wait;return tx.sandboxCustodyEvent.create({data});},{isolationLevel:'Serializable',timeout:15000});
 let next;try{await arrived;next=await additionalPickupOffer(f);assert.equal((await api(f.riderUser,`/dispatch/offers/${next.offer.id}/accept`,'POST',{})).status,201);release();await assert.rejects(pending,e=>e.code==='P2034'||e.code==='P2010'&&['40001','40P01'].includes(String(e.meta?.code)));}finally{release();await pending.catch(()=>{});}
 assert.equal(await db.sandboxCustodyEvent.count({where:{orderId:f.orderId}}),1);assert.equal((await db.vendorOrder.findUniqueOrThrow({where:{id:f.link.vendorOrderId}})).status,'READY');assert.equal((await db.dispatchAssignment.findUniqueOrThrow({where:{orderId:next.orderId}})).active,true);
});
it('owned Rider pickup fences an already computed additional-master proposal after physical progress',async()=>{
 const {f,data}=await declaredPickup(),next=await additionalPickupOffer(f),provider=app.get(RoadRouting).provider,original=provider.matrix;let entered,release,armed=true;const arrived=new Promise(r=>entered=r),wait=new Promise(r=>release=r);
 provider.matrix=async function(...args){const value=await original.apply(this,args);if(armed){armed=false;entered();await wait;}return value;};
 try{const pending=api(f.riderUser,`/dispatch/offers/${next.offer.id}/accept`,'POST',{});await arrived;await db.sandboxCustodyEvent.create({data});release();const result=await pending;assert.equal(result.status,409,JSON.stringify(result.body));}finally{release();provider.matrix=original;}
 assert.equal(await db.dispatchAssignment.count({where:{orderId:next.orderId}}),0);const route=await db.dispatchRoute.findUniqueOrThrow({where:{id:data.routeId}});assert.equal(route.plan.stops.some(s=>s.kind==='PICKUP'&&s.vendorOrderId===f.link.vendorOrderId),false);assert.equal(route.plan.stops.some(s=>s.orderId===next.orderId),false);
});
it('owned Rider pickup retains carried cargo while adding a new master only after fresh explicit acceptance',async()=>{
 const {f,data}=await declaredPickup();await db.sandboxCustodyEvent.create({data});const before=await db.dispatchAssignment.findUniqueOrThrow({where:{id:f.data.assignmentId}}),next=await additionalPickupOffer(f),accepted=await api(f.riderUser,`/dispatch/offers/${next.offer.id}/accept`,'POST',{});assert.equal(accepted.status,201,JSON.stringify(accepted.body));
 const route=await db.dispatchRoute.findUniqueOrThrow({where:{id:data.routeId}}),assignment=await db.dispatchAssignment.findUniqueOrThrow({where:{id:f.data.assignmentId}});assert.equal(assignment.active,true);assert.equal(assignment.routeId,before.routeId);assert.deepEqual(assignment.acceptedAt,before.acceptedAt);assert.equal(route.plan.stops.filter(s=>s.kind==='DROPOFF'&&s.orderId===f.orderId).length,1);assert.equal(route.plan.stops.some(s=>s.kind==='PICKUP'&&s.vendorOrderId===f.link.vendorOrderId),false);assert.equal(route.plan.stops.filter(s=>s.kind==='DROPOFF'&&s.orderId===next.orderId).length,1);assert.equal(route.plan.stops.filter(s=>s.kind==='PICKUP'&&s.orderId===next.orderId).length,1);
});
async function declaredThirtyVendorPickup(){
 await db.rider.updateMany({where:{regionId:region.id},data:{online:false}});const f=await fixture(30);for(const branch of f.command.branches){branch.mode='CUSTOMER_DIRECT';branch.rail='SANDBOX_MANUAL';}const created=await checkout(f);assert.equal(created.status,201);assert.equal(created.body.fundingConsents.length,30);
 const merchant=await user('MERCHANT');await db.branchMembership.createMany({data:created.body.fundingConsents.map(link=>({userId:merchant.id,branchId:link.branchId}))});for(const link of created.body.fundingConsents)assert.equal((await api(merchant,`/vendor-orders/${link.vendorOrderId}/status`,'PATCH',{status:'ACCEPTED',expectedVersion:0,reason:'Synthetic thirty-vendor acceptance'})).status,200);
 const riderUser=await user('RIDER'),profile=await api(admin,'/admin/riders','PUT',{userId:riderUser.id,regionId:region.id,vehicleType:'MOTORCYCLE',status:'ACTIVE',capacityWeightGrams:100000,capacityVolumeCm3:100000,cargoClasses:['GENERAL'],maxOrdersOverride:null,cashLimitPiasters:1000000,expectedVersion:0,reason:'Synthetic thirty-vendor Rider'});assert.equal(profile.status,200);assert.equal((await api(riderUser,'/rider/availability','POST',{online:true,locationConsent:true})).status,201);assert.equal((await api(riderUser,'/rider/location','POST',{latitude:27,longitude:31})).status,201);
 const job=await api(admin,`/admin/dispatch/orders/${created.body.id}/match`,'POST',{reason:'Synthetic thirty-vendor route'});assert.equal(job.status,201);const offer=job.body.offers.find(o=>o.riderId===profile.body.id&&o.state==='OFFERED');assert.ok(offer);assert.equal((await api(riderUser,`/dispatch/offers/${offer.id}/accept`,'POST',{})).status,201);
 const assignment=await db.dispatchAssignment.findUniqueOrThrow({where:{orderId:created.body.id},include:{route:true}}),head=assignment.route.plan.stops[0],link=created.body.fundingConsents.find(x=>x.vendorOrderId===head.vendorOrderId);assert.ok(link);for(const [status,version]of [['PREPARING',1],['READY',2]])assert.equal((await api(merchant,`/vendor-orders/${link.vendorOrderId}/status`,'PATCH',{status,expectedVersion:version,reason:'Synthetic next thirty-vendor pickup ready'})).status,200);
 process.env.FINANCE_SANDBOX_MOCK_PROVIDER_ENABLED='true';process.env.FINANCE_SANDBOX_MOCK_HMAC_KEY=randomBytes(32).toString('hex');const claim=await api(f.buyer,`/finance/arrangements/${link.intentId}/claims`,'POST',{flow:'CUSTOMER_TO_MERCHANT',amountPiasters:link.goodsPiasters,evidenceToken:'sandbox_'+randomUUID()});assert.equal(claim.status,201);assert.equal((await api(merchant,`/finance/claims/${claim.body.id}/acknowledgement`,'POST',{expectedVersion:claim.body.version,amountPiasters:link.goodsPiasters,acknowledge:true})).status,201);
 const event={version:1,provider:'TAYARAK_SIGNED_MOCK_V1',eventId:'sandbox_event_'+randomBytes(12).toString('hex'),intentId:link.intentId,claimId:claim.body.id,purpose:'GOODS_PRINCIPAL',flow:'CUSTOMER_TO_MERCHANT',amountPiasters:link.goodsPiasters,currency:'EGP',payerKind:'CUSTOMER',payerId:f.buyer.id,payeeKind:'MERCHANT_BRANCH',payeeId:link.branchId,outcome:'CONFIRMED',occurredAt:new Date().toISOString(),isSandbox:true},eventBody=JSON.stringify(event),signature='v1='+createHmac('sha256',Buffer.from(process.env.FINANCE_SANDBOX_MOCK_HMAC_KEY,'hex')).update(eventBody).digest('hex');assert.equal((await api(admin,`/finance/claims/${claim.body.id}/sandbox-confirmation`,'POST',{expectedVersion:claim.body.version,eventBody,signature})).status,201);
 const own={...f,orderId:created.body.id,link,merchant,riderUser,riderId:profile.body.id,data:{protocolVersion:1,version:1,kind:'MERCHANT_DECLARED',orderId:created.body.id,vendorOrderId:link.vendorOrderId,merchantBranchId:link.branchId,riderId:profile.body.id,riderUserId:riderUser.id,assignmentId:assignment.id,assignmentAcceptedAt:assignment.acceptedAt,routeId:assignment.routeId,routeVersion:assignment.route.version,vendorOrderVersion:3,intentId:link.intentId,actorId:merchant.id,actorRole:'MERCHANT'}};
 return {f:{...own,fundingConsents:created.body.fundingConsents},declaration:await db.sandboxCustodyEvent.create({data:own.data})};
}
it('owned Rider pickup preserves all thirty vendors and permits real remaining preparation in the partial master',async()=>{
 const {f:own,declaration}=await declaredThirtyVendorPickup();
 const data=await prepareOwnedPickupAck(own,declaration);await db.sandboxCustodyEvent.create({data});const route=await db.dispatchRoute.findUniqueOrThrow({where:{id:data.routeId}});assert.equal(route.plan.stops.length,30);assert.equal(await db.vendorOrder.count({where:{orderId:own.orderId}}),30);assert.equal(await db.vendorOrder.count({where:{orderId:own.orderId,status:'PICKED_UP'}}),1);assert.equal((await db.order.findUniqueOrThrow({where:{id:own.orderId}})).status,'PICKING_UP');
 const next=route.plan.stops[0];assert.equal(next.kind,'PICKUP');for(const [status,version]of [['PREPARING',1],['READY',2]])assert.equal((await api(own.merchant,`/vendor-orders/${next.vendorOrderId}/status`,'PATCH',{status,expectedVersion:version,reason:'Remaining branch preparation after recorded pickup'})).status,200);assert.equal((await db.order.findUniqueOrThrow({where:{id:own.orderId}})).status,'PICKING_UP');assert.equal((await db.vendorOrder.findUniqueOrThrow({where:{id:own.link.vendorOrderId}})).status,'PICKED_UP');
});
it('owned Rider pickup legacy-read hold still rechecks current authority before publishing its recorded-history error',async()=>{
 const {f,data}=await declaredPickup();await db.sandboxCustodyEvent.create({data});const previous=process.env.SANDBOX_PICKUP_READS_ENABLED;process.env.SANDBOX_PICKUP_READS_ENABLED='true';const service=app.get(PrismaService),original=service.$transaction;
 service.$transaction=async function(...args){const result=await original.apply(this,args);await db.user.update({where:{id:f.riderUser.id},data:{role:'SUPPORT'}});return result;};
 try{const read=await api(f.riderUser,`/rider/orders/${f.orderId}/sandbox-pickup-readiness`);assert.equal(read.status,404);assert.equal(read.body.requiresCustodyHistory,undefined);assert.equal(read.body.physicalCustodyRecorded,undefined);assert.equal(read.body.branches,undefined);}
 finally{service.$transaction=original;await db.user.update({where:{id:f.riderUser.id},data:{role:'RIDER'}});if(previous===undefined)delete process.env.SANDBOX_PICKUP_READS_ENABLED;else process.env.SANDBOX_PICKUP_READS_ENABLED=previous;}
});
it('owned Rider pickup stays unavailable in ordinary public dev/test schemas before any foreign identity binding',async()=>{
 const {data}=await declaredPickup();for(const url of [saved.DATABASE_URL,process.env.TEST_DATABASE_URL]){
  const outside=new PrismaClient({datasourceUrl:url});try{const before=await outside.sandboxCustodyEvent.count();await assert.rejects(outside.sandboxCustodyEvent.create({data:{...data,id:randomUUID(),orderId:'foreign-master',vendorOrderId:'foreign-vendor',merchantBranchId:'foreign-branch',riderId:'foreign-rider',riderUserId:'foreign-user',actorId:'foreign-user',assignmentId:'foreign-assignment',routeId:'foreign-route',intentId:'foreign-intent',declarationId:'foreign-declaration'}}),/Owned synthetic independent Rider acknowledgement required/);assert.equal(await outside.sandboxCustodyEvent.count(),before);}finally{await outside.$disconnect();}
 }
});
it('owned Rider pickup withholds obsolete merchant declaration flags and exact replay after acknowledgement without deleting its receipt',async()=>{
 const f=await custodyFixture(),previous=process.env.SANDBOX_CUSTODY_DECLARATIONS_ENABLED;process.env.SANDBOX_CUSTODY_DECLARATIONS_ENABLED='true';
 try{
  const path=`/vendor-orders/${f.link.vendorOrderId}/sandbox-custody-declaration`,command={protocolVersion:1,expectedVendorVersion:f.data.vendorOrderVersion,expectedRouteVersion:f.data.routeVersion,confirm:true},key=randomUUID();
  const declared=await api(f.merchant,path,'POST',command,key);assert.equal(declared.status,201,JSON.stringify(declared.body));
  const receipt=await db.mutationReceipt.findUniqueOrThrow({where:{actorId_key:{actorId:f.merchant.id,key}}});
  const declaration=await db.sandboxCustodyEvent.findUniqueOrThrow({where:{id:declared.body.id}}),data=await prepareOwnedPickupAck(f,declaration);await db.sandboxCustodyEvent.create({data});
  for(const result of [await api(f.merchant,path),await api(f.merchant,path,'POST',command,key)]){assert.equal(result.status,409,JSON.stringify(result.body));assert.equal(result.body.physicalPickupRecorded,undefined);assert.equal(result.body.declaration,undefined);}
  assert.equal(await db.sandboxCustodyEvent.count({where:{vendorOrderId:f.link.vendorOrderId}}),2);
  assert.deepEqual(await db.mutationReceipt.findUniqueOrThrow({where:{actorId_key:{actorId:f.merchant.id,key}}}),receipt);
  await db.user.update({where:{id:f.merchant.id},data:{role:'SUPPORT'}});const revoked=await api(f.merchant,path);assert.equal(revoked.status,403);assert.equal(revoked.body.physicalPickupRecorded,undefined);
 }finally{if(previous===undefined)delete process.env.SANDBOX_CUSTODY_DECLARATIONS_ENABLED;else process.env.SANDBOX_CUSTODY_DECLARATIONS_ENABLED=previous;}
});

const historyPath=f=>`/rider/vendor-orders/${f.link.vendorOrderId}/sandbox-custody`;
async function withCustodyHistory(work){const previous=process.env.SANDBOX_CUSTODY_HISTORY_ENABLED;process.env.SANDBOX_CUSTODY_HISTORY_ENABLED='true';try{return await work();}finally{if(previous===undefined)delete process.env.SANDBOX_CUSTODY_HISTORY_ENABLED;else process.env.SANDBOX_CUSTODY_HISTORY_ENABLED=previous;}}
it('Rider custody history is off by default and refuses ordinary schemas, production and unknown override fields',async()=>{
 const f=await custodyFixture();delete process.env.SANDBOX_CUSTODY_HISTORY_ENABLED;
 assert.equal((await api(f.riderUser,historyPath(f))).status,503);assert.equal((await api(null,historyPath(f))).status,401);
 await withCustodyHistory(async()=>{
  assert.equal((await api(f.riderUser,historyPath(f)+'?orderId=foreign')).status,400);
  for(const [key,value]of [['DATABASE_URL',saved.DATABASE_URL],['NODE_ENV','production'],['FINANCE_SANDBOX_ENABLED','false']]){const previous=process.env[key];process.env[key]=value;try{const result=await api(f.riderUser,historyPath(f));assert.equal(result.status,503);assert.equal(result.body.custody,undefined);}finally{process.env[key]=previous;}}
 });
});
it('Rider custody history truthfully distinguishes no statement, merchant declaration and original Rider ACK without exposing raw bindings',async()=>withCustodyHistory(async()=>{
 const f=await custodyFixture(),path=historyPath(f);let result=await api(f.riderUser,path);assert.equal(result.status,200,JSON.stringify(result.body));assert.equal(result.body.custody.phase,'EMPTY');assert.equal(result.body.custody.syntheticPickupRecorded,false);
 const declaration=await db.sandboxCustodyEvent.create({data:f.data});result=await api(f.riderUser,path);assert.equal(result.body.custody.phase,'DECLARED');assert.equal(result.body.custody.reportedCustodian,'UNKNOWN');assert.equal(result.body.custody.syntheticPickupRecorded,false);
 const data=await prepareOwnedPickupAck(f,declaration),ack=await db.sandboxCustodyEvent.create({data});
 const response=await fetch(base+'/api'+path,{headers:{Authorization:`Bearer ${tokens.get(f.riderUser.id)}`}});assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');const body=await response.json();
 assert.equal(body.custody.version,2);assert.equal(body.custody.phase,'ACKNOWLEDGED');assert.equal(body.custody.reportedCustodian,'RIDER');assert.equal(body.custody.syntheticPickupRecorded,true);assert.equal(body.custody.declarationId,declaration.id);assert.equal(body.custody.acknowledgementId,ack.id);assert.deepEqual(body.custody.events.map(e=>e.authoredByMe),[false,true]);assert.equal(body.operations.vendorStatus,'PICKED_UP');assert.equal(body.operations.masterStatus,'OUT_FOR_DELIVERY');assert.match(body.snapshotAt,/^\d{4}-\d{2}-\d{2}T.*Z$/);
 for(const field of ['acknowledgementEnabled','realCustodyEnabled','financialMovement','providerRequestSent','refundGranted','financiallyComplete'])assert.equal(body[field],false,field);
 const text=JSON.stringify(body);for(const secret of [f.merchant.id,f.riderUser.id,f.riderId,f.link.intentId,f.link.branchId,f.data.assignmentId,f.data.routeId,'routeBefore','routeAfter','roadMatrix','latitude','longitude','destination','evidenceToken'])assert.equal(text.includes(secret),false,secret);
}));
it('Rider custody history denies other customers, merchants, admins and unrelated Riders with no private branch or history disclosure',async()=>withCustodyHistory(async()=>{
 const {f,data}=await declaredPickup();await db.sandboxCustodyEvent.create({data});const stranger=await user('RIDER');
 for(const actor of [f.buyer,f.merchant,admin]){const result=await api(actor,historyPath(f));assert.equal(result.status,403);assert.equal(result.body.custody,undefined);}
 for(const path of [historyPath(f),'/rider/vendor-orders/unknown/sandbox-custody']){const result=await api(stranger,path);assert.equal(result.status,404);assert.equal(result.body.custody,undefined);}
 assert.equal((await api(null,historyPath(f))).status,401);assert.equal((await api(f.riderUser,historyPath(f),'POST',{acknowledge:true})).status,404);
}));
it('Rider custody history remains read-only with writes disabled and never requests routing or advances receipts, orders, routes or money',async()=>withCustodyHistory(async()=>{
 const {f,data}=await declaredPickup();await db.sandboxCustodyEvent.create({data});const before={events:await db.sandboxCustodyEvent.count(),receipts:await db.mutationReceipt.count(),transfers:await db.sandboxFundingTransfer.count(),journals:await db.sandboxFinancialJournal.count(),order:await db.order.findUniqueOrThrow({where:{id:f.orderId}}),route:await db.dispatchRoute.findUniqueOrThrow({where:{id:data.routeId}})},previous=process.env.FINANCE_SANDBOX_WRITES_ENABLED,provider=app.get(RoadRouting).provider,original=provider.matrix;let calls=0;
 process.env.FINANCE_SANDBOX_WRITES_ENABLED='false';provider.matrix=async()=>{calls++;throw Error('History must not request a provider');};
 try{assert.equal((await api(f.riderUser,historyPath(f))).status,200);assert.equal(calls,0);}finally{provider.matrix=original;process.env.FINANCE_SANDBOX_WRITES_ENABLED=previous;}
 assert.deepEqual({events:await db.sandboxCustodyEvent.count(),receipts:await db.mutationReceipt.count(),transfers:await db.sandboxFundingTransfer.count(),journals:await db.sandboxFinancialJournal.count(),order:await db.order.findUniqueOrThrow({where:{id:f.orderId}}),route:await db.dispatchRoute.findUniqueOrThrow({where:{id:data.routeId}})},before);
}));
it('Rider custody history preserves ACK and full-cancellation facts for offline or suspended original contractors without implying a refund',async()=>withCustodyHistory(async()=>{
 const {f,data}=await declaredPickup();await db.sandboxCustodyEvent.create({data});assert.equal((await api(f.buyer,`/orders/${f.orderId}/cancellation-requests`,'POST',{reason:'Synthetic history after pickup'})).status,201);
 for(const status of ['INACTIVE','SUSPENDED']){await db.rider.update({where:{id:f.riderId},data:{online:false,status}});const result=await api(f.riderUser,historyPath(f));assert.equal(result.status,200,JSON.stringify(result.body));assert.equal(result.body.custody.phase,'ACKNOWLEDGED');assert.equal(result.body.operations.wholeCancellationRequested,true);assert.equal(result.body.operations.routeFrozen,true);assert.equal(result.body.refundGranted,false);assert.equal(result.body.acknowledgementEnabled,false);}
}));
it('Rider custody history rechecks current role after its snapshot before publishing immutable private evidence',async()=>withCustodyHistory(async()=>{
 const {f,data}=await declaredPickup();await db.sandboxCustodyEvent.create({data});const service=app.get(PrismaService),original=service.$transaction;
 service.$transaction=async function(...args){const result=await original.apply(this,args);await db.user.update({where:{id:f.riderUser.id},data:{role:'SUPPORT'}});return result;};
 try{const result=await api(f.riderUser,historyPath(f));assert.equal(result.status,404);assert.equal(result.body.custody,undefined);assert.equal(result.body.operations,undefined);}finally{service.$transaction=original;await db.user.update({where:{id:f.riderUser.id},data:{role:'RIDER'}});}
 assert.equal((await api(f.riderUser,historyPath(f))).body.custody.phase,'ACKNOWLEDGED');assert.equal(await db.sandboxCustodyEvent.count({where:{vendorOrderId:f.link.vendorOrderId}}),2);
}));
it('Rider custody history withholds stale pre-ACK and pre-cancellation snapshots instead of publishing obsolete custody or operational flags',async()=>withCustodyHistory(async()=>{
 const {f,data}=await declaredPickup(),service=app.get(PrismaService),original=service.$transaction;
 service.$transaction=async function(...args){const result=await original.apply(this,args);await db.sandboxCustodyEvent.create({data});return result;};
 try{const result=await api(f.riderUser,historyPath(f));assert.equal(result.status,409);assert.equal(result.body.custody,undefined);}finally{service.$transaction=original;}
 // Intercept the history snapshot once; the real cancellation HTTP command
 // also uses this injected client and must retain its ordinary transaction.
 let armed=true;service.$transaction=async function(...args){if(!armed)return original.apply(this,args);armed=false;const result=await original.apply(this,args);assert.equal((await api(f.buyer,`/orders/${f.orderId}/cancellation-requests`,'POST',{reason:'Synthetic post-snapshot cancellation'})).status,201);return result;};
 try{const result=await api(f.riderUser,historyPath(f));assert.equal(result.status,409);assert.equal(result.body.operations,undefined);}finally{service.$transaction=original;}
 const current=await api(f.riderUser,historyPath(f));assert.equal(current.body.custody.phase,'ACKNOWLEDGED');assert.equal(current.body.operations.wholeCancellationRequested,true);
}));
it('Rider custody history closes flag, connection-target and nonce ownership after its snapshot before publication',async()=>withCustodyHistory(async()=>{
 const {f,data}=await declaredPickup();await db.sandboxCustodyEvent.create({data});const service=app.get(PrismaService),original=service.$transaction,originalUrl=process.env.DATABASE_URL;
 const nonce=(await db.$queryRaw`SELECT obj_description(oid,'pg_namespace') AS nonce FROM pg_namespace WHERE nspname=${lab.schema}`)[0].nonce;assert.match(lab.schema,/^tayarak_finance_demo_[a-f0-9]{24}$/);assert.match(nonce,/^tayarak-owned-finance-lab:[a-f0-9]{64}$/);
 for(const change of ['flag','target','nonce']){
  service.$transaction=async function(...args){const result=await original.apply(this,args);if(change==='flag')process.env.SANDBOX_CUSTODY_HISTORY_ENABLED='false';else if(change==='target'){const url=new URL(originalUrl);url.pathname='/different_owned_test';process.env.DATABASE_URL=url.toString();}else await db.$executeRawUnsafe(`COMMENT ON SCHEMA "${lab.schema}" IS 'CHANGED_SYNTHETIC_OWNER'`);return result;};
  try{const result=await api(f.riderUser,historyPath(f));assert.equal(result.status,503,JSON.stringify(result.body));assert.equal(result.body.custody,undefined);assert.equal(result.body.operations,undefined);}finally{service.$transaction=original;process.env.SANDBOX_CUSTODY_HISTORY_ENABLED='true';process.env.DATABASE_URL=originalUrl;await db.$executeRawUnsafe(`COMMENT ON SCHEMA "${lab.schema}" IS '${nonce}'`);}
 }
 assert.equal((await api(f.riderUser,historyPath(f))).body.custody.phase,'ACKNOWLEDGED');
}));
it('Rider custody history retains the original statement after declaration-only assignment closure without granting another Rider historical access',async()=>withCustodyHistory(async()=>{
 const {f}=await declaredPickup();await db.dispatchAssignment.update({where:{id:f.data.assignmentId},data:{active:false}});
 const result=await api(f.riderUser,historyPath(f));assert.equal(result.status,200,JSON.stringify(result.body));assert.equal(result.body.custody.phase,'DECLARED');assert.equal(result.body.custody.syntheticPickupRecorded,false);assert.equal(result.body.acknowledgementEnabled,false);
 const stranger=await user('RIDER');assert.equal((await api(stranger,historyPath(f))).status,404);
 await db.user.update({where:{id:f.riderUser.id},data:{isActive:false}});assert.equal((await api(f.riderUser,historyPath(f))).status,401);assert.equal(await db.sandboxCustodyEvent.count({where:{vendorOrderId:f.link.vendorOrderId}}),1);
}));

const ackPath=f=>`/rider/vendor-orders/${f.link.vendorOrderId}/sandbox-pickup-acknowledgement`;
async function withPickupAck(work){const previous=process.env.SANDBOX_PICKUP_ACKNOWLEDGEMENTS_ENABLED;process.env.SANDBOX_PICKUP_ACKNOWLEDGEMENTS_ENABLED='true';try{return await withCustodyHistory(work);}finally{if(previous===undefined)delete process.env.SANDBOX_PICKUP_ACKNOWLEDGEMENTS_ENABLED;else process.env.SANDBOX_PICKUP_ACKNOWLEDGEMENTS_ENABLED=previous;}}
async function ackCommand(f){const read=await api(f.riderUser,ackPath(f));assert.equal(read.status,200,JSON.stringify(read.body));return {protocolVersion:1,...read.body.snapshot,confirm:true};}
it('Rider pickup facade is default-off and holds live routing, ordinary context and writes while preserving read-only prerequisites',async()=>{
 const {f}=await declaredPickup();delete process.env.SANDBOX_PICKUP_ACKNOWLEDGEMENTS_ENABLED;assert.equal((await api(f.riderUser,ackPath(f))).status,503);assert.equal((await api(null,ackPath(f))).status,401);
 await withPickupAck(async()=>{
  assert.equal((await api(f.riderUser,ackPath(f)+'?distance=1')).status,400);
  for(const [key,value]of [['DATABASE_URL',saved.DATABASE_URL],['NODE_ENV','production'],['ROUTES_PROVIDER','graphhopper'],['SANDBOX_CUSTODY_HISTORY_ENABLED','false']]){const previous=process.env[key];process.env[key]=value;try{const read=await api(f.riderUser,ackPath(f));assert.equal(read.status,503);assert.equal(read.body.snapshot,undefined);}finally{process.env[key]=previous;}}
  const command=await ackCommand(f),previous=process.env.FINANCE_SANDBOX_WRITES_ENABLED;process.env.FINANCE_SANDBOX_WRITES_ENABLED='false';try{const read=await api(f.riderUser,ackPath(f));assert.equal(read.status,200);assert.equal(read.body.canAcknowledgeHint,false);assert.equal((await api(f.riderUser,ackPath(f),'POST',command)).status,503);}finally{process.env.FINANCE_SANDBOX_WRITES_ENABLED=previous;}
 });assert.equal(await db.sandboxCustodyEvent.count({where:{vendorOrderId:f.link.vendorOrderId}}),1);
});
it('Rider pickup facade atomically acknowledges all four canonical arrangements and replays the exact historical receipt without money or provider replay',async()=>withPickupAck(async()=>{
 for(const mode of ['RIDER_COD','CUSTOMER_DIRECT','PLATFORM_MERCHANT','PLATFORM_RIDER']){
  const {f}=await declaredPickup(mode),command=await ackCommand(f),key=randomUUID(),before={transfers:await db.sandboxFundingTransfer.count(),journals:await db.sandboxFinancialJournal.count(),order:await db.order.findUniqueOrThrow({where:{id:f.orderId}})},provider=app.get(RoadRouting).provider,original=provider.matrix;let calls=0;
  provider.matrix=async function(...args){calls++;return original.apply(this,args);};
  try{const read=await api(f.riderUser,ackPath(f));assert.equal(read.status,200);assert.equal(calls,0);const first=await api(f.riderUser,ackPath(f),'POST',command,key);assert.equal(first.status,201,JSON.stringify(first.body));assert.equal(calls,1);assert.equal(first.body.kind,'RIDER_ACKNOWLEDGED');assert.equal(first.body.syntheticPickupRecorded,true);assert.equal(first.body.reportedCustodian,'RIDER');assert.equal(first.body.historicalReceipt,true);for(const flag of ['realCustodyEnabled','financialMovement','providerRequestSent','refundGranted','financiallyComplete'])assert.equal(first.body[flag],false);
   const replay=await api(f.riderUser,ackPath(f),'POST',command,key);assert.equal(replay.status,201,JSON.stringify(replay.body));assert.deepEqual(replay.body,first.body);assert.equal(calls,1);assert.equal(await db.mutationReceipt.count({where:{actorId:f.riderUser.id,key}}),1);
   assert.equal((await api(f.riderUser,ackPath(f),'POST',{...command,expectedRouteVersion:command.expectedRouteVersion+1},key)).status,409);
   const route=await db.dispatchRoute.findUniqueOrThrow({where:{id:f.data.routeId}}),order=await db.order.findUniqueOrThrow({where:{id:f.orderId}});assert.equal(route.plan.stops.some(s=>s.vendorOrderId===f.link.vendorOrderId),false);assert.equal(order.status,'OUT_FOR_DELIVERY');assert.equal(order.deliveryFeePiasters,before.order.deliveryFeePiasters);assert.equal(order.commissionPiasters,before.order.commissionPiasters);assert.equal(order.quoteId,before.order.quoteId);assert.equal(await db.sandboxFundingTransfer.count(),before.transfers);assert.equal(await db.sandboxFinancialJournal.count(),before.journals);assert.equal(await db.sandboxCustodyEvent.count({where:{vendorOrderId:f.link.vendorOrderId}}),2);
   const text=JSON.stringify(first.body);for(const secret of [f.merchant.id,f.riderUser.id,f.riderId,f.link.intentId,f.link.branchId,f.data.assignmentId,f.data.routeId,'roadMatrix','routeBefore','routeAfter','destination','evidenceToken'])assert.equal(text.includes(secret),false,secret);
  }finally{provider.matrix=original;}
 }
}));
it('Rider pickup facade rejects untrusted identity, money, geometry and malformed confirmation fields without consuming the key',async()=>withPickupAck(async()=>{
 const {f}=await declaredPickup(),command=await ackCommand(f),key=randomUUID();
 for(const input of [{...command,actorId:f.merchant.id},{...command,riderId:f.riderId},{...command,amountPiasters:0},{...command,distance:1},{...command,routeAfter:{}},{...command,roadMatrix:{}},{...command,confirm:false},{...command,protocolVersion:2},{...command,expectedCustodyVersion:2},{...command,expectedRouteVersion:'0'},{...command,expectedPolicyVersion:0},{...command,expectedRiderOperationVersion:2147483648}]){const result=await api(f.riderUser,ackPath(f),'POST',input,key);assert.equal(result.status,400,JSON.stringify(result.body));assert.equal(result.body.id,undefined);}
 assert.equal(await db.mutationReceipt.count({where:{actorId:f.riderUser.id,key}}),0);assert.equal(await db.sandboxCustodyEvent.count({where:{vendorOrderId:f.link.vendorOrderId}}),1);
 for(const actor of [f.buyer,f.merchant,admin])assert.equal((await api(actor,ackPath(f),'POST',command)).status,403);const other=await user('RIDER');assert.equal((await api(other,ackPath(f),'POST',command)).status,404);
 assert.equal((await api(f.riderUser,ackPath(f),'POST',command,key)).status,201);
}));
it('Rider pickup facade rejects every stale operational precondition before routing and preserves an unconsumed exact command',async()=>withPickupAck(async()=>{
 const {f}=await declaredPickup(),command=await ackCommand(f),key=randomUUID(),provider=app.get(RoadRouting).provider,original=provider.matrix;let calls=0;provider.matrix=async function(...args){calls++;return original.apply(this,args);};
 try{for(const field of ['expectedVendorVersion','expectedRouteVersion','expectedPolicyVersion','expectedRiderOperationVersion']){const result=await api(f.riderUser,ackPath(f),'POST',{...command,[field]:command[field]+1},key);assert.equal(result.status,409,JSON.stringify(result.body));}assert.equal(calls,0);assert.equal(await db.mutationReceipt.count({where:{actorId:f.riderUser.id,key}}),0);assert.equal((await api(f.riderUser,ackPath(f),'POST',command,key)).status,201);assert.equal(calls,1);}finally{provider.matrix=original;}
}));
it('Rider pickup facade holds revoked original Merchant authority and suspended work, while the offline original contractor may finish without GPS',async()=>withPickupAck(async()=>{
 const {f}=await declaredPickup(),command=await ackCommand(f),key=randomUUID();await db.branchMembership.delete({where:{userId_branchId:{userId:f.merchant.id,branchId:f.link.branchId}}});
 assert.equal((await api(f.riderUser,ackPath(f))).status,409);assert.equal((await api(f.riderUser,ackPath(f),'POST',command,key)).status,409);assert.equal(await db.mutationReceipt.count({where:{actorId:f.riderUser.id,key}}),0);await db.branchMembership.create({data:{userId:f.merchant.id,branchId:f.link.branchId}});
 await db.rider.update({where:{id:f.riderId},data:{status:'SUSPENDED'}});assert.equal((await api(f.riderUser,ackPath(f))).status,409);assert.equal((await api(f.riderUser,ackPath(f),'POST',command,key)).status,409);
 await db.rider.update({where:{id:f.riderId},data:{status:'ACTIVE'}});assert.equal((await api(f.riderUser,'/rider/availability','POST',{online:false,locationConsent:false})).status,201);await db.rider.update({where:{id:f.riderId},data:{status:'INACTIVE'}});
 assert.equal((await api(f.riderUser,ackPath(f),'POST',command,key)).status,409);assert.equal((await api(f.riderUser,ackPath(f),'POST',await ackCommand(f),key)).status,201);const rider=await db.rider.findUniqueOrThrow({where:{id:f.riderId}});assert.equal(rider.status,'INACTIVE');assert.equal(rider.online,false);for(const field of ['locationConsentAt','latitude','longitude','locationAt'])assert.equal(rider[field],null);
}));
it('Rider pickup facade refuses unavailable, stale, incomplete, foreign and real road matrices without recording pickup or consuming a key',async()=>withPickupAck(async()=>{
 const {f}=await declaredPickup(),command=await ackCommand(f),key=randomUUID(),provider=app.get(RoadRouting).provider,original=provider.matrix;
 const cases=[{change:v=>{v.obtainedAt=Date.now()-20000;},status:503},{change:v=>{v.meters=[];},status:503},{change:v=>{v.isMock=false;},status:503},{change:v=>{v.provider='UNRELATED_PROVIDER';},status:409},{change:v=>{v.profile='unrelated-profile';},status:409},{change:v=>{v.seconds[0][1]=-1;},status:503},{change:v=>{v.seconds[0][1]=2147483647;},status:409}];
 try{provider.matrix=async()=>{throw Error('Synthetic provider unavailable');};assert.equal((await api(f.riderUser,ackPath(f),'POST',command,key)).status,503);
  for(const c of cases){provider.matrix=async function(...args){const value=structuredClone(await original.apply(this,args));c.change(value);return value;};const result=await api(f.riderUser,ackPath(f),'POST',command,key);assert.equal(result.status,c.status,JSON.stringify(result.body));}
  assert.equal(await db.sandboxCustodyEvent.count({where:{vendorOrderId:f.link.vendorOrderId}}),1);assert.equal(await db.mutationReceipt.count({where:{actorId:f.riderUser.id,key}}),0);
 }finally{provider.matrix=original;}
 assert.equal((await api(f.riderUser,ackPath(f),'POST',command,key)).status,201);
}));
it('Rider pickup facade serializes simultaneous identical and competing commands to one independent acknowledgement and one effect',async()=>withPickupAck(async()=>{
 for(const sameKey of [true,false]){
  const {f}=await declaredPickup(),command=await ackCommand(f),key=randomUUID(),secondKey=sameKey?key:randomUUID(),provider=app.get(RoadRouting).provider,original=provider.matrix;let count=0,entered,release;const arrived=new Promise(r=>entered=r),wait=new Promise(r=>release=r);
  provider.matrix=async function(...args){const result=await original.apply(this,args);if(++count===2)entered();await wait;return result;};
  try{const first=api(f.riderUser,ackPath(f),'POST',command,key),second=api(f.riderUser,ackPath(f),'POST',command,secondKey);await arrived;release();const results=await Promise.all([first,second]);assert.deepEqual(results.map(r=>r.status).sort(),sameKey?[201,201]:[201,409]);if(sameKey)assert.deepEqual(results[0].body,results[1].body);}finally{release();provider.matrix=original;}
  assert.equal(await db.sandboxCustodyEvent.count({where:{vendorOrderId:f.link.vendorOrderId}}),2);assert.equal(await db.mutationReceipt.count({where:{actorId:f.riderUser.id,key:{in:[key,secondKey]}}}),1);assert.equal((await db.vendorOrder.findUniqueOrThrow({where:{id:f.link.vendorOrderId}})).version,5);assert.equal((await db.dispatchRoute.findUniqueOrThrow({where:{id:f.data.routeId}})).version,1);
 }
}));
it('Rider pickup facade allows whole cancellation during a pending road request and never appends a stale acknowledgement afterward',async()=>withPickupAck(async()=>{
 const {f}=await declaredPickup(),command=await ackCommand(f),key=randomUUID(),provider=app.get(RoadRouting).provider,original=provider.matrix;let entered,release;const arrived=new Promise(r=>entered=r),wait=new Promise(r=>release=r);
 provider.matrix=async function(...args){const result=await original.apply(this,args);entered();await wait;return result;};
 try{const pending=api(f.riderUser,ackPath(f),'POST',command,key);await arrived;assert.equal((await api(f.buyer,`/orders/${f.orderId}/cancellation-requests`,'POST',{reason:'Synthetic cancellation while road request waits'})).status,201);release();const result=await pending;assert.equal(result.status,409,JSON.stringify(result.body));}finally{release();provider.matrix=original;}
 assert.equal(await db.sandboxCustodyEvent.count({where:{vendorOrderId:f.link.vendorOrderId}}),1);assert.equal(await db.mutationReceipt.count({where:{actorId:f.riderUser.id,key}}),0);assert.equal((await db.dispatchRoute.findUniqueOrThrow({where:{id:f.data.routeId}})).isFrozen,true);
}));
it('Rider pickup facade rechecks current Rider role after the road request before any atomic event or receipt',async()=>withPickupAck(async()=>{
 const {f}=await declaredPickup(),command=await ackCommand(f),key=randomUUID(),provider=app.get(RoadRouting).provider,original=provider.matrix;let entered,release;const arrived=new Promise(r=>entered=r),wait=new Promise(r=>release=r);
 provider.matrix=async function(...args){const result=await original.apply(this,args);entered();await wait;return result;};
 try{const pending=api(f.riderUser,ackPath(f),'POST',command,key);await arrived;await db.user.update({where:{id:f.riderUser.id},data:{role:'SUPPORT'}});release();const result=await pending;assert.equal(result.status,404,JSON.stringify(result.body));}finally{release();provider.matrix=original;await db.user.update({where:{id:f.riderUser.id},data:{role:'RIDER'}});}
 assert.equal(await db.sandboxCustodyEvent.count({where:{vendorOrderId:f.link.vendorOrderId}}),1);assert.equal(await db.mutationReceipt.count({where:{actorId:f.riderUser.id,key}}),0);
}));
it('Rider pickup facade preserves a committed uncertain503 receipt and exact replay without repeating mock routing or counters',async()=>withPickupAck(async()=>{
 const {f}=await declaredPickup(),command=await ackCommand(f),key=randomUUID(),{PickupAcknowledgements}=await import('../dist/finance/pickup-acknowledgements.js'),mutations=app.get(PickupAcknowledgements).mutations,original=mutations.run;
 mutations.run=async function(...args){const result=await original.apply(this,args);process.env.SANDBOX_PICKUP_ACKNOWLEDGEMENTS_ENABLED='false';return result;};
 try{const result=await api(f.riderUser,ackPath(f),'POST',command,key);assert.equal(result.status,503);assert.equal(result.body.id,undefined);}finally{mutations.run=original;process.env.SANDBOX_PICKUP_ACKNOWLEDGEMENTS_ENABLED='true';}
 const receipt=await db.mutationReceipt.findUniqueOrThrow({where:{actorId_key:{actorId:f.riderUser.id,key}}}),provider=app.get(RoadRouting).provider,originalMatrix=provider.matrix;let calls=0;provider.matrix=async()=>{calls++;throw Error('Committed replay must not request roads');};
 try{const retry=await api(f.riderUser,ackPath(f),'POST',command,key);assert.equal(retry.status,201,JSON.stringify(retry.body));assert.deepEqual(retry.body,receipt.result);assert.equal(calls,0);}finally{provider.matrix=originalMatrix;}
 assert.equal(await db.sandboxCustodyEvent.count({where:{vendorOrderId:f.link.vendorOrderId}}),2);assert.equal((await db.vendorOrder.findUniqueOrThrow({where:{id:f.link.vendorOrderId}})).version,5);assert.equal((await db.dispatchRoute.findUniqueOrThrow({where:{id:f.data.routeId}})).version,1);
}));
it('Rider pickup facade withholds a committed private receipt after current role revocation and restores only the exact historical retry',async()=>withPickupAck(async()=>{
 const {f}=await declaredPickup(),command=await ackCommand(f),key=randomUUID(),{PickupAcknowledgements}=await import('../dist/finance/pickup-acknowledgements.js'),mutations=app.get(PickupAcknowledgements).mutations,original=mutations.run;
 mutations.run=async function(...args){const result=await original.apply(this,args);await db.user.update({where:{id:f.riderUser.id},data:{role:'SUPPORT'}});return result;};
 try{const result=await api(f.riderUser,ackPath(f),'POST',command,key);assert.equal(result.status,404);assert.equal(result.body.id,undefined);}finally{mutations.run=original;await db.user.update({where:{id:f.riderUser.id},data:{role:'RIDER'}});}
 const retry=await api(f.riderUser,ackPath(f),'POST',command,key);assert.equal(retry.status,201,JSON.stringify(retry.body));assert.equal(await db.sandboxCustodyEvent.count({where:{vendorOrderId:f.link.vendorOrderId}}),2);assert.equal(await db.mutationReceipt.count({where:{actorId:f.riderUser.id,key}}),1);
}));
it('Rider pickup facade withholds a readiness snapshot after current workload or own gate changes without offering a stale action',async()=>withPickupAck(async()=>{
 const {f}=await declaredPickup(),service=app.get(PrismaService),original=service.$transaction;
 for(const change of ['operation','flag']){
  service.$transaction=async function(...args){const result=await original.apply(this,args);if(change==='operation')await db.rider.update({where:{id:f.riderId},data:{operationVersion:{increment:1}}});else process.env.SANDBOX_PICKUP_ACKNOWLEDGEMENTS_ENABLED='false';return result;};
  try{const result=await api(f.riderUser,ackPath(f));assert.equal(result.status,change==='operation'?409:503,JSON.stringify(result.body));assert.equal(result.body.snapshot,undefined);assert.equal(result.body.canAcknowledgeHint,undefined);}finally{service.$transaction=original;process.env.SANDBOX_PICKUP_ACKNOWLEDGEMENTS_ENABLED='true';}
 }
 assert.equal(await db.sandboxCustodyEvent.count({where:{vendorOrderId:f.link.vendorOrderId}}),1);
}));
it('Rider pickup facade fences a separately accepted additional master while its old road projection is waiting',async()=>withPickupAck(async()=>{
 const {f}=await declaredPickup(),next=await additionalPickupOffer(f),command=await ackCommand(f),key=randomUUID(),provider=app.get(RoadRouting).provider,original=provider.matrix;let armed=true,entered,release;const arrived=new Promise(r=>entered=r),wait=new Promise(r=>release=r);
 provider.matrix=async function(...args){const result=await original.apply(this,args);if(armed){armed=false;entered();await wait;}return result;};
 try{const pending=api(f.riderUser,ackPath(f),'POST',command,key);await arrived;assert.equal((await api(f.riderUser,`/dispatch/offers/${next.offer.id}/accept`,'POST',{})).status,201);release();const result=await pending;assert.equal(result.status,409,JSON.stringify(result.body));}finally{release();provider.matrix=original;}
 assert.equal(await db.sandboxCustodyEvent.count({where:{vendorOrderId:f.link.vendorOrderId}}),1);assert.equal(await db.mutationReceipt.count({where:{actorId:f.riderUser.id,key}}),0);const route=await db.dispatchRoute.findUniqueOrThrow({where:{id:f.data.routeId}});assert.equal(route.plan.stops.filter(s=>s.kind==='PICKUP'&&s.vendorOrderId===f.link.vendorOrderId).length,1);assert.equal(route.plan.stops.filter(s=>s.kind==='DROPOFF'&&s.orderId===next.orderId).length,1);
}));
it('Rider pickup facade keeps thirty vendors intact through two independent HTTP acknowledgements and real sibling preparation/funding/declaration',async()=>withPickupAck(async()=>{
 const {f}=await declaredThirtyVendorPickup(),before=await db.order.findUniqueOrThrow({where:{id:f.orderId}});assert.equal((await api(f.riderUser,ackPath(f),'POST',await ackCommand(f))).status,201);
 let route=await db.dispatchRoute.findUniqueOrThrow({where:{id:f.data.routeId}});assert.equal(route.plan.stops.length,30);const head=route.plan.stops[0],link=f.fundingConsents.find(x=>x.vendorOrderId===head.vendorOrderId);assert.ok(link);assert.notEqual(link.vendorOrderId,f.link.vendorOrderId);
 for(const [status,version]of [['PREPARING',1],['READY',2]])assert.equal((await api(f.merchant,`/vendor-orders/${link.vendorOrderId}/status`,'PATCH',{status,expectedVersion:version,reason:'Synthetic next branch after independent HTTP pickup'})).status,200);
 const claim=await api(f.buyer,`/finance/arrangements/${link.intentId}/claims`,'POST',{flow:'CUSTOMER_TO_MERCHANT',amountPiasters:link.goodsPiasters,evidenceToken:'sandbox_'+randomUUID()});assert.equal(claim.status,201);assert.equal((await api(f.merchant,`/finance/claims/${claim.body.id}/acknowledgement`,'POST',{expectedVersion:claim.body.version,amountPiasters:link.goodsPiasters,acknowledge:true})).status,201);
 const event={version:1,provider:'TAYARAK_SIGNED_MOCK_V1',eventId:'sandbox_event_'+randomBytes(12).toString('hex'),intentId:link.intentId,claimId:claim.body.id,purpose:'GOODS_PRINCIPAL',flow:'CUSTOMER_TO_MERCHANT',amountPiasters:link.goodsPiasters,currency:'EGP',payerKind:'CUSTOMER',payerId:f.buyer.id,payeeKind:'MERCHANT_BRANCH',payeeId:link.branchId,outcome:'CONFIRMED',occurredAt:new Date().toISOString(),isSandbox:true},eventBody=JSON.stringify(event),signature='v1='+createHmac('sha256',Buffer.from(process.env.FINANCE_SANDBOX_MOCK_HMAC_KEY,'hex')).update(eventBody).digest('hex');assert.equal((await api(admin,`/finance/claims/${claim.body.id}/sandbox-confirmation`,'POST',{expectedVersion:claim.body.version,eventBody,signature})).status,201);
 const previous=process.env.SANDBOX_CUSTODY_DECLARATIONS_ENABLED;process.env.SANDBOX_CUSTODY_DECLARATIONS_ENABLED='true';try{assert.equal((await api(f.merchant,`/vendor-orders/${link.vendorOrderId}/sandbox-custody-declaration`,'POST',{protocolVersion:1,expectedVendorVersion:3,expectedRouteVersion:route.version,confirm:true})).status,201);}finally{if(previous===undefined)delete process.env.SANDBOX_CUSTODY_DECLARATIONS_ENABLED;else process.env.SANDBOX_CUSTODY_DECLARATIONS_ENABLED=previous;}
 const next={...f,link};assert.equal((await api(f.riderUser,ackPath(next),'POST',await ackCommand(next))).status,201);route=await db.dispatchRoute.findUniqueOrThrow({where:{id:f.data.routeId}});const after=await db.order.findUniqueOrThrow({where:{id:f.orderId}});assert.equal(route.plan.stops.length,29);assert.equal(route.plan.stops.some(s=>s.vendorOrderId===f.link.vendorOrderId||s.vendorOrderId===link.vendorOrderId),false);assert.equal(after.status,'PICKING_UP');assert.equal(after.deliveryFeePiasters,before.deliveryFeePiasters);assert.equal(after.commissionPiasters,before.commissionPiasters);assert.equal(after.quoteId,before.quoteId);assert.equal(await db.vendorOrder.count({where:{orderId:f.orderId}}),30);assert.equal(await db.vendorOrder.count({where:{orderId:f.orderId,status:'PICKED_UP'}}),2);assert.equal(await db.sandboxCustodyEvent.count({where:{orderId:f.orderId}}),4);assert.equal(await db.sandboxFundingTransfer.count({where:{intentId:{in:f.fundingConsents.map(c=>c.intentId)}}}),2);assert.deepEqual((await db.dispatchAssignment.findUniqueOrThrow({where:{id:f.data.assignmentId}})).acceptedAt,f.data.assignmentAcceptedAt);
}));
it('Rider pickup facade cannot commit a stale batch acknowledgement together with a concurrent sibling cargo insertion',async()=>withPickupAck(async()=>{
 const {f}=await declaredPickup(),next=await additionalPickupOffer(f);assert.equal((await api(f.riderUser,`/dispatch/offers/${next.offer.id}/accept`,'POST',{})).status,201);
 const sibling=await db.vendorOrder.findFirstOrThrow({where:{orderId:next.orderId},select:{id:true}}),command=await ackCommand(f),{PickupAcknowledgements}=await import('../dist/finance/pickup-acknowledgements.js'),mutations=app.get(PickupAcknowledgements).mutations,original=mutations.run;let armed=true,entered,release,changed=false;const arrived=new Promise(r=>entered=r),wait=new Promise(r=>release=r);
 mutations.run=async function(actor,key,operation,body,work){return original.call(this,actor,key,operation,body,async tx=>{if(armed){armed=false;await tx.orderItem.count();entered();await wait;}return work(tx);});};
 try{const pending=api(f.riderUser,ackPath(f),'POST',command);await arrived;
  try{await db.orderItem.create({data:{vendorOrderId:sibling.id,productNameSnapshot:'Synthetic concurrent unquoted cargo',qty:1,unitPricePiasters:0,totalPiasters:0,weightGramsSnapshot:2000000,volumeCm3Snapshot:100,cargoClassSnapshot:'GENERAL'}});changed=true;}catch(e){assert.match(String(e),/cargo.*immutable|item.*immutable|frozen/i);}
  release();const result=await pending;assert.equal(result.status,changed?409:201,JSON.stringify({changed,status:result.status,body:result.body}));
 }finally{release();mutations.run=original;}
 assert.equal(await db.sandboxCustodyEvent.count({where:{vendorOrderId:f.link.vendorOrderId}}),changed?1:2);
}));
it('Rider pickup facade retains a financially bound item set after initial checkout without extra rows, deletion or business-version changes',async()=>{
 const f=await fixture(),created=await checkout(f);assert.equal(created.status,201);const link=created.body.fundingConsents[0],item=await db.orderItem.findFirstOrThrow({where:{vendorOrderId:link.vendorOrderId}}),before=await db.vendorOrder.findUniqueOrThrow({where:{id:link.vendorOrderId}});
 await assert.rejects(db.orderItem.create({data:{vendorOrderId:link.vendorOrderId,productNameSnapshot:'Synthetic extra item after financial binding',qty:1,unitPricePiasters:0,totalPiasters:0,weightGramsSnapshot:100,volumeCm3Snapshot:100,cargoClassSnapshot:'GENERAL'}}),/item.*immutable/i);
 await assert.rejects(db.orderItem.delete({where:{id:item.id}}),/item.*immutable/i);assert.equal(await db.orderItem.count({where:{vendorOrderId:link.vendorOrderId}}),1);assert.deepEqual(await db.vendorOrder.findUniqueOrThrow({where:{id:link.vendorOrderId}}),before);assert.equal(before.version,0);
});
it('Rider pickup facade forces stale serializable item writers to retry after read-committed financial or assignment sealing',async()=>{
 for(const seal of ['funding','assignment']){
  const buyer=await user(),order=await db.order.create({data:{customerId:buyer.id,regionId:region.id,isSandbox:true,destinationText:'Synthetic structural item-seal fixture',destinationLat:27,destinationLng:31,idempotencyKey:randomUUID(),productsTotalPiasters:101,vendorOrders:{create:{branchId:branches[0].id,itemTotalPiasters:101,items:{create:{productNameSnapshot:'Synthetic mutable initial item',qty:1,unitPricePiasters:101,totalPiasters:101,weightGramsSnapshot:100,volumeCm3Snapshot:100,cargoClassSnapshot:'GENERAL'}}}}},include:{vendorOrders:true}}),vendor=order.vendorOrders[0];let entered,release;const arrived=new Promise(r=>entered=r),wait=new Promise(r=>release=r);
  const pending=db.$transaction(async tx=>{await tx.orderItem.findMany({where:{vendorOrderId:vendor.id}});entered();await wait;return tx.orderItem.create({data:{vendorOrderId:vendor.id,productNameSnapshot:'Synthetic stale unquoted insertion',qty:1,unitPricePiasters:0,totalPiasters:0,weightGramsSnapshot:100,volumeCm3Snapshot:100,cargoClassSnapshot:'GENERAL'}});},{isolationLevel:'Serializable',timeout:15000});
  try{await arrived;if(seal==='funding')await db.sandboxFundingIntent.create({data:{vendorOrderId:vendor.id,orderVersion:0,expectedPiasters:101,mode:'CUSTOMER_DIRECT',createdById:buyer.id}});else{const riderUser=await user('RIDER'),rider=await db.rider.create({data:{userId:riderUser.id,regionId:region.id,vehicleType:'MOTORCYCLE'}}),route=await db.dispatchRoute.create({data:{riderId:rider.id,plan:{syntheticStructuralFixture:true}}});await db.dispatchAssignment.create({data:{orderId:order.id,routeId:route.id}});}release();await assert.rejects(pending,e=>e.code==='P2034'||e.code==='P2010'&&String(e.meta?.code)==='40001'||/could not serialize|write conflict/i.test(String(e)));}finally{release();}
  assert.equal(await db.orderItem.count({where:{vendorOrderId:vendor.id}}),1);assert.equal((await db.vendorOrder.findUniqueOrThrow({where:{id:vendor.id}})).version,0);assert.equal((await db.order.findUniqueOrThrow({where:{id:order.id}})).version,0);
 }
});
it('Rider pickup facade cannot acquire late unquoted cargo through a foreign-key wait on an uncommitted financially bound parent',async()=>{
 const buyer=await user();let entered,release;const arrived=new Promise(r=>entered=r),wait=new Promise(r=>release=r);
 const parent=db.$transaction(async tx=>{const order=await tx.order.create({data:{customerId:buyer.id,regionId:region.id,isSandbox:true,destinationText:'Synthetic uncommitted item parent',destinationLat:27,destinationLng:31,idempotencyKey:randomUUID(),productsTotalPiasters:101,vendorOrders:{create:{branchId:branches[0].id,itemTotalPiasters:101,items:{create:{productNameSnapshot:'Synthetic original item',qty:1,unitPricePiasters:101,totalPiasters:101,weightGramsSnapshot:100,volumeCm3Snapshot:100,cargoClassSnapshot:'GENERAL'}}}}},include:{vendorOrders:true}});const vendor=order.vendorOrders[0];await tx.sandboxFundingIntent.create({data:{vendorOrderId:vendor.id,orderVersion:0,expectedPiasters:101,mode:'CUSTOMER_DIRECT',createdById:buyer.id}});entered(vendor.id);await wait;return order;},{timeout:15000});
 const vendorOrderId=await arrived,child=db.orderItem.create({data:{vendorOrderId,productNameSnapshot:'Synthetic extra cargo waiting for FK',qty:1,unitPricePiasters:0,totalPiasters:0,weightGramsSnapshot:100,volumeCm3Snapshot:100,cargoClassSnapshot:'GENERAL'}}).then(()=>({ok:true}),error=>({ok:false,error}));let timer;
 try{const result=await Promise.race([child,new Promise(r=>timer=setTimeout(()=>r({blocked:true}),2000))]);assert.equal(result.blocked,undefined,'Item insert must fail before waiting for an uncommitted parent seal');assert.equal(result.ok,false);assert.ok(result.error.code==='P2003'||/parent.*visible/i.test(String(result.error)));}finally{clearTimeout(timer);release();await parent;await child;}
 assert.equal(await db.orderItem.count({where:{vendorOrderId}}),1);
});

const merchantHistoryPath=f=>`/vendor-orders/${f.link.vendorOrderId}/sandbox-custody`;
it('Merchant custody history is default-off, owned-test-only, query-strict and read-only with writes disabled',async()=>{
 const {f}=await declaredPickup();delete process.env.SANDBOX_CUSTODY_HISTORY_ENABLED;assert.equal((await api(f.merchant,merchantHistoryPath(f))).status,503);assert.equal((await api(null,merchantHistoryPath(f))).status,401);
 await withCustodyHistory(async()=>{
  assert.equal((await api(f.merchant,merchantHistoryPath(f)+'?riderId=foreign')).status,400);const previousUrl=process.env.DATABASE_URL;process.env.DATABASE_URL=saved.DATABASE_URL;try{const result=await api(f.merchant,merchantHistoryPath(f));assert.equal(result.status,503);assert.equal(result.body.custody,undefined);}finally{process.env.DATABASE_URL=previousUrl;}
  const writes=process.env.FINANCE_SANDBOX_WRITES_ENABLED;process.env.FINANCE_SANDBOX_WRITES_ENABLED='false';try{const result=await api(f.merchant,merchantHistoryPath(f));assert.equal(result.status,200);assert.equal(result.body.historyOnly,true);assert.equal(result.body.acknowledgementEnabled,false);assert.equal((await api(f.merchant,merchantHistoryPath(f),'POST',{confirm:true})).status,404);}finally{process.env.FINANCE_SANDBOX_WRITES_ENABLED=writes;}
 });
});
it('Merchant custody history truthfully presents EMPTY, DECLARED and ACKNOWLEDGED with no peer, location, funding or route payload',async()=>withCustodyHistory(async()=>{
 const f=await custodyFixture(),path=merchantHistoryPath(f);assert.equal((await api(f.merchant,path)).body.custody.phase,'EMPTY');const declaration=await db.sandboxCustodyEvent.create({data:f.data});assert.equal((await api(f.merchant,path)).body.custody.phase,'DECLARED');await db.sandboxCustodyEvent.create({data:await prepareOwnedPickupAck(f,declaration)});
 const response=await fetch(base+'/api'+path,{headers:{Authorization:`Bearer ${tokens.get(f.merchant.id)}`}});assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');const body=await response.json();assert.equal(body.custody.phase,'ACKNOWLEDGED');assert.equal(body.custody.syntheticPickupRecorded,true);assert.equal(body.custody.reportedCustodian,'RIDER');assert.deepEqual(body.custody.events.map(e=>e.authoredByMe),[true,false]);assert.equal(body.operations.vendorStatus,'PICKED_UP');assert.equal(body.realCustodyEnabled,false);assert.equal(body.financialMovement,false);assert.equal(body.refundGranted,false);
 const text=JSON.stringify(body);for(const secret of [f.merchant.id,f.riderUser.id,f.riderId,f.buyer.id,f.link.intentId,f.link.branchId,f.data.assignmentId,f.data.routeId,'roadMatrix','routeBefore','routeAfter','latitude','longitude','destination','evidenceToken'])assert.equal(text.includes(secret),false,secret);
}));
it('Merchant custody history does not grant Merchant access to Rider history or acknowledgement routes and denies unrelated roles or branch grants',async()=>withPickupAck(async()=>{
 const {f}=await declaredPickup(),command=await ackCommand(f);assert.equal((await api(f.merchant,merchantHistoryPath(f))).status,200);
 assert.equal((await api(f.merchant,historyPath(f))).status,403);assert.equal((await api(f.merchant,ackPath(f))).status,403);assert.equal((await api(f.merchant,ackPath(f),'POST',command)).status,403);
 for(const actor of [f.riderUser,f.buyer,admin]){const result=await api(actor,merchantHistoryPath(f));assert.equal(result.status,403);assert.equal(result.body.custody,undefined);}
 const other=await user('MERCHANT');await db.branchMembership.create({data:{userId:other.id,branchId:branches[1].id}});assert.equal((await api(other,merchantHistoryPath(f))).status,404);assert.equal((await api(other,'/vendor-orders/unknown/sandbox-custody')).status,404);assert.equal(await db.sandboxCustodyEvent.count({where:{vendorOrderId:f.link.vendorOrderId}}),1);
}));
it('Merchant custody history rechecks current role, activation and exact branch grant after a consistent snapshot before private publication',async()=>withCustodyHistory(async()=>{
 const {f,data}=await declaredPickup();await db.sandboxCustodyEvent.create({data});const service=app.get(PrismaService),original=service.$transaction;
 for(const change of ['role','active','membership']){
  service.$transaction=async function(...args){const result=await original.apply(this,args);if(change==='membership')await db.branchMembership.delete({where:{userId_branchId:{userId:f.merchant.id,branchId:f.link.branchId}}});else await db.user.update({where:{id:f.merchant.id},data:change==='role'?{role:'SUPPORT'}:{isActive:false}});return result;};
  try{const result=await api(f.merchant,merchantHistoryPath(f));assert.equal(result.status,404,JSON.stringify(result.body));assert.equal(result.body.custody,undefined);assert.equal(result.body.operations,undefined);}finally{service.$transaction=original;await db.user.update({where:{id:f.merchant.id},data:{role:'MERCHANT',isActive:true}});await db.branchMembership.upsert({where:{userId_branchId:{userId:f.merchant.id,branchId:f.link.branchId}},create:{userId:f.merchant.id,branchId:f.link.branchId},update:{}});}
 }
 assert.equal((await api(f.merchant,merchantHistoryPath(f))).body.custody.phase,'ACKNOWLEDGED');assert.equal(await db.sandboxCustodyEvent.count({where:{vendorOrderId:f.link.vendorOrderId}}),2);
}));
it('Merchant custody history retains past ACK and cancellation after branch closure or original Rider account deactivation without creating a refund',async()=>withCustodyHistory(async()=>{
 const {f,data}=await declaredPickup();await db.sandboxCustodyEvent.create({data});
 try{await db.vendorBranch.update({where:{id:f.link.branchId},data:{isActive:false}});await db.user.update({where:{id:f.riderUser.id},data:{isActive:false,role:'SUPPORT'}});assert.equal((await api(f.buyer,`/orders/${f.orderId}/cancellation-requests`,'POST',{reason:'Synthetic retained Merchant history'})).status,201);
  const result=await api(f.merchant,merchantHistoryPath(f));assert.equal(result.status,200,JSON.stringify(result.body));assert.equal(result.body.custody.phase,'ACKNOWLEDGED');assert.equal(result.body.operations.wholeCancellationRequested,true);assert.equal(result.body.operations.routeFrozen,true);assert.equal(result.body.refundGranted,false);assert.equal(result.body.financiallyComplete,false);assert.equal(result.body.acknowledgementEnabled,false);assert.equal((await api(f.riderUser,historyPath(f))).status,401);
 }finally{await db.vendorBranch.update({where:{id:f.link.branchId},data:{isActive:true}});await db.user.update({where:{id:f.riderUser.id},data:{isActive:true,role:'RIDER'}});}
}));
it('Merchant custody history permits current branch colleagues to read retained statements without replacing the original independent declaring actor',async()=>withPickupAck(async()=>{
 const {f}=await declaredPickup(),colleague=await user('MERCHANT');await db.branchMembership.create({data:{userId:colleague.id,branchId:f.link.branchId}});await db.user.update({where:{id:f.merchant.id},data:{role:'SUPPORT'}});
 let result=await api(colleague,merchantHistoryPath(f));assert.equal(result.status,200);assert.equal(result.body.custody.phase,'DECLARED');assert.deepEqual(result.body.custody.events.map(e=>e.authoredByMe),[false]);assert.equal((await api(f.riderUser,ackPath(f))).status,409);
 await db.user.update({where:{id:f.merchant.id},data:{role:'MERCHANT'}});assert.equal((await api(f.riderUser,ackPath(f),'POST',await ackCommand(f))).status,201);result=await api(colleague,merchantHistoryPath(f));assert.equal(result.body.custody.phase,'ACKNOWLEDGED');assert.deepEqual(result.body.custody.events.map(e=>e.authoredByMe),[false,false]);assert.equal(await db.sandboxCustodyEvent.count({where:{vendorOrderId:f.link.vendorOrderId}}),2);
}));
it('Merchant custody history keeps a thirty-vendor master branch-scoped even when sibling branches share the same customer master',async()=>withCustodyHistory(async()=>{
 const {f,declaration}=await declaredThirtyVendorPickup(),reader=await user('MERCHANT');await db.branchMembership.create({data:{userId:reader.id,branchId:f.link.branchId}});const sibling=f.fundingConsents.find(v=>v.vendorOrderId!==f.link.vendorOrderId);assert.ok(sibling);assert.equal((await api(reader,merchantHistoryPath(f))).status,200);assert.equal((await api(reader,merchantHistoryPath({...f,link:sibling}))).status,404);assert.equal((await api(f.merchant,merchantHistoryPath({...f,link:sibling}))).body.custody.phase,'EMPTY');
 await db.sandboxCustodyEvent.create({data:await prepareOwnedPickupAck(f,declaration)});const result=await api(reader,merchantHistoryPath(f));assert.equal(result.status,200);assert.equal(result.body.custody.phase,'ACKNOWLEDGED');const text=JSON.stringify(result.body);assert.equal(text.includes(sibling.vendorOrderId),false);assert.equal(text.includes(sibling.branchId),false);assert.equal(await db.vendorOrder.count({where:{orderId:f.orderId}}),30);
}));
it('Merchant custody history withholds pre-ACK and pre-cancellation snapshots instead of publishing obsolete branch custody flags',async()=>withCustodyHistory(async()=>{
 const {f,data}=await declaredPickup(),service=app.get(PrismaService),original=service.$transaction;
 service.$transaction=async function(...args){const result=await original.apply(this,args);await db.sandboxCustodyEvent.create({data});return result;};try{const result=await api(f.merchant,merchantHistoryPath(f));assert.equal(result.status,409);assert.equal(result.body.custody,undefined);}finally{service.$transaction=original;}
 let armed=true;service.$transaction=async function(...args){if(!armed)return original.apply(this,args);armed=false;const result=await original.apply(this,args);assert.equal((await api(f.buyer,`/orders/${f.orderId}/cancellation-requests`,'POST',{reason:'Synthetic Merchant post-snapshot cancellation'})).status,201);return result;};try{const result=await api(f.merchant,merchantHistoryPath(f));assert.equal(result.status,409);assert.equal(result.body.operations,undefined);}finally{service.$transaction=original;}
 const current=await api(f.merchant,merchantHistoryPath(f));assert.equal(current.body.custody.phase,'ACKNOWLEDGED');assert.equal(current.body.operations.wholeCancellationRequested,true);
}));
it('custody client capabilities are default-off minimal no-store role metadata rather than public pickup availability',async()=>{
 const {f}=await declaredPickup();delete process.env.SANDBOX_CUSTODY_HISTORY_ENABLED;
 for(const actor of [f.riderUser,f.merchant]){const response=await fetch(base+'/api/custody-capabilities',{headers:{Authorization:`Bearer ${tokens.get(actor.id)}`}});assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');const value=await response.json();assert.deepEqual(Object.keys(value).sort(),['protocolVersion','isSandboxOnly','role','historyEnabled','merchantDeclarationEnabled','riderAcknowledgementEnabled','realCustodyEnabled','financialMovement','providerRequestSent'].sort());assert.equal(value.role,actor.role);assert.equal(value.isSandboxOnly,true);for(const key of ['historyEnabled','merchantDeclarationEnabled','riderAcknowledgementEnabled','realCustodyEnabled','financialMovement','providerRequestSent'])assert.equal(value[key],false,key);}
 assert.equal((await api(null,'/custody-capabilities')).status,401);
});
it('custody client capabilities expose only enabled owned role-specific commands and never request routing or require write permission for history',async()=>withPickupAck(async()=>{
 const {f}=await declaredPickup(),old=process.env.SANDBOX_CUSTODY_DECLARATIONS_ENABLED,provider=app.get(RoadRouting).provider,original=provider.matrix;process.env.SANDBOX_CUSTODY_DECLARATIONS_ENABLED='true';let calls=0;provider.matrix=async()=>{calls++;throw Error('Capabilities must not request roads');};
 try{let rider=await api(f.riderUser,'/custody-capabilities'),merchant=await api(f.merchant,'/custody-capabilities');assert.equal(rider.body.historyEnabled,true);assert.equal(rider.body.riderAcknowledgementEnabled,true);assert.equal(rider.body.merchantDeclarationEnabled,false);assert.equal(merchant.body.historyEnabled,true);assert.equal(merchant.body.merchantDeclarationEnabled,true);assert.equal(merchant.body.riderAcknowledgementEnabled,false);
  const writes=process.env.FINANCE_SANDBOX_WRITES_ENABLED;process.env.FINANCE_SANDBOX_WRITES_ENABLED='false';try{for(const actor of [f.riderUser,f.merchant]){const v=(await api(actor,'/custody-capabilities')).body;assert.equal(v.historyEnabled,true);assert.equal(v.riderAcknowledgementEnabled,false);assert.equal(v.merchantDeclarationEnabled,false);}}finally{process.env.FINANCE_SANDBOX_WRITES_ENABLED=writes;}
  const routes=process.env.ROUTES_PROVIDER;process.env.ROUTES_PROVIDER='graphhopper';try{assert.equal((await api(f.riderUser,'/custody-capabilities')).body.riderAcknowledgementEnabled,false);}finally{process.env.ROUTES_PROVIDER=routes;}
  assert.equal(calls,0);assert.equal(await db.sandboxCustodyEvent.count({where:{vendorOrderId:f.link.vendorOrderId}}),1);
 }finally{provider.matrix=original;if(old===undefined)delete process.env.SANDBOX_CUSTODY_DECLARATIONS_ENABLED;else process.env.SANDBOX_CUSTODY_DECLARATIONS_ENABLED=old;}
}));
it('custody client capabilities deny role overrides and unrelated roles and do not advertise work for missing profiles, grants or pharmacy-only membership',async()=>withPickupAck(async()=>{
 const {f}=await declaredPickup();for(const actor of [f.buyer,admin,await user('FINANCE')])assert.equal((await api(actor,'/custody-capabilities')).status,403);assert.equal((await api(f.riderUser,'/custody-capabilities?role=MERCHANT')).status,400);
 for(const role of ['RIDER','MERCHANT']){const actor=await user(role),result=await api(actor,'/custody-capabilities');assert.equal(result.status,200);assert.equal(result.body.historyEnabled,false);assert.equal(result.body.riderAcknowledgementEnabled,false);assert.equal(result.body.merchantDeclarationEnabled,false);}
 const pharmacy=await db.vendor.create({data:{name:'Synthetic disabled pharmacy',category:'PHARMACY'}}),branch=await db.vendorBranch.create({data:{vendorId:pharmacy.id,regionId:region.id,label:'Synthetic restricted branch',addressText:'Synthetic only',latitude:27,longitude:31}}),merchant=await user('MERCHANT');await db.branchMembership.create({data:{userId:merchant.id,branchId:branch.id}});assert.equal((await api(merchant,'/custody-capabilities')).body.historyEnabled,false);
}));
it('custody client capabilities close immediately for public connection targets, disabled gates or revoked nonce ownership',async()=>withPickupAck(async()=>{
 const {f}=await declaredPickup(),url=process.env.DATABASE_URL,nonce=(await db.$queryRaw`SELECT obj_description(oid,'pg_namespace') AS nonce FROM pg_namespace WHERE nspname=${lab.schema}`)[0].nonce;assert.match(lab.schema,/^tayarak_finance_demo_[a-f0-9]{24}$/);assert.match(nonce,/^tayarak-owned-finance-lab:[a-f0-9]{64}$/);
 for(const change of ['target','flag','nonce']){try{if(change==='target')process.env.DATABASE_URL=saved.DATABASE_URL;else if(change==='flag')process.env.SANDBOX_CUSTODY_HISTORY_ENABLED='false';else await db.$executeRawUnsafe(`COMMENT ON SCHEMA "${lab.schema}" IS 'CHANGED_SYNTHETIC_OWNER'`);const result=await api(f.riderUser,'/custody-capabilities');assert.equal(result.status,200);assert.equal(result.body.historyEnabled,false);assert.equal(result.body.riderAcknowledgementEnabled,false);}finally{process.env.DATABASE_URL=url;process.env.SANDBOX_CUSTODY_HISTORY_ENABLED='true';await db.$executeRawUnsafe(`COMMENT ON SCHEMA "${lab.schema}" IS '${nonce}'`);}}
}));
it('custody client capabilities recheck current active role in their final query and recheck feature flags before publishing availability',async()=>withPickupAck(async()=>{
 const {f}=await declaredPickup(),service=app.get(PrismaService),original=service.$queryRaw;let armed=true;
 service.$queryRaw=async function(...args){if(armed){armed=false;await db.user.update({where:{id:f.riderUser.id},data:{role:'SUPPORT'}});}return original.apply(this,args);};
 try{const result=await api(f.riderUser,'/custody-capabilities');assert.equal(result.status,404);assert.equal(result.body.historyEnabled,undefined);}finally{service.$queryRaw=original;await db.user.update({where:{id:f.riderUser.id},data:{role:'RIDER'}});}
 service.$queryRaw=async function(...args){const result=await original.apply(this,args);process.env.SANDBOX_CUSTODY_HISTORY_ENABLED='false';return result;};try{const result=await api(f.riderUser,'/custody-capabilities');assert.equal(result.status,200);assert.equal(result.body.historyEnabled,false);assert.equal(result.body.riderAcknowledgementEnabled,false);}finally{service.$queryRaw=original;process.env.SANDBOX_CUSTODY_HISTORY_ENABLED='true';}
}));
it('custody client contracts include bounded Cairo display times alongside native UTC history and independent action receipts',async()=>withPickupAck(async()=>{
 const f=await custodyFixture(),previous=process.env.SANDBOX_CUSTODY_DECLARATIONS_ENABLED;process.env.SANDBOX_CUSTODY_DECLARATIONS_ENABLED='true';let declared;
 try{declared=await api(f.merchant,custodyPath(f),'POST',declarationBody(f));assert.equal(declared.status,201);}finally{if(previous===undefined)delete process.env.SANDBOX_CUSTODY_DECLARATIONS_ENABLED;else process.env.SANDBOX_CUSTODY_DECLARATIONS_ENABLED=previous;}
 const ack=await api(f.riderUser,ackPath(f),'POST',await ackCommand(f));assert.equal(ack.status,201);const history=await api(f.riderUser,historyPath(f));assert.equal(history.status,200);
 for(const row of [declared.body,ack.body,...history.body.custody.events]){assert.equal(new Date(row.occurredAt).toISOString(),row.occurredAt);assert.equal(typeof row.occurredAtCairo,'string');assert.ok(row.occurredAtCairo.trim().length>0&&row.occurredAtCairo.length<200);assert.notEqual(row.occurredAtCairo,row.occurredAt);}
 assert.equal(typeof history.body.snapshotAtCairo,'string');assert.ok(history.body.snapshotAtCairo.length>0&&history.body.snapshotAtCairo.length<200);assert.equal(history.body.financialMovement,false);
}));

const custodyNoticeKinds = ['SANDBOX_MERCHANT_DECLARED','SANDBOX_RIDER_ACKNOWLEDGED'];
const custodyNotices = orderId => db.chatNotice.findMany({where:{orderId,kind:{in:custodyNoticeKinds}},orderBy:[{kind:'asc'},{recipientId:'asc'}]});
async function custodyNoticeRecipients(f) {
 const members=await db.branchMembership.findMany({where:{branchId:f.link.branchId,user:{role:'MERCHANT',isActive:true}},select:{userId:true}});
 return [f.buyer.id,f.riderUser.id,...members.map(m=>m.userId)].sort();
}
async function withCustodyNotices(work) {
 const previous = Object.fromEntries(['CHAT_SANDBOX_ENABLED','SANDBOX_CUSTODY_DECLARATIONS_ENABLED'].map(k=>[k,process.env[k]]));
 process.env.CHAT_SANDBOX_ENABLED='true';process.env.SANDBOX_CUSTODY_DECLARATIONS_ENABLED='true';
 try {return await withPickupAck(work);} finally {for(const [k,v] of Object.entries(previous)){if(v===undefined)delete process.env[k];else process.env[k]=v;}}
}
it('custody notices atomically fan out only to the exact branch and participants with redacted titles and exact replay',async()=>withCustodyNotices(async()=>{
 const f=await custodyFixture(true,'CUSTOMER_DIRECT',{vendors:2}),colleague=await user('MERCHANT'),foreignMerchant=await user('MERCHANT'),sibling=await db.vendorOrder.findFirstOrThrow({where:{orderId:f.orderId,id:{not:f.link.vendorOrderId}}});
 await db.branchMembership.createMany({data:[{userId:colleague.id,branchId:f.link.branchId},{userId:foreignMerchant.id,branchId:sibling.branchId}]});
 const principals=[f.buyer,f.merchant,colleague,f.riderUser],expected=await custodyNoticeRecipients(f);
 assert.ok(expected.includes(colleague.id));assert.equal(expected.includes(foreignMerchant.id),false);
 const money=await Promise.all([db.sandboxFundingTransfer.count(),db.sandboxFinancialJournal.count(),db.sandboxFundingExecutionAttempt.count()]);
 const prerequisite=await api(f.merchant,custodyPath(f));assert.equal(prerequisite.status,200);assert.equal(prerequisite.body.canDeclareHint,true,JSON.stringify(prerequisite.body.holds));
 const declarationKey=randomUUID(),declarationCommand=declarationBody(f),declared=await api(f.merchant,custodyPath(f),'POST',declarationCommand,declarationKey);
 assert.equal(declared.status,201,JSON.stringify(declared.body));
 assert.deepEqual((await custodyNotices(f.orderId)).map(n=>n.recipientId).sort(),expected);
 assert.deepEqual((await api(f.merchant,custodyPath(f),'POST',declarationCommand,declarationKey)).body,declared.body);
 const acknowledgementKey=randomUUID(),command=await ackCommand(f),ack=await api(f.riderUser,ackPath(f),'POST',command,acknowledgementKey);
 assert.equal(ack.status,201,JSON.stringify(ack.body));
 assert.deepEqual((await api(f.riderUser,ackPath(f),'POST',command,acknowledgementKey)).body,ack.body);
 const rows=await custodyNotices(f.orderId);assert.equal(rows.length,2*expected.length);
 for(const [index,kind] of custodyNoticeKinds.entries()) {
  const matching=rows.filter(n=>n.kind===kind);assert.deepEqual(matching.map(n=>n.recipientId).sort(),expected);
  for(const n of matching){assert.equal(n.messageId,`event:${index===0?declared.body.id:ack.body.id}:${n.recipientId===f.buyer.id?'customer':n.recipientId===f.riderUser.id?'rider':`vendor:${f.link.vendorOrderId}`}`);assert.equal(n.channel,n.recipientId===f.buyer.id?'order':n.recipientId===f.riderUser.id?'route':f.link.vendorOrderId);}
 }
 for(const actor of principals) {
  const page=await api(actor,'/notifications');assert.equal(page.status,200);
  const notices=page.body.items.filter(n=>custodyNoticeKinds.includes(n.kind));assert.equal(notices.length,2);
  for(const n of notices){assert.deepEqual(Object.keys(n).sort(),['id','kind','resourceType','title','orderId','channel','read','createdAt','isSandbox'].sort());assert.equal(n.isSandbox,true);assert.match(n.title,/تجريبي/);assert.equal(n.resourceType,actor.id===f.buyer.id?'ORDER':actor.id===f.riderUser.id?'RIDER_ROUTE':'VENDOR_ORDER');assert.ok(!JSON.stringify(n).includes('Synthetic checkout destination'));}
  assert.equal((await api(actor,`/notifications/${notices[0].id}/read`,'POST',{})).status,201);
  assert.equal((await api(actor,`/notifications/${notices[0].id}/read`,'POST',{})).status,201);
 }
 assert.equal((await api(foreignMerchant,'/notifications')).body.items.some(n=>custodyNoticeKinds.includes(n.kind)),false);assert.equal(rows.some(n=>n.channel===sibling.id||n.recipientId===foreignMerchant.id),false);
 assert.deepEqual(await Promise.all([db.sandboxFundingTransfer.count(),db.sandboxFinancialJournal.count(),db.sandboxFundingExecutionAttempt.count()]),money);
 assert.equal(await db.sandboxCustodyEvent.count({where:{orderId:f.orderId}}),2);
}));
it('custody notice transaction failure rolls back both declarations and pickup route effects without consuming a retry key',async()=>withCustodyNotices(async()=>{
 const {CustodyDeclarations}=await import('../dist/finance/custody-declarations.js'),{PickupAcknowledgements}=await import('../dist/finance/pickup-acknowledgements.js');
 const f=await custodyFixture(),recipients=await custodyNoticeRecipients(f);
 const state=async()=>({events:await db.sandboxCustodyEvent.findMany({where:{orderId:f.orderId}}),notices:await custodyNotices(f.orderId),vendor:await db.vendorOrder.findUniqueOrThrow({where:{id:f.link.vendorOrderId}}),master:await db.order.findUniqueOrThrow({where:{id:f.orderId}}),route:await db.dispatchRoute.findUniqueOrThrow({where:{id:f.data.routeId}}),rider:await db.rider.findUniqueOrThrow({where:{id:f.riderId}})});
 for(const kind of ['declaration','acknowledgement']) {
  const actor=kind==='declaration'?f.merchant:f.riderUser,path=kind==='declaration'?custodyPath(f):ackPath(f),command=kind==='declaration'?declarationBody(f):await ackCommand(f),key=randomUUID();
  const mutations=app.get(kind==='declaration'?CustodyDeclarations:PickupAcknowledgements).mutations,original=mutations.run,before=await state();
  mutations.run=async function(...args){const work=args[4];args[4]=async tx=>{const result=await work(tx);assert.ok(await tx.chatNotice.count({where:{orderId:f.orderId,kind:custodyNoticeKinds[kind==='declaration'?0:1]}})>0);throw new Error('Synthetic failure after transactional custody notices');};return original.apply(this,args);};
  try {assert.equal((await api(actor,path,'POST',command,key)).status,500);} finally {mutations.run=original;}
  assert.deepEqual(await state(),before);assert.equal(await db.mutationReceipt.count({where:{actorId:actor.id,key}}),0);
  assert.equal((await api(actor,path,'POST',command,key)).status,201);
 }
 const notices=await custodyNotices(f.orderId);assert.equal(notices.length,2*recipients.length);
 for(const kind of custodyNoticeKinds)assert.deepEqual(notices.filter(n=>n.kind===kind).map(n=>n.recipientId).sort(),recipients);
 assert.equal(await db.sandboxCustodyEvent.count({where:{orderId:f.orderId}}),2);
}));
it('custody notices recheck current role and branch membership and never expose a foreign or expired notice',async()=>withCustodyNotices(async()=>{
 const f=await custodyFixture();assert.equal((await api(f.merchant,custodyPath(f),'POST',declarationBody(f))).status,201);
 const rows=await custodyNotices(f.orderId),merchantNotice=rows.find(n=>n.recipientId===f.merchant.id),riderNotice=rows.find(n=>n.recipientId===f.riderUser.id),buyerNotice=rows.find(n=>n.recipientId===f.buyer.id),outsider=await user();
 assert.equal((await api(outsider,`/notifications/${merchantNotice.id}/read`,'POST',{})).status,404);
 await db.branchMembership.delete({where:{userId_branchId:{userId:f.merchant.id,branchId:f.link.branchId}}});
 try {assert.equal((await api(f.merchant,'/notifications')).body.items.some(n=>n.id===merchantNotice.id),false);assert.equal((await api(f.merchant,`/notifications/${merchantNotice.id}/read`,'POST',{})).status,404);} finally {await db.branchMembership.create({data:{userId:f.merchant.id,branchId:f.link.branchId}});}
 for(const [actor,notice] of [[f.riderUser,riderNotice],[f.buyer,buyerNotice]]) {
  await db.user.update({where:{id:actor.id},data:{role:'SUPPORT'}});
  try {assert.equal((await api(actor,'/notifications')).body.items.some(n=>n.id===notice.id),false);assert.equal((await api(actor,`/notifications/${notice.id}/read`,'POST',{})).status,404);} finally {await db.user.update({where:{id:actor.id},data:{role:actor.role}});}
 }
 await db.chatNotice.update({where:{id:merchantNotice.id},data:{createdAt:new Date(Date.now()-25*3600000)}});
 assert.equal((await api(f.merchant,'/notifications')).body.items.some(n=>n.id===merchantNotice.id),false);assert.equal((await api(f.merchant,`/notifications/${merchantNotice.id}/read`,'POST',{})).status,404);
 assert.equal(await db.sandboxCustodyEvent.count({where:{orderId:f.orderId}}),1);
}));
it('custody notices remain independently default-off and do not backfill on replay or emit for rejected commands',async()=>withCustodyNotices(async()=>{
 process.env.CHAT_SANDBOX_ENABLED='false';const f=await custodyFixture(),key=randomUUID(),command=declarationBody(f);
 assert.equal((await api(f.merchant,custodyPath(f),'POST',{...command,expectedVendorVersion:command.expectedVendorVersion+1})).status,409);assert.equal((await custodyNotices(f.orderId)).length,0);
 const declared=await api(f.merchant,custodyPath(f),'POST',command,key);assert.equal(declared.status,201);
 process.env.CHAT_SANDBOX_ENABLED='true';assert.deepEqual((await api(f.merchant,custodyPath(f),'POST',command,key)).body,declared.body);assert.equal((await custodyNotices(f.orderId)).length,0);
 process.env.CHAT_SANDBOX_ENABLED='false';const ackBody=await ackCommand(f),ackKey=randomUUID(),ack=await api(f.riderUser,ackPath(f),'POST',ackBody,ackKey);assert.equal(ack.status,201);
 process.env.CHAT_SANDBOX_ENABLED='true';assert.deepEqual((await api(f.riderUser,ackPath(f),'POST',ackBody,ackKey)).body,ack.body);assert.equal((await custodyNotices(f.orderId)).length,0);
 assert.equal(await db.sandboxCustodyEvent.count({where:{orderId:f.orderId}}),2);
}));
it('custody notices survive a committed uncertain503 once and exact retry never repeats the event fan-out',async()=>withCustodyNotices(async()=>{
 const {CustodyDeclarations}=await import('../dist/finance/custody-declarations.js'),{PickupAcknowledgements}=await import('../dist/finance/pickup-acknowledgements.js'),f=await custodyFixture(),recipients=await custodyNoticeRecipients(f);
 for(const [index,kind] of ['declaration','acknowledgement'].entries()) {
  const actor=index===0?f.merchant:f.riderUser,path=index===0?custodyPath(f):ackPath(f),command=index===0?declarationBody(f):await ackCommand(f),key=randomUUID(),mutations=app.get(index===0?CustodyDeclarations:PickupAcknowledgements).mutations,original=mutations.run;
  mutations.run=async function(...args){const result=await original.apply(this,args);process.env.FINANCE_SANDBOX_WRITES_ENABLED='false';return result;};
  try {const uncertain=await api(actor,path,'POST',command,key);assert.equal(uncertain.status,503);assert.equal(uncertain.body.id,undefined);} finally {mutations.run=original;process.env.FINANCE_SANDBOX_WRITES_ENABLED='true';}
  const notices=await custodyNotices(f.orderId);assert.equal(notices.length,(index+1)*recipients.length);assert.equal(await db.sandboxCustodyEvent.count({where:{orderId:f.orderId}}),index+1);
  const receipt=await db.mutationReceipt.findUniqueOrThrow({where:{actorId_key:{actorId:actor.id,key}}}),retry=await api(actor,path,'POST',command,key);assert.equal(retry.status,201);assert.deepEqual(retry.body,receipt.result);assert.deepEqual(await custodyNotices(f.orderId),notices);
 }
}));

const custodyTargetsPath='/rider/custody-history-targets';
async function withHistoryDiscovery(work) {
 const previous=process.env.SANDBOX_CUSTODY_DECLARATIONS_ENABLED;process.env.SANDBOX_CUSTODY_DECLARATIONS_ENABLED='true';
 try{return await withPickupAck(work);}finally{if(previous===undefined)delete process.env.SANDBOX_CUSTODY_DECLARATIONS_ENABLED;else process.env.SANDBOX_CUSTODY_DECLARATIONS_ENABLED=previous;}
}
it('custody discovery lists only recorded original-Rider branches after declaration-only assignment closure without enabling an action',async()=>withHistoryDiscovery(async()=>{
 const f=await custodyFixture();assert.deepEqual((await api(f.riderUser,custodyTargetsPath)).body.items,[]);
 await db.sandboxCustodyEvent.create({data:f.data});await db.dispatchAssignment.update({where:{id:f.data.assignmentId},data:{active:false}});
 const writes=process.env.FINANCE_SANDBOX_WRITES_ENABLED;process.env.FINANCE_SANDBOX_WRITES_ENABLED='false';
 const before=await Promise.all([db.sandboxCustodyEvent.count(),db.mutationReceipt.count(),db.sandboxFundingTransfer.count(),db.sandboxFinancialJournal.count()]);
 try {
  for(const status of ['ACTIVE','INACTIVE','SUSPENDED']) {
   await db.rider.update({where:{id:f.riderId},data:{status,online:false}});const response=await api(f.riderUser,custodyTargetsPath);assert.equal(response.status,200,JSON.stringify(response.body));
   assert.deepEqual(response.body,{protocolVersion:1,isSandbox:true,historyOnly:true,items:[{vendorOrderId:f.link.vendorOrderId,merchantName:'Synthetic vendor'+branches.findIndex(b=>b.id===f.link.branchId),branchLabel:branches.find(b=>b.id===f.link.branchId).label,isSandbox:true}],nextBefore:null,paymentInstructions:false,acknowledgementEnabled:false,realCustodyEnabled:false,financialMovement:false,providerRequestSent:false});
   assert.equal((await api(f.riderUser,historyPath(f))).body.custody.phase,'DECLARED');
  }
  const activeFunding=await api(f.riderUser,'/finance/rider/arrangements');assert.equal(activeFunding.status,200);assert.equal(activeFunding.body.items.length,0);
 } finally {process.env.FINANCE_SANDBOX_WRITES_ENABLED=writes;}
 assert.deepEqual(await Promise.all([db.sandboxCustodyEvent.count(),db.mutationReceipt.count(),db.sandboxFundingTransfer.count(),db.sandboxFinancialJournal.count()]),before);
 for(const actor of [f.buyer,f.merchant,admin])assert.equal((await api(actor,custodyTargetsPath)).status,403);
 assert.equal((await api(null,custodyTargetsPath)).status,401);assert.equal((await api(f.riderUser,custodyTargetsPath,'POST',{})).status,404);
}));
it('custody discovery paginates all thirty genuine picked branches with scoped cursors and no funding, route or provider side effects',{timeout:120000},async()=>withHistoryDiscovery(async()=>{
 const f=await custodyFixture(true,'CUSTOMER_DIRECT',{vendors:30}),funded=new Set([f.link.vendorOrderId]),recorded=[];
 for(let index=0;index<30;index++) {
  const route=await db.dispatchRoute.findUniqueOrThrow({where:{id:f.data.routeId}}),vendor=route.plan.stops[0].vendorOrderId,child=f.fundingConsents.find(c=>c.vendorOrderId===vendor);assert.ok(child);
  if(!funded.has(vendor)){await f.fundBranch(child);funded.add(vendor);}
  const target={...f,link:child},read=await api(f.merchant,custodyPath(target));assert.equal(read.status,200);assert.equal(read.body.canDeclareHint,true,JSON.stringify(read.body.holds));
  const declaration=await api(f.merchant,custodyPath(target),'POST',{protocolVersion:1,expectedVendorVersion:read.body.snapshot.vendorOrderVersion,expectedRouteVersion:read.body.snapshot.routeVersion,confirm:true});assert.equal(declaration.status,201,JSON.stringify(declaration.body));
  assert.equal((await api(f.riderUser,ackPath(target),'POST',await ackCommand(target))).status,201);recorded.push(vendor);
 }
 assert.equal(recorded.length,30);assert.equal(new Set(recorded).size,30);
 const delivery=await readOwnedDeliveryFacts(db,f.orderId);assert.equal(delivery.binding.vendorOrderIds.length,30);
 assert.equal(delivery.pickupCoverage.pickups.length,30);assert.equal(delivery.pickupCoverage.allPickupsAcknowledged,true);
 assert.deepEqual(delivery.pickupCoverage.pickups.map(p=>p.vendorOrderId).sort(),[...recorded].sort());
 assert.equal(delivery.current.masterStatus,'OUT_FOR_DELIVERY');assert.equal(delivery.current.nextPlannedDropoffMatches,true);
 assert.equal(delivery.statementStorageEnabled,false);assert.equal(delivery.statementHistoryLoaded,false);

 const before={events:await db.sandboxCustodyEvent.count(),receipts:await db.mutationReceipt.count(),money:await db.sandboxFundingTransfer.count(),route:await db.dispatchRoute.findUniqueOrThrow({where:{id:f.data.routeId}})},provider=app.get(RoadRouting).provider,original=provider.matrix;let calls=0;
 provider.matrix=async()=>{calls++;throw Error('Discovery cannot request roads');};
 try {
  const first=await api(f.riderUser,custodyTargetsPath);assert.equal(first.status,200);assert.equal(first.body.items.length,20);assert.equal(first.body.nextBefore,first.body.items[19].vendorOrderId);
  const second=await api(f.riderUser,custodyTargetsPath+'?before='+first.body.nextBefore);assert.equal(second.status,200);assert.equal(second.body.items.length,10);assert.equal(second.body.nextBefore,null);
  assert.deepEqual([...first.body.items,...second.body.items].map(r=>r.vendorOrderId),recorded.toReversed());
  assert.equal((await api(f.riderUser,custodyTargetsPath+'?before=foreign')).status,404);
  for(const row of [...first.body.items,...second.body.items])assert.deepEqual(Object.keys(row).sort(),['vendorOrderId','merchantName','branchLabel','isSandbox'].sort());
  const cached=await fetch(base+'/api'+custodyTargetsPath,{headers:{Authorization:`Bearer ${tokens.get(f.riderUser.id)}`}});assert.equal(cached.headers.get('cache-control'),'no-store');assert.equal(cached.status,200);await cached.json();assert.equal(calls,0);
 } finally {provider.matrix=original;}
 assert.deepEqual({events:await db.sandboxCustodyEvent.count(),receipts:await db.mutationReceipt.count(),money:await db.sandboxFundingTransfer.count(),route:await db.dispatchRoute.findUniqueOrThrow({where:{id:f.data.routeId}})},before);
 await withDeliveryStatements(async()=>{
  const declared=await api(f.riderUser,deliveryWritePath(f,'RIDER'),'POST',await deliveryCommand(f,f.riderUser,'RIDER'));assert.equal(declared.status,201,JSON.stringify(declared.body));
  const statement=await db.sandboxDeliveryDeclaration.findUniqueOrThrow({where:{id:declared.body.id}});assert.equal(statement.pickups.length,30);assert.deepEqual(statement.pickups,delivery.pickupCoverage.pickups);
  const acknowledged=await api(f.buyer,deliveryWritePath(f,'CUSTOMER'),'POST',await deliveryCommand(f,f.buyer,'CUSTOMER'));assert.equal(acknowledged.status,201,JSON.stringify(acknowledged.body));
  assert.equal((await api(f.buyer,deliveryReadPath(f,'CUSTOMER'))).body.phase,'ACKNOWLEDGED');
 });
 assert.equal((await db.order.findUniqueOrThrow({where:{id:f.orderId}})).status,'OUT_FOR_DELIVERY');
 assert.deepEqual(await db.dispatchRoute.findUniqueOrThrow({where:{id:f.data.routeId}}),before.route);assert.equal(await db.sandboxFundingTransfer.count(),before.money); await withDeliveryCompletion(async()=>{const completed=await api(f.buyer,completionPath(f),'POST',await completionCommand(f));assert.equal(completed.status,201,JSON.stringify(completed.body));});
 assert.equal((await db.order.findUniqueOrThrow({where:{id:f.orderId}})).status,'DELIVERED');assert.equal(await db.vendorOrder.count({where:{orderId:f.orderId,status:'DELIVERED'}}),30);assert.equal(await db.sandboxCustodyEvent.count({where:{orderId:f.orderId}}),60);assert.equal(await db.sandboxFundingTransfer.count(),before.money);
}));
it('custody discovery rejects foreign cursors, query aliases, disabled history and ordinary/public or production contexts',async()=>withHistoryDiscovery(async()=>{
 const {f}=await declaredPickup(),other=await custodyFixture();await db.sandboxCustodyEvent.create({data:other.data});
 assert.equal((await api(f.riderUser,custodyTargetsPath+'?before='+other.link.vendorOrderId)).status,404);
 for(const query of ['?limit=100','?before=','?before[]=x','?before=x&before=y','?vendorOrderId='+other.link.vendorOrderId])assert.equal((await api(f.riderUser,custodyTargetsPath+query)).status,400);
 for(const [key,value] of [['SANDBOX_CUSTODY_HISTORY_ENABLED','false'],['FINANCE_SANDBOX_ENABLED','false'],['NODE_ENV','production'],['DATABASE_URL',saved.DATABASE_URL],['DATABASE_URL',process.env.TEST_DATABASE_URL]]) {
  const previous=process.env[key];process.env[key]=value;try{const response=await api(f.riderUser,custodyTargetsPath);assert.equal(response.status,503);assert.equal(response.body.items,undefined);}finally{process.env[key]=previous;}
 }
 assert.equal((await api(f.riderUser,custodyTargetsPath)).body.items.length,1);assert.equal((await api(other.riderUser,custodyTargetsPath)).body.items.length,1);
}));
it('custody discovery binds current reader authority to its final single query and closes a changed history gate before publishing labels',async()=>withHistoryDiscovery(async()=>{
 const {f}=await declaredPickup(),service=app.get(PrismaService),original=service.$queryRaw;let armed=true;
 service.$queryRaw=async function(...args){if(armed){armed=false;await db.user.update({where:{id:f.riderUser.id},data:{role:'SUPPORT'}});}return original.apply(this,args);};
 try {const response=await api(f.riderUser,custodyTargetsPath);assert.equal(response.status,404);assert.equal(response.body.items,undefined);}finally{service.$queryRaw=original;await db.user.update({where:{id:f.riderUser.id},data:{role:'RIDER'}});}
 service.$queryRaw=async function(...args){const result=await original.apply(this,args);process.env.SANDBOX_CUSTODY_HISTORY_ENABLED='false';return result;};
 try {const response=await api(f.riderUser,custodyTargetsPath);assert.equal(response.status,503);assert.equal(response.body.items,undefined);}finally{service.$queryRaw=original;process.env.SANDBOX_CUSTODY_HISTORY_ENABLED='true';}
 assert.equal((await api(f.riderUser,custodyTargetsPath)).body.items.length,1);
}));

it('bulk truncation cannot erase owned custody or canonical financial evidence even through CASCADE',async()=>{
 const {f,data}=await declaredPickup();await db.sandboxCustodyEvent.create({data});
 const counts=()=>Promise.all([db.sandboxCustodyEvent.count(),db.sandboxFundingTransfer.count(),db.sandboxFundingConfirmation.count(),db.sandboxFinancialJournal.count(),db.sandboxFinancialLine.count()]);
 const before=await counts();assert.ok(before[0]>=2&&before[1]>0);
 for(const sql of ['TRUNCATE TABLE "SandboxCustodyEvent"','TRUNCATE TABLE "SandboxFundingTransfer" CASCADE','TRUNCATE TABLE "Order" CASCADE']){
  const rollback=new Error('Rollback-only owned truncation probe');let truncated=false,rejection;
  try{await db.$transaction(async tx=>{
   const [scope]=await tx.$queryRaw`SELECT sandbox_custody_owned_schema() AS owned`;assert.equal(scope.owned,true);
   await tx.$executeRawUnsafe(sql);truncated=true;throw rollback;
  });}catch(e){if(e!==rollback)rejection=e;}
  assert.deepEqual(await counts(),before,'The probe must never durably erase fixture evidence');
  assert.equal(truncated,false,'Bulk truncation bypassed append-only row protection');
  assert.equal(rejection?.meta?.code,'P0001');assert.match(rejection.message,/Bulk truncation of protected sandbox table/);
 }
});

const protectedSandboxTables=['SandboxFundingIntent','SandboxFundingConsent','SandboxFundingTransfer','SandboxFinancialJournal','SandboxFinancialLine','SandboxFundingClaim','SandboxFundingClaimEvent','SandboxFundingAcknowledgement','SandboxFundingConfirmation','SandboxFundingInstruction','SandboxFundingInstructionEvent','SandboxFundingExecutionAttempt','SandboxFundingOutgoingObservation','SandboxFundingOutgoingConflict','SandboxFundingBeneficiaryAcknowledgement','SandboxFinanceMutationFence','SandboxFundingOutgoingReceipt','SandboxFinanceReviewEvent','SandboxCustodyEvent','SandboxDeliveryDeclaration','SandboxDeliveryAcknowledgement','SandboxDeliveryCompletion','SandboxReturnPolicy','SandboxCancellationRelease','SandboxReturnCase','SandboxReturnEvent','SandboxSettlement','SandboxSettlementLine','SandboxSettlementEvent'];
it('bulk truncation guards protect all twenty-six evidence/control tables including empty tables without a cleanup exception',async()=>{
 const counts=()=>Promise.all(protectedSandboxTables.map(name=>db[name[0].toLowerCase()+name.slice(1)].count())),before=await counts();
 for(const name of protectedSandboxTables){
  assert.match(name,/^Sandbox[A-Za-z]+$/);const rollback=new Error('Rollback-only known owned-table probe');
  await assert.rejects(db.$transaction(async tx=>{
   const [scope]=await tx.$queryRaw`SELECT sandbox_custody_owned_schema() AS owned`;assert.equal(scope.owned,true);
   await tx.$executeRawUnsafe(`TRUNCATE TABLE "${name}" CASCADE`);throw rollback;
  }),e=>e!==rollback&&e.meta?.code==='P0001'&&e.message.includes('Bulk truncation of protected sandbox table'));
 }
 assert.deepEqual(await counts(),before);
});
it('bulk truncation guards are enabled on every protected table in both ordinary public schemas and the owned fixture',async()=>{
 const check=async(client,expectedSchema)=>{
  const [scope]=await client.$queryRaw`SELECT current_schema() AS schema`;assert.equal(scope.schema,expectedSchema);
  const rows=await client.$queryRaw`SELECT c.relname AS name,t.tgenabled AS enabled,p.prosecdef AS elevated FROM pg_trigger t
   JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_proc p ON p.oid=t.tgfoid
   WHERE n.nspname=current_schema() AND p.pronamespace=n.oid AND t.tgname='sandbox_bulk_truncate_guard' AND p.proname='sandbox_bulk_truncate_guard' AND NOT t.tgisinternal`;
  assert.deepEqual(rows.map(r=>r.name).sort(),[...protectedSandboxTables].sort());assert.ok(rows.every(r=>r.enabled==='O'&&r.elevated===false));
 };
 await check(db,lab.schema);
 for(const url of [saved.DATABASE_URL,process.env.TEST_DATABASE_URL]){
  const target=new URL(url);assert.ok(['localhost','127.0.0.1'].includes(target.hostname));const publicDb=new PrismaClient({datasourceUrl:url});
  try{await check(publicDb,'public');}finally{await publicDb.$disconnect();}
 }
});


it('native delivery facts use one owned snapshot with explicit incomplete pickup coverage and no write authority',async()=>{
 const {f}=await declaredPickup(),before={events:await db.sandboxCustodyEvent.count(),route:await db.dispatchRoute.findUniqueOrThrow({where:{id:f.data.routeId}}),money:await db.sandboxFundingTransfer.count()};
 let queries=0;const tx={$queryRaw:async(...args)=>{queries++;return db.$queryRaw(...args);}};
 const read=await readOwnedDeliveryFacts(tx,f.orderId);assert.equal(queries,1);assert.equal(read.binding.orderId,f.orderId);
 assert.equal(read.binding.customerId,f.buyer.id);assert.equal(read.binding.riderUserId,f.riderUser.id);
 assert.deepEqual(read.binding.vendorOrderIds,[f.link.vendorOrderId]);assert.equal(read.vendors[0].events.length,1);
 assert.equal(read.pickupCoverage.allPickupsAcknowledged,false);assert.equal(read.pickupCoverage.pickups.length,0);
 assert.equal(read.current.allVendorsPickedUp,false);assert.equal(read.current.nextPlannedDropoffMatches,false);
 for(const key of ['statementHistoryLoaded','statementStorageEnabled','deliveryWriteEnabled','orderCompletionEnabled','financialMovement','providerRequestSent','physicalDeliveryVerified','realDeliveryEnabled'])assert.equal(read[key],false,key);
 assert.equal(read.internalOnly,true);assert.ok(Object.isFrozen(read)&&Object.isFrozen(read.vendors[0].events[0].binding));
 assert.throws(()=>read.binding.vendorOrderIds.push('foreign'),TypeError);assert.throws(()=>{read.vendors[0].events[0].actorId='foreign';},TypeError);
 assert.match(read.snapshotAt,/^\d{4}-\d{2}-\d{2}T.*\.\d{3}Z$/);
 assert.deepEqual({events:await db.sandboxCustodyEvent.count(),route:await db.dispatchRoute.findUniqueOrThrow({where:{id:f.data.routeId}}),money:await db.sandboxFundingTransfer.count()},before);
});
it('native delivery facts retain exact original independently acknowledged coverage after late whole-master cancellation',async()=>{
 const {f,data}=await declaredPickup(),ack=await db.sandboxCustodyEvent.create({data}),before=await readOwnedDeliveryFacts(db,f.orderId);
 assert.equal(before.pickupCoverage.allPickupsAcknowledged,true);assert.equal(before.pickupCoverage.pickups.length,1);
 assert.deepEqual(before.pickupCoverage.pickups[0],{vendorOrderId:f.link.vendorOrderId,acknowledgementId:ack.id,acknowledgedAt:ack.occurredAt.toISOString()});
 assert.equal(before.current.masterStatus,'OUT_FOR_DELIVERY');assert.equal(before.current.allVendorsPickedUp,true);assert.equal(before.current.nextPlannedDropoffMatches,true);
 assert.equal((await api(f.buyer,`/orders/${f.orderId}/cancellation-requests`,'POST',{reason:'Synthetic native delivery history remains independent from cancellation'})).status,201);
 const after=await readOwnedDeliveryFacts(db,f.orderId);assert.deepEqual(after.binding,before.binding);assert.deepEqual(after.vendors,before.vendors);
 assert.deepEqual(after.pickupCoverage,before.pickupCoverage);assert.equal(after.current.wholeCancellationRequested,true);assert.equal(after.current.routeFrozen,true);
 assert.equal(after.orderCompletionEnabled,false);assert.equal(after.financialMovement,false);
});
it('native delivery facts require configured owned scope, live nonce and exact native master before returning internal identities',async()=>{
 const {f}=await declaredPickup();
 for(const [key,value]of [['DATABASE_URL',saved.DATABASE_URL],['NODE_ENV','production'],['FINANCE_SANDBOX_ENABLED','false']]){
  const previous=process.env[key];process.env[key]=value;let queries=0;
  try{await assert.rejects(readOwnedDeliveryFacts({$queryRaw:async()=>{queries++;throw Error('Closed gate must not read');}},f.orderId),e=>e.getStatus?.()===503);assert.equal(queries,0);}finally{process.env[key]=previous;}
 }
 for(const id of ['',f.orderId+' ','x'.repeat(129)])await assert.rejects(readOwnedDeliveryFacts(db,id),RangeError);
 await assert.rejects(readOwnedDeliveryFacts(db,'foreign'),RangeError);
 const publicDb=new PrismaClient({datasourceUrl:saved.DATABASE_URL});try{await assert.rejects(readOwnedDeliveryFacts(publicDb,f.orderId),e=>e.getStatus?.()===503);}finally{await publicDb.$disconnect();}
 const nonce=(await db.$queryRaw`SELECT obj_description(oid,'pg_namespace') AS nonce FROM pg_namespace WHERE nspname=current_schema()`)[0].nonce;assert.match(nonce,/^tayarak-owned-finance-lab:[a-f0-9]{64}$/);
 try{await db.$executeRawUnsafe(`COMMENT ON SCHEMA "${lab.schema}" IS NULL`);await assert.rejects(readOwnedDeliveryFacts(db,f.orderId),e=>e.getStatus?.()===503);}finally{await db.$executeRawUnsafe(`COMMENT ON SCHEMA "${lab.schema}" IS '${nonce}'`);}
 assert.equal((await readOwnedDeliveryFacts(db,f.orderId)).binding.orderId,f.orderId);
});
it('native delivery facts withhold an in-flight snapshot after configured authority closes',async()=>{
 const {f}=await declaredPickup(),previous=process.env.FINANCE_SANDBOX_ENABLED;let queries=0;
 const tx={$queryRaw:async(...args)=>{queries++;const rows=await db.$queryRaw(...args);process.env.FINANCE_SANDBOX_ENABLED='false';return rows;}};
 try{await assert.rejects(readOwnedDeliveryFacts(tx,f.orderId),e=>e.getStatus?.()===503);assert.equal(queries,1);}finally{process.env.FINANCE_SANDBOX_ENABLED=previous;}
 assert.equal((await readOwnedDeliveryFacts(db,f.orderId)).binding.orderId,f.orderId);
});
it('native delivery facts reject absence of genuine original Rider acceptance without inferring it from assignment',async()=>{
 const {f}=await declaredPickup(),rollback=new Error('Rollback-only native acceptance removal');
 await assert.rejects(db.$transaction(async tx=>{
  const job=await tx.dispatchJob.findUniqueOrThrow({where:{orderId:f.orderId}});
  const removed=await tx.dispatchEvent.deleteMany({where:{jobId:job.id,action:'RIDER_ACCEPTED_ASSIGNMENT'}});assert.ok(removed.count>0);
  await assert.rejects(readOwnedDeliveryFacts(tx,f.orderId),RangeError);throw rollback;
 }),e=>e===rollback);
 assert.equal((await readOwnedDeliveryFacts(db,f.orderId)).binding.orderId,f.orderId);
});

it('native delivery facts retain every branch of a four-vendor master after only its first acknowledged pickup',async()=>withHistoryDiscovery(async()=>{
 const f=await custodyFixture(true,'CUSTOMER_DIRECT',{vendors:4}),before=await readOwnedDeliveryFacts(db,f.orderId);
 assert.equal(before.binding.vendorOrderIds.length,4);assert.equal(before.vendors.length,4);assert.equal(before.pickupCoverage.pickups.length,0);
 const read=await api(f.merchant,custodyPath(f));assert.equal(read.status,200);assert.equal(read.body.canDeclareHint,true);
 assert.equal((await api(f.merchant,custodyPath(f),'POST',{protocolVersion:1,expectedVendorVersion:read.body.snapshot.vendorOrderVersion,expectedRouteVersion:read.body.snapshot.routeVersion,confirm:true})).status,201);
 assert.equal((await api(f.riderUser,ackPath(f),'POST',await ackCommand(f))).status,201);
 const after=await readOwnedDeliveryFacts(db,f.orderId);assert.deepEqual(after.binding,before.binding);
 assert.equal(after.vendors.length,4);assert.equal(after.pickupCoverage.pickups.length,1);assert.equal(after.pickupCoverage.pickups[0].vendorOrderId,f.link.vendorOrderId);
 assert.equal(after.pickupCoverage.allPickupsAcknowledged,false);assert.equal(after.current.allVendorsPickedUp,false);
 assert.equal(after.current.masterStatus,'PICKING_UP');assert.equal(after.current.nextPlannedDropoffMatches,false);
 assert.equal(after.deliveryWriteEnabled,false);assert.equal(after.orderCompletionEnabled,false);
 const rider=await db.rider.findUniqueOrThrow({where:{id:f.riderId}});await assert.rejects(db.sandboxDeliveryDeclaration.create({data:{...deliveryData(f,after),riderOperationVersion:rider.operationVersion}}));
 assert.equal(await db.sandboxDeliveryDeclaration.count({where:{orderId:f.orderId}}),0);
}));


function deliveryData(f,facts){return {id:randomUUID(),protocolVersion:1,version:1,kind:'RIDER_DELIVERY_DECLARED',
 orderId:f.orderId,customerId:facts.binding.customerId,riderId:facts.binding.riderId,riderUserId:facts.binding.riderUserId,
 assignmentId:facts.binding.assignmentId,assignmentAcceptedAt:new Date(facts.binding.acceptedAt),routeId:facts.binding.routeId,
 orderVersion:facts.current.orderVersion,routeVersion:facts.current.routeVersion,
 actorId:f.riderUser.id,actorRole:'RIDER',pickups:structuredClone(facts.pickupCoverage.pickups)};}
async function deliveryFixture(mode='CUSTOMER_DIRECT',options={}){const {f,data}=await declaredPickup(mode,options);await db.sandboxCustodyEvent.create({data});
 const facts=await readOwnedDeliveryFacts(db,f.orderId),rider=await db.rider.findUniqueOrThrow({where:{id:f.riderId}});
 return {f,facts,data:{...deliveryData(f,facts),riderOperationVersion:rider.operationVersion}};}
it('owned delivery storage records only an immutable transaction-stamped Rider statement without completion or financial effects',async()=>{
 const {f,data}=await deliveryFixture(),before={order:await db.order.findUniqueOrThrow({where:{id:f.orderId}}),route:await db.dispatchRoute.findUniqueOrThrow({where:{id:data.routeId}}),
  transfers:await db.sandboxFundingTransfer.count(),journals:await db.sandboxFinancialJournal.count(),receipts:await db.mutationReceipt.count(),audits:await db.auditLog.count()};
 const {row,clock}=await db.$transaction(async tx=>{const [clock]=await tx.$queryRaw`SELECT transaction_timestamp()::timestamptz(3) AS now,txid_current() AS id`;return {row:await tx.sandboxDeliveryDeclaration.create({data}),clock};});
 assert.equal(row.kind,'RIDER_DELIVERY_DECLARED');assert.equal(row.version,1);assert.equal(row.occurredAt.toISOString(),clock.now.toISOString());assert.equal(row.createdTransactionId,clock.id);
 assert.deepEqual(row.pickups,data.pickups);const after=await db.order.findUniqueOrThrow({where:{id:f.orderId}});
 assert.deepEqual({...after,version:before.order.version,updatedAt:before.order.updatedAt},before.order);assert.equal(after.version,before.order.version+1);assert.equal(after.updatedAt.toISOString(),clock.now.toISOString());
 assert.deepEqual(await db.dispatchRoute.findUniqueOrThrow({where:{id:data.routeId}}),before.route);assert.equal((await db.rider.findUniqueOrThrow({where:{id:f.riderId}})).operationVersion,data.riderOperationVersion+1);
 assert.equal(await db.sandboxFundingTransfer.count(),before.transfers);assert.equal(await db.sandboxFinancialJournal.count(),before.journals);assert.equal(await db.mutationReceipt.count(),before.receipts);
 assert.equal(await db.auditLog.count(),before.audits+1);const audit=await db.auditLog.findUniqueOrThrow({where:{id:'delivery-declaration:'+row.id}});assert.equal(audit.action,'SANDBOX_RIDER_DELIVERY_DECLARED');assert.equal(audit.actorId,f.riderUser.id);
 await assert.rejects(readOwnedDeliveryFacts(db,f.orderId),/Recorded delivery declaration requires/);
});
it('owned delivery storage rejects forged binding, coverage, actor, clock and customer acknowledgement without consuming state',async()=>{
 const {f,data}=await deliveryFixture(),before={order:await db.order.findUniqueOrThrow({where:{id:f.orderId}}),rider:await db.rider.findUniqueOrThrow({where:{id:f.riderId}}),audit:await db.auditLog.count()};
 for(const change of [{customerId:f.riderUser.id},{actorId:f.buyer.id,actorRole:'CUSTOMER',kind:'CUSTOMER_DELIVERY_ACKNOWLEDGED',version:2},
  {protocolVersion:2},{orderVersion:data.orderVersion+1},{routeVersion:data.routeVersion+1},{riderOperationVersion:data.riderOperationVersion+1},
  {assignmentAcceptedAt:new Date(0)},{routeId:'foreign'},{pickups:[]},{pickups:[...data.pickups,...data.pickups]},
  {pickups:[{...data.pickups[0],acknowledgementId:'foreign'}]},{pickups:[{...data.pickups[0],acknowledgedAt:new Date(0).toISOString()}]},
  {pickups:[{...data.pickups[0],extra:true}]},{occurredAt:new Date(0)},{createdTransactionId:0n}]){
  await assert.rejects(db.sandboxDeliveryDeclaration.create({data:{...data,id:randomUUID(),...change}}));
 }
 assert.equal(await db.sandboxDeliveryDeclaration.count({where:{orderId:f.orderId}}),0);assert.deepEqual(await db.order.findUniqueOrThrow({where:{id:f.orderId}}),before.order);
 assert.deepEqual(await db.rider.findUniqueOrThrow({where:{id:f.riderId}}),before.rider);assert.equal(await db.auditLog.count(),before.audit);
});
it('owned delivery storage serializes two stale declarations into one original statement and one technical tick',async()=>{
 const {f,data}=await deliveryFixture(),results=await Promise.allSettled([db.sandboxDeliveryDeclaration.create({data}),db.sandboxDeliveryDeclaration.create({data:{...data,id:randomUUID()}})]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(results.filter(r=>r.status==='rejected').length,1);
 assert.equal(await db.sandboxDeliveryDeclaration.count({where:{orderId:f.orderId}}),1);assert.equal((await db.order.findUniqueOrThrow({where:{id:f.orderId}})).version,data.orderVersion+1);
 assert.equal((await db.rider.findUniqueOrThrow({where:{id:f.riderId}})).operationVersion,data.riderOperationVersion+1);
});
it('owned delivery storage preserves full cancellation and rejects UPDATE DELETE and rollback-only bulk erasure',async()=>{
 const {f,data}=await deliveryFixture(),row=await db.sandboxDeliveryDeclaration.create({data});
 await assert.rejects(db.sandboxDeliveryDeclaration.update({where:{id:row.id},data:{pickups:[]}}));await assert.rejects(db.sandboxDeliveryDeclaration.delete({where:{id:row.id}}));
 const rollback=new Error('Rollback-only owned declaration truncation probe');await assert.rejects(db.$transaction(async tx=>{
  assert.equal((await tx.$queryRaw`SELECT sandbox_custody_owned_schema() AS owned`)[0].owned,true);
  await tx.$executeRawUnsafe('TRUNCATE TABLE "SandboxDeliveryDeclaration" CASCADE');throw rollback;
 }),e=>e!==rollback&&e.meta?.code==='P0001');
 const cancelled=await api(f.buyer,`/orders/${f.orderId}/cancellation-requests`,'POST',{reason:'Synthetic cancellation after Rider delivery statement'});assert.equal(cancelled.status,201);
 assert.deepEqual(await db.sandboxDeliveryDeclaration.findUniqueOrThrow({where:{id:row.id}}),row);assert.equal((await db.dispatchRoute.findUniqueOrThrow({where:{id:data.routeId}})).isFrozen,true);
 assert.equal((await db.order.findUniqueOrThrow({where:{id:f.orderId}})).status,'CANCELLATION_REQUESTED');assert.equal(await db.sandboxCustodyEvent.count({where:{orderId:f.orderId}}),2);
});
it('owned delivery storage holds current cancellation and revoked original Rider eligibility before recording a statement',async()=>{
 for(const change of ['cancel','role','inactive-user','suspended']){
  const {f,data}=await deliveryFixture();
  if(change==='cancel')assert.equal((await api(f.buyer,`/orders/${f.orderId}/cancellation-requests`,'POST',{reason:'Synthetic cancellation before delivery statement'})).status,201);
  if(change==='role')await db.user.update({where:{id:f.riderUser.id},data:{role:'SUPPORT'}});
  if(change==='inactive-user')await db.user.update({where:{id:f.riderUser.id},data:{isActive:false}});
  if(change==='suspended')await db.rider.update({where:{id:f.riderId},data:{status:'SUSPENDED'}});
  await assert.rejects(db.sandboxDeliveryDeclaration.create({data}));assert.equal(await db.sandboxDeliveryDeclaration.count({where:{orderId:f.orderId}}),0);
 }
});

it('owned delivery storage accepts original inactive offline work but rejects changed nonce ownership',async()=>{
 const {f,data}=await deliveryFixture(),nonce=(await db.$queryRaw`SELECT obj_description(oid,'pg_namespace') AS nonce FROM pg_namespace WHERE nspname=current_schema()`)[0].nonce;
 assert.match(nonce,/^tayarak-owned-finance-lab:[a-f0-9]{64}$/);
 try{await db.$executeRawUnsafe(`COMMENT ON SCHEMA "${lab.schema}" IS NULL`);await assert.rejects(db.sandboxDeliveryDeclaration.create({data}));}finally{await db.$executeRawUnsafe(`COMMENT ON SCHEMA "${lab.schema}" IS '${nonce}'`);}
 assert.equal(await db.sandboxDeliveryDeclaration.count({where:{orderId:f.orderId}}),0);
 await db.rider.update({where:{id:f.riderId},data:{status:'INACTIVE',online:false}});
 const rider=await db.rider.findUniqueOrThrow({where:{id:f.riderId}}),row=await db.sandboxDeliveryDeclaration.create({data:{...data,riderOperationVersion:rider.operationVersion}});
 assert.equal(row.riderId,f.riderId);assert.equal((await db.rider.findUniqueOrThrow({where:{id:f.riderId}})).online,false);
});
it('owned delivery storage rolls back the statement and technical fences if its native audit cannot be written',async()=>{
 const {f,data}=await deliveryFixture(),id='delivery-declaration:'+data.id;
 await db.auditLog.create({data:{id,actorId:admin.id,action:'SYNTHETIC_AUDIT_COLLISION',entityKind:'OwnedTest',entityId:data.id,detailJson:{synthetic:true}}});
 const order=await db.order.findUniqueOrThrow({where:{id:f.orderId}}),rider=await db.rider.findUniqueOrThrow({where:{id:f.riderId}});
 await assert.rejects(db.sandboxDeliveryDeclaration.create({data}));assert.equal(await db.sandboxDeliveryDeclaration.count({where:{orderId:f.orderId}}),0);
 assert.deepEqual(await db.order.findUniqueOrThrow({where:{id:f.orderId}}),order);assert.deepEqual(await db.rider.findUniqueOrThrow({where:{id:f.riderId}}),rider);
 await db.auditLog.delete({where:{id}});assert.equal((await db.sandboxDeliveryDeclaration.create({data})).id,data.id);
});
it('owned delivery storage forces a genuinely stale serializable master writer to retry',async()=>{
 const {f,data}=await deliveryFixture();let entered,release;const arrived=new Promise(r=>entered=r),wait=new Promise(r=>release=r);
 const stale=db.$transaction(async tx=>{const old=await tx.order.findUniqueOrThrow({where:{id:f.orderId}});entered();await wait;
  await tx.order.update({where:{id:f.orderId},data:{version:old.version+1}});
 },{isolationLevel:'Serializable',timeout:15000});const checked=assert.rejects(stale,e=>e.code==='P2034'||e.meta?.code==='40001');
 await arrived;try{await db.sandboxDeliveryDeclaration.create({data});}finally{release();}await checked;
 assert.equal(await db.sandboxDeliveryDeclaration.count({where:{orderId:f.orderId}}),1);assert.equal((await db.order.findUniqueOrThrow({where:{id:f.orderId}})).version,data.orderVersion+1);
});
it('owned delivery storage racing whole cancellation preserves every fact without completing or refunding the order',async()=>{
 const {f,data}=await deliveryFixture(),money=await db.sandboxFundingTransfer.count();
 const [declaration,cancel]=await Promise.allSettled([db.sandboxDeliveryDeclaration.create({data}),api(f.buyer,`/orders/${f.orderId}/cancellation-requests`,'POST',{reason:'Synthetic delivery declaration racing cancellation'})]);
 assert.equal(cancel.status,'fulfilled');assert.equal(cancel.value.status,201);assert.equal(await db.sandboxDeliveryDeclaration.count({where:{orderId:f.orderId}}),declaration.status==='fulfilled'?1:0);
 const order=await db.order.findUniqueOrThrow({where:{id:f.orderId}});assert.equal(order.status,'CANCELLATION_REQUESTED');assert.equal((await db.dispatchRoute.findUniqueOrThrow({where:{id:data.routeId}})).isFrozen,true);
 assert.equal(await db.sandboxCustodyEvent.count({where:{orderId:f.orderId}}),2);assert.equal(await db.sandboxFundingTransfer.count(),money);
});
it('public delivery declaration storage rejects both ordinary schemas before supplied foreign identities are inspected',async()=>{
 const {data}=await deliveryFixture();for(const url of [saved.DATABASE_URL,process.env.TEST_DATABASE_URL]){
 const publicDb=new PrismaClient({datasourceUrl:url});try{await assert.rejects(publicDb.sandboxDeliveryDeclaration.create({data}),e=>e.message.includes('P0001')&&e.message.includes('Delivery declaration target must match the owned schema'));assert.equal(await publicDb.sandboxDeliveryDeclaration.count(),0);}finally{await publicDb.$disconnect();}}
});

it('owned delivery storage refuses a qualified public target even when the session search path owns valid native facts',async()=>{
 const {f,data}=await deliveryFixture(),before={order:await db.order.findUniqueOrThrow({where:{id:f.orderId}}),rider:await db.rider.findUniqueOrThrow({where:{id:f.riderId}})},rollback=new Error('Rollback-only qualified target scope probe');
 let inserted=false,rejection;
 try{await db.$transaction(async tx=>{
  assert.equal((await tx.$queryRaw`SELECT sandbox_custody_owned_schema() AS owned`)[0].owned,true);
  await tx.$executeRaw`INSERT INTO public."SandboxDeliveryDeclaration" (id,"protocolVersion",version,kind,"orderId","customerId","riderId","riderUserId","assignmentId","assignmentAcceptedAt","routeId","orderVersion","routeVersion","riderOperationVersion","actorId","actorRole",pickups)
  VALUES (${data.id},1,1,${data.kind},${data.orderId},${data.customerId},${data.riderId},${data.riderUserId},${data.assignmentId},${data.assignmentAcceptedAt},${data.routeId},${data.orderVersion},${data.routeVersion},${data.riderOperationVersion},${data.actorId},${data.actorRole},${JSON.stringify(data.pickups)}::jsonb)`;
  inserted=true;throw rollback;
 });}catch(e){if(e!==rollback)rejection=e;}
 assert.equal(inserted,false,'The rollback-only probe must not reach a successful cross-schema insert');
 assert.deepEqual(await db.order.findUniqueOrThrow({where:{id:f.orderId}}),before.order);assert.deepEqual(await db.rider.findUniqueOrThrow({where:{id:f.riderId}}),before.rider);
 const publicDb=new PrismaClient({datasourceUrl:saved.TEST_DATABASE_URL??process.env.TEST_DATABASE_URL});try{assert.equal(await publicDb.sandboxDeliveryDeclaration.count(),0);}finally{await publicDb.$disconnect();}
 assert.equal(rejection?.meta?.code,'P0001','Reject target schema before foreign-key inspection or native fences');
 assert.match(rejection?.message??'',/Delivery declaration target must match the owned schema/);
});


async function customerDeliveryData(f,declaration){
 const order=await db.order.findUniqueOrThrow({where:{id:f.orderId}}),route=await db.dispatchRoute.findUniqueOrThrow({where:{id:declaration.routeId}}),rider=await db.rider.findUniqueOrThrow({where:{id:f.riderId}});
 return {id:randomUUID(),protocolVersion:1,version:2,kind:'CUSTOMER_DELIVERY_ACKNOWLEDGED',declarationId:declaration.id,orderId:f.orderId,
  actorId:f.buyer.id,actorRole:'CUSTOMER',orderVersion:order.version,routeVersion:route.version,riderOperationVersion:rider.operationVersion};
}
async function customerDeliveryFixture(mode='CUSTOMER_DIRECT',options={}){const {f,facts,data}=await deliveryFixture(mode,options),declaration=await db.sandboxDeliveryDeclaration.create({data});
 return {f,facts,declaration,data:await customerDeliveryData(f,declaration)};}
it('independent customer delivery storage records the original customer acknowledgement with native clock and no completion or money',async()=>{
 const {f,facts,declaration,data}=await customerDeliveryFixture(),before={order:await db.order.findUniqueOrThrow({where:{id:f.orderId}}),route:await db.dispatchRoute.findUniqueOrThrow({where:{id:declaration.routeId}}),transfers:await db.sandboxFundingTransfer.count(),journals:await db.sandboxFinancialJournal.count(),audit:await db.auditLog.count()};
 const {row,clock}=await db.$transaction(async tx=>{const [clock]=await tx.$queryRaw`SELECT transaction_timestamp()::timestamptz(3) AS now,txid_current() AS id`;return {row:await tx.sandboxDeliveryAcknowledgement.create({data}),clock};});
 assert.equal(row.actorId,f.buyer.id);assert.notEqual(row.actorId,declaration.actorId);assert.equal(row.version,2);assert.equal(row.declarationId,declaration.id);
 assert.equal(row.occurredAt.toISOString(),clock.now.toISOString());assert.equal(row.createdTransactionId,clock.id);
 const state=projectSandboxDelivery(facts.binding,facts.vendors,[
  {id:declaration.id,version:1,kind:declaration.kind,actorId:declaration.actorId,actorRole:declaration.actorRole,occurredAt:declaration.occurredAt.toISOString(),declarationId:null,binding:facts.binding,pickups:declaration.pickups},
  {id:row.id,version:2,kind:row.kind,actorId:row.actorId,actorRole:row.actorRole,occurredAt:row.occurredAt.toISOString(),declarationId:declaration.id,binding:facts.binding,pickups:declaration.pickups}]);
 assert.equal(state.phase,'ACKNOWLEDGED');assert.equal(state.orderCompletionEnabled,false);assert.equal(state.physicalDeliveryVerified,false);assert.equal(state.financiallyComplete,false);
 const order=await db.order.findUniqueOrThrow({where:{id:f.orderId}});assert.deepEqual({...order,version:before.order.version,updatedAt:before.order.updatedAt},before.order);assert.equal(order.version,before.order.version+1);
 assert.deepEqual(await db.dispatchRoute.findUniqueOrThrow({where:{id:declaration.routeId}}),before.route);assert.equal(await db.sandboxFundingTransfer.count(),before.transfers);assert.equal(await db.sandboxFinancialJournal.count(),before.journals);
 assert.equal(await db.auditLog.count(),before.audit+1);assert.equal((await db.auditLog.findUniqueOrThrow({where:{id:'delivery-ack:'+row.id}})).actorId,f.buyer.id);
});
it('independent customer delivery storage refuses Rider self-confirmation foreign customer declaration scope and forged clocks',async()=>{
 const {f,declaration,data}=await customerDeliveryFixture(),foreign=await user(),before={order:await db.order.findUniqueOrThrow({where:{id:f.orderId}}),rider:await db.rider.findUniqueOrThrow({where:{id:f.riderId}}),audit:await db.auditLog.count()};
 for(const change of [{actorId:f.riderUser.id,actorRole:'RIDER'},{actorId:f.merchant.id},{actorId:foreign.id},{declarationId:'foreign'},{orderId:'foreign'},
  {protocolVersion:2},{version:1},{kind:'RIDER_DELIVERY_DECLARED'},{orderVersion:data.orderVersion+1},{routeVersion:data.routeVersion+1},{riderOperationVersion:data.riderOperationVersion+1},{occurredAt:new Date(0)},{createdTransactionId:0n}]){
  await assert.rejects(db.sandboxDeliveryAcknowledgement.create({data:{...data,id:randomUUID(),...change}}));
 }
 assert.equal(await db.sandboxDeliveryAcknowledgement.count({where:{orderId:f.orderId}}),0);assert.deepEqual(await db.order.findUniqueOrThrow({where:{id:f.orderId}}),before.order);
 assert.deepEqual(await db.rider.findUniqueOrThrow({where:{id:f.riderId}}),before.rider);assert.equal(await db.auditLog.count(),before.audit);assert.deepEqual(await db.sandboxDeliveryDeclaration.findUniqueOrThrow({where:{id:declaration.id}}),declaration);
});
it('independent customer delivery storage serializes duplicate contenders and preserves immutable acknowledgement after late cancellation',async()=>{
 const {f,declaration,data}=await customerDeliveryFixture(),results=await Promise.allSettled([db.sandboxDeliveryAcknowledgement.create({data}),db.sandboxDeliveryAcknowledgement.create({data:{...data,id:randomUUID()}})]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);const row=results.find(r=>r.status==='fulfilled').value;
 assert.equal(await db.sandboxDeliveryAcknowledgement.count({where:{orderId:f.orderId}}),1);assert.equal((await db.order.findUniqueOrThrow({where:{id:f.orderId}})).version,data.orderVersion+1);
 await assert.rejects(db.sandboxDeliveryAcknowledgement.update({where:{id:row.id},data:{actorId:f.riderUser.id}}));await assert.rejects(db.sandboxDeliveryAcknowledgement.delete({where:{id:row.id}}));
 const rollback=new Error('Rollback-only customer delivery ACK truncation');await assert.rejects(db.$transaction(async tx=>{assert.equal((await tx.$queryRaw`SELECT sandbox_custody_owned_schema() AS owned`)[0].owned,true);await tx.$executeRawUnsafe('TRUNCATE TABLE "SandboxDeliveryAcknowledgement" CASCADE');throw rollback;}),e=>e!==rollback&&e.meta?.code==='P0001');
 assert.equal((await api(f.buyer,`/orders/${f.orderId}/cancellation-requests`,'POST',{reason:'Synthetic late cancellation preserves independent delivery statements'})).status,201);
 assert.deepEqual(await db.sandboxDeliveryAcknowledgement.findUniqueOrThrow({where:{id:row.id}}),row);assert.deepEqual(await db.sandboxDeliveryDeclaration.findUniqueOrThrow({where:{id:declaration.id}}),declaration);
 assert.equal((await db.order.findUniqueOrThrow({where:{id:f.orderId}})).status,'CANCELLATION_REQUESTED');assert.equal((await db.dispatchRoute.findUniqueOrThrow({where:{id:declaration.routeId}})).isFrozen,true);
});
it('independent customer delivery storage holds cancellation and revoked original actor eligibility without changing history',async()=>{
 for(const change of ['cancel','customer-role','customer-inactive','rider-suspended']){
  const {f,declaration,data}=await customerDeliveryFixture();
  if(change==='cancel')assert.equal((await api(f.buyer,`/orders/${f.orderId}/cancellation-requests`,'POST',{reason:'Synthetic cancellation before customer delivery acknowledgement'})).status,201);
  if(change==='customer-role')await db.user.update({where:{id:f.buyer.id},data:{role:'SUPPORT'}});
  if(change==='customer-inactive')await db.user.update({where:{id:f.buyer.id},data:{isActive:false}});
  if(change==='rider-suspended')await db.rider.update({where:{id:f.riderId},data:{status:'SUSPENDED'}});
  await assert.rejects(db.sandboxDeliveryAcknowledgement.create({data}));assert.equal(await db.sandboxDeliveryAcknowledgement.count({where:{orderId:f.orderId}}),0);assert.deepEqual(await db.sandboxDeliveryDeclaration.findUniqueOrThrow({where:{id:declaration.id}}),declaration);
 }
});
it('independent customer delivery storage rolls back native fences when its audit fails',async()=>{
 const {f,data}=await customerDeliveryFixture(),id='delivery-ack:'+data.id;await db.auditLog.create({data:{id,actorId:admin.id,action:'SYNTHETIC_ACK_AUDIT_COLLISION',entityKind:'OwnedTest',entityId:data.id,detailJson:{synthetic:true}}});
 const order=await db.order.findUniqueOrThrow({where:{id:f.orderId}}),rider=await db.rider.findUniqueOrThrow({where:{id:f.riderId}});
 await assert.rejects(db.sandboxDeliveryAcknowledgement.create({data}));assert.equal(await db.sandboxDeliveryAcknowledgement.count({where:{orderId:f.orderId}}),0);
 assert.deepEqual(await db.order.findUniqueOrThrow({where:{id:f.orderId}}),order);assert.deepEqual(await db.rider.findUniqueOrThrow({where:{id:f.riderId}}),rider);
 await db.auditLog.delete({where:{id}});assert.equal((await db.sandboxDeliveryAcknowledgement.create({data})).id,data.id);
});
it('independent customer delivery storage forces a stale serializable native master writer to retry',async()=>{
 const {f,data}=await customerDeliveryFixture();let entered,release;const arrived=new Promise(r=>entered=r),wait=new Promise(r=>release=r);
 const stale=db.$transaction(async tx=>{const old=await tx.order.findUniqueOrThrow({where:{id:f.orderId}});entered();await wait;await tx.order.update({where:{id:f.orderId},data:{version:old.version+1}});},{isolationLevel:'Serializable',timeout:15000});
 const checked=assert.rejects(stale,e=>e.code==='P2034'||e.meta?.code==='40001');await arrived;try{await db.sandboxDeliveryAcknowledgement.create({data});}finally{release();}await checked;
 assert.equal(await db.sandboxDeliveryAcknowledgement.count({where:{orderId:f.orderId}}),1);assert.equal((await db.order.findUniqueOrThrow({where:{id:f.orderId}})).version,data.orderVersion+1);
});


const deliveryReadPath=(f,audience)=>`/${audience==='RIDER'?'rider':'customer'}/orders/${f.orderId}/sandbox-delivery`;
const deliveryWritePath=(f,audience)=>deliveryReadPath(f,audience)+(audience==='RIDER'?'-declaration':'-acknowledgement');
async function withDeliveryStatements(work){const keys=['SANDBOX_DELIVERY_STATEMENTS_ENABLED','SANDBOX_DELIVERY_STATEMENTS_WRITES_ENABLED'],previous=keys.map(k=>process.env[k]);for(const k of keys)process.env[k]='true';
 try{return await work();}finally{keys.forEach((k,i)=>{if(previous[i]===undefined)delete process.env[k];else process.env[k]=previous[i];});}}
async function deliveryCommand(f,actor,audience){const read=await api(actor,deliveryReadPath(f,audience));assert.equal(read.status,200,JSON.stringify(read.body));const b=read.body.snapshot;
 return {protocolVersion:1,expectedDeliveryVersion:b.deliveryVersion,expectedOrderVersion:b.orderVersion,expectedRouteVersion:b.routeVersion,expectedRiderOperationVersion:b.riderOperationVersion,confirm:true};}
it('delivery statement API is default-off owned-only and keeps read history when its write gate is disabled',async()=>{
 const {f}=await deliveryFixture();assert.equal((await api(f.riderUser,deliveryReadPath(f,'RIDER'))).status,503);assert.equal((await api(f.buyer,deliveryReadPath(f,'CUSTOMER'))).status,503);
 assert.equal((await api(null,deliveryReadPath(f,'CUSTOMER'))).status,401);
 await withDeliveryStatements(async()=>{
  for(const [key,value]of [['DATABASE_URL',saved.DATABASE_URL],['NODE_ENV','production'],['SANDBOX_DELIVERY_STATEMENTS_ENABLED','false']]){const previous=process.env[key];process.env[key]=value;
   try{assert.equal((await api(f.buyer,deliveryReadPath(f,'CUSTOMER'))).status,503);assert.equal((await api(f.riderUser,deliveryWritePath(f,'RIDER'),'POST',{})).status,503);}finally{process.env[key]=previous;}}
  const command=await deliveryCommand(f,f.riderUser,'RIDER');
  for(const key of ['SANDBOX_DELIVERY_STATEMENTS_WRITES_ENABLED','FINANCE_SANDBOX_WRITES_ENABLED']){const previous=process.env[key];process.env[key]='false';try{
   const read=await api(f.riderUser,deliveryReadPath(f,'RIDER'));assert.equal(read.status,200);assert.equal(read.body.canDeclareHint,false);
   assert.equal((await api(f.riderUser,deliveryWritePath(f,'RIDER'),'POST',command)).status,503);
  }finally{process.env[key]=previous;}}
  const previous=process.env.ROUTES_PROVIDER;process.env.ROUTES_PROVIDER='graphhopper';try{assert.equal((await api(f.riderUser,deliveryReadPath(f,'RIDER'))).status,200);assert.equal((await api(f.riderUser,deliveryWritePath(f,'RIDER'),'POST',command)).status,503);}finally{process.env.ROUTES_PROVIDER=previous;}
 });assert.equal(await db.sandboxDeliveryDeclaration.count({where:{orderId:f.orderId}}),0);
});
it('delivery statement API records independent original Rider and customer statements with explicit consent and minimal private history',async()=>withDeliveryStatements(async()=>{
 const {f}=await deliveryFixture(),before={route:await db.dispatchRoute.findUniqueOrThrow({where:{id:f.data.routeId}}),transfers:await db.sandboxFundingTransfer.count(),journals:await db.sandboxFinancialJournal.count()};
 let rider=await api(f.riderUser,deliveryReadPath(f,'RIDER')),customer=await api(f.buyer,deliveryReadPath(f,'CUSTOMER'));
 assert.equal(rider.status,200,JSON.stringify(rider.body));assert.equal(rider.body.phase,'EMPTY');assert.equal(rider.body.canDeclareHint,true);assert.equal(customer.body.canAcknowledgeHint,false);
 const declaration=await api(f.riderUser,deliveryWritePath(f,'RIDER'),'POST',await deliveryCommand(f,f.riderUser,'RIDER'));assert.equal(declaration.status,201,JSON.stringify(declaration.body));
 customer=await api(f.buyer,deliveryReadPath(f,'CUSTOMER'));assert.equal(customer.body.phase,'DECLARED');assert.equal(customer.body.canAcknowledgeHint,true);assert.equal(customer.body.riderDeclaration.authoredByMe,false);
 const ack=await api(f.buyer,deliveryWritePath(f,'CUSTOMER'),'POST',await deliveryCommand(f,f.buyer,'CUSTOMER'));assert.equal(ack.status,201,JSON.stringify(ack.body));
 for(const [actor,audience]of [[f.riderUser,'RIDER'],[f.buyer,'CUSTOMER']]){
  const read=await api(actor,deliveryReadPath(f,audience));assert.equal(read.status,200);assert.equal(read.body.phase,'ACKNOWLEDGED');assert.equal(read.body.version,2);assert.equal(read.body.canDeclareHint,false);assert.equal(read.body.canAcknowledgeHint,false);
  assert.equal(read.body.riderDeclaration.authoredByMe,audience==='RIDER');assert.equal(read.body.customerAcknowledgement.authoredByMe,audience==='CUSTOMER');
  for(const flag of ['physicalDeliveryVerified','orderCompletionEnabled','realDeliveryEnabled','financialMovement','verifiedPayment','refundGranted','deliveryFeeRecognized','commissionRecognized','financiallyComplete','providerRequestSent'])assert.equal(read.body[flag],false,flag);
  const wire=JSON.stringify(read.body);for(const secret of [f.buyer.id,f.riderId,f.riderUser.id,f.merchant.id,f.link.intentId,f.data.assignmentId,f.data.routeId,'customerId','actorId','riderId','sessionId','tokenHash','destinationLat','destinationLng','pickups','amountPiasters'])assert.equal(wire.includes(secret),false,secret);
  const response=await fetch(base+'/api'+deliveryReadPath(f,audience),{headers:{Authorization:`Bearer ${tokens.get(actor.id)}`}});assert.equal(response.headers.get('cache-control'),'no-store');await response.json();
 }
 assert.deepEqual(await db.dispatchRoute.findUniqueOrThrow({where:{id:f.data.routeId}}),before.route);assert.equal((await db.order.findUniqueOrThrow({where:{id:f.orderId}})).status,'OUT_FOR_DELIVERY');assert.equal(await db.sandboxFundingTransfer.count(),before.transfers);assert.equal(await db.sandboxFinancialJournal.count(),before.journals);
}));
it('delivery statement API enforces fixed audiences original ownership expired sessions and strict query input',async()=>withDeliveryStatements(async()=>{
 const {f}=await customerDeliveryFixture(),foreignCustomer=await user(),foreignRider=await user('RIDER');
 for(const [audience,owner,foreign]of [['CUSTOMER',f.buyer,foreignCustomer],['RIDER',f.riderUser,foreignRider]]){
  for(const actor of [f.merchant,admin,audience==='CUSTOMER'?f.riderUser:f.buyer])assert.equal((await api(actor,deliveryReadPath(f,audience))).status,403);
  assert.equal((await api(foreign,deliveryReadPath(f,audience))).status,404);
  assert.equal((await api(foreign,deliveryWritePath(f,audience),'POST',{})).status,404);
  for(const actor of [f.merchant,admin,audience==='CUSTOMER'?f.riderUser:f.buyer])assert.equal((await api(actor,deliveryWritePath(f,audience),'POST',{})).status,403);
  for(const query of ['?actorId=foreign','?audience=RIDER','?distance=1'])assert.equal((await api(owner,deliveryReadPath(f,audience)+query)).status,400);
 }
 await db.authSession.updateMany({where:{userId:f.buyer.id},data:{expiresAt:new Date(0)}});assert.equal((await api(f.buyer,deliveryReadPath(f,'CUSTOMER'))).status,401);
 assert.equal((await api(f.riderUser,deliveryReadPath(f,'RIDER'))).status,200);
}));
it('delivery statement API rejects untrusted confirmation data and stale snapshots without consuming the retry key',async()=>withDeliveryStatements(async()=>{
 const {f}=await deliveryFixture(),command=await deliveryCommand(f,f.riderUser,'RIDER'),key=randomUUID();
 for(const input of [{...command,actorId:f.buyer.id},{...command,sessionId:'foreign'},{...command,orderId:'foreign'},{...command,amountPiasters:1},{...command,routeAfter:{}},{...command,pickups:[]},{...command,confirm:false},{...command,protocolVersion:2},{...command,expectedDeliveryVersion:1},{...command,expectedOrderVersion:'0'}])assert.equal((await api(f.riderUser,deliveryWritePath(f,'RIDER'),'POST',input,key)).status,400,JSON.stringify(input));
 for(const field of ['expectedOrderVersion','expectedRouteVersion','expectedRiderOperationVersion'])assert.equal((await api(f.riderUser,deliveryWritePath(f,'RIDER'),'POST',{...command,[field]:command[field]+1},key)).status,409);
 assert.equal(await db.mutationReceipt.count({where:{actorId:f.riderUser.id,key}}),0);assert.equal(await db.sandboxDeliveryDeclaration.count({where:{orderId:f.orderId}}),0);
 const customerKey=randomUUID(),early=await deliveryCommand(f,f.buyer,'CUSTOMER');assert.equal((await api(f.buyer,deliveryWritePath(f,'CUSTOMER'),'POST',{...early,expectedDeliveryVersion:1},customerKey)).status,409);assert.equal(await db.mutationReceipt.count({where:{actorId:f.buyer.id,key:customerKey}}),0);
 const first=await api(f.riderUser,deliveryWritePath(f,'RIDER'),'POST',command,key);assert.equal(first.status,201,JSON.stringify(first.body));const exact=await api(f.riderUser,deliveryWritePath(f,'RIDER'),'POST',command,key);assert.equal(exact.status,201);assert.deepEqual(exact.body,first.body);
 assert.equal((await api(f.riderUser,deliveryWritePath(f,'RIDER'),'POST',{...command,expectedOrderVersion:command.expectedOrderVersion+1},key)).status,409);
 assert.equal(await db.sandboxDeliveryDeclaration.count({where:{orderId:f.orderId}}),1);
}));
it('delivery statement API replays frozen uncertain Rider and customer commands without duplicate audits or technical ticks',async()=>withDeliveryStatements(async()=>{
 const {DeliveryStatements}=await import('../dist/finance/delivery-statements.js'),{ServiceUnavailableException}=await import('@nestjs/common'),service=app.get(DeliveryStatements),mutations=service.mutations,original=mutations.run.bind(mutations);
 for(const audience of ['RIDER','CUSTOMER']){
  const {f}=audience==='RIDER'?await deliveryFixture():await customerDeliveryFixture(),actor=audience==='RIDER'?f.riderUser:f.buyer,command=await deliveryCommand(f,actor,audience),key=randomUUID();let once=true;
  mutations.run=async(...args)=>{const result=await original(...args);if(once){once=false;throw new ServiceUnavailableException('Synthetic uncertain committed delivery result');}return result;};
  try{assert.equal((await api(actor,deliveryWritePath(f,audience),'POST',command,key)).status,503);
   const before={order:await db.order.findUniqueOrThrow({where:{id:f.orderId}}),rider:await db.rider.findUniqueOrThrow({where:{id:f.riderId}}),audit:await db.auditLog.count()};
   const result=await api(actor,deliveryWritePath(f,audience),'POST',command,key);assert.equal(result.status,201,JSON.stringify(result.body));
   assert.deepEqual(result.body,(await db.mutationReceipt.findUniqueOrThrow({where:{actorId_key:{actorId:actor.id,key}}})).result);
   assert.deepEqual(await db.order.findUniqueOrThrow({where:{id:f.orderId}}),before.order);assert.deepEqual(await db.rider.findUniqueOrThrow({where:{id:f.riderId}}),before.rider);assert.equal(await db.auditLog.count(),before.audit);
  }finally{mutations.run=original;}
 }
}));
it('delivery statement API withholds a consistent read after original role revocation during publication',async()=>withDeliveryStatements(async()=>{
 const {f}=await customerDeliveryFixture(),service=app.get(PrismaService),original=service.$transaction.bind(service);let entered,release;const arrived=new Promise(r=>entered=r),wait=new Promise(r=>release=r);
 service.$transaction=async(...args)=>{const result=await original(...args);entered();await wait;return result;};
 try{const pending=api(f.buyer,deliveryReadPath(f,'CUSTOMER'));await arrived;await db.user.update({where:{id:f.buyer.id},data:{role:'SUPPORT'}});release();const result=await pending;assert.equal(result.status,404);assert.equal(result.body.phase,undefined);assert.equal(result.body.riderDeclaration,undefined);
 }finally{release();service.$transaction=original;await db.user.update({where:{id:f.buyer.id},data:{role:'CUSTOMER'}});}
 assert.equal((await api(f.buyer,deliveryReadPath(f,'CUSTOMER'))).body.phase,'DECLARED');
}));
it('delivery statement API withholds a committed customer result after authority closes and preserves the exact receipt for recovery',async()=>withDeliveryStatements(async()=>{
 const {f}=await customerDeliveryFixture(),command=await deliveryCommand(f,f.buyer,'CUSTOMER'),key=randomUUID(),{DeliveryStatements}=await import('../dist/finance/delivery-statements.js'),mutations=app.get(DeliveryStatements).mutations,original=mutations.run.bind(mutations);let once=true;
 mutations.run=async(...args)=>{const result=await original(...args);if(once){once=false;await db.user.update({where:{id:f.buyer.id},data:{role:'SUPPORT'}});}return result;};
 try{const first=await api(f.buyer,deliveryWritePath(f,'CUSTOMER'),'POST',command,key);assert.equal(first.status,503);assert.equal(first.body.id,undefined);assert.equal(await db.sandboxDeliveryAcknowledgement.count({where:{orderId:f.orderId}}),1);
 }finally{mutations.run=original;await db.user.update({where:{id:f.buyer.id},data:{role:'CUSTOMER'}});}
 const replay=await api(f.buyer,deliveryWritePath(f,'CUSTOMER'),'POST',command,key);assert.equal(replay.status,201);assert.deepEqual(replay.body,(await db.mutationReceipt.findUniqueOrThrow({where:{actorId_key:{actorId:f.buyer.id,key}}})).result);
}));
it('delivery statement API preserves independent history after whole cancellation but rejects new customer acknowledgement',async()=>withDeliveryStatements(async()=>{
 const {f,declaration}=await customerDeliveryFixture(),command=await deliveryCommand(f,f.buyer,'CUSTOMER'),key=randomUUID();
 assert.equal((await api(f.buyer,`/orders/${f.orderId}/cancellation-requests`,'POST',{reason:'Synthetic cancelled independent delivery API'})).status,201);
 const history=await api(f.buyer,deliveryReadPath(f,'CUSTOMER'));assert.equal(history.status,200);assert.equal(history.body.phase,'DECLARED');assert.equal(history.body.riderDeclaration.id,declaration.id);assert.equal(history.body.canAcknowledgeHint,false);
 assert.equal((await api(f.buyer,deliveryWritePath(f,'CUSTOMER'),'POST',command,key)).status,409);assert.equal(await db.mutationReceipt.count({where:{actorId:f.buyer.id,key}}),0);
}));

it('delivery statement API rolls back an inserted acknowledgement when the command fails before its receipt and accepts the exact retry',async()=>withDeliveryStatements(async()=>{
 const {f}=await customerDeliveryFixture(),command=await deliveryCommand(f,f.buyer,'CUSTOMER'),key=randomUUID(),{DeliveryStatements}=await import('../dist/finance/delivery-statements.js'),{ServiceUnavailableException}=await import('@nestjs/common'),mutations=app.get(DeliveryStatements).mutations,original=mutations.run.bind(mutations);
 const before={order:await db.order.findUniqueOrThrow({where:{id:f.orderId}}),rider:await db.rider.findUniqueOrThrow({where:{id:f.riderId}}),audit:await db.auditLog.count()};
 mutations.run=(actor,key,op,body,work)=>original(actor,key,op,body,async tx=>{await work(tx);throw new ServiceUnavailableException('Synthetic transaction failure before receipt');});
 try{assert.equal((await api(f.buyer,deliveryWritePath(f,'CUSTOMER'),'POST',command,key)).status,503);}finally{mutations.run=original;}
 assert.equal(await db.sandboxDeliveryAcknowledgement.count({where:{orderId:f.orderId}}),0);assert.equal(await db.mutationReceipt.count({where:{actorId:f.buyer.id,key}}),0);
 assert.deepEqual(await db.order.findUniqueOrThrow({where:{id:f.orderId}}),before.order);assert.deepEqual(await db.rider.findUniqueOrThrow({where:{id:f.riderId}}),before.rider);assert.equal(await db.auditLog.count(),before.audit);
 assert.equal((await api(f.buyer,deliveryWritePath(f,'CUSTOMER'),'POST',command,key)).status,201);
}));
it('delivery statement API rechecks original authority inside the native transaction before storing any statement or receipt',async()=>withDeliveryStatements(async()=>{
 const {f}=await deliveryFixture(),command=await deliveryCommand(f,f.riderUser,'RIDER'),key=randomUUID(),{DeliveryStatements}=await import('../dist/finance/delivery-statements.js'),mutations=app.get(DeliveryStatements).mutations,original=mutations.run.bind(mutations);
 mutations.run=async(...args)=>{await db.user.update({where:{id:f.riderUser.id},data:{role:'SUPPORT'}});return original(...args);};
 try{assert.equal((await api(f.riderUser,deliveryWritePath(f,'RIDER'),'POST',command,key)).status,404);}finally{mutations.run=original;await db.user.update({where:{id:f.riderUser.id},data:{role:'RIDER'}});}
 assert.equal(await db.sandboxDeliveryDeclaration.count({where:{orderId:f.orderId}}),0);assert.equal(await db.mutationReceipt.count({where:{actorId:f.riderUser.id,key}}),0);
 assert.equal((await api(f.riderUser,deliveryWritePath(f,'RIDER'),'POST',command,key)).status,201);
}));
it('delivery statement API returns static historical exact receipts after the other party acknowledges and cancellation without reopening a command',async()=>withDeliveryStatements(async()=>{
 const {f}=await deliveryFixture(),riderCommand=await deliveryCommand(f,f.riderUser,'RIDER'),riderKey=randomUUID();
 const rider=await api(f.riderUser,deliveryWritePath(f,'RIDER'),'POST',riderCommand,riderKey);assert.equal(rider.status,201);
 const customerCommand=await deliveryCommand(f,f.buyer,'CUSTOMER'),customerKey=randomUUID(),customer=await api(f.buyer,deliveryWritePath(f,'CUSTOMER'),'POST',customerCommand,customerKey);assert.equal(customer.status,201);
 assert.equal((await api(f.buyer,`/orders/${f.orderId}/cancellation-requests`,'POST',{reason:'Synthetic static delivery receipts after cancellation'})).status,201);
 const order=await db.order.findUniqueOrThrow({where:{id:f.orderId}});
 assert.deepEqual((await api(f.riderUser,deliveryWritePath(f,'RIDER'),'POST',riderCommand,riderKey)).body,rider.body);
 assert.deepEqual((await api(f.buyer,deliveryWritePath(f,'CUSTOMER'),'POST',customerCommand,customerKey)).body,customer.body);
 assert.equal((await api(f.buyer,deliveryReadPath(f,'CUSTOMER'))).body.canAcknowledgeHint,false);assert.deepEqual(await db.order.findUniqueOrThrow({where:{id:f.orderId}}),order);
}));
it('delivery statement API executes complete four-branch independent statements for all four supported synthetic vehicles',{timeout:120000},async()=>withDeliveryStatements(async()=>withHistoryDiscovery(async()=>{
 for(const vehicle of ['BICYCLE','MOTORCYCLE','TUKTUK','CAR']){
  const f=await custodyFixture(true,'CUSTOMER_DIRECT',{vendors:4,vehicle}),funded=new Set([f.link.vendorOrderId]);
  for(let index=0;index<4;index++){
   const route=await db.dispatchRoute.findUniqueOrThrow({where:{id:f.data.routeId}}),vendor=route.plan.stops[0].vendorOrderId,child=f.fundingConsents.find(c=>c.vendorOrderId===vendor);assert.ok(child);
   if(!funded.has(vendor)){await f.fundBranch(child);funded.add(vendor);}
   const target={...f,link:child},read=await api(f.merchant,custodyPath(target));assert.equal(read.status,200);assert.equal(read.body.canDeclareHint,true,JSON.stringify(read.body.holds));
   assert.equal((await api(f.merchant,custodyPath(target),'POST',{protocolVersion:1,expectedVendorVersion:read.body.snapshot.vendorOrderVersion,expectedRouteVersion:read.body.snapshot.routeVersion,confirm:true})).status,201);
   assert.equal((await api(f.riderUser,ackPath(target),'POST',await ackCommand(target))).status,201);
  }
  const before={route:await db.dispatchRoute.findUniqueOrThrow({where:{id:f.data.routeId}}),transfers:await db.sandboxFundingTransfer.count(),journal:await db.sandboxFinancialJournal.count()};
  assert.equal((await api(f.riderUser,deliveryWritePath(f,'RIDER'),'POST',await deliveryCommand(f,f.riderUser,'RIDER'))).status,201);
  assert.equal((await api(f.buyer,deliveryWritePath(f,'CUSTOMER'),'POST',await deliveryCommand(f,f.buyer,'CUSTOMER'))).status,201);
  assert.equal((await api(f.buyer,deliveryReadPath(f,'CUSTOMER'))).body.phase,'ACKNOWLEDGED');
  const order=await db.order.findUniqueOrThrow({where:{id:f.orderId}});assert.equal(order.chosenVehicleType,vehicle);assert.equal(order.status,'OUT_FOR_DELIVERY');
  assert.deepEqual(await db.dispatchRoute.findUniqueOrThrow({where:{id:f.data.routeId}}),before.route);assert.equal(await db.sandboxFundingTransfer.count(),before.transfers);assert.equal(await db.sandboxFinancialJournal.count(),before.journal);
  await withDeliveryCompletion(async()=>{const completed=await api(f.buyer,completionPath(f),'POST',await completionCommand(f));assert.equal(completed.status,201,JSON.stringify(completed.body));});
  assert.equal(await db.vendorOrder.count({where:{orderId:f.orderId,status:'DELIVERED'}}),4);assert.equal((await db.order.findUniqueOrThrow({where:{id:f.orderId}})).status,'DELIVERED');assert.equal(await db.sandboxFundingTransfer.count(),before.transfers);assert.equal(await db.sandboxFinancialJournal.count(),before.journal);
 }
})));

it('delivery statement API serializes competing customer confirmations into one audited statement and replays the winning receipt',async()=>withDeliveryStatements(async()=>{
 const {f}=await customerDeliveryFixture(),command=await deliveryCommand(f,f.buyer,'CUSTOMER'),keys=[randomUUID(),randomUUID()],before={order:await db.order.findUniqueOrThrow({where:{id:f.orderId}}),audit:await db.auditLog.count()};
 const results=await Promise.all(keys.map(key=>api(f.buyer,deliveryWritePath(f,'CUSTOMER'),'POST',command,key)));assert.deepEqual(results.map(r=>r.status).sort(),[201,409]);
 assert.equal(await db.sandboxDeliveryAcknowledgement.count({where:{orderId:f.orderId}}),1);assert.equal((await db.order.findUniqueOrThrow({where:{id:f.orderId}})).version,before.order.version+1);assert.equal(await db.auditLog.count(),before.audit+1);
 const winner=results.findIndex(r=>r.status===201);assert.deepEqual((await api(f.buyer,deliveryWritePath(f,'CUSTOMER'),'POST',command,keys[winner])).body,results[winner].body);
}));
it('delivery statement API rechecks its synchronous read and write gates after the final authority query',async()=>withDeliveryStatements(async()=>{
 const {f}=await customerDeliveryFixture(),service=app.get(PrismaService),original=service.$queryRaw;
 for(const key of ['SANDBOX_DELIVERY_STATEMENTS_ENABLED','SANDBOX_DELIVERY_STATEMENTS_WRITES_ENABLED']){
  const previous=process.env[key];let calls=0;
  service.$queryRaw=async function(...args){const rows=await original.apply(this,args),sql=Array.isArray(args[0])?args[0].join(''):String(args[0]?.sql??'');
   if(sql.includes('AS binding')&&sql.includes('SandboxDeliveryAcknowledgement')&&++calls===3)process.env[key]='false';return rows;};
  try{const result=await api(f.buyer,deliveryReadPath(f,'CUSTOMER'));assert.equal(calls,3);if(key==='SANDBOX_DELIVERY_STATEMENTS_ENABLED'){assert.equal(result.status,503);assert.equal(result.body.phase,undefined);}else{assert.equal(result.status,200);assert.equal(result.body.phase,'DECLARED');assert.equal(result.body.canAcknowledgeHint,false);}}
  finally{service.$queryRaw=original;process.env[key]=previous;}
 }
}));
it('independent customer delivery storage rejects a qualified public acknowledgement target before foreign declaration inspection',async()=>{
 const {f,data}=await customerDeliveryFixture(),before={order:await db.order.findUniqueOrThrow({where:{id:f.orderId}}),rider:await db.rider.findUniqueOrThrow({where:{id:f.riderId}})},rollback=new Error('Rollback-only qualified customer acknowledgement target');
 await assert.rejects(db.$transaction(async tx=>{assert.equal((await tx.$queryRaw`SELECT sandbox_custody_owned_schema() AS owned`)[0].owned,true);
  await tx.$executeRaw`INSERT INTO public."SandboxDeliveryAcknowledgement" (id,"protocolVersion",version,kind,"declarationId","orderId","actorId","actorRole","orderVersion","routeVersion","riderOperationVersion")
   VALUES (${data.id},1,2,${data.kind},${data.declarationId},${data.orderId},${data.actorId},'CUSTOMER',${data.orderVersion},${data.routeVersion},${data.riderOperationVersion})`;throw rollback;
 }),e=>e!==rollback&&e.meta?.code==='P0001'&&e.message.includes('Delivery declaration target must match the owned schema'));
 assert.deepEqual(await db.order.findUniqueOrThrow({where:{id:f.orderId}}),before.order);assert.deepEqual(await db.rider.findUniqueOrThrow({where:{id:f.riderId}}),before.rider);
 const publicDb=new PrismaClient({datasourceUrl:process.env.TEST_DATABASE_URL});try{assert.equal(await publicDb.sandboxDeliveryAcknowledgement.count(),0);}finally{await publicDb.$disconnect();}
});

it('delivery statement API withholds a private read when the authenticated session is revoked after its snapshot',async()=>withDeliveryStatements(async()=>{
 const {f}=await customerDeliveryFixture(),baseline=await api(f.buyer,deliveryReadPath(f,'CUSTOMER'));assert.equal(baseline.status,200,JSON.stringify(baseline.body));
 const service=app.get(PrismaService),original=service.$transaction.bind(service);let entered,release,armed=true;const arrived=new Promise(r=>entered=r),wait=new Promise(r=>release=r);
 service.$transaction=async(...args)=>{const result=await original(...args);if(armed){armed=false;entered();await wait;}return result;};
 try{const pending=api(f.buyer,deliveryReadPath(f,'CUSTOMER'));await arrived;await revokeDeliverySession(f.buyer);release();const result=await pending;
  assert.equal(result.status,404,'Session revocation must close the final private publication boundary');assert.equal(result.body.phase,undefined);assert.equal(result.body.riderDeclaration,undefined);
 }finally{release();service.$transaction=original;}
 assert.equal((await api(f.buyer,deliveryReadPath(f,'CUSTOMER'))).status,401);
}));

async function revokeDeliverySession(actor){const response=await fetch(base+'/api/auth/logout',{method:'POST',headers:{Authorization:`Bearer ${tokens.get(actor.id)}`}});assert.equal(response.status,204);}
async function renewSyntheticDeliverySession(actor){const token=randomBytes(32).toString('base64url');await db.authSession.create({data:{userId:actor.id,tokenHash:hashToken(token),expiresAt:new Date(Date.now()+3600000)}});tokens.set(actor.id,token);}
it('delivery statement API rejects a session logged out before native work and allows a new authenticated exact retry without a false receipt',async()=>withDeliveryStatements(async()=>{
 const {f}=await deliveryFixture(),command=await deliveryCommand(f,f.riderUser,'RIDER'),key=randomUUID(),{DeliveryStatements}=await import('../dist/finance/delivery-statements.js'),mutations=app.get(DeliveryStatements).mutations,original=mutations.run.bind(mutations),before={order:await db.order.findUniqueOrThrow({where:{id:f.orderId}}),rider:await db.rider.findUniqueOrThrow({where:{id:f.riderId}})};let once=true;
 mutations.run=async(...args)=>{if(once){once=false;await revokeDeliverySession(f.riderUser);}return original(...args);};
 try{const result=await api(f.riderUser,deliveryWritePath(f,'RIDER'),'POST',command,key);assert.equal(result.status,404);assert.equal(result.body.id,undefined);}finally{mutations.run=original;}
 assert.equal(await db.sandboxDeliveryDeclaration.count({where:{orderId:f.orderId}}),0);assert.equal(await db.mutationReceipt.count({where:{actorId:f.riderUser.id,key}}),0);
 assert.deepEqual(await db.order.findUniqueOrThrow({where:{id:f.orderId}}),before.order);assert.deepEqual(await db.rider.findUniqueOrThrow({where:{id:f.riderId}}),before.rider);
 assert.equal((await api(f.riderUser,deliveryReadPath(f,'RIDER'))).status,401);await renewSyntheticDeliverySession(f.riderUser);
 assert.equal((await api(f.riderUser,deliveryWritePath(f,'RIDER'),'POST',command,key)).status,201);
}));
it('delivery statement API withholds a committed acknowledgement after logout and recovers its exact immutable receipt in a fresh session',async()=>withDeliveryStatements(async()=>{
 const {f}=await customerDeliveryFixture(),command=await deliveryCommand(f,f.buyer,'CUSTOMER'),key=randomUUID(),{DeliveryStatements}=await import('../dist/finance/delivery-statements.js'),mutations=app.get(DeliveryStatements).mutations,original=mutations.run.bind(mutations);let once=true;
 mutations.run=async(...args)=>{const result=await original(...args);if(once){once=false;await revokeDeliverySession(f.buyer);}return result;};
 try{const result=await api(f.buyer,deliveryWritePath(f,'CUSTOMER'),'POST',command,key);assert.equal(result.status,503);assert.equal(result.body.id,undefined);}finally{mutations.run=original;}
 assert.equal(await db.sandboxDeliveryAcknowledgement.count({where:{orderId:f.orderId}}),1);assert.equal((await api(f.buyer,deliveryReadPath(f,'CUSTOMER'))).status,401);
 const before={order:await db.order.findUniqueOrThrow({where:{id:f.orderId}}),rider:await db.rider.findUniqueOrThrow({where:{id:f.riderId}}),audit:await db.auditLog.count()};await renewSyntheticDeliverySession(f.buyer);
 const retry=await api(f.buyer,deliveryWritePath(f,'CUSTOMER'),'POST',command,key);assert.equal(retry.status,201);assert.deepEqual(retry.body,(await db.mutationReceipt.findUniqueOrThrow({where:{actorId_key:{actorId:f.buyer.id,key}}})).result);
 assert.deepEqual(await db.order.findUniqueOrThrow({where:{id:f.orderId}}),before.order);assert.deepEqual(await db.rider.findUniqueOrThrow({where:{id:f.riderId}}),before.rider);assert.equal(await db.auditLog.count(),before.audit);
}));


async function prepareOwnedDeliveryCompletion(f,ack){
 const assignment=await db.dispatchAssignment.findUniqueOrThrow({where:{id:f.data.assignmentId},include:{route:{include:{rider:true,assignments:{where:{active:true}}}}}}),route=assignment.route,rider=route.rider;
 const orders=await db.order.findMany({where:{id:{in:route.assignments.map(a=>a.orderId)}},include:{vendorOrders:{include:{items:true}},cancellations:{select:{id:true}}}}),order=orders.find(o=>o.id===f.orderId);
 const policy=await db.vehiclePolicy.findUniqueOrThrow({where:{regionId_vehicleType:{regionId:rider.regionId,vehicleType:rider.vehicleType}}}),plan=route.plan;
 const [{projectedAt}]=await db.$queryRaw`SELECT clock_timestamp()::timestamptz(3) AS "projectedAt"`;
 const matrix=plan.stops.length===1?{provider:plan.road.provider,profile:plan.road.profile,isMock:true,obtainedAt:projectedAt.valueOf(),meters:[[0]],seconds:[[0]]}:await app.get(RoadRouting).matrix(plan.stops.map(s=>({lat:s.lat,lng:s.lng})),rider.vehicleType);
 const projected=projectDropoffRouteProgress({plan,routeFrozen:route.isFrozen,activeOrders:orders.map(o=>({id:o.id,status:o.status,hasCancellation:o.cancellations.length>0})),vendorOrders:orders.flatMap(o=>o.vendorOrders.map(v=>({id:v.id,orderId:o.id,status:v.status,weightGrams:v.items.reduce((n,i)=>n+i.qty*i.weightGramsSnapshot,0),volumeCm3:v.items.reduce((n,i)=>n+i.qty*i.volumeCm3Snapshot,0)}))),orderId:f.orderId,matrix,now:projectedAt.valueOf(),limits:{maxWeightGrams:Math.min(policy.maxWeightGrams,rider.capacityWeightGrams),maxVolumeCm3:Math.min(policy.maxVolumeCm3,rider.capacityVolumeCm3),maxReadyWaitSeconds:policy.maxReadyWaitSeconds}});
 return {id:randomUUID(),protocolVersion:1,version:1,kind:'SYNTHETIC_DELIVERY_COMPLETED',acknowledgementId:ack.id,orderId:f.orderId,riderId:rider.id,riderUserId:rider.userId,assignmentId:assignment.id,assignmentAcceptedAt:assignment.acceptedAt,routeId:route.id,actorId:f.buyer.id,actorRole:'CUSTOMER',orderVersion:order.version,routeVersion:route.version,riderOperationVersion:rider.operationVersion,policyVersion:policy.version,vendorOrderIds:order.vendorOrders.map(v=>v.id).sort(),carriedWeightAfter:projected.projectedCarriedWeightGrams,carriedVolumeAfter:projected.projectedCarriedVolumeCm3,routeBefore:plan,routeAfter:JSON.parse(JSON.stringify(projected.remainingPlan)),roadMatrix:matrix,routeProjectedAt:projectedAt};
}
async function deliveryCompletionFixture(mode='CUSTOMER_DIRECT',options={}){const {f,data}=await customerDeliveryFixture(mode,options),ack=await db.sandboxDeliveryAcknowledgement.create({data});return {f,ack,data:await prepareOwnedDeliveryCompletion(f,ack)};}
it('native synthetic completion rejects forged actors clocks versions coverage cargo matrices and missing independent evidence without effects',async()=>{
 const {f,data}=await deliveryCompletionFixture(),before={order:await db.order.findUniqueOrThrow({where:{id:f.orderId}}),route:await db.dispatchRoute.findUniqueOrThrow({where:{id:data.routeId}}),audit:await db.auditLog.count()};
 for(const change of [{actorId:f.riderUser.id},{actorRole:'RIDER'},{acknowledgementId:'foreign'},{orderId:'foreign'},{riderUserId:f.buyer.id},{assignmentAcceptedAt:new Date(0)},{protocolVersion:2},{version:2},{kind:'DELIVERED'},{occurredAt:new Date(0)},{createdTransactionId:0n},{orderVersion:data.orderVersion+1},{routeVersion:data.routeVersion+1},{riderOperationVersion:data.riderOperationVersion+1},{policyVersion:data.policyVersion+1},{vendorOrderIds:[]},{vendorOrderIds:[...data.vendorOrderIds,...data.vendorOrderIds]},{carriedWeightAfter:1},{carriedVolumeAfter:1},{routeBefore:{...data.routeBefore,stops:[]}},{routeAfter:{...data.routeAfter,meters:1}},{roadMatrix:{...data.roadMatrix,isMock:false}},{roadMatrix:{...data.roadMatrix,seconds:[[1]]}},{roadMatrix:{...data.roadMatrix,obtainedAt:0}},{routeProjectedAt:new Date(0)}])await assert.rejects(db.sandboxDeliveryCompletion.create({data:{...data,...change,id:randomUUID()}}));
 assert.equal(await db.sandboxDeliveryCompletion.count({where:{orderId:f.orderId}}),0);assert.equal(await db.auditLog.count(),before.audit);assert.deepEqual(await db.order.findUniqueOrThrow({where:{id:f.orderId}}),before.order);assert.deepEqual(await db.dispatchRoute.findUniqueOrThrow({where:{id:data.routeId}}),before.route);
});
it('native synthetic completion rolls every operational effect back on audit collision and concurrent duplicates close only once',async()=>{
 const {f,data}=await deliveryCompletionFixture(),id='delivery-completion:'+data.id,before={order:await db.order.findUniqueOrThrow({where:{id:f.orderId}}),route:await db.dispatchRoute.findUniqueOrThrow({where:{id:data.routeId}}),rider:await db.rider.findUniqueOrThrow({where:{id:f.riderId}}),vendors:await db.vendorOrder.findMany({where:{orderId:f.orderId}})};
 await db.auditLog.create({data:{id,actorId:admin.id,action:'SYNTHETIC_AUDIT_COLLISION',entityKind:'OwnedTest',entityId:data.id,detailJson:{synthetic:true}}});await assert.rejects(db.sandboxDeliveryCompletion.create({data}));
 assert.deepEqual(await db.order.findUniqueOrThrow({where:{id:f.orderId}}),before.order);assert.deepEqual(await db.dispatchRoute.findUniqueOrThrow({where:{id:data.routeId}}),before.route);assert.deepEqual(await db.rider.findUniqueOrThrow({where:{id:f.riderId}}),before.rider);assert.deepEqual(await db.vendorOrder.findMany({where:{orderId:f.orderId}}),before.vendors);assert.equal((await db.dispatchAssignment.findUniqueOrThrow({where:{id:data.assignmentId}})).active,true);
 await db.auditLog.delete({where:{id}});const results=await Promise.allSettled([db.sandboxDeliveryCompletion.create({data}),db.sandboxDeliveryCompletion.create({data:{...data,id:randomUUID()}})]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(await db.sandboxDeliveryCompletion.count({where:{orderId:f.orderId}}),1);assert.equal((await db.order.findUniqueOrThrow({where:{id:f.orderId}})).version,data.orderVersion+1);
});
it('native synthetic completion history cannot mutate truncate reactivate rebind rewind or add and delete completed branches',async()=>{
 const {f,data}=await deliveryCompletionFixture();await db.sandboxDeliveryCompletion.create({data});
 await assert.rejects(db.sandboxDeliveryCompletion.update({where:{id:data.id},data:{actorId:f.riderUser.id}}),/append only/);await assert.rejects(db.sandboxDeliveryCompletion.delete({where:{id:data.id}}),/append only/);
 await assert.rejects(db.dispatchAssignment.update({where:{id:data.assignmentId},data:{active:true}}));await assert.rejects(db.dispatchAssignment.update({where:{id:data.assignmentId},data:{acceptedAt:new Date(0)}}));await assert.rejects(db.dispatchAssignment.delete({where:{id:data.assignmentId}}));
 await assert.rejects(db.order.update({where:{id:f.orderId},data:{status:'OUT_FOR_DELIVERY'}}));await assert.rejects(db.vendorOrder.update({where:{id:f.link.vendorOrderId},data:{status:'PICKED_UP'}}));await assert.rejects(db.vendorOrder.delete({where:{id:f.link.vendorOrderId}}));
 await assert.rejects(db.vendorOrder.create({data:{orderId:f.orderId,branchId:branches[1].id,itemTotalPiasters:0}}));
 const rollback=new Error('Owned-only rollback truncate');await assert.rejects(db.$transaction(async tx=>{await tx.$executeRawUnsafe('TRUNCATE TABLE "SandboxDeliveryCompletion" CASCADE');throw rollback;}),e=>e!==rollback&&e.meta?.code==='P0001');assert.equal(await db.sandboxDeliveryCompletion.count({where:{orderId:f.orderId}}),1);
});
it('native synthetic completion cannot be bypassed by raw vendor master or assignment closure writes',async()=>{
 const {f}=await deliveryCompletionFixture();await assert.rejects(db.order.update({where:{id:f.orderId},data:{status:'DELIVERED',version:{increment:1}}}));await assert.rejects(db.vendorOrder.update({where:{id:f.link.vendorOrderId},data:{status:'DELIVERED',version:{increment:1}}}));await assert.rejects(db.dispatchAssignment.update({where:{id:f.data.assignmentId},data:{active:false}}));assert.equal(await db.sandboxDeliveryCompletion.count({where:{orderId:f.orderId}}),0);
});
it('native synthetic completion atomically closes the complete master vendor assignment and terminal route without financial recognition',async()=>{
 const {f,data}=await deliveryCompletionFixture(),before={transfers:await db.sandboxFundingTransfer.count(),journal:await db.sandboxFinancialJournal.count(),stock:await db.product.findMany({select:{id:true,stockQuantity:true},orderBy:{id:'asc'}}),audit:await db.auditLog.count(),job:await db.dispatchJob.findUniqueOrThrow({where:{orderId:f.orderId}})};
 const row=await db.sandboxDeliveryCompletion.create({data});assert.equal(row.actorId,f.buyer.id);
 const order=await db.order.findUniqueOrThrow({where:{id:f.orderId},include:{vendorOrders:true}}),route=await db.dispatchRoute.findUniqueOrThrow({where:{id:data.routeId}});
 assert.equal(order.status,'DELIVERED');assert.equal(order.version,data.orderVersion+1);assert.ok(order.vendorOrders.every(v=>v.status==='DELIVERED'));assert.equal(order.vendorOrders.length,data.vendorOrderIds.length);
 assert.equal(route.version,data.routeVersion+1);assert.deepEqual(route.plan,data.routeAfter);assert.deepEqual(route.plan.stops,[]);assert.equal((await db.dispatchAssignment.findUniqueOrThrow({where:{id:data.assignmentId}})).active,false);
 assert.equal((await db.rider.findUniqueOrThrow({where:{id:f.riderId}})).operationVersion,data.riderOperationVersion+1);
 const job=await db.dispatchJob.findUniqueOrThrow({where:{orderId:f.orderId}});assert.equal(job.state,'COMPLETED');assert.equal(job.version,before.job.version+1);
 assert.equal(await db.dispatchEvent.count({where:{jobId:job.id,action:'SANDBOX_DELIVERY_COMPLETED'}}),1);assert.equal(await db.auditLog.count(),before.audit+1);
 assert.equal(await db.sandboxFundingTransfer.count(),before.transfers);assert.equal(await db.sandboxFinancialJournal.count(),before.journal);assert.deepEqual(await db.product.findMany({select:{id:true,stockQuantity:true},orderBy:{id:'asc'}}),before.stock);
});

async function withDeliveryCompletion(work){return withDeliveryStatements(async()=>{const keys=['SANDBOX_DELIVERY_COMPLETION_ENABLED','SANDBOX_DELIVERY_COMPLETION_WRITES_ENABLED'],old=Object.fromEntries(keys.map(k=>[k,process.env[k]]));try{for(const k of keys)process.env[k]='true';return await work();}finally{for(const k of keys)if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k];}});}
const completionPath=(f,audience='CUSTOMER')=>`/${audience==='RIDER'?'rider':'customer'}/orders/${f.orderId}/sandbox-delivery-completion`;
async function completionCommand(f){const r=await api(f.buyer,completionPath(f));assert.equal(r.status,200,JSON.stringify(r.body));return {protocolVersion:1,...r.body.snapshot,confirm:true};}
it('synthetic completion API independently acknowledges and completes in one transaction with private retained Rider customer history and exact replay',async()=>withDeliveryCompletion(async()=>{
 const {f}=await customerDeliveryFixture(),command=await completionCommand(f),key=randomUUID(),before={audit:await db.auditLog.count(),transfers:await db.sandboxFundingTransfer.count()};
 const r=await api(f.buyer,completionPath(f),'POST',command,key);assert.equal(r.status,201,JSON.stringify(r.body));assert.equal(r.body.syntheticOperationallyComplete,true);assert.equal(r.body.physicalDeliveryVerified,false);assert.equal(r.body.financiallyComplete,false);
 assert.equal((await db.order.findUniqueOrThrow({where:{id:f.orderId}})).status,'DELIVERED');assert.equal(await db.auditLog.count(),before.audit+2);assert.equal(await db.sandboxFundingTransfer.count(),before.transfers);
 const merchantHistory=await api(f.merchant,'/vendor-orders?status=DELIVERED');assert.equal(merchantHistory.status,200,JSON.stringify(merchantHistory.body));assert.ok(merchantHistory.body.items.some(v=>v.id===f.link.vendorOrderId&&v.status==='DELIVERED'));assert.ok(merchantHistory.body.items.every(v=>v.branchId===f.link.branchId));
 const replay=await api(f.buyer,completionPath(f),'POST',command,key);assert.equal(replay.status,201,JSON.stringify(replay.body));assert.deepEqual(replay.body,r.body);assert.equal(await db.auditLog.count(),before.audit+2);
 for(const who of [f.buyer,f.riderUser]){const h=await api(who,completionPath(f,who.role));assert.equal(h.status,200,JSON.stringify(h.body));assert.equal(h.body.phase,'COMPLETED');assert.equal(h.body.canCompleteHint,false);assert.equal(h.body.completion.authoredByMe,who.id===f.buyer.id);assert.equal(h.body.snapshot,null);for(const privateValue of [f.buyer.id,f.riderUser.id,f.riderId,f.data.routeId])assert.equal(JSON.stringify(h.body).includes(privateValue),false);}
 assert.equal((await api(f.buyer,deliveryReadPath(f,'CUSTOMER'))).body.phase,'ACKNOWLEDGED');
}));
it('synthetic completion API supports a previously recorded independent customer statement without duplicating it',async()=>withDeliveryCompletion(async()=>{
 const {f}=await deliveryCompletionFixture(),command=await completionCommand(f),count=await db.sandboxDeliveryAcknowledgement.count();assert.equal(command.expectedDeliveryVersion,2);
 const r=await api(f.buyer,completionPath(f),'POST',command);assert.equal(r.status,201,JSON.stringify(r.body));assert.equal(await db.sandboxDeliveryAcknowledgement.count(),count);
}));
it('synthetic completion API rejects foreign roles ownership malformed consent forged fields and conflicting exact retries',async()=>withDeliveryCompletion(async()=>{
 const {f}=await customerDeliveryFixture(),command=await completionCommand(f),foreign=await user();
 for(const who of [f.riderUser,f.merchant,admin])assert.equal((await api(who,completionPath(f),'POST',command)).status,403);
 assert.equal((await api(foreign,completionPath(f),'POST',command)).status,404);assert.equal((await api(null,completionPath(f),'POST',command)).status,401);
 for(const change of [{confirm:false},{confirm:'true'},{protocolVersion:2},{expectedCompletionVersion:1},{expectedDeliveryVersion:0},{actorId:f.buyer.id},{sessionId:'foreign'},{routeAfter:{}},{physicalDeliveryVerified:true},{amountPiasters:0},{expectedOrderVersion:1.5}])assert.equal((await api(f.buyer,completionPath(f),'POST',{...command,...change})).status,400);
 assert.equal(await db.sandboxDeliveryAcknowledgement.count({where:{orderId:f.orderId}}),0);
 const key=randomUUID(),r=await api(f.buyer,completionPath(f),'POST',command,key);assert.equal(r.status,201,JSON.stringify(r.body));assert.equal((await api(f.buyer,completionPath(f),'POST',{...command,expectedOrderVersion:command.expectedOrderVersion+1},key)).status,409);
 assert.equal((await api(f.buyer,completionPath(f),'POST',command)).status,409);assert.equal((await api(foreign,completionPath(f))).status,404);
}));
it('synthetic completion API serializes competing independent confirmations into one ACK and completion',async()=>withDeliveryCompletion(async()=>{
 const {f}=await customerDeliveryFixture(),command=await completionCommand(f),keys=[randomUUID(),randomUUID()],before=await db.auditLog.count();
 const results=await Promise.all(keys.map(k=>api(f.buyer,completionPath(f),'POST',command,k)));assert.deepEqual(results.map(r=>r.status).sort(),[201,409]);assert.equal(await db.sandboxDeliveryAcknowledgement.count({where:{orderId:f.orderId}}),1);assert.equal(await db.sandboxDeliveryCompletion.count({where:{orderId:f.orderId}}),1);assert.equal(await db.auditLog.count(),before+2);
 const winner=results.findIndex(r=>r.status===201);assert.deepEqual((await api(f.buyer,completionPath(f),'POST',command,keys[winner])).body,results[winner].body);
}));
it('synthetic completion API rechecks session before a new command and withholds a committed receipt after logout while preserving fresh-session recovery',async()=>withDeliveryCompletion(async()=>{
 const {DeliveryCompletion}=await import('../dist/finance/delivery-completion.js'),mutations=app.get(DeliveryCompletion).mutations,original=mutations.run.bind(mutations);
 const first=await customerDeliveryFixture(),command=await completionCommand(first.f),key=randomUUID();let once=true;
 mutations.run=async(...args)=>{if(once){once=false;await revokeDeliverySession(first.f.buyer);}return original(...args);};
 try{assert.equal((await api(first.f.buyer,completionPath(first.f),'POST',command,key)).status,404);}finally{mutations.run=original;}
 assert.equal(await db.sandboxDeliveryAcknowledgement.count({where:{orderId:first.f.orderId}}),0);assert.equal(await db.sandboxDeliveryCompletion.count({where:{orderId:first.f.orderId}}),0);assert.equal(await db.mutationReceipt.count({where:{actorId:first.f.buyer.id,key}}),0);
 const {f}=await customerDeliveryFixture(),body=await completionCommand(f),nextKey=randomUUID();once=true;
 mutations.run=async(...args)=>{const value=await original(...args);if(once){once=false;await revokeDeliverySession(f.buyer);}return value;};
 try{const r=await api(f.buyer,completionPath(f),'POST',body,nextKey);assert.equal(r.status,503);assert.equal(r.body.id,undefined);}finally{mutations.run=original;}
 assert.equal(await db.sandboxDeliveryCompletion.count({where:{orderId:f.orderId}}),1);const receipt=await db.mutationReceipt.findUniqueOrThrow({where:{actorId_key:{actorId:f.buyer.id,key:nextKey}}});await renewSyntheticDeliverySession(f.buyer);
 const recovered=await api(f.buyer,completionPath(f),'POST',body,nextKey);assert.equal(recovered.status,201);assert.deepEqual(recovered.body,receipt.result);
}));
it('synthetic completion preserves late whole cancellation and history without refund or freezing an inactive route',async()=>withDeliveryCompletion(async()=>{
 const {f}=await customerDeliveryFixture(),body=await completionCommand(f),key=randomUUID(),result=await api(f.buyer,completionPath(f),'POST',body,key);assert.equal(result.status,201,JSON.stringify(result.body));const route=await db.dispatchRoute.findUniqueOrThrow({where:{id:f.data.routeId}}),money=await db.sandboxFundingTransfer.count();
 const cancel=await api(f.buyer,`/orders/${f.orderId}/cancellation-requests`,'POST',{reason:'Synthetic late full-order cancellation review'});assert.equal(cancel.status,201,JSON.stringify(cancel.body));assert.equal((await db.order.findUniqueOrThrow({where:{id:f.orderId}})).status,'DELIVERED');assert.equal(await db.cancellationRequest.count({where:{orderId:f.orderId}}),1);assert.deepEqual(await db.dispatchRoute.findUniqueOrThrow({where:{id:f.data.routeId}}),route);assert.equal(await db.sandboxFundingTransfer.count(),money);assert.equal(await db.refundRecord.count({where:{returnCase:{vendorOrder:{orderId:f.orderId}}}}),0);
 assert.deepEqual((await api(f.buyer,completionPath(f),'POST',body,key)).body,result.body);assert.equal((await api(f.riderUser,completionPath(f,'RIDER'))).body.phase,'COMPLETED');
}));
it('synthetic completion rejects cancellation before confirmation and rolls back a combined customer ACK on completion failure',async()=>withDeliveryCompletion(async()=>{
 const {f}=await customerDeliveryFixture(),body=await completionCommand(f),before={order:await db.order.findUniqueOrThrow({where:{id:f.orderId}}),rider:await db.rider.findUniqueOrThrow({where:{id:f.riderId}})};
 // A transaction-local trigger failure after ACK proves atomicity of both
 // independent statement and all operational effects. Never alter public SQL.
 await db.$executeRawUnsafe(`CREATE FUNCTION owned_completion_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'P0001 owned deliberate completion rollback'; END; $$`);
 await db.$executeRawUnsafe(`CREATE TRIGGER z_owned_completion_fail BEFORE INSERT ON "SandboxDeliveryCompletion" FOR EACH ROW EXECUTE FUNCTION owned_completion_fail()`);
 try{const r=await api(f.buyer,completionPath(f),'POST',body);assert.equal(r.status,409,JSON.stringify(r.body));}finally{await db.$executeRawUnsafe('DROP TRIGGER z_owned_completion_fail ON "SandboxDeliveryCompletion"');await db.$executeRawUnsafe('DROP FUNCTION owned_completion_fail()');}
 assert.equal(await db.sandboxDeliveryAcknowledgement.count({where:{orderId:f.orderId}}),0);assert.equal(await db.sandboxDeliveryCompletion.count({where:{orderId:f.orderId}}),0);assert.deepEqual(await db.order.findUniqueOrThrow({where:{id:f.orderId}}),before.order);assert.deepEqual(await db.rider.findUniqueOrThrow({where:{id:f.riderId}}),before.rider);
 assert.equal((await api(f.buyer,`/orders/${f.orderId}/cancellation-requests`,'POST',{reason:'Synthetic cancel before completion'})).status,201);assert.equal((await api(f.buyer,completionPath(f),'POST',body)).status,409);assert.equal(await db.sandboxDeliveryAcknowledgement.count({where:{orderId:f.orderId}}),0);
}));
it('synthetic completion requires all default-off gates and never publishes action hints after write authority closes',async()=>withDeliveryCompletion(async()=>{
 const {f}=await customerDeliveryFixture(),command=await completionCommand(f);
 for(const key of ['SANDBOX_DELIVERY_COMPLETION_ENABLED','SANDBOX_DELIVERY_COMPLETION_WRITES_ENABLED','SANDBOX_DELIVERY_STATEMENTS_ENABLED','SANDBOX_DELIVERY_STATEMENTS_WRITES_ENABLED','FINANCE_SANDBOX_ENABLED','FINANCE_SANDBOX_WRITES_ENABLED','ROUTES_PROVIDER']){
  const old=process.env[key];process.env[key]=key==='ROUTES_PROVIDER'?'graphhopper':'false';
  try{assert.equal((await api(f.buyer,completionPath(f),'POST',command)).status,503);const r=await api(f.buyer,completionPath(f));if(key.includes('WRITES')){assert.equal(r.status,200);assert.equal(r.body.canCompleteHint,false);}else assert.equal(r.status,503);}finally{if(old===undefined)delete process.env[key];else process.env[key]=old;}
 }
 assert.equal(await db.sandboxDeliveryAcknowledgement.count({where:{orderId:f.orderId}}),0);assert.equal(await db.sandboxDeliveryCompletion.count({where:{orderId:f.orderId}}),0);
}));
it('synthetic completion final publication rejects a changed policy snapshot without issuing a stale command',async()=>withDeliveryCompletion(async()=>{
 const {f}=await customerDeliveryFixture(),service=app.get(PrismaService),original=service.$transaction;
 service.$transaction=async function(...args){const result=await original.apply(this,args);await db.vehiclePolicy.update({where:{regionId_vehicleType:{regionId:region.id,vehicleType:'MOTORCYCLE'}},data:{version:{increment:1}}});return result;};
 try{assert.equal((await api(f.buyer,completionPath(f))).status,409);}finally{service.$transaction=original;}
 assert.equal(await db.sandboxDeliveryAcknowledgement.count({where:{orderId:f.orderId}}),0);assert.equal(await db.sandboxDeliveryCompletion.count({where:{orderId:f.orderId}}),0);
}));
it('native synthetic completion requires a current original acceptance and refuses qualified public targets before foreign evidence lookup',async()=>{
 const {f,data}=await deliveryCompletionFixture(),job=await db.dispatchJob.findUniqueOrThrow({where:{orderId:f.orderId}}),rollback=new Error('Rollback-only native acceptance proof');
 await assert.rejects(db.$transaction(async tx=>{await tx.dispatchEvent.deleteMany({where:{jobId:job.id,action:'RIDER_ACCEPTED_ASSIGNMENT'}});await tx.sandboxDeliveryCompletion.create({data});throw rollback;}),e=>e!==rollback&&e.message.includes('Current original actors'));
 const rejected=await assert.rejects(db.$transaction(async tx=>{assert.equal((await tx.$queryRaw`SELECT sandbox_custody_owned_schema() AS owned`)[0].owned,true);
  await tx.$executeRaw`INSERT INTO public."SandboxDeliveryCompletion" (id,"protocolVersion",version,kind,"acknowledgementId","orderId","riderId","riderUserId","assignmentId","assignmentAcceptedAt","routeId","actorId","actorRole","orderVersion","routeVersion","riderOperationVersion","policyVersion","vendorOrderIds","carriedWeightAfter","carriedVolumeAfter","routeBefore","routeAfter","roadMatrix","routeProjectedAt")
   VALUES (${data.id},1,1,${data.kind},${data.acknowledgementId},${data.orderId},${data.riderId},${data.riderUserId},${data.assignmentId},${data.assignmentAcceptedAt},${data.routeId},${data.actorId},'CUSTOMER',${data.orderVersion},${data.routeVersion},${data.riderOperationVersion},${data.policyVersion},${JSON.stringify(data.vendorOrderIds)}::jsonb,0,0,${JSON.stringify(data.routeBefore)}::jsonb,${JSON.stringify(data.routeAfter)}::jsonb,${JSON.stringify(data.roadMatrix)}::jsonb,${data.routeProjectedAt})`;throw rollback;
 }),e=>e!==rollback&&e.meta?.code==='P0001'&&e.message.includes('Delivery declaration target must match the owned schema'));
 assert.equal(rejected,undefined);assert.equal(await db.sandboxDeliveryCompletion.count({where:{orderId:f.orderId}}),0);
});

it('native synthetic completion preserves unrecovered Rider COD cash and separates all four funding arrangements from delivery',async()=>{
 const {riderReservedCash}=await import('../dist/finance/rider-cash.js');
 for(const mode of ['RIDER_COD','CUSTOMER_DIRECT','PLATFORM_MERCHANT','PLATFORM_RIDER']){
  const {f,data}=await deliveryCompletionFixture(mode),order=await db.order.findUniqueOrThrow({where:{id:f.orderId}}),before={transfers:await db.sandboxFundingTransfer.count(),journal:await db.sandboxFinancialJournal.count()};
  assert.equal(await riderReservedCash(db,f.riderId,[order]),order.productsTotalPiasters);await db.sandboxDeliveryCompletion.create({data});
  assert.equal(await riderReservedCash(db,f.riderId,[]),['RIDER_COD','PLATFORM_RIDER'].includes(mode)?order.productsTotalPiasters:0);assert.equal(await db.sandboxFundingTransfer.count(),before.transfers);assert.equal(await db.sandboxFinancialJournal.count(),before.journal);
 }
});
it('synthetic shared-route completion retains every sibling carried item and forward ETA rejects provider-wait logout and safely retires both masters',{timeout:120000},async()=>withDeliveryCompletion(async()=>withHistoryDiscovery(async()=>{
 const first=await custodyFixture(),second=await custodyFixture(true,'CUSTOMER_DIRECT',{riderFixture:first}),fixtures=[first,second];
 for(let i=0;i<2;i++){
  const route=await db.dispatchRoute.findUniqueOrThrow({where:{id:first.data.routeId}}),target=fixtures.find(f=>f.orderId===route.plan.stops[0].orderId);assert.equal(route.plan.stops[0].kind,'PICKUP');assert.ok(target);
  const read=await api(target.merchant,custodyPath(target));assert.equal(read.status,200,JSON.stringify(read.body));
  const declaration=await api(target.merchant,custodyPath(target),'POST',{protocolVersion:1,expectedVendorVersion:read.body.snapshot.vendorOrderVersion,expectedRouteVersion:read.body.snapshot.routeVersion,confirm:true});assert.equal(declaration.status,201,JSON.stringify(declaration.body));
  assert.equal((await api(target.riderUser,ackPath(target),'POST',await ackCommand(target))).status,201);
 }
 const before=await db.dispatchRoute.findUniqueOrThrow({where:{id:first.data.routeId}}),target=fixtures.find(f=>f.orderId===before.plan.stops[0].orderId),other=fixtures.find(f=>f!==target);assert.equal(before.plan.stops.length,2);
 const declared=await api(target.riderUser,deliveryWritePath(target,'RIDER'),'POST',await deliveryCommand(target,target.riderUser,'RIDER'));assert.equal(declared.status,201,JSON.stringify(declared.body));
 const body=await completionCommand(target),provider=app.get(RoadRouting).provider,original=provider.matrix;let entered,release,armed=true,calls=0;const arrived=new Promise(r=>entered=r),wait=new Promise(r=>release=r);
 provider.matrix=async function(...args){calls++;const m=await original.apply(this,args);m.meters[0][1]=123;m.seconds[0][1]=3;m.meters[1][0]=999;m.seconds[1][0]=9;if(armed){armed=false;entered();await wait;}return m;};
 try{
  const pending=api(target.buyer,completionPath(target),'POST',body);await arrived;await revokeDeliverySession(target.buyer);release();const r=await pending;assert.equal(r.status,404,JSON.stringify(r.body));
  assert.equal(await db.sandboxDeliveryAcknowledgement.count({where:{orderId:target.orderId}}),0);assert.deepEqual(await db.dispatchRoute.findUniqueOrThrow({where:{id:first.data.routeId}}),before);await renewSyntheticDeliverySession(target.buyer);
  const sibling=await db.order.findUniqueOrThrow({where:{id:other.orderId},include:{vendorOrders:{include:{items:true}}}}),assignment=await db.dispatchAssignment.findUniqueOrThrow({where:{orderId:other.orderId}}),money=await db.sandboxFundingTransfer.count();
  const r2=await api(target.buyer,completionPath(target),'POST',body);assert.equal(r2.status,201,JSON.stringify(r2.body));const stored=await db.sandboxDeliveryCompletion.findUniqueOrThrow({where:{orderId:target.orderId}}),route=await db.dispatchRoute.findUniqueOrThrow({where:{id:first.data.routeId}});
  assert.deepEqual(route.plan.stops,before.plan.stops.slice(1));assert.equal(route.plan.meters,123);assert.equal(route.plan.seconds,3);assert.equal(route.plan.arrivals[other.orderId],stored.routeProjectedAt.valueOf()+3000);
  assert.equal(stored.carriedWeightAfter,sibling.vendorOrders.flatMap(v=>v.items).reduce((n,i)=>n+i.qty*i.weightGramsSnapshot,0));assert.equal(stored.carriedVolumeAfter,sibling.vendorOrders.flatMap(v=>v.items).reduce((n,i)=>n+i.qty*i.volumeCm3Snapshot,0));
  assert.deepEqual(await db.order.findUniqueOrThrow({where:{id:other.orderId},include:{vendorOrders:{include:{items:true}}}}),sibling);assert.deepEqual(await db.dispatchAssignment.findUniqueOrThrow({where:{orderId:other.orderId}}),assignment);
  assert.equal((await api(target.buyer,`/orders/${target.orderId}/cancellation-requests`,'POST',{reason:'Synthetic completed history while sibling carried'})).status,201);assert.deepEqual(await db.dispatchRoute.findUniqueOrThrow({where:{id:first.data.routeId}}),route);
  assert.equal((await api(other.riderUser,deliveryWritePath(other,'RIDER'),'POST',await deliveryCommand(other,other.riderUser,'RIDER'))).status,201);
  const callCount=calls,final=await api(other.buyer,completionPath(other),'POST',await completionCommand(other));assert.equal(final.status,201,JSON.stringify(final.body));assert.equal(calls,callCount,'A terminal dropoff has no provider road leg');assert.equal(await db.sandboxFundingTransfer.count(),money);assert.deepEqual((await db.dispatchRoute.findUniqueOrThrow({where:{id:first.data.routeId}})).plan.stops,[]);
 }finally{release();provider.matrix=original;}
})));

it('delivery discovery capabilities are default-off query-strict role-session-bound and never advertise physical or financial authority',async()=>{
 const buyer=await user(),rider=await user('RIDER');
 for(const who of [buyer,rider]){const r=await api(who,'/delivery-capabilities');assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.historyEnabled,false);assert.equal(r.body.completionHistoryEnabled,false);assert.equal(r.body.riderDeclarationEnabled,false);assert.equal(r.body.customerCompletionEnabled,false);assert.equal(r.body.physicalDeliveryVerified,false);assert.equal(r.body.financialMovement,false);assert.equal((await api(who,'/delivery-capabilities?role=CUSTOMER')).status,400);}
 for(const role of ['MERCHANT','ADMIN','FINANCE','SUPPORT'])assert.equal((await api(await user(role),'/delivery-capabilities')).status,403);
 assert.equal((await api(null,'/delivery-capabilities')).status,401);
 await withDeliveryCompletion(async()=>{const {f}=await customerDeliveryFixture();for(const who of [f.buyer,f.riderUser]){const r=await api(who,'/delivery-capabilities');assert.equal(r.status,200);assert.equal(r.body.historyEnabled,true);assert.equal(r.body.completionHistoryEnabled,true);assert.equal(r.body.riderDeclarationEnabled,who.role==='RIDER');assert.equal(r.body.customerCompletionEnabled,who.role==='CUSTOMER');}
  const old=process.env.FINANCE_SANDBOX_WRITES_ENABLED;process.env.FINANCE_SANDBOX_WRITES_ENABLED='false';try{const r=await api(f.buyer,'/delivery-capabilities');assert.equal(r.status,200);assert.equal(r.body.historyEnabled,true);assert.equal(r.body.customerCompletionEnabled,false);}finally{process.env.FINANCE_SANDBOX_WRITES_ENABLED=old;}
 });
});
it('delivery discovery paginates thirty genuine original-Rider completions and safely reuses the terminal route without exposing siblings money or location',{timeout:180000},async()=>withDeliveryCompletion(async()=>{
 const fixtures=[];
 for(let i=0;i<30;i++){const {f,data}=await deliveryCompletionFixture('CUSTOMER_DIRECT',fixtures.length?{riderFixture:fixtures[0]}:{});await db.sandboxDeliveryCompletion.create({data});fixtures.push(f);}
 const f=fixtures[0],recorded=fixtures.map(x=>x.orderId).toReversed(),before={audit:await db.auditLog.count(),transfers:await db.sandboxFundingTransfer.count(),journal:await db.sandboxFinancialJournal.count(),receipts:await db.mutationReceipt.count(),route:await db.dispatchRoute.findUniqueOrThrow({where:{id:f.data.routeId}})},provider=app.get(RoadRouting).provider,original=provider.matrix;let calls=0;
 provider.matrix=async()=>{calls++;throw Error('History must not request roads');};
 try{
  await db.rider.update({where:{id:f.riderId},data:{status:'SUSPENDED',online:false}});
  const first=await api(f.riderUser,'/rider/delivery-history-targets');assert.equal(first.status,200,JSON.stringify(first.body));assert.equal(first.body.items.length,20);assert.equal(first.body.nextBefore,first.body.items[19].orderId);
  const second=await api(f.riderUser,'/rider/delivery-history-targets?before='+first.body.nextBefore);assert.equal(second.status,200);assert.equal(second.body.items.length,10);assert.equal(second.body.nextBefore,null);assert.deepEqual([...first.body.items,...second.body.items].map(x=>x.orderId),recorded);
  for(const item of [...first.body.items,...second.body.items]){assert.deepEqual(Object.keys(item).sort(),['orderId','vendorCount','recordedAt','recordedAtCairo','phase'].sort());assert.equal(item.phase,'COMPLETED');assert.equal(item.vendorCount,1);assert.equal(Number.isNaN(Date.parse(item.recordedAt)),false);}
  assert.equal((await api(f.riderUser,'/rider/delivery-history-targets?before=foreign')).status,404);assert.equal((await api(await user('RIDER'),'/rider/delivery-history-targets?before='+first.body.nextBefore)).status,404);assert.equal((await api(f.buyer,'/rider/delivery-history-targets')).status,403);assert.equal((await api(admin,'/rider/delivery-history-targets')).status,403);
  for(const query of ['role=RIDER','limit=30','before=','before=one&before=two'])assert.equal((await api(f.riderUser,'/rider/delivery-history-targets?'+query)).status,400,query);
  const cached=await fetch(base+'/api/rider/delivery-history-targets',{headers:{Authorization:`Bearer ${tokens.get(f.riderUser.id)}`}});assert.equal(cached.status,200);assert.equal(cached.headers.get('cache-control'),'no-store');await cached.json();assert.equal(calls,0);
  assert.deepEqual({audit:await db.auditLog.count(),transfers:await db.sandboxFundingTransfer.count(),journal:await db.sandboxFinancialJournal.count(),receipts:await db.mutationReceipt.count(),route:await db.dispatchRoute.findUniqueOrThrow({where:{id:f.data.routeId}})},before);
 }finally{provider.matrix=original;}
}));
it('delivery discovery closes a logged-out session before its one-statement history publication and rechecks gates after it',async()=>withDeliveryCompletion(async()=>{
 const {f}=await customerDeliveryFixture(),service=app.get(PrismaService),original=service.$queryRaw;let entered,release,once=true;const arrived=new Promise(r=>entered=r),wait=new Promise(r=>release=r);
 service.$queryRaw=async function(...args){const sql=Array.isArray(args[0])?args[0].join(''):String(args[0]?.sql??'');if(once&&sql.includes('WITH eligible AS')){once=false;entered();await wait;}return original.apply(this,args);};
 try{const pending=api(f.riderUser,'/rider/delivery-history-targets');await arrived;await revokeDeliverySession(f.riderUser);release();const r=await pending;assert.equal(r.status,404);assert.equal(r.body.items,undefined);}finally{release();service.$queryRaw=original;}
 await renewSyntheticDeliverySession(f.riderUser);once=true;service.$queryRaw=async function(...args){const rows=await original.apply(this,args),sql=Array.isArray(args[0])?args[0].join(''):String(args[0]?.sql??'');if(once&&sql.includes('WITH eligible AS')){once=false;process.env.SANDBOX_DELIVERY_STATEMENTS_ENABLED='false';}return rows;};
 try{const r=await api(f.riderUser,'/rider/delivery-history-targets');assert.equal(r.status,503);assert.equal(r.body.items,undefined);}finally{service.$queryRaw=original;process.env.SANDBOX_DELIVERY_STATEMENTS_ENABLED='true';}
}));
