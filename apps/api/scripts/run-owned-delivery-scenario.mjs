import '../dist/env.js';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { PrismaClient } from '@prisma/client';
import { financeLabTarget } from './owned-finance-schema.mjs';
import { ownedScenarioOptions } from './owned-scenario-options.mjs';

const apiRoot=fileURLToPath(new URL('..',import.meta.url)),marker=new URL('../../../.local/owned-finance-lab.json',import.meta.url);
const protectedModels=['sandboxFundingIntent','sandboxFundingConsent','sandboxFundingTransfer','sandboxFinancialJournal','sandboxFinancialLine','sandboxFundingClaim','sandboxFundingClaimEvent','sandboxFundingAcknowledgement','sandboxFundingConfirmation','sandboxFundingInstruction','sandboxFundingInstructionEvent','sandboxFundingExecutionAttempt','sandboxFundingOutgoingObservation','sandboxFundingOutgoingConflict','sandboxFundingBeneficiaryAcknowledgement','sandboxFinanceMutationFence','sandboxFundingOutgoingReceipt','sandboxFinanceReviewEvent','sandboxCustodyEvent','sandboxDeliveryDeclaration','sandboxDeliveryAcknowledgement','sandboxDeliveryCompletion'];
async function publicCounts(options){const result=[];for(const url of [options.developmentUrl,options.testUrl]){const db=new PrismaClient({datasourceUrl:url});try{result.push(await db.$transaction(protectedModels.map(m=>db[m].count()),{isolationLevel:'RepeatableRead'}));}finally{await db.$disconnect();}}return result;}

/** This call creates the child and its original marker. It refuses an existing
 * marker, never adopts a schema, and stops only that exact owned child. */
export async function runOwnedDeliveryScenario({allow=false,vendors=4,vehicle='MOTORCYCLE',captureContracts=false}={}){
 const records=[],capture=(kind,role,value)=>{if(captureContracts)records.push({kind,role,value:structuredClone(value)});};
 const scenario=ownedScenarioOptions(['--delivery-scenario',`--vendors=${vendors}`,`--vehicle=${vehicle}`]);
 const options={allow,developmentUrl:process.env.DATABASE_URL,testUrl:process.env.TEST_DATABASE_URL};financeLabTarget(options);
 await assert.rejects(readFile(marker),/ENOENT/);
 const baseline=await publicCounts(options),socket=createServer();await new Promise(r=>socket.listen(0,'127.0.0.1',r));const port=socket.address().port;await new Promise(r=>socket.close(r));
 const child=spawn(process.execPath,['scripts/owned-finance-lab.mjs','--delivery-scenario',`--vendors=${scenario.vendors}`,`--vehicle=${scenario.vehicle}`],{cwd:apiRoot,env:{...process.env,NODE_ENV:'test',ALLOW_SYNTHETIC_FINANCE_LAB:'true',FINANCE_LAB_PORT:String(port)},stdio:['ignore','pipe','pipe'],windowsHide:true});
 let diagnostic='';child.stdout.resume();child.stderr.on('data',chunk=>{const match=/Owned finance lab setup failed \(stage=[a-z-]+, code=[A-Z0-9_]+\)/.exec(String(chunk));if(match)diagnostic=match[0];});let exited=false,meta,db,checks=0,stopped=false;
 const exit=new Promise(r=>child.once('exit',code=>{exited=true;r(code);}));
 async function request(token,path,method='GET',body,key=randomUUID(),expected=200){
  const response=await fetch(`http://127.0.0.1:${port}/api${path}`,{method,headers:{...(token?{Authorization:`Bearer ${token}`} : {}),'Content-Type':'application/json','Idempotency-Key':key},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(15000)});
  assert.equal(response.status,expected,`Owned synthetic delivery request rejected (${expected})`);checks++;return {body:await response.json(),headers:response.headers};
 }
 async function stop(){
  if(stopped)return;if(!meta)throw new Error('Owned startup did not establish its marker; no unknown scope adopted');
  const current=JSON.parse(await readFile(marker,'utf8'));assert.equal(current.runId,meta.runId);assert.equal(current.schema,meta.schema);
  const headers={'x-demo-control':meta.runId},status=await fetch(`${meta.apiOrigin}/__owned-finance-lab/status`,{headers,signal:AbortSignal.timeout(5000)}),state=status.ok?await status.json():null;
  assert.equal(state?.runId,meta.runId);assert.equal(state?.schema,meta.schema);assert.equal(state?.providerSending,false);
  const response=await fetch(`${meta.apiOrigin}/__owned-finance-lab/stop`,{method:'POST',headers,signal:AbortSignal.timeout(5000)});assert.equal(response.status,202);
  let deadlineTimer,code;try{code=await Promise.race([exit,new Promise((_,reject)=>{deadlineTimer=setTimeout(()=>reject(new Error('Owned stop not confirmed; preserve marker for review')),15000);})]);}finally{clearTimeout(deadlineTimer);}assert.equal(code,0);await assert.rejects(readFile(marker),/ENOENT/);stopped=true;
 }
 try{
  const deadline=Date.now()+120000;
  while(Date.now()<deadline&&!exited){try{const value=JSON.parse(await readFile(marker,'utf8'));if(value.mode==='SYNTHETIC_OWNED_FINANCE_SCHEMA_ONLY'){meta=value;break;}}catch{}await new Promise(r=>setTimeout(r,150));}
  assert.ok(meta,'Owned synthetic child did not become ready'+(diagnostic?': '+diagnostic:''));assert.equal(meta.apiOrigin,`http://127.0.0.1:${port}`);assert.equal(meta.deliveryScenario,true);assert.equal(meta.scenarioVendorCount,vendors);assert.equal(meta.scenarioVehicle,vehicle);assert.equal(meta.providerSending,false);assert.match(meta.schema,/^tayarak_finance_demo_[a-f0-9]{24}$/);
  const headers={'x-demo-control':meta.runId},status=await fetch(`${meta.apiOrigin}/__owned-finance-lab/status`,{headers}),state=await status.json();assert.equal(state.runId,meta.runId);assert.equal(state.schema,meta.schema);
  const url=new URL(options.testUrl);url.searchParams.set('schema',meta.schema);db=new PrismaClient({datasourceUrl:url.href});
  assert.equal((await db.$queryRaw`SELECT sandbox_custody_owned_schema() AS owned`)[0].owned,true);
  async function login(kind,role){const token=(await request(null,'/auth/login','POST',meta.credentials[kind],randomUUID(),200)).body.accessToken;assert.equal((await request(token,'/auth/me')).body.role,role);return token;}
  const customer=await login('customer','CUSTOMER'),merchant=await login('merchant','MERCHANT'),rider=await login('rider','RIDER');assert.notEqual(customer,merchant);assert.notEqual(customer,rider);assert.notEqual(merchant,rider);
  const cCaps=(await request(customer,'/delivery-capabilities')).body,rCaps=(await request(rider,'/delivery-capabilities')).body;assert.equal(cCaps.customerCompletionEnabled,true);assert.equal(rCaps.riderDeclarationEnabled,true);capture('capabilities','CUSTOMER',cCaps);capture('capabilities','RIDER',rCaps);
  const order=(await request(customer,`/orders/${meta.orderId}`)).body;assert.equal(order.vendorOrders.length,vendors);assert.equal(order.isSandbox,true);
  await request(merchant,`/customer/orders/${meta.orderId}/sandbox-delivery-completion`,'GET',undefined,randomUUID(),403);
  await request(customer,'/rider/delivery-history-targets','GET',undefined,randomUUID(),403);
  await request(null,'/rider/delivery-history-targets','GET',undefined,randomUUID(),401);
  const invariant=async()=>({transfers:await db.sandboxFundingTransfer.count(),journals:await db.sandboxFinancialJournal.count(),lines:await db.sandboxFinancialLine.count(),stock:await db.product.findMany({select:{id:true,stockQuantity:true},orderBy:{id:'asc'}})}),before=await invariant();
  assert.equal(await db.sandboxCustodyEvent.count(),0);assert.equal(await db.sandboxDeliveryDeclaration.count(),0);assert.equal(await db.sandboxDeliveryAcknowledgement.count(),0);assert.equal(await db.sandboxDeliveryCompletion.count(),0);
  for(let i=0;i<vendors;i++){
   const assignment=await db.dispatchAssignment.findUniqueOrThrow({where:{orderId:meta.orderId},include:{route:true}}),head=assignment.route.plan.stops[0];assert.equal(head.kind,'PICKUP');assert.equal(head.orderId,meta.orderId);assert.ok(order.vendorOrders.some(v=>v.id===head.vendorOrderId));
   const read=(await request(merchant,`/vendor-orders/${head.vendorOrderId}/sandbox-custody-declaration`)).body;assert.equal(read.canDeclareHint,true);
   await request(merchant,`/vendor-orders/${head.vendorOrderId}/sandbox-custody-declaration`,'POST',{protocolVersion:1,expectedVendorVersion:read.snapshot.vendorOrderVersion,expectedRouteVersion:read.snapshot.routeVersion,confirm:true},randomUUID(),201);
   const snapshot=(await request(rider,`/rider/vendor-orders/${head.vendorOrderId}/sandbox-pickup-acknowledgement`)).body;
   const ack=await request(rider,`/rider/vendor-orders/${head.vendorOrderId}/sandbox-pickup-acknowledgement`,'POST',{protocolVersion:1,...snapshot.snapshot,confirm:true},randomUUID(),201);assert.equal(ack.body.realCustodyEnabled,false);assert.equal(ack.body.financialMovement,false);
  }
  assert.equal((await db.order.findUniqueOrThrow({where:{id:meta.orderId}})).status,'OUT_FOR_DELIVERY');
  const rRead=(await request(rider,`/rider/orders/${meta.orderId}/sandbox-delivery`)).body,rBody=Object.freeze({protocolVersion:1,expectedDeliveryVersion:rRead.snapshot.deliveryVersion,expectedOrderVersion:rRead.snapshot.orderVersion,expectedRouteVersion:rRead.snapshot.routeVersion,expectedRiderOperationVersion:rRead.snapshot.riderOperationVersion,confirm:true}),rKey=randomUUID();assert.equal(rRead.canDeclareHint,true);capture('statements','RIDER',rRead);
  await request(customer,`/rider/orders/${meta.orderId}/sandbox-delivery-declaration`,'POST',rBody,randomUUID(),403);
  const declaration=(await request(rider,`/rider/orders/${meta.orderId}/sandbox-delivery-declaration`,'POST',rBody,rKey,201)).body;assert.equal(declaration.physicalDeliveryVerified,false);capture('riderReceipt','RIDER',declaration);
  const cRead=(await request(customer,`/customer/orders/${meta.orderId}/sandbox-delivery-completion`)).body,cBody=Object.freeze({protocolVersion:1,...cRead.snapshot,confirm:true}),cKey=randomUUID();assert.equal(cRead.canCompleteHint,true);capture('completion','CUSTOMER',cRead);if(captureContracts)capture('statements','CUSTOMER',(await request(customer,`/customer/orders/${meta.orderId}/sandbox-delivery`)).body);
  await request(customer,`/customer/orders/${meta.orderId}/sandbox-delivery-completion`,'POST',{...cBody,confirm:false},randomUUID(),400);
  const complete=(await request(customer,`/customer/orders/${meta.orderId}/sandbox-delivery-completion`,'POST',cBody,cKey,201)).body;assert.equal(complete.syntheticOperationallyComplete,true);capture('completionReceipt','CUSTOMER',complete);
  for(const key of ['physicalDeliveryVerified','financialMovement','verifiedPayment','refundGranted','deliveryFeeRecognized','commissionRecognized','financiallyComplete','providerRequestSent'])assert.equal(complete[key],false);
  assert.deepEqual((await request(customer,`/customer/orders/${meta.orderId}/sandbox-delivery-completion`,'POST',cBody,cKey,201)).body,complete);assert.deepEqual((await request(rider,`/rider/orders/${meta.orderId}/sandbox-delivery-declaration`,'POST',rBody,rKey,201)).body,declaration);
  await request(customer,`/customer/orders/${meta.orderId}/sandbox-delivery-completion`,'POST',cBody,randomUUID(),409);
  await request(customer,`/customer/orders/${meta.orderId}/sandbox-delivery-completion`,'POST',{...cBody,expectedOrderVersion:cBody.expectedOrderVersion+1},cKey,409);
  const final=await db.order.findUniqueOrThrow({where:{id:meta.orderId},include:{vendorOrders:true,dispatchAssignment:{include:{route:true}},dispatchJob:true}});assert.equal(final.status,'DELIVERED');assert.equal(final.chosenVehicleType,vehicle);assert.equal(final.vendorOrders.length,vendors);assert.ok(final.vendorOrders.every(v=>v.status==='DELIVERED'));assert.equal(final.dispatchAssignment.active,false);assert.deepEqual(final.dispatchAssignment.route.plan.stops,[]);assert.equal(final.dispatchJob.state,'COMPLETED');
  assert.equal(await db.sandboxCustodyEvent.count(),vendors*2);assert.equal(await db.sandboxDeliveryDeclaration.count(),1);assert.equal(await db.sandboxDeliveryAcknowledgement.count(),1);assert.equal(await db.sandboxDeliveryCompletion.count(),1);
  assert.deepEqual(await invariant(),before);assert.equal(await db.auditLog.count({where:{action:'SANDBOX_DELIVERY_COMPLETED'}}),1);
  for(const[token,audience]of[[customer,'customer'],[rider,'rider']]){const history=await request(token,`/${audience}/orders/${meta.orderId}/sandbox-delivery-completion`);assert.equal(history.headers.get('cache-control'),'no-store');assert.equal(history.body.phase,'COMPLETED');assert.equal(history.body.canCompleteHint,false);capture('completion',audience.toUpperCase(),history.body);if(captureContracts)capture('statements',audience.toUpperCase(),(await request(token,`/${audience}/orders/${meta.orderId}/sandbox-delivery`)).body);}
  const targets=(await request(rider,'/rider/delivery-history-targets')).body;assert.deepEqual(targets.items.map(v=>v.orderId),[meta.orderId]);capture('targets','RIDER',targets);
  await request(customer,`/orders/${meta.orderId}/cancellation-requests`,'POST',{reason:'Synthetic completed full-order historical cancellation review'},randomUUID(),201);
  assert.equal((await db.order.findUniqueOrThrow({where:{id:meta.orderId}})).status,'DELIVERED');assert.equal(await db.cancellationRequest.count({where:{orderId:meta.orderId}}),1);assert.equal(await db.refundRecord.count(),0);assert.equal((await db.dispatchRoute.findUniqueOrThrow({where:{id:final.dispatchAssignment.routeId}})).isFrozen,false);assert.deepEqual(await invariant(),before);
  assert.deepEqual((await request(customer,`/customer/orders/${meta.orderId}/sandbox-delivery-completion`,'POST',cBody,cKey,201)).body,complete);
  await db.$disconnect();db=null;await stop();assert.deepEqual(await publicCounts(options),baseline);
  return {mode:'SYNTHETIC_OWNED_DELIVERY_CYCLE_ONLY',vendors,vehicle,httpChecks:checks,independentPickupEvents:vendors*2,deliveryStatements:2,completions:1,publicTablesChecked:protectedModels.length,publicPreserved:true,ownedChildStopped:true,physicalDeliveryVerified:false,financialMovement:false,providerSending:false,...(captureContracts?{contracts:{protocolVersion:1,mode:'SYNTHETIC_OWNED_DELIVERY_CONTRACTS_ONLY',orderId:meta.orderId,records,physicalDeliveryVerified:false,financialMovement:false,providerSending:false}}:{})};
 }finally{if(db)await db.$disconnect();if(meta&&!stopped)await stop();}
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{const args=process.argv.slice(2);if(args.filter(v=>v==='--allow').length!==1)throw new Error('Explicit --allow required');const scenario=ownedScenarioOptions(['--delivery-scenario',...args.filter(v=>v!=='--allow')]);console.log(JSON.stringify(await runOwnedDeliveryScenario({allow:true,vendors:scenario.vendors,vehicle:scenario.vehicle})));}
 catch{console.error('Owned synthetic delivery cycle failed; no live provider requested. Preserve any retained marker for original-owner review.');process.exitCode=1;}
}
