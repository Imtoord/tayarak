'use client';
import { useI18n, useT } from '../../l10n/provider';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { msg } from '../../l10n/text.mjs';
import { type Activity, activityLabels, attention, type MasterOrder, orderStates, type Overview, parseActivity, parseOrders, parseOverview } from '../management.mjs';
import { ageText } from '../board.mjs';
import { orderCode } from '../payments.mjs';
import { shopsText } from '../settlements.mjs';
import type { Tone } from '../recovery.mjs';
import FunnelSection from '../funnel-section';
import InsightsSection from '../insights-section';
import RecoveryStatus from '../recovery-status';
import RegionScope from '../region-scope';
import SessionGate from '../session-gate';
import { Badge, Empty, Icon, PageHead, Refresh, Segments, ShopNames, Skeleton } from '../ui';
import { useRecovery } from '../use-recovery';
import type { WebSession } from '../web-session.mjs';

/** One button per row of «محتاج تدخل منك»: it opens the screen where the thing is done (management.mjs attention). */
const attentionActions: Record<string, string> = { needsDispatch: msg('وزّع الطلبات'), waitingMerchant: msg('شوف الطلبات'), cancellations: msg('راجع الإلغاءات'), liveReturns: msg('راجع المرتجعات'), supportOpen: msg('رد على العملاء'), chatReports: msg('افتح البلاغات'), joinRequests: msg('راجع طلبات الانضمام'), riderPhotos: msg('راجع صور المندوبين'), shopImages: msg('راجع صور المحلات'), productsToReview: msg('راجع المنتجات'), reviewAppeals: msg('راجع الاعتراضات'), clinicComplaints: msg('رد على الشكاوى') };
const attentionTones: Record<string, Tone> = { needsDispatch: 'danger', waitingMerchant: 'warning', cancellations: 'danger', liveReturns: 'warning', supportOpen: 'info', chatReports: 'danger', joinRequests: 'info', riderPhotos: 'neutral', shopImages: 'neutral', productsToReview: 'neutral', reviewAppeals: 'warning', clinicComplaints: 'warning' };
/** The orders still moving, as GET orders?status= reads them; the overview lists them for its region only. */
const moving = ['PENDING_CONFIRMATION', 'CONFIRMED', 'PICKING_UP', 'OUT_FOR_DELIVERY', 'CANCELLATION_REQUESTED'] as const;
type Moving = typeof moving[number] | 'ALL';
type Row = MasterOrder;
function Board({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const { t, money, date } = useI18n();
  const desk = useRecovery(session, expired), { read } = desk;
  const [counts, setCounts] = useState<Overview | null>(null), [rows, setRows] = useState<Activity[] | null>(null), [before, setBefore] = useState<string | null>(null);
  const [active, setActive] = useState<Row[] | null>(null), [status, setStatus] = useState<Moving>('ALL'), [now, setNow] = useState(() => Date.now());
  const path = `admin/regions/${encodeURIComponent(region)}`;
  const older = useCallback(async (from?: string) => {
    const page = parseActivity(await session.request(`${path}/activity${from ? `?before=${encodeURIComponent(from)}` : ''}`));
    setRows(old => from && old ? [...old, ...page.items] : page.items); setBefore(page.nextBefore);
  }, [session, path]);
  const orders = useCallback(async () => {
    // Each moving status, newest 50 of each; the list is scoped to this admin's regions and filtered to this one.
    const pages = await Promise.all(moving.map(state => session.request(`orders?limit=50&status=${state}`).then(page => parseOrders(page).items as Row[])));
    setActive(pages.flat().filter(row => !row.regionId || row.regionId === region).sort((a, b) => a.createdAt < b.createdAt ? 1 : -1)); setNow(Date.now());
  }, [session, region]);
  const load = useCallback(async () => { setCounts(null); setRows(null); setBefore(null); setActive(null); setCounts(parseOverview(await session.request(`${path}/overview`))); await orders(); await older(); }, [session, path, older, orders]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(load); }, [load]);
  const open = counts ? attention.filter(row => (counts[row.key] ?? 0) > 0) : [];
  const listed = active?.filter(row => status === 'ALL' || row.status === status) ?? [];
  const byStatus = (state: Moving) => state === 'ALL' ? active?.length ?? 0 : active?.filter(row => row.status === state).length ?? 0;
  return <><Refresh busy={desk.busy} onClick={() => read(load)} />
    <PageHead title={t('المنطقة دلوقتي')}>{t('الأرقام وقت آخر تحديث، واليوم بيبدأ 12 بالليل بتوقيت القاهرة.')}</PageHead>
    <RecoveryStatus {...desk} />{!counts && desk.busy && <Skeleton />}
    {counts && <><section className="kpis" aria-label={t('أرقام دلوقتي')}>
        <article className="kpi"><span>{t('طلبات شغالة دلوقتي')}</span><strong>{counts.activeOrders}</strong></article>
        <article className="kpi" data-hot={counts.needsDispatch > 0 || undefined}><span>{t('مستنية مندوب')}</span><strong>{counts.needsDispatch}</strong></article>
        <article className="kpi"><span>{t('مندوبين متصلين')}</span><strong>{counts.ridersOnline} <small>{t('من أصل {total}', { total: counts.ridersActive })}</small></strong></article>
        {typeof counts.branchesOpenNow === 'number' && typeof counts.branchesActive === 'number'
          ? <article className="kpi"><span>{t('محلات مفتوحة')}</span><strong>{counts.branchesOpenNow} <small>{t('من {total}', { total: counts.branchesActive })}</small></strong></article>
          : <article className="kpi"><span>{t('فروع مقفولة')}</span><strong>{counts.branchesClosed}</strong></article>}
        <article className="kpi"><span>{t('طلبات جديدة النهارده')}</span><strong>{counts.newToday}</strong></article>
        <article className="kpi"><span>{t('اتسلم النهارده')}</span><strong>{counts.deliveredToday}</strong></article></section>
      <section className="screen-part" aria-labelledby="needs-you"><div className="section-head"><h2 id="needs-you">{t('محتاج تدخل منك')}</h2>{open.length > 0 && <span className="count-pill">{open.length}</span>}</div>
        {open.length ? <div className="table-card"><table className="data-table stack"><thead><tr><th scope="col">{t('المشكلة')}</th><th scope="col">{t('العدد')}</th><th scope="col"><span className="visually-hidden">{t('الخطوة')}</span></th></tr></thead>
          <tbody>{open.map((row, index) => <tr key={row.key}><td className="cell-wide"><Badge tone={attentionTones[row.key] ?? 'warning'}>{t(row.label)}</Badge></td><td><strong>{counts[row.key]}</strong></td>
            <td className="cell-actions"><Link className={index === 0 ? 'button primary' : 'button outline'} href={row.href}>{attentionActions[row.key] ? t(attentionActions[row.key]) : t('افتح')}</Link></td></tr>)}</tbody></table></div>
          : <p className="all-clear"><Icon name="check" />{t('مفيش حاجة مستنياك')}</p>}</section>
      <section className="screen-part" aria-labelledby="moving-orders"><div className="section-head"><h2 id="moving-orders">{t('الطلبات الشغالة')}</h2>
        {active && active.length > 0 && <Segments<Moving> label={t('حالة الطلب')} value={status} onChange={setStatus} options={[{ value: 'ALL', label: t('الكل {count}', { count: byStatus('ALL') }) }, ...moving.filter(state => byStatus(state) > 0).map(state => ({ value: state, label: t('{label} {count}', { label: t(orderStates[state].label), count: byStatus(state) }) }))]} />}</div>
        {active && !listed.length && <Empty title={t('مفيش طلبات شغالة دلوقتي')} />}
        {!!listed.length && <div className="table-card"><table className="data-table stack"><thead><tr><th scope="col">{t('الطلب')}</th><th scope="col">{t('المحل')}</th><th scope="col">{t('قيمة المنتجات')}</th><th scope="col">{t('الحالة')}</th><th scope="col">{t('من')}</th><th scope="col"><span className="visually-hidden">{t('التفاصيل')}</span></th></tr></thead>
          <tbody>{listed.slice(0, 30).map(row => <tr key={row.id}><td><strong><bdi dir="ltr">{orderCode(row.id)}</bdi></strong>{row.isSandbox && <small>{t('تجريبي')}</small>}</td><td>{row.kind === 'PARCEL' ? t('توصيل طرد') : <ShopNames shops={row.shops} fallback={t(shopsText(row.vendorOrderCount))} />}{row.fulfilment === 'PICKUP' && <small>{t('استلام من المحل')}</small>}</td><td className={row.kind === 'PARCEL' ? 'cell-none' : undefined}><bdi>{row.kind === 'PARCEL' ? '—' : money(row.goodsPiasters)}</bdi></td>
            <td><Badge tone={orderStates[row.status]?.tone ?? 'neutral'}>{orderStates[row.status] ? t(orderStates[row.status].label) : t('الحالة محتاجة تحديث')}</Badge></td><td className="muted" title={date(row.createdAt, 'dateTime')}>{t(ageText(row.createdAt, now))}</td>
            <td className="cell-actions"><Link className="row-link" href={row.kind === 'PARCEL' ? '/parcels' : `/orders?id=${encodeURIComponent(row.id)}`} aria-label={t('تفاصيل طلب {code}', { code: orderCode(row.id) })}><Icon name="chevron" /></Link></td></tr>)}</tbody></table>
          {listed.length > 30 && <p className="table-foot"><Link href="/orders">{t('كل الطلبات ({count})', { count: listed.length })}</Link></p>}</div>}</section></>}
    <InsightsSection session={session} expired={expired} region={region} />
    <FunnelSection session={session} expired={expired} region={region} />
    {rows && <section className="screen-part" aria-labelledby="activity-log"><h2 className="section-title" id="activity-log">{t('سجل التعديلات')}</h2>{!rows.length && <Empty title={t('لسه مفيش تعديلات متسجلة')} />}
      <ol className="timeline">{rows.map(row => <li key={row.id}><strong>{t(activityLabels[row.action] ?? row.action)}: {row.subject}</strong>{row.reason && <p>{row.reason}</p>}<span>{row.actorName ?? t('النظام')} • <time dateTime={row.createdAt}>{date(row.createdAt, 'dateTime')}</time></span></li>)}</ol>
      {before && <button disabled={desk.busy} onClick={() => read(() => older(before))}>{t('تعديلات أقدم')}</button>}</section>}</>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('نظرة عامة')} roles={['ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <RegionScope session={session} expired={expired}>{region => <Board session={session} expired={expired} region={region} />}</RegionScope>}</SessionGate>; }
