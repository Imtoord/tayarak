'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { MerchantCustodyBook, declarationHolds } from './merchant-custody.mjs';
import { WebSession, ApiError } from './web-session.mjs';

export default function MerchantCustody({session,vendorOrderId,expired}:{session:WebSession;vendorOrderId:string;expired:()=>void}) {
 const book=useMemo(()=>{try{return new MerchantCustodyBook(session,vendorOrderId);}catch{return null;}},[session,vendorOrderId,session.revision,session.actor?.id,session.actor?.role]);
 const current=useRef(book),alive=useRef(true),working=useRef<MerchantCustodyBook|null>(null),expire=useRef(expired);current.current=book;expire.current=expired;
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[consent,setConsent]=useState(false),[error,setError]=useState(''),[,update]=useState(0);
 useEffect(()=>{
  alive.current=true;setOpen(false);setBusy(false);setConsent(false);setError('');
  const timer=setInterval(()=>{if(alive.current&&!book?.active){setConsent(false);setError('');expire.current();}},1000);
  // Epoch-clear also permits React Strict Mode's setup/cleanup/setup cycle.
  return()=>{alive.current=false;clearInterval(timer);book?.clear();};
 },[book]);
 const run=async(action:()=>Promise<unknown>)=>{
  if(!alive.current||current.current!==book||!book||!book.active||working.current===book)return;working.current=book;setBusy(true);setConsent(false);setError('');const captured=book;
  try{await action();}catch(e){if(alive.current&&current.current===captured){if(e instanceof ApiError&&e.status===401)expire.current();else setError(e instanceof ApiError?e.message:'تعذّر تحديث السجل. راجع النتيجة قبل أي خطوة جديدة.');}}
  finally{if(working.current===captured)working.current=null;if(alive.current&&current.current===captured){setBusy(false);update(n=>n+1);}}
 };
 if(!book?.active)return <p>الجلسة اتغيّرت. سجّل دخولك من جديد.</p>;
 if(!open)return <button onClick={()=>{setOpen(true);void run(()=>book.load());}}>سجل الاستلام وإعلان التاجر • تجريبي</button>;
 const history=book.history,snapshot=book.snapshot;
 return <section className="offer-card custody-panel" aria-label="سجل استلام الفرع التجريبي">
  <h4>سجل استلام الفرع • تجريبي</h4>
  <p className="portal-error">تجربة فقط • مفيش استلام حقيقي أو حركة فلوس</p>
  <p>إعلانك مستقل عن تأكيد المندوب المقبول. السجل يعرض أحداث التجربة السابقة، ومش دليل على حيازة حالية أو تسليم للعميل أو استرداد فلوس.</p>
  {busy&&<p role="status">جاري مراجعة السجل والصلاحيات…</p>}{error&&<p role="alert" className="portal-error">{error}</p>}{book.hold&&<p role="status">{book.hold}</p>}
  {history&&<>
   <h5>{history.phase==='EMPTY'?'مفيش إعلان استلام مسجل للفرع':history.phase==='DECLARED'?'إعلان التاجر اتسجّل • تأكيد المندوب لسه مش مسجل':'تأكيد استلام المندوب اتسجّل تجريبيًا'}</h5>
   <p>آخر قراءة • {history.snapshotAtCairo} • توقيت القاهرة</p>
   {(history.wholeCancellationRequested||history.routeFrozen)&&<p className="portal-error">طلب الإلغاء أو تجميد المسار تحت المراجعة. الأحداث السابقة محفوظة؛ مفيش وعد باسترداد فلوس.</p>}
   <ol>{history.events.map(event=><li key={event.id}><span>{event.version===1?'التاجر أعلن تسليم الفرع تجريبيًا':'المندوب أكد الاستلام تجريبيًا'}{event.authoredByMe?(event.version===1?' • إعلانك المسجل':' • تأكيدك المسجل وقتها كمندوب'):''}<br/>{event.occurredAtCairo} • توقيت القاهرة</span></li>)}</ol>
  </>}
  {book.receipt&&<p role="status">إعلانك اتسجّل في {book.receipt.occurredAtCairo} • توقيت القاهرة</p>}
  {book.pending?<div className="portal-error"><p>نتيجة الطلب لسه مش مؤكدة. إعادة المحاولة تبعت نفس الإعلان المحفوظ. لو ظهر إعلان زميل في السجل، ده مش تأكيد إن طلبك اتسجّل باسمك.</p><button disabled={busy} onClick={()=>void run(()=>book.retry())}>إعادة نفس إعلان التاجر المحفوظ</button><button disabled={busy} onClick={()=>void run(()=>book.refreshHistory())}>مراجعة السجل بدون إعلان جديد</button></div>:<>
   <button disabled={busy} onClick={()=>void run(()=>book.load())}>تحديث السجل وحالة الفرع</button>
   {!!snapshot?.holds.length&&<ul>{snapshot.holds.map(reason=><li key={reason}>{declarationHolds[reason]}</li>)}</ul>}
   {book.canDeclare?<><label className="custody-consent"><input type="checkbox" checked={consent} disabled={busy} onChange={e=>setConsent(e.target.checked)}/>راجعت الفرع وأوافق على تسجيل إعلان تسليم تجريبي. الإعلان مش تأكيد المندوب أو إثبات دفع.</label><button className="primary" disabled={busy||!consent} onClick={()=>void run(()=>book.declare(consent))}>تسجيل إعلان التاجر • تجريبي</button></>:!busy&&history?.phase==='EMPTY'&&<p>الإعلان غير متاح حاليًا. راجع الجاهزية والقبول وتمويل البضاعة مع مسؤول التجربة.</p>}
   {!busy&&book.capabilities?.historyEnabled===false&&<p>سجل الاستلام التجريبي غير متاح حاليًا.</p>}
  </>}
 </section>;
}
