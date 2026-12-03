import { ApiError } from './web-session.mjs';

const invalid=()=>{throw new ApiError(502,'بيانات سجل الاستلام غير صالحة من الخدمة.');};
const id=v=>{if(typeof v!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(v))invalid();return v;};
const integer=v=>{if(!Number.isSafeInteger(v)||v<0||v>2147483647)invalid();return v;};
const label=v=>{if(typeof v!=='string'||!v.trim()||v.length>200)invalid();return v;};
const bool=v=>{if(typeof v!=='boolean')invalid();return v;};
const instant=v=>{if(typeof v!=='string'||!Number.isFinite(Date.parse(v))||new Date(v).toISOString()!==v)invalid();return v;};
const markers=v=>{if(!v||v.isSandbox!==true||v.realCustodyEnabled!==false||v.financialMovement!==false||v.providerRequestSent!==false)invalid();};
export function merchantCustodyCapabilities(v){
 if(!v||v.protocolVersion!==1||v.isSandboxOnly!==true||v.role!=='MERCHANT'||v.realCustodyEnabled!==false||v.financialMovement!==false||v.providerRequestSent!==false||v.riderAcknowledgementEnabled!==false)invalid();
 const historyEnabled=bool(v.historyEnabled),declarationEnabled=bool(v.merchantDeclarationEnabled);if(!historyEnabled&&declarationEnabled)invalid();
 return Object.freeze({historyEnabled,declarationEnabled});
}
export function merchantCustodyHistory(v,vendor){
 markers(v);if(v.protocolVersion!==1||v.vendorOrderId!==vendor||v.historyOnly!==true||v.acknowledgementEnabled!==false||v.refundGranted!==false||v.financiallyComplete!==false)invalid();
 const c=v.custody,o=v.operations;if(!c||!o||!Array.isArray(c.events))invalid();
 const version=integer(c.version),phase=['EMPTY','DECLARED','ACKNOWLEDGED'][version];if(!phase||c.phase!==phase||c.events.length!==version||c.reportedCustodian!==(version===2?'RIDER':'UNKNOWN')||c.syntheticPickupRecorded!==(version===2))invalid();
 const events=c.events.map((e,i)=>{
  if(!e||e.version!==i+1||e.kind!==(i===0?'MERCHANT_DECLARED':'RIDER_ACKNOWLEDGED'))invalid();
  const authoredByMe=bool(e.authoredByMe);
  return Object.freeze({id:id(e.id),version:i+1,kind:e.kind,occurredAt:instant(e.occurredAt),occurredAtCairo:label(e.occurredAtCairo),authoredByMe});
 });
 if(new Set(events.map(e=>e.id)).size!==version||version===2&&(events[1].occurredAt<events[0].occurredAt||events[0].authoredByMe&&events[1].authoredByMe)||c.declarationId!==(version?events[0].id:null)||c.acknowledgementId!==(version===2?events[1].id:null))invalid();
 if(!['PENDING','ACCEPTED','PREPARING','READY','PICKED_UP','DELIVERED','RETURN_REQUESTED','RETURNED','CANCELLED','DISPUTED'].includes(o.vendorStatus)||!['DRAFT','PENDING_CONFIRMATION','CONFIRMED','PICKING_UP','OUT_FOR_DELIVERY','DELIVERED','CANCELLATION_REQUESTED','CANCELLED','DISPUTED'].includes(o.masterStatus))invalid();
 return Object.freeze({vendorOrderId:id(v.vendorOrderId),orderId:id(v.orderId),version,phase,declarationId:c.declarationId,acknowledgementId:c.acknowledgementId,events:Object.freeze(events),snapshotAt:instant(v.snapshotAt),snapshotAtCairo:label(v.snapshotAtCairo),vendorStatus:o.vendorStatus,masterStatus:o.masterStatus,wholeCancellationRequested:bool(o.wholeCancellationRequested),routeFrozen:bool(o.routeFrozen)});
}
export const declarationHolds=Object.freeze({
 ALREADY_DECLARED:'إعلان التاجر اتسجّل قبل كده',MASTER_NOT_PICKUP_OPEN:'الطلب مش مفتوح للاستلام أو فيه طلب إلغاء',BRANCH_NOT_READY:'الفرع لسه مش جاهز للاستلام',NO_CURRENT_ACCEPTED_RIDER:'مفيش مندوب مقبول متاح للخطوة دي',MISSING_ACCEPTANCE_HISTORY:'قبول المندوب محتاج مراجعة',ROUTE_FROZEN:'المسار متوقف للمراجعة',NOT_NEXT_PLANNED_PICKUP:'الفرع مش محطة الاستلام التالية',MISSING_EXACT_FUNDING_CONSENT:'اتفاق تمويل البضاعة محتاج مراجعة',FUNDING_REVIEW_HOLD:'تمويل البضاعة تحت المراجعة',MERCHANT_PRINCIPAL_NOT_CONFIRMED:'تأكيد تمويل أصل البضاعة لسه مش مكتمل',PLATFORM_BACKING_NOT_CONFIRMED:'تغطية التزام المنصة لسه مش مؤكدة',
});
function declarationReceipt(v,vendor,command){
 markers(v);if(v.vendorOrderId!==vendor||v.version!==1||v.kind!=='MERCHANT_DECLARED'||v.authoredByMe!==true||v.statementOnly!==true||v.reportedCustodian!=='UNKNOWN'||v.physicalPickupRecorded!==false||v.riderAcknowledgementEnabled!==false)invalid();
 const vendorVersion=integer(v.vendorOrderVersion),routeVersion=integer(v.routeVersion);
 if(command&&(vendorVersion!==command.expectedVendorVersion||routeVersion!==command.expectedRouteVersion))invalid();
 return Object.freeze({id:id(v.id),occurredAt:instant(v.occurredAt),occurredAtCairo:label(v.occurredAtCairo),vendorVersion,routeVersion});
}
export function merchantDeclarationSnapshot(v,vendor){
 markers(v);if(v.protocolVersion!==1||v.vendorOrderId!==vendor||v.statementOnly!==true||v.reportedCustodian!=='UNKNOWN'||v.physicalPickupRecorded!==false||v.riderAcknowledgementEnabled!==false||v.declaration!==null||!v.snapshot||!Array.isArray(v.holds)||v.holds.some(h=>!Object.hasOwn(declarationHolds,h))||new Set(v.holds).size!==v.holds.length)invalid();
 const s=v.snapshot,vendorVersion=integer(s.vendorOrderVersion),routeVersion=s.routeVersion===null?null:integer(s.routeVersion);integer(s.goodsPiasters);if(s.currency!=='EGP')invalid();
 const canDeclareHint=bool(v.canDeclareHint);if(canDeclareHint&&(v.holds.length||routeVersion===null))invalid();
 return Object.freeze({vendorVersion,routeVersion,canDeclareHint,holds:Object.freeze([...v.holds])});
}

/** One current Merchant/session/vendor-bound declaration, kept only in memory. */
export class MerchantCustodyBook {
 #actor;#revision;#vendor;#disposed=false;#busy=false;#epoch=0;#version=0;#declaration=null;#ack=null;
 #capabilities=null;#history=null;#snapshot=null;#receipt=null;#pending=null;#hold=null;
 constructor(session,vendor,keyFactory=()=>crypto.randomUUID()){
  this.session=session;this.#vendor=id(vendor);if(vendor.length>64)invalid();this.#actor=id(session.actor?.id);this.#revision=session.revision;this.keyFactory=keyFactory;this.#guard();
 }
 get active(){const ok=!this.#disposed&&this.session.authenticated===true&&Number.isSafeInteger(this.#revision)&&this.session.revision===this.#revision&&this.session.actor?.id===this.#actor&&this.session.actor?.role==='MERCHANT';if(!ok)this.clear();return ok;}
 #drop(){this.#capabilities=null;this.#history=null;this.#snapshot=null;this.#receipt=null;this.#hold=null;}
 clear(){this.#epoch++;this.#drop();this.#pending=null;this.#version=0;this.#declaration=null;this.#ack=null;}
 dispose(){this.#disposed=true;this.clear();}
 #guard(){if(!this.active)throw new ApiError(401,'الجلسة أو صفحة الفرع اتغيّرت. سجّل دخولك من جديد.');}
 #current(epoch){this.#guard();if(epoch!==this.#epoch)throw new ApiError(401,'صفحة الفرع اتغيّرت.');}
 get history(){return this.active?this.#history:null;}
 get capabilities(){return this.active?this.#capabilities:null;}
 get snapshot(){return this.active?this.#snapshot:null;}
 get receipt(){return this.active?this.#receipt:null;}
 get pending(){return this.active?this.#pending:null;}
 get hold(){return this.active?this.#hold:null;}
 get #open(){return this.#history&&!this.#history.wholeCancellationRequested&&!this.#history.routeFrozen&&this.#history.vendorStatus==='READY'&&['CONFIRMED','PICKING_UP'].includes(this.#history.masterStatus);}
 get canDeclare(){return this.active&&!this.#busy&&!this.#pending&&this.#capabilities?.declarationEnabled===true&&this.#history?.version===0&&this.#open&&this.#snapshot?.canDeclareHint===true;}
 async #work(action){
  this.#guard();if(this.#busy)throw new ApiError(409,'استنى نتيجة الخطوة الحالية.');this.#busy=true;const epoch=this.#epoch;
  try{return await action(epoch);}catch(e){this.#drop();if(!this.active||[401,403,404].includes(e?.status))this.clear();else if([400,409].includes(e?.status))this.#pending=null;throw e;}finally{this.#busy=false;}
 }
 #accept(value){
  if(value.version<this.#version||this.#declaration&&this.#declaration!==value.declarationId||this.#ack&&this.#ack!==value.acknowledgementId)invalid();
  this.#version=value.version;this.#declaration=value.declarationId;this.#ack=value.acknowledgementId;this.#history=value;
 }
 async #read(epoch){const value=merchantCustodyHistory(await this.session.request(`vendor-orders/${encodeURIComponent(this.#vendor)}/sandbox-custody`),this.#vendor);this.#current(epoch);this.#accept(value);return value;}
 async load(){
  this.#guard();if(this.#pending)throw new ApiError(409,'راجع السجل أو أعد نفس الطلب المحفوظ قبل خطوة جديدة.');
  return this.#work(async epoch=>{
   this.#drop();const caps=merchantCustodyCapabilities(await this.session.request('custody-capabilities'));this.#current(epoch);this.#capabilities=caps;if(!caps.historyEnabled)return;
   const value=await this.#read(epoch);if(value.version||!caps.declarationEnabled)return;
   if(!this.#open){this.#hold='الإعلان متوقف لحين مراجعة الإلغاء أو المسار أو تجهيز الفرع.';return;}
   try{
    const result=await this.session.request(`vendor-orders/${encodeURIComponent(this.#vendor)}/sandbox-custody-declaration`);this.#current(epoch);
    // A concurrent declaration/ACK can make the legacy statement stale. Read
    // current history instead of turning it into a fresh declaration command.
    if(result?.declaration){await this.#read(epoch);this.#hold='السجل اتغيّر. راجع أحدث أحداث الفرع.';return;}
    this.#snapshot=merchantDeclarationSnapshot(result,this.#vendor);
   }catch(e){if(e?.status!==409)throw e;await this.#read(epoch);this.#snapshot=null;this.#hold='الإعلان متوقف. راجع سجل الفرع مع مسؤول التجربة.';}
  });
 }
 async refreshHistory(){return this.#work(async epoch=>{const value=await this.#read(epoch);this.#snapshot=null;
  // A colleague's declaration also blocks a second one. It is never presented
  // as this actor's successful receipt, nor substituted as its author.
  if(value.version>0)this.#pending=null;
 });}
 async declare(consent){
  this.#guard();if(consent!==true||!this.canDeclare)throw new ApiError(409,'حدّث السجل وراجع خطوة الفرع ووافق عليها أولًا.');
  const s=this.#snapshot;this.#pending=Object.freeze({key:id(this.keyFactory()),body:Object.freeze({protocolVersion:1,expectedVendorVersion:s.vendorVersion,expectedRouteVersion:s.routeVersion,confirm:true})});
  return this.#work(epoch=>this.#send(epoch));
 }
 async retry(){this.#guard();if(!this.#pending)throw new ApiError(409,'مفيش طلب معلّق. حدّث السجل.');return this.#work(epoch=>this.#send(epoch));}
 async #send(epoch){
  const c=this.#pending,result=await this.session.request(`vendor-orders/${encodeURIComponent(this.#vendor)}/sandbox-custody-declaration`,{method:'POST',key:c.key,body:c.body});this.#current(epoch);
  const receipt=declarationReceipt(result,this.#vendor,c.body);this.#pending=null;this.#receipt=receipt;this.#snapshot=null;this.#history=null;this.#version=1;this.#declaration=receipt.id;
  try{await this.#read(epoch);}catch(e){if([401,403,404].includes(e?.status))throw e;this.#hold='إعلانك اتسجّل. حدّث السجل لما الخدمة ترجع.';}
  return receipt;
 }
}
