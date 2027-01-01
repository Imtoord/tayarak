'use client';
import { msg } from '../../l10n/text.mjs';
import { useI18n, useT } from '../../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import RegionScope from '../region-scope';
import SessionGate from '../session-gate';
import { usePortalTask } from '../portal-task';
import { Badge, Empty, Icon, PageHead, Refresh, Segments, Skeleton } from '../ui';
import { AskForm, useAsk } from '../inline-ask';
import type { WebSession } from '../web-session.mjs';

/** Shops and Riders who asked to join from /join. Staff call back and record the outcome (Phase 6). */
type Request = { id: string; kind: 'SHOP' | 'RIDER'; name: string; phone: string; detail: string | null; note: string | null; status: string; staffNote: string | null; createdAt: string; email?: string | null; hasAccount?: boolean; emailConfirmed?: boolean };
const vehicles: Record<string, string> = { MOTORCYCLE: msg('موتوسيكل'), BICYCLE: msg('عجلة'), TUKTUK: msg('توك توك'), CAR: msg('عربية') };
const labels: Record<string, string> = { NEW: msg('جديد'), CONTACTED: msg('اتكلمنا معاه'), ACCEPTED: msg('اتقبل'), DECLINED: msg('اعتذرنا') };

type Kind = 'ALL' | 'SHOP' | 'RIDER';
function Requests({ session, expired, regionId }: { session: WebSession; expired: () => void; regionId: string }) {
  const { t, date } = useI18n();
  const { busy, error, run } = usePortalTask(expired), [rows, setRows] = useState<Request[] | null>(null), [kind, setKind] = useState<Kind>('ALL'), [note, setNote] = useState(''), asking = useAsk();
  // Not wrapped in run() itself: inside another run() (after an answer) it would be dropped and the list would stay old.
  const load = useCallback(async () => setRows(await session.request<Request[]>(`admin/join-requests?regionId=${encodeURIComponent(regionId)}`)), [session, regionId]);
  useEffect(() => { void run(load); }, [run, load]);
  // The note is asked under the card (design v5), not in the browser's prompt(); it stays optional.
  const set = (row: Request, status: string, submit: string) => asking.open({ id: row.id, field: 'note', required: false, danger: status === 'DECLINED', submit,
    label: row.hasAccount && status === 'ACCEPTED' ? t('المندوب هيقدر يستقبل طلبات ويشيل كاش. اتأكدت من رقمه وشخصيته؟ اكتب ملاحظة (اختياري)') : row.hasAccount && status === 'DECLINED' ? t('حساب المندوب هيتقفل. ملاحظة للفريق (اختياري)') : status === 'DECLINED' ? t('سبب الاعتذار (اختياري)') : t('ملاحظة (اختياري)'),
    send: staffNote => void run(async () => { setNote(''); const answer = await session.request<{ emailTaken?: boolean }>(`admin/join-requests/${row.id}`, { method: 'PATCH', body: { status, staffNote } }); if (answer?.emailTaken) setNote(msg('الحساب اتفعّل من غير إيميل، لأن الإيميل ده على حساب تاني. ضيف إيميل تاني من «الحسابات».')); await load(); }) });
  const count = (value: Kind) => rows?.filter(row => value === 'ALL' || row.kind === value).length ?? 0, shown = rows?.filter(row => kind === 'ALL' || row.kind === kind) ?? [];
  const dial = (phone: string) => /^\+?[0-9]{6,15}$/.test(phone) ? `tel:${phone}` : undefined;
  return <><Refresh busy={busy} onClick={() => void run(load)} />
    {busy && <div className="progress" aria-hidden="true" />}
    {rows && rows.length > 0 && <div className="filter-row"><Segments<Kind> label={t('نوع الطلب')} value={kind} onChange={setKind} options={[{ value: 'ALL', label: t('الكل ({count})', { count: count('ALL') }) }, { value: 'SHOP', label: t('محلات ({count})', { count: count('SHOP') }) }, { value: 'RIDER', label: t('مندوبين ({count})', { count: count('RIDER') }) }]} /></div>}
    {error && <p role="alert" className="portal-error">{t(error)}</p>}{note && <p role="status" className="portal-success">{t(note)}</p>}
    {busy && !rows && <Skeleton />}{rows && !shown.length && <Empty icon="people" title={t('مفيش طلبات انضمام مفتوحة')}>{t('أول ما محل أو مندوب يطلب ينضم هيظهر هنا.')}</Empty>}
    <div className="join-grid">{shown.map(r => { const staffOnly = r.hasAccount && session.actor?.role === 'SUPPORT', accept = r.hasAccount ? t('فعّل الحساب') : t('اتقبل'); return <article className="case-card join-card" key={r.id}>
      <header><span className="figure-icon" aria-hidden="true"><Icon name={r.kind === 'SHOP' ? 'store' : 'rider'} /></span><div><h3>{r.name} <Badge>{r.kind === 'SHOP' ? t('محل') : t('مندوب')}{r.kind === 'RIDER' && r.detail && vehicles[r.detail] ? <> • {t(vehicles[r.detail])}</> : null}</Badge></h3>
        <p>{dial(r.phone) ? <a className="phone-link" href={dial(r.phone)}><Icon name="phone" /><bdi dir="ltr">{r.phone}</bdi></a> : <bdi dir="ltr">{r.phone}</bdi>} • {date(r.createdAt)}</p></div><Badge tone={r.status === 'NEW' ? 'warning' : 'neutral'}>{t(labels[r.status] ?? r.status)}</Badge></header>
      {r.hasAccount && <p><Badge tone="info">{t('عمل حسابه بنفسه')}</Badge> {r.email && <bdi dir="ltr">{r.email}</bdi>}</p>}
      {r.detail && !(r.kind === 'RIDER' && vehicles[r.detail]) && <p>{r.hasAccount && vehicles[r.detail] ? t(vehicles[r.detail]) : r.detail}</p>}{r.note && <p className="preview">{r.note}</p>}{r.staffNote && <p className="hint">{t('ملاحظة:')} {r.staffNote}</p>}
      <div className="join-actions">{!staffOnly && <button className="primary" disabled={busy} onClick={() => set(r, 'ACCEPTED', accept)}>{accept}</button>}{r.status === 'NEW' && <button className="outline" disabled={busy} onClick={() => set(r, 'CONTACTED', t('اتكلمنا معاه'))}>{t('اتكلمنا معاه')}</button>}{!staffOnly && <button disabled={busy} onClick={() => set(r, 'DECLINED', t('اعتذار'))}>{t('اعتذار')}</button>}</div>
      <AskForm asking={asking} id={r.id} busy={busy} />
      <p className="hint">{r.hasAccount && !r.emailConfirmed ? (r.email ? t('وعدناه نكلمه خلال 24 ساعة. الرقم والإيميل لسه متأكدوش: كلّمه، وراجع معاه الإيميل، وشوف بطاقته قبل التفعيل. حدوده بتتظبط من «المناديب».') : t('وعدناه نكلمه خلال 24 ساعة. الرقم لسه متأكدش: كلّمه وشوف بطاقته قبل التفعيل. حدوده بتتظبط من «المناديب».')) : r.hasAccount ? t('الإيميل متأكد بكود، لكن رقم الموبايل لأ. كلّمه وشوف بطاقته قبل التفعيل. حدوده بتتظبط من «المناديب».') : t('لو اتقبل: اعمل الحساب من «الحسابات».')}</p></article>; })}</div></>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('طلبات الانضمام')} roles={['ADMIN', 'SUPER_ADMIN', 'SUPPORT']}>{(session, expired) => <><PageHead title={t('طلبات الانضمام')}>{t('محلات ومندوبين طلبوا ينضموا من صفحة «انضم لطيارك».')}</PageHead><RegionScope session={session} expired={expired}>{regionId => <Requests session={session} expired={expired} regionId={regionId} />}</RegionScope></>}</SessionGate>; }
