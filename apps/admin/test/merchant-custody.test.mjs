import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ApiError,WebSession} from '../src/app/web-session.mjs';
import {MerchantCustodyBook,merchantCustodyCapabilities,merchantCustodyHistory,merchantDeclarationSnapshot} from '../src/app/merchant-custody.mjs';
const vendor='vendor-1',time='2026-11-24T06:00:00.000Z';
const flags=()=>({isSandbox:true,realCustodyEnabled:false,financialMovement:false,providerRequestSent:false});
const statementFlags=()=>({...flags(),statementOnly:true,reportedCustodian:'UNKNOWN',physicalPickupRecorded:false,riderAcknowledgementEnabled:false});
const caps=(extra={})=>({protocolVersion:1,isSandboxOnly:true,role:'MERCHANT',historyEnabled:true,merchantDeclarationEnabled:true,riderAcknowledgementEnabled:false,realCustodyEnabled:false,financialMovement:false,providerRequestSent:false,...extra});
const history=(version=0,ops={},mine=true)=>({...flags(),protocolVersion:1,historyOnly:true,acknowledgementEnabled:false,refundGranted:false,financiallyComplete:false,vendorOrderId:vendor,orderId:'order-1',snapshotAt:time,snapshotAtCairo:'٢٤ نوفمبر ٨ صباحًا',custody:{version,phase:['EMPTY','DECLARED','ACKNOWLEDGED'][version],declarationId:version?'decl-1':null,acknowledgementId:version===2?'ack-1':null,reportedCustodian:version===2?'RIDER':'UNKNOWN',syntheticPickupRecorded:version===2,events:[...(version?[{id:'decl-1',version:1,kind:'MERCHANT_DECLARED',occurredAt:time,occurredAtCairo:'٢٤ نوفمبر ٨ صباحًا',authoredByMe:mine}]:[]),...(version===2?[{id:'ack-1',version:2,kind:'RIDER_ACKNOWLEDGED',occurredAt:time,occurredAtCairo:'٢٤ نوفمبر ٨ صباحًا',authoredByMe:false}]:[])]},operations:{vendorStatus:version===2?'PICKED_UP':'READY',masterStatus:'PICKING_UP',wholeCancellationRequested:false,routeFrozen:false,...ops}});
const snapshot=(extra={})=>({...statementFlags(),protocolVersion:1,vendorOrderId:vendor,declaration:null,snapshot:{vendorOrderVersion:4,routeVersion:7,goodsPiasters:101,currency:'EGP'},holds:[],canDeclareHint:true,...extra});
const receipt=(extra={})=>({...statementFlags(),id:'decl-1',vendorOrderId:vendor,version:1,kind:'MERCHANT_DECLARED',occurredAt:time,occurredAtCairo:'٢٤ نوفمبر ٨ صباحًا',vendorOrderVersion:4,routeVersion:7,authoredByMe:true,...extra});
const session=request=>({actor:{id:'merchant-1',role:'MERCHANT'},revision:1,authenticated:true,request});
const denied=code=>e=>e instanceof ApiError&&e.status===code;
const read=(path,version=0)=>path==='custody-capabilities'?caps():path.endsWith('sandbox-custody')?history(version):snapshot();

test('Merchant capability is synthetic, role-specific and public-off with no private identifiers',()=>{
 assert.deepEqual(merchantCustodyCapabilities(caps({historyEnabled:false,merchantDeclarationEnabled:false})),{historyEnabled:false,declarationEnabled:false});
 for(const patch of [{historyEnabled:false},{role:'RIDER'},{riderAcknowledgementEnabled:true},{financialMovement:true},{historyEnabled:'true'},{isSandboxOnly:false}])assert.throws(()=>merchantCustodyCapabilities(caps(patch)),denied(502));
});
test('Merchant history opens after the goods reached the customer',()=>{
 assert.equal(merchantCustodyHistory(history(2,{vendorStatus:'DELIVERED',masterStatus:'DELIVERED'}),vendor).vendorStatus,'DELIVERED');
});
test('Merchant history preserves original colleague authorship and validates immutable synthetic chain',()=>{
 const value=merchantCustodyHistory({...history(2,{},false),rawProof:'private',actorId:'private'},vendor);assert.equal(value.events[0].authoredByMe,false);assert.equal(value.events[1].authoredByMe,false);assert(!JSON.stringify(value).includes('private'));assert(value.snapshotAtCairo.includes('نوفمبر'));assert(Object.isFrozen(value.events));
 // A former original Rider can now be a Merchant branch member. Historical
 // authorship survives that role change; it never grants a current ACK action.
 const formerRider=history(2,{},false);formerRider.custody.events[1].authoredByMe=true;
 assert.equal(merchantCustodyHistory(formerRider,vendor).events[1].authoredByMe,true);
 for(const change of [v=>v.financialMovement=true,v=>v.vendorOrderId='other',v=>v.custody.events[1].authoredByMe=true,v=>v.custody.events[1].id='decl-1',v=>v.custody.declarationId='other',v=>v.custody.events[1].occurredAt='2026-11-23T06:00:00.000Z',v=>v.operations.masterStatus='UNKNOWN']){const v=history(2);change(v);assert.throws(()=>merchantCustodyHistory(v,vendor),denied(502));}
});
test('declaration prerequisite parser rejects live, unknown holds and inconsistent readiness without retaining amounts',()=>{
 for(const patch of [{financialMovement:true},{vendorOrderId:'other'},{declaration:receipt()},{holds:['UNKNOWN']},{holds:['ROUTE_FROZEN']},{snapshot:{vendorOrderVersion:4,routeVersion:null,goodsPiasters:101,currency:'EGP'}},{canDeclareHint:'true'}])assert.throws(()=>merchantDeclarationSnapshot(snapshot(patch),vendor),denied(502));
 const value=merchantDeclarationSnapshot(snapshot(),vendor);assert.equal(value.vendorVersion,4);assert.equal(value.goodsPiasters,undefined);assert.equal(value.currency,undefined);
});
test('Merchant declaration requires consent and freezes only exact current server versions',async()=>{
 let writes=0;const api=session(async(path,options)=>{if(options){writes++;assert.equal(path,`vendor-orders/${vendor}/sandbox-custody-declaration`);assert.deepEqual(options.body,{protocolVersion:1,expectedVendorVersion:4,expectedRouteVersion:7,confirm:true});assert.equal(options.key,'synthetic-key');assert.throws(()=>options.body.expectedRouteVersion++,TypeError);return receipt();}return read(path,writes?1:0);});
 const book=new MerchantCustodyBook(api,vendor,()=> 'synthetic-key');await assert.rejects(book.declare(true),denied(409));await book.load();await assert.rejects(book.declare(false),denied(409));assert.equal(writes,0);await book.declare(true);assert.equal(writes,1);assert.equal(book.history.phase,'DECLARED');assert.equal(book.receipt.id,'decl-1');assert.equal(book.canDeclare,false);await assert.rejects(book.retry(),denied(409));
});
test('uncertain declaration retries the exact same body/key and never automatically changes the command',async()=>{
 let writes=0,saved;const api=session(async(path,options)=>{if(options){writes++;if(writes===1){saved=structuredClone(options);throw new ApiError(503,'Synthetic uncertain commit');}assert.deepEqual(options,saved);return receipt();}return read(path,writes>1?1:0);});
 const book=new MerchantCustodyBook(api,vendor,()=> 'exact-key');await book.load();await assert.rejects(book.declare(true),denied(503));assert(book.pending);assert.equal(book.history,null);await assert.rejects(book.load(),denied(409));await book.retry();assert.equal(writes,2);assert.equal(book.pending,null);
});
test('parent refresh reads history while uncertain and requires new consent after a stale command conflict',async()=>{
 let writes=0,prepares=0,keys=0,newer=false,saved,posted=false;
 const api=session(async(path,options)=>{
  if(options){writes++;if(writes===1){saved=structuredClone(options);throw new ApiError(503,'Synthetic uncertain request');}if(writes===2){assert.deepEqual(options,saved);throw new ApiError(409,'Synthetic current order version changed');}assert.deepEqual(options.body,{protocolVersion:1,expectedVendorVersion:5,expectedRouteVersion:8,confirm:true});posted=true;return receipt({vendorOrderVersion:5,routeVersion:8});}
  if(path==='custody-capabilities')return caps();if(path.endsWith('sandbox-custody'))return history(posted?1:0);prepares++;return snapshot(newer?{snapshot:{vendorOrderVersion:5,routeVersion:8,goodsPiasters:101,currency:'EGP'}}:{});
 });
 const book=new MerchantCustodyBook(api,vendor,()=> 'parent-refresh-key-'+(++keys));await book.load();await assert.rejects(book.declare(true),denied(503));newer=true;
 await book.refreshHistory();assert.deepEqual(book.pending.body,saved.body);assert.equal(book.pending.key,saved.key);assert.equal(prepares,1);assert.equal(writes,1);await assert.rejects(book.load(),denied(409));
 await assert.rejects(book.retry(),denied(409));assert.equal(book.pending,null);await book.load();assert.equal(prepares,2);await assert.rejects(book.declare(false),denied(409));assert.equal(writes,2);await book.declare(true);assert.equal(writes,3);assert.equal(keys,2);
});
test('a colleague declaration resolves uncertainty as history without claiming the current actor authored it',async()=>{
 let writes=0;const api=session(async(path,options)=>{if(options){writes++;throw new ApiError(0,'Synthetic disconnect');}if(path.endsWith('sandbox-custody')&&writes)return history(1,{},false);return read(path);});
 const book=new MerchantCustodyBook(api,vendor);await book.load();await assert.rejects(book.declare(true),denied(0));await book.refreshHistory();assert.equal(writes,1);assert.equal(book.pending,null);assert.equal(book.receipt,null);assert.equal(book.history.events[0].authoredByMe,false);assert.equal(book.canDeclare,false);
});
test('valid known declaration plus failed history read keeps receipt without another command',async()=>{
 let committed=false;const api=session(async(path,options)=>{if(options){committed=true;return receipt();}if(committed)throw new ApiError(503,'Synthetic read outage');return read(path);});
 const book=new MerchantCustodyBook(api,vendor);await book.load();await book.declare(true);assert.equal(book.receipt.id,'decl-1');assert(book.hold);assert.equal(book.pending,null);assert.equal(book.canDeclare,false);await assert.rejects(book.retry(),denied(409));
});
test('malformed201 receipt keeps the command uncertain until exact replay succeeds',async()=>{
 for(const patch of [{financialMovement:true},{authoredByMe:false},{vendorOrderVersion:5},{physicalPickupRecorded:true},{vendorOrderId:'other'},{kind:'RIDER_ACKNOWLEDGED'}]){
  let writes=0;const api=session(async(path,options)=>options?receipt(++writes===1?patch:{}):read(path,writes>1?1:0));const book=new MerchantCustodyBook(api,vendor);await book.load();await assert.rejects(book.declare(true),denied(502));assert(book.pending);await book.retry();assert.equal(writes,2);assert.equal(book.pending,null);
 }
});
test('definitive rejection erases command/private reads without asserting the server rolled back',async()=>{
 for(const code of [400,401,403,404,409]){const api=session(async(path,options)=>{if(options)throw new ApiError(code,'Synthetic denial');return read(path);}),book=new MerchantCustodyBook(api,vendor);await book.load();await assert.rejects(book.declare(true),denied(code));assert.equal(book.pending,null);assert.equal(book.history,null);assert.equal(book.receipt,null);}
 // A declaration may have committed before a Rider ACK makes the old statement
 // facade return409. Only current history determines the retained result.
 let acknowledged=false;const api=session(async(path,options)=>{if(options){acknowledged=true;throw new ApiError(409,'Synthetic ACK raced statement publication');}return read(path,acknowledged?2:0);}),book=new MerchantCustodyBook(api,vendor);
 await book.load();await assert.rejects(book.declare(true),denied(409));await book.load();assert.equal(book.history.phase,'ACKNOWLEDGED');assert.equal(book.receipt,null);assert.equal(book.canDeclare,false);
});
test('same actor new session, actor change, role loss or expiry erase a pending declaration without another request',async()=>{
 for(const change of [s=>s.revision++,s=>s.actor={id:'other',role:'MERCHANT'},s=>s.actor.role='RIDER',s=>s.authenticated=false]){let calls=0;const api=session(async(path,options)=>{calls++;if(options)throw new ApiError(503,'Synthetic uncertainty');return read(path);}),book=new MerchantCustodyBook(api,vendor);await book.load();await assert.rejects(book.declare(true),denied(503));change(api);const before=calls;assert.equal(book.active,false);assert.equal(book.pending,null);assert.equal(book.history,null);await assert.rejects(book.retry(),denied(401));assert.equal(calls,before);}
});
test('disposing an in-flight declaration withholds its result and prevents parallel commands',async()=>{
 let release,writes=0;const waiting=new Promise(r=>release=r),api=session(async(path,options)=>{if(options){writes++;return waiting;}return read(path);}),book=new MerchantCustodyBook(api,vendor);await book.load();const first=book.declare(true),rejected=assert.rejects(first,denied(401));await assert.rejects(book.declare(true),denied(409));book.dispose();release(receipt());await rejected;assert.equal(writes,1);assert.equal(book.receipt,null);
});
test('epoch clear invalidates old publication but permits React Strict Mode to start a new read',async()=>{
 let release;const waiting=new Promise(r=>release=r);let delayed=true;const api=session(path=>delayed?waiting:Promise.resolve(read(path))),book=new MerchantCustodyBook(api,vendor);const first=book.load(),rejected=assert.rejects(first,denied(401));book.clear();release(caps());await rejected;delayed=false;await book.load();assert.equal(book.canDeclare,true);
});
test('known cancellation/freeze/preparation/terminal master never prepares or enables a declaration',async()=>{
 for(const ops of [{wholeCancellationRequested:true},{routeFrozen:true},{vendorStatus:'PREPARING'},{masterStatus:'DELIVERED'}]){let prepared=0;const api=session(async path=>{if(path==='custody-capabilities')return caps();if(path.endsWith('sandbox-custody'))return history(0,ops);prepared++;return snapshot();}),book=new MerchantCustodyBook(api,vendor);await book.load();assert.equal(prepared,0);assert.equal(book.canDeclare,false);assert(book.hold);}
});
test('capability off makes no object request and historical colleague/ACK needs no legacy preparation',async()=>{
 let calls=0;const off=new MerchantCustodyBook(session(async path=>{calls++;assert.equal(path,'custody-capabilities');return caps({historyEnabled:false,merchantDeclarationEnabled:false});}),vendor);await off.load();assert.equal(calls,1);assert.equal(off.history,null);
 for(const version of [1,2]){const paths=[],book=new MerchantCustodyBook(session(async path=>{paths.push(path);return path==='custody-capabilities'?caps():history(version,{},false);}),vendor);await book.load();assert.equal(paths.length,2);assert.equal(book.canDeclare,false);assert.equal(book.history.version,version);}
});
test('history is monotonic and cannot replace already observed declaration/ACK identity',async()=>{
 let value=history(1),api=session(async path=>path==='custody-capabilities'?caps():value),book=new MerchantCustodyBook(api,vendor);await book.load();value=history(0);await assert.rejects(book.refreshHistory(),denied(502));value=history(1);value.custody.declarationId='other';value.custody.events[0].id='other';await assert.rejects(book.refreshHistory(),denied(502));assert.equal(book.history,null);
});
test('WebSession exposes an opaque read-only revision and same-actor login invalidates a custody book',async()=>{
 const api=new WebSession(async path=>new Response(JSON.stringify(path.endsWith('login')?{accessToken:'A'.repeat(43),expiresAt:new Date(Date.now()+3600000).toISOString()}:path.endsWith('auth/me')?{id:'merchant-1',displayName:'تاجر مصطنع',role:'MERCHANT'}:read(path.replace('/api/',''))),{status:200,headers:{'content-type':'application/json'}}));
 assert.equal(api.authenticated,false);const initial=api.revision;await api.login('+19950000000000','synthetic password only',['MERCHANT']);assert(api.revision>initial);assert.equal(api.authenticated,true);assert.throws(()=>api.revision=0,TypeError);const book=new MerchantCustodyBook(api,vendor);await book.load();assert(book.canDeclare);await api.login('+19950000000000','synthetic password only',['MERCHANT']);assert.equal(book.active,false);assert.equal(book.history,null);api.clear();assert.equal(api.authenticated,false);
});
