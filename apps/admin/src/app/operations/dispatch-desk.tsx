'use client';
import { msg } from '../../l10n/text.mjs';
import { useI18n } from '../../l10n/provider';
import { readRiders } from '../management.mjs';
import { useEffect, useRef, useState } from 'react';
import { ApiError, WebSession } from '../web-session.mjs';
import { orderCode } from '../payments.mjs';
import { usePortalTask } from '../portal-task';
import { dispatchActions, offerEnds } from '../dispatch-actions.mjs';
import { Badge, Icon, Segments } from '../ui';
import { busyAgain, type Tone } from '../recovery.mjs';
import { Select } from '../select';

type Rider = { id: string; displayName?: string; vehicleType: string; status: string; online: boolean; locationFresh: boolean };
type Job = { id: string; orderId: string; regionId: string; state: string; version: number; order: { isSandbox: boolean; chosenVehicleType: string }; offers: { id: string; riderId: string; state: string; expiresAt: string }[] };
type Command = { key: string; jobId: string; body: { riderId: string; expectedVersion: number; reason: string } };
/** An answer that says nothing of this try was recorded. */
const nothingSaved = (e: unknown) => e instanceof ApiError && [400, 401, 403, 404, 409, 429, 503].includes(e.status);
const labels: Record<string, string> = { SINGLE: msg('عرض لمندوب'), GROUP: msg('عروض لمجموعة'), ADMIN: msg('مساعدة الإدارة'), ASSIGNED: msg('قبله المندوب'), COMPLETED: msg('اكتمل التوصيل التجريبي'), FROZEN: msg('متوقف للمراجعة'), OFFERED: msg('بانتظار الرد'), ACCEPTED: msg('مقبول'), REJECTED: msg('مرفوض'), REVOKED: msg('مسحوب'), EXPIRED: msg('انتهى'), MOTORCYCLE: msg('موتوسيكل'), BICYCLE: msg('عجلة'), TUKTUK: msg('توك توك'), CAR: msg('سيارة') };

const offerTone: Record<string, Tone> = { OFFERED: 'info', ACCEPTED: 'success', REJECTED: 'danger', REVOKED: 'neutral', EXPIRED: 'neutral' };
/** What a job means to the person on duty: who has it now, and whether they must act. */
function stateLook(job: Job, now = Date.now()): { label: string; tone: Tone; count?: number } {
  const open = job.offers.filter(offer => offer.state === 'OFFERED' && Date.parse(offer.expiresAt) > now).length;
  if (job.state === 'ASSIGNED') return { label: msg('مع مندوب'), tone: 'success' };
  if (job.state === 'COMPLETED') return { label: msg('خلص'), tone: 'neutral' };
  if (job.state === 'FROZEN') return { label: msg('متوقف للمراجعة'), tone: 'warning' };
  if (open) return { label: msg('معروض على {count} مندوب'), tone: 'info', count: open };
  return job.state === 'ADMIN' ? { label: msg('محتاج تدخلك'), tone: 'danger' } : { label: msg('بيدوّر على مندوب'), tone: 'info' };
}

export default function DispatchDesk({ session, expired, region, round = 0 }: { session: WebSession; expired: () => void; region: string; round?: number }) {
  const { t, date } = useI18n();
  const { busy, error, run: baseRun } = usePortalTask(expired);
  const [jobs, setJobs] = useState<Job[]>([]), [riders, setRiders] = useState<Rider[]>([]), [job, setJob] = useState<Job | null>(null), [read, setRead] = useState(false);
  const [chosen, setChosen] = useState(''), [reason, setReason] = useState(''), [message, setMessage] = useState(''), [uncertain, setUncertain] = useState(false);
  const pending = useRef<Command | null>(null), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; pending.current = null; }; }, []);
  // [read]: the service answered with these lists. An empty list is "no order waiting" only then.
  const clear = () => { setRead(false); setJobs([]); setRiders([]); setJob(null); setChosen(''); setMessage(''); };
  /** [again] reads the lists after a refusal: it was the answer about one order, and the others still wait. The error and the typed reason stay. */
  const run = (action: () => Promise<void>, again?: (id?: string) => Promise<void>) => baseRun(async () => {
    try { await action(); } catch (e) {
      const id = pending.current?.jobId ?? job?.id;
      // The answer to an earlier try of this offer was lost, so it may be there already: a busy server (429) says nothing about that.
      const kept = uncertain && !!pending.current && e instanceof ApiError && e.status === 429;
      // A rejected refresh must never leave an authorized-looking previous job.
      clear();
      if (!kept && nothingSaved(e)) { pending.current = null; setUncertain(false); }
      if (again && e instanceof ApiError && e.status >= 400 && ![401, 403].includes(e.status)) await again(id).catch(() => undefined);
      throw kept ? busyAgain() : e;
    }
  });
  const loadRegion = async (id: string, target?: string) => {
    const list = await session.request<Job[]>(`admin/dispatch/jobs?regionId=${encodeURIComponent(id)}`);
    const people = await readRiders<Rider>(session, id);
    const focused = target ? await session.request<Job>(`admin/dispatch/jobs/${encodeURIComponent(target)}`) : null;
    if (focused && focused.regionId !== id) throw new ApiError(409, msg('المنطقة اتغيرت. حدّث البيانات.'));
    if (alive.current) { setJobs(list); setRiders(people); setJob(focused); setRead(true); }
  };
  const again = (id?: string) => loadRegion(region, id).catch(() => loadRegion(region));
  // The page owns the region; the staff bell opens this page.
  const loaded = useRef('');
  useEffect(() => {
    if (busy || loaded.current === region) return;
    loaded.current = region; clear(); setReason('');
    if (region) void run(() => loadRegion(region));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [region, busy]);
  // The page's one refresh button reads the desk again too, and keeps the open order open. An offer with no sure answer stays as it is.
  const asked = useRef(round);
  useEffect(() => {
    if (busy || asked.current === round) return;
    asked.current = round;
    if (region && !uncertain) void run(async () => { const target = job?.id; clear(); await loadRegion(region, target); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [round, busy]);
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
      if (!nothingSaved(e)) setUncertain(true);
      throw e;
    }
    pending.current = null; setUncertain(false); setChosen(''); setReason('');
    await loadRegion(region, command.jobId);
    if (alive.current) setMessage(msg('اترسل العرض. التعيين مش بيتم إلا بعد قبول المندوب والتحقق من أهلية المسار.'));
  };
  // B1: real orders (shop orders and parcels) get the same staff actions as sandbox ones; the API checks the rest.
  const actions = job ? dispatchActions(job) : null, openOffers = !!actions?.openOffers;
  const eligible = riders.filter(rider => rider.status === 'ACTIVE' && rider.online && rider.locationFresh && rider.vehicleType === job?.order.chosenVehicleType);
  const canOffer = !!actions?.canOffer;
  const search = async () => {
    if (!job || !reason.trim()) return;
    await session.request(`admin/dispatch/orders/${encodeURIComponent(job.orderId)}/match`, { method: 'POST', key: crypto.randomUUID(), body: { reason: reason.trim() } });
    setReason(''); await loadRegion(region, job.id);
    if (alive.current) setMessage(msg('البحث التلقائي بدأ: الطلب اتعرض على كل المندوبين المتاحين، ولو محدش قبل في 10 دقايق هيظهر في الجرس.'));
  };
  const [showAll, setShowAll] = useState(false);
  const riderName = (id: string) => riders.find(rider => rider.id === id)?.displayName ?? t('مندوب');
  const active = jobs.filter(item => !['ASSIGNED', 'COMPLETED'].includes(item.state)), shown = showAll ? jobs : active;
  const needsYou = active.filter(item => ['ADMIN', 'FROZEN'].includes(item.state)).length;
  const open = (id: string) => void run(async () => { setJob(null); setChosen(''); setReason(''); setMessage(''); setJob(await session.request<Job>(`admin/dispatch/jobs/${encodeURIComponent(id)}`)); }, () => loadRegion(region));
  return <section className="ops-section" aria-labelledby="ops-jobs-title">
    <header className="ops-head"><h2 id="ops-jobs-title">{t('طلبات التوزيع')}</h2>
      <div className="ops-head-tools">{needsYou > 0 && <Badge tone="danger">{t('{count} محتاجة تدخلك', { count: needsYou })}</Badge>}
        <Segments label={t('الطلبات')} value={showAll ? 'ALL' : 'ACTIVE'} onChange={value => setShowAll(value === 'ALL')} options={[{ value: 'ACTIVE', label: t('الشغالة ({count})', { count: active.length }) }, { value: 'ALL', label: t('الكل ({count})', { count: jobs.length }) }]} /></div></header>
    {error && <p role="alert" className="portal-error">{t(error)}</p>}{message && <p role="status" className="info-note">{t(message)}</p>}
    {uncertain && <div className="portal-error"><p>{t('نتيجة الإرسال مش مؤكدة. إعادة المحاولة تستخدم نفس البيانات والمفتاح علشان تمنع التكرار. لو قفلت الصفحة، راجع المهمة قبل إرسال عرض جديد.')}</p><button disabled={busy} onClick={() => void run(send, again)}>{t('إعادة تأكيد نفس العرض')}</button></div>}
    {region && read && !busy && !shown.length && <p className="small-note">{showAll ? t('مفيش طلبات توزيع في المنطقة دي.') : t('مفيش طلب مستني مندوب دلوقتي.')}</p>}
    <div className="ops-jobs">
      <ul className="ops-job-list">{shown.map(item => { const look = stateLook(item); return <li key={item.id}><button className="ops-job" aria-pressed={job?.id === item.id} disabled={busy || uncertain} onClick={() => open(item.id)}>
        <span className="ops-job-top"><strong>{t('طلب')} <bdi dir="ltr">{orderCode(item.orderId)}</bdi></strong><Badge tone={look.tone}>{t(look.label, { count: look.count })}</Badge></span>
        <small>{t(labels[item.order.chosenVehicleType] ?? item.order.chosenVehicleType)} • {item.order.isSandbox ? t('تجريبي') : t('طلب حقيقي')}</small></button></li>; })}</ul>
      {job ? <article className="ops-job-detail" aria-labelledby="ops-job-title">
        <header><h3 id="ops-job-title">{t('طلب')} <bdi dir="ltr">{orderCode(job.orderId)}</bdi></h3><Badge tone={stateLook(job).tone}>{t(stateLook(job).label, { count: stateLook(job).count })}</Badge><button className="ops-close" aria-label={t('اقفل')} onClick={() => { setJob(null); setChosen(''); setReason(''); }}><Icon name="close" /></button></header>
        <p className="small-note">{t(labels[job.order.chosenVehicleType] ?? job.order.chosenVehicleType)} • {job.order.isSandbox ? t('تجريبي') : t('طلب حقيقي')}</p>
        {!!job.offers.length && <><h4>{t('العروض')}</h4><ul className="ops-offers">{job.offers.map(offer => <li key={offer.id}><span>{riderName(offer.riderId)}</span><Badge tone={offerTone[offer.state] ?? 'neutral'}>{t(labels[offer.state] ?? offer.state)}</Badge>{offer.state === 'OFFERED' && offerEnds(offer) && <small>{t('لحد {at}', { at: date(offer.expiresAt, 'time') })}</small>}</li>)}</ul></>}
        {canOffer && <form className="ops-offer-form" onSubmit={e => { e.preventDefault(); void run(send, again); }}>
          <h4>{t('ابعته لمندوب بنفسك')}</h4>
          {openOffers && <p className="small-note">{t('الطلب معروض دلوقتي على المندوبين. لو بعته لمندوب بعينه، العروض التانية هتتشال.')}</p>}
          <label>{t('المندوب')}<Select required value={chosen} disabled={busy || uncertain} onChange={e => setChosen(e.target.value)}><option value="">{t('اختار مندوب متصل')}</option>{eligible.map(rider => <option key={rider.id} value={rider.id}>{rider.displayName ?? t('مندوب')} • {t(labels[rider.vehicleType] ?? rider.vehicleType)}</option>)}</Select></label>
          {!eligible.length && <p className="small-note">{t('مفيش مندوب متصل بموقع حديث بنفس المركبة دلوقتي.')}</p>}
          <label>{t('السبب')}<textarea required maxLength={500} rows={2} disabled={busy || uncertain} value={reason} onChange={e => setReason(e.target.value)} placeholder={t('مثلًا: أقرب مندوب للمحل')} /></label>
          <div className="button-row"><button className="primary" disabled={busy || uncertain || !chosen || !reason.trim()}>{t('ابعت العرض')}</button>
            {actions?.canSearch && <button type="button" disabled={busy || uncertain || !reason.trim()} onClick={() => void run(search, again)}>{t(actions.searchLabel)}</button>}</div>
          <p className="small-note">{t('المندوب لازم يقبل بنفسه، والسيرفر بيراجع الحمولة والكاش والموقع وقت الإرسال.')}</p></form>}
        {!canOffer && <p className="small-note">{t('الطلب ده مع مندوب أو خلص، فمفيش حاجة تتعمل فيه من هنا.')}</p>}
      </article> : !!shown.length && <p className="ops-pick small-note">{t('دوس على طلب علشان تشوف العروض وتبعته لمندوب.')}</p>}
    </div>
  </section>;
}
