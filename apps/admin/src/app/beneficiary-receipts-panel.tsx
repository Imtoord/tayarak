'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { BeneficiaryReceiptBook } from './beneficiary-receipts.mjs';
import { WebSession, egp } from './web-session.mjs';
import { usePortalTask } from './portal-task';

const states:Record<string,string>={EXECUTED:'قيد صرف تجريبي مسجل • مش تحويل بنك حقيقي',EXECUTION_PENDING:'النتيجة لسه مش محسومة',OUTCOME_UNKNOWN:'النتيجة غير معروفة • مستحقات تحت المراجعة',PROVIDER_CONFIRMED:'نتيجة تجريبية متحققة • راجع استلام المبلغ',REJECTED_NO_FUNDS_MOVED:'لم تتحرك فلوس حسب النتيجة التجريبية',HELD_PROVIDER_CONFLICT:'في نتائج متعارضة • الاستلام تحت المراجعة'};
const cairo=(value:string)=>new Intl.DateTimeFormat('ar-EG-u-nu-latn',{timeZone:'Africa/Cairo',dateStyle:'short',timeStyle:'short'}).format(new Date(value));
export default function BeneficiaryReceipts({session,expired,vendorOrderId}:{session:WebSession;expired:()=>void;vendorOrderId:string}){
 const book=useMemo(()=>new BeneficiaryReceiptBook(session,vendorOrderId),[session,vendorOrderId,session.actor?.id]);
 const current=useRef(book),alive=useRef(true);current.current=book;
 const {busy,error,run:baseRun}=usePortalTask(expired);
 const [selected,setSelected]=useState<string|null>(null),[loaded,setLoaded]=useState(false),[notice,setNotice]=useState('');
 useEffect(()=>{alive.current=true;setSelected(null);setLoaded(false);setNotice('');return()=>{alive.current=false;book.clear();};},[book]);
 const run=(action:()=>Promise<void>,receipt=false)=>baseRun(async()=>{
  const captured=book;setSelected(null);setNotice('');
  try{await action();if(alive.current&&current.current===captured){setLoaded(true);if(receipt)setNotice('تأكيد الاستلام اتسجل. ده مش تحويل جديد أو استرداد أو إغلاق مالي.');}}
  catch(e){if(!alive.current||current.current!==captured)return;setLoaded(false);throw e;}
 });
 return <section className="offer-card" style={{minWidth:0,overflowWrap:'anywhere'}} aria-label="استلام مستحقات البضاعة من المنصة"><h3>استلام مستحقات البضاعة • تجريبي</h3><p>راجع المستفيد والمبلغ والحالة قبل تأكيد الاستلام. التأكيد مش تحويل جديد أو تسوية أجرة توصيل.</p>
 <button disabled={busy||!!book.pending} onClick={()=>void run(()=>book.load())}>تحديث سجل الاستلام</button>
 {busy&&<p role="status">جاري تحديث سجل الاستلام…</p>}{error&&<p role="alert" className="portal-error">{error}</p>}{notice&&<p role="status">{notice}</p>}
 {book.pending&&!busy&&<div className="portal-error"><p>رد الاستلام مش مؤكد. أعد نفس الإجراء. لو قفلت الصفحة، حدّث السجل قبل أي تأكيد جديد.</p><button onClick={()=>void run(()=>book.retry(),true)}>إعادة تأكيد نفس الاستلام</button></div>}
 {loaded&&!book.items.length&&!busy&&<p>مفيش مستحقات ظاهرة للفرع في الصفحة دي.</p>}
 {book.items.map(row=><article className="finance-journal" key={row.id}><h4>{row.beneficiaryLabel} • <bdi>{egp(row.amountPiasters)}</bdi></h4><p>{row.acknowledgedByBeneficiary&&row.state==='PROVIDER_CONFIRMED'?'تأكيد المستفيد مسجل • في انتظار المصالحة':states[row.state]}</p><p>القاهرة: {cairo(row.createdAt)}</p>
 {row.acknowledgedByBeneficiary&&<p>تأكيد المستفيد مسجل • {cairo(row.acknowledgedAt!)}. التأكيد وحده مش قيد صرف.</p>}
 {row.canAcknowledge&&<div className="portal-controls"><label><input type="checkbox" checked={selected===row.id} disabled={busy||!!book.pending} onChange={e=>setSelected(e.target.checked?row.id:null)}/>أقر باستلام مبلغ البضاعة المعروض للمحل من المنصة في التجربة، بعد مراجعته.</label><button disabled={busy||!!book.pending||selected!==row.id} onClick={()=>void run(()=>book.acknowledge(row.id,true),true)}>تأكيد استلام المحل التجريبي</button></div>}</article>)}
 {book.nextBefore&&<button disabled={busy||!!book.pending} onClick={()=>void run(()=>book.load(true))}>سجلات استلام أقدم</button>}
 </section>;
}
