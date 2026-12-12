'use client';
import { useCallback, useEffect, useState } from 'react';
import SessionGate from '../../session-gate';
import RegionScope from '../../region-scope';
import { ApiError, egp, WebSession } from '../../web-session.mjs';
import { usePortalTask } from '../../portal-task';
import { Badge, Empty, PageHead } from '../../ui';
import { ledgerCsv, ledgerKinds, type Ledger } from '../../live-ledger.mjs';
import { parseRiderStatement, riderStatementCsv, riderStatementHtml, statementLines } from '../../rider-statement.mjs';
import { saveFile } from '../../sales-view';

/**
 * Real cash-on-delivery commission (roadmap F3h, F3i). Every row is in the append-only cash ledger. A payment one staff
 * member records is confirmed by another; a wrong row is cancelled by a reversal one asks for and another approves.
 */
type Payment = { id: string; riderId: string; amountPiasters: number; evidenceReference: string | null; actorId: string; recordedAt: string };
type Reversal = { id: string; reason: string; requestedById: string; createdAt: string; entry: { id: string; kind: string; amountPiasters: number; riderId: string; orderId: string | null } };
type Queue = { reversals: Reversal[]; unconfirmedCommissionPayments: Payment[] };
type Row = { id: string; kind: string; amountPiasters: number; orderId: string | null; reversalOfId: string | null; evidenceReference: string | null; recordedAt: string; acknowledgement: { answer: string } | null };
type Statement = { riderId: string; period?: 'WEEK' | 'MONTH'; periodStart: string; periodEnd: string; rows: Row[]; totals?: Record<string, number>; week?: Record<string, number>; position: Record<string, number> };
const kinds: Record<string, string> = { MERCHANT_GOODS_PAYMENT: 'دفع للمحل', MERCHANT_GOODS_REFUND: 'المحل رجّع فلوس', CUSTOMER_GOODS_COLLECTION: 'تحصيل بضاعة من العميل', CUSTOMER_FEE_COLLECTION: 'تحصيل رسوم توصيل', RIDER_COMMISSION_ACCRUAL: 'عمولة مستحقة', RIDER_COMMISSION_PAYMENT: 'دفع عمولة', REVERSAL: 'إلغاء قيد', ANYTHING_GOODS_PURCHASE: 'شراء «اطلب أي حاجة»', ANYTHING_GOODS_COLLECTION: 'تحصيل فاتورة «اطلب أي حاجة»' };
const cairo = (at: string) => new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', dateStyle: 'short', timeStyle: 'short' }).format(new Date(at));
const positions: [string, string][] = [['net_cash_piasters', 'صافي الكاش مع المندوب'], ['commission_outstanding_piasters', 'عمولة لسه مستحقة'], ['goods_paid_to_shops_piasters', 'دفعه للمحلات'], ['goods_collected_piasters', 'حصّله بضاعة'], ['fees_collected_piasters', 'حصّله رسوم توصيل']];

type Report = { from: string; to: string; totals: Record<string, number>; days: { day: string; kind: string; piasters: number; rows: number }[] };
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });

/** Period totals from the ledger, and the accountant's CSV of every row. Nothing here changes money. */
function PeriodReport({ session, run, busy, regionId }: { session: WebSession; run: (task: () => Promise<void>) => Promise<void>; busy: boolean; regionId: string }) {
  const [from, setFrom] = useState(today), [to, setTo] = useState(today), [report, setReport] = useState<Report | null>(null), [note, setNote] = useState('');
  const q = `?from=${from}&to=${to}`, base = `live/regions/${encodeURIComponent(regionId)}`;
  const download = () => run(async () => {
    const ledger = await session.request<Ledger>(`${base}/ledger${q}`);
    const url = URL.createObjectURL(new Blob([ledgerCsv(ledger)], { type: 'text/csv;charset=utf-8' })), link = document.createElement('a');
    link.href = url; link.download = `tayarak-ledger-${ledger.from}-${ledger.to}.csv`; link.click(); URL.revokeObjectURL(url);
    setNote(ledger.truncated ? 'الملف فيه أول 5000 سطر بس. قسّم الفترة.' : `اتنزل ${ledger.rows.length} سطر. التنزيل اتسجل في سجل التعديلات.`);
  });
  return <section className="stops-card"><h2>تقرير الفترة وملف المحاسب</h2>
    <div className="portal-controls"><label>من<input type="date" value={from} onChange={e => setFrom(e.target.value)} /></label><label>لحد<input type="date" value={to} onChange={e => setTo(e.target.value)} /></label>
      <button disabled={busy || !from || !to} onClick={() => void run(async () => setReport(await session.request<Report>(`${base}/report${q}`)))}>اعرض التقرير</button>
      <button disabled={busy || !from || !to} onClick={() => void download()}>نزّل ملف المحاسب (CSV)</button></div>
    {note && <p className="hint">{note}</p>}
    {report && <><dl className="finance-balances">{Object.entries(ledgerKinds).filter(([k]) => k !== 'REVERSAL').map(([k, label]) => <div key={k}><dt>{label}</dt><dd><bdi>{egp(report.totals[k] ?? 0)}</bdi></dd></div>)}
      <div><dt>عمولة اتدفعت واتأكدت</dt><dd><bdi>{egp(report.totals.commissionPaidConfirmedPiasters ?? 0)}</bdi></dd></div></dl>
      <p className="hint">فلوس البضاعة بتعدّي من المندوب للمحل ومش دخل لطيارك. رسوم التوصيل للمندوب. دخل طيارك هو العمولة بس. القيود الملغية مش محسوبة.</p></>}
  </section>;
}

function LiveFinance({ session, expired, regionId }: { session: WebSession; expired: () => void; regionId: string }) {
  const { busy, error, run } = usePortalTask(expired);
  const [queue, setQueue] = useState<Queue | null>(null), [off, setOff] = useState(false);
  const [rider, setRider] = useState(''), [weekOf, setWeekOf] = useState(''), [monthOf, setMonthOf] = useState(''), [statement, setStatement] = useState<Statement | null>(null);
  const [amount, setAmount] = useState(''), [evidence, setEvidence] = useState('');
  const load = useCallback(async () => {
    try { setQueue(await session.request<Queue>(`live/regions/${encodeURIComponent(regionId)}/finance-queue`)); }
    catch (e) { if (e instanceof ApiError && e.status === 503) { setOff(true); return; } throw e; }
  }, [session, regionId]);
  useEffect(() => { void run(load); }, [run, load]);
  const post = (path: string, body: object) => run(async () => { await session.request(`live/${path}`, { method: 'POST', key: crypto.randomUUID(), body }); await load(); if (statement) await openStatement(); });
  const openStatement = async () => setStatement(await session.request<Statement>(`live/riders/${encodeURIComponent(rider.trim())}/statement${monthOf ? `?monthOf=${monthOf}` : weekOf ? `?weekOf=${weekOf}` : ''}`));
  const file = (() => { try { return statement ? parseRiderStatement(statement) : null; } catch { return null; } })();
  if (off) return <Empty title="الطلبات الحقيقية مش مفتوحة في المنطقة دي">المنطقة لازم تكون في LIVE_COD_REGIONS، وقواعد الفلوس كلها متحددة.</Empty>;
  return <>
    {error && <p role="alert" className="portal-error">{error}</p>}
    <section className="stops-card"><h2>دفعات عمولة مستنية تأكيد تاني</h2>
      {!queue?.unconfirmedCommissionPayments.length && <p>مفيش.</p>}
      {queue?.unconfirmedCommissionPayments.map(p => <article key={p.id} className="finance-journal"><p>مندوب <code>{p.riderId}</code> • <bdi>{egp(p.amountPiasters)}</bdi> • {p.evidenceReference} • {cairo(p.recordedAt)}</p>
        <div className="actions"><button className="primary" disabled={busy} onClick={() => void post(`ledger/${p.id}/answer`, { answer: 'CONFIRMED' })}>الفلوس وصلت فعلًا</button>
        <button disabled={busy} onClick={() => { const note = window.prompt('إيه المشكلة؟'); if (note) void post(`ledger/${p.id}/answer`, { answer: 'DISPUTED', note }); }}>مش مظبوط</button></div>
        <p className="hint">اللي سجّل الدفعة مينفعش يأكدها.</p></article>)}
    </section>
    <section className="stops-card"><h2>طلبات إلغاء قيود</h2>
      {!queue?.reversals.length && <p>مفيش.</p>}
      {queue?.reversals.map(r => <article key={r.id} className="finance-journal"><p>{kinds[r.entry.kind] ?? r.entry.kind} • <bdi>{egp(r.entry.amountPiasters)}</bdi> • السبب: {r.reason}</p>
        <div className="actions"><button className="primary" disabled={busy} onClick={() => void post(`reversal-requests/${r.id}/decision`, { approve: true })}>موافق على الإلغاء</button>
        <button disabled={busy} onClick={() => void post(`reversal-requests/${r.id}/decision`, { approve: false })}>رفض</button></div>
        <p className="hint">شخص تاني غير اللي طلب هو اللي يقرر.</p></article>)}
    </section>
    <PeriodReport session={session} run={run} busy={busy} regionId={regionId} />
    <section className="stops-card"><h2>كشف حساب مندوب</h2>
      <div className="portal-controls"><label>رقم المندوب<input value={rider} onChange={e => setRider(e.target.value)} dir="ltr" /></label><label>أسبوع يوم<input type="date" value={weekOf} onChange={e => { setWeekOf(e.target.value); setMonthOf(''); }} /></label><label>أو شهر<input type="month" value={monthOf} onChange={e => { setMonthOf(e.target.value); setWeekOf(''); }} /></label>
        <button disabled={busy || !rider.trim()} onClick={() => void run(openStatement)}>اعرض الكشف</button></div>
      {statement && <>
        <p>{statement.period === 'MONTH' ? 'كشف الشهر' : 'كشف الأسبوع'}: من {cairo(statement.periodStart)} لـ {cairo(statement.periodEnd)} (توقيت القاهرة)</p>
        {file && <><dl className="finance-balances">{statementLines(file).slice(0, 8).map(([label, value]) => <div key={label}><dt>{label}</dt><dd><bdi>{value}</bdi></dd></div>)}</dl>
          <div className="portal-controls">
            <button onClick={() => saveFile(riderStatementCsv(file), `tayarak-rider-statement-${file.periodStart.slice(0, 10)}.csv`, 'text/csv;charset=utf-8')}>نزّل الكشف (CSV)</button>
            <button onClick={() => saveFile(riderStatementHtml(file), `tayarak-rider-statement-${file.periodStart.slice(0, 10)}.html`, 'text/html;charset=utf-8')}>نزّل نسخة للطباعة</button></div>
          <p className="hint">الملخص من غير القيود الملغية، بالجنيه. نفس الأرقام اللي المندوب شايفها في التطبيق.</p></>}
        <dl className="finance-balances">{positions.map(([k, label]) => <div key={k}><dt>{label}</dt><dd><bdi>{egp(statement.position[k] ?? 0)}</bdi></dd></div>)}</dl>
        <ul>{statement.rows.map(row => <li key={row.id}><span>{kinds[row.kind] ?? row.kind}{row.acknowledgement ? <> <Badge tone={row.acknowledgement.answer === 'CONFIRMED' ? 'success' : 'danger'}>{row.acknowledgement.answer === 'CONFIRMED' ? 'متأكد' : 'معترض عليه'}</Badge></> : null} • {cairo(row.recordedAt)}</span><bdi>{egp(row.amountPiasters)}</bdi>
          {row.kind !== 'REVERSAL' && <button disabled={busy} onClick={() => { const reason = window.prompt('ليه القيد ده غلط؟ شخص تاني لازم يوافق.'); if (reason) void post(`ledger/${row.id}/reversal-requests`, { reason }); }}>اطلب إلغاء</button>}</li>)}</ul>
        <h3>سجّل دفعة عمولة من المندوب</h3>
        <div className="portal-controls"><label>المبلغ بالجنيه<input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} dir="ltr" /></label><label>رقم الإيصال أو المرجع<input value={evidence} onChange={e => setEvidence(e.target.value)} /></label>
          <button className="primary" disabled={busy || !(Number(amount) > 0) || !evidence.trim()} onClick={() => void post(`riders/${encodeURIComponent(statement.riderId)}/commission-payments`, { amountPiasters: Math.round(Number(amount) * 100), evidenceReference: evidence.trim() })}>سجّل الدفعة</button></div>
      </>}
    </section>
  </>;
}

export default function Page() {
  return <SessionGate title="عمولات الطلبات الحقيقية" roles={['FINANCE', 'ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <>
    <PageHead title="عمولات الطلبات الحقيقية">كل حركة فلوس سطر واحد مايتعدلش ولا يتمسح. التصحيح بإلغاء القيد بموافقة شخصين، وبعده تسجيل جديد.</PageHead>
    <RegionScope session={session} expired={expired}>{regionId => <LiveFinance session={session} expired={expired} regionId={regionId} />}</RegionScope>
  </>}</SessionGate>;
}
