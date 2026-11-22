import '../dist/env.js';
import { PrismaClient } from '@prisma/client';

// Named sandbox order only. No broad database purge or startup hook.
const args=process.argv.slice(2), apply=args.includes('--apply');
const position=args.indexOf('--order-id'), orderId=position>=0?args[position+1]:undefined;
const allowed=new Set(['--apply','--order-id',orderId]);
let db;
try {
  if(args.some(arg=>!allowed.has(arg)) || args.filter(arg=>arg==='--order-id').length!==1 || !/^[A-Za-z0-9_-]{1,64}$/.test(orderId??'')) throw Error('Invalid arguments');
  const target=new URL(process.env.TEST_DATABASE_URL??'file:///');
  const original=new URL(process.env.DATABASE_URL??'file:///');
  if(!['postgresql:','postgres:'].includes(original.protocol) || process.env.ALLOW_SYNTHETIC_CHAT_PURGE!=='true' || process.env.NODE_ENV!=='test' || !['postgresql:','postgres:'].includes(target.protocol) || !['127.0.0.1','localhost','[::1]'].includes(target.hostname) || !target.pathname.endsWith('_test') || original.pathname===target.pathname) throw Error('Isolated local test database required');
  process.env.DATABASE_URL=target.href;
  db=new PrismaClient();
  const result=await db.$transaction(async tx=>{
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id=${orderId} FOR UPDATE`;
    const order=await tx.order.findFirst({where:{id:orderId,isSandbox:true,createdAt:{lt:new Date(Date.now()-24*3600000)}}});
    // Preserve every reported order regardless of report status until hold/appeal policy is approved.
    if(!order || await tx.chatReport.count({where:{orderId}})) return {eligible:false,applied:false,messages:0,notices:0};
    const messages=await tx.chatMessage.findMany({where:{orderId},orderBy:{sequence:'asc'},take:200,select:{id:true}});
    const notices=await tx.chatNotice.findMany({where:{orderId,kind:'CHAT_MESSAGE'},orderBy:{id:'asc'},take:200,select:{id:true}});
    if(!apply) return {eligible:true,applied:false,messages:messages.length,notices:notices.length};
    await tx.chatNotice.deleteMany({where:{orderId,kind:'CHAT_MESSAGE',id:{in:notices.map(row=>row.id)}}});
    await tx.chatMessage.deleteMany({where:{orderId,id:{in:messages.map(row=>row.id)}}});
    const more=await tx.chatMessage.count({where:{orderId}})+await tx.chatNotice.count({where:{orderId,kind:'CHAT_MESSAGE'}});
    if(!more){await tx.chatRead.deleteMany({where:{orderId}});await tx.chatBlock.deleteMany({where:{orderId}});}
    await tx.auditLog.create({data:{action:'SANDBOX_CHAT_RETENTION_APPLIED',entityKind:'Order',entityId:orderId,detailJson:{messages:messages.length,notices:notices.length,more:more>0}}});
    return {eligible:true,applied:true,messages:messages.length,notices:notices.length,more:more>0};
  },{timeout:15000});
  console.log(JSON.stringify(result));
} catch {
  console.error('Sandbox chat retention rejected or failed; verify explicit flags, named expired sandbox order, isolated local test DB and report holds. No database reset attempted.');
  process.exitCode=1;
} finally { if(db) await db.$disconnect(); }
