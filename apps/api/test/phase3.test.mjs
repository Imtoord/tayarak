import 'reflect-metadata';
import '../dist/env.js';
import assert from 'node:assert/strict';
import { before, beforeEach, after, describe, it } from 'node:test';
import { randomBytes, randomUUID } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { PrismaClient } from '@prisma/client';
import { AppModule } from '../dist/app.module.js';
import { RoadRouting, GraphHopperProvider } from '../dist/logistics/routing.js';
import { DispatchService } from '../dist/logistics/dispatch.js';
import { PrismaService } from '../dist/database/prisma.service.js';
import { DirectionsRouting } from '../dist/logistics/directions.js';
import { RouteViews } from '../dist/logistics/route-views.js';
import { hashPassword, hashToken } from '../dist/identity/password.js';

if (!process.env.TEST_DATABASE_URL || !new URL(process.env.TEST_DATABASE_URL).pathname.endsWith('_test')) throw new Error('Isolated test DB required');
if (new URL(process.env.DATABASE_URL).pathname === new URL(process.env.TEST_DATABASE_URL).pathname) throw new Error('Separate test DB required');
process.env.DATABASE_URL=process.env.TEST_DATABASE_URL; process.env.NODE_ENV='test'; process.env.PHASE2_TEST_CHECKOUT='true';
const db=new PrismaClient(); const prefix=`phase3-${randomUUID()}`; const tokens=new Map();
let app,base,region,foreignRegion,admin,foreignAdmin,merchant,products,branches,hash,routing;
const policyDefaults={ maxOrders:3,maxWeightGrams:10000,maxVolumeCm3:10000,cargoClasses:['GENERAL','CHEMICAL'],incompatibleCargoPairs:['GENERAL:CHEMICAL'],maxCashPiasters:100000,maxDetourSeconds:600,maxDetourBps:10000,maxReadyWaitSeconds:300,maxDeliverySeconds:7200,offerTtlSeconds:30,groupSize:2,quoteTtlSeconds:120,locationMaxAgeSeconds:60,routeMaxAgeSeconds:120,
  // These tests place Riders up to 22 km from the shops and are not about the growing circle (search-radius.test.mjs):
  // one circle of 30 km from the start keeps them all in it at once.
  searchStartMeters:30000,searchStepMeters:1000,searchStepSeconds:1,searchMaxMeters:30000 };
const mock={ mode:'ok', async matrix(points,vehicle) {
  if(this.mode==='fail') throw new Error('upstream failed');
  const seconds=points.map(a=>points.map(b=>a.lat===b.lat&&a.lng===b.lng?0:(100+Math.abs(Math.round((a.lat-b.lat)*1000))*10)*(this.mode==='slow'?1000:1)));
  const meters=seconds.map(r=>r.map(s=>s*5));
  if(this.mode==='missing') meters[0][Math.min(1,points.length-1)]=null;
  return {meters,seconds,provider:'SYNTHETIC_ROAD_GRAPH_TEST_ONLY',profile:`test-${vehicle}`,isMock:true,obtainedAt:this.mode==='stale'?Date.now()-999999:Date.now()};
} };
async function user(role='CUSTOMER',extra={}) {
  const u=await db.user.create({data:{phone:'+1995'+String(BigInt('0x'+randomBytes(5).toString('hex'))).padStart(13,'0').slice(-10),displayName:prefix,role,passwordHash:hash,...extra}});
  const t=randomBytes(32).toString('base64url'); tokens.set(u.id,t); await db.authSession.create({data:{userId:u.id,tokenHash:hashToken(t),expiresAt:new Date(Date.now()+3600000)}}); return u;
}
async function api(actor,path,method='GET',body,key=randomUUID()) {
  const r=await fetch(base+'/api'+path,{method,headers:{...(actor?{Authorization:`Bearer ${tokens.get(actor.id)}`}:{ }),...(body===undefined?{}:{'Content-Type':'application/json'}),'Idempotency-Key':key},body:body===undefined?undefined:JSON.stringify(body)});
  const raw=await r.text(); return {status:r.status,body:raw?JSON.parse(raw):undefined};
}
async function policy(kind='MOTORCYCLE',changes={}) {
  const current=await db.vehiclePolicy.findUnique({where:{regionId_vehicleType:{regionId:region.id,vehicleType:kind}}});
  const r=await api(admin,`/admin/regions/${region.id}/vehicles/${kind}/policy`,'PUT',{...policyDefaults,...changes,expectedVersion:current?.version??0,reason:'Synthetic test policy'}); assert.equal(r.status,200,JSON.stringify(r)); return r.body;
}
async function rider(point=30.001,changes={}) {
  const u=await user('RIDER'); const body={userId:u.id,regionId:region.id,vehicleType:'MOTORCYCLE',status:'ACTIVE',capacityWeightGrams:10000,capacityVolumeCm3:10000,cargoClasses:['GENERAL','CHEMICAL'],maxOrdersOverride:null,cashLimitPiasters:100000,expectedVersion:0,reason:'Synthetic rider setup',...changes};
  const created=await api(admin,'/admin/riders','PUT',body); assert.equal(created.status,200,JSON.stringify(created));
  assert.equal((await api(u,'/rider/availability','POST',{online:true,locationConsent:true})).status,201);
  assert.equal((await api(u,'/rider/location','POST',{latitude:point,longitude:31})).status,201);
  return {user:u,id:created.body.id,body};
}
async function cart(buyer,count=1,qty=1,items=products) {
  let c=(await api(buyer,'/cart','POST',{regionId:region.id})).body;
  for(const p of items.slice(0,count)) {const r=await api(buyer,`/cart/items/${p.id}`,'PUT',{qty,expectedVersion:c.version}); assert.equal(r.status,200,JSON.stringify(r));c=r.body;}
  return c;
}
async function quoted(buyer,count=1,kind='MOTORCYCLE',destination=30.05,qty=1,items=products) {
  const c=await cart(buyer,count,qty,items); const input={cartVersion:c.version,vehicleType:kind,destinationText:'Synthetic delivery address',destinationLat:destination,destinationLng:31,locationConsent:true};
  const q=await api(buyer,'/quotes','POST',input); return {q,c,input};
}
async function order(count=1,kind='MOTORCYCLE',destination=30.05,items=products) {
  const buyer=await user(); const {q,c,input}=await quoted(buyer,count,kind,destination,1,items); assert.equal(q.status,201,JSON.stringify(q));
  const create=await api(buyer,'/orders','POST',{cartVersion:c.version,destinationText:input.destinationText,destinationLat:input.destinationLat,destinationLng:input.destinationLng,quoteId:q.body.id});
  assert.equal(create.status,201,JSON.stringify(create)); return {buyer,id:create.body.id,quote:q.body,body:create.body};
}
async function match(o) { const r=await api(admin,`/admin/dispatch/orders/${o.id}/match`,'POST',{reason:'Synthetic dispatch'}); assert.equal(r.status,201,JSON.stringify(r)); return r.body; }
async function accept(r,job,key) { const offer=job.offers.find(o=>o.riderId===r.id&&o.state==='OFFERED'); assert.ok(offer,JSON.stringify(job)); return api(r.user,`/dispatch/offers/${offer.id}/accept`,'POST',{},key); }

describe('Phase 3 road quotes and hybrid multi-master dispatch (mock routing, real PostgreSQL)',{concurrency:false},()=>{
  before(async()=>{
    hash=await hashPassword(randomBytes(24).toString('base64url'));
    region=await db.region.create({data:{name:prefix,slug:prefix}});foreignRegion=await db.region.create({data:{name:prefix,slug:prefix+'-foreign'}});
    admin=await user('ADMIN',{regions:{create:{regionId:region.id}}});foreignAdmin=await user('ADMIN',{regions:{create:{regionId:foreignRegion.id}}});
    products=[];branches=[];
    for(let i=1;i<=30;i++) {
      const v=await db.vendor.create({data:{name:prefix+'-'+i,category:'GROCERY',branches:{create:{regionId:region.id,label:'Synthetic branch',addressText:'Synthetic',latitude:30+i/1000,longitude:31,readyInSeconds:0}}},include:{branches:true}});
      branches.push(v.branches[0]);products.push(await db.product.create({data:{branchId:v.branches[0].id,name:'Synthetic cargo',pricePiasters:100,stockQuantity:10000,isApproved:true,weightGrams:100,volumeCm3:100,cargoClass:'GENERAL'}}));
    }
    merchant=await user('MERCHANT',{branches:{create:{branchId:branches[0].id}}});
    app=await NestFactory.create(AppModule,{logger:false});await app.listen(0,'127.0.0.1');base=await app.getUrl();routing=app.get(RoadRouting);
    // Replace only the provider dependency in this isolated test application.
    routing.provider=mock;
    for(const v of ['BICYCLE','MOTORCYCLE','TUKTUK','CAR']) {
      await policy(v);
      assert.equal((await api(admin,`/admin/regions/${region.id}/vehicles/${v}/tariffs`,'POST',{basePiasters:1000,perStartedKmPiasters:200,extraPickupPiasters:100,minPiasters:1000,commissionBps:2000,reason:'Synthetic tariff'})).status,201);
    }
  },{timeout:120000});
  beforeEach(async()=>{mock.mode='ok';await db.rider.updateMany({where:{regionId:region.id},data:{online:false}});await policy();});
  after(async()=>{
    if(app) await app.close();
    const ids=(await db.user.findMany({where:{displayName:prefix},select:{id:true}})).map(u=>u.id);
    const rid=(await db.rider.findMany({where:{userId:{in:ids}},select:{id:true}})).map(r=>r.id);
    await db.$transaction(async tx=>{
      await tx.dispatchEvent.deleteMany({where:{job:{regionId:region.id}}});await tx.dispatchOffer.deleteMany({where:{job:{regionId:region.id}}});await tx.dispatchJob.deleteMany({where:{regionId:region.id}});
      await tx.dispatchAssignment.deleteMany({where:{order:{regionId:region.id}}});await tx.dispatchRoute.deleteMany({where:{riderId:{in:rid}}});
      await tx.merchantPayment.deleteMany({where:{riderId:{in:rid}}});await tx.cancellationRequest.deleteMany({where:{order:{regionId:region.id}}});
      await tx.orderItem.deleteMany({where:{vendorOrder:{order:{regionId:region.id}}}});await tx.vendorOrder.deleteMany({where:{order:{regionId:region.id}}});await tx.order.deleteMany({where:{regionId:region.id}});
      await tx.deliveryQuote.deleteMany({where:{regionId:region.id}});await tx.cart.deleteMany({where:{customerId:{in:ids}}});await tx.product.deleteMany({where:{branch:{regionId:region.id}}});
      await tx.branchMembership.deleteMany({where:{userId:{in:ids}}});await tx.regionMembership.deleteMany({where:{userId:{in:ids}}});await tx.vendorBranch.deleteMany({where:{regionId:region.id}});await tx.vendor.deleteMany({where:{name:{startsWith:prefix}}});
      await tx.rider.deleteMany({where:{id:{in:rid}}});await tx.pricingRule.deleteMany({where:{regionId:region.id}});await tx.vehiclePolicy.deleteMany({where:{regionId:region.id}});
      await tx.auditLog.deleteMany({where:{actorId:{in:ids}}});await tx.mutationReceipt.deleteMany({where:{actorId:{in:ids}}});await tx.user.deleteMany({where:{id:{in:ids}}});await tx.region.deleteMany({where:{id:{in:[region.id,foreignRegion.id]}}});
    },{timeout:30000});await db.$disconnect();
  },{timeout:40000});
  for(const count of [1,4,30]) it(`quotes real provider-shaped road matrices for ${count} vendors without a vendor cap`,async()=>{
    const o=await order(count);const stored=await db.order.findUniqueOrThrow({where:{id:o.id},include:{quote:true}});
    assert.equal(stored.quote.isMock,true);assert.equal(stored.quote.routeMeters,o.quote.routeMeters);
    assert.equal(stored.deliveryFeePiasters,1000+Math.ceil(o.quote.routeMeters/1000)*200+(count-1)*100);
    assert.equal((await api(o.buyer,`/orders/${o.id}`)).body.deliveryFeePiasters,stored.deliveryFeePiasters);
    assert.equal(stored.commissionPiasters,Math.floor(stored.deliveryFeePiasters*0.2));assert.equal(stored.productsTotalPiasters,count*100);
    assert.equal((await db.vendorOrder.count({where:{orderId:o.id}})),count);assert.equal((await db.deliveryTrip.count({where:{orderId:o.id}})),0);
    await assert.rejects(db.deliveryQuote.update({where:{id:stored.quoteId},data:{feePiasters:1}}));await assert.rejects(db.order.update({where:{id:o.id},data:{deliveryFeePiasters:1}}));
  });
  it('supports all four vehicle classes and preserves old tariff snapshots after admin changes',async()=>{
    for(const kind of ['BICYCLE','MOTORCYCLE','TUKTUK','CAR']) assert.equal((await order(1,kind)).quote.vehicleType,kind);
    const buyer=await user();const {q,c,input}=await quoted(buyer);assert.equal(q.status,201);
    await api(admin,`/admin/regions/${region.id}/vehicles/MOTORCYCLE/tariffs`,'POST',{basePiasters:9000,perStartedKmPiasters:100,extraPickupPiasters:100,minPiasters:9000,commissionBps:1000,reason:'Changed future tariff'});
    const result=await api(buyer,'/orders','POST',{cartVersion:c.version,destinationText:input.destinationText,destinationLat:input.destinationLat,destinationLng:31,quoteId:q.body.id});assert.equal(result.status,201);
    assert.equal((await db.order.findUniqueOrThrow({where:{id:result.body.id}})).deliveryFeePiasters,q.body.deliveryFeePiasters);
    await assert.rejects(db.pricingRule.update({where:{id:(await db.deliveryQuote.findUniqueOrThrow({where:{id:q.body.id}})).tariffId},data:{commissionBps:1}}));
  });
  it('rejects fake price/distance, unknown cargo, absent consent, stale and foreign quotes',async()=>{
    const buyer=await user();const {q,c,input}=await quoted(buyer);assert.equal(q.status,201);
    assert.equal((await api(buyer,'/quotes','POST',{...input,routeMeters:1})).status,400);
    assert.equal((await api(buyer,'/quotes','POST',{...input,locationConsent:false})).status,409);
    const other=await user();const oc=await cart(other);assert.equal((await api(other,'/orders','POST',{cartVersion:oc.version,destinationText:input.destinationText,destinationLat:input.destinationLat,destinationLng:31,quoteId:q.body.id})).status,404);
    const old=await db.deliveryQuote.findUniqueOrThrow({where:{id:q.body.id}});const {id,createdAt,expiresAt,...copy}=old;
    const expired=await db.deliveryQuote.create({data:{...copy,createdAt:new Date(Date.now()-300000),expiresAt:new Date(Date.now()-1000)}});
    assert.equal((await api(buyer,'/orders','POST',{cartVersion:c.version,destinationText:input.destinationText,destinationLat:input.destinationLat,destinationLng:31,quoteId:expired.id})).status,409);
    await db.product.update({where:{id:products[0].id},data:{weightGrams:null}});
    try{assert.equal((await api(buyer,'/quotes','POST',input)).status,409);}finally{await db.product.update({where:{id:products[0].id},data:{weightGrams:100}});}
  });
  it('replays quote retries without another provider call and invalidates changed carts',async()=>{
    const buyer=await user();const c=await cart(buyer);const input={cartVersion:c.version,vehicleType:'MOTORCYCLE',destinationText:'Synthetic delivery address',destinationLat:30.05,destinationLng:31,locationConsent:true};const key=randomUUID();
    const first=await api(buyer,'/quotes','POST',input,key);assert.equal(first.status,201);mock.mode='fail';
    assert.deepEqual(await api(buyer,'/quotes','POST',input,key),first);mock.mode='ok';
    const updated=(await api(buyer,`/cart/items/${products[0].id}`,'PUT',{qty:2,expectedVersion:c.version})).body;
    assert.equal((await api(buyer,'/orders','POST',{cartVersion:updated.version,destinationText:input.destinationText,destinationLat:30.05,destinationLng:31,quoteId:first.body.id})).status,409);
    assert.equal(await db.order.count({where:{customerId:buyer.id}}),0);
  });
  it('rechecks current customer authority after an in-flight road quote before persisting or returning it',async()=>{
    const buyer=await user(),c=await cart(buyer),key=randomUUID(),input={cartVersion:c.version,vehicleType:'MOTORCYCLE',destinationText:'Synthetic delayed quote',destinationLat:30.05,destinationLng:31,locationConsent:true},original=mock.matrix;let release,entered;const arrived=new Promise(r=>{entered=r;}),waiting=new Promise(r=>{release=r;});
    mock.matrix=async(...args)=>{const result=await original.apply(mock,args);entered();await waiting;return result;};
    try{const request=api(buyer,'/quotes','POST',input,key);await arrived;await db.user.update({where:{id:buyer.id},data:{role:'SUPPORT'}});release();const denied=await request;assert.equal(denied.status,403,JSON.stringify(denied.body));assert.equal(await db.deliveryQuote.count({where:{customerId:buyer.id}}),0);assert.equal(await db.mutationReceipt.count({where:{actorId:buyer.id,key}}),0);}
    finally{release();mock.matrix=original;await db.user.update({where:{id:buyer.id},data:{role:'CUSTOMER'}});}
  });
  it('rejects quote grand-total overflow even when goods and delivery are separately supported integer piasters',async()=>{
    const old=await db.product.findUniqueOrThrow({where:{id:products[0].id}});await policy('MOTORCYCLE',{maxCashPiasters:2147483647});await db.product.update({where:{id:old.id},data:{pricePiasters:2147483000}});
    try{const buyer=await user(),c=await cart(buyer),key=randomUUID(),input={cartVersion:c.version,vehicleType:'MOTORCYCLE',destinationText:'Synthetic overflow boundary',destinationLat:30.05,destinationLng:31,locationConsent:true};assert.equal((await api(buyer,'/quotes','POST',input,key)).status,409);assert.equal(await db.deliveryQuote.count({where:{customerId:buyer.id}}),0);assert.equal(await db.mutationReceipt.count({where:{actorId:buyer.id,key}}),0);}
    finally{await db.product.update({where:{id:old.id},data:{pricePiasters:old.pricePiasters}});await policy();}
  });
  it('keeps customer synthetic-journey gates closed outside explicit test and disabled-live-routing configuration',async()=>{
    const buyer=await user(),c=await cart(buyer),input={cartVersion:c.version,vehicleType:'MOTORCYCLE',destinationText:'Synthetic gated preview',destinationLat:30.05,destinationLng:31,locationConsent:true},keys=['CUSTOMER_SANDBOX_JOURNEY_ENABLED','ROUTES_PROVIDER','NODE_ENV','DATABASE_URL'],saved=keys.map(k=>process.env[k]),original=mock.matrix;let calls=0;mock.matrix=async(...args)=>{calls++;return original.apply(mock,args);};
    try{for(const change of [{CUSTOMER_SANDBOX_JOURNEY_ENABLED:'false'},{NODE_ENV:'production'},{ROUTES_PROVIDER:'graphhopper'},{DATABASE_URL:new URL(saved[3]).href.replace('_test','_dev')}]){Object.assign(process.env,{CUSTOMER_SANDBOX_JOURNEY_ENABLED:'true',ROUTES_PROVIDER:'disabled',NODE_ENV:'test',DATABASE_URL:saved[3]},change);const cap=await api(buyer,'/customer/sandbox-journey/capabilities');assert.equal(cap.status,200);assert.equal(cap.body.quoteEnabled,false);assert.equal(cap.body.checkoutEnabled,false);assert.deepEqual(cap.body.configuredVehicles,[]);assert.equal((await api(buyer,'/customer/sandbox-journey/quotes','POST',input)).status,503);}assert.equal(calls,0);assert.equal((await api(admin,'/customer/sandbox-journey/capabilities')).status,403);assert.equal((await api(null,'/customer/sandbox-journey/capabilities')).status,401);}
    finally{keys.forEach((k,n)=>{if(saved[n]===undefined)delete process.env[k];else process.env[k]=saved[n];});mock.matrix=original;}
  });
  it('previews synthetic server quotes for four configured vehicles and1/4/30 merchants with exact totals and no checkout',async()=>{
    const saved=[process.env.CUSTOMER_SANDBOX_JOURNEY_ENABLED,process.env.ROUTES_PROVIDER];process.env.CUSTOMER_SANDBOX_JOURNEY_ENABLED='true';process.env.ROUTES_PROVIDER='disabled';
    try{for(const count of [1,4,30]){const buyer=await user(),c=await cart(buyer,count),cap=await api(buyer,'/customer/sandbox-journey/capabilities');assert.equal(cap.status,200);assert.equal(cap.body.quoteEnabled,true);assert.equal(cap.body.cartVersion,c.version);assert.deepEqual(cap.body.configuredVehicles,['BICYCLE','MOTORCYCLE','TUKTUK','CAR']);for(const vehicleType of cap.body.configuredVehicles){const input={cartVersion:c.version,vehicleType,destinationText:'Synthetic customer preview',destinationLat:30.05,destinationLng:31,locationConsent:true},r=await api(buyer,'/customer/sandbox-journey/quotes','POST',input);assert.equal(r.status,201,JSON.stringify(r));assert.equal(r.body.currency,'EGP');assert.equal(r.body.vendorCount,count);assert.equal(r.body.grandTotalPiasters,r.body.productsTotalPiasters+r.body.deliveryFeePiasters);assert.equal(r.body.isMock,true);assert.equal(r.body.isSandbox,true);assert.equal(r.body.checkoutEnabled,false);assert.equal(r.body.finalCheckoutAvailable,false);assert(!/destination|customerId|fingerprint|consentAt|tariffId|commission/.test(JSON.stringify(r.body)));}assert.equal(await db.order.count({where:{customerId:buyer.id}}),0);}}
    finally{for(const [n,k]of ['CUSTOMER_SANDBOX_JOURNEY_ENABLED','ROUTES_PROVIDER'].entries()){if(saved[n]===undefined)delete process.env[k];else process.env[k]=saved[n];}}
  });
  it('separates synthetic quote commands from ordinary quote keys and refuses nonmock injected road results',async()=>{
    const saved=[process.env.CUSTOMER_SANDBOX_JOURNEY_ENABLED,process.env.ROUTES_PROVIDER],original=mock.matrix;process.env.CUSTOMER_SANDBOX_JOURNEY_ENABLED='true';process.env.ROUTES_PROVIDER='disabled';
    try{const buyer=await user(),c=await cart(buyer),input={cartVersion:c.version,vehicleType:'MOTORCYCLE',destinationText:'Synthetic exact quote',destinationLat:30.05,destinationLng:31,locationConsent:true},generalKey=randomUUID();assert.equal((await api(buyer,'/quotes','POST',input,generalKey)).status,201);assert.equal((await api(buyer,'/customer/sandbox-journey/quotes','POST',input,generalKey)).status,409);const key=randomUUID(),first=await api(buyer,'/customer/sandbox-journey/quotes','POST',input,key);assert.equal(first.status,201);mock.mode='fail';assert.deepEqual(await api(buyer,'/customer/sandbox-journey/quotes','POST',input,key),first);mock.mode='ok';mock.matrix=async(...args)=>({...await original.apply(mock,args),isMock:false});const count=await db.deliveryQuote.count({where:{customerId:buyer.id}});assert.equal((await api(buyer,'/customer/sandbox-journey/quotes','POST',input)).status,503);assert.equal(await db.deliveryQuote.count({where:{customerId:buyer.id}}),count);assert.equal((await api(buyer,'/customer/sandbox-journey/quotes','POST',{...input,grandTotalPiasters:1})).status,400);}
    finally{mock.mode='ok';mock.matrix=original;for(const [n,k]of ['CUSTOMER_SANDBOX_JOURNEY_ENABLED','ROUTES_PROVIDER'].entries()){if(saved[n]===undefined)delete process.env[k];else process.env[k]=saved[n];}}
  });
  it('rechecks synthetic customer capability authority after a consistent snapshot',async()=>{
    const buyer=await user();await cart(buyer);const saved=[process.env.CUSTOMER_SANDBOX_JOURNEY_ENABLED,process.env.ROUTES_PROVIDER];process.env.CUSTOMER_SANDBOX_JOURNEY_ENABLED='true';process.env.ROUTES_PROVIDER='disabled';const service=app.get(PrismaService),original=service.$transaction.bind(service);let release,entered;const arrived=new Promise(r=>{entered=r;}),waiting=new Promise(r=>{release=r;});service.$transaction=async(...args)=>{const v=await original(...args);entered();await waiting;return v;};
    try{const request=api(buyer,'/customer/sandbox-journey/capabilities');await arrived;await db.user.update({where:{id:buyer.id},data:{role:'SUPPORT'}});release();const denied=await request;assert.equal(denied.status,403);assert.equal(denied.body.configuredVehicles,undefined);}
    finally{release();service.$transaction=original;await db.user.update({where:{id:buyer.id},data:{role:'CUSTOMER'}});for(const [n,k]of ['CUSTOMER_SANDBOX_JOURNEY_ENABLED','ROUTES_PROVIDER'].entries()){if(saved[n]===undefined)delete process.env[k];else process.env[k]=saved[n];}}
  });
  it('fails safely on missing, stale, failed or production mock routing',async()=>{
    for(const mode of ['missing','stale','fail']) {mock.mode=mode;const result=await quoted(await user());assert.equal(result.q.status,503);}
    mock.mode='ok';process.env.NODE_ENV='production';try{await assert.rejects(routing.matrix([{lat:30,lng:31},{lat:30.01,lng:31}],'MOTORCYCLE'));}finally{process.env.NODE_ENV='test';}
    const buyer=await user();const c=await cart(buyer);process.env.NODE_ENV='production';try{assert.equal((await api(buyer,'/orders','POST',{cartVersion:c.version})).status,503);}finally{process.env.NODE_ENV='test';}
  });
  it('offers every Rider who can take it at once, ranked by road ETA; the first to accept wins (open offers)',async()=>{
    const near=await rider(30.001),far=await rider(30.1);const o=await order();const job=await match(o);
    assert.equal(job.state,'GROUP');assert.deepEqual(job.offers.map(f=>f.riderId).sort(),[near.id,far.id].sort());
    const mine=job.offers.find(f=>f.riderId===near.id),theirs=job.offers.find(f=>f.riderId===far.id);
    assert.ok(mine.scoreSeconds<=theirs.scoreSeconds,'the nearer Rider ranks first');
    assert.ok(new Date(mine.expiresAt)-Date.now()>30*60_000,'it stays until somebody accepts, not a minute');
    assert.equal((await api(far.user,`/dispatch/offers/${mine.id}/accept`,'POST',{})).status,404);
    const incoming=(await api(near.user,'/rider/self')).body;assert.equal(incoming.activeMasterOrderCount,0);assert.equal(incoming.route,null);assert.ok(!JSON.stringify(incoming.offers).includes('destination'));
    const key=randomUUID();const accepted=await accept(near,job,key);assert.equal(accepted.status,201);assert.deepEqual(await accept(near,job,key),accepted);
    assert.equal((await api(near.user,'/rider/self')).body.activeMasterOrderCount,1);
    const late=await api(far.user,`/dispatch/offers/${theirs.id}/accept`,'POST',{});
    assert.equal(late.status,409);assert.equal(late.body.message,'Another Rider already took this order');
    assert.ok(!(await api(far.user,'/rider/self')).body.offers.some(f=>f.job.orderId===o.id),'it left the other screens');
  });
  // Names and addresses are for the Rider who carries the goods, not for the region map.
  const withoutPlaces=body=>({...body,route:{...body.route,stops:body.route.stops.map(({title:_title,address:_address,...stop})=>stop)}});
  it('exposes accepted route only to its rider or scoped admin, with geometry disabled by default',async()=>{
    const assigned=await rider(), outsider=await rider(30.1), o=await order(4);const job=await match(o);
    assert.equal((await api(assigned.user,'/rider/route')).body.geometryState,'NO_ROUTE');
    assert.equal((await accept(assigned,job)).status,201);
    const result=await api(assigned.user,'/rider/route');assert.equal(result.status,200);assert.equal(result.body.route.stops.length,5);assert.equal(result.body.route.geometry,null);assert.equal(result.body.geometryState,'DISABLED');
    assert.equal(result.body.route.mode,'SANDBOX');assert.equal(result.body.finalCheckoutAvailable,false);
    const scoped=await api(admin,`/admin/riders/${assigned.id}/route`);assert.deepEqual(scoped.body,withoutPlaces(result.body));assert.ok(result.body.route.stops.every(stop=>stop.title&&stop.address));assert.ok(scoped.body.route.stops.every(stop=>!('title' in stop)&&!('address' in stop)));
    assert.equal((await api(foreignAdmin,`/admin/riders/${assigned.id}/route`)).status,404);
    for(const actor of [o.buyer,merchant,outsider.user]) assert.equal((await api(actor,`/admin/riders/${assigned.id}/route`)).status,403);
    assert.equal((await api(null,`/admin/riders/${assigned.id}/route`)).status,401);
    assert.equal((await api(outsider.user,'/rider/route')).body.route,null);
    assert.equal((await api(o.buyer,'/rider/route')).status,403);
  });
  it('uses mocked ordered directions on accepted routes and hides stale/withdrawn locations',async()=>{
    const assigned=await rider(), o=await order(4);assert.equal((await accept(assigned,await match(o))).status,201);
    const directions=app.get(DirectionsRouting), original=directions.provider, flag=process.env.ROUTE_GEOMETRY_ENABLED;let calls=0;
    directions.provider={directions:async(points,vehicle)=>{calls++;return {coordinates:points.map(p=>[p.lng,p.lat]),snappedWaypoints:points.map(p=>[p.lng,p.lat]),meters:1000,seconds:100,provider:'SYNTHETIC_DIRECTIONS_TEST_ONLY',profile:`test-${vehicle}`,obtainedAt:Date.now(),isMock:true};}};
    process.env.ROUTE_GEOMETRY_ENABLED='true';
    try{
      const view=await api(assigned.user,'/rider/route');assert.equal(view.status,200);assert.equal(view.body.geometryState,'AVAILABLE');assert.equal(view.body.route.geometry.coordinates.length,6);assert.equal(view.body.route.geometry.isMock,true);
      assert.deepEqual((await api(admin,`/admin/riders/${assigned.id}/route`)).body,withoutPlaces(view.body));assert.equal(calls,1);
      await db.rider.update({where:{id:assigned.id},data:{locationAt:new Date(Date.now()-120000),operationVersion:{increment:1}}});
      const stale=await api(assigned.user,'/rider/route');assert.equal(stale.body.geometryState,'STALE');assert.equal(stale.body.route.geometry,null);assert.equal(stale.body.route.riderLocation,null);assert.equal(calls,1);
      assert.equal((await api(assigned.user,'/rider/availability','POST',{online:false,locationConsent:false})).status,201);
      assert.equal((await api(admin,`/admin/riders/${assigned.id}/route`)).body.route.riderLocation,null);
    }finally{directions.provider=original;if(flag===undefined)delete process.env.ROUTE_GEOMETRY_ENABLED;else process.env.ROUTE_GEOMETRY_ENABLED=flag;}
  });
  it('times an aging route again from the fresh position, same stops in the same order, and leaves a stale position alone',async()=>{
    const assigned=await rider(), o=await order(4);assert.equal((await accept(assigned,await match(o))).status,201);
    const route=await db.dispatchRoute.findUniqueOrThrow({where:{riderId:assigned.id}}),old=Date.now()-100000;
    const aged={...route.plan,road:{...route.plan.road,obtainedAt:old}};
    // Older than half of routeMaxAgeSeconds (120 s) but the Rider's position is stale: nothing changes.
    await db.$executeRaw`UPDATE "DispatchRoute" SET plan=${JSON.stringify(aged)}::jsonb, "updatedAt"=now()-interval '100 seconds' WHERE id=${route.id}`;
    await db.rider.update({where:{id:assigned.id},data:{locationAt:new Date(Date.now()-120000)}});
    assert.equal((await api(admin,`/admin/dispatch/tick/${region.id}`,'POST',{})).status,201);
    assert.equal((await db.dispatchRoute.findUniqueOrThrow({where:{riderId:assigned.id}})).plan.road.obtainedAt,old);
    // Fresh position: the plan is timed again from there, same stops and order, and the version is unchanged.
    await db.rider.update({where:{id:assigned.id},data:{locationAt:new Date()}});
    assert.equal((await api(admin,`/admin/dispatch/tick/${region.id}`,'POST',{})).status,201);
    const after=await db.dispatchRoute.findUniqueOrThrow({where:{riderId:assigned.id}});
    assert.ok(after.plan.road.obtainedAt>Date.now()-15000);assert.equal(after.version,route.version);
    assert.deepEqual(after.plan.stops.map(s=>s.key),route.plan.stops.map(s=>s.key));
    assert.ok(after.plan.stops.every(s=>after.plan.arrivals[s.key]>Date.now()-15000));
    // A fresh plan is left alone (no provider call each round).
    const keep=after.plan.road.obtainedAt;assert.equal((await api(admin,`/admin/dispatch/tick/${region.id}`,'POST',{})).status,201);
    assert.equal((await db.dispatchRoute.findUniqueOrThrow({where:{riderId:assigned.id}})).plan.road.obtainedAt,keep);
  });
  it('rechecks cancellation and grant revocation after an in-flight directions call',async()=>{
    const assigned=await rider(), o=await order();assert.equal((await accept(assigned,await match(o))).status,201);
    const directions=app.get(DirectionsRouting), original=directions.provider, flag=process.env.ROUTE_GEOMETRY_ENABLED;
    process.env.ROUTE_GEOMETRY_ENABLED='true';let entered,release;
    const begun=new Promise(resolve=>{entered=resolve;}),paused=new Promise(resolve=>{release=resolve;});
    directions.provider={directions:async(points,vehicle)=>{entered();await paused;return {coordinates:points.map(p=>[p.lng,p.lat]),snappedWaypoints:points.map(p=>[p.lng,p.lat]),meters:1000,seconds:100,provider:'SYNTHETIC_DIRECTIONS_TEST_ONLY',profile:`test-${vehicle}`,obtainedAt:Date.now(),isMock:true};}};
    try{
      const pending=api(assigned.user,'/rider/route');await begun;
      assert.equal((await api(o.buyer,`/orders/${o.id}/cancellation-requests`,'POST',{reason:'Cancel during directions test'})).status,201);release();assert.equal((await pending).status,409);
      const frozen=await api(assigned.user,'/rider/route');assert.equal(frozen.body.geometryState,'FROZEN');assert.equal(frozen.body.route.geometry,null);assert.equal(frozen.body.route.stops.length,2);
      await db.regionMembership.deleteMany({where:{userId:admin.id,regionId:region.id}});
      assert.equal((await api(admin,`/admin/riders/${assigned.id}/route`)).status,404);
    }finally{release();await db.regionMembership.upsert({where:{userId_regionId:{userId:admin.id,regionId:region.id}},create:{userId:admin.id,regionId:region.id},update:{}});directions.provider=original;if(flag===undefined)delete process.env.ROUTE_GEOMETRY_ENABLED;else process.env.ROUTE_GEOMETRY_ENABLED=flag;}
  });
  it('does not release cached/private route data when an admin grant is revoked during provider wait',async()=>{
    const assigned=await rider(),o=await order(),viewer=await user('ADMIN',{regions:{create:{regionId:region.id}}});assert.equal((await accept(assigned,await match(o))).status,201);
    const directions=app.get(DirectionsRouting),original=directions.provider,flag=process.env.ROUTE_GEOMETRY_ENABLED;
    let entered,release;const begun=new Promise(resolve=>{entered=resolve;}),paused=new Promise(resolve=>{release=resolve;});
    directions.provider={directions:async(points,vehicle)=>{entered();await paused;return {coordinates:points.map(p=>[p.lng,p.lat]),snappedWaypoints:points.map(p=>[p.lng,p.lat]),meters:1000,seconds:100,provider:'SYNTHETIC_DIRECTIONS_TEST_ONLY',profile:`test-${vehicle}`,obtainedAt:Date.now(),isMock:true};}};
    process.env.ROUTE_GEOMETRY_ENABLED='true';
    try{const pending=api(viewer,`/admin/riders/${assigned.id}/route`);await begun;await db.regionMembership.deleteMany({where:{userId:viewer.id}});release();const denied=await pending;assert.equal(denied.status,404);assert.ok(!JSON.stringify(denied.body).includes('coordinates'));}
    finally{release();directions.provider=original;if(flag===undefined)delete process.env.ROUTE_GEOMETRY_ENABLED;else process.env.ROUTE_GEOMETRY_ENABLED=flag;}
  });
  it('bounds paid geometry refresh attempts and reports provider outages without guessed road lines',async()=>{
    const assigned=await rider(),o=await order();assert.equal((await accept(assigned,await match(o))).status,201);
    const directions=app.get(DirectionsRouting),original=directions.provider,flag=process.env.ROUTE_GEOMETRY_ENABLED;let calls=0;
    process.env.ROUTE_GEOMETRY_ENABLED='true';directions.provider={directions:async()=>{calls++;throw new Error('synthetic outage');}};
    try{for(let i=0;i<6;i++){await db.rider.update({where:{id:assigned.id},data:{operationVersion:{increment:1}}});const result=await api(assigned.user,'/rider/route');assert.equal(result.status,200);assert.equal(result.body.geometryState,'UNAVAILABLE');assert.equal(result.body.route.geometry,null);assert.equal(result.body.route.stops.length,2);}
      // Past the budget the provider is not asked, and the Rider still gets the stops: the budget protects the road line, not the trip.
      const spent=async()=>{await db.rider.update({where:{id:assigned.id},data:{operationVersion:{increment:1}}});const result=await api(assigned.user,'/rider/route');assert.equal(result.status,200,JSON.stringify(result.body));assert.equal(result.body.geometryState,'UNAVAILABLE');assert.equal(result.body.route.geometry,null);assert.deepEqual(result.body.route.stops.map(s=>s.kind),['PICKUP','DROPOFF']);assert.equal(calls,6);};
      await spent();await spent();
      // The same when this server already holds its hundred road lines.
      await db.attemptCounter.deleteMany({where:{scope:'route:geometry'}});const {cache}=app.get(RouteViews),held=Array.from({length:100},(_,i)=>`held-${i}`);
      for(const key of held)cache.set(key,{expires:Date.now()+60000,result:Promise.resolve(null)});
      try{await spent();}finally{for(const key of held)cache.delete(key);}
    }finally{directions.provider=original;if(flag===undefined)delete process.env.ROUTE_GEOMETRY_ENABLED;else process.env.ROUTE_GEOMETRY_ENABLED=flag;}
  });
  it('keeps the road line for a Rider on the move when the lines come from our own OSRM server',async()=>{
    const assigned=await rider(),o=await order();assert.equal((await accept(assigned,await match(o))).status,201);
    const directions=app.get(DirectionsRouting),original=directions.provider,flags=[process.env.ROUTE_GEOMETRY_ENABLED,process.env.ROUTES_PROVIDER];let calls=0;
    process.env.ROUTE_GEOMETRY_ENABLED='true';process.env.ROUTES_PROVIDER='osrm';
    directions.provider={directions:async(points,vehicle)=>{calls++;return {coordinates:points.map(p=>[p.lng,p.lat]),snappedWaypoints:points.map(p=>[p.lng,p.lat]),meters:1000,seconds:100,provider:'SYNTHETIC_DIRECTIONS_TEST_ONLY',profile:`test-${vehicle}`,obtainedAt:Date.now(),isMock:true};}};
    try{for(let i=1;i<=12;i++){await db.rider.update({where:{id:assigned.id},data:{operationVersion:{increment:1}}});const result=await api(assigned.user,'/rider/route');assert.equal(result.status,200);assert.equal(result.body.geometryState,'AVAILABLE',`reading ${i}`);assert.equal(calls,i);}}
    finally{directions.provider=original;for(const [i,name] of ['ROUTE_GEOMETRY_ENABLED','ROUTES_PROVIDER'].entries())if(flags[i]===undefined)delete process.env[name];else process.env[name]=flags[i];}
  });
  it('does not expose past destinations through legacy rider self after assignments close',async()=>{
    const assigned=await rider(),o=await order();assert.equal((await accept(assigned,await match(o))).status,201);
    assert.ok((await api(assigned.user,'/rider/self')).body.route.plan.stops.length);
    await db.dispatchAssignment.update({where:{orderId:o.id},data:{active:false}});
    const view=await api(assigned.user,'/rider/self');assert.equal(view.body.route,null);assert.equal(view.body.activeMasterOrderCount,0);
    assert.equal((await api(assigned.user,'/rider/route')).body.route,null);
  });
  it('expands after rejection, accepts one winner concurrently and revokes other offers',async()=>{
    const first=await rider(30.001),a=await rider(30.05),b=await rider(30.1);const o=await order();const initial=await match(o);
    assert.equal((await api(first.user,`/dispatch/offers/${initial.offers[0].id}/reject`,'POST',{reason:'Unavailable'})).status,201);
    const job=(await api(admin,`/admin/dispatch/jobs?regionId=${region.id}`)).body.find(j=>j.id===initial.id);assert.equal(job.state,'GROUP');assert.equal(job.offers.filter(o=>o.state==='OFFERED').length,2);
    const result=await Promise.all([accept(a,job),accept(b,job)]);assert.deepEqual(result.map(r=>r.status).sort(),[201,409]);
    assert.equal(await db.dispatchAssignment.count({where:{orderId:o.id,active:true}}),1);assert.equal(await db.dispatchOffer.count({where:{jobId:job.id,state:'ACCEPTED'}}),1);
  });
  // Expanding search (16 December 2026): an automatic offer no longer runs out and nothing goes to staff by itself; an
  // offer that ended before that is closed and the Rider asked again.
  it('closes an old expired offer, asks again, and requires explicit acceptance for manual assignment',async()=>{
    const r=await rider();const o=await order();const initial=await match(o);
    await db.dispatchOffer.updateMany({where:{jobId:initial.id},data:{expiresAt:new Date(Date.now()-1000)}});
    assert.equal((await accept(r,initial)).status,409);
    await api(admin,`/admin/dispatch/tick/${region.id}`,'POST',{});
    const again=await db.dispatchJob.findUniqueOrThrow({where:{id:initial.id},include:{offers:true}});
    assert.equal(again.state,'GROUP');assert.equal(again.offers[0].state,'OFFERED');assert.ok(again.offers[0].expiresAt-Date.now()>365*86400000);
    const offered=await api(admin,`/admin/dispatch/jobs/${initial.id}/manual-assign`,'POST',{riderId:r.id,reason:'Admin assistance'});assert.equal(offered.status,201);assert.equal(offered.body.requiresRiderAcceptance,true);
    assert.equal(await db.dispatchAssignment.count({where:{orderId:o.id}}),0);
    assert.equal((await api(r.user,`/dispatch/offers/${offered.body.offerId}/accept`,'POST',{})).status,201);
  });
  it('scopes admin assistance by current grants, deduplicates an exhausted cycle and returns redacted job targets',async()=>{
    const prior=process.env.CHAT_SANDBOX_ENABLED;process.env.CHAT_SANDBOX_ENABLED='true';
    try {
      const support=await user('SUPPORT',{regions:{create:{regionId:region.id}}}),root=await user('SUPER_ADMIN');
      // Searching is not an assistance case any more; staff's own offer that the Rider refused is.
      const o=await order(),job=await match(o);assert.equal(job.state,'SINGLE');
      assert.ok(!(await api(admin,'/notifications')).body.items.some(n=>n.orderId===o.id&&n.kind==='ADMIN_ASSISTANCE'));
      const helper=await rider(),took=await api(admin,`/admin/dispatch/jobs/${job.id}/manual-assign`,'POST',{riderId:helper.id,reason:'Synthetic assistance',expectedVersion:job.version});assert.equal(took.status,201);
      assert.equal((await api(helper.user,`/dispatch/offers/${took.body.offerId}/reject`,'POST',{reason:'Synthetic busy'})).status,201);
      const first=(await api(admin,'/notifications')).body.items.find(n=>n.orderId===o.id&&n.kind==='ADMIN_ASSISTANCE');assert.ok(first);assert.equal(first.resourceType,'ADMIN_DISPATCH');assert.equal(first.regionId,region.id);assert.equal(first.channel,job.id);
      assert.ok((await api(root,'/notifications')).body.items.some(n=>n.orderId===o.id&&n.kind==='ADMIN_ASSISTANCE'));
      for(const actor of [support,foreignAdmin,o.buyer]){assert.ok(!(await api(actor,'/notifications')).body.items.some(n=>n.orderId===o.id&&n.kind==='ADMIN_ASSISTANCE'));assert.equal((await api(actor,`/notifications/${first.id}/read`,'POST')).status,404);}
      await app.get(DispatchService).advance(job.id);assert.equal(await db.chatNotice.count({where:{orderId:o.id,recipientId:admin.id,kind:'ADMIN_ASSISTANCE'}}),1);
      const detail=await api(admin,`/admin/dispatch/jobs/${job.id}`);assert.equal(detail.status,200);assert.equal(detail.body.order.isSandbox,true);assert.equal(detail.body.order.chosenVehicleType,'MOTORCYCLE');
      for(const field of ['reason','events','destinationText','customerId'])assert.equal(detail.body[field],undefined);
      assert.deepEqual(Object.keys(detail.body.order).sort(),['chosenVehicleType','isSandbox','regionId']);
      assert.equal((await api(foreignAdmin,`/admin/dispatch/jobs/${job.id}`)).status,404);assert.equal((await api(support,`/admin/dispatch/jobs/${job.id}`)).status,403);
      await db.regionMembership.delete({where:{userId_regionId:{userId:admin.id,regionId:region.id}}});
      assert.equal((await api(admin,`/notifications/${first.id}/read`,'POST')).status,404);assert.equal((await api(admin,`/admin/dispatch/jobs/${job.id}`)).status,404);
      await db.regionMembership.create({data:{userId:admin.id,regionId:region.id}});
      const r=await rider(),current=(await api(admin,`/admin/dispatch/jobs/${job.id}`)).body;
      const offered=await api(admin,`/admin/dispatch/jobs/${job.id}/manual-assign`,'POST',{riderId:r.id,reason:'Synthetic assistance',expectedVersion:current.version});assert.equal(offered.status,201);
      await app.get(DispatchService).advance(job.id);assert.equal(await db.chatNotice.count({where:{orderId:o.id,recipientId:admin.id,kind:'ADMIN_ASSISTANCE'}}),1);
      assert.equal((await api(r.user,`/dispatch/offers/${offered.body.offerId}/reject`,'POST',{reason:'Synthetic no longer available'})).status,201);
      assert.equal(await db.chatNotice.count({where:{orderId:o.id,recipientId:admin.id,kind:'ADMIN_ASSISTANCE'}}),2);
    } finally {await db.regionMembership.upsert({where:{userId_regionId:{userId:admin.id,regionId:region.id}},create:{userId:admin.id,regionId:region.id},update:{}});if(prior===undefined)delete process.env.CHAT_SANDBOX_ENABLED;else process.env.CHAT_SANDBOX_ENABLED=prior;}
  });
  it('rejects stale and concurrent admin offers and replays the exact result after job version advances',async()=>{
    const r=await rider(),o=await order(),job=await match(o),body={riderId:r.id,reason:'Synthetic versioned manual offer',expectedVersion:job.version},key=randomUUID();
    const first=await api(admin,`/admin/dispatch/jobs/${job.id}/manual-assign`,'POST',body,key);assert.equal(first.status,201);assert.equal(first.body.requiresRiderAcceptance,true);
    const replay=await api(admin,`/admin/dispatch/jobs/${job.id}/manual-assign`,'POST',body,key);assert.equal(replay.status,201);assert.deepEqual(replay.body,first.body);
    assert.equal((await api(admin,`/admin/dispatch/jobs/${job.id}/manual-assign`,'POST',body)).status,409);
    assert.equal(await db.dispatchAssignment.count({where:{orderId:o.id}}),0);
    const current=(await api(admin,`/admin/dispatch/jobs/${job.id}`)).body;
    const race=await Promise.all([1,2].map(()=>api(admin,`/admin/dispatch/jobs/${job.id}/manual-assign`,'POST',{...body,expectedVersion:current.version})));
    assert.deepEqual(race.map(r=>r.status).sort(),[201,409]);assert.equal(await db.dispatchOffer.count({where:{jobId:job.id,state:'OFFERED'}}),1);
    assert.equal((await api(admin,`/admin/dispatch/jobs/${job.id}/manual-assign`,'POST',{...body,expectedVersion:-1})).status,400);
  });
  it('rechecks admin authority after routing and conceals cross-region legacy job rows',async()=>{
    const r=await rider(),o=await order(),job=await match(o);let release,entered;
    const viewer=await user('ADMIN',{regions:{create:{regionId:region.id}}});
    const arrived=new Promise(resolve=>{entered=resolve;}),waiting=new Promise(resolve=>{release=resolve;});
    routing.provider={matrix:async(...args)=>{entered();await waiting;return mock.matrix(...args);}};
    try {
      const pending=api(viewer,`/admin/dispatch/jobs/${job.id}/manual-assign`,'POST',{riderId:r.id,reason:'Synthetic revocation test',expectedVersion:job.version});
      await arrived;await db.regionMembership.delete({where:{userId_regionId:{userId:viewer.id,regionId:region.id}}});release();assert.equal((await pending).status,404);
      assert.equal(await db.dispatchEvent.count({where:{jobId:job.id,action:'ADMIN_OFFER_CREATED'}}),0);
    }finally{release();routing.provider=mock;}
    await db.dispatchJob.update({where:{id:job.id},data:{regionId:foreignRegion.id}});
    try {assert.equal((await api(foreignAdmin,`/admin/dispatch/jobs/${job.id}`)).status,404);assert.ok(!(await api(foreignAdmin,`/admin/dispatch/jobs?regionId=${foreignRegion.id}`)).body.some(row=>row.id===job.id));}
    finally{await db.dispatchJob.update({where:{id:job.id},data:{regionId:region.id}});}
  });
  it('names Riders for region staff and changes the settlement cycle only when asked',async()=>{
    const r=await rider(),profile=async()=>(await api(admin,`/admin/riders?regionId=${region.id}`)).body.find(row=>row.id===r.id);
    let row=await profile();assert.equal(row.displayName,prefix);assert.equal(row.settlementCycle,'WEEKLY');assert.equal('user' in row,false);assert.ok(!JSON.stringify(row).includes(r.user.phone));
    const save=change=>api(admin,'/admin/riders','PUT',{...r.body,...change,expectedVersion:row.operationVersion});
    assert.equal((await save({settlementCycle:'DAILY'})).status,409);assert.equal((await save({settlementCycle:'MONTHLY'})).status,200);
    assert.equal((await save({})).status,409);row=await profile();assert.equal(row.settlementCycle,'MONTHLY');assert.equal((await save({})).status,200);assert.equal((await profile()).settlementCycle,'MONTHLY');
    assert.equal((await api(foreignAdmin,`/admin/riders?regionId=${region.id}`)).status,404);assert.equal((await api(r.user,`/admin/riders?regionId=${region.id}`)).status,403);
  });
  it('batches multiple master orders only after explicit acceptance and preserves pickup precedence',async()=>{
    const r=await rider();const a=await order(4),b=await order(1,'MOTORCYCLE',30.06);
    assert.equal((await accept(r,await match(a))).status,201);
    const offered=await match(b);assert.equal((await api(r.user,'/rider/self')).body.activeMasterOrderCount,1);
    assert.equal((await accept(r,offered)).status,201);const state=(await api(r.user,'/rider/self')).body;assert.equal(state.activeMasterOrderCount,2);
    const stops=state.route.plan.stops;assert.equal(stops.filter(s=>s.kind==='DROPOFF').length,2);
    for(const o of [a,b]) {const drop=stops.findIndex(s=>s.orderId===o.id&&s.kind==='DROPOFF');assert.ok(stops.every((s,i)=>s.orderId!==o.id||s.kind!=='PICKUP'||i<drop));}
    const current=await db.rider.findUniqueOrThrow({where:{id:r.id}});
    assert.equal((await api(admin,'/admin/riders','PUT',{...r.body,maxOrdersOverride:1,expectedVersion:current.operationVersion})).status,200);
    assert.equal((await match(await order())).state,'SINGLE');assert.equal((await api(r.user,'/rider/self')).body.activeMasterOrderCount,2);
  });
  it('checks weight, volume, cargo compatibility, readiness, deadlines and cash exposure',async()=>{
    for(const change of [{capacityWeightGrams:50},{capacityVolumeCm3:50},{cashLimitPiasters:50},{cargoClasses:['CHEMICAL']}]) {
      await db.rider.updateMany({where:{regionId:region.id},data:{online:false}});await rider(30.001,change);assert.equal((await match(await order())).state,'SINGLE');
    }
    await db.rider.updateMany({where:{regionId:region.id},data:{online:false}});const r=await rider();const o=await order();
    const child=await db.vendorOrder.findFirstOrThrow({where:{orderId:o.id}});
    assert.equal((await api(merchant,`/vendor-orders/${child.id}/readiness`,'POST',{expectedVersion:child.version,readyAt:new Date(Date.now()+1000000).toISOString(),reason:'Vendor delayed'})).status,201);
    assert.equal((await match(o)).state,'SINGLE');
    const deadline=await order();mock.mode='slow';assert.equal((await match(deadline)).state,'SINGLE');mock.mode='ok';
    const frozen=await db.rider.findUniqueOrThrow({where:{id:r.id}});assert.equal(frozen.status,'ACTIVE');
  });
  it('rejects excessive detours and incompatible cargo on additional master orders',async()=>{
    await policy('MOTORCYCLE',{maxDetourSeconds:0,maxDetourBps:0});const r=await rider();const a=await order();assert.equal((await accept(r,await match(a))).status,201);
    assert.equal((await match(await order(1,'MOTORCYCLE',30.025))).state,'SINGLE');
    await policy();const chemical=await db.product.create({data:{branchId:branches[0].id,name:'Synthetic chemical cargo',pricePiasters:100,stockQuantity:10,isApproved:true,weightGrams:100,volumeCm3:100,cargoClass:'CHEMICAL'}});
    assert.equal((await match(await order(1,'MOTORCYCLE',30.05,[chemical]))).state,'SINGLE');
  });
  it('revokes offers on cancellation and freezes existing batches without transfer or refunds',async()=>{
    const r=await rider();const a=await order();const job=await match(a);
    assert.equal((await api(a.buyer,`/orders/${a.id}/cancellation-requests`,'POST',{reason:'Whole order cancelled'})).status,201);
    assert.equal((await accept(r,job)).status,409);assert.equal((await db.dispatchJob.findUniqueOrThrow({where:{id:job.id}})).state,'FROZEN');
    const b=await order();assert.equal((await accept(r,await match(b))).status,201);
    await api(b.buyer,`/orders/${b.id}/cancellation-requests`,'POST',{reason:'After assignment'});
    const state=(await api(r.user,'/rider/self')).body;assert.equal(state.route.isFrozen,true);assert.equal(state.activeMasterOrderCount,1);
    assert.equal((await match(await order())).state,'SINGLE');assert.equal(await db.refundRecord.count({where:{returnCase:{vendorOrder:{orderId:b.id}}}}),0);
  });
  it('blocks custody transfer of paid goods even for manual assignment',async()=>{
    const r=await rider(),other=await rider(30.1);const o=await order();const child=await db.vendorOrder.findFirstOrThrow({where:{orderId:o.id}});
    await db.merchantPayment.create({data:{vendorOrderId:child.id,riderId:r.id,amountPiasters:100,status:'PAID',paidAt:new Date(),merchantConfirmedAt:new Date(),idempotencyKey:randomUUID()}});
    const job=await match(o);assert.equal(job.state,'SINGLE');
    assert.equal((await api(admin,`/admin/dispatch/jobs/${job.id}/manual-assign`,'POST',{riderId:other.id,reason:'Unsafe handoff'})).status,409);
    assert.equal(await db.dispatchAssignment.count({where:{orderId:o.id}}),0);
  });
  it('serializes two simultaneous assignments against one rider-specific slot',async()=>{
    const r=await rider(30.001,{maxOrdersOverride:1});const a=await order(),b=await order();const ja=await match(a),jb=await match(b);
    const results=await Promise.all([accept(r,ja),accept(r,jb)]);assert.deepEqual(results.map(x=>x.status).sort(),[201,409]);
    assert.equal((await api(r.user,'/rider/self')).body.activeMasterOrderCount,1);
  });
  it('serializes acceptance against whole-order cancellation without new pickups or transfer',async()=>{
    const r=await rider();const o=await order();const job=await match(o);
    const [accepted,cancelled]=await Promise.all([accept(r,job),api(o.buyer,`/orders/${o.id}/cancellation-requests`,'POST',{reason:'Concurrent cancellation'})]);
    assert.ok([201,409].includes(accepted.status));assert.equal(cancelled.status,201);
    assert.equal((await db.dispatchJob.findUniqueOrThrow({where:{id:job.id}})).state,'FROZEN');
    const route=await db.dispatchRoute.findUnique({where:{riderId:r.id}});if(route)assert.equal(route.isFrozen,true);
    assert.equal(await db.dispatchOffer.count({where:{jobId:job.id,state:'OFFERED'}}),0);
  });
  it('enforces scoped controls, consent, freshness and online/active eligibility',async()=>{
    const r=await rider();assert.equal((await api(null,'/rider/self')).status,401);
    const buyer=await user();const legacy=await db.order.create({data:{customerId:buyer.id,regionId:foreignRegion.id,destinationText:'Synthetic legacy row',destinationLat:30,destinationLng:31,productsTotalPiasters:0,idempotencyKey:randomUUID(),isSandbox:true,vendorOrders:{create:{branchId:branches[0].id,itemTotalPiasters:0}}},include:{vendorOrders:true}});
    try {assert.equal((await api(admin,`/vendor-orders/${legacy.vendorOrders[0].id}/readiness`,'POST',{expectedVersion:0,readyAt:new Date(Date.now()+60000).toISOString(),reason:'Cross-region legacy isolation'})).status,404);}
    finally {await db.vendorOrder.deleteMany({where:{orderId:legacy.id}});await db.order.delete({where:{id:legacy.id}});}
    assert.equal((await api(foreignAdmin,`/admin/riders?regionId=${region.id}`)).status,404);
    assert.equal((await api(await user(),`/admin/dispatch/jobs?regionId=${region.id}`)).status,403);
    assert.equal((await api(r.user,'/rider/availability','POST',{online:true,locationConsent:false})).status,409);
    await api(r.user,'/rider/availability','POST',{online:false,locationConsent:false});assert.equal((await api(r.user,'/rider/location','POST',{latitude:30,longitude:31})).status,409);
    assert.equal((await db.rider.findUniqueOrThrow({where:{id:r.id}})).latitude,null);
    await api(r.user,'/rider/availability','POST',{online:true,locationConsent:true});await db.rider.update({where:{id:r.id},data:{locationAt:new Date(Date.now()-600000)}});
    assert.equal((await match(await order())).state,'SINGLE');
  });
  it('adapts GraphHopper protocol, splits provider matrices and never falls back on malformed data',async()=>{
    const oldFetch=globalThis.fetch;const oldKey=process.env.GRAPHHOPPER_API_KEY;const oldProfiles=process.env.GRAPHHOPPER_VERIFIED_PROFILES;const oldBlock=process.env.GRAPHHOPPER_MATRIX_BLOCK;const oldRouter=process.env.ROUTES_PROVIDER;process.env.ROUTES_PROVIDER='graphhopper';
    let calls=0;process.env.GRAPHHOPPER_API_KEY='test-key-not-live';process.env.GRAPHHOPPER_VERIFIED_PROFILES=JSON.stringify({CAR:'reviewed-car'});process.env.GRAPHHOPPER_MATRIX_BLOCK='2';
    globalThis.fetch=async(url,options)=>{calls++;assert.ok(String(url).startsWith('https://graphhopper.com/api/1/matrix'));const input=JSON.parse(options.body);assert.equal(input.profile,'reviewed-car');assert.deepEqual(input.from_points[0].length,2);return {ok:true,json:async()=>({distances:input.from_points.map(()=>input.to_points.map(()=>100)),times:input.from_points.map(()=>input.to_points.map(()=>10))})};};
    try{const m=await new GraphHopperProvider().matrix(Array.from({length:5},(_,i)=>({lat:30+i/1000,lng:31})),'CAR');assert.equal(calls,9);assert.equal(m.isMock,false);await assert.rejects(new GraphHopperProvider().matrix([{lat:30,lng:31}],'TUKTUK'));}
    finally{globalThis.fetch=oldFetch;for(const [key,value] of [['GRAPHHOPPER_API_KEY',oldKey],['GRAPHHOPPER_VERIFIED_PROFILES',oldProfiles],['GRAPHHOPPER_MATRIX_BLOCK',oldBlock],['ROUTES_PROVIDER',oldRouter]]){if(value===undefined)delete process.env[key];else process.env[key]=value;}}
  });
  it('persists exact-rider offer lifecycle notices without pre-accept destinations or duplicate delivery',async()=>{
    const prior=process.env.CHAT_SANDBOX_ENABLED;process.env.CHAT_SANDBOX_ENABLED='true';
    try {
      // b comes online only after the offer went out, so at first it is a's alone.
      const a=await rider(30.001),o=await order(),job=await match(o),b=await rider(30.2);
      const notices=(await api(a.user,'/notifications')).body.items;
      const first=notices.find(n=>n.orderId===o.id&&n.kind==='DISPATCH_OFFERED');assert.ok(first);assert.equal(first.resourceType,'RIDER_WORK');
      for(const key of ['destination','destinationText','latitude','longitude','phone','body'])assert.equal(first[key],undefined);
      assert.equal((await api(b.user,`/notifications/${first.id}/read`,'POST')).status,404);
      assert.ok(!(await api(b.user,'/notifications')).body.items.some(n=>n.orderId===o.id));
      await app.get(DispatchService).advance(job.id);
      assert.equal(await db.chatNotice.count({where:{orderId:o.id,recipientId:a.user.id,kind:'DISPATCH_OFFERED'}}),1);
      const key=randomUUID();assert.equal((await accept(a,job,key)).status,201);assert.equal((await accept(a,job,key)).status,201);
      assert.equal(await db.chatNotice.count({where:{orderId:o.id,recipientId:a.user.id,kind:'DISPATCH_ACCEPTED'}}),1);
      assert.ok((await api(o.buyer,'/notifications')).body.items.some(n=>n.kind==='ORDER_ASSIGNED'&&n.resourceType==='ORDER'));
      assert.ok(!(await api(o.buyer,'/notifications')).body.items.some(n=>n.kind.startsWith('DISPATCH_')));
      await api(a.user,'/rider/availability','POST',{online:false,locationConsent:false});
      const second=await order(),j2=await match(second),offer2=j2.offers.find(n=>n.state==='OFFERED');assert.equal(offer2.riderId,b.id);
      assert.equal((await api(b.user,`/dispatch/offers/${offer2.id}/reject`,'POST',{reason:'Synthetic rejection'})).status,201);
      assert.ok((await api(b.user,'/notifications')).body.items.some(n=>n.orderId===second.id&&n.kind==='DISPATCH_REJECTED'));
      await api(b.user,'/rider/availability','POST',{online:false,locationConsent:false});
      const c=await rider(30.01),third=await order(),j3=await match(third),offer3=j3.offers.find(n=>n.state==='OFFERED');
      await db.dispatchOffer.update({where:{id:offer3.id},data:{expiresAt:new Date(Date.now()-1)}});await app.get(DispatchService).advance(j3.id);
      assert.ok((await api(c.user,'/notifications')).body.items.some(n=>n.orderId===third.id&&n.kind==='DISPATCH_EXPIRED'));
      const fourth=await order();await match(fourth);
      await api(c.user,'/rider/availability','POST',{online:false,locationConsent:false});
      assert.ok((await api(c.user,'/notifications')).body.items.some(n=>n.orderId===fourth.id&&n.kind==='DISPATCH_REVOKED'));
      await api(c.user,'/rider/availability','POST',{online:true,locationConsent:true});await api(c.user,'/rider/location','POST',{latitude:30.01,longitude:31});
      const fifth=await order();await match(fifth);await api(fifth.buyer,`/orders/${fifth.id}/cancellation-requests`,'POST',{reason:'Synthetic preaccept cancellation'});
      assert.ok((await api(c.user,'/notifications')).body.items.some(n=>n.orderId===fifth.id&&n.kind==='DISPATCH_REVOKED'));
      assert.equal((await api(c.user,'/rider/route')).body.route,null);
      await db.user.update({where:{id:a.user.id},data:{role:'CUSTOMER'}});assert.equal((await api(a.user,`/notifications/${first.id}/read`,'POST')).status,404);await db.user.update({where:{id:a.user.id},data:{role:'RIDER'}});
    } finally {if(prior===undefined)delete process.env.CHAT_SANDBOX_ENABLED;else process.env.CHAT_SANDBOX_ENABLED=prior;}
  });

  it('rechecks consent and rider version after in-flight ranking before persisting an offer',{timeout:30000},async()=>{
    const r=await rider(),o=await order();let release,entered;
    const arrived=new Promise(resolve=>{entered=resolve;}),waiting=new Promise(resolve=>{release=resolve;});
    routing.provider={matrix:async(...args)=>{entered();await waiting;return mock.matrix(...args);}};
    try {const pending=match(o);await arrived;assert.equal((await api(r.user,'/rider/availability','POST',{online:false,locationConsent:false})).status,201);release();const result=await pending;assert.equal(result.state,'SINGLE');assert.equal(result.offers.length,0);}
    finally {release();routing.provider=mock;}
  });

  it('serializes accept versus offline/reject with notification foreign keys enabled',{timeout:30000},async()=>{
    const prior=process.env.CHAT_SANDBOX_ENABLED;process.env.CHAT_SANDBOX_ENABLED='true';
    try {
      const a=await rider(),o=await order(),job=await match(o);
      const results=await Promise.all([accept(a,job),api(a.user,'/rider/availability','POST',{online:false,locationConsent:false})]);
      assert.ok([201,409].includes(results[0].status));assert.equal(results[1].status,201);
      assert.equal((await db.rider.findUnique({where:{id:a.id}})).online,false);assert.ok(await db.dispatchAssignment.count({where:{orderId:o.id,active:true}})<=1);
      assert.equal(await db.dispatchOffer.count({where:{jobId:job.id,state:'OFFERED'}}),0);
      const b=await rider(),second=await order(),j2=await match(second),offer=j2.offers.find(n=>n.state==='OFFERED');
      const race=await Promise.all([accept(b,j2),api(b.user,`/dispatch/offers/${offer.id}/reject`,'POST',{reason:'Concurrent synthetic rejection'})]);
      assert.deepEqual(race.map(r=>r.status).sort(),[201,409]);assert.ok(await db.dispatchAssignment.count({where:{orderId:second.id,active:true}})<=1);
    } finally {if(prior===undefined)delete process.env.CHAT_SANDBOX_ENABLED;else process.env.CHAT_SANDBOX_ENABLED=prior;}
  });

  it('keeps initial accepted assignment and dispatch evidence on the same database transaction clock',async()=>{
    const r=await rider(),o=await order(),job=await match(o);assert.equal((await accept(r,job)).status,201);
    const a=await db.dispatchAssignment.findUniqueOrThrow({where:{orderId:o.id}}),e=await db.dispatchEvent.findFirstOrThrow({where:{jobId:job.id,action:'RIDER_ACCEPTED_ASSIGNMENT'},orderBy:{createdAt:'desc'}});
    assert.equal(e.createdAt.getTime(),a.acceptedAt.getTime());assert.equal(e.actorId,r.user.id);assert.equal(e.detail.riderId,r.id);assert.equal(e.detail.routeId,a.routeId);
  });
  it('keeps reaccepted assignment timestamps bound to genuine evidence and exact replay without weakening custody reads',async()=>{
    const r=await rider(),o=await order(),job=await match(o);assert.equal((await accept(r,job)).status,201);
    // Only this unpaid synthetic fixture is closed/reoffered; no operational
    // reassignment or paid-goods custody transfer endpoint is introduced.
    await db.dispatchAssignment.update({where:{orderId:o.id},data:{active:false}});
    const current=await db.dispatchJob.update({where:{id:job.id},data:{state:'ADMIN'}});
    const offered=await api(admin,`/admin/dispatch/jobs/${job.id}/manual-assign`,'POST',{riderId:r.id,reason:'Synthetic genuine reacceptance',expectedVersion:current.version});assert.equal(offered.status,201,JSON.stringify(offered));
    const RealDate=globalThis.Date,key=randomUUID(),path=`/dispatch/offers/${offered.body.offerId}/accept`;
    // Simulate only application no-argument Date being ahead of the trusted DB/engine clock.
    globalThis.Date=class extends RealDate{constructor(...args){if(args.length)super(...args);else super(RealDate.now()+2000);}};
    let accepted;try{accepted=await api(r.user,path,'POST',{},key);assert.equal(accepted.status,201,JSON.stringify(accepted));}finally{globalThis.Date=RealDate;}
    const a=await db.dispatchAssignment.findUniqueOrThrow({where:{orderId:o.id}}),events=await db.dispatchEvent.findMany({where:{jobId:job.id,action:'RIDER_ACCEPTED_ASSIGNMENT'},orderBy:{createdAt:'desc'}});
    assert.equal(events.length,2);assert.ok(events[0].createdAt>=a.acceptedAt,'genuine reacceptance must not appear older than assignment under application clock skew');assert.equal(events[0].actorId,r.user.id);assert.equal(events[0].detail.routeId,a.routeId);
    const replay=await api(r.user,path,'POST',{},key);assert.equal(replay.status,201);assert.deepEqual(replay.body,accepted.body);assert.equal((await db.dispatchAssignment.findUniqueOrThrow({where:{orderId:o.id}})).acceptedAt.getTime(),a.acceptedAt.getTime());assert.equal(await db.dispatchEvent.count({where:{jobId:job.id,action:'RIDER_ACCEPTED_ASSIGNMENT'}}),2);
    const oldFinance=process.env.FINANCE_SANDBOX_ENABLED,oldPickup=process.env.SANDBOX_PICKUP_READS_ENABLED;process.env.FINANCE_SANDBOX_ENABLED='true';process.env.SANDBOX_PICKUP_READS_ENABLED='true';
    try{const view=await api(r.user,`/rider/orders/${o.id}/sandbox-pickup-readiness`);assert.equal(view.status,200,JSON.stringify(view));assert.ok(view.body.branches.every(b=>!b.holds.includes('ASSIGNMENT_NOT_CURRENT_ACCEPTED')));assert.equal(view.body.pickupEnabled,false);}finally{if(oldFinance===undefined)delete process.env.FINANCE_SANDBOX_ENABLED;else process.env.FINANCE_SANDBOX_ENABLED=oldFinance;if(oldPickup===undefined)delete process.env.SANDBOX_PICKUP_READS_ENABLED;else process.env.SANDBOX_PICKUP_READS_ENABLED=oldPickup;}
  });

});
