'use client';
import { readRiders } from '../management.mjs';
import { useEffect, useRef, useState } from 'react';
import { ApiError, WebSession } from '../web-session.mjs';
import { orderCode } from '../payments.mjs';
import { usePortalTask } from '../portal-task';

type Rider = { id: string; displayName?: string; vehicleType: string; status: string; online: boolean; locationFresh: boolean };
type Job = { id: string; orderId: string; regionId: string; state: string; version: number; order: { isSandbox: boolean; chosenVehicleType: string }; offers: { id: string; riderId: string; state: string; expiresAt: string }[] };
type Notice = { id: string; title: string; resourceType: string; regionId?: string; channel: string; read: boolean };
type NoticePage = { items: Notice[]; nextBefore: string | null };
type Command = { key: string; jobId: string; body: { riderId: string; expectedVersion: number; reason: string } };
const labels: Record<string, string> = { SINGLE: 'عرض لمندوب', GROUP: 'عروض لمجموعة', ADMIN: 'مساعدة الإدارة', ASSIGNED: 'قبله المندوب', COMPLETED: 'اكتمل التوصيل التجريبي', FROZEN: 'متوقف للمراجعة', OFFERED: 'بانتظار الرد', ACCEPTED: 'مقبول', REJECTED: 'مرفوض', REVOKED: 'مسحوب', EXPIRED: 'انتهى', MOTORCYCLE: 'موتوسيكل', BICYCLE: 'عجلة', TUKTUK: 'توك توك', CAR: 'سيارة' };

export default function DispatchDesk({ session, expired, region, onRegion }: { session: WebSession; expired: () => void; region: string; onRegion: (id: string) => void }) {
  const { busy, error, run: baseRun } = usePortalTask(expired);
  const [jobs, setJobs] = useState<Job[]>([]), [riders, setRiders] = useState<Rider[]>([]), [job, setJob] = useState<Job | null>(null);
  const [page, setPage] = useState<NoticePage | null>(null), [chosen, setChosen] = useState(''), [reason, setReason] = useState(''), [message, setMessage] = useState(''), [uncertain, setUncertain] = useState(false);
  const pending = useRef<Command | null>(null), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; pending.current = null; }; }, []);
  const clear = () => { setJobs([]); setRiders([]); setJob(null); setChosen(''); setReason(''); setMessage(''); };
  const run = (action: () => Promise<void>) => baseRun(async () => {
    try { await action(); } catch (e) {
      // A rejected refresh must never leave an authorized-looking previous job.
      clear(); setPage(null);
      if (e instanceof ApiError && [400, 401, 403, 404, 409, 503].includes(e.status)) { pending.current = null; setUncertain(false); }
      throw e;
    }
  });
  const loadRegion = async (id: string, target?: string) => {
    const list = await session.request<Job[]>(`admin/dispatch/jobs?regionId=${encodeURIComponent(id)}`);
    const people = await readRiders<Rider>(session, id);
    const focused = target ? await session.request<Job>(`admin/dispatch/jobs/${encodeURIComponent(target)}`) : null;
    if (focused && focused.regionId !== id) throw new ApiError(409, 'المنطقة اتغيرت. حدّث البيانات.');
    if (alive.current) { setJobs(list); setRiders(people); setJob(focused); }
  };
  // The page owns the region; a notice may jump to its own region and job.
  const loaded = useRef('');
  useEffect(() => {
    if (busy || loaded.current === region) return;
    loaded.current = region; clear();
    if (region) void run(() => loadRegion(region));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [region, busy]);
  const notices = async (older = false) => {
    const data = await session.request<NoticePage>(`notifications${older && page?.nextBefore ? `?before=${encodeURIComponent(page.nextBefore)}` : ''}`);
    if (alive.current) setPage(previous => older && previous ? { ...data, items: [...previous.items, ...data.items] } : data);
  };
  const send = async () => {
    if (!pending.current) {
      if (!job || !chosen || !reason.trim()) return;
      pending.current = { key: crypto.randomUUID(), jobId: job.id, body: { riderId: chosen, expectedVersion: job.version, reason: reason.trim() } };
    }
    const command = pending.current;
    setMessage('');
    try {
      const response = await session.request<{ requiresRiderAcceptance: boolean }>(`admin/dispatch/jobs/${encodeURIComponent(command.jobId)}/manual-assign`, { method: 'POST', key: command.key, body: command.body });
      if (!response.requiresRiderAcceptance) throw new Error('Unexpected assignment contract');
    } catch (e) {
      if (!(e instanceof ApiError) || ![400, 401, 403, 404, 409, 503].includes(e.status)) setUncertain(true);
      throw e;
    }
    pending.current = null; setUncertain(false); setChosen(''); setReason('');
    await loadRegion(region, command.jobId);
    if (alive.current) setMessage('اترسل العرض. التعيين مش بيتم إلا بعد قبول المندوب والتحقق من أهلية المسار.');
  };
  const openOffers = !!job?.offers.some(offer => offer.state === 'OFFERED' && Date.parse(offer.expiresAt) > Date.now());
  const eligible = riders.filter(rider => rider.status === 'ACTIVE' && rider.online && rider.locationFresh && rider.vehicleType === job?.order.chosenVehicleType);
  const canOffer = !!job?.order.isSandbox && !['ASSIGNED', 'FROZEN', 'COMPLETED'].includes(job.state) && !openOffers;
  return <section className="dispatch-desk" aria-label="التوزيع التجريبي ومساعدة الإدارة">
    <div className="offer-card"><h2>مساعدة التوزيع • تجريبي</h2><p>العرض محتاج قبول صريح من المندوب. آخر 100 مهمة في المنطقة؛ الإشعار يفتح مهمته مباشرة حتى لو أقدم. مفيش تحويلات مالية هنا.</p>
      <div className="button-row"><button disabled={busy || !region || uncertain} onClick={() => void run(async () => { const target = job?.id; clear(); await loadRegion(region, target); })}>تحديث مهام التوزيع</button>
        <button disabled={busy || uncertain} onClick={() => void run(async () => { setPage(null); await notices(); })}>إشعارات مساعدة الإدارة</button></div>
      {busy && <p role="status">جاري التحقق…</p>}{error && <p role="alert" className="portal-error">{error}</p>}{message && <p role="status">{message}</p>}
      {uncertain && <div className="portal-error"><p>نتيجة الإرسال مش مؤكدة. إعادة المحاولة تستخدم نفس البيانات والمفتاح علشان تمنع التكرار. لو قفلت الصفحة، راجع المهمة قبل إرسال عرض جديد.</p><button disabled={busy} onClick={() => void run(send)}>إعادة تأكيد نفس العرض</button></div>}
      {page && <><p>غير مقروء في الصفحات المعروضة: {page.items.filter(n => !n.read).length}. الصفحات ممكن تحتوي إشعارات مخفية حسب الصلاحيات.</p><ul className="dispatch-notices">{page.items.filter(n => n.resourceType === 'ADMIN_DISPATCH').map(n => <li key={n.id}><strong>{n.title}</strong><span>{n.read ? 'مقروء' : 'غير مقروء'}</span><button disabled={busy || uncertain || !n.regionId} onClick={() => void run(async () => { clear(); loaded.current = n.regionId!; onRegion(n.regionId!); await loadRegion(n.regionId!, n.channel); })}>فتح المهمة المصرح بيها</button>{!n.read && <button disabled={busy || uncertain} onClick={() => void run(async () => { await session.request(`notifications/${encodeURIComponent(n.id)}/read`, { method: 'POST' }); await notices(); })}>تعليم كمقروء</button>}</li>)}</ul>{!page.items.some(n => n.resourceType === 'ADMIN_DISPATCH') && <p>مفيش طلب مساعدة ظاهر في الصفحة دي.</p>}{page.nextBefore && <button disabled={busy || uncertain} onClick={() => void run(() => notices(true))}>إشعارات أقدم</button>}</>}
    </div>
    <div className="merchant-orders">{jobs.map(item => <article className="stops-card" key={item.id}><h3>طلب <bdi dir="ltr">{orderCode(item.orderId)}</bdi> • {labels[item.state] ?? item.state}</h3><p>{labels[item.order.chosenVehicleType] ?? item.order.chosenVehicleType} • {item.order.isSandbox ? 'تجريبي' : 'غير متاح للإرسال من الشاشة'}</p><p>نسخة {item.version} • {item.offers.length} عروض مسجلة</p><button disabled={busy || uncertain} onClick={() => void run(async () => { setJob(null); setChosen(''); setReason(''); setMessage(''); setJob(await session.request<Job>(`admin/dispatch/jobs/${encodeURIComponent(item.id)}`)); })}>مراجعة المهمة</button></article>)}</div>
    {job && <article className="offer-card"><h3>طلب <bdi dir="ltr">{orderCode(job.orderId)}</bdi> • {labels[job.state] ?? job.state}</h3><p>نسخة {job.version} • {labels[job.order.chosenVehicleType] ?? job.order.chosenVehicleType}</p><ul>{job.offers.map(offer => <li key={offer.id}>{labels[offer.state] ?? offer.state} • ينتهي بتوقيت القاهرة: {new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', dateStyle: 'short', timeStyle: 'short' }).format(new Date(offer.expiresAt))}</li>)}</ul>
      {(['SINGLE', 'GROUP'].includes(job.state) || job.state === 'ADMIN' && !job.offers.length) && !openOffers && <button disabled={busy || uncertain} onClick={() => void run(async () => { await session.request(`admin/dispatch/orders/${encodeURIComponent(job.orderId)}/match`, { method: 'POST', key: crypto.randomUUID(), body: { reason: 'Search requested by staff' } }); await loadRegion(region, job.id); })}>دوّر على مندوب تلقائي</button>}
      {openOffers && <p>في عرض منتظر رد المندوب. حدّث المهمة بعد الرد أو انتهاء المدة.</p>}
      {canOffer && <form className="dispatch-offer" onSubmit={e => { e.preventDefault(); void run(send); }}><label>مندوب متاح بنفس المركبة<select required value={chosen} disabled={busy || uncertain} onChange={e => setChosen(e.target.value)}><option value="">اختار مندوب</option>{eligible.map(rider => <option key={rider.id} value={rider.id}>{rider.displayName ?? 'مندوب'} • {labels[rider.vehicleType] ?? rider.vehicleType}</option>)}</select></label><label>سبب المساعدة<textarea required maxLength={500} disabled={busy || uncertain} value={reason} onChange={e => setReason(e.target.value)} /></label><p>القائمة للترشيح؛ السيرفر بيراجع الحمولة والسيولة والموقع والمسار والصلاحيات وقت الإرسال والقبول. بلاش بيانات شخصية في السبب.</p><button className="primary" disabled={busy || uncertain || !chosen || !reason.trim()}>إرسال عرض تجريبي للمندوب</button></form>}
    </article>}
  </section>;
}
