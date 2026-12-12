'use client';
import { msg } from '../l10n/text.mjs';
import { useI18n } from '../l10n/provider';
import { useEffect, useRef, useState } from 'react';
import { ApiError, WebSession } from './web-session.mjs';
import { usePortalTask } from './portal-task';
type Claim={id:string;flow:string;amountPiasters:number;createdAt:string;state:string;version:number;canAcknowledge?:boolean;acknowledgedByMerchant?:boolean;acknowledgedByPayee?:boolean};
type Page={items:Claim[];nextBefore:string|null};
type Command={key:string;id:string;action:"review"|"acknowledgement";body:{state?:string;expectedVersion:number;amountPiasters?:number;acknowledge?:boolean}};
const states:Record<string,string>={SUBMITTED:msg('مستنية تأكيد'),VERIFICATION_PENDING:msg('عند المراجعة المالية'),REJECTED:msg('مرفوضة'),WITHDRAWN:msg('اتسحبت'),CONFIRMED:msg('اتأكدت تجريبيًا')};
const flows:Record<string,string>={RIDER_TO_MERCHANT:msg('المندوب للمحل'),CUSTOMER_TO_MERCHANT:msg('العميل للمحل'),CUSTOMER_TO_RIDER:msg('العميل للمندوب'),CUSTOMER_TO_PLATFORM:msg('العميل للمنصة')};
export default function FundingClaims({session,expired,intentId,vendorOrderId,review=false}:{session:WebSession;expired:()=>void;intentId?:string;vendorOrderId?:string;review?:boolean}){
  const {t,money,date}=useI18n();
 const {busy,error,run:baseRun}=usePortalTask(expired);
 const [page,setPage]=useState<Page|null>(null),[uncertain,setUncertain]=useState(false),[notice,setNotice]=useState(''),[ackConsent,setAckConsent]=useState<string|null>(null);
 const pending=useRef<Command|null>(null);
 const path=intentId?`finance/arrangements/${encodeURIComponent(intentId)}/claims`:`vendor-orders/${encodeURIComponent(vendorOrderId!)}/funding-claims`;
 const run=(action:()=>Promise<void>)=>baseRun(async()=>{try{await action();}catch(e){setPage(null);setNotice('');setAckConsent(null);if(e instanceof ApiError&&[400,401,403,404,409,429,503].includes(e.status)){pending.current=null;setUncertain(false);}throw e;}});
 const load=async(older=false)=>{setAckConsent(null);const data=await session.request<Page>(path+(older&&page?.nextBefore?`?before=${encodeURIComponent(page.nextBefore)}`:''));setPage(old=>older&&old?{...data,items:[...old.items,...data.items]}:data);};
 // eslint-disable-next-line react-hooks/exhaustive-deps
 useEffect(()=>{void run(()=>load());},[path]);
 const send=async()=>{
  const command=pending.current;if(!command)return;
  try{await session.request(`finance/claims/${encodeURIComponent(command.id)}/${command.action}`,{method:'POST',key:command.key,body:command.body});}
  catch(e){if(!(e instanceof ApiError)||![400,401,403,404,409,429,503].includes(e.status))setUncertain(true);throw e;}
  pending.current=null;setUncertain(false);await load();setNotice(msg('اتسجل.'));
 };
 const reviewClaim=(claim:Claim,state:string)=>void run(async()=>{if(pending.current)return;pending.current={key:crypto.randomUUID(),id:claim.id,action:"review",body:{state,expectedVersion:claim.version}};await send();});
 const acknowledge=(claim:Claim)=>void run(async()=>{if(pending.current||ackConsent!==claim.id)return;pending.current={key:crypto.randomUUID(),id:claim.id,action:"acknowledgement",body:{expectedVersion:claim.version,amountPiasters:claim.amountPiasters,acknowledge:true}};await send();});
 return <section className="offer-card" aria-label={t('فلوس البضاعة')}><h3>{t('فلوس البضاعة')}</h3><p>{t('اللي دفع بيسجّل، واللي استلم بيأكد، وبعدهم المراجعة المالية. كله تجريبي ومفيش فلوس بتتحرك.')}</p>
 <button disabled={busy||uncertain} onClick={()=>void run(async()=>{setPage(null);setNotice('');await load();})}>{t('تحديث')}</button>
 {busy&&<p role="status">{t('جاري التحقق والتحديث…')}</p>}{error&&<p role="alert" className="portal-error">{t(error)}</p>}{notice&&<p role="status">{t(notice)}</p>}
 {uncertain&&<div className="portal-error"><p>{t('النتيجة مش مؤكدة. أعد تأكيد نفس الإجراء بنفس المفتاح. لو غيّرت السجل أو قفلت الصفحة، حدّث المطالبات قبل أي إجراء جديد.')}</p><button disabled={busy} onClick={()=>void run(send)}>{t('إعادة تأكيد نفس الإجراء')}</button></div>}
 {page&&!page.items.length&&<p>{t('لسه محدش سجّل دفع بضاعة الطلب ده.')}</p>}
 {page?.items.map(claim=><article className="finance-journal" key={claim.id}><h4>{t(flows[claim.flow]??msg('اتجاه تحت المراجعة'))} • <bdi>{money(claim.amountPiasters)}</bdi></h4><p>{t(states[claim.state]??msg('حدّث الحالة'))}</p><p>{date(claim.createdAt,'shortDateTime')}</p>
 {(claim.acknowledgedByPayee||claim.acknowledgedByMerchant)&&<p>{t('المستلم أكد إنه استلم.')}</p>}
 {claim.canAcknowledge&&<div className="portal-controls"><label><input type="checkbox" checked={ackConsent===claim.id} disabled={busy||uncertain} onChange={e=>setAckConsent(e.target.checked?claim.id:null)}/>{claim.flow==='CUSTOMER_TO_PLATFORM'?t('استلمت المبلغ ده في حساب طيارك.'):t('استلمت المبلغ ده في المحل.')}</label><button disabled={busy||uncertain||ackConsent!==claim.id} onClick={()=>acknowledge(claim)}>{t('تأكيد الاستلام')}</button></div>}
 {review&&['SUBMITTED','VERIFICATION_PENDING'].includes(claim.state)&&<div className="portal-controls">{claim.state==='SUBMITTED'&&<button disabled={busy||uncertain} onClick={()=>reviewClaim(claim,'VERIFICATION_PENDING')}>{t('بدء مراجعة مستقلة')}</button>}<button disabled={busy||uncertain} onClick={()=>reviewClaim(claim,'REJECTED')}>{t('رفض الدفعة')}</button></div>}</article>)}
 {page?.nextBefore&&<button disabled={busy||uncertain} onClick={()=>void run(()=>load(true))}>{t('أقدم')}</button>}
 </section>;
}
