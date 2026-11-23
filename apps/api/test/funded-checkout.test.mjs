import 'reflect-metadata';
import '../dist/env.js';
import assert from 'node:assert/strict';
import { before, after, it } from 'node:test';
import { randomBytes, randomUUID } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { PrismaClient } from '@prisma/client';
import { AppModule } from '../dist/app.module.js';
import { OrdersService } from '../dist/commerce/orders.js';
import { PrismaService } from '../dist/database/prisma.service.js';
import { RoadRouting } from '../dist/logistics/routing.js';
import { hashToken } from '../dist/identity/password.js';
import { openOwnedFinanceSchema } from '../scripts/owned-finance-schema.mjs';

const names = ['DATABASE_URL','NODE_ENV','PHASE2_TEST_CHECKOUT','CUSTOMER_SANDBOX_JOURNEY_ENABLED','CUSTOMER_SANDBOX_CHECKOUT_ENABLED','FINANCE_SANDBOX_ENABLED','FINANCE_SANDBOX_WRITES_ENABLED','FINANCE_SANDBOX_MOCK_PROVIDER_ENABLED','FINANCE_SANDBOX_OUTGOING_ENABLED','ROUTES_PROVIDER','DISPATCH_WORKER_ENABLED','LOGISTICS_DISPATCH_ENABLED'];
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
  process.env.DATABASE_URL=lab.databaseUrl;process.env.NODE_ENV='test';process.env.ROUTES_PROVIDER='disabled';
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
    const f=await fixture(),service=app.get(PrismaService),original=service.$queryRaw.bind(service);let calls=0,entered,release;
    const arrived=new Promise(r=>{entered=r;}),wait=new Promise(r=>{release=r;});
    service.$queryRaw=async(...args)=>{const result=await original(...args);const sql=Array.isArray(args[0])?args[0].join(''):String(args[0]?.sql??'');if(sql.includes('current_schema()')&&++calls===3){entered();await wait;}return result;};
    const key=randomUUID();
    try{const pending=kind==='review'?api(f.buyer,`/customer/sandbox-journey/checkout-review?quoteId=${f.quote.id}`):checkout(f,key);await arrived;await db.user.update({where:{id:f.buyer.id},data:{role:'SUPPORT'}});release();const result=await pending;assert.equal(result.status,403);assert.equal(result.body.branches,undefined);assert.equal(result.body.fundingConsents,undefined);}
    finally{release();service.$queryRaw=original;await db.user.update({where:{id:f.buyer.id},data:{role:'CUSTOMER'}});}
    if(kind==='checkout'){assert.equal((await checkout(f,key)).status,201);assert.equal(await db.order.count({where:{customerId:f.buyer.id}}),1);}
  }
});
it('advertises only current owned sandbox checkout capability and rechecks customer after its hint probe',async()=>{
  const f=await fixture(),path='/customer/sandbox-journey/capabilities';let view=await api(f.buyer,path);assert.equal(view.status,200);assert.equal(view.body.checkoutEnabled,false);assert.equal(view.body.sandboxCheckoutEnabled,true);
  try{process.env.CUSTOMER_SANDBOX_CHECKOUT_ENABLED='false';view=await api(f.buyer,path);assert.equal(view.status,200);assert.equal(view.body.quoteEnabled,true);assert.equal(view.body.sandboxCheckoutEnabled,false);}finally{process.env.CUSTOMER_SANDBOX_CHECKOUT_ENABLED='true';}
  const service=app.get(PrismaService),original=service.$queryRaw.bind(service);let entered,release;const arrived=new Promise(r=>{entered=r;}),wait=new Promise(r=>{release=r;});
  service.$queryRaw=async(...args)=>{const result=await original(...args);entered();await wait;return result;};
  try{const pending=api(f.buyer,path);await arrived;await db.user.update({where:{id:f.buyer.id},data:{role:'SUPPORT'}});release();const result=await pending;assert.equal(result.status,403);assert.equal(result.body.sandboxCheckoutEnabled,undefined);}finally{release();service.$queryRaw=original;await db.user.update({where:{id:f.buyer.id},data:{role:'CUSTOMER'}});}
});
