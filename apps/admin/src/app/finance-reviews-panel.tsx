'use client';
import { useI18n } from '../l10n/provider';
import { msg } from '../l10n/text.mjs';
import { useEffect, useMemo, useRef, useState } from 'react';
import { FinanceReviewBook, reviewReasons, reviewStates } from './finance-reviews.mjs';
import { WebSession } from './web-session.mjs';
import { usePortalTask } from './portal-task';
import { Select } from './select';
export default function FinanceReviews({session,expired,intentId}:{session:WebSession;expired:()=>void;intentId:string}){
  const {t,date}=useI18n();
 const book=useMemo(()=>new FinanceReviewBook(session,intentId),[session,intentId,session.actor?.id,session.actor?.role]);
 const current=useRef(book),alive=useRef(true);current.current=book;
 const {busy,error,run:baseRun}=usePortalTask(expired);
 const [selected,setSelected]=useState(''),[consent,setConsent]=useState(false),[notice,setNotice]=useState('');
 useEffect(()=>{alive.current=true;setSelected('');setConsent(false);setNotice('');return()=>{alive.current=false;book.clear();};},[book]);
 const run=(action:()=>Promise<unknown>,recorded=false)=>baseRun(async()=>{const captured=book;setConsent(false);setSelected('');setNotice('');try{await action();if(recorded&&alive.current&&current.current===captured)setNotice(msg('تحديث المراجعة اتسجل فقط. مفيش رصيد اتغيّر أو تعليق اترفع أو استرداد اتأكد.'));}catch(e){if(!alive.current||current.current!==captured)return;throw e;}});
 const page=book.page;
 return <section className="offer-card" style={{minWidth:0,overflowWrap:'anywhere'}} aria-label={t('سجل مراجعة الاستثناءات المالية')}><h3>{t('مراجعة الاستثناءات • سجل إداري تجريبي')}</h3><p>{t('السبب الحالي من الوقائع المسجلة، والتاريخ بيحفظ سبب كل مراجعة وقتها. تحديث السجل مش قرار صرف أو رفع تعليق، ومش إثبات استرداد.')}</p>
 <button disabled={busy||!!book.pending} onClick={()=>void run(()=>book.load())}>{t('تحديث السبب وسجل المراجعات')}</button>
 {busy&&<p role="status">{t('جاري مراجعة السجل والصلاحيات…')}</p>}{error&&<p role="alert" className="portal-error">{t(error)}</p>}{notice&&<p role="status">{t(notice)}</p>}
 {book.pending&&<div className="portal-error"><p>{t('نتيجة تسجيل المراجعة مش مؤكدة. أعد نفس الأمر. لو قفلت الصفحة، حدّث التاريخ قبل أي تسجيل جديد.')}</p><button disabled={busy} onClick={()=>void run(()=>book.retry(),true)}>{t('إعادة التحقق من نفس تحديث المراجعة')}</button></div>}
 {page&&<><p role="status">{page.currentReason?t('سبب الاستثناء الحالي: {reason}',{reason:reviewReasons[page.currentReason]}):t('مفيش سبب استثناء ظاهر حسب آخر تحديث. ده مش إثبات استرداد أو إغلاق مالي.')}</p>
 {!page.reviewEnabled&&<p>{t('تسجيل المراجعات التجريبية غير مفعّل حاليًا.')}</p>}
 {page.allowedStates.length>0&&<div className="portal-controls"><label>{t('تحديث المراجعة')}<Select value={selected} disabled={busy||!!book.pending} onChange={e=>{setSelected(e.target.value);setConsent(false);}}><option value="">{t('اختار التحديث المسموح')}</option>{page.allowedStates.map(state=><option key={state} value={state}>{t(reviewStates[state])}</option>)}</Select></label><label><input type="checkbox" checked={consent} disabled={busy||!!book.pending||!selected} onChange={e=>setConsent(e.target.checked)}/>{t('راجعت السبب وتحديث الحالة. ده تسجيل إداري فقط، مش موافقة على صرف أو رفع تعليق.')}</label><button disabled={busy||!!book.pending||!selected||!consent} onClick={()=>void run(()=>book.record(selected,consent),true)}>{t('تسجيل تحديث المراجعة فقط')}</button></div>}
 {!page.items.length&&<p>{t('لسه مفيش مراجعات مسجلة للترتيب ده.')}</p>}
 {page.items.map(row=><article className="finance-journal" key={row.version}><h4>{t(reviewStates[row.state])}</h4><p>{t('السبب وقت التسجيل: {reason}',{reason:reviewReasons[row.reason]})}</p><p>{t('القاهرة: {when}',{when:date(row.createdAt,'shortDateTime')})}</p></article>)}
 {page.nextBefore!==null&&<button disabled={busy||!!book.pending} onClick={()=>void run(()=>book.load(true))}>{t('مراجعات أقدم')}</button>}
 </>}
 </section>;
}
