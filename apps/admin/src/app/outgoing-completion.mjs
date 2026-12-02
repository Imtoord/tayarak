import { ApiError } from './web-session.mjs';
const states=new Set(['EXECUTION_PENDING','OUTCOME_UNKNOWN','PROVIDER_CONFIRMED','REJECTED_NO_FUNDS_MOVED','HELD_PROVIDER_CONFLICT','EXECUTED']);
export const postingReasons=Object.freeze({
 BENEFICIARY_DIRECTION_MISMATCH:'المستفيد واتجاه البضاعة محتاجين مراجعة',CONFLICTING_OUTGOING_PROOFS:'في أدلة متعارضة • القيد متوقف للمراجعة',COMPENSATION_UNRECONCILED:'في قيد تصحيح محتاج مصالحة',UNBOUND_FINANCIAL_FACTS:'في وقائع مالية من غير ربط معتمد',LEGACY_MERCHANT_PAYMENT_UNRECONCILED:'في دفع محل سابق محتاج مراجعة',PROVIDER_SUCCESS_REQUIRED:'مطلوب نتيجة نجاح تجريبية متحققة',BENEFICIARY_ACKNOWLEDGEMENT_REQUIRED:'مطلوب إقرار المستفيد باستلام المبلغ',BENEFICIARY_AUTHORITY_CHANGED:'صلاحية المستفيد اتغيّرت • راجع الإقرار',EXACT_ACKNOWLEDGED_PROOF_REQUIRED:'الإقرار والنتيجة والمبلغ محتاجين مطابقة',INDEPENDENT_FINANCE_REVIEWER_REQUIRED:'التسجيل محتاج مسؤول مالية مستقل عن مسجل النتيجة والمستفيد والعميل',FINANCIAL_AMOUNT_OUT_OF_RANGE:'المبالغ محتاجة مراجعة محاسبية',INSUFFICIENT_CANONICAL_FUNDS:'التمويل المتحقق بعد الحجوزات مش كافي',BENEFICIARY_PRINCIPAL_EXCEEDED:'المبلغ يتجاوز أصل البضاعة المتبقي بعد الحجوزات',ALREADY_POSTED:'قيد الصرف التجريبي مسجل بالفعل',
});
const invalid=()=>{throw new ApiError(502,'بيانات مطابقة الصرف التجريبي غير صالحة.');};
const identifier=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(v)?v:invalid();
const money=v=>Number.isSafeInteger(v)&&v>=0&&v<=2147483647?v:invalid();
const instant=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v?v:invalid();
const definitive=e=>e instanceof ApiError&&[400,401,403,404,409,429,503].includes(e.status);
export function postingAssessment(v,id){
 if(!v||v.id!==id||v.isSandbox!==true||v.verifiedFunds!==false||v.financialPosting!==false||v.canPost!==false||v.providerRequestSent!==false||v.outgoingPostingImplemented!==true||typeof v.completionEnabled!=='boolean'||typeof v.prerequisitesSatisfied!=='boolean'||!states.has(v.state)||!['PLATFORM_TO_MERCHANT','PLATFORM_TO_RIDER'].includes(v.flow)||v.currency!=='EGP'||!Number.isSafeInteger(v.version)||v.version<3||v.version>2147483647||typeof v.beneficiaryLabel!=='string'||!v.beneficiaryLabel.trim()||v.beneficiaryLabel.length>500||!Array.isArray(v.reasons)||v.reasons.length>14||new Set(v.reasons).size!==v.reasons.length||v.reasons.some(r=>!Object.hasOwn(postingReasons,r))||v.prerequisitesSatisfied!==(v.reasons.length===0))invalid();
 const amount=money(v.amountPiasters);if(!amount)invalid();
 if(v.state==='EXECUTED'&&(v.version<5||!v.reasons.includes('ALREADY_POSTED')))invalid();
 const amounts=['platformFundsPiasters','beneficiaryDuePiasters','otherReservationsPiasters','availableForAttemptPiasters'].map(k=>v[k]===null?null:money(v[k]));
 if(amounts.some(n=>n===null)&&amounts.some(n=>n!==null))invalid();
 if(v.prerequisitesSatisfied&&(v.state!=='PROVIDER_CONFIRMED'||v.version<4||amounts.some(n=>n===null)||amounts[3]<amount))invalid();
 return Object.freeze({id:identifier(v.id),version:v.version,state:v.state,flow:v.flow,currency:'EGP',amountPiasters:amount,beneficiaryLabel:v.beneficiaryLabel,assessedAt:instant(v.assessedAt),prerequisitesSatisfied:v.prerequisitesSatisfied,completionEnabled:v.completionEnabled,reasons:Object.freeze([...v.reasons]),platformFundsPiasters:amounts[0],beneficiaryDuePiasters:amounts[1],otherReservationsPiasters:amounts[2],availableForAttemptPiasters:amounts[3]});
}
/** One actor/role/attempt-bound memory-only command. No key or financial data
 * goes to browser storage; closing the view requires a new authorized read. */
export class OutgoingCompletionBook {
 #actorId; #role; #attemptId; #epoch=0; #active=false;
 assessment=null; pending=null;
 constructor(session,attemptId,keyFactory=()=>crypto.randomUUID()){this.session=session;this.#attemptId=identifier(attemptId);this.#actorId=session.actor?.id;this.#role=session.actor?.role;this.keyFactory=keyFactory;}
 clear(){this.#epoch++;this.assessment=null;this.pending=null;}
 #actor(){if(!this.#actorId||this.session.actor?.id!==this.#actorId||this.session.actor?.role!==this.#role||!['FINANCE','ADMIN','SUPER_ADMIN'].includes(this.#role)){this.clear();throw new ApiError(401,'الجلسة اتغيّرت. سجّل دخولك من جديد.');}}
 #current(epoch){this.#actor();if(epoch!==this.#epoch)throw new ApiError(401,'صفحة القيد اتغيّرت.');}
 async #work(action){this.#actor();if(this.#active)throw new ApiError(409,'استنى نتيجة الإجراء الحالي.');this.#active=true;const epoch=this.#epoch;try{return await action(epoch);}catch(e){this.assessment=null;if(definitive(e))this.pending=null;throw e;}finally{this.#active=false;}}
 async #read(epoch){const v=await this.session.request(`finance/attempts/${encodeURIComponent(this.#attemptId)}/posting-assessment`);this.#current(epoch);this.assessment=postingAssessment(v,this.#attemptId);return this.assessment;}
 async load(){this.#actor();if(this.pending)throw new ApiError(409,'أعد نفس أمر القيد قبل أي تحديث جديد.');return this.#work(epoch=>this.#read(epoch));}
 async complete(consent){this.#actor();if(this.pending||this.#active)throw new ApiError(409,'استنى نتيجة الأمر الحالي.');const row=this.assessment;if(consent!==true||!row?.prerequisitesSatisfied||!row.completionEnabled)throw new ApiError(409,'حدّث المطابقة وراجع المستفيد والمبلغ والإقرار أولًا.');this.pending=Object.freeze({id:this.#attemptId,key:this.keyFactory(),body:Object.freeze({expectedVersion:row.version,acknowledge:true})});return this.#work(epoch=>this.#send(epoch));}
 async retry(){this.#actor();if(!this.pending)throw new ApiError(409,'حدّث المطابقة قبل أي قيد جديد.');return this.#work(epoch=>this.#send(epoch));}
 async #send(epoch){const c=this.pending,result=await this.session.request(`finance/attempts/${encodeURIComponent(c.id)}/sandbox-completion`,{method:'POST',key:c.key,body:c.body});this.#current(epoch);
  if(!result||result.id!==c.id||result.state!=='EXECUTED'||result.version!==c.body.expectedVersion+1||result.isSandbox!==true||result.verifiedFunds!==true||result.financialPosting!==true||result.providerRequestSent!==false)invalid();identifier(result.transferId);instant(result.postedAt);
  // Known commit is cleared before refreshing; failed reads never become an
  // uncertain write or cause an automatic second completion.
  this.pending=null;this.assessment=null;await this.#read(epoch);
 }
}
