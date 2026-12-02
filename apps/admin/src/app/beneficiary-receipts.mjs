import { ApiError } from './web-session.mjs';
const states=new Set(['EXECUTED','EXECUTION_PENDING','OUTCOME_UNKNOWN','PROVIDER_CONFIRMED','REJECTED_NO_FUNDS_MOVED','HELD_PROVIDER_CONFLICT']);
const definitive=e=>e instanceof ApiError&&[400,401,403,404,409,429,503].includes(e.status);
const invalid=()=>{throw new ApiError(502,'بيانات استلام المستحقات غير صالحة.');};
const identifier=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(v)?v:invalid();
const label=v=>typeof v==='string'&&v.trim()&&v.length<=500?v:invalid();
const instant=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v?v:invalid();
const amount=v=>Number.isSafeInteger(v)&&v>0&&v<=2147483647?v:invalid();
function markers(v){if(!v||typeof v!=='object'||v.isSandbox!==true||v.verifiedFunds!==false||v.financialPosting!==false)invalid();}
export function beneficiaryAttempt(v){
 markers(v);if(v.flow!=='PLATFORM_TO_MERCHANT'||v.currency!=='EGP'||!states.has(v.state)||!Number.isSafeInteger(v.version)||v.version<3||v.version>2147483647||typeof v.canAcknowledge!=='boolean'||typeof v.acknowledgedByBeneficiary!=='boolean'||v.canAcknowledge&&(v.state!=='PROVIDER_CONFIRMED'||v.version<4||v.acknowledgedByBeneficiary))invalid();
 if(v.state==='EXECUTED'&&(!v.acknowledgedByBeneficiary||v.version<5)||!v.acknowledgedByBeneficiary&&v.acknowledgedAt!==null)invalid();
 return Object.freeze({id:identifier(v.id),flow:v.flow,amountPiasters:amount(v.amountPiasters),currency:'EGP',beneficiaryLabel:label(v.beneficiaryLabel),merchantLabel:label(v.merchantLabel),state:v.state,version:v.version,createdAt:instant(v.createdAt),acknowledgedAt:v.acknowledgedByBeneficiary?instant(v.acknowledgedAt):null,acknowledgedByBeneficiary:v.acknowledgedByBeneficiary,canAcknowledge:v.canAcknowledge});
}
/** A memory-only, actor/target-bound book. Unknown mutation results retain the
 * exact command; failed reads never leave private amounts visible. */
export class BeneficiaryReceiptBook {
 #epoch=0;
 constructor(session,vendorOrderId,keyFactory=()=>crypto.randomUUID()){
  this.session=session;this.vendorOrderId=identifier(vendorOrderId);this.actorId=session.actor?.id;this.keyFactory=keyFactory;this.items=[];this.nextBefore=null;this.pending=null;
 }
 clear(){this.#epoch++;this.items=[];this.nextBefore=null;this.pending=null;}
 #actor(){if(!this.actorId||this.session.actor?.id!==this.actorId||this.session.actor?.role!=='MERCHANT'){this.clear();throw new ApiError(401,'الجلسة اتغيّرت. سجّل دخولك من جديد.');}}
 #failed(e){this.items=[];this.nextBefore=null;if(definitive(e))this.pending=null;throw e;}
 async load(older=false){
  this.#actor();if(this.pending)throw new ApiError(409,'أعد تأكيد نفس إجراء الاستلام أولًا.');const epoch=this.#epoch;
  try{
   const cursor=older?this.nextBefore:null,data=await this.session.request(`finance/beneficiary/attempts?vendorOrderId=${encodeURIComponent(this.vendorOrderId)}${cursor?`&before=${encodeURIComponent(cursor)}`:''}`);
   this.#actor();if(epoch!==this.#epoch)throw new ApiError(401,'الجلسة اتغيّرت.');markers(data);if(!Array.isArray(data.items)||data.items.length>20)invalid();const items=data.items.map(beneficiaryAttempt),next=data.nextBefore===null?null:identifier(data.nextBefore),combined=older?[...this.items,...items]:items;
   if(new Set(combined.map(i=>i.id)).size!==combined.length)invalid();this.items=combined;this.nextBefore=next;
  }catch(e){this.#failed(e);}
 }
 async acknowledge(id,consent){
  this.#actor();if(this.pending)throw new ApiError(409,'أعد تأكيد نفس إجراء الاستلام أولًا.');const row=this.items.find(i=>i.id===id);if(consent!==true||!row?.canAcknowledge)throw new ApiError(409,'راجع المبلغ والحالة وأكد الاستلام.');
  this.pending=Object.freeze({id:row.id,key:this.keyFactory(),body:Object.freeze({expectedVersion:row.version,amountPiasters:row.amountPiasters,acknowledge:true})});await this.retry();
 }
 async retry(){
  this.#actor();const c=this.pending;if(!c)throw new ApiError(409,'حدّث سجل الاستلام أولًا.');const epoch=this.#epoch;
  try{
   const data=await this.session.request(`finance/beneficiary/attempts/${encodeURIComponent(c.id)}/acknowledgement`,{method:'POST',key:c.key,body:c.body});
   this.#actor();if(epoch!==this.#epoch)throw new ApiError(401,'الجلسة اتغيّرت.');markers(data);if(data.id!==c.id||data.acknowledgedByBeneficiary!==true)invalid();instant(data.acknowledgedAt);this.pending=null;await this.load();
  }catch(e){this.#failed(e);}
 }
}
