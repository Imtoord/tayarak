'use client';
import { useI18n } from '../l10n/provider';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { WebSession } from './web-session.mjs';
import { riderFaultState } from './live-return-rules.mjs';
import { evidenceLimit, evidenceMissing } from './ask-rules.mjs';
import { AskForm, useAsk } from './inline-ask';
import { canConfirmCharge, canDecideFault, canReimburse, parseMoneyQueue, type MoneyQueue } from './money-gaps.mjs';

/**
 * Money after delivery for finance (docs/production/LEDGER.md; owner decisions D4 and D19). Every button records one
 * row of the append-only ledger, by a different person from the one who asked, and nothing is confirmed for anyone:
 * - a Rider fault support asked about: approve (the fee is charged to the Rider) or refuse;
 * - the fee then paid back to the customer, with the receipt or reference;
 * - a refused order-anything purchase support confirmed: pay the Rider back the receipt amount;
 * - a Rider's payment of fault charges recorded by someone else: confirm or dispute.
 * Only what waits is on the page; `onWaiting` tells the page how many rows that is. It is read again when `reads` rises.
 */
export default function MoneyGapsPanel({ session, run, busy, regionId, reads = 0, onWaiting, nameOf = id => id }: { session: WebSession; run: (task: () => Promise<void>) => Promise<void>; busy: boolean; regionId: string; reads?: number; onWaiting?: (count: number) => void; nameOf?: (riderId: string) => string }) {
  const { t, money } = useI18n();
  const me = session.actor?.id;
  const [queue, setQueue] = useState<MoneyQueue | null>(null);
  const told = useRef(onWaiting); told.current = onWaiting;
  const load = useCallback(async () => {
    const next = parseMoneyQueue(await session.request(`live/regions/${encodeURIComponent(regionId)}/money-queue`));
    setQueue(next); told.current?.(next.faultsToDecide.length + next.feeRefundsToPay.length + next.refusalsToReimburse.length + next.unconfirmedChargePayments.length);
  }, [session, regionId]);
  useEffect(() => { void run(load); }, [run, load, reads]);
  const post = (path: string, body: object) => run(async () => { await session.request(path, { method: 'POST', key: crypto.randomUUID(), body }); await load(); });
  // 1.0.0 re-test: asked on the page under the row, not in the browser's prompt().
  const asking = useAsk();
  const decide = (id: string, approve: boolean) => asking.open({
    id: `fault-${id}`, field: 'note', danger: !approve,
    label: approve ? t('ليه موافق إن المندوب غلطان؟ رسوم التوصيل هتتحسب عليه.') : t('ليه رافض؟ مفيش فلوس هتتحرك.'),
    submit: approve ? t('تأكيد إن المندوب غلطان') : t('تأكيد الرفض'),
    send: note => void post(`live/rider-faults/${encodeURIComponent(id)}/decision`, { approve, note }),
  });
  const evidence = (id: string, question: string, submit: string, path: string) => asking.open({
    id, field: 'reference', maxLength: evidenceLimit, empty: evidenceMissing, label: question, submit,
    send: evidenceReference => void post(path, { evidenceReference }),
  });
  const dispute = (id: string) => asking.open({
    id: `charge-${id}`, field: 'note', danger: true, label: t('إيه المشكلة؟'), submit: t('تسجيل الاعتراض'),
    send: note => void post(`live/ledger/${encodeURIComponent(id)}/answer`, { answer: 'DISPUTED', note }),
  });
  if (!queue || !(queue.faultsToDecide.length + queue.feeRefundsToPay.length + queue.refusalsToReimburse.length + queue.unconfirmedChargePayments.length)) return null;
  return <section className="stops-card" aria-labelledby="money-gaps-title"><h2 id="money-gaps-title">{t('فلوس بعد التسليم: خطأ المندوب والمرتجعات والمرفوض')}</h2>
    {queue.faultsToDecide.length > 0 && <h3>{t('خطأ المندوب • مستني قرار')}</h3>}
    {queue.faultsToDecide.map(f => <article key={f.id} className="finance-journal">
      <p>{f.riderName} • <bdi>{money(f.feePiasters)}</bdi> • {t('السبب: {reason}', { reason: f.reason })}</p>
      <p className="hint">{t(riderFaultState(f.state))}</p>
      {canDecideFault(f, me) ? <div className="actions"><button className="primary" disabled={busy} onClick={() => decide(f.id, true)}>{t('المندوب غلطان فعلًا')}</button><button disabled={busy} onClick={() => decide(f.id, false)}>{t('رفض')}</button></div>
        : <p className="hint">{t('شخص تاني غير اللي طلب هو اللي يقرر.')}</p>}
      <AskForm asking={asking} id={`fault-${f.id}`} busy={busy} />
    </article>)}

    {queue.feeRefundsToPay.length > 0 && <h3>{t('رسوم توصيل لازم ترجع للعميل')}</h3>}
    {queue.feeRefundsToPay.map(f => <article key={f.id} className="finance-journal">
      <p>{f.riderName} • <bdi>{money(f.feePiasters)}</bdi> • {t('السبب: {reason}', { reason: f.reason })}</p>
      <div className="actions"><button className="primary" disabled={busy} onClick={() => evidence(`fee-${f.id}`, t('سلّمت العميل رسوم التوصيل؟ اكتب رقم الإيصال أو المرجع.'), t('سجّل إن الرسوم رجعت للعميل'), `live/rider-faults/${encodeURIComponent(f.id)}/fee-refund`)}>{t('سجّل إن الرسوم رجعت للعميل')}</button></div>
      <AskForm asking={asking} id={`fee-${f.id}`} busy={busy} />
      <p className="hint">{t('العميل هو اللي يأكد إنه استلمها.')}</p>
    </article>)}

    {queue.refusalsToReimburse.length > 0 && <h3>{t('مشتريات رفضها العميل • المندوب مستني فلوسه')}</h3>}
    {queue.refusalsToReimburse.map(r => <article key={r.id} className="finance-journal">
      <p>{t('فاتورة')} <bdi>{money(r.receiptPiasters)}</bdi> • {r.customerName}{r.customerPaused ? ` • ${t('حساب العميل موقوف')}` : ''}</p>
      <p className="hint">{t('قرار الدعم: {note}', { note: r.note })}</p>
      {canReimburse(r, me) ? <div className="actions"><button className="primary" disabled={busy} onClick={() => evidence(`refusal-${r.id}`, t('سلّمت المندوب قيمة الفاتورة؟ اكتب رقم الإيصال أو المرجع.'), t('سجّل إن المنصة رجّعت فلوس المندوب'), `anything/orders/${encodeURIComponent(r.anythingOrderId)}/reimbursement`)}>{t('سجّل إن المنصة رجّعت فلوس المندوب')}</button></div>
        : <p className="hint">{t('اللي أكد الرفض مينفعش يصرف الفلوس.')}</p>}
      <AskForm asking={asking} id={`refusal-${r.id}`} busy={busy} />
    </article>)}

    {queue.unconfirmedChargePayments.length > 0 && <h3>{t('دفعات غرامات من المندوب مستنية تأكيد تاني')}</h3>}
    {queue.unconfirmedChargePayments.map(p => <article key={p.id} className="finance-journal">
      <p>{t('مندوب')} <bdi>{nameOf(p.riderId)}</bdi> • <bdi>{money(p.amountPiasters)}</bdi> • {p.evidenceReference}</p>
      {canConfirmCharge(p, me) ? <div className="actions"><button className="primary" disabled={busy} onClick={() => void post(`live/ledger/${encodeURIComponent(p.id)}/answer`, { answer: 'CONFIRMED' })}>{t('الفلوس وصلت فعلًا')}</button>
        <button disabled={busy} onClick={() => dispute(p.id)}>{t('مش مظبوط')}</button></div>
        : <p className="hint">{t('اللي سجّل الدفعة مينفعش يأكدها.')}</p>}
      <AskForm asking={asking} id={`charge-${p.id}`} busy={busy} />
    </article>)}
    <p className="hint">{t('الغرامة على المندوب منفصلة عن العمولة، ورسوم التوصيل اللي بترجع للعميل منفصلة عن فلوس البضاعة.')}</p>
  </section>;
}
