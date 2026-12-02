import { ApiError } from './web-session.mjs';
export const reviewStates=Object.freeze({OPENED:'مراجعة جديدة',INVESTIGATING:'جاري التحقيق',AWAITING_EVIDENCE:'في انتظار مستندات',AWAITING_BUSINESS_DECISION:'في انتظار قرار مسؤول',REVIEWED_STILL_HELD:'تمت مراجعة مستقلة • الأموال لم تتحرر'});
export const reviewReasons=Object.freeze({PROVIDER_EVIDENCE_CONFLICT:'أدلة صرف متعارضة',COMPENSATION_UNRECONCILED:'قيد تصحيح محتاج مصالحة',UNBOUND_FINANCIAL_FACTS:'وقائع مالية بدون ربط معتمد',LEGACY_MERCHANT_PAYMENT:'دفع محل سابق محتاج مراجعة',BENEFICIARY_AUTHORITY_CHANGED:'تغيّرت صلاحية مستفيد قبل قيد الصرف',OUTGOING_RESULT_UNKNOWN:'نتيجة صرف غير معروفة',CANCELLED_GOODS_REVIEW:'طلب إلغاء مع وقائع دفع بضاعة • مراجعة الاسترداد منفصلة'});
const invalid=()=>{throw new ApiError(502,'بيانات سجل المراجعة غير صالحة.');};
const identifier=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(v)?v:invalid();
const version=(v,min=0)=>Number.isSafeInteger(v)&&v>=min&&v<=2147483647?v:invalid();
const instant=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v?v:invalid();
const known=(table,v)=>typeof v==='string'&&Object.hasOwn(table,v);
const markers=v=>{if(!v||v.isSandbox!==true||v.financialEffect!==false||v.holdReleased!==false)invalid();};
const row=v=>{if(!v||!known(reviewStates,v.state)||!known(reviewReasons,v.reason))invalid();return Object.freeze({version:version(v.version,1),state:v.state,reason:v.reason,createdAt:instant(v.createdAt)});};
const definitive=e=>e instanceof ApiError&&[400,401,403,404,409,429,503].includes(e.status);
export function reviewPage(v,id){
 markers(v);if(v.id!==id||!Array.isArray(v.items)||v.items.length>20||typeof v.reviewEnabled!=='boolean'||!Array.isArray(v.allowedStates)||v.allowedStates.length>4||new Set(v.allowedStates).size!==v.allowedStates.length||v.allowedStates.some(s=>!known(reviewStates,s))||v.currentReason!==null&&!known(reviewReasons,v.currentReason))invalid();
 const latest=version(v.latestVersion),items=v.items.map(row);if(latest===0&&(v.latestState!==null||v.latestReason!==null||items.length)||latest>0&&(!known(reviewStates,v.latestState)||!known(reviewReasons,v.latestReason)))invalid();
 if(items.some((r,n)=>r.version>latest||n>0&&r.version>=items[n-1].version))invalid();
 const before=v.nextBefore===null?null:version(v.nextBefore,1);if(before!==null&&(items.length!==20||before!==items.at(-1).version))invalid();
 if((!v.reviewEnabled||v.currentReason===null)&&v.allowedStates.length||latest===0&&v.allowedStates.some(s=>s!=='OPENED')||latest>0&&v.allowedStates.includes('OPENED')||v.latestReason===v.currentReason&&v.allowedStates.includes(v.latestState))invalid();
 return Object.freeze({id:identifier(v.id),items:Object.freeze(items),nextBefore:before,currentReason:v.currentReason,latestVersion:latest,latestState:v.latestState,latestReason:v.latestReason,reviewEnabled:v.reviewEnabled,allowedStates:Object.freeze([...v.allowedStates])});
}
/** Scoped structured audit metadata only; no money/hold authority or storage. */
export class FinanceReviewBook {
 #actorId; #role; #id; #epoch=0; #active=false;
 page=null; pending=null;
 constructor(session,id,keyFactory=()=>crypto.randomUUID()){this.session=session;this.#id=identifier(id);this.#actorId=session.actor?.id;this.#role=session.actor?.role;this.keyFactory=keyFactory;}
 clear(){this.#epoch++;this.page=null;this.pending=null;}
 #actor(){if(!this.#actorId||this.session.actor?.id!==this.#actorId||this.session.actor?.role!==this.#role||!['FINANCE','ADMIN','SUPER_ADMIN'].includes(this.#role)){this.clear();throw new ApiError(401,'الجلسة اتغيّرت.');}}
 #current(epoch){this.#actor();if(epoch!==this.#epoch)throw new ApiError(401,'صفحة المراجعة اتغيّرت.');}
 async #work(action){this.#actor();if(this.#active)throw new ApiError(409,'استنى الإجراء الحالي.');this.#active=true;const epoch=this.#epoch;try{return await action(epoch);}catch(e){this.page=null;if(definitive(e))this.pending=null;throw e;}finally{this.#active=false;}}
 async #read(epoch,older=false){const old=this.page;if(older&&!old?.nextBefore)throw new ApiError(409,'حدّث سجل المراجعة أولًا.');const raw=await this.session.request(`finance/arrangements/${encodeURIComponent(this.#id)}/review-history${older?'?before='+old.nextBefore:''}`);this.#current(epoch);const data=reviewPage(raw,this.#id);
  if(older){if(data.latestVersion!==old.latestVersion||data.latestState!==old.latestState||data.currentReason!==old.currentReason||data.items.some(r=>r.version>=old.nextBefore||old.items.some(p=>p.version===r.version)))throw new ApiError(409,'المراجعة اتغيّرت أثناء تحميل التاريخ. حدّث الصفحة.');this.page=Object.freeze({...data,items:Object.freeze([...old.items,...data.items])});}
  else {if(data.latestVersion>0&&(data.items[0]?.version!==data.latestVersion||data.items[0]?.state!==data.latestState||data.items[0]?.reason!==data.latestReason))invalid();this.page=data;}return this.page;
 }
 async load(older=false){this.#actor();if(this.pending)throw new ApiError(409,'أعد نفس تسجيل المراجعة قبل أي تحديث.');return this.#work(epoch=>this.#read(epoch,older));}
 async record(state,consent){this.#actor();if(this.pending||this.#active)throw new ApiError(409,'استنى نتيجة التسجيل الحالي.');if(consent!==true||!this.page?.allowedStates.includes(state)||!this.page.reviewEnabled||!this.page.currentReason)throw new ApiError(409,'حدّث السبب والحالة المسموح بيها وأكد المراجعة.');this.pending=Object.freeze({key:this.keyFactory(),body:Object.freeze({expectedVersion:this.page.latestVersion,expectedReason:this.page.currentReason,state,acknowledge:true})});return this.#work(epoch=>this.#send(epoch));}
 async retry(){this.#actor();if(!this.pending)throw new ApiError(409,'حدّث سجل المراجعة أولًا.');return this.#work(epoch=>this.#send(epoch));}
 async #send(epoch){const c=this.pending,data=await this.session.request(`finance/arrangements/${encodeURIComponent(this.#id)}/review-history`,{method:'POST',key:c.key,body:c.body});this.#current(epoch);markers(data);const saved=row(data);if(data.id!==this.#id||saved.version!==c.body.expectedVersion+1||saved.state!==c.body.state||saved.reason!==c.body.expectedReason)invalid();this.pending=null;this.page=null;await this.#read(epoch);}
}
