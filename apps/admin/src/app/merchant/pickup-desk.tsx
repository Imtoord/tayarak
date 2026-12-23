'use client';
import { useI18n } from '../../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, WebSession } from '../web-session.mjs';
import { usePortalTask } from '../portal-task';
import { AskForm, useAsk } from '../inline-ask';
import { noShowOpen, pickupClock } from '../pickup.mjs';

/**
 * «استلام من المحل» (docs/production/SHOP_PICKUP.md): the customer comes to the shop and pays it cash. The shop ends the
 * order with «العميل استلم ودفع», its own statement; the platform records no money. From two hours after ready the shop
 * may cancel for «العميل ما جاش», and the goods go back on the shelf.
 */
type View = { vendorOrderId: string; status: string; version: number; goodsPiasters: number; orderStatus: string; fulfilment?: string; readyBy?: string | null; readyAt?: string | null; noShowFrom?: string | null };

export default function PickupDesk({ session, vendorOrderId, revision, expired, changed }: { session: WebSession; vendorOrderId: string; revision: number; expired: () => void; changed: () => Promise<void> }) {
  const { t, money } = useI18n();
  const { busy, error, run } = usePortalTask(expired);
  const [view, setView] = useState<View | null>(null), [off, setOff] = useState(false);
  // Asked on the page under the card, like every other step that ends something (inline-ask.tsx).
  const asking = useAsk();
  const load = useCallback(async () => {
    try { setView(await session.request<View>(`live/vendor-orders/${encodeURIComponent(vendorOrderId)}`)); setOff(false); }
    catch (e) { if (e instanceof ApiError && [404, 503].includes(e.status)) { setOff(true); return; } throw e; }
  }, [session, vendorOrderId]);
  useEffect(() => { void run(load); }, [run, load, revision]);
  const act = (path: string) => run(async () => { await session.request(`live/vendor-orders/${encodeURIComponent(vendorOrderId)}/${path}`, { method: 'POST', key: crypto.randomUUID(), body: { expectedVersion: view!.version } }); await load(); await changed(); });
  if (off) return <p className="portal-error">{t('الطلبات الحقيقية مش مفتوحة في المنطقة دي دلوقتي.')}</p>;
  if (!view) return error ? <p role="alert" className="portal-error">{t(error)}</p> : null;
  if (['CANCELLED', 'RETURNED'].includes(view.status)) return <p>{t('الطلب اتلغى، والبضاعة رجعت للمخزون. محدش دفع فيه حاجة.')}</p>;
  if (view.status === 'DELIVERED') return <p>{t('العميل استلم الطلب ودفعلك. الطلب خلص.')}</p>;
  if (view.status !== 'READY' || view.orderStatus === 'CANCELLATION_REQUESTED') return error ? <p role="alert" className="portal-error">{t(error)}</p> : null;
  const late = noShowOpen(view.noShowFrom);
  return <section className="live-cash" aria-label={t('تسليم الطلب للعميل في المحل')}>
    {error && <p role="alert" className="portal-error">{t(error)}</p>}
    <p>{t('خد من العميل {amount} كاش وسلّمه الطلب. طيارك مش بتستلم الفلوس دي.', { amount: money(view.goodsPiasters) })}</p>
    <div className="actions">
      <button className="primary" disabled={busy} onClick={() => asking.open({ id: vendorOrderId, label: t('العميل استلم الطلب ودفعلك {amount}؟ الطلب هيخلص.', { amount: money(view.goodsPiasters) }), submit: t('أيوه، استلم ودفع'), send: () => void act('pickup-collected') })}>{t('العميل استلم ودفع')}</button>
      {late && <button disabled={busy} onClick={() => asking.open({ id: vendorOrderId, danger: true, label: t('هتلغي الطلب علشان العميل ما جاش؟ البضاعة هترجع للمخزون.'), submit: t('العميل ما جاش'), send: () => void act('pickup-no-show') })}>{t('العميل ما جاش')}</button>}
    </div>
    <AskForm asking={asking} id={vendorOrderId} busy={busy} />
    {!late && view.noShowFrom && <p className="small-note">{t('لو العميل ما جاش، تقدر تلغي الطلب من الساعة {time}.', { time: pickupClock(view.noShowFrom) })}</p>}
  </section>;
}
