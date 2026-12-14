'use client';
import { useI18n } from '../l10n/provider';
import { useState } from 'react';
import { usePortalTask } from './portal-task';
import { Badge, Empty } from './ui';
import { type WebSession } from './web-session.mjs';

/** The shop's real-order cash: what Riders paid it for goods and what it gave back, per branch (docs/production/LIVE_COD.md). */
type Branch = { branchId: string; label: string; paidPiasters: number; refundedPiasters: number; netPiasters: number; unanswered: number; disputed: number };
type Row = { id: string; kind: string; amountPiasters: number; orderId: string; branchLabel: string; occurredAt: string; answer: string | null; reversed: boolean };
type Statement = { from: string; to: string; branches: Branch[]; rows: Row[] };
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });

export default function LiveShopStatement({ session, expired }: { session: WebSession; expired: () => void }) {
  const { t, money, date } = useI18n();
  const cairo = (at: string) => date(at, 'shortDateTime');
  const { busy, error, run } = usePortalTask(expired);
  const [from, setFrom] = useState(today), [to, setTo] = useState(today), [data, setData] = useState<Statement | null>(null);
  return <section className="report" aria-labelledby="live-shop-statement"><h2 id="live-shop-statement">{t('فلوس الطلبات الحقيقية')}</h2>
    <p className="hint">{t('اللي المندوبين دفعوه لفروعك تمن البضاعة، واللي رجّعته لهم في الإلغاء أو المرتجع. ده سجل كاش، مش فاتورة ضريبية.')}</p>
    <div className="portal-controls"><label>{t('من')}<input type="date" value={from} onChange={e => setFrom(e.target.value)} /></label><label>{t('لحد')}<input type="date" value={to} onChange={e => setTo(e.target.value)} /></label>
      <button disabled={busy || !from || !to} onClick={() => void run(async () => setData(await session.request<Statement>(`live/merchant/statement?from=${from}&to=${to}`)))}>{t('اعرض')}</button></div>
    {error && <p role="alert" className="portal-error">{t(error)}</p>}
    {data && !data.rows.length && <Empty title={t('مفيش حركة في الفترة دي')} />}
    {data && data.branches.map(b => <dl key={b.branchId} className="finance-balances"><div><dt>{t('{branch}: اتدفعلك', { branch: b.label })}</dt><dd><bdi>{money(b.paidPiasters)}</bdi></dd></div><div><dt>{t('رجّعته')}</dt><dd><bdi>{money(b.refundedPiasters)}</bdi></dd></div><div><dt>{t('الصافي')}</dt><dd><bdi>{money(b.netPiasters)}</bdi></dd></div>
      {b.unanswered > 0 && <div><dt>{t('مستني تأكيدك')}</dt><dd>{b.unanswered}</dd></div>}{b.disputed > 0 && <div><dt>{t('معترض عليه')}</dt><dd>{b.disputed}</dd></div>}</dl>)}
    {!!data?.rows.length && <ul className="line-items">{data.rows.map(r => <li key={r.id}><span>{r.kind === 'MERCHANT_GOODS_PAYMENT' ? t('المندوب دفع') : t('رجّعت للمندوب')} • {r.branchLabel} • {cairo(r.occurredAt)}{r.reversed && <> <Badge tone="warning">{t('قيد ملغي')}</Badge></>}{r.answer === 'DISPUTED' && <> <Badge tone="danger">{t('معترض عليه')}</Badge></>}{r.kind === 'MERCHANT_GOODS_REFUND' && !r.answer && !r.reversed && <> <Badge tone="warning">{t('مستني تأكيدك')}</Badge></>}</span><bdi>{money(r.amountPiasters)}</bdi></li>)}</ul>}
  </section>;
}
