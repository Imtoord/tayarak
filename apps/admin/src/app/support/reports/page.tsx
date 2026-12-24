'use client';
import { useCallback, useEffect, useState } from 'react';
import { useI18n, useT } from '../../../l10n/provider';
import { msg } from '../../../l10n/text.mjs';
import { kinds, orderCode, type Report, type ReportReview, roleNames, shopLine } from '../../chat.mjs';
import { usePortalTask } from '../../portal-task';
import { PrivatePhoto } from '../../private-photo';
import RegionScope from '../../region-scope';
import SessionGate from '../../session-gate';
import type { Tone } from '../../recovery.mjs';
import { Badge, Empty, PageHead, Refresh, Segments, Skeleton } from '../../ui';
import type { WebSession } from '../../web-session.mjs';

const states: Record<string, { label: string; tone: Tone }> = {
  OPEN: { label: msg('بانتظار المراجعة'), tone: 'danger' }, PAUSED: { label: msg('الإرسال موقوف للمراجعة'), tone: 'warning' }, DISMISSED: { label: msg('تم رفض البلاغ'), tone: 'neutral' },
};
type Filter = 'OPEN' | '';

/** Reports of every conversation of the region in one list, those that wait for a decision first (docs/production/STAFF_INBOX.md). */
function Reports({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const { t, date } = useI18n(), { busy, error, run } = usePortalTask(expired);
  const [filter, setFilter] = useState<Filter>('OPEN'), [rows, setRows] = useState<Report[] | null>(null), [before, setBefore] = useState<string | null>(null);
  const [view, setView] = useState<ReportReview | null>(null), [why, setWhy] = useState('');
  const load = useCallback(async (state: Filter, older?: string | null) => {
    setView(null);
    try {
      const page = await session.request<{ items: Report[]; nextBefore: string | null }>(`chat-reports?${new URLSearchParams({ regionId: region, ...(state ? { state } : {}), ...(older ? { before: older } : {}) })}`);
      setRows(old => older ? [...old ?? [], ...page.items] : page.items); setBefore(page.nextBefore);
    } catch (e) { setRows(null); setBefore(null); throw e; }
  }, [session, region]);
  useEffect(() => { setRows(null); void run(() => load(filter), true); }, [run, load, filter]);
  const open = (id: string) => void run(async () => { setView(null); setWhy(''); setView(await session.request<ReportReview>(`chat-reports/${encodeURIComponent(id)}`)); });
  /** A decision that did not arrive leaves the message and the reason on the page. */
  const decide = (current: ReportReview, status: 'PAUSED' | 'DISMISSED') => void run(async () => {
    await session.request(`chat-reports/${encodeURIComponent(current.id)}`, { method: 'POST', body: { status, expectedVersion: current.version, reason: why.trim() } });
    setWhy(''); await load(filter);
  });
  return <>
    <Refresh busy={busy} onClick={() => void run(() => load(filter))} />
    <PageHead title={t('بلاغات المحادثات')}>{t('بتشوف الرسالة المبلّغ عنها بس، وكل مرة تفتح بلاغ بتتسجل في المراجعة.')}</PageHead>
    <div className="filter-row"><Segments<Filter> label={t('حالة البلاغ')} value={filter} disabled={busy} options={[{ value: 'OPEN', label: msg('بانتظار المراجعة') }, { value: '', label: msg('الكل') }]} onChange={setFilter} /></div>
    {busy && <><p className="visually-hidden" role="status">{t('جاري التحديث…')}</p><div className="progress" aria-hidden="true" /></>}
    {error && <p role="alert" className="portal-error">{t(error)}</p>}
    {busy && !rows && <Skeleton />}
    {rows?.length === 0 && <Empty icon="shield" title={filter ? t('مفيش بلاغات مستنية قرارك') : t('مفيش بلاغات في المنطقة دي')} />}
    <div className="case-grid">{rows?.map(row => {
      const state = states[row.status], place = row.shop ? shopLine(row.shop, row.branch) : t('طلب {code}', { code: orderCode(row.orderId ?? row.id) });
      return <article className="case-card" key={row.id}>
        <header><div><h3>{t(kinds[row.kind] ?? msg('محادثة'))}</h3><p>{place}</p><p>{date(row.createdAt, 'shortDateTime')}</p></div><Badge tone={state?.tone ?? 'neutral'}>{state ? t(state.label) : t('الحالة محتاجة تحديث')}</Badge></header>
        {view?.id === row.id ? <div className="case-actions">
          <p><strong>{t('سبب البلاغ:')}</strong> {view.reason}</p>
          {view.message ? <blockquote><strong>{roleNames[view.message.senderRole] ? t(roleNames[view.message.senderRole]) : t('مشارك')}:</strong> {view.message.kind === 'PHOTO' ? <PrivatePhoto session={session} path={`chat-reports/${encodeURIComponent(row.id)}/photo`} label={t('الصورة المبلّغ عنها')} size={160} /> : view.message.body}</blockquote> : <p>{t('الرسالة مش متاحة')}</p>}
          <label>{t('سبب القرار')}<textarea required rows={2} maxLength={500} value={why} onChange={event => setWhy(event.target.value)} placeholder={t('بيتحفظ في سجل المراجعة')} /></label>
          <div className="button-row"><button className="danger" disabled={busy || !why.trim()} onClick={() => decide(view, 'PAUSED')}>{t('إيقاف الإرسال للمراجعة')}</button><button disabled={busy || !why.trim()} onClick={() => decide(view, 'DISMISSED')}>{t('رفض البلاغ وإلغاء إيقافه')}</button></div>
        </div> : <button disabled={busy} onClick={() => open(row.id)}>{t('مراجعة الرسالة')}</button>}
      </article>;
    })}</div>
    {before && <button disabled={busy} onClick={() => void run(() => load(filter, before))}>{t('بلاغات أقدم')}</button>}
  </>;
}

export default function Page() {
  const t = useT();
  return <SessionGate title={t('مراجعة البلاغات')} roles={['SUPPORT', 'ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <RegionScope session={session} expired={expired}>{region => <Reports session={session} expired={expired} region={region} />}</RegionScope>}</SessionGate>;
}
