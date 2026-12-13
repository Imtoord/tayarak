'use client';
import { msg } from '../../l10n/text.mjs';
import { useI18n } from '../../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, WebSession } from '../web-session.mjs';
import { usePortalTask } from '../portal-task';
import { AskForm, useAsk } from '../inline-ask';
import { Badge } from '../ui';

/** A real cash-on-delivery shop order (roadmap F3i): the Rider's payment, the shop's answer, the handover and returns. */
type Entry = { id: string; amountPiasters: number; evidenceReference: string | null; recordedAt: string; answer: 'CONFIRMED' | 'DISPUTED' | null };
type View = { vendorOrderId: string; status: string; version: number; goodsPiasters: number; orderStatus: string; payment: Entry | null; refund: Entry | null };

export default function LiveCash({ session, vendorOrderId, revision, expired, changed }: { session: WebSession; vendorOrderId: string; revision: number; expired: () => void; changed: () => Promise<void> }) {
  const { t, money } = useI18n();
  const { busy, error, run } = usePortalTask(expired);
  const [view, setView] = useState<View | null>(null), [off, setOff] = useState(false);
  // 1.0.0 re-test: the dispute is asked on the page, not in the browser's prompt().
  const asking = useAsk();
  const load = useCallback(async () => {
    try { setView(await session.request<View>(`live/vendor-orders/${encodeURIComponent(vendorOrderId)}`)); }
    catch (e) { if (e instanceof ApiError && [404, 503].includes(e.status)) { setOff(true); return; } throw e; }
  }, [session, vendorOrderId]);
  // Read again with every refresh of the orders: the Rider's payment or a cancellation changes what the shop may do.
  useEffect(() => { void run(load); }, [run, load, revision]);
  const act = (path: string, body: object) => run(async () => { await session.request(`live/vendor-orders/${encodeURIComponent(vendorOrderId)}/${path}`, { method: 'POST', key: crypto.randomUUID(), body }); await load(); await changed(); });
  if (off) return <p className="portal-error">{t('الطلبات الحقيقية مش مفتوحة في المنطقة دي دلوقتي.')}</p>;
  if (!view) return <p role="status">{busy ? t('جاري التحميل…') : ''}</p>;
  const ended = ['CANCELLED', 'RETURNED'].includes(view.status), cancelling = !ended && view.orderStatus === 'CANCELLATION_REQUESTED';
  const answer = (entry: Entry, confirm: string) => entry.answer
    ? <Badge tone={entry.answer === 'CONFIRMED' ? 'success' : 'danger'}>{entry.answer === 'CONFIRMED' ? t('أكدت الاستلام') : t('اعترضت')}</Badge>
    : <div className="actions">
        <button className="primary" disabled={busy} onClick={() => void act('answer', { entryId: entry.id, answer: 'CONFIRMED' })}>{t(confirm, { amount: money(entry.amountPiasters) })}</button>
        <button disabled={busy} onClick={() => asking.open({ id: entry.id, field: 'note', danger: true, label: t('إيه المشكلة في المبلغ؟'), submit: t('تسجيل الاعتراض'), send: note => void act('answer', { entryId: entry.id, answer: 'DISPUTED', note }) })}>{t('المبلغ مش مظبوط')}</button>
        <AskForm asking={asking} id={entry.id} busy={busy} />
      </div>;
  return <section className="live-cash" aria-label={t('فلوس الطلب الحقيقي')}>
    <h4>{t('كاش عند الاستلام')} <Badge tone="info">{t('طلب حقيقي')}</Badge></h4>
    {error && <p role="alert" className="portal-error">{t(error)}</p>}
    {ended && <p>{view.payment ? t('الطلب اتلغى، والبضاعة رجعت للمخزون.') : t('الطلب اتلغى، والبضاعة رجعت للمخزون. محدش دفع فيه حاجة.')}</p>}
    {!ended && !cancelling && !view.payment && <p>{t('المندوب هيدفع للفرع {amount} قبل ما ياخد البضاعة.', { amount: money(view.goodsPiasters) })}</p>}
    {!view.payment && view.status === 'READY' && !cancelling && <p>{t('مستنيين المندوب يسجّل إنه دفع.')}</p>}
    {view.payment && <div><p>{view.payment.evidenceReference ? t('المندوب سجّل إنه دفع {amount} • مرجع {reference}', { amount: money(view.payment.amountPiasters), reference: view.payment.evidenceReference }) : t('المندوب سجّل إنه دفع {amount}', { amount: money(view.payment.amountPiasters) })}</p>{answer(view.payment, msg('استلمت المبلغ {amount}'))}</div>}
    {view.status === 'READY' && view.payment?.answer === 'CONFIRMED' && !cancelling &&
      <button className="primary" disabled={busy} onClick={() => void act('handover', { expectedVersion: view.version })}>{t('سلّمت البضاعة للمندوب')}</button>}
    {cancelling && <p className="portal-error">{t('الطلب ده بيتلغى. وقّف التجهيز، وشوف المطلوب منك تحت.')} {view.payment ? t('رجّع للمندوب الفلوس اللي دفعها، وأكّد لما ترجعلك البضاعة.') : t('أكّد لما البضاعة تبقى عندك.')}</p>}
    {view.refund && <div><p>{t('المندوب سجّل إنك رجّعتله {amount}', { amount: money(view.refund.amountPiasters) })}</p>{answer(view.refund, msg('أيوه، رجّعت للمندوب {amount}'))}</div>}
    {cancelling && (!view.payment || view.refund?.answer === 'CONFIRMED') &&
      <button disabled={busy} onClick={() => void act('returned', { expectedVersion: view.version })}>{t('البضاعة رجعت الفرع')}</button>}
  </section>;
}
