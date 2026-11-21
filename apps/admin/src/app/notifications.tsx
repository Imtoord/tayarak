'use client';
import { useState } from 'react';
import { WebSession } from './web-session.mjs';
import { usePortalTask } from './portal-task';
import MerchantChat from './merchant/chat';
type Notice={id:string;title:string;kind:string;channel:string;read:boolean};
type Page={items:Notice[];nextBefore:string|null};
export default function Notifications({session,expired}:{session:WebSession;expired:()=>void}) {
 const {busy,error,run:baseRun}=usePortalTask(expired); const [page,setPage]=useState<Page|null>(null),[selected,setSelected]=useState('');
 const run=(action:()=>Promise<void>)=>baseRun(async()=>{try{await action();}catch(e){setPage(null);setSelected('');throw e;}});
 const load=async(older=false)=>{const result=await session.request<Page>(`notifications${older&&page?.nextBefore?`?before=${encodeURIComponent(page.nextBefore)}`:''}`);setPage(old=>older&&old?{...result,items:[...old.items,...result.items]}:result);};
 return <section className="offer-card"><h2>إشعارات الطلبات • داخل التطبيق</h2><p>SANDBOX • مفيش إشعارات خارجية أو محتوى رسائل خاص هنا.</p><button disabled={busy} onClick={()=>void run(async()=>{setSelected('');setPage(null);await load();})}>تحديث الإشعارات</button>{busy&&<p role="status">جاري التحديث…</p>}{error&&<p role="alert">{error}</p>}{page&&<p>غير مقروء في الصفحات المعروضة: {page.items.filter(n=>!n.read).length}</p>}{page&&!page.items.length&&<p>مفيش إشعارات ظاهرة ليك دلوقتي.</p>}<ul>{page?.items.map(n=><li key={n.id}><strong>{n.title}</strong><span>{n.read?' • مقروء':' • غير مقروء'}</span><button disabled={busy} onClick={()=>setSelected(n.channel)}>فتح المحادثة المصرح بيها</button>{!n.read&&<button disabled={busy} onClick={()=>void run(async()=>{await session.request(`notifications/${encodeURIComponent(n.id)}/read`,{method:'POST'});await load();})}>تعليم كمقروء</button>}</li>)}</ul>{page?.nextBefore&&<button disabled={busy} onClick={()=>void run(()=>load(true))}>إشعارات أقدم</button>}{selected&&<MerchantChat key={selected} session={session} id={selected} expired={expired}/>}</section>;
}
