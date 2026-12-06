'use client';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, egp, WebSession } from '../web-session.mjs';
import { usePortalTask } from '../portal-task';
import { Badge } from '../ui';

/** A real cash-on-delivery shop order (roadmap F3i): the Rider's payment, the shop's answer, the handover and returns. */
type Entry = { id: string; amountPiasters: number; evidenceReference: string | null; recordedAt: string; answer: 'CONFIRMED' | 'DISPUTED' | null };
type View = { vendorOrderId: string; status: string; version: number; goodsPiasters: number; orderStatus: string; payment: Entry | null; refund: Entry | null };

export default function LiveCash({ session, vendorOrderId, expired, changed }: { session: WebSession; vendorOrderId: string; expired: () => void; changed: () => Promise<void> }) {
  const { busy, error, run } = usePortalTask(expired);
  const [view, setView] = useState<View | null>(null), [off, setOff] = useState(false);
  const load = useCallback(async () => {
    try { setView(await session.request<View>(`live/vendor-orders/${encodeURIComponent(vendorOrderId)}`)); }
    catch (e) { if (e instanceof ApiError && [404, 503].includes(e.status)) { setOff(true); return; } throw e; }
  }, [session, vendorOrderId]);
  useEffect(() => { void run(load); }, [run, load]);
  const act = (path: string, body: object) => run(async () => { await session.request(`live/vendor-orders/${encodeURIComponent(vendorOrderId)}/${path}`, { method: 'POST', key: crypto.randomUUID(), body }); await load(); await changed(); });
  if (off) return <p className="portal-error">الطلبات الحقيقية مش مفتوحة في المنطقة دي دلوقتي.</p>;
  if (!view) return <p role="status">{busy ? 'جاري التحميل…' : ''}</p>;
  const cancelling = view.orderStatus === 'CANCELLATION_REQUESTED';
  const answer = (entry: Entry, what: string) => entry.answer
    ? <Badge tone={entry.answer === 'CONFIRMED' ? 'success' : 'danger'}>{entry.answer === 'CONFIRMED' ? 'أكدت الاستلام' : 'اعترضت'}</Badge>
    : <div className="actions">
        <button className="primary" disabled={busy} onClick={() => void act('answer', { entryId: entry.id, answer: 'CONFIRMED' })}>استلمت {what} {egp(entry.amountPiasters)}</button>
        <button disabled={busy} onClick={() => { const note = window.prompt('إيه المشكلة في المبلغ؟'); if (note) void act('answer', { entryId: entry.id, answer: 'DISPUTED', note }); }}>المبلغ مش مظبوط</button>
      </div>;
  return <section className="live-cash" aria-label="فلوس الطلب الحقيقي">
    <h4>كاش عند الاستلام <Badge tone="info">طلب حقيقي</Badge></h4>
    {error && <p role="alert" className="portal-error">{error}</p>}
    <p>المندوب هيدفع للفرع <bdi>{egp(view.goodsPiasters)}</bdi> قبل ما ياخد البضاعة.</p>
    {!view.payment && view.status === 'READY' && <p>مستنيين المندوب يسجّل إنه دفع.</p>}
    {view.payment && <div><p>المندوب سجّل إنه دفع <bdi>{egp(view.payment.amountPiasters)}</bdi>{view.payment.evidenceReference ? ` • مرجع ${view.payment.evidenceReference}` : ''}</p>{answer(view.payment, 'المبلغ')}</div>}
    {view.status === 'READY' && view.payment?.answer === 'CONFIRMED' && !cancelling &&
      <button className="primary" disabled={busy} onClick={() => void act('handover', { expectedVersion: view.version })}>سلّمت البضاعة للمندوب</button>}
    {cancelling && <p className="portal-error">الطلب اتلغى. {view.payment ? 'رجّع للمندوب الفلوس اللي دفعها، وأكّد لما ترجعلك البضاعة.' : 'أكّد لما البضاعة تبقى عندك.'}</p>}
    {view.refund && <div><p>المندوب سجّل إنك رجّعتله <bdi>{egp(view.refund.amountPiasters)}</bdi></p>{answer(view.refund, 'رجّعت')}</div>}
    {cancelling && !['RETURNED', 'CANCELLED'].includes(view.status) && (!view.payment || view.refund?.answer === 'CONFIRMED') &&
      <button disabled={busy} onClick={() => void act('returned', { expectedVersion: view.version })}>البضاعة رجعت الفرع</button>}
  </section>;
}
