'use client';
import { useI18n, useT } from '../../l10n/provider';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { type Activity, activityLabels, attention, type Overview, parseActivity, parseOverview } from '../management.mjs';
import { type Metrics, cairoDay, parseMetrics, presetRange } from '../insights.mjs';
import { delta, seriesDays, weekdayName } from '../dash.mjs';
import RiderMap from '../operations/rider-map';
import RecoveryStatus from '../recovery-status';
import RegionScope from '../region-scope';
import SessionGate from '../session-gate';
import { useSharedSession } from '../session-provider';
import { AdminFigures, AreaChart, DonutChart, type Kpi } from '../charts';
import { Badge, Empty, Icon, Skeleton } from '../ui';
import { useRecovery } from '../use-recovery';
import type { WebSession } from '../web-session.mjs';

const attentionIcons: Record<string, string> = { needsDispatch: 'dispatch', waitingMerchant: 'store', cancellations: 'returns', returnCases: 'returns', supportOpen: 'chat', chatReports: 'shield', productsToReview: 'box' };

function Board({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const { t, money, number, date, locale } = useI18n(), { actor } = useSharedSession();
  const desk = useRecovery(session, expired), { read } = desk;
  const [counts, setCounts] = useState<Overview | null>(null), [rows, setRows] = useState<Activity[] | null>(null), [before, setBefore] = useState<string | null>(null);
  const [metrics, setMetrics] = useState<Metrics | null>(null), [preset, setPreset] = useState<'today' | 'week' | 'month'>('today');
  const path = `admin/regions/${encodeURIComponent(region)}`;
  const older = useCallback(async (from?: string) => {
    const page = parseActivity(await session.request(`${path}/activity${from ? `?before=${encodeURIComponent(from)}` : ''}`));
    setRows(old => from && old ? [...old, ...page.items] : page.items); setBefore(page.nextBefore);
  }, [session, path]);
  // The platform's week, from the same metrics the period section reads: the figures and the line at the top.
  const loadMetrics = useCallback(async () => {
    const range = presetRange(preset, cairoDay());
    setMetrics(parseMetrics(await session.request(`${path}/metrics?from=${range.from}&to=${range.to}`)));
  }, [session, path, preset]);
  const load = useCallback(async () => { setCounts(null); setRows(null); setBefore(null); setMetrics(null); setCounts(parseOverview(await session.request(`${path}/overview`))); await Promise.all([older(), loadMetrics()]); }, [session, path, older, loadMetrics]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(load); }, [load]);
  const open = counts ? attention.filter(row => counts[row.key] > 0) : [];
  const placed = metrics ? Number(metrics.metrics.ordersPlaced.current) : null, delivered = metrics ? Number(metrics.metrics.ordersDelivered.current) : null, cancelled = metrics ? Number(metrics.metrics.ordersCancelled.current) : null;
  // What is neither delivered nor cancelled in the period is still moving through the region.
  const moving = placed !== null && delivered !== null && cancelled !== null ? Math.max(0, placed - delivered - cancelled) : null;
  const weekDays = metrics ? seriesDays(metrics.series.current.map(row => ({ day: row.date, goods: Number(row.grossMerchandiseValuePiasters) })), metrics.period.from, metrics.period.to, row => row.goods) : [];
  // The API sends a sum that does not fit a JavaScript number as a decimal string; money() takes whole piasters.
  const egp = (value: number | string | null) => {
    const piasters = Number(value ?? 0);
    return Number.isSafeInteger(piasters) && piasters <= 2147483647 ? money(piasters) : number(piasters);
  };
  const move = (key: 'ordersPlaced' | 'grossMerchandiseValue' | 'activeCustomers' | 'activeMerchants') => metrics ? delta(Number(metrics.metrics[key].current ?? 0), Number(metrics.metrics[key].previous ?? 0)) : undefined;
  // The platform sheet's row, right to left: the riders on shift, the shops, the customers, the orders, the money.
  const figures: Kpi[] = [
    { key: 'riders', label: t('الطيارين النشطين'), value: counts ? number(counts.ridersActive) : t('مش متاح'), icon: 'rider', second: 'box', tone: 'ink', note: counts ? t('{count} متصل دلوقتي', { count: counts.ridersOnline }) : undefined },
    { key: 'merchants', label: t('المتاجر'), value: metrics ? number(Number(metrics.metrics.activeMerchants.current ?? 0)) : t('مش متاح'), icon: 'store', second: 'orders', tone: 'success', move: move('activeMerchants') },
    { key: 'customers', label: t('العملاء'), value: metrics ? number(Number(metrics.metrics.activeCustomers.current ?? 0)) : t('مش متاح'), icon: 'people', second: 'orders', tone: 'info', move: move('activeCustomers') },
    { key: 'orders', label: t('الطلبات'), value: placed === null ? t('مش متاح') : number(placed), icon: 'cart', second: 'orders', tone: 'brand', move: move('ordersPlaced') },
    { key: 'sales', label: t('إجمالي المبيعات'), value: metrics ? <bdi>{egp(metrics.metrics.grossMerchandiseValue.current)}</bdi> : t('مش متاح'), icon: 'ledger', second: 'orders', tone: 'gold', move: move('grossMerchandiseValue'), note: t('قيمة البضاعة، مش إيراد المنصة') },
  ];
  return <>
    <div className="dash-head"><div><h2>{t('الرئيسية')}</h2><p>{t('مرحباً، {name} • كل حاجة على المنطقة النهارده', { name: actor?.displayName ?? '' })}</p></div>
      <div className="head-tools">
        <label className="period-pill"><span className="visually-hidden">{t('المدة')}</span><select value={preset} disabled={desk.busy} onChange={event => setPreset(event.target.value as 'today' | 'week' | 'month')}>
          <option value="today">{t('اليوم، {date}', { date: date(new Date().toISOString(), { day: 'numeric', month: 'long', year: 'numeric' }) })}</option>
          <option value="week">{t('آخر 7 أيام')}</option>
          <option value="month">{t('آخر 30 يوم')}</option>
        </select></label>
        <button disabled={desk.busy} onClick={() => read(load)}><Icon name="refresh" />{t('تحديث')}</button>
      </div></div>
    <RecoveryStatus {...desk} />{!counts && desk.busy && <Skeleton />}
    <AdminFigures items={figures} />
    <div className="dash-row three">
      <AreaChart line="red" title={preset === 'today' ? t('مبيعات اليوم') : preset === 'month' ? t('مبيعات آخر 30 يوم') : t('مبيعات آخر 7 أيام')} values={weekDays.map(day => day.value)} labels={weekDays.map(day => weekdayName(day.day, locale))} note={t('قيمة البضاعة، مش إيراد المنصة')} />
      {/* The poster names five states and the service counts three. «قيد التنفيذ» is the rest of the day's orders, and
          the two states the service does not separate are named beside it with no number rather than a made-up one. */}
      <DonutChart percentOnly title={t('توزيع الطلبات حسب الحالة')} centerLabel={t('إجمالي الطلبات')} note={t('قيد التنفيذ = اللي اتطلب ناقص اللي اتسلّم والملغي.')}
        slices={[
          { key: 'delivered', label: t('تم التسليم'), value: delivered ?? 0, tone: 'success' },
          { key: 'moving', label: t('قيد التنفيذ'), value: moving ?? 0, tone: 'gold' },
          { key: 'cancelled', label: t('ملغي'), value: cancelled ?? 0, tone: 'brand' },
        ]}
        order={[
          { label: t('تم التسليم'), value: delivered, tone: 'success' },
          { label: t('قيد التنفيذ'), value: moving, tone: 'gold' },
          { label: t('قيد التوصيل'), value: null },
          { label: t('قيد التجهيز'), value: null },
          { label: t('ملغي'), value: cancelled, tone: 'brand' },
          { label: t('مشكلة'), value: null },
        ]} />
      <RiderMap session={session} expired={expired} regionId={region} />
    </div>
    <div className="dash-row even">
      <section className="card" aria-labelledby="attention-title">
        <header className="card-head"><h3 id="attention-title">{t('محتاج تدخّل')}</h3>{counts && <span className="card-note">{t('الأرقام وقت آخر تحديث')}</span>}</header>
        {counts && (open.length
          ? <nav className="attention" aria-label={t('محتاج تدخّل')}>{open.map(row => <Link key={row.key} href={row.href}><span className="figure-icon"><Icon name={attentionIcons[row.key] ?? 'orders'} /></span><span>{t(row.label)}</span><Badge tone="warning">{counts[row.key]}</Badge></Link>)}</nav>
          : <p className="all-clear"><Icon name="check" />{t('مفيش حاجة مستنياك')}</p>)}
        <p className="small-note">{t('اليوم بيبدأ 12 بالليل بتوقيت القاهرة.')}</p>
      </section>
    </div>
    {rows && <><h3 className="section-title">{t('سجل التعديلات')}</h3>{!rows.length && <Empty title={t('لسه مفيش تعديلات متسجلة')} />}
      <ol className="timeline">{rows.map(row => <li key={row.id}><strong>{t(activityLabels[row.action] ?? row.action)}: {row.subject}</strong>{row.reason && <p>{row.reason}</p>}<span>{row.actorName ?? t('النظام')} • <time dateTime={row.createdAt}>{date(row.createdAt, 'dateTime')}</time></span></li>)}</ol>
      {before && <button disabled={desk.busy} onClick={() => read(() => older(before))}>{t('تعديلات أقدم')}</button>}</>}</>;
}

export default function Page() {
  const t = useT(); return <SessionGate title={t('نظرة عامة')} roles={['ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <RegionScope session={session} expired={expired}>{region => <Board session={session} expired={expired} region={region} />}</RegionScope>}</SessionGate>; }
