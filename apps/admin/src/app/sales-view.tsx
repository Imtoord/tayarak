'use client';
import { useState } from 'react';
import { usePortalTask } from './portal-task';
import { noSection, parseSalesReport, presetRange, salesCsv, type SalesReport } from './sales-report.mjs';
import { Empty } from './ui';
import { egp, type WebSession } from './web-session.mjs';

/** Saves text as a file in the browser. */
export function saveFile(text: string, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type })), link = document.createElement('a');
  link.href = url; link.download = name; link.click(); URL.revokeObjectURL(url);
}

type Preset = 'day' | 'week' | 'month' | 'lastMonth';
const presets: { value: Preset; label: string }[] = [{ value: 'day', label: 'النهارده' }, { value: 'week', label: 'آخر 7 أيام' }, { value: 'month', label: 'الشهر ده' }, { value: 'lastMonth', label: 'الشهر اللي فات' }];

/**
 * Sales by category, branch, product and day (F11.6), for a shop (`path` = merchant/sales-report) or for a region's staff
 * (admin/regions/:id/sales-report). Goods only; returns, refunds and (staff only) the delivery fees and commission apart.
 */
export default function SalesView({ session, expired, path, staff = false }: { session: WebSession; expired: () => void; path: string; staff?: boolean }) {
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
  const table = (head: string, rows: { key: string; name: string; orders: number; units: number; goodsPiasters: number }[]) => <table><thead><tr><th scope="col">{head}</th><th scope="col">الطلبات</th><th scope="col">الكمية</th><th scope="col">القيمة</th></tr></thead>
    <tbody>{rows.map(r => <tr key={r.key}><td>{r.name}</td><td><bdi>{r.orders}</bdi></td><td><bdi>{r.units}</bdi></td><td><bdi>{egp(r.goodsPiasters)}</bdi></td></tr>)}</tbody></table>;
  return <section className="report">
    <div className="portal-controls" role="group" aria-label="الفترة">
      {presets.map(p => <button key={p.value} type="button" disabled={busy} onClick={() => { const r = presetRange(p.value); setRange(r); show(r.from, r.to); }}>{p.label}</button>)}
    </div>
    <form className="portal-controls period-form" onSubmit={event => { event.preventDefault(); if (valid) show(); }}>
      <label>من يوم<input type="date" required value={range.from} onChange={e => setRange({ ...range, from: e.target.value })} /></label>
      <label>لحد يوم<input type="date" required value={range.to} onChange={e => setRange({ ...range, to: e.target.value })} /></label>
      {branches.length > 1 && <label>الفرع<select value={branchId} onChange={e => setBranchId(e.target.value)}><option value="">كل الفروع</option>{branches.map(b => <option key={b.branchId} value={b.branchId}>{b.branch}</option>)}</select></label>}
      <label className="inline-check"><input type="checkbox" checked={sandbox} onChange={e => { setSandbox(e.target.checked); setReport(null); }} /> الطلبات التجريبية بدل الحقيقية</label>
      <button className="primary" disabled={busy || !valid}>اعرض</button>
      {report && report.totals.orders + report.refunds.rows + report.returns.requested.cases > 0 && <button type="button" onClick={() => saveFile(salesCsv(report), `tayarak-sales-${report.from}-${report.to}.csv`, 'text/csv;charset=utf-8')}>نزّل الملف (CSV)</button>}
      <p className={valid ? 'small-note' : 'portal-error'}>{valid ? 'اليومين داخلين في الحساب بتوقيت القاهرة، حسب يوم الطلب.' : 'اختار من يوم لـ 92 يوم، والبداية قبل النهاية.'}</p>
    </form>
    <div className="status-area">{busy && <div className="progress" aria-hidden="true" />}{error && <p role="alert" className="portal-error">{error}</p>}</div>
    {!report && !busy && !error && <Empty title="اختار الفترة واعرض المبيعات" />}
    {report && <>
      {report.totals.orders === 0 ? <Empty title="مفيش طلبات اتسلمت في الفترة دي">جرّب فترة أطول.</Empty> : <>
        <dl className="finance-balances">
          <div><dt>الطلبات</dt><dd><bdi>{report.totals.orders}</bdi></dd></div>
          <div><dt>القطع</dt><dd><bdi>{report.totals.units}</bdi></dd></div>
          <div><dt>قيمة البضاعة</dt><dd><bdi>{egp(report.totals.goodsPiasters)}</bdi></dd></div>
        </dl>
        <h2>حسب القسم</h2>
        {table('القسم', report.categories.map(c => ({ key: c.category, name: c.category || noSection, ...c })))}
        <h2>حسب الفرع</h2>
        {table('الفرع', report.branches.map(b => ({ key: b.branchId, name: b.branch, ...b })))}
        <h2>حسب المنتج</h2>
        {table('المنتج', report.products.map(p => ({ ...p, key: `${p.branchId}:${p.productId ?? p.name}`, name: report.branches.length > 1 ? `${p.name} • ${report.branches.find(b => b.branchId === p.branchId)?.branch ?? ''}` : p.name })))}
        {report.productsTruncated && <p className="small-note">ظاهر أعلى 500 منتج بس. اختار فترة أقصر أو فرع واحد.</p>}
        <h2>حسب اليوم</h2>
        {table('اليوم', report.days.map(d => ({ key: d.day, name: d.day, ...d })))}
      </>}
      <h2>المرتجعات والفلوس اللي رجعت</h2>
      <p className="hint">منفصلة ومش مخصومة من المبيعات. المرتجعات اللي اتفتحت في الفترة، والفلوس اللي المحل رجّعها للمندوب في الفترة.</p>
      <dl className="finance-balances">
        <div><dt>مستنية قرار</dt><dd><bdi>{report.returns.requested.cases}</bdi> • <bdi>{egp(report.returns.requested.goodsPiasters)}</bdi></dd></div>
        <div><dt>اتوافق عليها</dt><dd><bdi>{report.returns.approved.cases}</bdi> • <bdi>{egp(report.returns.approved.goodsPiasters)}</bdi></dd></div>
        <div><dt>رجعت للمحل</dt><dd><bdi>{report.returns.received.cases}</bdi> • <bdi>{egp(report.returns.received.goodsPiasters)}</bdi></dd></div>
        <div><dt>اترفضت</dt><dd><bdi>{report.returns.refused.cases}</bdi></dd></div>
        <div><dt>فلوس رجّعها المحل للمندوب</dt><dd><bdi>{report.refunds.rows}</bdi> • <bdi>{egp(report.refunds.refundedPiasters)}</bdi></dd></div>
      </dl>
      {staff && (report.delivery ? <>
        <h2>رسوم التوصيل والعمولة</h2>
        <p className="hint">للمنطقة كلها، على نفس الطلبات اللي اتسلمت، بالمبلغ اللي اتحدد وقت الطلب. الرسوم للمندوب والعمولة لطيارك: مش فلوس المحلات ومش داخلة في قيمة البضاعة.</p>
        <dl className="finance-balances">
          <div><dt>طلبات اتسلمت</dt><dd><bdi>{report.delivery.orders}</bdi></dd></div>
          <div><dt>رسوم التوصيل</dt><dd><bdi>{egp(report.delivery.deliveryFeesPiasters)}</bdi></dd></div>
          <div><dt>العمولة</dt><dd><bdi>{egp(report.delivery.commissionPiasters)}</bdi></dd></div>
        </dl></> : <p className="hint">رسوم التوصيل والعمولة بتظهر للمنطقة كلها بس: الطلب الواحد ممكن يكون من كذا محل.</p>)}
    </>}
  </section>;
}
