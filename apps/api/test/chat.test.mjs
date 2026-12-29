import 'reflect-metadata';
import '../dist/env.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { PrismaClient } from '@prisma/client';
import { AppModule } from '../dist/app.module.js';
import { hashPassword, hashToken } from '../dist/identity/password.js';
if (!process.env.TEST_DATABASE_URL || !new URL(process.env.TEST_DATABASE_URL).pathname.endsWith('_test') || new URL(process.env.DATABASE_URL).pathname === new URL(process.env.TEST_DATABASE_URL).pathname) throw Error('Separate test DB required');
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.NODE_ENV = 'test'; process.env.CHAT_SANDBOX_ENABLED = 'true';
test('sandbox chat enforces scope, replay, unread, pagination, revocation, retention and closed/live gates', async () => {
 const db = new PrismaClient(), users = [], name = randomUUID(); let app, region, vendor, order, route;
 const tokens = new Map();
 try {
  const hash = await hashPassword(randomBytes(24).toString('hex'));
  async function user(role) { const u = await db.user.create({data:{displayName:name,role,phone:'+1999'+String(BigInt('0x'+randomBytes(5).toString('hex'))).padStart(10,'0').slice(-10),passwordHash:hash}}); users.push(u.id); const token=randomBytes(32).toString('base64url'); tokens.set(u.id,token); await db.authSession.create({data:{userId:u.id,tokenHash:hashToken(token),expiresAt:new Date(Date.now()+3600000)}}); return u; }
  const customer=await user('CUSTOMER'), stranger=await user('CUSTOMER'), merchant=await user('MERCHANT'), rider=await user('RIDER'), admin=await user('SUPER_ADMIN');
  region=await db.region.create({data:{name,slug:name}});
  vendor=await db.vendor.create({data:{name,category:'GROCERY',branches:{create:{regionId:region.id,label:name,addressText:'Synthetic',latitude:27,longitude:31}}},include:{branches:true}});
  const branch=vendor.branches[0]; await db.branchMembership.create({data:{userId:merchant.id,branchId:branch.id}});
  order=await db.order.create({data:{customerId:customer.id,regionId:region.id,isSandbox:true,idempotencyKey:name,destinationText:'Synthetic',destinationLat:27,destinationLng:31,productsTotalPiasters:100,vendorOrders:{create:{branchId:branch.id,itemTotalPiasters:100}}},include:{vendorOrders:true}});
  const profile=await db.rider.create({data:{userId:rider.id,regionId:region.id,vehicleType:'MOTORCYCLE',status:'ACTIVE'}});
  route=await db.dispatchRoute.create({data:{riderId:profile.id,plan:{},assignments:{create:{orderId:order.id}}}});
  app=await NestFactory.create(AppModule,{logger:false}); await app.listen(0,'127.0.0.1'); const base=await app.getUrl();
  async function call(actor,channel='rider',method='GET',body,key=randomUUID(),suffix='') {const r=await fetch(`${base}/api/orders/${order.id}/chat/${channel}${suffix}`,{method,headers:{...(actor?{Authorization:`Bearer ${tokens.get(actor.id)}`} : {}),'Content-Type':'application/json','Idempotency-Key':key},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,body:await r.json(),cache:r.headers.get('cache-control')};}
  for(const actor of [stranger,merchant,admin,null]) assert.ok([401,404].includes((await call(actor)).status));
  const key=randomUUID(), sent=await call(customer,'rider','POST',{text:'رسالة تجريبية'},key); assert.equal(sent.status,201);
  assert.equal((await call(customer,'rider','POST',{text:'رسالة تجريبية'},key)).body.id,sent.body.id);
  assert.equal((await call(customer,'rider','POST',{text:'different'},key)).status,409);
  const raceKey=randomUUID();
  const raced=await Promise.all(Array.from({length:4},()=>call(customer,'rider','POST',{text:'concurrent synthetic message'},raceKey)));
  assert.ok(raced.every(r=>r.status===201)); assert.equal(new Set(raced.map(r=>r.body.id)).size,1);
  let page=await call(rider); assert.equal(page.cache,'no-store'); assert.equal(page.body.unreadCount,2); assert.equal(page.body.items[0].senderId,undefined); assert.equal(page.body.items[0].mine,false);
  async function safety(actor,path,method='GET',body) { const r=await fetch(`${base}/api/${path}`,{method,headers:{Authorization:`Bearer ${tokens.get(actor.id)}`,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,body:await r.json()}; }
  const notices=await safety(rider,'notifications'); assert.equal(notices.status,200);assert.equal(notices.body.items.length,2);assert.ok(notices.body.items.every(n=>n.kind==='CHAT_MESSAGE' && !('body' in n) && !('messageId' in n)));
  assert.equal((await safety(stranger,`notifications/${notices.body.items[0].id}/read`,'POST')).status,404);
  assert.equal((await safety(rider,`notifications/${notices.body.items[0].id}/read`,'POST')).status,201);
  const operational=await db.chatNotice.create({data:{orderId:order.id,channel:'route',messageId:'event:'+randomUUID(),recipientId:rider.id,kind:'ORDER_CANCELLATION'}});
  await db.rider.update({where:{id:profile.id},data:{status:'SUSPENDED'}});
  const suspended=await safety(rider,'notifications');assert.equal(suspended.body.items.length,1);assert.equal(suspended.body.items[0].resourceType,'RIDER_ROUTE');
  assert.equal((await safety(rider,`notifications/${operational.id}/read`,'POST')).status,201);
  assert.equal((await safety(rider,`notifications/${notices.body.items[0].id}/read`,'POST')).status,404);
  await db.rider.update({where:{id:profile.id},data:{status:'ACTIVE'}});

  assert.equal((await call(customer,'rider','POST',{blocked:true},undefined,'/block')).status,201);
  assert.equal((await call(rider,'rider','POST',{text:'blocked send'})).status,409);
  assert.equal((await call(customer)).body.blocked,true);
  assert.equal((await call(customer,'rider','POST',{blocked:false},undefined,'/block')).status,201);
  const report=await call(rider,'rider','POST',{messageId:sent.body.id,reason:'Synthetic abuse report'},undefined,'/reports');assert.equal(report.status,201);
  assert.equal((await call(rider,'rider','POST',{messageId:sent.body.id,reason:'retry'},undefined,'/reports')).body.id,report.body.id);
  assert.equal((await safety(stranger,`chat-reports/${report.body.id}`)).status,404);
  assert.equal((await safety(customer,`chat-reports?regionId=${region.id}`)).status,404);
  assert.equal((await safety(admin,`chat-reports?regionId=${region.id}`)).body.items[0].id,report.body.id);
  const support=await user('SUPPORT');
  assert.equal((await safety(support,`chat-reports/${report.body.id}`)).status,404);
  await db.regionMembership.create({data:{userId:support.id,regionId:region.id}});
  assert.equal((await safety(support,`chat-reports/${report.body.id}`)).status,200);
  await db.regionMembership.deleteMany({where:{userId:support.id}});
  assert.equal((await safety(support,`chat-reports/${report.body.id}`)).status,404);
  assert.equal((await safety(admin,`chat-reports/${report.body.id}`)).body.message.body,'رسالة تجريبية');
  const moderationRace=await Promise.all(Array.from({length:2},()=>safety(admin,`chat-reports/${report.body.id}`,'POST',{status:'PAUSED',expectedVersion:0,reason:'Synthetic moderation'}))); assert.deepEqual(moderationRace.map(r=>r.status).sort(),[201,409]);
  assert.equal((await call(customer,'rider','POST',{text:'moderated send'})).status,409);
  assert.equal((await safety(admin,`chat-reports/${report.body.id}`,'POST',{status:'DISMISSED',expectedVersion:0,reason:'stale'})).status,409);
  assert.equal((await safety(admin,`chat-reports/${report.body.id}`,'POST',{status:'DISMISSED',expectedVersion:1,reason:'Synthetic resolution'})).status,201);
  assert.equal((await call(rider,'rider','POST',{sequence:raced[0].body.sequence},undefined,'/read')).status,201);
  assert.equal((await call(rider)).body.unreadCount,0);
  const channel=order.vendorOrders[0].id;
  const vendorUrl=`${base}/api/vendor-orders/${channel}/chat`;
  assert.equal((await fetch(vendorUrl,{headers:{Authorization:`Bearer ${tokens.get(stranger.id)}`}})).status,404);
  const vendorHistory=await fetch(vendorUrl,{headers:{Authorization:`Bearer ${tokens.get(merchant.id)}`}});
  assert.equal(vendorHistory.status,200); assert.equal((await vendorHistory.json()).items.length,0);
  const vendorMessage=await call(merchant,channel,'POST',{text:'تواصل الفرع'}); assert.equal(vendorMessage.status,201);
  assert.equal((await safety(stranger,`vendor-orders/${channel}/chat/block`,'POST',{blocked:true})).status,404);
  assert.equal((await safety(customer,`vendor-orders/${channel}/chat/block`,'POST',{blocked:true})).status,201);
  assert.equal((await call(merchant,channel,'POST',{text:'blocked vendor send'})).status,409);
  assert.equal((await safety(customer,`vendor-orders/${channel}/chat/block`,'POST',{blocked:false})).status,201);
  assert.equal((await safety(customer,`vendor-orders/${channel}/chat/reports`,'POST',{messageId:vendorMessage.body.id,reason:'Synthetic vendor report'})).status,201); assert.equal((await call(rider,channel)).status,404); assert.equal((await call(customer,channel)).body.items.length,1);
  // The shop's own addresses: a reaction in each of its two conversations, and an answer to the customer's side of one.
  const shopReaction=await safety(merchant,`vendor-orders/${channel}/chat/reactions`,'POST',{messageId:vendorMessage.body.id,emoji:'👍'}); assert.equal(shopReaction.status,201,JSON.stringify(shopReaction.body)); assert.deepEqual(shopReaction.body.reactions,[{emoji:'👍',count:1,mine:true}]);
  assert.equal((await safety(stranger,`vendor-orders/${channel}/chat/reactions`,'POST',{messageId:vendorMessage.body.id,emoji:'👍'})).status,404);
  const toRider=await call(merchant,`rs-${channel}`,'POST',{text:'الطلب جاهز'}); assert.equal(toRider.status,201);
  assert.equal((await safety(merchant,`vendor-orders/${channel}/chat/rider/reactions`,'POST',{messageId:toRider.body.id,emoji:'🙏'})).status,201);
  assert.deepEqual((await call(rider,`rs-${channel}`)).body.items[0].reactions,[{emoji:'🙏',count:1,mine:false}]);
  assert.equal((await safety(merchant,`vendor-orders/${channel}/chat/reactions`,'POST',{messageId:toRider.body.id,emoji:'👍'})).status,400,'a message of the other conversation');
  await db.branchMembership.deleteMany({where:{userId:merchant.id}}); assert.equal((await call(merchant,channel)).status,404);
  await db.dispatchAssignment.update({where:{orderId:order.id},data:{active:false}}); assert.equal((await call(customer)).status,404); assert.equal((await call(rider)).status,404);
  assert.equal((await safety(rider,'notifications')).body.items.length,0);assert.equal((await safety(rider,`notifications/${notices.body.items[0].id}/read`,'POST')).status,404);
  await db.dispatchAssignment.update({where:{orderId:order.id},data:{active:true}});
  await db.chatMessage.createMany({data:Array.from({length:25},(_,i)=>({orderId:order.id,channel:'rider',senderId:rider.id,senderRole:'RIDER',clientKey:randomUUID(),body:`synthetic ${i}`}))});
  page=await call(customer); assert.equal(page.body.items.length,20); assert.ok(page.body.nextBefore);
  const older=await call(customer,'rider?before='+page.body.nextBefore); assert.equal(older.body.items.length,7); assert.ok(older.body.items.every(x=>x.sequence<page.body.nextBefore));
  assert.equal((await call(rider,'rider','POST',{text:'limited'})).status,429);
  // An answer to one message names it, for both sides; a message of another conversation cannot be answered here.
  const asked=page.body.items.at(-1), answerKey=randomUUID();
  const answer=await call(customer,'rider','POST',{text:'رد على رسالة',replyTo:asked.id},answerKey); assert.equal(answer.status,201,JSON.stringify(answer.body));
  assert.equal((await call(customer,'rider','POST',{text:'رد على رسالة',replyTo:asked.id},answerKey)).body.id,answer.body.id);
  assert.equal((await call(customer,'rider','POST',{text:'رد على رسالة'},answerKey)).status,409,'the same key with another answer is another message');
  assert.equal((await call(customer,'rider','POST',{text:'x',replyTo:vendorMessage.body.id})).status,400);
  const answered=(await call(rider)).body.items.at(-1); assert.deepEqual(answered.replyTo,{id:asked.id,senderRole:'RIDER',body:'synthetic 24',kind:'TEXT',mine:true,fromStaff:false}); assert.equal(answered.replyTo.senderId,undefined);
  assert.equal((await call(customer)).body.items.at(-1).replyTo.mine,false); assert.equal(asked.replyTo,null); assert.deepEqual(asked.reactions,[]);
  await db.order.update({where:{id:order.id},data:{status:'DELIVERED'}}); assert.equal((await call(customer,'rider','POST',{text:'closed'})).status,409); assert.equal((await call(customer,'rider','POST',{messageId:asked.id,emoji:'👍'},undefined,'/reactions')).status,409); assert.equal((await call(customer)).body.closed,true);
  await db.order.update({where:{id:order.id},data:{createdAt:new Date(Date.now()-25*3600000)}}); assert.equal((await call(customer)).status,404);
  // A real order's chat needs LIVE_CHAT_ENABLED (off here): the sandbox switch never opens it.
  await db.order.update({where:{id:order.id},data:{createdAt:new Date(),isSandbox:false}}); assert.equal((await call(customer)).status,503);
  process.env.CHAT_SANDBOX_ENABLED='false'; assert.equal((await call(customer)).status,503);
  // Chat switched off since: what was reported before still waits for its region's staff, and only for them.
  assert.equal((await safety(admin,`chat-reports/${report.body.id}`)).status,200); assert.equal((await safety(customer,`chat-reports/${report.body.id}`)).status,404);
 } finally {
  if(app) await app.close();
  if(order) {await db.dispatchAssignment.deleteMany({where:{orderId:order.id}});await db.vendorOrder.deleteMany({where:{orderId:order.id}});await db.order.delete({where:{id:order.id}});}
  if(route) await db.dispatchRoute.delete({where:{id:route.id}});
  await db.rider.deleteMany({where:{userId:{in:users}}});await db.branchMembership.deleteMany({where:{userId:{in:users}}});
  if(vendor){await db.vendorBranch.deleteMany({where:{vendorId:vendor.id}});await db.vendor.delete({where:{id:vendor.id}});}
  if(region)await db.region.delete({where:{id:region.id}});
  await db.auditLog.deleteMany({where:{actorId:{in:users}}});await db.user.deleteMany({where:{id:{in:users}}});await db.$disconnect();
 }
});
