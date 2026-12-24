'use client';
import { msg } from '../../l10n/text.mjs';
import { useI18n } from '../../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, WebSession } from '../web-session.mjs';
import { usePortalTask } from '../portal-task';
import { AskForm, useAsk } from '../inline-ask';
import { Badge, Icon } from '../ui';

/**
 * A real cash-on-delivery shop order: what the Rider recorded, a way to say it is wrong, and returns. The shop confirms
 * no payment: the Rider pays and takes the goods in one tap. Until there is something to say it takes no room.
 */
type Entry = { id: string; amountPiasters: number; evidenceReference: string | null; recordedAt: string; answer: 'CONFIRMED' | 'DISPUTED' | null };
type View = { vendorOrderId: string; status: string; version: number; goodsPiasters: number; shopDiscountPiasters?: number; toReceivePiasters?: number; orderStatus: string; payment: Entry | null; refund: Entry | null };

export default function LiveCash({ session, vendorOrderId, revision, expired, changed }: { session: WebSession; vendorOrderId: string; revision: number; expired: () => void; changed: () => Promise<void> }) {
  const { t, money } = useI18n();
  const { busy, error, run } = usePortalTask(expired);
  const [view, setView] = useState<View | null>(null), [off, setOff] = useState(false);
  // 1.0.0 re-test: the dispute is asked on the page, not in the browser's prompt().
  const asking = useAsk();
  const load = useCallback(async () => {
    try { setView(await session.request<View>(`live/vendor-orders/${encodeURIComponent(vendorOrderId)}`)); setOff(false); }
    catch (e) { if (e instanceof ApiError && [404, 503].includes(e.status)) { setOff(true); return; } throw e; }
  }, [session, vendorOrderId]);
  // Read again with every refresh of the orders: the Rider's payment or a cancellation changes what the shop may do.
  useEffect(() => { void run(load); }, [run, load, revision]);
  const act = (path: string, body: object) => run(async () => { await session.request(`live/vendor-orders/${encodeURIComponent(vendorOrderId)}/${path}`, { method: 'POST', key: crypto.randomUUID(), body }); await load(); await changed(); });
  if (off) return <p className="portal-error">{t('الطلبات الحقيقية مش مفتوحة في المنطقة دي دلوقتي.')}</p>;
  if (!view) return error ? <p role="alert" className="portal-error">{t(error)}</p> : null;
  const ended = ['CANCELLED', 'RETURNED'].includes(view.status), cancelling = !ended && view.orderStatus === 'CANCELLATION_REQUESTED';
  const answer = (entry: Entry, confirm: string) => entry.answer
    ? <Badge tone={entry.answer === 'CONFIRMED' ? 'success' : 'danger'}>{entry.answer === 'CONFIRMED' ? t('أكدت الاستلام') : t('اعترضت')}</Badge>
    : <div className="actions">
        <button className="primary" disabled={busy} onClick={() => void act('answer', { entryId: entry.id, answer: 'CONFIRMED' })}>{t(confirm, { amount: money(entry.amountPiasters) })}</button>
        <button disabled={busy} onClick={() => asking.open({ id: entry.id, field: 'note', danger: true, label: t('إيه المشكلة في المبلغ؟'), submit: t('تسجيل الاعتراض'), send: note => void act('answer', { entryId: entry.id, answer: 'DISPUTED', note }) })}>{t('المبلغ مش مظبوط')}</button>
        <AskForm asking={asking} id={entry.id} busy={busy} />
      </div>;
  const dispute = (entry: Entry) => entry.answer
    ? entry.answer === 'DISPUTED' && <p><Badge tone="danger">{t('اعترضت')}</Badge> {t('الإدارة هتراجع وترد عليك في «المساعدة».')}</p>
    : <><button className="link-button" disabled={busy} onClick={() => asking.open({ id: entry.id, field: 'note', danger: true, label: t('إيه اللي حصل؟ الإدارة هتراجع.'), submit: t('ابعت للإدارة'), send: note => void act('answer', { entryId: entry.id, answer: 'DISPUTED', note }) })}>{t('فيه مشكلة')}</button><AskForm asking={asking} id={entry.id} busy={busy} /></>;
  // A code the shop funds took its discount off this order: the Rider pays the shop the goods minus it.
  const discount = view.shopDiscountPiasters ?? 0;
  // Ready and not paid yet: the card says what the Rider will pay the shop for the goods when taking them (design v5).
  const waiting = view.status === 'READY' && !view.payment && !ended && !cancelling && !discount;
  if (!error && !ended && !cancelling && !view.payment && !view.refund && !discount && !waiting) return null;
  return <section className="live-cash" aria-label={t('فلوس الطلب الحقيقي')}>
    {error && <p role="alert" className="portal-error">{t(error)}</p>}
    {waiting && <p className="rider-strip"><Icon name="rider" /><span>{t('مستني المندوب. هيدفعلك {amount} كاش تمن البضاعة وهو بيستلم.', { amount: money(view.toReceivePiasters ?? view.goodsPiasters) })}</span></p>}
    {discount > 0 && !ended && <p>{t('العميل استخدم كود خصم على حسابك: {discount}. المندوب هيدفعلك {amount}.', { discount: money(discount), amount: money(view.toReceivePiasters ?? view.goodsPiasters - discount) })}</p>}
    {ended && <p>{view.payment ? t('الطلب اتلغى، والبضاعة رجعت للمخزون.') : t('الطلب اتلغى، والبضاعة رجعت للمخزون. محدش دفع فيه حاجة.')}</p>}
    {view.payment && <div><p>{view.payment.evidenceReference ? t('المندوب دفع {amount} • مرجع {reference}', { amount: money(view.payment.amountPiasters), reference: view.payment.evidenceReference }) : t('المندوب دفع {amount}', { amount: money(view.payment.amountPiasters) })}</p>{dispute(view.payment)}</div>}
    {view.status === 'READY' && view.payment && view.payment.answer !== 'DISPUTED' && !cancelling &&
      <button className="primary" disabled={busy} onClick={() => void act('handover', { expectedVersion: view.version })}>{t('سلّمت البضاعة للمندوب')}</button>}
    {cancelling && <p>{view.payment ? t('رجّع للمندوب الفلوس اللي دفعها، وأكّد لما ترجعلك البضاعة.') : t('أكّد لما البضاعة تبقى عندك.')}</p>}
    {view.refund && <div><p>{t('المندوب سجّل إنك رجّعتله {amount}', { amount: money(view.refund.amountPiasters) })}</p>{answer(view.refund, msg('أيوه، رجّعت للمندوب {amount}'))}</div>}
    {cancelling && (!view.payment || view.refund?.answer === 'CONFIRMED') &&
      <button className="primary" disabled={busy} onClick={() => void act('returned', { expectedVersion: view.version })}>{t('البضاعة رجعت الفرع')}</button>}
  </section>;
}
