'use client';
import { useRef, useState } from 'react';
import { ApiError, WebSession, egp } from './web-session.mjs';
import { usePortalTask } from './portal-task';
type Claim={id:string;flow:string;amountPiasters:number;createdAt:string;state:string;version:number};
type Page={items:Claim[];nextBefore:string|null};
type Command={key:string;id:string;body:{state:string;expectedVersion:number}};
const states:Record<string,string>={SUBMITTED:'مطالبة غير متحققة',VERIFICATION_PENDING:'بانتظار تحقق مستقل',REJECTED:'مرفوضة',WITHDRAWN:'مسحوبة'};
const flows:Record<string,string>={RIDER_TO_MERCHANT:'المندوب للمحل',CUSTOMER_TO_MERCHANT:'العميل للمحل',CUSTOMER_TO_RIDER:'العميل للمندوب',CUSTOMER_TO_PLATFORM:'العميل للمنصة'};
export default function FundingClaims({session,expired,intentId,vendorOrderId,review=false}:{session:WebSession;expired:()=>void;intentId?:string;vendorOrderId?:string;review?:boolean}){
 const {busy,error,run:baseRun}=usePortalTask(expired);
 const [page,setPage]=useState<Page|null>(null),[uncertain,setUncertain]=useState(false),[notice,setNotice]=useState('');
 const pending=useRef<Command|null>(null);
 const path=intentId?`finance/arrangements/${encodeURIComponent(intentId)}/claims`:`vendor-orders/${encodeURIComponent(vendorOrderId!)}/funding-claims`;
 const run=(action:()=>Promise<void>)=>baseRun(async()=>{try{await action();}catch(e){setPage(null);setNotice('');if(e instanceof ApiError&&[400,401,403,404,409,429,503].includes(e.status)){pending.current=null;setUncertain(false);}throw e;}});
 const load=async(older=false)=>{const data=await session.request<Page>(path+(older&&page?.nextBefore?`?before=${encodeURIComponent(page.nextBefore)}`:''));setPage(old=>older&&old?{...data,items:[...old.items,...data.items]}:data);};
 const send=async()=>{
  const command=pending.current;if(!command)return;
  try{await session.request(`finance/claims/${encodeURIComponent(command.id)}/review`,{method:'POST',key:command.key,body:command.body});}
  catch(e){if(!(e instanceof ApiError)||![400,401,403,404,409,429,503].includes(e.status))setUncertain(true);throw e;}
  pending.current=null;setUncertain(false);await load();setNotice('اتسجلت حالة المراجعة فقط. مفيش تأكيد دفع أو صرف. حدّث ترتيب البضاعة لمراجعة أحدث الأرصدة والعداد.');
 };
 const reviewClaim=(claim:Claim,state:string)=>void run(async()=>{if(pending.current)return;pending.current={key:crypto.randomUUID(),id:claim.id,body:{state,expectedVersion:claim.version}};await send();});
 return <section className="offer-card" aria-label="مطالبات البضاعة التجريبية"><h3>مطالبات البضاعة • غير متحققة</h3><p>عرض تجريبي. تسجيل المطالبة أو مراجعتها مش دليل استلام فلوس، ومش بيغير المبالغ المستحقة أو حالة التسليم.</p>
 <button disabled={busy||uncertain} onClick={()=>void run(async()=>{setPage(null);setNotice('');await load();})}>تحديث المطالبات المصرح بيها</button>
 {busy&&<p role="status">جاري التحقق والتحديث…</p>}{error&&<p role="alert" className="portal-error">{error}</p>}{notice&&<p role="status">{notice}</p>}
 {uncertain&&<div className="portal-error"><p>النتيجة مش مؤكدة. أعد تأكيد نفس الإجراء بنفس المفتاح. لو غيّرت السجل أو قفلت الصفحة، حدّث المطالبات قبل أي إجراء جديد.</p><button disabled={busy} onClick={()=>void run(send)}>إعادة تأكيد نفس المراجعة</button></div>}
 {page&&!page.items.length&&<p>مفيش مطالبات ظاهرة في الصفحة دي.</p>}
 {page?.items.map(claim=><article className="finance-journal" key={claim.id}><h4>{flows[claim.flow]??'اتجاه تحت المراجعة'} • <bdi>{egp(claim.amountPiasters)}</bdi></h4><p>{states[claim.state]??'حدّث الحالة'} • نسخة {claim.version}</p><p>القاهرة: {new Intl.DateTimeFormat('ar-EG',{timeZone:'Africa/Cairo',dateStyle:'short',timeStyle:'short'}).format(new Date(claim.createdAt))}</p>
 {review&&['SUBMITTED','VERIFICATION_PENDING'].includes(claim.state)&&<div className="portal-controls">{claim.state==='SUBMITTED'&&<button disabled={busy||uncertain} onClick={()=>reviewClaim(claim,'VERIFICATION_PENDING')}>بدء مراجعة مستقلة</button>}<button disabled={busy||uncertain} onClick={()=>reviewClaim(claim,'REJECTED')}>تسجيل رفض المطالبة</button></div>}</article>)}
 {page?.nextBefore&&<button disabled={busy||uncertain} onClick={()=>void run(()=>load(true))}>مطالبات أقدم</button>}
 </section>;
}
