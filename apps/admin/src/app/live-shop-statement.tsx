'use client';
import { useI18n } from '../l10n/provider';
import { useEffect, useState } from 'react';
import { usePortalTask } from './portal-task';
import { Badge, Empty, Segments } from './ui';
import { liveStatementTotals, statementMove } from './live-shop-totals.mjs';
import { orderCode } from './payments.mjs';
import { periodRule, validPeriod } from './period-form';
import { cairoRange } from './settlements.mjs';
import { type WebSession } from './web-session.mjs';

/** The shop's real-order cash: what Riders paid it for goods and what it gave back to them or to customers, per branch (docs/production/LIVE_COD.md). */
type Branch = { branchId: string; label: string; paidPiasters: number; refundedPiasters: number; refundedToCustomersPiasters: number; netPiasters: number; unanswered: number; disputed: number };
type Row = { id: string; kind: string; amountPiasters: number; orderId: string; branchLabel: string; occurredAt: string; answer: string | null; reversed: boolean };
type Statement = { from: string; to: string; branches: Branch[]; rows: Row[] };
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });

type Range = 'DAY' | 'WEEK' | 'MONTH' | 'CUSTOM';
const back: Record<Exclude<Range, 'CUSTOM'>, number> = { DAY: 0, WEEK: 6, MONTH: 29 };
export default function LiveShopStatement({ session, expired }: { session: WebSession; expired: () => void }) {
  const { t, money, signedMoney, date } = useI18n();
  const cairo = (at: string) => date(at, 'shortDateTime');
  const { busy, error, run } = usePortalTask(expired);
  const [range, setRange] = useState<Range>('DAY'), [from, setFrom] = useState(today), [to, setTo] = useState(today), [data, setData] = useState<Statement | null>(null);
  const show = (start: string, end: string) => run(async () => { setData(null); setData(await session.request<Statement>(`live/merchant/statement?from=${start}&to=${end}`)); });
  // Today's cash is on the page as it opens (design v5, picture 10); another period is one press away.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void show(from, to); }, []);
  const pick = (next: Range) => { setRange(next); if (next === 'CUSTOM') return; const days = cairoRange(back[next]); setFrom(days.from); setTo(days.to); void show(days.from, days.to); };
  const totals = data && liveStatementTotals(data.branches), many = (data?.branches.length ?? 0) > 1;
  const valid = validPeriod(from, to), help = valid ? undefined : 'cash-period-help';
  return <section className="report" aria-labelledby="live-shop-statement"><h2 id="live-shop-statement">{t('فلوس الطلبات الحقيقية')}</h2>
    <p className="hint">{t('اللي المندوبين دفعوه لفروعك تمن البضاعة، واللي رجّعته لهم في الإلغاء أو للعملاء في المرتجع. ده سجل كاش، مش فاتورة ضريبية.')}</p>
    <div className="filter-row"><Segments<Range> label={t('الفترة')} value={range} disabled={busy} onChange={pick} options={[{ value: 'DAY', label: t('النهارده') }, { value: 'WEEK', label: t('آخر 7 أيام') }, { value: 'MONTH', label: t('آخر 30 يوم') }, { value: 'CUSTOM', label: t('فترة تانية') }]} /></div>
    {range === 'CUSTOM' && <div className="portal-controls"><label>{t('من')}<input type="date" value={from} aria-describedby={help} onChange={e => setFrom(e.target.value)} /></label><label>{t('لحد')}<input type="date" value={to} aria-describedby={help} onChange={e => setTo(e.target.value)} /></label>
      <button disabled={busy || !valid} onClick={() => void show(from, to)}>{t('اعرض')}</button></div>}
    {!valid && <p id={help} className="portal-error">{t(periodRule)}</p>}
    {busy && <div className="progress" aria-hidden="true" />}{error && <p role="alert" className="portal-error">{t(error)}</p>}
    {totals && <section className="kpis" aria-label={t('أرقام الفترة')}>
      <article className="kpi"><span>{t('المندوبين دفعولك')}</span><strong className="good"><bdi>{money(totals.paidPiasters)}</bdi></strong></article>
      <article className="kpi"><span>{t('رجّعت لمندوبين')}</span><strong><bdi>{money(totals.refundedPiasters)}</bdi></strong></article>
      <article className="kpi"><span>{t('رجّعت لعملاء')}</span><strong><bdi>{money(totals.refundedToCustomersPiasters)}</bdi></strong></article>
      <article className="kpi"><span>{t('الصافي')}</span><strong><bdi>{signedMoney(totals.netPiasters)}</bdi></strong></article>
      <article className="kpi" data-hot={totals.unanswered > 0 || undefined}><span>{t('مستني تأكيدك')}</span><strong>{totals.unanswered}</strong>{totals.disputed > 0 && <span>{t('معترض عليه: {count}', { count: totals.disputed })}</span>}</article></section>}
    {data && many && <div className="table-card"><table className="data-table stack"><caption className="visually-hidden">{t('كل فرع لوحده')}</caption><thead><tr><th scope="col">{t('الفرع')}</th><th scope="col">{t('اتدفعلك')}</th><th scope="col">{t('رجّعت لمندوبين')}</th><th scope="col">{t('رجّعت لعملاء')}</th><th scope="col">{t('الصافي')}</th><th scope="col">{t('مستني تأكيدك')}</th></tr></thead>
      <tbody>{data.branches.map(b => <tr key={b.branchId}><td className="cell-wide"><strong>{b.label}</strong></td><td data-label={t('اتدفعلك')}><bdi>{money(b.paidPiasters)}</bdi></td><td data-label={t('رجّعت لمندوبين')}><bdi>{money(b.refundedPiasters)}</bdi></td><td data-label={t('رجّعت لعملاء')}><bdi>{money(b.refundedToCustomersPiasters)}</bdi></td><td data-label={t('الصافي')}><bdi>{signedMoney(b.netPiasters)}</bdi></td><td data-label={t('مستني تأكيدك')}>{b.unanswered}{b.disputed > 0 && <small>{t('معترض عليه: {count}', { count: b.disputed })}</small>}</td></tr>)}</tbody></table></div>}
    {data && !data.rows.length && <Empty icon="wallet" title={t('مفيش حركة في الفترة دي')} />}
    {!!data?.rows.length && <div className="table-card"><table className="data-table stack"><caption className="visually-hidden">{t('حركات الفترة')}</caption><thead><tr><th scope="col">{t('الطلب')}</th><th scope="col">{t('الوقت')}</th>{many && <th scope="col">{t('الفرع')}</th>}<th scope="col">{t('الحركة')}</th><th scope="col">{t('المبلغ')}</th><th scope="col">{t('الحالة')}</th></tr></thead>
      <tbody>{data.rows.map(r => { const move = statementMove(r); return <tr key={r.id}><td><strong dir="ltr">{orderCode(r.orderId)}</strong></td><td className="muted">{cairo(r.occurredAt)}</td>{many && <td data-label={t('الفرع')}>{r.branchLabel}</td>}
        <td>{t(move.label)}</td><td data-label={t('المبلغ')}><strong><bdi>{money(r.amountPiasters)}</bdi></strong></td>
        <td className={move.state ? undefined : 'cell-none'}>{move.state ? <Badge tone={move.state.tone}>{move.state.label}</Badge> : <span className="muted">—</span>}</td></tr>; })}</tbody></table></div>}
  </section>;
}
