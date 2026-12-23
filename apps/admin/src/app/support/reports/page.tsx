'use client';
import { msg } from '../../../l10n/text.mjs';
import { useI18n, useT } from '../../../l10n/provider';
import { useEffect, useState } from 'react';
import SessionGate from '../../session-gate';
import { WebSession } from '../../web-session.mjs';
import { usePortalTask } from '../../portal-task';
import { Badge, Empty, PageHead, Refresh, Skeleton } from '../../ui';
import RegionScope from '../../region-scope';
const labels:Record<string,string>={OPEN:msg('بانتظار المراجعة'),PAUSED:msg('الإرسال موقوف للمراجعة'),DISMISSED:msg('تم رفض البلاغ')};
type Report={id:string;status:string;version:number;createdAt:string};
type Review=Report&{reason:string;message:{body:string;senderRole:string}|null};
function Reports({session,expired,region}:{session:WebSession;expired:()=>void;region:string}) {
  const { t, date } = useI18n();
 const {busy,error,run}=usePortalTask(expired);const [rows,setRows]=useState<Report[]|null>(null),[before,setBefore]=useState<string|null>(null),[view,setView]=useState<Review|null>(null);
 const [why,setWhy]=useState('');
 const list=async(older=false)=>{setView(null);try{const page=await session.request<{items:Report[];nextBefore:string|null}>(`chat-reports?regionId=${encodeURIComponent(region)}${older&&before?`&before=${encodeURIComponent(before)}`:''}`);setRows(old=>older?[...old??[],...page.items]:page.items);setBefore(page.nextBefore);}catch(e){setRows(null);setBefore(null);throw e;}};
 // eslint-disable-next-line react-hooks/exhaustive-deps
 useEffect(()=>{void run(()=>list());},[session,run,region]);
 return <><Refresh busy={busy} onClick={()=>void run(()=>list())} /><PageHead title={t('بلاغات المحادثات')}>{t('بتشوف الرسالة المبلّغ عنها بس، وكل مرة تفتح بلاغ بتتسجل في المراجعة.')}</PageHead>
  {busy&&<><p className="visually-hidden" role="status">{t('جاري التحديث…')}</p><div className="progress" aria-hidden="true"/></>}{error&&<p role="alert" className="portal-error">{t(error)}</p>}
  {busy&&!rows&&<Skeleton/>}{rows&&!rows.length&&<Empty icon="shield" title={t('مفيش بلاغات في المنطقة دي')}/>}
  <div className="case-grid">{rows?.map((r,i)=><article className="case-card" key={r.id}><header><div><h3>{t('بلاغ {number}', { number: i+1 })}</h3><p>{date(r.createdAt, 'shortDateTime')}</p></div><Badge tone={r.status==='OPEN'?'danger':r.status==='PAUSED'?'warning':'neutral'}>{labels[r.status]?t(labels[r.status]):t('الحالة محتاجة تحديث')}</Badge></header>
   {view?.id===r.id?<div className="case-actions"><p><strong>{t('سبب البلاغ:')}</strong> {view.reason}</p><blockquote>{view.message?.body??t('الرسالة مش متاحة')}</blockquote><label>{t('سبب القرار')}<textarea required rows={2} maxLength={500} value={why} onChange={e=>setWhy(e.target.value)} placeholder={t('بيتحفظ في سجل المراجعة')}/></label><div className="button-row">{(['PAUSED','DISMISSED'] as const).map(status=><button key={status} className={status==='PAUSED'?'danger':''} disabled={busy||!why.trim()} onClick={()=>void run(async()=>{const current=view;setView(null);await session.request(`chat-reports/${encodeURIComponent(current.id)}`,{method:'POST',body:{status,expectedVersion:current.version,reason:why.trim()}});setWhy('');await list();})}>{status==='PAUSED'?t('إيقاف الإرسال للمراجعة'):t('رفض البلاغ وإلغاء إيقافه')}</button>)}</div></div>
   :<button disabled={busy} onClick={()=>void run(async()=>{setView(null);setWhy('');setView(await session.request<Review>(`chat-reports/${encodeURIComponent(r.id)}`));})}>{t('مراجعة الرسالة')}</button>}</article>)}</div>
  {before&&<button disabled={busy} onClick={()=>void run(()=>list(true))}>{t('بلاغات أقدم')}</button>}</>;
}
export default function Page(){
  const t = useT();return <SessionGate title={t('مراجعة البلاغات')} roles={['SUPPORT','ADMIN','SUPER_ADMIN']}>{(session,expired)=><RegionScope session={session} expired={expired}>{region=><Reports session={session} expired={expired} region={region}/>}</RegionScope>}</SessionGate>;}
