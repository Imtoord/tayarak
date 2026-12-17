'use client';
import { msg } from '../../../l10n/text.mjs';
import { useI18n, useT } from '../../../l10n/provider';
import { useEffect, useState } from 'react';
import SessionGate from '../../session-gate';
import { WebSession } from '../../web-session.mjs';
import { usePortalTask } from '../../portal-task';
import { Badge, Empty, Icon, PageHead } from '../../ui';
import { Select } from '../../select';
const labels:Record<string,string>={OPEN:msg('بانتظار المراجعة'),PAUSED:msg('الإرسال موقوف للمراجعة'),DISMISSED:msg('تم رفض البلاغ')};
type Report={id:string;status:string;version:number;createdAt:string};
type Review=Report&{reason:string;message:{body:string;senderRole:string}|null};
function Reports({session,expired}:{session:WebSession;expired:()=>void}) {
  const { t, date } = useI18n();
 const {busy,error,run}=usePortalTask(expired);const [regions,setRegions]=useState<{id:string;name:string}[]>([]),[region,setRegion]=useState(''),[rows,setRows]=useState<Report[]>([]),[before,setBefore]=useState<string|null>(null),[view,setView]=useState<Review|null>(null);
 const [why,setWhy]=useState('');
 const list=async(id=region,older=false)=>{setView(null);try{const page=await session.request<{items:Report[];nextBefore:string|null}>(`chat-reports?regionId=${encodeURIComponent(id)}${older&&before?`&before=${encodeURIComponent(before)}`:''}`);setRows(old=>older?[...old,...page.items]:page.items);setBefore(page.nextBefore);}catch(e){setRows([]);setBefore(null);throw e;}};
 // eslint-disable-next-line react-hooks/exhaustive-deps
 useEffect(()=>{void run(async()=>{const found=await session.request<{id:string;name:string}[]>('regions');setRegions(found);if(found.length===1){setRegion(found[0].id);await list(found[0].id);}});},[session,run]);
 return <><PageHead title={t('بلاغات المحادثات')} actions={<button disabled={busy||!region} onClick={()=>void run(()=>list())}><Icon name="refresh" /><span className="label">{t('تحديث')}</span></button>}>{t('بتشوف الرسالة المبلّغ عنها بس، وكل مرة تفتح بلاغ بتتسجل في المراجعة.')}</PageHead>
  <div className="portal-controls"><label>{t('منطقة الخدمة')}<Select disabled={busy} value={region} onChange={e=>{const id=e.target.value;setRegion(id);setRows([]);setView(null);setBefore(null);if(id)void run(()=>list(id));}}><option value="">{t('اختار منطقة مصرح بيها')}</option>{regions.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</Select></label></div>
  {busy&&<><p className="visually-hidden" role="status">{t('جاري التحديث…')}</p><div className="progress" aria-hidden="true"/></>}{error&&<p role="alert" className="portal-error">{t(error)}</p>}
  {!region&&!busy&&<Empty title={t('اختار منطقة علشان تبدأ')}/>}{region&&!busy&&!error&&!rows.length&&<Empty title={t('مفيش بلاغات في المنطقة دي')}/>}
  <div className="case-grid">{rows.map((r,i)=><article className="case-card" key={r.id}><header><div><h3>{t('بلاغ {number}', { number: i+1 })}</h3><p>{date(r.createdAt, 'shortDateTime')}</p></div><Badge tone={r.status==='OPEN'?'danger':r.status==='PAUSED'?'warning':'neutral'}>{labels[r.status]?t(labels[r.status]):t('الحالة محتاجة تحديث')}</Badge></header>
   {view?.id===r.id?<div className="case-actions"><p><strong>{t('سبب البلاغ:')}</strong> {view.reason}</p><blockquote>{view.message?.body??t('الرسالة مش متاحة')}</blockquote><label>{t('سبب القرار')}<textarea required rows={2} maxLength={500} value={why} onChange={e=>setWhy(e.target.value)} placeholder={t('بيتحفظ في سجل المراجعة')}/></label><div className="button-row">{(['PAUSED','DISMISSED'] as const).map(status=><button key={status} className={status==='PAUSED'?'danger':''} disabled={busy||!why.trim()} onClick={()=>void run(async()=>{const current=view;setView(null);await session.request(`chat-reports/${encodeURIComponent(current.id)}`,{method:'POST',body:{status,expectedVersion:current.version,reason:why.trim()}});setWhy('');await list();})}>{status==='PAUSED'?t('إيقاف الإرسال للمراجعة'):t('رفض البلاغ وإلغاء إيقافه')}</button>)}</div></div>
   :<button disabled={busy} onClick={()=>void run(async()=>{setView(null);setWhy('');setView(await session.request<Review>(`chat-reports/${encodeURIComponent(r.id)}`));})}>{t('مراجعة الرسالة')}</button>}</article>)}</div>
  {before&&<button disabled={busy} onClick={()=>void run(()=>list(region,true))}>{t('بلاغات أقدم')}</button>}</>;
}
export default function Page(){
  const t = useT();return <SessionGate title={t('مراجعة البلاغات')} roles={['SUPPORT','ADMIN','SUPER_ADMIN']}>{(session,expired)=><Reports session={session} expired={expired}/>}</SessionGate>;}
