'use client';
import { useI18n } from '../l10n/provider';
import { msg } from '../l10n/text.mjs';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { MerchantCustodyBook, declarationHolds } from './merchant-custody.mjs';
import { WebSession, ApiError } from './web-session.mjs';

export default function MerchantCustody({session,vendorOrderId,orderVersion,parentReadRevision,cancellationRequested,expired}:{session:WebSession;vendorOrderId:string;orderVersion:number;parentReadRevision:number;cancellationRequested:boolean;expired:()=>void}) {
  const { t, date } = useI18n();
 const book=useMemo(()=>{try{return new MerchantCustodyBook(session,vendorOrderId);}catch{return null;}},[session,vendorOrderId,session.revision,session.actor?.id,session.actor?.role]);
 const current=useRef(book),alive=useRef(true),working=useRef<MerchantCustodyBook|null>(null),expire=useRef(expired);current.current=book;expire.current=expired;
 const queuedRead=useRef<MerchantCustodyBook|null>(null),observed=useRef({book,orderVersion,parentReadRevision,cancellationRequested});
 const headingId=useId(),descriptionId=useId(),consentId=useId();
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[consent,setConsent]=useState(false),[error,setError]=useState(''),[,update]=useState(0);
 useEffect(()=>{
  alive.current=true;setOpen(false);setBusy(false);setConsent(false);setError('');
  const timer=setInterval(()=>{if(alive.current&&!book?.active){setConsent(false);setError('');expire.current();}},1000);
  // Epoch-clear also permits React Strict Mode's setup/cleanup/setup cycle.
  return()=>{alive.current=false;clearInterval(timer);if(queuedRead.current===book)queuedRead.current=null;book?.clear();};
 },[book]);
 const run=useCallback(async(action:()=>Promise<unknown>):Promise<void>=>{
  if(!alive.current||current.current!==book||!book||!book.active||working.current===book)return;working.current=book;setBusy(true);setConsent(false);setError('');const captured=book;
  try{await action();}catch(e){if(alive.current&&current.current===captured){if(e instanceof ApiError&&[401,403,404].includes(e.status))queuedRead.current=null;if(e instanceof ApiError&&e.status===401)expire.current();else setError(e instanceof ApiError?e.message:msg('تعذّر تحديث السجل. راجع النتيجة قبل أي خطوة جديدة.'));}}
  finally{
   if(working.current===captured)working.current=null;
   if(alive.current&&current.current===captured){
    setBusy(false);update(n=>n+1);
    if(queuedRead.current===captured&&captured.active){queuedRead.current=null;queueMicrotask(()=>{if(alive.current&&current.current===captured)void run(()=>captured.pending?captured.refreshHistory():captured.load());});}
   }
  }
 },[book]);
 useEffect(()=>{
  const previous=observed.current;observed.current={book,orderVersion,parentReadRevision,cancellationRequested};
  if(previous.book!==book||(previous.orderVersion===orderVersion&&previous.parentReadRevision===parentReadRevision&&previous.cancellationRequested===cancellationRequested)||!open||!book?.active)return;
  // A parent refresh is read-only. Never replace a frozen uncertain command
  // with new versions; coalesce a read until any in-flight action finishes.
  setConsent(false);
  if(working.current===book)queuedRead.current=book;
  else void run(()=>book.pending?book.refreshHistory():book.load());
 },[book,orderVersion,parentReadRevision,cancellationRequested,open,run]);
 if(!book?.active)return <p>{t('الجلسة اتغيّرت. سجّل دخولك من جديد.')}</p>;
 if(!open)return <button onClick={()=>{setOpen(true);void run(()=>book.load());}}>{t('تسليم البضاعة للمندوب')}</button>;
 const history=book.history,snapshot=book.snapshot;
 const phaseLabel=history?.phase==='ACKNOWLEDGED'?t('المندوب استلم'):history?.phase==='DECLARED'?t('بانتظار المندوب'):t('لسه عندك');
 const announcement=busy?t('جاري مراجعة السجل والصلاحيات…'):error?'':history?.phase==='ACKNOWLEDGED'?t('المندوب أكّد إنه استلم.'):history?.phase==='DECLARED'?t('اتسجل إنك سلّمت. مستنيين المندوب يأكد.'):'';
 return <section className="offer-card custody-panel" aria-labelledby={headingId} aria-describedby={descriptionId} aria-busy={busy}>
  <div className="custody-heading"><h4 id={headingId}>{t('تسليم البضاعة للمندوب')}</h4><span className="custody-badge" data-phase={history?.phase}>{phaseLabel}</span></div>
  <p className="portal-error">{t('نسخة تجريبية: الخطوات بتتسجل، ومفيش بضاعة أو فلوس حقيقية.')}</p>
  <p id={descriptionId}>{t('سجّل لما المندوب ياخد البضاعة من إيدك. وهو كمان هيأكد من عنده.')}</p>
  <p className="custody-status" role="status" aria-live="polite" aria-atomic="true">{announcement}</p>
  {busy&&<div className="custody-progress" role="progressbar" aria-label={t('مراجعة السجل والصلاحيات')}/>}{error&&<p role="alert" className="portal-error">{t(error)}</p>}{book.hold&&<p>{t(book.hold)}</p>}
  {history&&<>
   <h5>{history.phase==='EMPTY'?t('البضاعة لسه عندك'):history.phase==='DECLARED'?t('سجّلت إنك سلّمت • المندوب لسه ماأكدش'):t('المندوب أكّد إنه استلم البضاعة')}</h5>
   <p>{t('آخر قراءة • {when} • توقيت القاهرة',{when:date(history.snapshotAt,'shortDateTime')})}</p>
   {(cancellationRequested||history.wholeCancellationRequested||history.routeFrozen)&&<p className="portal-error">{t('طلب الإلغاء أو تجميد المسار تحت المراجعة. الأحداث السابقة محفوظة؛ مفيش وعد باسترداد فلوس.')}</p>}
   <ol className="custody-events">{history.events.map(event=><li key={event.id}><span>{event.version===1?t('المحل سجّل إنه سلّم'):t('المندوب أكّد الاستلام')}{event.authoredByMe?<> • {event.version===1?t('إنت اللي سجّلت'):t('إنت اللي أكّدت وقتها')}</>:null}</span><span className="custody-event-time">{date(event.occurredAt,'shortDateTime')} • {t('توقيت القاهرة')}</span></li>)}</ol>
  </>}
  {book.receipt&&<p role="status">{t('اتسجل في {when} • توقيت القاهرة',{when:date(book.receipt.occurredAt,'shortDateTime')})}</p>}
  {book.pending?<div className="portal-error"><p>{busy?t('جاري مراجعة طلبك المحفوظ. استنى النتيجة قبل أي خطوة جديدة.'):t('الرد ماوصلش. أكّد نفس الخطوة تاني ومش هتتكرر.')}</p><button disabled={busy} onClick={()=>void run(()=>book.retry())}>{t('أكّد نفس الخطوة تاني')}</button><button disabled={busy} onClick={()=>void run(()=>book.refreshHistory())}>{t('مراجعة من غير تسجيل جديد')}</button></div>:<>
   <button disabled={busy} onClick={()=>void run(()=>book.load())}>{t('تحديث')}</button>
   {!!snapshot?.holds.length&&<ul>{snapshot.holds.map(reason=><li key={reason}>{t(declarationHolds[reason])}</li>)}</ul>}
   {book.canDeclare&&!cancellationRequested?<><label className="custody-consent" htmlFor={consentId}><input id={consentId} type="checkbox" aria-describedby={descriptionId} checked={consent} disabled={busy} onChange={e=>setConsent(e.target.checked)}/>{t('عدّيت البضاعة وسلّمتها للمندوب.')}</label><button className="primary" disabled={busy||!consent} onClick={()=>void run(()=>book.declare(consent))}>{t('سلّمت المندوب')}</button></>:!busy&&history?.phase==='EMPTY'&&<p>{t('الإعلان غير متاح حاليًا. راجع الجاهزية والقبول وتمويل البضاعة مع مسؤول التجربة.')}</p>}
   {!busy&&book.capabilities?.historyEnabled===false&&<p>{t('سجل الاستلام التجريبي غير متاح حاليًا.')}</p>}
  </>}
 </section>;
}
