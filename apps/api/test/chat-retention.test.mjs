import '../dist/env.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID,randomBytes} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {PrismaClient} from '@prisma/client';
const development=process.env.DATABASE_URL;
if(!process.env.TEST_DATABASE_URL || !new URL(process.env.TEST_DATABASE_URL).pathname.endsWith('_test') || new URL(development).pathname===new URL(process.env.TEST_DATABASE_URL).pathname) throw Error('Separate test DB required');
process.env.DATABASE_URL=process.env.TEST_DATABASE_URL;
test('named sandbox cleanup is dry-run first, bounded, repeatable and preserves reports/live/new orders',async()=>{
 const db=new PrismaClient(), name=randomUUID(), orderIds=[];let region,user;
 try {
  region=await db.region.create({data:{name,slug:name}});
  user=await db.user.create({data:{phone:'+1998'+String(BigInt('0x'+randomBytes(5).toString('hex'))).padStart(10,'0').slice(-10),displayName:name,passwordHash:'not-a-login-hash',role:'CUSTOMER'}});
  async function fixture(isSandbox=true,old=true){const order=await db.order.create({data:{regionId:region.id,customerId:user.id,isSandbox,idempotencyKey:randomUUID(),destinationText:'Synthetic retention fixture',destinationLat:27,destinationLng:31,createdAt:new Date(Date.now()-(old?25:1)*3600000)}});orderIds.push(order.id);const message=await db.chatMessage.create({data:{orderId:order.id,channel:'rider',senderId:user.id,senderRole:'CUSTOMER',clientKey:randomUUID(),body:'Synthetic expired text'}});await db.chatNotice.create({data:{orderId:order.id,channel:'rider',messageId:message.id,recipientId:user.id}});return {order,message};}
  const expired=await fixture(),held=await fixture(),live=await fixture(false),fresh=await fixture(true,false);
  const extra=Array.from({length:201},()=>({id:randomUUID(),orderId:expired.order.id,channel:'rider',senderId:user.id,senderRole:'CUSTOMER',clientKey:randomUUID(),body:'Synthetic bounded cleanup'}));
  await db.chatMessage.createMany({data:extra}); await db.chatNotice.createMany({data:extra.map(m=>({orderId:expired.order.id,channel:'rider',messageId:m.id,recipientId:user.id}))});
  await db.chatNotice.create({data:{orderId:expired.order.id,channel:'order',messageId:'future-'+name,recipientId:user.id,kind:'FUTURE_EVENT'}});
  await db.chatReport.create({data:{orderId:held.order.id,channel:'rider',messageId:held.message.id,reporterId:user.id,reason:'Synthetic hold',status:'DISMISSED'}});
  function cli(id,apply=false,allow='true',extraEnv={}){return JSON.parse(execFileSync(process.execPath,[fileURLToPath(new URL('../scripts/purge-sandbox-chat.mjs',import.meta.url)),'--order-id',id,...(apply?['--apply']:[])],{env:{...process.env,DATABASE_URL:development,NODE_ENV:'test',ALLOW_SYNTHETIC_CHAT_PURGE:allow,...extraEnv},encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']}));}
  assert.throws(()=>cli(expired.order.id,true,'false'));assert.throws(()=>cli(expired.order.id,true,'true',{NODE_ENV:'production'}));assert.throws(()=>cli(expired.order.id,true,'true',{DATABASE_URL:process.env.TEST_DATABASE_URL}));
  assert.equal(cli(expired.order.id).applied,false);assert.equal(await db.chatMessage.count({where:{orderId:expired.order.id}}),202);
  for(const target of [held,live,fresh]){assert.equal(cli(target.order.id,true).eligible,false);assert.equal(await db.chatMessage.count({where:{orderId:target.order.id}}),1);}
  const result=cli(expired.order.id,true);assert.equal(result.applied,true);assert.equal(result.messages,200);assert.equal(result.notices,200);assert.equal(result.more,true);const second=cli(expired.order.id,true);assert.equal(second.messages,2);assert.equal(second.notices,2);assert.equal(second.more,false);
  assert.equal(await db.order.count({where:{id:expired.order.id}}),1);assert.equal(await db.chatMessage.count({where:{orderId:expired.order.id}}),0);assert.equal(await db.chatReport.count({where:{orderId:held.order.id}}),1);
  assert.equal(cli(expired.order.id,true).messages,0);assert.equal(await db.chatNotice.count({where:{orderId:expired.order.id,kind:'FUTURE_EVENT'}}),1);
 }finally{
  await db.auditLog.deleteMany({where:{entityId:{in:orderIds}}});await db.order.deleteMany({where:{id:{in:orderIds}}});if(user)await db.user.delete({where:{id:user.id}});if(region)await db.region.delete({where:{id:region.id}});await db.$disconnect();
 }
});
