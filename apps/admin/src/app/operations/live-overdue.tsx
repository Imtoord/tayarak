'use client';
import { useI18n } from '../../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, WebSession } from '../web-session.mjs';
import { usePortalTask } from '../portal-task';

/** Real orders a shop has not accepted within the owner's time limit (roadmap F3c), for staff to call the shop. */
type Late = { id: string; orderId: string; order: { createdAt: string }; branch: { label: string; vendor: { name: string } } };
export default function LiveOverdue({ session, expired, regionId }: { session: WebSession; expired: () => void; regionId: string }) {
  const { t, date } = useI18n();
  const { busy, error, run } = usePortalTask(expired);
  const [rows, setRows] = useState<Late[] | null>(null), [off, setOff] = useState(false);
  const load = useCallback(async () => {
    try { setRows(await session.request<Late[]>(`live/regions/${encodeURIComponent(regionId)}/overdue`)); setOff(false); }
    catch (e) { if (e instanceof ApiError && e.status === 503) { setOff(true); return; } throw e; }
  }, [session, regionId]);
  useEffect(() => { setOff(false); setRows(null); void run(load); const timer = setInterval(() => { if (document.visibilityState === 'visible') void run(load); }, 60000); return () => clearInterval(timer); }, [run, load]);
  if (off) return null;
  return <section className="stops-card" aria-label={t('محلات متأخرة في قبول طلبات حقيقية')}>
    <h2>{t('محلات متأخرة في قبول طلبات حقيقية')}</h2>
    {error && <p role="alert" className="portal-error">{t(error)}</p>}
    {rows && !rows.length && <p>{t('مفيش.')}</p>}
    <ul>{rows?.map(r => <li key={r.id}><span>{r.branch.vendor.name} • {r.branch.label}</span><span>{t('من')} {date(r.order.createdAt, 'time')}</span></li>)}</ul>
    <button disabled={busy} onClick={() => void run(load)}>{t('تحديث')}</button>
  </section>;
}
