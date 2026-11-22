'use client';
import { useState } from 'react';
import { WebSession } from './web-session.mjs';
import { usePortalTask } from './portal-task';
import MerchantChat from './merchant/chat';
type Notice={id:string;title:string;kind:string;resourceType?:string;channel:string;read:boolean};
type Page={items:Notice[];nextBefore:string|null};
type Detail={status:string;masterStatus:string;cancellationRequested:boolean;items:{productNameSnapshot:string;qty:number}[]};
const labels:Record<string,string>={CANCELLATION_REQUESTED:'طلب الإلغاء قيد المراجعة',PENDING_CONFIRMATION:'بانتظار تأكيد المحلات',CONFIRMED:'الطلب متأكد',DELIVERED:'تم التسليم',PENDING:'بانتظار المحل',ACCEPTED:'تم القبول',PREPARING:'جاري التجهيز',READY:'جاهز للاستلام',PICKED_UP:'تم الاستلام',CANCELLED:'تم الإلغاء',DISPUTED:'قيد المراجعة'};
export default function Notifications({session,expired}:{session:WebSession;expired:()=>void}) {
 const {busy,error,run:baseRun}=usePortalTask(expired);
 const [page,setPage]=useState<Page|null>(null),[selected,setSelected]=useState(''),[detail,setDetail]=useState<Detail|null>(null);
 const clear=()=>{setPage(null);setSelected('');setDetail(null);};
 const run=(action:()=>Promise<void>)=>baseRun(async()=>{try{await action();}catch(e){clear();throw e;}});
 const load=async(older=false)=>{const result=await session.request<Page>(`notifications${older&&page?.nextBefore?`?before=${encodeURIComponent(page.nextBefore)}`:''}`);setPage(old=>older&&old?{...result,items:[...old.items,...result.items]}:result);};
 const resource=(n:Notice)=>n.resourceType??(n.kind==='CHAT_MESSAGE'?'CHAT':null);
 const open=async(n:Notice)=>{setSelected('');setDetail(null);if(resource(n)==='CHAT')setSelected(n.channel);else if(resource(n)==='VENDOR_ORDER')setDetail(await session.request<Detail>(`vendor-orders/${encodeURIComponent(n.channel)}`));};
 return <section className="offer-card"><h2>إشعارات الطلبات • داخل التطبيق</h2><p>SANDBOX • مفيش إشعارات خارجية أو محتوى رسائل خاص هنا.</p>
 <button disabled={busy} onClick={()=>void run(async()=>{clear();await load();})}>تحديث الإشعارات</button>
 {busy&&<p role="status">جاري التحديث…</p>}{error&&<p role="alert">{error}</p>}
 {page&&<p>غير مقروء في الصفحات المعروضة: {page.items.filter(n=>!n.read).length}</p>}{page&&!page.items.length&&<p>مفيش إشعارات ظاهرة ليك دلوقتي.</p>}
 <ul>{page?.items.map(n=><li key={n.id}><strong>{n.title}</strong><span>{n.read?' • مقروء':' • غير مقروء'}</span>
 <button disabled={busy||!['CHAT','VENDOR_ORDER'].includes(resource(n)??'')} onClick={()=>void run(()=>open(n))}>{resource(n)==='CHAT'?'فتح المحادثة المصرح بيها':'فتح تحديث طلب الفرع'}</button>
 {!n.read&&<button disabled={busy} onClick={()=>void run(async()=>{await session.request(`notifications/${encodeURIComponent(n.id)}/read`,{method:'POST'});await load();})}>تعليم كمقروء</button>}</li>)}</ul>
 {page?.nextBefore&&<button disabled={busy} onClick={()=>void run(()=>load(true))}>إشعارات أقدم</button>}
 {selected&&<MerchantChat key={selected} session={session} id={selected} expired={expired}/>}
 {detail&&<article className="stops-card"><h3>آخر حالة محملة لطلب الفرع</h3><p>تجهيز الفرع: {labels[detail.status]??'الحالة محتاجة تحديث'}</p><p>الطلب بالكامل: {labels[detail.masterStatus]??'راجع حالة الطلب'}</p>{detail.cancellationRequested&&<p className="portal-error">في طلب إلغاء للطلب بالكامل • التجهيز متوقف للمراجعة، مش تأكيد استرداد.</p>}<ul>{detail.items.map((item,index)=><li key={index}>{item.productNameSnapshot} × {item.qty}</li>)}</ul><p>السجل مش إثبات دفع أو استرداد.</p></article>}
 </section>;
}
