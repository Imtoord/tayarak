'use client';
import { msg } from '../../l10n/text.mjs';
import { useI18n } from '../../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import FundingClaims from '../funding-claims';
import FundingInstructions from '../funding-instructions';
import FinanceReviews from '../finance-reviews-panel';
import SessionGate from '../session-gate';
import { ApiError, WebSession } from '../web-session.mjs';
import { arrangementState, needsReview, reviewProblem } from '../finance-arrangements.mjs';
import { cairoRange, ordersText, parseReport, type Report } from '../settlements.mjs';
import { Badge, Empty, Icon, PageHead, Segments, Skeleton, TopBar } from '../ui';
import { usePortalTask } from '../portal-task';
import { Select } from '../select';
type Region={id:string;name:string};
type Intent={id:string;openClaimCount:number;customerConsentRecorded:boolean;mode:string;expectedPiasters:number;merchantDuePiasters:number|null;riderReimbursementDuePiasters:number|null;platformGoodsLiabilityPiasters:number|null;customerCodGoodsDuePiasters:number|null;goodsSettled:boolean;reconciliationHold:boolean;reconciliationHoldReason?:string|null;transferCount:number};
type List={items:Intent[];nextBefore:string|null};
type Line={book:string;account:string;side:string;amountPiasters:number};
type Journal={id:string;createdAt:string;reversalOfId:string|null;reversedBy:{id:string}|null;transfer:{flow:string;amountPiasters:number}|null;lines:Line[]};
type Detail={intent:Intent;journals:Journal[];nextBefore:string|null};
const modes:Record<string,string>={RIDER_COD:msg('المندوب بيدفع للمحل • العميل بيرد البضاعة للمندوب'),CUSTOMER_DIRECT:msg('العميل بيدفع للمحل مباشرة'),PLATFORM_MERCHANT:msg('العميل للمنصة • المنصة للمحل'),PLATFORM_RIDER:msg('العميل للمنصة • المنصة بتعوض المندوب')};
const accounts:Record<string,string>={MERCHANT_GOODS_RECEIPTS:msg('استلام المحل لقيمة البضاعة'),RIDER_ADVANCES:msg('مقدمات المندوب'),CUSTOMER_DIRECT_GOODS:msg('دفع العميل للمحل'),CUSTOMER_GOODS_REIMBURSEMENTS:msg('تعويض المندوب من العميل'),SANDBOX_PSP_CLEARING:msg('حساب مقدم الدفع التجريبي'),GOODS_FUNDS_HELD:msg('التزام المنصة عن البضاعة'),PLATFORM_GOODS_SETTLED:msg('تسوية المنصة للمحل'),PLATFORM_RIDER_REIMBURSEMENTS:msg('تعويض المندوب من المنصة')};
function Balances({row}:{row:Intent}){
  const {t,money}=useI18n();const amount=(value:number|null)=>value===null?t('تحت المراجعة'):money(value);return <><p>{t(modes[row.mode]??msg('اتجاه دفع محتاج مراجعة'))}</p><p>{row.customerConsentRecorded?t('موافقة العميل على اتجاه التمويل مسجلة • مش إثبات دفع'):t('موافقة العميل لسه مش مسجلة')}</p><dl className="finance-balances"><div><dt>{t('قيمة البضاعة الأصلية')}</dt><dd>{money(row.expectedPiasters)}</dd></div><div><dt>{t('باقي مستحق للمحل')}</dt><dd>{amount(row.merchantDuePiasters)}</dd></div><div><dt>{t('باقي تعويض للمندوب')}</dt><dd>{amount(row.riderReimbursementDuePiasters)}</dd></div><div><dt>{t('التزام بضاعة على المنصة')}</dt><dd>{amount(row.platformGoodsLiabilityPiasters)}</dd></div><div><dt>{t('باقي بضاعة للتحصيل النقدي من العميل')}</dt><dd>{amount(row.customerCodGoodsDuePiasters)}</dd></div></dl>{row.reconciliationHold?<p className="portal-error">{row.reconciliationHoldReason==='CANCELLED_GOODS_REVIEW'?t('الطلب اتلغى بعد ما اتدفع فيه • المبالغ دي اللي اتسجلت فعلًا، ولازم حد يراجع مين يرجّع لمين.'):row.reconciliationHoldReason==='CONFLICTING_OUTGOING_PROOFS'?t('في نتائج صرف تجريبية متعارضة • المبالغ معلقة للمصالحة.'):row.reconciliationHoldReason==='OUTGOING_OBSERVATION_UNRECONCILED'?t('في نتيجة صرف تجريبية لسه محتاجة مصالحة وتأكيد المستفيد • الحجز مستمر.'):t('في قيد تعويضي • التمويل متوقف للمصالحة. ده مش إثبات استرداد فعلي.')}</p>:<p>{row.goodsSettled?t('التزامات البضاعة متطابقة في السجل التجريبي'):t('لسه في التزامات بضاعة مفتوحة')}</p>}<p>{t('مطالبات غير متحققة مفتوحة: {count}. المطالبة مش إثبات دفع.',{count:row.openClaimCount})}</p><p>{t('{count} وقائع تجريبية مسجلة • ده مش إغلاق مالي للطلب أو تسوية للتوصيل.',{count:row.transferCount})}</p></>;}
type Range = 'DAY' | 'WEEK' | 'MONTH';
const ranges: Record<Range, number> = { DAY: 0, WEEK: 6, MONTH: 29 };
function Finance({session,expired}:{session:WebSession;expired:()=>void}){
  const {t,money,date}=useI18n();
 const {busy,error,run:baseRun}=usePortalTask(expired);
 const [regions,setRegions]=useState<Region[]|null>(null),[region,setRegion]=useState(''),[page,setPage]=useState<List|null>(null),[detail,setDetail]=useState<Detail|null>(null),[range,setRange]=useState<Range>('DAY'),[totals,setTotals]=useState<Report['totals']|null>(null);
 const run=useCallback((action:()=>Promise<void>)=>baseRun(async()=>{try{await action();}catch(e){setPage(null);setDetail(null);throw e;}}),[baseRun]);
 const load=async(id:string,before?:string)=>{const result=await session.request<List>(`finance/arrangements?regionId=${encodeURIComponent(id)}${before?`&before=${encodeURIComponent(before)}`:''}`);setPage(old=>before&&old?{...result,items:[...old.items,...result.items]}:result);};
 // The period's totals come from the delivered orders (the settlements report): goods, delivery fees and commission each on its own. A region without it still shows its arrangements.
 const sum=async(id:string,next:Range)=>{setTotals(null);const days=cairoRange(ranges[next]);try{setTotals(parseReport(await session.request(`finance/settlements/report?regionId=${encodeURIComponent(id)}&from=${days.from}&to=${days.to}`)).totals);}catch(e){if(e instanceof ApiError&&e.status===401)throw e;}};
 const choose=(id:string)=>{setRegion(id);setPage(null);setDetail(null);setTotals(null);if(id)void run(async()=>{await load(id);await sum(id,range);});};
 // eslint-disable-next-line react-hooks/exhaustive-deps
 useEffect(()=>{void run(async()=>{const rows=await session.request<Region[]>('regions');setRegions(rows);if(rows.length===1){setRegion(rows[0].id);await load(rows[0].id);await sum(rows[0].id,range);}});},[session,run]);
 const open=async(id:string,before?:string)=>{const result=await session.request<Detail>(`finance/arrangements/${encodeURIComponent(id)}${before?`?before=${encodeURIComponent(before)}`:''}`);setDetail(old=>before&&old&&old.intent.id===id?{...result,journals:[...old.journals,...result.journals]}:result);};
 const numbered=page?.items.map((row,index)=>({row,n:index+1}))??[],review=numbered.filter(item=>needsReview(item.row));
 const amount=(value:number|null)=>value===null?t('تحت المراجعة'):<bdi>{money(value)}</bdi>;
 return <><TopBar>{regions&&regions.length>1&&<label className="region-switch"><Icon name="map"/><span className="visually-hidden">{t('المنطقة')}</span><Select value={region} disabled={busy} onChange={e=>choose(e.target.value)}><option value="">{t('اختار المنطقة')}</option>{regions.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</Select></label>}
   {regions?.length===1&&<span className="region-switch single"><Icon name="map"/><span className="visually-hidden">{t('المنطقة')}: </span>{regions[0].name}</span>}
   <button className="icon-button" disabled={busy||!region} aria-label={t('تحديث السجلات')} onClick={()=>void run(async()=>{setPage(null);setDetail(null);await load(region);await sum(region,range);})}><Icon name="refresh"/></button></TopBar>
  <PageHead title={t('مراجعة محاسبية • SANDBOX')}>{t('بيانات بضاعة تجريبية حسب آخر تحديث يدوي. الحجز والموافقة التجريبية مش تحويل فلوس من الشاشة. رسوم التوصيل والعمولة منفصلين ومش بيتقفلوا بالأرقام دي.')}</PageHead>
  {busy&&<p role="status" className="visually-hidden">{t('جاري التحقق من الصلاحيات والسجل…')}</p>}{busy&&<div className="progress" aria-hidden="true"/>}{error&&<p className="portal-error" role="alert">{t(error)}</p>}
  {regions&&!region&&!busy&&<Empty title={regions.length?t('اختار المنطقة الأول'):t('مفيش مناطق مربوطة بحسابك')}/>}
  {region&&!page&&busy&&<Skeleton/>}
  {region&&page&&!detail&&<>
   <div className="filter-row"><Segments<Range> label={t('الفترة')} value={range} disabled={busy} options={[{value:'DAY',label:t('النهارده')},{value:'WEEK',label:t('آخر 7 أيام')},{value:'MONTH',label:t('آخر 30 يوم')}]} onChange={next=>{setRange(next);void run(()=>sum(region,next));}}/></div>
   <section className="kpis" aria-label={t('أرقام الفترة')}>
    {totals&&<><article className="kpi"><span>{t('بضاعة المحلات')}</span><strong><bdi>{money(totals.goodsPiasters)}</bdi></strong></article>
    <article className="kpi"><span>{t('رسوم التوصيل')}</span><strong><bdi>{money(totals.deliveryFeePiasters)}</bdi></strong></article>
    <article className="kpi"><span>{t('عمولة طيارك')}</span><strong><bdi>{money(totals.commissionPiasters)}</bdi></strong></article></>}
    <article className="kpi" data-hot={review.length>0||undefined}><span>{t('ترتيبات محتاجة مراجعة')}</span><strong>{review.length}{page.nextBefore&&<small> +</small>}</strong></article></section>
   {totals&&<p className="small-note">{t('الأرقام التلاتة الأولى من {orders} اتسلمت في الفترة، وكل نوع فلوس لوحده: البضاعة مش بتتجمع على رسوم التوصيل ولا العمولة.',{orders:ordersText(totals.deliveries)})}</p>}
   <section aria-labelledby="needs-review"><h2 className="section-title" id="needs-review">{t('محتاج مراجعة')}</h2>
    {!review.length?<Empty title={t('مفيش ترتيبات محتاجة مراجعة')}>{page.nextBefore?t('ده من الترتيبات الظاهرة بس. حمّل الأقدم علشان تتأكد.'):undefined}</Empty>
    :<div className="table-card"><table className="data-table stack"><caption className="visually-hidden">{t('محتاج مراجعة')}</caption><thead><tr><th scope="col">{t('الترتيب')}</th><th scope="col">{t('المشكلة')}</th><th scope="col">{t('قيمة البضاعة')}</th><th scope="col"><span className="visually-hidden">{t('مراجعة')}</span></th></tr></thead>
     <tbody>{review.map(({row,n})=><tr key={row.id}><td><strong>{t('ترتيب بضاعة {n}',{n})}</strong></td><td className="cell-wide">{t(reviewProblem(row))}</td><td data-label={t('قيمة البضاعة')}><bdi>{money(row.expectedPiasters)}</bdi></td>
      <td className="cell-actions"><button className="primary" disabled={busy} aria-label={t('راجع ترتيب بضاعة {n}',{n})} onClick={()=>void run(async()=>{setDetail(null);await open(row.id);})}>{t('راجع')}</button></td></tr>)}</tbody></table></div>}</section>
   <section aria-labelledby="all-arrangements"><h2 className="section-title" id="all-arrangements">{t('ترتيبات البضاعة')}</h2>
    {!page.items.length?<Empty title={t('مفيش ترتيبات تمويل تجريبية ظاهرة في المنطقة.')}/>
    :<div className="table-card"><table className="data-table stack"><caption className="visually-hidden">{t('ترتيبات البضاعة')}</caption><thead><tr><th scope="col">{t('الترتيب')}</th><th scope="col">{t('اتجاه الدفع')}</th><th scope="col">{t('قيمة البضاعة')}</th><th scope="col">{t('باقي للمحل')}</th><th scope="col">{t('باقي للمندوب')}</th><th scope="col">{t('الحالة')}</th><th scope="col"><span className="visually-hidden">{t('التفاصيل')}</span></th></tr></thead>
     <tbody>{numbered.map(({row,n})=>{const state=arrangementState(row);return <tr key={row.id}><td><strong>{t('ترتيب بضاعة {n}',{n})}</strong></td><td className="cell-wide">{t(modes[row.mode]??msg('اتجاه دفع محتاج مراجعة'))}</td>
      <td data-label={t('قيمة البضاعة')}><bdi>{money(row.expectedPiasters)}</bdi></td><td data-label={t('باقي للمحل')}>{amount(row.merchantDuePiasters)}</td><td data-label={t('باقي للمندوب')}>{amount(row.riderReimbursementDuePiasters)}</td>
      <td><Badge tone={state.tone}>{t(state.label)}</Badge></td>
      <td className="cell-actions"><button disabled={busy} aria-label={t('مراجعة القيود المصرح بيها')+' • '+t('ترتيب بضاعة {n}',{n})} onClick={()=>void run(async()=>{setDetail(null);await open(row.id);})}><Icon name="chevron"/></button></td></tr>;})}</tbody></table>
     {page.nextBefore&&<div className="table-foot"><button disabled={busy} onClick={()=>void run(()=>load(region,page.nextBefore!))}>{t('ترتيبات أقدم')}</button></div>}</div>}</section></>}
 {detail&&<><button className="back" disabled={busy} onClick={()=>setDetail(null)}>{t('رجوع للترتيبات')}</button><section className="stops-card"><h2>{t('الترتيب المحدد • آخر حالة محملة')}</h2><Balances row={detail.intent}/><FinanceReviews key={'reviews:'+detail.intent.id} session={session} expired={expired} intentId={detail.intent.id}/><FundingClaims key={detail.intent.id} session={session} expired={expired} intentId={detail.intent.id} review/>{['PLATFORM_MERCHANT','PLATFORM_RIDER'].includes(detail.intent.mode)&&<FundingInstructions key={'instructions:'+detail.intent.id} session={session} expired={expired} intentId={detail.intent.id}/>}<button disabled={busy} onClick={()=>void run(async()=>{const id=detail.intent.id;setDetail(null);await open(id);})}>{t('تحديث الترتيب المحدد')}</button>{detail.journals.map((journal,index)=><article className="finance-journal" key={journal.id}><h3>{journal.reversalOfId?t('قيد تعويضي {n}',{n:index+1}):t('قيد واقعة {n}',{n:index+1})}</h3><p>{t('القاهرة: {when}',{when:date(journal.createdAt,'shortDateTime')})}</p>{journal.reversedBy&&<p>{t('القيد الأصلي محفوظ وليه قيد تعويضي منفصل.')}</p>}<ul>{journal.lines.map((line,n)=><li key={n}><strong>{line.book==='PLATFORM'?t('دفتر المنصة'):t('دفتر متابعة أموال خارج المنصة')}</strong><span>{t(accounts[line.account]??msg('حساب محتاج مراجعة'))} • {line.side==='DEBIT'?t('مدين'):t('دائن')} • <bdi>{money(line.amountPiasters)}</bdi></span></li>)}</ul></article>)}{detail.nextBefore&&<button disabled={busy} onClick={()=>void run(()=>open(detail.intent.id,detail.nextBefore!))}>{t('قيود أقدم')}</button>}<p>{t('التوازن المحاسبي مش إثبات حركة بنك أو استرداد. مفيش أرقام حسابات أو مراجع خاصة معروضة هنا.')}</p></section></>}</>;
}
export default function Page(){
  const {t}=useI18n();return <SessionGate title={t('المراجعة المحاسبية التجريبية')} roles={['FINANCE','ADMIN','SUPER_ADMIN']}>{(session,expired)=><Finance session={session} expired={expired}/>}</SessionGate>;}
