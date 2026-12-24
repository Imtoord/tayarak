'use client';
import { useI18n } from '../../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, WebSession } from '../web-session.mjs';
import { usePortalTask } from '../portal-task';
import { orderCode } from '../payments.mjs';
import { placeName } from '../names.mjs';
import { Badge } from '../ui';

/** Real orders a shop has not accepted within the owner's time limit (roadmap F3c), for staff to call the shop. */
type Late = { id: string; orderId: string; order: { createdAt: string }; branch: { label: string; vendor: { name: string } } };
export default function LiveOverdue({ session, expired, regionId, round = 0 }: { session: WebSession; expired: () => void; regionId: string; round?: number }) {
  const { t, date } = useI18n();
  const { error, run } = usePortalTask(expired);
  const [rows, setRows] = useState<Late[] | null>(null), [off, setOff] = useState(false);
  const load = useCallback(async () => {
    try { setRows(await session.request<Late[]>(`live/regions/${encodeURIComponent(regionId)}/overdue`)); setOff(false); }
    catch (e) { if (e instanceof ApiError && e.status === 503) { setOff(true); return; } throw e; }
  }, [session, regionId]);
  useEffect(() => { setOff(false); setRows(null); void run(load); const timer = setInterval(() => { if (document.visibilityState === 'visible') void run(load); }, 60000); return () => clearInterval(timer); }, [run, load, round]);
  if (off) return null;
  return <section className="stops-card" aria-label={t('محلات متأخرة في قبول طلبات حقيقية')}>
    <div className="section-head"><h2>{t('محلات لسه ماردّتش على طلب')}</h2>{!!rows?.length && <span className="count-pill">{rows.length}</span>}</div>
    {error && <p role="alert" className="portal-error">{t(error)}</p>}
    {rows && !rows.length && <p className="small-note">{t('كل المحلات ردّت في وقتها.')}</p>}
    {!!rows?.length && <ul className="line-items">{rows.map(r => <li key={r.id}><span><strong>{placeName(r.branch.vendor.name, r.branch.label)}</strong><small>{t('طلب {code}', { code: orderCode(r.orderId) })}</small></span><Badge tone="danger">{t('من {time}', { time: date(r.order.createdAt, 'time') })}</Badge></li>)}</ul>}
  </section>;
}
