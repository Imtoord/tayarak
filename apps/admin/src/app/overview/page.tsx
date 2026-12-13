'use client';
import { useI18n, useT } from '../../l10n/provider';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { type Activity, activityLabels, attention, type Overview, parseActivity, parseOverview } from '../management.mjs';
import FunnelSection from '../funnel-section';
import InsightsSection from '../insights-section';
import RecoveryStatus from '../recovery-status';
import RegionScope from '../region-scope';
import SessionGate from '../session-gate';
import { Badge, Empty, Icon, PageHead, Skeleton } from '../ui';
import { useRecovery } from '../use-recovery';
import type { WebSession } from '../web-session.mjs';

function Board({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const { t, date } = useI18n();
  const desk = useRecovery(session, expired), { read } = desk;
  const [counts, setCounts] = useState<Overview | null>(null), [rows, setRows] = useState<Activity[] | null>(null), [before, setBefore] = useState<string | null>(null);
  const path = `admin/regions/${encodeURIComponent(region)}`;
  const older = useCallback(async (from?: string) => {
    const page = parseActivity(await session.request(`${path}/activity${from ? `?before=${encodeURIComponent(from)}` : ''}`));
    setRows(old => from && old ? [...old, ...page.items] : page.items); setBefore(page.nextBefore);
  }, [session, path]);
  const load = useCallback(async () => { setCounts(null); setRows(null); setBefore(null); setCounts(parseOverview(await session.request(`${path}/overview`))); await older(); }, [session, path, older]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(load); }, [load]);
  const open = counts ? attention.filter(row => counts[row.key] > 0) : [];
  return <><PageHead title={t('المنطقة دلوقتي')} actions={<button disabled={desk.busy} onClick={() => read(load)}><Icon name="refresh" />{t('تحديث')}</button>}>{t('الأرقام وقت آخر تحديث، واليوم بيبدأ 12 بالليل بتوقيت القاهرة.')}</PageHead>
    <RecoveryStatus {...desk} />{!counts && desk.busy && <Skeleton />}
    {counts && <><h3 className="section-title">{t('محتاج تدخّل')}</h3>
      {open.length ? <nav className="attention" aria-label={t('محتاج تدخّل')}>{open.map(row => <Link key={row.key} href={row.href}><span>{t(row.label)}</span><Badge tone="warning">{counts[row.key]}</Badge></Link>)}</nav> : <Empty title={t('مفيش حاجة مستنياك')} />}
      <div className="metrics"><article data-tone="danger"><span className="stat-icon"><Icon name="orders" /></span><span>{t('طلبات جديدة النهارده')}</span><strong>{counts.newToday}</strong></article><article data-tone="success"><span className="stat-icon"><Icon name="box" /></span><span>{t('اتسلم النهارده')}</span><strong>{counts.deliveredToday}</strong></article><article data-tone="info"><span className="stat-icon"><Icon name="dispatch" /></span><span>{t('طلبات شغالة دلوقتي')}</span><strong>{counts.activeOrders}</strong></article>
        <article data-tone="info"><span className="stat-icon"><Icon name="rider" /></span><span>{t('مندوبين متصلين')}</span><strong>{counts.ridersOnline} <small>{t('من أصل {total}', { total: counts.ridersActive })}</small></strong></article><article data-tone="warning"><span className="stat-icon"><Icon name="store" /></span><span>{t('فروع مقفولة')}</span><strong>{counts.branchesClosed}</strong></article></div></>}
    <InsightsSection session={session} expired={expired} region={region} />
    <FunnelSection session={session} expired={expired} region={region} />
    {rows && <><h3 className="section-title">{t('سجل التعديلات')}</h3>{!rows.length && <Empty title={t('لسه مفيش تعديلات متسجلة')} />}
      <ol className="timeline">{rows.map(row => <li key={row.id}><strong>{t(activityLabels[row.action] ?? row.action)}: {row.subject}</strong>{row.reason && <p>{row.reason}</p>}<span>{row.actorName ?? t('النظام')} • <time dateTime={row.createdAt}>{date(row.createdAt, 'dateTime')}</time></span></li>)}</ol>
      {before && <button disabled={desk.busy} onClick={() => read(() => older(before))}>{t('تعديلات أقدم')}</button>}</>}</>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('نظرة عامة')} roles={['ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <RegionScope session={session} expired={expired}>{region => <Board session={session} expired={expired} region={region} />}</RegionScope>}</SessionGate>; }
