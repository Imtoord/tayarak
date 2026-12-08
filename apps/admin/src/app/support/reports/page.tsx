'use client';
import { useEffect, useState } from 'react';
import SessionGate from '../../session-gate';
import { WebSession } from '../../web-session.mjs';
import { usePortalTask } from '../../portal-task';
import { Badge, Empty, Icon, PageHead } from '../../ui';
const labels:Record<string,string>={OPEN:'بانتظار المراجعة',PAUSED:'الإرسال موقوف للمراجعة',DISMISSED:'تم رفض البلاغ'};
type Report={id:string;status:string;version:number;createdAt:string};
const when=(value:string)=>new Intl.DateTimeFormat('ar-EG-u-nu-latn',{timeZone:'Africa/Cairo',dateStyle:'short',timeStyle:'short'}).format(new Date(value));
type Review=Report&{reason:string;message:{body:string;senderRole:string}|null};
function Reports({session,expired}:{session:WebSession;expired:()=>void}) {
 const {busy,error,run}=usePortalTask(expired);const [regions,setRegions]=useState<{id:string;name:string}[]>([]),[region,setRegion]=useState(''),[rows,setRows]=useState<Report[]>([]),[before,setBefore]=useState<string|null>(null),[view,setView]=useState<Review|null>(null);
 const [why,setWhy]=useState('');
 const list=async(id=region,older=false)=>{setView(null);try{const page=await session.request<{items:Report[];nextBefore:string|null}>(`chat-reports?regionId=${encodeURIComponent(id)}${older&&before?`&before=${encodeURIComponent(before)}`:''}`);setRows(old=>older?[...old,...page.items]:page.items);setBefore(page.nextBefore);}catch(e){setRows([]);setBefore(null);throw e;}};
 // eslint-disable-next-line react-hooks/exhaustive-deps
 useEffect(()=>{void run(async()=>{const found=await session.request<{id:string;name:string}[]>('regions');setRegions(found);if(found.length===1){setRegion(found[0].id);await list(found[0].id);}});},[session,run]);
 return <><PageHead title="بلاغات المحادثات" actions={<button disabled={busy||!region} onClick={()=>void run(()=>list())}><Icon name="refresh"/>تحديث</button>}>بتشوف الرسالة المبلّغ عنها بس، وكل مرة تفتح بلاغ بتتسجل في المراجعة.</PageHead>
  <div className="portal-controls"><label>منطقة الخدمة<select disabled={busy} value={region} onChange={e=>{const id=e.target.value;setRegion(id);setRows([]);setView(null);setBefore(null);if(id)void run(()=>list(id));}}><option value="">اختار منطقة مصرح بيها</option>{regions.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></label></div>
  {busy&&<><p className="visually-hidden" role="status">جاري التحديث…</p><div className="progress" aria-hidden="true"/></>}{error&&<p role="alert" className="portal-error">{error}</p>}
  {!region&&!busy&&<Empty title="اختار منطقة علشان تبدأ"/>}{region&&!busy&&!error&&!rows.length&&<Empty title="مفيش بلاغات في المنطقة دي"/>}
  <div className="case-grid">{rows.map((r,i)=><article className="case-card" key={r.id}><header><div><h3>بلاغ {i+1}</h3><p>{when(r.createdAt)}</p></div><Badge tone={r.status==='OPEN'?'danger':r.status==='PAUSED'?'warning':'neutral'}>{labels[r.status]??'الحالة محتاجة تحديث'}</Badge></header>
   {view?.id===r.id?<div className="case-actions"><p><strong>سبب البلاغ:</strong> {view.reason}</p><blockquote>{view.message?.body??'الرسالة مش متاحة'}</blockquote><label>سبب القرار<textarea required rows={2} maxLength={500} value={why} onChange={e=>setWhy(e.target.value)} placeholder="بيتحفظ في سجل المراجعة"/></label><div className="button-row">{(['PAUSED','DISMISSED'] as const).map(status=><button key={status} className={status==='PAUSED'?'danger':''} disabled={busy||!why.trim()} onClick={()=>void run(async()=>{const current=view;setView(null);await session.request(`chat-reports/${encodeURIComponent(current.id)}`,{method:'POST',body:{status,expectedVersion:current.version,reason:why.trim()}});setWhy('');await list();})}>{status==='PAUSED'?'إيقاف الإرسال للمراجعة':'رفض البلاغ وإلغاء إيقافه'}</button>)}</div></div>
   :<button disabled={busy} onClick={()=>void run(async()=>{setView(null);setWhy('');setView(await session.request<Review>(`chat-reports/${encodeURIComponent(r.id)}`));})}>مراجعة الرسالة</button>}</article>)}</div>
  {before&&<button disabled={busy} onClick={()=>void run(()=>list(region,true))}>بلاغات أقدم</button>}</>;
}
export default function Page(){return <SessionGate title="مراجعة البلاغات" roles={['SUPPORT','ADMIN','SUPER_ADMIN']}>{(session,expired)=><Reports session={session} expired={expired}/>}</SessionGate>;}
