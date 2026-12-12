'use client';
import { msg } from '../l10n/text.mjs';
import { useI18n } from '../l10n/provider';
import { useEffect, useMemo, useRef, useState } from 'react';
import { BeneficiaryReceiptBook } from './beneficiary-receipts.mjs';
import { WebSession } from './web-session.mjs';
import { usePortalTask } from './portal-task';

const states:Record<string,string>={EXECUTED:msg('قيد صرف تجريبي مسجل • مش تحويل بنك حقيقي'),EXECUTION_PENDING:msg('النتيجة لسه مش محسومة'),OUTCOME_UNKNOWN:msg('النتيجة غير معروفة • مستحقات تحت المراجعة'),PROVIDER_CONFIRMED:msg('نتيجة تجريبية متحققة • راجع استلام المبلغ'),REJECTED_NO_FUNDS_MOVED:msg('لم تتحرك فلوس حسب النتيجة التجريبية'),HELD_PROVIDER_CONFLICT:msg('في نتائج متعارضة • الاستلام تحت المراجعة')};
export default function BeneficiaryReceipts({session,expired,vendorOrderId}:{session:WebSession;expired:()=>void;vendorOrderId:string}){
  const {t,money,date}=useI18n();const cairo=(value:string)=>date(value,'shortDateTime');
 const book=useMemo(()=>new BeneficiaryReceiptBook(session,vendorOrderId),[session,vendorOrderId,session.actor?.id]);
 const current=useRef(book),alive=useRef(true);current.current=book;
 const {busy,error,run:baseRun}=usePortalTask(expired);
 const [selected,setSelected]=useState<string|null>(null),[loaded,setLoaded]=useState(false),[notice,setNotice]=useState('');
 useEffect(()=>{alive.current=true;setSelected(null);setLoaded(false);setNotice('');return()=>{alive.current=false;book.clear();};},[book]);
 const run=(action:()=>Promise<void>,receipt=false)=>baseRun(async()=>{
  const captured=book;setSelected(null);setNotice('');
  try{await action();if(alive.current&&current.current===captured){setLoaded(true);if(receipt)setNotice(msg('تأكيد الاستلام اتسجل. ده مش تحويل جديد أو استرداد أو إغلاق مالي.'));}}
  catch(e){if(!alive.current||current.current!==captured)return;setLoaded(false);throw e;}
 });
 return <section className="offer-card" style={{minWidth:0,overflowWrap:'anywhere'}} aria-label={t('استلام مستحقات البضاعة من المنصة')}><h3>{t('استلام مستحقات البضاعة • تجريبي')}</h3><p>{t('راجع المستفيد والمبلغ والحالة قبل تأكيد الاستلام. التأكيد مش تحويل جديد أو تسوية أجرة توصيل.')}</p>
 <button disabled={busy||!!book.pending} onClick={()=>void run(()=>book.load())}>{t('تحديث سجل الاستلام')}</button>
 {busy&&<p role="status">{t('جاري تحديث سجل الاستلام…')}</p>}{error&&<p role="alert" className="portal-error">{t(error)}</p>}{notice&&<p role="status">{t(notice)}</p>}
 {book.pending&&!busy&&<div className="portal-error"><p>{t('رد الاستلام مش مؤكد. أعد نفس الإجراء. لو قفلت الصفحة، حدّث السجل قبل أي تأكيد جديد.')}</p><button onClick={()=>void run(()=>book.retry(),true)}>{t('إعادة تأكيد نفس الاستلام')}</button></div>}
 {loaded&&!book.items.length&&!busy&&<p>{t('مفيش مستحقات ظاهرة للفرع في الصفحة دي.')}</p>}
 {book.items.map(row=><article className="finance-journal" key={row.id}><h4>{row.beneficiaryLabel} • <bdi>{money(row.amountPiasters)}</bdi></h4><p>{row.acknowledgedByBeneficiary&&row.state==='PROVIDER_CONFIRMED'?t('تأكيد المستفيد مسجل • في انتظار المصالحة'):t(states[row.state])}</p><p>{t('القاهرة: {when}',{when:cairo(row.createdAt)})}</p>
 {row.acknowledgedByBeneficiary&&<p>{t('تأكيد المستفيد مسجل • {when}. التأكيد وحده مش قيد صرف.',{when:cairo(row.acknowledgedAt!)})}</p>}
 {row.canAcknowledge&&<div className="portal-controls"><label><input type="checkbox" checked={selected===row.id} disabled={busy||!!book.pending} onChange={e=>setSelected(e.target.checked?row.id:null)}/>{t('أقر باستلام مبلغ البضاعة المعروض للمحل من المنصة في التجربة، بعد مراجعته.')}</label><button disabled={busy||!!book.pending||selected!==row.id} onClick={()=>void run(()=>book.acknowledge(row.id,true),true)}>{t('تأكيد استلام المحل التجريبي')}</button></div>}</article>)}
 {book.nextBefore&&<button disabled={busy||!!book.pending} onClick={()=>void run(()=>book.load(true))}>{t('سجلات استلام أقدم')}</button>}
 </section>;
}
