'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { OutgoingCompletionBook, postingReasons } from './outgoing-completion.mjs';
import { WebSession, egp } from './web-session.mjs';
import { usePortalTask } from './portal-task';

export default function OutgoingCompletion({session,expired,attemptId}:{session:WebSession;expired:()=>void;attemptId:string}){
 const book=useMemo(()=>new OutgoingCompletionBook(session,attemptId),[session,attemptId,session.actor?.id,session.actor?.role]);
 const current=useRef(book),alive=useRef(true);current.current=book;
 const {busy,error,run:baseRun}=usePortalTask(expired);
 const [consent,setConsent]=useState(false),[notice,setNotice]=useState('');
 useEffect(()=>{alive.current=true;setConsent(false);setNotice('');return()=>{alive.current=false;book.clear();};},[book]);
 const run=(action:()=>Promise<unknown>,posted=false)=>baseRun(async()=>{const captured=book;setConsent(false);setNotice('');try{await action();if(posted&&alive.current&&current.current===captured)setNotice('اتسجل قيد الصرف التجريبي. راجع أحدث مطابقة وقيود الترتيب؛ دي مش حركة بنك حقيقية أو استرداد أو تسوية أجرة.');}catch(e){if(!alive.current||current.current!==captured)return;throw e;}});
 const row=book.assessment;
 return <section className="offer-card" style={{minWidth:0,overflowWrap:'anywhere'}} aria-label="مطابقة وقيد صرف البضاعة التجريبي"><h4>مطابقة وقيد صرف البضاعة • تجريبي</h4><p>راجع نتيجة النجاح وإقرار المستفيد والمبلغ. التسجيل يحتاج مسؤول مالية مستقل، ويسجل قيد بضاعة فقط. حدّث قيود الترتيب بعده لمراجعة الالتزامات الحالية.</p>
 <button disabled={busy||!!book.pending} onClick={()=>void run(()=>book.load())}>تحديث مطابقة مستندات الصرف</button>
 {busy&&<p role="status">جاري مطابقة المستندات والصلاحيات…</p>}{error&&<p role="alert" className="portal-error">{error}</p>}{notice&&<p role="status">{notice}</p>}
 {book.pending&&<div className="portal-error"><p>رد تسجيل القيد مش مؤكد. أعد نفس الأمر قبل أي إجراء جديد. لو قفلت الصفحة، حدّث المطابقة قبل أي تسجيل.</p><button disabled={busy} onClick={()=>void run(()=>book.retry(),true)}>إعادة التحقق من نفس قيد الصرف</button></div>}
 {row&&<div className="portal-controls"><p>المستفيد: {row.beneficiaryLabel}<br/>مبلغ البضاعة: <bdi>{egp(row.amountPiasters)}</bdi><br/>آخر مطابقة بالقاهرة: {new Intl.DateTimeFormat('ar-EG-u-nu-latn',{timeZone:'Africa/Cairo',dateStyle:'short',timeStyle:'short'}).format(new Date(row.assessedAt))}</p>
 <dl className="finance-balances"><div><dt>أصل بضاعة عند المنصة</dt><dd>{row.platformFundsPiasters===null?'تحت المراجعة':egp(row.platformFundsPiasters)}</dd></div><div><dt>باقي أصل بضاعة للمستفيد</dt><dd>{row.beneficiaryDuePiasters===null?'تحت المراجعة':egp(row.beneficiaryDuePiasters)}</dd></div><div><dt>حجوزات أخرى</dt><dd>{row.otherReservationsPiasters===null?'تحت المراجعة':egp(row.otherReservationsPiasters)}</dd></div></dl>
 {row.reasons.length>0&&<ul>{row.reasons.map(reason=><li key={reason}>{postingReasons[reason]}</li>)}</ul>}
 {!row.completionEnabled&&<p>تسجيل القيد التجريبي غير مفعّل حاليًا.</p>}
 {row.prerequisitesSatisfied&&row.completionEnabled&&<><label><input type="checkbox" checked={consent} disabled={busy||!!book.pending} onChange={e=>setConsent(e.target.checked)}/>راجعت المستفيد والمبلغ ونتيجة النجاح وإقرار الاستلام بشكل مستقل. بسجل قيدًا تجريبيًا، مش تحويل بنك أو رد فلوس.</label><button disabled={busy||!!book.pending||!consent} onClick={()=>void run(()=>book.complete(consent),true)}>تسجيل قيد صرف البضاعة التجريبي</button></>}
 </div>}
 </section>;
}
