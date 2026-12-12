'use client';
import { useI18n, useT } from '../../../l10n/provider';
import { useState } from 'react';
import PeriodForm from '../../period-form';
import { usePortalTask } from '../../portal-task';
import { parseSalesReport, salesCsv, type SalesReport } from '../../sales-report.mjs';
import SessionGate from '../../session-gate';
import { Empty, PageHead } from '../../ui';
import { type WebSession } from '../../web-session.mjs';

/** A merchant's own sales by product and day (V4 phase 5). Goods only; see docs/production/MERCHANT_REPORTS.md. */
function Sales({ session, expired }: { session: WebSession; expired: () => void }) {
  const { t, money } = useI18n();
  const { busy, error, run } = usePortalTask(expired);
  const [report, setReport] = useState<SalesReport | null>(null), [sandbox, setSandbox] = useState(false);
  const show = (from: string, to: string) => void run(async () => {
    setReport(null);
    setReport(parseSalesReport(await session.request(`merchant/sales-report?from=${from}&to=${to}${sandbox ? '&mode=SANDBOX' : ''}`)));
  });
  const download = () => {
    if (!report) return;
    const url = URL.createObjectURL(new Blob([salesCsv(report, t)], { type: 'text/csv;charset=utf-8' })), link = document.createElement('a');
    link.href = url; link.download = `tayarak-sales-${report.from}-${report.to}.csv`; link.click(); URL.revokeObjectURL(url);
  };
  return <><PageHead title={t('مبيعات فروعك')} actions={report && report.totals.orders > 0 ? <button onClick={download}>{t('نزّل الملف (CSV)')}</button> : undefined}>
      {t('قيمة البضاعة بسعر وقت الطلب، للطلبات اللي اتسلمت، حسب يوم الطلب بتوقيت القاهرة. مش فاتورة ضريبية، ومش كشف فلوس وصلتك: ده في «كشف البضاعة».')}</PageHead>
    <section className="report">
      <label className="inline-check"><input type="checkbox" checked={sandbox} onChange={e => { setSandbox(e.target.checked); setReport(null); }} /> {t('اعرض الطلبات التجريبية بدل الحقيقية')}</label>
      <PeriodForm busy={busy} onShow={show} />
      <div className="status-area">{busy && <div className="progress" aria-hidden="true" />}{error && <p role="alert" className="portal-error">{t(error)}</p>}</div>
      {!report && !busy && !error && <Empty title={t('اختار الفترة واعرض المبيعات')} />}
      {report && (report.totals.orders === 0 ? <Empty title={t('مفيش طلبات اتسلمت في الفترة دي')}>{t('جرّب فترة أطول.')}</Empty> : <>
        <dl className="finance-balances">
          <div><dt>{t('الطلبات')}</dt><dd><bdi>{report.totals.orders}</bdi></dd></div>
          <div><dt>{t('القطع')}</dt><dd><bdi>{report.totals.units}</bdi></dd></div>
          <div><dt>{t('قيمة البضاعة')}</dt><dd><bdi>{money(report.totals.goodsPiasters)}</bdi></dd></div>
        </dl>
        <h2>{t('حسب المنتج')}</h2>
        <table><thead><tr><th scope="col">{t('المنتج')}</th><th scope="col">{t('الفرع')}</th><th scope="col">{t('الطلبات')}</th><th scope="col">{t('الكمية')}</th><th scope="col">{t('القيمة')}</th></tr></thead>
          <tbody>{report.products.map(p => <tr key={`${p.branchId}:${p.productId ?? p.name}`}><td>{p.name}</td><td>{report.branches.find(b => b.branchId === p.branchId)?.branch ?? ''}</td><td><bdi>{p.orders}</bdi></td><td><bdi>{p.units}</bdi></td><td><bdi>{money(p.goodsPiasters)}</bdi></td></tr>)}</tbody></table>
        {report.productsTruncated && <p className="small-note">{t('ظاهر أعلى 500 منتج بس. اختار فترة أقصر أو فرع واحد.')}</p>}
        <h2>{t('حسب اليوم')}</h2>
        <table><thead><tr><th scope="col">{t('اليوم')}</th><th scope="col">{t('الطلبات')}</th><th scope="col">{t('الكمية')}</th><th scope="col">{t('القيمة')}</th></tr></thead>
          <tbody>{report.days.map(d => <tr key={d.day}><td><bdi>{d.day}</bdi></td><td><bdi>{d.orders}</bdi></td><td><bdi>{d.units}</bdi></td><td><bdi>{money(d.goodsPiasters)}</bdi></td></tr>)}</tbody></table>
      </>)}
    </section></>;
}
export default function Page() {
  const t = useT(); return <SessionGate title={t('مبيعات الفروع')} roles={['MERCHANT']}>{(session, expired) => <Sales session={session} expired={expired} />}</SessionGate>; }
