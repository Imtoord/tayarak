'use client';
import { useI18n } from '../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import { AskForm, useAsk } from './inline-ask';
import { placeLine } from './names.mjs';
import { orderCode } from './payments.mjs';
import { usePortalTask } from './portal-task';
import { OrderPhotos } from './private-photo';
import { Badge, Empty, Skeleton } from './ui';
import type { WebSession } from './web-session.mjs';
import { liveReturnReason, liveReturnRefundState, liveReturnState, receiveQuestion, refundReversal, returnForm, returnFormProblem, riderFaultState, type LiveReturn, type ReturnFormKind } from './live-return-rules.mjs';

/**
 * Returns after delivery on real orders (docs/production/LIVE_COD.md). Staff approve or refuse with a note; the shop
 * confirms it has the goods back and whether they go back on sale. Owner decision D4: the shop then hands the customer
 * the goods value in cash and records it here; the customer confirms in the app (or staff, with written evidence). The
 * delivery fee is kept unless staff find the Rider at fault, which a second (finance) staff member decides.
 */
export default function LiveReturns({ session, expired, audience, regionId, round = 0 }: { session: WebSession; expired: () => void; audience: 'STAFF' | 'MERCHANT'; regionId?: string; /** The page's refresh button counts up: the list is read again. */ round?: number }) {
  const { t, money } = useI18n();
  const { busy, error, run } = usePortalTask(expired);
  const [rows, setRows] = useState<LiveReturn[] | null>(null);
  // B12: one open in-page form at a time (it replaced the browser's prompt()).
  const [form, setForm] = useState<{ id: string; kind: ReturnFormKind; value: string; problem: string | null } | null>(null);
  // 1.0.0 re-test: "goods received" is asked on the page too (it replaced the browser's confirm()).
  const asking = useAsk();
  // The rows this person already asked to cancel; the refund itself stays disputed until a second one approves.
  const [asked, setAsked] = useState<string[]>([]);
  const moneyRole = ['FINANCE', 'ADMIN', 'SUPER_ADMIN'].includes(session.actor?.role ?? '');
  const path = audience === 'STAFF' ? `live/regions/${encodeURIComponent(regionId ?? '')}/returns` : 'live/merchant/returns';
  const load = useCallback(async () => setRows(await session.request<LiveReturn[]>(path)), [session, path]);
  useEffect(() => { void run(load); }, [run, load, round]);
  const post = (row: LiveReturn, step: string, body: object) => run(async () => { await session.request(`live/returns/${encodeURIComponent(row.id)}/${step}`, { method: 'POST', key: crypto.randomUUID(), body: { expectedVersion: row.version, ...body } }); await load(); });
  const send = (path: string, body: object) => run(async () => { await session.request(path, { method: 'POST', key: crypto.randomUUID(), body }); await load(); });
  const open = (row: LiveReturn, kind: ReturnFormKind) => { asking.close(); setForm({ id: row.id, kind, value: '', problem: null }); };
  const submit = (row: LiveReturn) => {
    if (!form || form.id !== row.id) return;
    const problem = returnFormProblem(form.kind, form.value), value = form.value.trim();
    if (problem) { setForm({ ...form, problem }); return; }
    setForm(null);
    if (form.kind === 'approve' || form.kind === 'refuse') void post(row, 'decision', { approve: form.kind === 'approve', note: value });
    else if (form.kind === 'refund') void send(`live/returns/${encodeURIComponent(row.id)}/refund`, { amountPiasters: row.goodsPiasters, evidenceReference: value || null });
    else if (form.kind === 'onBehalf' && row.refund) void send(`live/ledger/${encodeURIComponent(row.refund.entryId)}/receiver-answer`, { answer: 'CONFIRMED', note: value });
    else if (form.kind === 'fault') void send('live/rider-faults', { orderId: row.orderId, liveReturnCaseId: row.id, reason: value });
  };
  const formOf = (row: LiveReturn) => {
    if (!form || form.id !== row.id) return null;
    const spec = returnForm(form.kind), field = `live-return-${row.id}-${form.kind}`;
    return <form className="return-form" noValidate onSubmit={e => { e.preventDefault(); submit(row); }}>
      {form.kind === 'refund' && <p>{t('سلّمت العميل {amount} كاش، قيمة البضاعة اللي رجعت؟ العميل هيأكد من التطبيق.', { amount: money(row.goodsPiasters) })}</p>}
      <label htmlFor={field}>{t(spec.label)}</label>
      {form.kind === 'refund'
        ? <input id={field} value={form.value} maxLength={spec.maxLength} autoFocus aria-invalid={!!form.problem} aria-describedby={form.problem ? `${field}-problem` : undefined} onChange={e => setForm({ ...form, value: e.target.value, problem: null })} />
        : <textarea id={field} value={form.value} maxLength={spec.maxLength} required autoFocus aria-invalid={!!form.problem} aria-describedby={form.problem ? `${field}-problem` : undefined} onChange={e => setForm({ ...form, value: e.target.value, problem: null })} />}
      {form.problem && <p id={`${field}-problem`} role="alert" className="portal-error">{t(form.problem)}</p>}
      <div className="button-row"><button className={form.kind === 'refuse' ? undefined : 'primary'} disabled={busy}>{t(spec.submit)}</button><button type="button" disabled={busy} onClick={() => setForm(null)}>{t('رجوع')}</button></div>
    </form>;
  };
  const receive = (row: LiveReturn, restock: boolean) => {
    const ask = receiveQuestion(restock);
    setForm(null);
    asking.open({ id: row.id, label: t(ask.question), submit: t(ask.submit), danger: !restock, send: () => void post(row, 'received', { restock }) });
  };
  const cancelRefund = (row: LiveReturn, entryId: string) => {
    setForm(null);
    asking.open({ id: row.id, field: 'note', label: t(refundReversal.question), submit: t(refundReversal.submit), danger: true,
      send: reason => void run(async () => { await session.request(`live/ledger/${encodeURIComponent(entryId)}/reversal-requests`, { method: 'POST', key: crypto.randomUUID(), body: { reason } }); setAsked(old => [...old, entryId]); await load(); }) });
  };
  return <section className="stops-card" aria-labelledby="live-returns-title"><h2 id="live-returns-title">{t('مرتجعات الطلبات الحقيقية')}</h2>
    {error && <p role="alert" className="portal-error">{t(error)}</p>}
    {!rows && busy && <Skeleton rows={1} />}
    {rows && !rows.length && <Empty icon="returns" title={t('مفيش مرتجعات للطلبات الحقيقية')}>{t('لما عميل يطلب يرجّع منتجات بعد الاستلام هتظهر هنا.')}</Empty>}
    {!!rows?.length && <p className="hint">{t('المحل بيرجّع قيمة البضاعة، ورسوم التوصيل مش بترجع إلا لو المندوب غلطان.')}</p>}
    {rows?.map(row => { const refundEntry = row.refundEntryId ?? row.refund?.entryId; return <article key={`${row.id}:${row.version}`} className="finance-journal">
      <header className="map-heading"><h3>{t('طلب')} <bdi dir="ltr">{orderCode(row.orderId)}</bdi></h3><Badge tone={row.state === 'REFUSED' ? 'danger' : row.state === 'RECEIVED' ? 'success' : 'warning'}>{t(liveReturnState(row.state))}</Badge></header>
      <p>{placeLine(row.shop)} • {t('السبب: {reason}', { reason: liveReturnReason(row.reason) })}{row.note ? ` • ${row.note}` : ''}</p>
      <OrderPhotos session={session} photos={row.photos} title={t('صور المشكلة')} />
      <ul className="line-items">{row.lines.map(line => <li key={line.orderItemId}><span>{line.name} × {line.qty}</span><bdi>{money(line.unitPricePiasters * line.qty)}</bdi></li>)}</ul>
      <p className="case-total"><span>{t('قيمة البضاعة المطلوب رجوعها')}</span><bdi>{money(row.goodsPiasters)}</bdi></p>
      <p><Badge tone={row.refundState === 'CONFIRMED' ? 'success' : row.refundState === 'DISPUTED' ? 'danger' : 'warning'}>{t(liveReturnRefundState(row.refundState))}</Badge>
        {row.refund && <> <bdi>{money(row.refund.amountPiasters)}</bdi>{row.refund.answeredBy === 'STAFF' ? ` • ${t('أكدها موظف بدليل')}` : ''}</>}</p>
      {row.riderFault && <p className="hint">{t(riderFaultState(row.riderFault.state))} • <bdi>{money(row.riderFault.feePiasters)}</bdi></p>}
      {row.events.length > 1 && <ol className="hint">{row.events.slice(1).map(e => <li key={e.version}>{t(liveReturnState(e.state))}{e.note ? `: ${e.note}` : ''}</li>)}</ol>}
      {/* Empty when nobody here has a step to take; the style then hides it. */}
      <div className="actions">
        {audience === 'STAFF' && row.state === 'REQUESTED' && session.actor?.role !== 'FINANCE' && <><button className="primary" disabled={busy} onClick={() => open(row, 'approve')}>{t('موافقة على الرجوع')}</button><button disabled={busy} onClick={() => open(row, 'refuse')}>{t('رفض')}</button></>}
        {audience === 'MERCHANT' && row.refundState === 'SHOP_TO_REFUND' && <button className="primary" disabled={busy} onClick={() => open(row, 'refund')}>{t('سجّل إني رجّعت الفلوس للعميل')}</button>}
        {audience === 'STAFF' && row.refundState === 'AWAITING_CUSTOMER' && session.actor?.role !== 'MERCHANT' && <button disabled={busy} onClick={() => open(row, 'onBehalf')}>{t('العميل أكد بالتليفون')}</button>}
        {audience === 'STAFF' && moneyRole && row.refundState === 'DISPUTED' && refundEntry && !asked.includes(refundEntry) && <button disabled={busy} onClick={() => cancelRefund(row, refundEntry)}>{t('اطلب إلغاء القيد')}</button>}
        {audience === 'STAFF' && ['APPROVED', 'RECEIVED'].includes(row.state) && !row.riderFault && <button disabled={busy} onClick={() => open(row, 'fault')}>{t('المندوب هو الغلطان')}</button>}
        {audience === 'MERCHANT' && row.state === 'APPROVED' && <><button className="primary" disabled={busy} onClick={() => receive(row, true)}>{t('استلمت البضاعة • ترجع للبيع')}</button><button disabled={busy} onClick={() => receive(row, false)}>{t('استلمت • مش هترجع للبيع')}</button></>}
      </div>
      {row.refundState === 'DISPUTED' && refundEntry && asked.includes(refundEntry) && <p role="status" className="hint">{t('طلب الإلغاء اتسجل. موظف تاني يوافق عليه من صفحة «عمولات الطلبات الحقيقية».')}</p>}
      {formOf(row)}
      <AskForm asking={asking} id={row.id} busy={busy} />
    </article>; })}
  </section>;
}
