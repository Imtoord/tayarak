'use client';
import { useState } from 'react';
import GoodsTable from '../../goods-table';
import PeriodForm from '../../period-form';
import RecoveryStatus from '../../recovery-status';
import { ordersText, parseReport, pounds, type Report, shopsText, vehicleLabels } from '../../settlements.mjs';
import { Empty } from '../../ui';
import { useRecovery } from '../../use-recovery';
import type { WebSession } from '../../web-session.mjs';

export default function PeriodReport({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const desk = useRecovery(session, expired), [report, setReport] = useState<Report | null>(null);
  return <section className="report"><PeriodForm busy={desk.busy} onShow={(from, to) => desk.read(async () => { setReport(null); setReport(parseReport(await session.request(`finance/settlements/report?regionId=${encodeURIComponent(region)}&from=${from}&to=${to}`))); })} />
    <RecoveryStatus {...desk} />
    {report && <>
      <div className="metrics"><article>رسوم التوصيل<strong>{pounds(report.totals.deliveryFeePiasters)}</strong><small>{ordersText(report.totals.deliveries)} من {shopsText(report.totals.vendorOrders)}</small></article>
        <article>نصيب المندوبين<strong>{pounds(report.totals.riderEarningsPiasters)}</strong><small>من رسوم التوصيل</small></article>
        <article>عمولة طيارك<strong>{pounds(report.totals.commissionPiasters)}</strong><small>دخل الكشوف: {ordersText(report.totals.countedInStatements)}</small></article></div>
      <p className="info-note">على المندوبين دلوقتي {pounds(report.statements.commissionDuePiasters)}، ورصيدهم عند طيارك {pounds(report.statements.riderCreditPiasters)}. الرقمين دول من كل الكشوف، مش من الفترة بس.{report.totals.cancelledOrders > 0 && ` طلبات اتلغت في الفترة: ${report.totals.cancelledOrders}.`}</p>
      {report.vehicles.length ? <div className="table-scroll" role="region" aria-label="التوصيل حسب المركبة" tabIndex={0}><table><caption>التوصيل حسب المركبة</caption><thead><tr><th scope="col">المركبة</th><th scope="col">طلبات</th><th scope="col">محلات</th><th scope="col">رسوم التوصيل</th><th scope="col">نصيب المندوب</th><th scope="col">عمولة طيارك</th></tr></thead>
        <tbody>{report.vehicles.map(row => <tr key={row.vehicleType}><th scope="row">{vehicleLabels[row.vehicleType]}</th><td>{row.deliveries}</td><td>{row.vendorOrders}</td><td>{pounds(row.deliveryFeePiasters)}</td><td>{pounds(row.riderEarningsPiasters)}</td><td>{pounds(row.commissionPiasters)}</td></tr>)}</tbody></table></div> : <Empty title="مفيش توصيلات في الفترة دي">جرّب فترة تانية.</Empty>}
      {report.branches.length > 0 && <><GoodsTable rows={report.branches} /><p className="small-note">فلوس البضاعة التزام منفصل، ومش داخلة في عمولة المندوب ولا رسوم التوصيل.</p></>}</>}</section>;
}
