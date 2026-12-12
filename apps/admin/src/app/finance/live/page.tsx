'use client';
import { fill, msg } from '../../../l10n/text.mjs';
import { useI18n, useT } from '../../../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import SessionGate from '../../session-gate';
import RegionScope from '../../region-scope';
import { ApiError, WebSession } from '../../web-session.mjs';
import { usePortalTask } from '../../portal-task';
import { AskForm, useAsk } from '../../inline-ask';
import { Badge, Empty, PageHead } from '../../ui';
import { ledgerCsv, ledgerKinds, type Ledger } from '../../live-ledger.mjs';
import { parseRiderStatement, riderStatementCsv, riderStatementFileName, riderStatementHtml, statementLines } from '../../rider-statement.mjs';
import { saveFile } from '../../sales-view';
import MoneyGapsPanel from '../../money-gaps-panel';
import { poundsToPiasters } from '../../money-gaps.mjs';

/**
 * Real cash-on-delivery commission (roadmap F3h, F3i). Every row is in the append-only cash ledger. A payment one staff
 * member records is confirmed by another; a wrong row is cancelled by a reversal one asks for and another approves.
 */
type Payment = { id: string; riderId: string; amountPiasters: number; evidenceReference: string | null; actorId: string; recordedAt: string };
type Reversal = { id: string; reason: string; requestedById: string; createdAt: string; entry: { id: string; kind: string; amountPiasters: number; riderId: string; orderId: string | null } };
type Queue = { reversals: Reversal[]; unconfirmedCommissionPayments: Payment[] };
type Row = { id: string; kind: string; amountPiasters: number; orderId: string | null; reversalOfId: string | null; evidenceReference: string | null; recordedAt: string; acknowledgement: { answer: string } | null };
type Statement = { riderId: string; period?: 'WEEK' | 'MONTH'; periodStart: string; periodEnd: string; rows: Row[]; totals?: Record<string, number>; week?: Record<string, number>; position: Record<string, number> };
const kinds: Record<string, string> = { MERCHANT_GOODS_PAYMENT: msg('دفع للمحل'), MERCHANT_GOODS_REFUND: msg('المحل رجّع فلوس'), CUSTOMER_GOODS_COLLECTION: msg('تحصيل بضاعة من العميل'), CUSTOMER_FEE_COLLECTION: msg('تحصيل رسوم توصيل'), RIDER_COMMISSION_ACCRUAL: msg('عمولة مستحقة'), RIDER_COMMISSION_PAYMENT: msg('دفع عمولة'), REVERSAL: msg('إلغاء قيد'), ANYTHING_GOODS_PURCHASE: msg('شراء «اطلب أي حاجة»'), ANYTHING_GOODS_COLLECTION: msg('تحصيل فاتورة «اطلب أي حاجة»'),
  RIDER_FAULT_CHARGE: msg('غرامة خطأ المندوب (رسوم توصيل)'), RIDER_CHARGE_PAYMENT: msg('دفع غرامة'), ANYTHING_REFUSAL_REIMBURSEMENT: msg('المنصة رجّعت فلوس مشتريات مرفوضة') };
const positions: [string, string][] = [['net_cash_piasters', msg('صافي الكاش مع المندوب')], ['commission_outstanding_piasters', msg('عمولة لسه مستحقة')], ['goods_paid_to_shops_piasters', msg('دفعه للمحلات')], ['goods_collected_piasters', msg('حصّله بضاعة')], ['fees_collected_piasters', msg('حصّله رسوم توصيل')],
  ['charges_outstanding_piasters', msg('غرامات لسه على المندوب')], ['refusals_reimbursed_piasters', msg('المنصة رجّعتله مشتريات مرفوضة')]];

type Report = { from: string; to: string; totals: Record<string, number>; days: { day: string; kind: string; piasters: number; rows: number }[] };
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });

/** Period totals from the ledger, and the accountant's CSV of every row. Nothing here changes money. */
function PeriodReport({ session, run, busy, regionId }: { session: WebSession; run: (task: () => Promise<void>) => Promise<void>; busy: boolean; regionId: string }) {
  const { t, money } = useI18n();
  const [from, setFrom] = useState(today), [to, setTo] = useState(today), [report, setReport] = useState<Report | null>(null), [note, setNote] = useState('');
  const q = `?from=${from}&to=${to}`, base = `live/regions/${encodeURIComponent(regionId)}`;
  const download = () => run(async () => {
    const ledger = await session.request<Ledger>(`${base}/ledger${q}`);
    const url = URL.createObjectURL(new Blob([ledgerCsv(ledger)], { type: 'text/csv;charset=utf-8' })), link = document.createElement('a');
    link.href = url; link.download = `tayarak-ledger-${ledger.from}-${ledger.to}.csv`; link.click(); URL.revokeObjectURL(url);
    setNote(ledger.truncated ? msg('الملف فيه أول 5000 سطر بس. قسّم الفترة.') : fill('اتنزل {length} سطر. التنزيل اتسجل في سجل التعديلات.', { length: ledger.rows.length }));
  });
  return <section className="stops-card"><h2>{t('تقرير الفترة وملف المحاسب')}</h2>
    <div className="portal-controls"><label>{t('من')}<input type="date" value={from} onChange={e => setFrom(e.target.value)} /></label><label>{t('لحد')}<input type="date" value={to} onChange={e => setTo(e.target.value)} /></label>
      <button disabled={busy || !from || !to} onClick={() => void run(async () => setReport(await session.request<Report>(`${base}/report${q}`)))}>{t('اعرض التقرير')}</button>
      <button disabled={busy || !from || !to} onClick={() => void download()}>{t('نزّل ملف المحاسب (CSV)')}</button></div>
    {note && <p className="hint">{t(note)}</p>}
    {report && <><dl className="finance-balances">{Object.entries(ledgerKinds).filter(([k]) => k !== 'REVERSAL').map(([k, label]) => <div key={k}><dt>{t(label)}</dt><dd><bdi>{money(report.totals[k] ?? 0)}</bdi></dd></div>)}
      <div><dt>{t('عمولة اتدفعت واتأكدت')}</dt><dd><bdi>{money(report.totals.commissionPaidConfirmedPiasters ?? 0)}</bdi></dd></div></dl>
      <p className="hint">{t('فلوس البضاعة بتعدّي من المندوب للمحل ومش دخل لطيارك. رسوم التوصيل للمندوب. دخل طيارك هو العمولة بس. القيود الملغية مش محسوبة.')}</p></>}
  </section>;
}

function LiveFinance({ session, expired, regionId }: { session: WebSession; expired: () => void; regionId: string }) {
  const { t, money, date } = useI18n();
  const cairo = (at: string) => date(at, 'shortDateTime');
  const { busy, error, run } = usePortalTask(expired);
  const [queue, setQueue] = useState<Queue | null>(null), [off, setOff] = useState(false);
  // 1.0.0 re-test: disputes and reversal reasons are asked on the page, not in the browser's prompt().
  const asking = useAsk();
  const [rider, setRider] = useState(''), [weekOf, setWeekOf] = useState(''), [monthOf, setMonthOf] = useState(''), [statement, setStatement] = useState<Statement | null>(null);
  const [amount, setAmount] = useState(''), [evidence, setEvidence] = useState('');
  const [charge, setCharge] = useState(''), [chargeEvidence, setChargeEvidence] = useState('');
  const load = useCallback(async () => {
    try { setQueue(await session.request<Queue>(`live/regions/${encodeURIComponent(regionId)}/finance-queue`)); }
    catch (e) { if (e instanceof ApiError && e.status === 503) { setOff(true); return; } throw e; }
  }, [session, regionId]);
  useEffect(() => { void run(load); }, [run, load]);
  const post = (path: string, body: object) => run(async () => { await session.request(`live/${path}`, { method: 'POST', key: crypto.randomUUID(), body }); await load(); if (statement) await openStatement(); });
  const openStatement = async () => setStatement(await session.request<Statement>(`live/riders/${encodeURIComponent(rider.trim())}/statement${monthOf ? `?monthOf=${monthOf}` : weekOf ? `?weekOf=${weekOf}` : ''}`));
  const file = (() => { try { return statement ? parseRiderStatement(statement) : null; } catch { return null; } })();
  if (off) return <Empty title={t('الطلبات الحقيقية مش مفتوحة في المنطقة دي')}>{t('المنطقة لازم تكون في LIVE_COD_REGIONS، وقواعد الفلوس كلها متحددة.')}</Empty>;
  return <>
    {error && <p role="alert" className="portal-error">{t(error)}</p>}
    <section className="stops-card"><h2>{t('دفعات عمولة مستنية تأكيد تاني')}</h2>
      {!queue?.unconfirmedCommissionPayments.length && <p>{t('مفيش.')}</p>}
      {queue?.unconfirmedCommissionPayments.map(p => <article key={p.id} className="finance-journal"><p>{t('مندوب')} <code>{p.riderId}</code> • <bdi>{money(p.amountPiasters)}</bdi> • {p.evidenceReference} • {cairo(p.recordedAt)}</p>
        <div className="actions"><button className="primary" disabled={busy} onClick={() => void post(`ledger/${p.id}/answer`, { answer: 'CONFIRMED' })}>{t('الفلوس وصلت فعلًا')}</button>
        <button disabled={busy} onClick={() => asking.open({ id: `commission-${p.id}`, field: 'note', danger: true, label: t('إيه المشكلة؟'), submit: t('تسجيل الاعتراض'), send: note => void post(`ledger/${p.id}/answer`, { answer: 'DISPUTED', note }) })}>{t('مش مظبوط')}</button></div>
        <AskForm asking={asking} id={`commission-${p.id}`} busy={busy} />
        <p className="hint">{t('اللي سجّل الدفعة مينفعش يأكدها.')}</p></article>)}
    </section>
    <section className="stops-card"><h2>{t('طلبات إلغاء قيود')}</h2>
      {!queue?.reversals.length && <p>{t('مفيش.')}</p>}
      {queue?.reversals.map(r => <article key={r.id} className="finance-journal"><p>{t(kinds[r.entry.kind] ?? r.entry.kind)} • <bdi>{money(r.entry.amountPiasters)}</bdi> • {t('السبب: {reason}', { reason: r.reason })}</p>
        <div className="actions"><button className="primary" disabled={busy} onClick={() => void post(`reversal-requests/${r.id}/decision`, { approve: true })}>{t('موافق على الإلغاء')}</button>
        <button disabled={busy} onClick={() => void post(`reversal-requests/${r.id}/decision`, { approve: false })}>{t('رفض')}</button></div>
        <p className="hint">{t('شخص تاني غير اللي طلب هو اللي يقرر.')}</p></article>)}
    </section>
    <MoneyGapsPanel session={session} run={run} busy={busy} regionId={regionId} />
    <PeriodReport session={session} run={run} busy={busy} regionId={regionId} />
    <section className="stops-card"><h2>{t('كشف حساب مندوب')}</h2>
      <div className="portal-controls"><label>{t('رقم المندوب')}<input value={rider} onChange={e => setRider(e.target.value)} dir="ltr" /></label><label>{t('أسبوع يوم')}<input type="date" value={weekOf} onChange={e => { setWeekOf(e.target.value); setMonthOf(''); }} /></label><label>{t('أو شهر')}<input type="month" value={monthOf} onChange={e => { setMonthOf(e.target.value); setWeekOf(''); }} /></label>
        <button disabled={busy || !rider.trim()} onClick={() => void run(openStatement)}>{t('اعرض الكشف')}</button></div>
      {statement && <>
        <p>{t('{period}: من {from} لـ {to} (توقيت القاهرة)', { period: statement.period === 'MONTH' ? msg('كشف الشهر') : msg('كشف الأسبوع'), from: cairo(statement.periodStart), to: cairo(statement.periodEnd) })}</p>
        {file && <><dl className="finance-balances">{[...statementLines(file).slice(0, 8), ...statementLines(file).slice(10, 13)].map(([label, value]) => <div key={label}><dt>{t(label)}</dt><dd><bdi>{t(value)}</bdi></dd></div>)}</dl>
          <div className="portal-controls">
            <button onClick={() => saveFile(riderStatementCsv(file), riderStatementFileName(file, 'csv'), 'text/csv;charset=utf-8')}>{t('نزّل الكشف (CSV)')}</button>
            <button onClick={() => saveFile(riderStatementHtml(file), riderStatementFileName(file, 'html'), 'text/html;charset=utf-8')}>{t('نزّل نسخة للطباعة')}</button></div>
          <p className="hint">{t('الملخص من غير القيود الملغية، بالجنيه. نفس الأرقام اللي المندوب شايفها في التطبيق.')}</p></>}
        <dl className="finance-balances">{positions.map(([k, label]) => <div key={k}><dt>{t(label)}</dt><dd><bdi>{money(statement.position[k] ?? 0)}</bdi></dd></div>)}</dl>
        <ul>{statement.rows.map(row => <li key={row.id}><span>{t(kinds[row.kind] ?? row.kind)}{row.acknowledgement ? <> <Badge tone={row.acknowledgement.answer === 'CONFIRMED' ? 'success' : 'danger'}>{row.acknowledgement.answer === 'CONFIRMED' ? t('متأكد') : t('معترض عليه')}</Badge></> : null} • {cairo(row.recordedAt)}</span><bdi>{money(row.amountPiasters)}</bdi>
          {row.kind !== 'REVERSAL' && <button disabled={busy} onClick={() => asking.open({ id: `reverse-${row.id}`, field: 'note', label: t('ليه القيد ده غلط؟ شخص تاني لازم يوافق.'), submit: t('اطلب إلغاء'), send: reason => void post(`ledger/${row.id}/reversal-requests`, { reason }) })}>{t('اطلب إلغاء')}</button>}
            <AskForm asking={asking} id={`reverse-${row.id}`} busy={busy} /></li>)}</ul>
        <h3>{t('سجّل دفعة عمولة من المندوب')}</h3>
        <div className="portal-controls"><label>{t('المبلغ بالجنيه')}<input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} dir="ltr" /></label><label>{t('رقم الإيصال أو المرجع')}<input value={evidence} onChange={e => setEvidence(e.target.value)} /></label>
          <button className="primary" disabled={busy || !(Number(amount) > 0) || !evidence.trim()} onClick={() => void post(`riders/${encodeURIComponent(statement.riderId)}/commission-payments`, { amountPiasters: Math.round(Number(amount) * 100), evidenceReference: evidence.trim() })}>{t('سجّل الدفعة')}</button></div>
        {(statement.position.charges_outstanding_piasters ?? 0) > 0 && <><h3>{t('سجّل دفعة غرامة من المندوب')}</h3>
          <p className="hint">{t('منفصلة عن العمولة. موظف تاني يأكدها.')}</p>
          <div className="portal-controls"><label>{t('المبلغ بالجنيه')}<input inputMode="decimal" value={charge} onChange={e => setCharge(e.target.value)} dir="ltr" /></label><label>{t('رقم الإيصال أو المرجع')}<input value={chargeEvidence} onChange={e => setChargeEvidence(e.target.value)} /></label>
            <button className="primary" disabled={busy || poundsToPiasters(charge) === null || !chargeEvidence.trim()} onClick={() => void post(`riders/${encodeURIComponent(statement.riderId)}/charge-payments`, { amountPiasters: poundsToPiasters(charge), evidenceReference: chargeEvidence.trim() })}>{t('سجّل دفعة الغرامة')}</button></div></>}
      </>}
    </section>
  </>;
}

export default function Page() {
  const t = useT();
  return <SessionGate title={t('عمولات الطلبات الحقيقية')} roles={['FINANCE', 'ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <>
    <PageHead title={t('عمولات الطلبات الحقيقية')}>{t('كل حركة فلوس سطر واحد مايتعدلش ولا يتمسح. التصحيح بإلغاء القيد بموافقة شخصين، وبعده تسجيل جديد.')}</PageHead>
    <RegionScope session={session} expired={expired}>{regionId => <LiveFinance session={session} expired={expired} regionId={regionId} />}</RegionScope>
  </>}</SessionGate>;
}
