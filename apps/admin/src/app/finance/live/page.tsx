'use client';
import { fill, msg } from '../../../l10n/text.mjs';
import { useI18n, useT } from '../../../l10n/provider';
import { useCallback, useEffect, useRef, useState } from 'react';
import SessionGate from '../../session-gate';
import RegionScope from '../../region-scope';
import { ApiError, WebSession } from '../../web-session.mjs';
import { readRiders } from '../../management.mjs';
import { usePortalTask } from '../../portal-task';
import { AskForm, useAsk } from '../../inline-ask';
import { Badge, Empty, PageHead, Refresh, Segments, Skeleton } from '../../ui';
import { Select } from '../../select';
import { ledgerCsv, ledgerKinds, type Ledger } from '../../live-ledger.mjs';
import { parseRiderStatement, riderStatementCsv, riderStatementFileName, riderStatementHtml, statementLines } from '../../rider-statement.mjs';
import { saveFile } from '../../sales-view';
import MoneyGapsPanel from '../../money-gaps-panel';
import { periodRule, validPeriod } from '../../period-form';
import { beforeReversal, poundsToPiasters } from '../../money-gaps.mjs';
import { refundReversal } from '../../live-return-rules.mjs';
import { orderCode } from '../../payments.mjs';

/**
 * Real cash-on-delivery commission (roadmap F3h, F3i). Every row is in the append-only cash ledger. A payment one staff
 * member records is confirmed by another; a wrong row is cancelled by a reversal one asks for and another approves.
 */
type Payment = { id: string; riderId: string; amountPiasters: number; evidenceReference: string | null; actorId: string; recordedAt: string };
/** RECORD_AGAIN: the row is already cancelled, and approving writes it once more. An older API sends no action, only cancellations. */
type Reversal = { id: string; action?: 'REVERSE' | 'RECORD_AGAIN'; reason: string; requestedById: string; createdAt: string; entry: { id: string; kind: string; amountPiasters: number; riderId: string; orderId: string | null } };
type Disputed = { refundEntryId: string; kind: string; amountPiasters: number; orderId?: string | null; anythingOrderId?: string | null; recordedAt: string };
type Queue = { reversals: Reversal[]; unconfirmedCommissionPayments: Payment[]; disputedRefunds?: Disputed[] };
type Row = { id: string; kind: string; amountPiasters: number; orderId: string | null; reversalOfId: string | null; evidenceReference: string | null; recordedAt: string; acknowledgement: { answer: string } | null; reversedBy?: { id: string } | null; canRecordAgain?: boolean };
type Statement = { riderId: string; period?: 'WEEK' | 'MONTH'; periodStart: string; periodEnd: string; rows: Row[]; totals?: Record<string, number>; week?: Record<string, number>; position: Record<string, number> };
const kinds: Record<string, string> = { MERCHANT_GOODS_PAYMENT: msg('دفع للمحل'), MERCHANT_GOODS_REFUND: msg('المحل رجّع فلوس'), CUSTOMER_GOODS_COLLECTION: msg('تحصيل بضاعة من العميل'), CUSTOMER_FEE_COLLECTION: msg('تحصيل رسوم توصيل'), RIDER_COMMISSION_ACCRUAL: msg('عمولة مستحقة'), RIDER_COMMISSION_PAYMENT: msg('دفع عمولة'), REVERSAL: msg('إلغاء قيد'), ANYTHING_GOODS_PURCHASE: msg('شراء «اطلب أي حاجة»'), ANYTHING_GOODS_COLLECTION: msg('تحصيل فاتورة «اطلب أي حاجة»'),
  RIDER_FAULT_CHARGE: msg('غرامة خطأ المندوب (رسوم توصيل)'), RIDER_CHARGE_PAYMENT: msg('دفع غرامة'), ANYTHING_REFUSAL_REIMBURSEMENT: msg('المنصة رجّعت فلوس مشتريات مرفوضة'),
  SHOP_CUSTOMER_REFUND: msg('المحل رجّع فلوس بضاعة مرتجعة للعميل'), CUSTOMER_FEE_REFUND: msg('المنصة رجّعت رسوم التوصيل للعميل') };
const positions: [string, string][] = [['net_cash_piasters', msg('صافي الكاش مع المندوب')], ['commission_outstanding_piasters', msg('عمولة لسه مستحقة')], ['goods_paid_to_shops_piasters', msg('دفعه للمحلات')], ['goods_collected_piasters', msg('حصّله بضاعة')], ['fees_collected_piasters', msg('حصّله رسوم توصيل')],
  ['charges_outstanding_piasters', msg('غرامات لسه على المندوب')], ['refusals_reimbursed_piasters', msg('المنصة رجّعتله مشتريات مرفوضة')]];

type Report = { from: string; to: string; totals: Record<string, number>; days: { day: string; kind: string; piasters: number; rows: number }[] };
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });

/** Period totals from the ledger, and the accountant's CSV of every row. Nothing here changes money. */
function PeriodReport({ session, run, busy, regionId }: { session: WebSession; run: (task: () => Promise<void>) => Promise<void>; busy: boolean; regionId: string }) {
  const { t, money } = useI18n();
  const [from, setFrom] = useState(today), [to, setTo] = useState(today), [report, setReport] = useState<Report | null>(null), [note, setNote] = useState('');
  const q = `?from=${from}&to=${to}`, base = `live/regions/${encodeURIComponent(regionId)}`, valid = validPeriod(from, to), help = valid ? undefined : 'report-period-help';
  const download = () => run(async () => {
    const ledger = await session.request<Ledger>(`${base}/ledger${q}`);
    const url = URL.createObjectURL(new Blob([ledgerCsv(ledger)], { type: 'text/csv;charset=utf-8' })), link = document.createElement('a');
    link.href = url; link.download = `tayarak-ledger-${ledger.from}-${ledger.to}.csv`; link.click(); URL.revokeObjectURL(url);
    setNote(ledger.truncated ? msg('الملف فيه أول 5000 سطر بس. قسّم الفترة.') : fill('اتنزل {length} سطر. التنزيل اتسجل في سجل التعديلات.', { length: ledger.rows.length }));
  });
  return <section className="stops-card"><h2>{t('تقرير الفترة وملف المحاسب')}</h2>
    <div className="field-pair"><label>{t('من')}<input type="date" value={from} aria-describedby={help} onChange={e => setFrom(e.target.value)} /></label><label>{t('لحد')}<input type="date" value={to} aria-describedby={help} onChange={e => setTo(e.target.value)} /></label></div>
    {!valid && <p id={help} className="portal-error">{t(periodRule)}</p>}
    <div className="button-row">
      <button className="primary" disabled={busy || !valid} onClick={() => void run(async () => setReport(await session.request<Report>(`${base}/report${q}`)))}>{t('اعرض التقرير')}</button>
      <button disabled={busy || !valid} onClick={() => void download()}>{t('نزّل ملف المحاسب (CSV)')}</button></div>
    {note && <p className="hint">{t(note)}</p>}
    {report && <><dl className="finance-balances">{Object.entries(ledgerKinds).filter(([k]) => k !== 'REVERSAL').map(([k, label]) => <div key={k}><dt>{t(label)}</dt><dd><bdi>{money(report.totals[k] ?? 0)}</bdi></dd></div>)}
      <div><dt>{t('عمولة اتدفعت واتأكدت')}</dt><dd><bdi>{money(report.totals.commissionPaidConfirmedPiasters ?? 0)}</bdi></dd></div></dl>
      <p className="hint">{t('فلوس البضاعة بتعدّي من المندوب للمحل ومش دخل لطيارك. رسوم التوصيل للمندوب. دخل طيارك هو العمولة بس. القيود الملغية مش محسوبة.')}</p></>}
  </section>;
}

function LiveFinance({ session, expired, regionId }: { session: WebSession; expired: () => void; regionId: string }) {
  const { t, money, signedMoney, date } = useI18n();
  const cairo = (at: string) => date(at, 'shortDateTime');
  // The panel under the queue reads its own list as the page opens: with one task for both, the second read never ran.
  const own = usePortalTask(expired), gaps = usePortalTask(expired), { run } = own, busy = own.busy || gaps.busy;
  const [queue, setQueue] = useState<Queue | null>(null), [off, setOff] = useState(false);
  // 1.0.0 re-test: disputes and reversal reasons are asked on the page, not in the browser's prompt().
  const asking = useAsk();
  const [gapsWaiting, setGapsWaiting] = useState<number | null>(null), [reads, setReads] = useState(0), [riders, setRiders] = useState<{ id: string; displayName: string }[]>([]);
  const [rider, setRider] = useState(''), [span, setSpan] = useState<'WEEK' | 'MONTH'>('WEEK'), [weekOf, setWeekOf] = useState(today), [monthOf, setMonthOf] = useState(() => today().slice(0, 7)), [statement, setStatement] = useState<Statement | null>(null);
  const [amount, setAmount] = useState(''), [evidence, setEvidence] = useState('');
  const [charge, setCharge] = useState(''), [chargeEvidence, setChargeEvidence] = useState('');
  const [paid, setPaid] = useState<{ saved: boolean; text: string } | null>(null), keys = useRef(new Map<string, string>());
  const load = useCallback(async () => {
    try { setQueue(await session.request<Queue>(`live/regions/${encodeURIComponent(regionId)}/finance-queue`)); setOff(false); }
    catch (e) { if (e instanceof ApiError && e.status === 503) { setOff(true); return; } throw e; }
  }, [session, regionId]);
  useEffect(() => { void run(load); }, [run, load]);
  // Who may read the region's Riders chooses one by name; the finance role types the number that is on the payment.
  const byName = ['ADMIN', 'SUPER_ADMIN'].includes(session.actor?.role ?? '');
  useEffect(() => {
    if (!byName) return; let here = true;
    readRiders<{ id: string; displayName: string }>(session, regionId).then(rows => { if (here) setRiders(rows); }, () => {});
    return () => { here = false; };
  }, [session, regionId, byName]);
  const nameOf = (id: string) => riders.find(row => row.id === id)?.displayName ?? id;
  const post = (path: string, body: object) => run(async () => { await session.request(`live/${path}`, { method: 'POST', key: crypto.randomUUID(), body }); await load(); if (statement) await openStatement(statement.riderId); });
  const openStatement = async (riderId: string) => setStatement(await session.request<Statement>(`live/riders/${encodeURIComponent(riderId)}/statement${span === 'MONTH' ? `?monthOf=${monthOf}` : weekOf && weekOf !== today() ? `?weekOf=${weekOf}` : ''}`));
  /** One key for one payment (the Rider, the amount, the receipt) until it is saved, so a second press or a try after a lost answer records it once. */
  const pay = (path: string, amountPiasters: number | null, evidenceReference: string, clear: () => void) => run(async () => {
    const body = { amountPiasters, evidenceReference }, payment = `${path} ${JSON.stringify(body)}`, key = keys.current.get(payment) ?? crypto.randomUUID();
    keys.current.set(payment, key); setPaid(null);
    try { await session.request(`live/${path}`, { method: 'POST', key, body }); }
    catch (e) { if (!(e instanceof ApiError) || e.status < 400 || e.status >= 500) setPaid({ saved: false, text: msg('مش متأكدين إن الدفعة اتسجلت. ابعتها تاني بنفس البيانات ومش هتتكرر.') }); throw e; }
    keys.current.delete(payment); clear(); setPaid({ saved: true, text: msg('الدفعة اتسجلت. مستنية موظف تاني يأكدها.') });
    await load(); await openStatement(statement!.riderId);
  });
  const wrong = (text: string) => !!text.trim() && poundsToPiasters(text) === null && <p className="hint" role="status">{t('اكتب مبلغ موجب بالجنيه لحد رقمين قروش.')}</p>;
  // What is written here becomes part of an address, so only what has the form of a code passes: one word of small letters and
  // digits, longer than any phone number. A pasted code may bring spaces and marks at its ends that nobody sees.
  const code = rider.replace(/^[\s\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]+|[\s\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]+$/g, '');
  const notCode = !riders.length && !!code && !/^[a-z][a-z0-9]{19,}$/.test(code);
  const file = (() => { try { return statement ? parseRiderStatement(statement) : null; } catch { return null; } })();
  if (off) return <>{own.error && <p role="alert" className="portal-error">{t(own.error)}</p>}<Empty title={t('الطلبات الحقيقية مش مفتوحة في المنطقة دي')}>{t('المنطقة لازم تكون في LIVE_COD_REGIONS، وقواعد الفلوس كلها متحددة.')}</Empty>
    <div className="button-row"><button disabled={busy} onClick={() => void run(load)}>{t('تحديث')}</button></div></>;
  const waiting = queue && gapsWaiting !== null ? queue.unconfirmedCommissionPayments.length + queue.reversals.length + (queue.disputedRefunds?.length ?? 0) + gapsWaiting : null;
  return <>
    <Refresh busy={busy} onClick={() => { void run(load); setReads(count => count + 1); }} />
    {own.error && <p role="alert" className="portal-error">{t(own.error)}</p>}{gaps.error && gaps.error !== own.error && <p role="alert" className="portal-error">{t(gaps.error)}</p>}
    {!queue && busy && <Skeleton />}
    {waiting === 0 && <Empty icon="check" title={t('مفيش فلوس مستنية تأكيد أو قرار')}>{t('دفعات العمولة وطلبات إلغاء القيود والمرتجعات اللي محتاجة قرارك بتظهر هنا.')}</Empty>}
    {!!queue?.unconfirmedCommissionPayments.length && <section className="stops-card"><h2>{t('دفعات عمولة مستنية تأكيد تاني')}</h2>
      {queue.unconfirmedCommissionPayments.map(p => <article key={p.id} className="finance-journal"><p>{t('مندوب')} <bdi>{nameOf(p.riderId)}</bdi> • <bdi>{money(p.amountPiasters)}</bdi> • {p.evidenceReference} • {cairo(p.recordedAt)}</p>
        <div className="actions"><button className="primary" disabled={busy} onClick={() => void post(`ledger/${p.id}/answer`, { answer: 'CONFIRMED' })}>{t('الفلوس وصلت فعلًا')}</button>
        <button disabled={busy} onClick={() => asking.open({ id: `commission-${p.id}`, field: 'note', danger: true, label: t('إيه المشكلة؟'), submit: t('تسجيل الاعتراض'), send: note => void post(`ledger/${p.id}/answer`, { answer: 'DISPUTED', note }) })}>{t('مش مظبوط')}</button></div>
        <AskForm asking={asking} id={`commission-${p.id}`} busy={busy} />
        <p className="hint">{t('اللي سجّل الدفعة مينفعش يأكدها.')}</p></article>)}
    </section>}
    {!!queue?.reversals.length && <section className="stops-card"><h2>{t('طلبات إلغاء قيود')}</h2>
      {queue.reversals.map(r => { const again = r.action === 'RECORD_AGAIN'; return <article key={r.id} className="finance-journal"><p>{again && <><Badge tone="warning">{t('تسجيل قيد ملغي من جديد')}</Badge> </>}{t(kinds[r.entry.kind] ?? r.entry.kind)} • <bdi>{money(r.entry.amountPiasters)}</bdi> • {t('السبب: {reason}', { reason: r.reason })}</p>
        <div className="actions"><button className="primary" disabled={busy} onClick={() => void post(`reversal-requests/${r.id}/decision`, { approve: true })}>{again ? t('موافق على التسجيل من جديد') : t('موافق على الإلغاء')}</button>
        <button disabled={busy} onClick={() => void post(`reversal-requests/${r.id}/decision`, { approve: false })}>{t('رفض')}</button></div>
        <p className="hint">{t('شخص تاني غير اللي طلب هو اللي يقرر.')}</p>{!again && beforeReversal(r.entry.kind) && <p className="hint">{t(beforeReversal(r.entry.kind)!)}</p>}</article>; })}
    </section>}
    {!!queue?.disputedRefunds?.length && <section className="stops-card"><h2>{t('فلوس العميل بيقول إنها مرجعتلوش')}</h2>
      {queue.disputedRefunds.map(r => { const order = r.orderId ?? r.anythingOrderId; return <article key={r.refundEntryId} className="finance-journal"><p>{t(kinds[r.kind] ?? r.kind)} • <bdi>{money(r.amountPiasters)}</bdi>{order && <> • {t('طلب')} <bdi dir="ltr">{orderCode(order)}</bdi></>} • {cairo(r.recordedAt)}</p>
        <div className="actions"><button disabled={busy} onClick={() => asking.open({ id: `refund-${r.refundEntryId}`, field: 'note', danger: true, label: t(refundReversal.question), submit: t(refundReversal.submit), send: reason => void post(`ledger/${r.refundEntryId}/reversal-requests`, { reason }) })}>{t('اطلب إلغاء القيد')}</button></div>
        <AskForm asking={asking} id={`refund-${r.refundEntryId}`} busy={busy} /></article>; })}
    </section>}
    <MoneyGapsPanel session={session} run={gaps.run} busy={busy} regionId={regionId} reads={reads} onWaiting={setGapsWaiting} nameOf={nameOf} />
    {/* The two reports are side by side until a statement is open; its rows then take the whole width. */}
    <div className={statement ? 'screen-part' : 'statement-layout'}>
    <section className="stops-card"><h2>{t('كشف حساب مندوب')}</h2>
      <Segments label={t('مدة الكشف')} value={span} disabled={busy} options={[{ value: 'WEEK', label: t('أسبوع') }, { value: 'MONTH', label: t('شهر') }]} onChange={setSpan} />
      <div className="field-pair">{riders.length ? <label>{t('المندوب')}<Select value={rider} onChange={e => setRider(e.target.value)}><option value="">{t('اختار المندوب')}</option>{riders.map(row => <option key={row.id} value={row.id}>{row.displayName}</option>)}</Select></label> : <label>{t('كود المندوب')}<input value={rider} onChange={e => setRider(e.target.value)} dir="ltr" /></label>}
        {span === 'WEEK' ? <label>{t('أي يوم في الأسبوع')}<input type="date" required value={weekOf} onChange={e => setWeekOf(e.target.value)} /></label> : <label>{t('الشهر')}<input type="month" required value={monthOf} onChange={e => setMonthOf(e.target.value)} /></label>}</div>
      {notCode && <p className="hint" role="status">{t('ده مش كود مندوب. اكتب الكود اللي جنب الدفعة، مش رقم الموبايل.')}</p>}
      <div className="button-row"><button className={statement ? undefined : 'primary'} disabled={busy || !code || notCode || (span === 'WEEK' ? !weekOf : !monthOf)} onClick={() => { setPaid(null); void run(() => openStatement(code)); }}>{t('اعرض الكشف')}</button></div>
      {statement && <>
        <h3>{nameOf(statement.riderId)}</h3><p>{t('{period}: من {from} لـ {to} (توقيت القاهرة)', { period: statement.period === 'MONTH' ? msg('كشف الشهر') : msg('كشف الأسبوع'), from: cairo(statement.periodStart), to: cairo(statement.periodEnd) })}</p>
        {file && <><dl className="finance-balances">{[...statementLines(file).slice(0, 8), ...statementLines(file).slice(10, 13)].map(([label, value]) => <div key={label}><dt>{t(label)}</dt><dd><bdi>{t(value)}</bdi></dd></div>)}</dl>
          <div className="portal-controls">
            <button onClick={() => saveFile(riderStatementCsv(file), riderStatementFileName(file, 'csv'), 'text/csv;charset=utf-8')}>{t('نزّل الكشف (CSV)')}</button>
            <button onClick={() => saveFile(riderStatementHtml(file), riderStatementFileName(file, 'html'), 'text/html;charset=utf-8')}>{t('نزّل نسخة للطباعة')}</button></div>
          <p className="hint">{t('الملخص من غير القيود الملغية، بالجنيه. نفس الأرقام اللي المندوب شايفها في التطبيق.')}</p></>}
        <dl className="finance-balances">{positions.map(([k, label]) => <div key={k}><dt>{t(label)}</dt><dd><bdi>{signedMoney(statement.position[k] ?? 0)}</bdi></dd></div>)}</dl>
        <ul className="line-items asked">{statement.rows.map(row => <li key={row.id}><span>{t(kinds[row.kind] ?? row.kind)}{row.reversedBy ? <> <Badge tone="warning">{t('قيد ملغي')}</Badge></> : null}{row.acknowledgement ? <> <Badge tone={row.acknowledgement.answer === 'CONFIRMED' ? 'success' : 'danger'}>{row.acknowledgement.answer === 'CONFIRMED' ? t('متأكد') : t('معترض عليه')}</Badge></> : null} • {cairo(row.recordedAt)}</span><bdi>{money(row.amountPiasters)}</bdi>
          {row.kind !== 'REVERSAL' && !row.reversedBy && <button disabled={busy} onClick={() => asking.open({ id: `reverse-${row.id}`, field: 'note', label: t('ليه القيد ده غلط؟ شخص تاني لازم يوافق.'), submit: t('اطلب إلغاء'), send: reason => void post(`ledger/${row.id}/reversal-requests`, { reason }) })}>{t('اطلب إلغاء')}</button>}
            {asking.ask?.id === `reverse-${row.id}` && beforeReversal(row.kind) && <p className="hint">{t(beforeReversal(row.kind)!)}</p>}
            <AskForm asking={asking} id={`reverse-${row.id}`} busy={busy} />
          {row.canRecordAgain && <button disabled={busy} onClick={() => asking.open({ id: `again-${row.id}`, field: 'note', label: t('ليه القيد ده لازم يرجع؟ شخص تاني لازم يوافق.'), submit: t('اطلب التسجيل من جديد'), send: reason => void post(`ledger/${row.id}/record-again`, { reason }) })}>{t('سجّله من جديد')}</button>}
            <AskForm asking={asking} id={`again-${row.id}`} busy={busy} /></li>)}</ul>
        <h3>{t('سجّل دفعة عمولة من المندوب')}</h3>
        <div className="portal-controls"><label>{t('المبلغ بالجنيه')}<input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} dir="ltr" /></label><label>{t('رقم الإيصال أو المرجع')}<input value={evidence} onChange={e => setEvidence(e.target.value)} /></label>
          <button className="primary" disabled={busy || poundsToPiasters(amount) === null || !evidence.trim()} onClick={() => void pay(`riders/${encodeURIComponent(statement.riderId)}/commission-payments`, poundsToPiasters(amount), evidence.trim(), () => { setAmount(''); setEvidence(''); })}>{t('سجّل الدفعة')}</button></div>
        {wrong(amount)}
        {(statement.position.charges_outstanding_piasters ?? 0) > 0 && <><h3>{t('سجّل دفعة غرامة من المندوب')}</h3>
          <p className="hint">{t('منفصلة عن العمولة. موظف تاني يأكدها.')}</p>
          <div className="portal-controls"><label>{t('المبلغ بالجنيه')}<input inputMode="decimal" value={charge} onChange={e => setCharge(e.target.value)} dir="ltr" /></label><label>{t('رقم الإيصال أو المرجع')}<input value={chargeEvidence} onChange={e => setChargeEvidence(e.target.value)} /></label>
            <button className="primary" disabled={busy || poundsToPiasters(charge) === null || !chargeEvidence.trim()} onClick={() => void pay(`riders/${encodeURIComponent(statement.riderId)}/charge-payments`, poundsToPiasters(charge), chargeEvidence.trim(), () => { setCharge(''); setChargeEvidence(''); })}>{t('سجّل دفعة الغرامة')}</button></div>{wrong(charge)}</>}
        {paid && <p role="status" className={paid.saved ? 'portal-success' : 'portal-error'}>{t(paid.text)}</p>}
      </>}
    </section>
    <PeriodReport session={session} run={run} busy={busy} regionId={regionId} /></div>
  </>;
}

export default function Page() {
  const t = useT();
  return <SessionGate title={t('عمولات الطلبات الحقيقية')} roles={['FINANCE', 'ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <>
    <PageHead title={t('عمولات الطلبات الحقيقية')}>{t('كل حركة فلوس سطر واحد مايتعدلش ولا يتمسح. التصحيح بإلغاء القيد بموافقة شخصين، وبعده تسجيل جديد.')}</PageHead>
    <RegionScope session={session} expired={expired}>{regionId => <LiveFinance session={session} expired={expired} regionId={regionId} />}</RegionScope>
  </>}</SessionGate>;
}
