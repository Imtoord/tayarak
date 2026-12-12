'use client';
import { useI18n } from '../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import { usePortalTask } from './portal-task';
import { Badge, Empty } from './ui';
import type { WebSession } from './web-session.mjs';
import { liveReturnReason, liveReturnState, type LiveReturn } from './live-return-rules.mjs';

/**
 * Returns after delivery on real orders (docs/production/LIVE_COD.md). Staff approve or refuse with a note; the shop
 * confirms it has the goods back and whether they go back on sale. Nothing here moves money: the refund is owner
 * decision D4, so the card shows only the value of the goods asked back.
 */
export default function LiveReturns({ session, expired, audience, regionId }: { session: WebSession; expired: () => void; audience: 'STAFF' | 'MERCHANT'; regionId?: string }) {
  const { t, money } = useI18n();
  const { busy, error, run } = usePortalTask(expired);
  const [rows, setRows] = useState<LiveReturn[] | null>(null);
  const path = audience === 'STAFF' ? `live/regions/${encodeURIComponent(regionId ?? '')}/returns` : 'live/merchant/returns';
  const load = useCallback(async () => setRows(await session.request<LiveReturn[]>(path)), [session, path]);
  useEffect(() => { void run(load); }, [run, load]);
  const post = (row: LiveReturn, step: string, body: object) => run(async () => { await session.request(`live/returns/${encodeURIComponent(row.id)}/${step}`, { method: 'POST', key: crypto.randomUUID(), body: { expectedVersion: row.version, ...body } }); await load(); });
  const decide = (row: LiveReturn, approve: boolean) => {
    const note = window.prompt(approve ? t('ليه الموافقة؟ (هتتسجل في سجل المرتجع)') : t('ليه الرفض؟ (العميل هيشوف إن الطلب اترفض)'));
    if (note?.trim()) void post(row, 'decision', { approve, note: note.trim() });
  };
  const receive = (row: LiveReturn, restock: boolean) => {
    if (window.confirm(restock ? t('البضاعة رجعت سليمة وهترجع للبيع؟ المخزون هيزيد بالكمية دي مرة واحدة.') : t('البضاعة رجعت بس مش هترجع للبيع (تالفة أو منتهية)؟'))) void post(row, 'received', { restock });
  };
  return <section className="stops-card" aria-labelledby="live-returns-title"><h2 id="live-returns-title">{t('مرتجعات الطلبات الحقيقية')}</h2>
    {error && <p role="alert" className="portal-error">{t(error)}</p>}
    {rows && !rows.length && <Empty title={t('مفيش مرتجعات للطلبات الحقيقية')}>{t('لما عميل يطلب يرجّع منتجات بعد الاستلام هتظهر هنا.')}</Empty>}
    {rows?.map(row => <article key={`${row.id}:${row.version}`} className="finance-journal">
      <p><strong>{row.shop}</strong> <Badge tone={row.state === 'REFUSED' ? 'danger' : row.state === 'RECEIVED' ? 'success' : 'warning'}>{t(liveReturnState(row.state))}</Badge></p>
      <p>{t('السبب: {reason}', { reason: liveReturnReason(row.reason) })}{row.note ? ` • ${row.note}` : ''}</p>
      <ul className="line-items">{row.lines.map(line => <li key={line.orderItemId}><span>{line.name} × {line.qty}</span><bdi>{money(line.unitPricePiasters * line.qty)}</bdi></li>)}</ul>
      <p>{t('قيمة البضاعة المطلوب رجوعها:')} <bdi>{money(row.goodsPiasters)}</bdi>. <span className="hint">{t('رد الفلوس للعميل مش بيتسجل هنا: مستني قرار صاحب المشروع (D4).')}</span></p>
      {row.events.length > 1 && <ol className="hint">{row.events.slice(1).map(e => <li key={e.version}>{t(liveReturnState(e.state))}{e.note ? `: ${e.note}` : ''}</li>)}</ol>}
      <div className="actions">
        {audience === 'STAFF' && row.state === 'REQUESTED' && session.actor?.role !== 'FINANCE' && <><button className="primary" disabled={busy} onClick={() => decide(row, true)}>{t('موافقة على الرجوع')}</button><button disabled={busy} onClick={() => decide(row, false)}>{t('رفض')}</button></>}
        {audience === 'MERCHANT' && row.state === 'APPROVED' && <><button className="primary" disabled={busy} onClick={() => receive(row, true)}>{t('استلمت البضاعة • ترجع للبيع')}</button><button disabled={busy} onClick={() => receive(row, false)}>{t('استلمت • مش هترجع للبيع')}</button></>}
      </div>
    </article>)}
  </section>;
}
