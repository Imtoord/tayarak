'use client';
import { useI18n } from '../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import type { WebSession } from './web-session.mjs';
import { riderFaultState } from './live-return-rules.mjs';
import { canConfirmCharge, canDecideFault, canReimburse, parseMoneyQueue, type MoneyQueue } from './money-gaps.mjs';

/**
 * Money after delivery for finance (docs/production/LEDGER.md; owner decisions D4 and D19). Every button records one
 * row of the append-only ledger, by a different person from the one who asked, and nothing is confirmed for anyone:
 * - a Rider fault support asked about: approve (the fee is charged to the Rider) or refuse;
 * - the fee then paid back to the customer, with the receipt or reference;
 * - a refused order-anything purchase support confirmed: pay the Rider back the receipt amount;
 * - a Rider's payment of fault charges recorded by someone else: confirm or dispute.
 */
export default function MoneyGapsPanel({ session, run, busy, regionId }: { session: WebSession; run: (task: () => Promise<void>) => Promise<void>; busy: boolean; regionId: string }) {
  const { t, money } = useI18n();
  const me = session.actor?.id;
  const [queue, setQueue] = useState<MoneyQueue | null>(null);
  const load = useCallback(async () => setQueue(parseMoneyQueue(await session.request(`live/regions/${encodeURIComponent(regionId)}/money-queue`))), [session, regionId]);
  useEffect(() => { void run(load); }, [run, load]);
  const post = (path: string, body: object) => run(async () => { await session.request(path, { method: 'POST', key: crypto.randomUUID(), body }); await load(); });
  const decide = (id: string, approve: boolean) => {
    const note = window.prompt(approve ? t('ليه موافق إن المندوب غلطان؟ رسوم التوصيل هتتحسب عليه.') : t('ليه رافض؟ مفيش فلوس هتتحرك.'));
    if (note?.trim()) void post(`live/rider-faults/${encodeURIComponent(id)}/decision`, { approve, note: note.trim() });
  };
  const evidence = (question: string, path: string) => { const ref = window.prompt(question); if (ref?.trim()) void post(path, { evidenceReference: ref.trim() }); };
  if (!queue) return null;
  return <section className="stops-card" aria-labelledby="money-gaps-title"><h2 id="money-gaps-title">{t('فلوس بعد التسليم: خطأ المندوب والمرتجعات والمرفوض')}</h2>
    <h3>{t('خطأ المندوب • مستني قرار')}</h3>
    {!queue.faultsToDecide.length && <p>{t('مفيش.')}</p>}
    {queue.faultsToDecide.map(f => <article key={f.id} className="finance-journal">
      <p>{f.riderName} • <bdi>{money(f.feePiasters)}</bdi> • {t('السبب: {reason}', { reason: f.reason })}</p>
      <p className="hint">{t(riderFaultState(f.state))}</p>
      {canDecideFault(f, me) ? <div className="actions"><button className="primary" disabled={busy} onClick={() => decide(f.id, true)}>{t('المندوب غلطان فعلًا')}</button><button disabled={busy} onClick={() => decide(f.id, false)}>{t('رفض')}</button></div>
        : <p className="hint">{t('شخص تاني غير اللي طلب هو اللي يقرر.')}</p>}
    </article>)}

    <h3>{t('رسوم توصيل لازم ترجع للعميل')}</h3>
    {!queue.feeRefundsToPay.length && <p>{t('مفيش.')}</p>}
    {queue.feeRefundsToPay.map(f => <article key={f.id} className="finance-journal">
      <p>{f.riderName} • <bdi>{money(f.feePiasters)}</bdi> • {t('السبب: {reason}', { reason: f.reason })}</p>
      <div className="actions"><button className="primary" disabled={busy} onClick={() => evidence(t('سلّمت العميل رسوم التوصيل؟ اكتب رقم الإيصال أو المرجع.'), `live/rider-faults/${encodeURIComponent(f.id)}/fee-refund`)}>{t('سجّل إن الرسوم رجعت للعميل')}</button></div>
      <p className="hint">{t('العميل هو اللي يأكد إنه استلمها.')}</p>
    </article>)}

    <h3>{t('مشتريات رفضها العميل • المندوب مستني فلوسه')}</h3>
    {!queue.refusalsToReimburse.length && <p>{t('مفيش.')}</p>}
    {queue.refusalsToReimburse.map(r => <article key={r.id} className="finance-journal">
      <p>{t('فاتورة')} <bdi>{money(r.receiptPiasters)}</bdi> • {r.customerName}{r.customerPaused ? ` • ${t('حساب العميل موقوف')}` : ''}</p>
      <p className="hint">{t('قرار الدعم: {note}', { note: r.note })}</p>
      {canReimburse(r, me) ? <div className="actions"><button className="primary" disabled={busy} onClick={() => evidence(t('سلّمت المندوب قيمة الفاتورة؟ اكتب رقم الإيصال أو المرجع.'), `anything/orders/${encodeURIComponent(r.anythingOrderId)}/reimbursement`)}>{t('سجّل إن المنصة رجّعت فلوس المندوب')}</button></div>
        : <p className="hint">{t('اللي أكد الرفض مينفعش يصرف الفلوس.')}</p>}
    </article>)}

    <h3>{t('دفعات غرامات من المندوب مستنية تأكيد تاني')}</h3>
    {!queue.unconfirmedChargePayments.length && <p>{t('مفيش.')}</p>}
    {queue.unconfirmedChargePayments.map(p => <article key={p.id} className="finance-journal">
      <p>{t('مندوب')} <code>{p.riderId}</code> • <bdi>{money(p.amountPiasters)}</bdi> • {p.evidenceReference}</p>
      {canConfirmCharge(p, me) ? <div className="actions"><button className="primary" disabled={busy} onClick={() => void post(`live/ledger/${encodeURIComponent(p.id)}/answer`, { answer: 'CONFIRMED' })}>{t('الفلوس وصلت فعلًا')}</button>
        <button disabled={busy} onClick={() => { const note = window.prompt(t('إيه المشكلة؟')); if (note) void post(`live/ledger/${encodeURIComponent(p.id)}/answer`, { answer: 'DISPUTED', note }); }}>{t('مش مظبوط')}</button></div>
        : <p className="hint">{t('اللي سجّل الدفعة مينفعش يأكدها.')}</p>}
    </article>)}
    <p className="hint">{t('الغرامة على المندوب منفصلة عن العمولة، ورسوم التوصيل اللي بترجع للعميل منفصلة عن فلوس البضاعة.')}</p>
  </section>;
}
