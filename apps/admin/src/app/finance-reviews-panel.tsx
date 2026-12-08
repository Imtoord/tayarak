'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { FinanceReviewBook, reviewReasons, reviewStates } from './finance-reviews.mjs';
import { WebSession } from './web-session.mjs';
import { usePortalTask } from './portal-task';
const cairo=(v:string)=>new Intl.DateTimeFormat('ar-EG-u-nu-latn',{timeZone:'Africa/Cairo',dateStyle:'short',timeStyle:'short'}).format(new Date(v));
export default function FinanceReviews({session,expired,intentId}:{session:WebSession;expired:()=>void;intentId:string}){
 const book=useMemo(()=>new FinanceReviewBook(session,intentId),[session,intentId,session.actor?.id,session.actor?.role]);
 const current=useRef(book),alive=useRef(true);current.current=book;
 const {busy,error,run:baseRun}=usePortalTask(expired);
 const [selected,setSelected]=useState(''),[consent,setConsent]=useState(false),[notice,setNotice]=useState('');
 useEffect(()=>{alive.current=true;setSelected('');setConsent(false);setNotice('');return()=>{alive.current=false;book.clear();};},[book]);
 const run=(action:()=>Promise<unknown>,recorded=false)=>baseRun(async()=>{const captured=book;setConsent(false);setSelected('');setNotice('');try{await action();if(recorded&&alive.current&&current.current===captured)setNotice('تحديث المراجعة اتسجل فقط. مفيش رصيد اتغيّر أو تعليق اترفع أو استرداد اتأكد.');}catch(e){if(!alive.current||current.current!==captured)return;throw e;}});
 const page=book.page;
 return <section className="offer-card" style={{minWidth:0,overflowWrap:'anywhere'}} aria-label="سجل مراجعة الاستثناءات المالية"><h3>مراجعة الاستثناءات • سجل إداري تجريبي</h3><p>السبب الحالي من الوقائع المسجلة، والتاريخ بيحفظ سبب كل مراجعة وقتها. تحديث السجل مش قرار صرف أو رفع تعليق، ومش إثبات استرداد.</p>
 <button disabled={busy||!!book.pending} onClick={()=>void run(()=>book.load())}>تحديث السبب وسجل المراجعات</button>
 {busy&&<p role="status">جاري مراجعة السجل والصلاحيات…</p>}{error&&<p role="alert" className="portal-error">{error}</p>}{notice&&<p role="status">{notice}</p>}
 {book.pending&&<div className="portal-error"><p>نتيجة تسجيل المراجعة مش مؤكدة. أعد نفس الأمر. لو قفلت الصفحة، حدّث التاريخ قبل أي تسجيل جديد.</p><button disabled={busy} onClick={()=>void run(()=>book.retry(),true)}>إعادة التحقق من نفس تحديث المراجعة</button></div>}
 {page&&<><p role="status">{page.currentReason?'سبب الاستثناء الحالي: '+reviewReasons[page.currentReason]:'مفيش سبب استثناء ظاهر حسب آخر تحديث. ده مش إثبات استرداد أو إغلاق مالي.'}</p>
 {!page.reviewEnabled&&<p>تسجيل المراجعات التجريبية غير مفعّل حاليًا.</p>}
 {page.allowedStates.length>0&&<div className="portal-controls"><label>تحديث المراجعة<select value={selected} disabled={busy||!!book.pending} onChange={e=>{setSelected(e.target.value);setConsent(false);}}><option value="">اختار التحديث المسموح</option>{page.allowedStates.map(state=><option key={state} value={state}>{reviewStates[state]}</option>)}</select></label><label><input type="checkbox" checked={consent} disabled={busy||!!book.pending||!selected} onChange={e=>setConsent(e.target.checked)}/>راجعت السبب وتحديث الحالة. ده تسجيل إداري فقط، مش موافقة على صرف أو رفع تعليق.</label><button disabled={busy||!!book.pending||!selected||!consent} onClick={()=>void run(()=>book.record(selected,consent),true)}>تسجيل تحديث المراجعة فقط</button></div>}
 {!page.items.length&&<p>لسه مفيش مراجعات مسجلة للترتيب ده.</p>}
 {page.items.map(row=><article className="finance-journal" key={row.version}><h4>{reviewStates[row.state]}</h4><p>السبب وقت التسجيل: {reviewReasons[row.reason]}</p><p>القاهرة: {cairo(row.createdAt)}</p></article>)}
 {page.nextBefore!==null&&<button disabled={busy||!!book.pending} onClick={()=>void run(()=>book.load(true))}>مراجعات أقدم</button>}
 </>}
 </section>;
}
