'use client';
import { useRef, useState } from 'react';
import { useI18n } from '../../l10n/provider';
import { AskForm, useAsk } from '../inline-ask';
import { usePortalTask } from '../portal-task';
import type { OrderFacts } from '../support.mjs';
import { ApiError, type WebSession } from '../web-session.mjs';

/**
 * Staff cancel a real shop order before delivery, also after a pickup, when the customer can only ask (FIN-01). The
 * service restocks what nobody paid for and leaves a paid shop waiting for its refund; no money is recorded here.
 * On an order already being cancelled it finishes only what can end, which is how an old stuck order is closed.
 */
export default function LiveCancel({ session, expired, facts, changed }: { session: WebSession; expired: () => void; facts: OrderFacts; changed: () => Promise<void> }) {
  const { t } = useI18n();
  const { busy, error, run } = usePortalTask(expired);
  const asking = useAsk(), [done, setDone] = useState('');
  // Kept while the answer is unknown, so trying again cannot cancel twice.
  const key = useRef<string | null>(null);
  const waiting = facts.status === 'CANCELLATION_REQUESTED';
  const send = (reason: string) => run(async () => {
    setDone('');
    let answer: { status: string; awaitingReturn: string[] };
    try { answer = await session.request(`live/orders/${encodeURIComponent(facts.id)}/cancel`, { method: 'POST', key: key.current ??= crypto.randomUUID(), body: { reason } }); }
    catch (e) {
      if (!(e instanceof ApiError) || (e.status >= 400 && e.status < 500)) key.current = null;
      if (e instanceof ApiError && e.status === 409) await changed().catch(() => {});
      throw e;
    }
    key.current = null;
    setDone(answer.status === 'CANCELLED' ? t('الطلب اتلغى، والبضاعة رجعت للمخزون.') : t('الإلغاء اتسجّل. لسه مستنيين {count} محل يرجّع فلوس المندوب ويأكد رجوع البضاعة.', { count: answer.awaitingReturn.length }));
    await changed();
  });
  return <>
    {facts.canCancelLive && <><p className="small-note">{t('الإلغاء بيرجّع للمخزون اللي المندوب ما دفعش تمنه. اللي اتدفع بيفضل مستني رجوع الفلوس والبضاعة، ومفيش فلوس بتتسجل من هنا.')}</p>
      <div className="button-row"><button disabled={busy} onClick={() => asking.open({ id: facts.id, field: 'note', danger: true, label: t('سبب الإلغاء'), submit: waiting ? t('كمّل الإلغاء') : t('إلغاء الطلب'), send: reason => void send(reason) })}>{waiting ? t('كمّل الإلغاء') : t('إلغاء الطلب')}</button></div>
      <AskForm asking={asking} id={facts.id} busy={busy} /></>}
    {done && <p role="status" className="info-note">{done}</p>}
    {error && <p role="alert" className="portal-error">{t(error)}</p>}
  </>;
}
