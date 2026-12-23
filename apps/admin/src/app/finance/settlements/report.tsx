'use client';
import { useT } from '../../../l10n/provider';
import { useState } from 'react';
import GoodsTable from '../../goods-table';
import PeriodForm from '../../period-form';
import RecoveryStatus from '../../recovery-status';
import { ordersText, parseReport, pounds, type Report, shopsText, vehicleLabels } from '../../settlements.mjs';
import { Empty, Skeleton } from '../../ui';
import { useRecovery } from '../../use-recovery';
import type { WebSession } from '../../web-session.mjs';

export default function PeriodReport({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const t = useT();
  const desk = useRecovery(session, expired), [report, setReport] = useState<Report | null>(null);
  return <section className="report"><PeriodForm busy={desk.busy} onShow={(from, to) => desk.read(async () => { setReport(null); setReport(parseReport(await session.request(`finance/settlements/report?regionId=${encodeURIComponent(region)}&from=${from}&to=${to}`))); })} />
    <RecoveryStatus {...desk} />
    {!report && desk.busy && <Skeleton rows={2} />}
    {report && <>
      <div className="metrics"><article>{t('رسوم التوصيل')}<strong>{t(pounds(report.totals.deliveryFeePiasters))}</strong><small>{t(ordersText(report.totals.deliveries))} • {t(shopsText(report.totals.vendorOrders))}</small></article>
        <article>{t('نصيب المندوبين')}<strong>{t(pounds(report.totals.riderEarningsPiasters))}</strong><small>{t('من رسوم التوصيل')}</small></article>
        <article>{t('عمولة طيارك')}<strong>{t(pounds(report.totals.commissionPiasters))}</strong><small>{t('دخل الكشوف: {orders}', { orders: ordersText(report.totals.countedInStatements) })}</small></article></div>
      <p className="info-note">{t('على المندوبين دلوقتي {due}، ورصيدهم عند طيارك {credit}. الرقمين دول من كل الكشوف، مش من الفترة بس.', { due: pounds(report.statements.commissionDuePiasters), credit: pounds(report.statements.riderCreditPiasters) })}{report.totals.cancelledOrders > 0 && <> {t('طلبات اتلغت في الفترة: {count}.', { count: report.totals.cancelledOrders })}</>}</p>
      {report.vehicles.length ? <div className="table-card" role="region" aria-label={t('التوصيل حسب المركبة')} tabIndex={0}><table className="data-table stack"><caption className="visually-hidden">{t('التوصيل حسب المركبة')}</caption><thead><tr><th scope="col">{t('المركبة')}</th><th scope="col">{t('طلبات')}</th><th scope="col">{t('محلات')}</th><th scope="col">{t('رسوم التوصيل')}</th><th scope="col">{t('نصيب المندوب')}</th><th scope="col">{t('عمولة طيارك')}</th></tr></thead>
        <tbody>{report.vehicles.map(row => <tr key={row.vehicleType}><td className="cell-wide"><strong>{t(vehicleLabels[row.vehicleType])}</strong></td><td data-label={t('طلبات')}>{row.deliveries}</td><td data-label={t('محلات')}>{row.vendorOrders}</td><td data-label={t('رسوم التوصيل')}><bdi>{t(pounds(row.deliveryFeePiasters))}</bdi></td><td data-label={t('نصيب المندوب')}><bdi>{t(pounds(row.riderEarningsPiasters))}</bdi></td><td data-label={t('عمولة طيارك')}><strong><bdi>{t(pounds(row.commissionPiasters))}</bdi></strong></td></tr>)}</tbody></table></div> : <Empty title={t('مفيش توصيلات في الفترة دي')}>{t('جرّب فترة تانية.')}</Empty>}
      {report.branches.length > 0 && <><GoodsTable rows={report.branches} /><p className="small-note">{t('فلوس البضاعة التزام منفصل، ومش داخلة في عمولة المندوب ولا رسوم التوصيل.')}</p></>}</>}</section>;
}
