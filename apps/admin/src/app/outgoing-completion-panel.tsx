'use client';
import { useI18n } from '../l10n/provider';
import { msg } from '../l10n/text.mjs';
import { useEffect, useMemo, useRef, useState } from 'react';
import { OutgoingCompletionBook, postingReasons } from './outgoing-completion.mjs';
import { WebSession } from './web-session.mjs';
import { usePortalTask } from './portal-task';

export default function OutgoingCompletion({session,expired,attemptId}:{session:WebSession;expired:()=>void;attemptId:string}){
  const {t,money,date}=useI18n();const amount=(value:number|null)=>value===null?t('تحت المراجعة'):money(value);
 const book=useMemo(()=>new OutgoingCompletionBook(session,attemptId),[session,attemptId,session.actor?.id,session.actor?.role]);
 const current=useRef(book),alive=useRef(true);current.current=book;
 const {busy,error,run:baseRun}=usePortalTask(expired);
 const [consent,setConsent]=useState(false),[notice,setNotice]=useState('');
 useEffect(()=>{alive.current=true;setConsent(false);setNotice('');return()=>{alive.current=false;book.clear();};},[book]);
 const run=(action:()=>Promise<unknown>,posted=false)=>baseRun(async()=>{const captured=book;setConsent(false);setNotice('');try{await action();if(posted&&alive.current&&current.current===captured)setNotice(msg('اتسجل قيد الصرف التجريبي. راجع أحدث مطابقة وقيود الترتيب؛ دي مش حركة بنك حقيقية أو استرداد أو تسوية أجرة.'));}catch(e){if(!alive.current||current.current!==captured)return;throw e;}});
 const row=book.assessment;
 return <section className="offer-card" style={{minWidth:0,overflowWrap:'anywhere'}} aria-label={t('مطابقة وقيد صرف البضاعة التجريبي')}><h4>{t('مطابقة وقيد صرف البضاعة • تجريبي')}</h4><p>{t('راجع نتيجة النجاح وإقرار المستفيد والمبلغ. التسجيل يحتاج مسؤول مالية مستقل، ويسجل قيد بضاعة فقط. حدّث قيود الترتيب بعده لمراجعة الالتزامات الحالية.')}</p>
 <button disabled={busy||!!book.pending} onClick={()=>void run(()=>book.load())}>{t('تحديث مطابقة مستندات الصرف')}</button>
 {busy&&<p role="status">{t('جاري مطابقة المستندات والصلاحيات…')}</p>}{error&&<p role="alert" className="portal-error">{t(error)}</p>}{notice&&<p role="status">{t(notice)}</p>}
 {book.pending&&<div className="portal-error"><p>{t('رد تسجيل القيد مش مؤكد. أعد نفس الأمر قبل أي إجراء جديد. لو قفلت الصفحة، حدّث المطابقة قبل أي تسجيل.')}</p><button disabled={busy} onClick={()=>void run(()=>book.retry(),true)}>{t('إعادة التحقق من نفس قيد الصرف')}</button></div>}
 {row&&<div className="portal-controls"><p>{t('المستفيد: {name}',{name:row.beneficiaryLabel})}<br/>{t('مبلغ البضاعة: {amount}',{amount:money(row.amountPiasters)})}<br/>{t('آخر مطابقة بالقاهرة: {when}',{when:date(row.assessedAt,'shortDateTime')})}</p>
 <dl className="finance-balances"><div><dt>{t('أصل بضاعة عند المنصة')}</dt><dd>{amount(row.platformFundsPiasters)}</dd></div><div><dt>{t('باقي أصل بضاعة للمستفيد')}</dt><dd>{amount(row.beneficiaryDuePiasters)}</dd></div><div><dt>{t('حجوزات أخرى')}</dt><dd>{amount(row.otherReservationsPiasters)}</dd></div></dl>
 {row.reasons.length>0&&<ul>{row.reasons.map(reason=><li key={reason}>{t(postingReasons[reason])}</li>)}</ul>}
 {!row.completionEnabled&&<p>{t('تسجيل القيد التجريبي غير مفعّل حاليًا.')}</p>}
 {row.prerequisitesSatisfied&&row.completionEnabled&&<><label><input type="checkbox" checked={consent} disabled={busy||!!book.pending} onChange={e=>setConsent(e.target.checked)}/>{t('راجعت المستفيد والمبلغ ونتيجة النجاح وإقرار الاستلام بشكل مستقل. بسجل قيدًا تجريبيًا، مش تحويل بنك أو رد فلوس.')}</label><button disabled={busy||!!book.pending||!consent} onClick={()=>void run(()=>book.complete(consent),true)}>{t('تسجيل قيد صرف البضاعة التجريبي')}</button></>}
 </div>}
 </section>;
}
