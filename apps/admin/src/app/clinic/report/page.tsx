'use client';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { msg } from '../../../l10n/text.mjs';
import { useI18n } from '../../../l10n/provider';
import { parseReport, type Range, type Report, reportFigures } from '../../clinic.mjs';
import { accepted } from '../../management.mjs';
import RecoveryStatus from '../../recovery-status';
import SessionGate from '../../session-gate';
import { Empty, Refresh, Skeleton, TopBar } from '../../ui';
import { useRecovery } from '../../use-recovery';
import type { WebSession } from '../../web-session.mjs';
import { useClinics } from '../use-clinics';

const longDay = { weekday: 'long', day: 'numeric', month: 'long' } as const;
/** «الإيرادات والتقرير»: the doctor's own numbers. The money was paid at the clinic; none of it passed through Tayarak. */
export default function Page() {
  return <SessionGate title={msg('الإيرادات والتقرير')} roles={['MERCHANT']}>{(session, expired) => <Money session={session} expired={expired} />}</SessionGate>;
}
function Money({ session, expired }: { session: WebSession; expired: () => void }) {
  const { t, date, money } = useI18n(), desk = useRecovery(session, expired, accepted), { read } = desk;
  const { clinics, clinicId, find, picker } = useClinics(session, true), [range, setRange] = useState<Range>('MONTH'), [view, setView] = useState<Report | null>(null);
  const load = useCallback(async (id: string, of: Range) => setView(parseReport(await session.request(`clinics/${id}/report?range=${of}`))), [session]);
  const first = useCallback(async () => { const id = await find(); if (id) await load(id, 'MONTH'); }, [find, load]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(first); }, [first]);
  if (clinics && !clinicId) return <Empty icon="wallet" title={msg('القسم ده للدكتور بس')} />;
  const month = (day: string) => date(`${day}T12:00:00Z`, { month: 'long' }), names: Record<Range, string> = { TODAY: t('النهارده'), WEEK: t('الأسبوع'), MONTH: view ? month(view.months.current) : t('الشهر'), LAST_MONTH: view ? month(view.months.last) : t('الشهر اللي فات') };
  const choose = (next: Range) => { setRange(next); read(() => load(clinicId, next)); }, percent = (value: number | null) => value === null ? null : <small>{`${value}%`}</small>;
  const total = view?.total, figures = total && reportFigures(total);
  const tiles: [string, ReactNode][] = total && figures ? [[view.range === 'MONTH' || view.range === 'LAST_MONTH' ? t('إيراد {month}', { month: names[view.range] }) : view.range === 'WEEK' ? t('إيراد الأسبوع') : t('إيراد النهارده'), money(total.revenuePiasters)], [t('كشف'), <>{total.exams}{total.urgent > 0 && <> <small>{t('منهم مستعجل: {count}', { count: total.urgent })}</small></>}</>], [t('إعادة'), total.followUps], [t('متوسط الزيارة'), money(figures.average)], ...(total.loweredPiasters ? [[t('نزل من الأسعار'), money(total.loweredPiasters)] as [string, ReactNode]] : []),
    [t('كل الحجوزات'), total.booked], [t('حضروا'), <>{figures.came} {percent(figures.cameShare)}</>], [t('ماحضروش'), total.noShow], [t('جم من طيارك'), <>{total.fromApp} {percent(figures.appShare)}</>]] : [];
  return <><TopBar>{picker(id => { setView(null); read(() => load(id, range)); }, desk.busy)}</TopBar><Refresh busy={desk.busy} onClick={() => read(() => load(clinicId, range))} />
    <div className="queue-tabs" role="group" aria-label={t('المدة')}>{(['TODAY', 'WEEK', 'MONTH', 'LAST_MONTH'] as const).map(value => <button type="button" className="chip" key={value} aria-pressed={range === value} disabled={desk.busy || !clinicId} onClick={() => choose(value)}>{names[value]}</button>)}</div>
    <RecoveryStatus {...desk} />{!view && desk.busy && <Skeleton />}
    {view && <><section className="kpis report-figures" aria-label={t('أرقام العيادة')} aria-busy={desk.busy}>{tiles.map(([label, value]) => <article className="kpi" key={label}><span>{label}</span><strong>{value}</strong></article>)}</section>
      {view.range !== 'TODAY' && <section className="report-days"><h2>{t('يوم بيوم')}</h2>{view.days.length === 0 ? <p className="quiet-note">{t('لسه مفيش زيارات في المدة دي.')}</p> : <div className="table-card"><table className="data-table stack report-table"><caption className="visually-hidden">{t('يوم بيوم')}</caption>
        <thead><tr><th scope="col">{t('اليوم')}</th><th scope="col">{t('كشف')}</th><th scope="col">{t('إعادة')}</th><th scope="col">{t('ماحضروش')}</th><th scope="col">{t('الإيراد')}</th></tr></thead>
        <tbody>{view.days.map(row => <tr key={row.day}><td className="cell-day"><strong>{date(`${row.day}T12:00:00Z`, longDay)}</strong></td><td data-label={t('كشف')}>{row.exams}</td><td data-label={t('إعادة')}>{row.followUps}</td><td data-label={t('ماحضروش')}>{row.noShow}</td><td className="cell-money"><strong>{money(row.revenuePiasters)}</strong></td></tr>)}</tbody></table></div>}</section>}
      <p className="small-note">{t('الإيراد من الزيارات اللي خلصت، بسعر كل زيارة وقت الحجز.')}{view.total.loweredPiasters > 0 && <> {t('اللي السعر نزل له محسوب باللي دفعه بس.')}</>}</p></>}</>;
}
