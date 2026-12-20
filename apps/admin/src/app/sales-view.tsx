'use client';
import { msg } from '../l10n/text.mjs';
import { useI18n } from '../l10n/provider';
import { useEffect, useState } from 'react';
import { usePortalTask } from './portal-task';
import { noSection, parseSalesReport, presetRange, salesCsv, type SalesReport } from './sales-report.mjs';
import { Empty } from './ui';
import { type WebSession } from './web-session.mjs';
import { Select } from './select';

/** Saves text as a file in the browser. */
export function saveFile(text: string, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type })), link = document.createElement('a');
  link.href = url; link.download = name; link.click(); URL.revokeObjectURL(url);
}

type Preset = 'day' | 'week' | 'month' | 'lastMonth';
const presets: { value: Preset; label: string }[] = [{ value: 'day', label: msg('النهارده') }, { value: 'week', label: msg('آخر 7 أيام') }, { value: 'month', label: msg('الشهر ده') }, { value: 'lastMonth', label: msg('الشهر اللي فات') }];

/**
 * Sales by category, branch, product and day (F11.6), for a shop (`path` = merchant/sales-report) or for a region's staff
 * (admin/regions/:id/sales-report). Goods only; returns, refunds and (staff only) the delivery fees and commission apart.
 */
export default function SalesView({ session, expired, path, staff = false }: { session: WebSession; expired: () => void; path: string; staff?: boolean }) {
  const { t, money } = useI18n();
  const { busy, error, run } = usePortalTask(expired);
  const [report, setReport] = useState<SalesReport | null>(null), [sandbox, setSandbox] = useState(false);
  const [range, setRange] = useState(() => presetRange('week')), [branchId, setBranchId] = useState('');
  const [branches, setBranches] = useState<{ branchId: string; branch: string }[]>([]);
  const days = (Date.parse(range.to) - Date.parse(range.from)) / 86400000 + 1, valid = days >= 1 && days <= 92;
  const show = (from = range.from, to = range.to) => void run(async () => {
    setReport(null);
    const q = new URLSearchParams({ from, to }); if (sandbox) q.set('mode', 'SANDBOX'); if (branchId) q.set('branchId', branchId);
    const answer = parseSalesReport(await session.request(`${path}?${q}`));
    setReport(answer);
    if (!branchId) setBranches(answer.branches.map(b => ({ branchId: b.branchId, branch: b.branch })));
  });
  // The week shows at once (design v5); another period is one tap or two dates away.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { show(); }, []);
  const table = (head: string, rows: { key: string; name: string; orders: number; units: number; goodsPiasters: number }[]) => <div className="table-scroll fit" role="region" aria-label={head} tabIndex={0}><table><thead><tr><th scope="col">{head}</th><th scope="col">{t('الطلبات')}</th><th scope="col">{t('الكمية')}</th><th scope="col">{t('القيمة')}</th></tr></thead>
    <tbody>{rows.map(r => <tr key={r.key}><td>{r.name}</td><td><bdi>{r.orders}</bdi></td><td><bdi>{r.units}</bdi></td><td><bdi>{money(r.goodsPiasters)}</bdi></td></tr>)}</tbody></table></div>;
  return <section className="report">
    <div className="segments" role="group" aria-label={t('الفترة')}>
      {presets.map(p => <button key={p.value} type="button" aria-pressed={presetRange(p.value).from === range.from && presetRange(p.value).to === range.to} disabled={busy} onClick={() => { const r = presetRange(p.value); setRange(r); show(r.from, r.to); }}>{t(p.label)}</button>)}
    </div>
    <form className="portal-controls period-form" onSubmit={event => { event.preventDefault(); if (valid) show(); }}>
      <label>{t('من يوم')}<input type="date" required value={range.from} onChange={e => setRange({ ...range, from: e.target.value })} /></label>
      <label>{t('لحد يوم')}<input type="date" required value={range.to} onChange={e => setRange({ ...range, to: e.target.value })} /></label>
      {branches.length > 1 && <label>{t('الفرع')}<Select value={branchId} onChange={e => setBranchId(e.target.value)}><option value="">{t('كل الفروع')}</option>{branches.map(b => <option key={b.branchId} value={b.branchId}>{b.branch}</option>)}</Select></label>}
      <label className="inline-check"><input type="checkbox" checked={sandbox} onChange={e => { setSandbox(e.target.checked); setReport(null); }} /> {t('الطلبات التجريبية بدل الحقيقية')}</label>
      <button className="primary" disabled={busy || !valid}>{t('اعرض')}</button>
      {report && report.totals.orders + report.refunds.rows + report.returns.requested.cases > 0 && <button type="button" onClick={() => saveFile(salesCsv(report, t), `tayarak-sales-${report.from}-${report.to}.csv`, 'text/csv;charset=utf-8')}>{t('نزّل الملف (CSV)')}</button>}
      <p className={valid ? 'small-note' : 'portal-error'}>{valid ? t('اليومين داخلين في الحساب بتوقيت القاهرة، حسب يوم الطلب.') : t('اختار من يوم لـ 92 يوم، والبداية قبل النهاية.')}</p>
    </form>
    <div className="status-area">{busy && <div className="progress" aria-hidden="true" />}{error && <p role="alert" className="portal-error">{t(error)}</p>}</div>
    {!report && !busy && !error && <Empty title={t('اختار الفترة واعرض المبيعات')} />}
    {report && <>
      {report.totals.orders === 0 ? <Empty title={t('مفيش طلبات اتسلمت في الفترة دي')}>{t('جرّب فترة أطول.')}</Empty> : <>
        <section className="kpis" aria-label={t('أرقام الفترة')}>
          <article className="kpi"><span>{t('قيمة البضاعة')}</span><strong><bdi>{money(report.totals.goodsPiasters)}</bdi></strong></article>
          <article className="kpi"><span>{t('طلبات اتسلمت')}</span><strong><bdi>{report.totals.orders}</bdi></strong></article>
          <article className="kpi"><span>{t('القطع')}</span><strong><bdi>{report.totals.units}</bdi></strong></article>
          <article className="kpi" data-hot={report.returns.requested.cases > 0 || undefined}><span>{t('مرتجعات مستنية قرار')}</span><strong><bdi>{report.returns.requested.cases}</bdi></strong></article></section>
        <div className="two-tables"><div className="screen-part"><h2>{t('حسب المنتج')}</h2>
          {table(t('المنتج'), report.products.map(p => ({ ...p, key: `${p.branchId}:${p.productId ?? p.name}`, name: report.branches.length > 1 ? `${p.name} • ${report.branches.find(b => b.branchId === p.branchId)?.branch ?? ''}` : p.name })))}
          {report.productsTruncated && <p className="small-note">{t('ظاهر أعلى 500 منتج بس. اختار فترة أقصر أو فرع واحد.')}</p>}</div>
          <div className="screen-part"><h2>{t('حسب اليوم')}</h2>
          {table(t('اليوم'), report.days.map(d => ({ key: d.day, name: d.day, ...d })))}</div></div>
        <div className="two-tables"><div className="screen-part"><h2>{t('حسب القسم')}</h2>
          {table(t('القسم'), report.categories.map(c => ({ key: c.category, name: c.category || t(noSection), ...c })))}</div>
          <div className="screen-part"><h2>{t('حسب الفرع')}</h2>
          {table(t('الفرع'), report.branches.map(b => ({ key: b.branchId, name: b.branch, ...b })))}</div></div>
      </>}
      <h2>{t('المرتجعات والفلوس اللي رجعت')}</h2>
      <p className="hint">{t('منفصلة ومش مخصومة من المبيعات. المرتجعات اللي اتفتحت في الفترة، والفلوس اللي المحل رجّعها للمندوب في الفترة.')}</p>
      <dl className="finance-balances">
        <div><dt>{t('مستنية قرار')}</dt><dd><bdi>{report.returns.requested.cases}</bdi> • <bdi>{money(report.returns.requested.goodsPiasters)}</bdi></dd></div>
        <div><dt>{t('اتوافق عليها')}</dt><dd><bdi>{report.returns.approved.cases}</bdi> • <bdi>{money(report.returns.approved.goodsPiasters)}</bdi></dd></div>
        <div><dt>{t('رجعت للمحل')}</dt><dd><bdi>{report.returns.received.cases}</bdi> • <bdi>{money(report.returns.received.goodsPiasters)}</bdi></dd></div>
        <div><dt>{t('اترفضت')}</dt><dd><bdi>{report.returns.refused.cases}</bdi></dd></div>
        <div><dt>{t('فلوس رجّعها المحل للمندوب')}</dt><dd><bdi>{report.refunds.rows}</bdi> • <bdi>{money(report.refunds.refundedPiasters)}</bdi></dd></div>
      </dl>
      {staff && (report.delivery ? <>
        <h2>{t('رسوم التوصيل والعمولة')}</h2>
        <p className="hint">{t('للمنطقة كلها، على نفس الطلبات اللي اتسلمت، بالمبلغ اللي اتحدد وقت الطلب. الرسوم للمندوب والعمولة لطيارك: مش فلوس المحلات ومش داخلة في قيمة البضاعة.')}</p>
        <dl className="finance-balances">
          <div><dt>{t('طلبات اتسلمت')}</dt><dd><bdi>{report.delivery.orders}</bdi></dd></div>
          <div><dt>{t('رسوم التوصيل')}</dt><dd><bdi>{money(report.delivery.deliveryFeesPiasters)}</bdi></dd></div>
          <div><dt>{t('العمولة')}</dt><dd><bdi>{money(report.delivery.commissionPiasters)}</bdi></dd></div>
        </dl></> : <p className="hint">{t('رسوم التوصيل والعمولة بتظهر للمنطقة كلها بس: الطلب الواحد ممكن يكون من كذا محل.')}</p>)}
    </>}
  </section>;
}
