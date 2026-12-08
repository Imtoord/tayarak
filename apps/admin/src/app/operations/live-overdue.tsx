'use client';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, WebSession } from '../web-session.mjs';
import { usePortalTask } from '../portal-task';

/** Real orders a shop has not accepted within the owner's time limit (roadmap F3c), for staff to call the shop. */
type Late = { id: string; orderId: string; order: { createdAt: string }; branch: { label: string; vendor: { name: string } } };
export default function LiveOverdue({ session, expired, regionId }: { session: WebSession; expired: () => void; regionId: string }) {
  const { busy, error, run } = usePortalTask(expired);
  const [rows, setRows] = useState<Late[] | null>(null), [off, setOff] = useState(false);
  const load = useCallback(async () => {
    try { setRows(await session.request<Late[]>(`live/regions/${encodeURIComponent(regionId)}/overdue`)); }
    catch (e) { if (e instanceof ApiError && e.status === 503) { setOff(true); return; } throw e; }
  }, [session, regionId]);
  useEffect(() => { setOff(false); setRows(null); void run(load); const t = setInterval(() => { if (document.visibilityState === 'visible') void run(load); }, 60000); return () => clearInterval(t); }, [run, load]);
  if (off) return null;
  return <section className="stops-card" aria-label="محلات متأخرة في قبول طلبات حقيقية">
    <h2>محلات متأخرة في قبول طلبات حقيقية</h2>
    {error && <p role="alert" className="portal-error">{error}</p>}
    {rows && !rows.length && <p>مفيش.</p>}
    <ul>{rows?.map(r => <li key={r.id}><span>{r.branch.vendor.name} • {r.branch.label}</span><span>من {new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', timeStyle: 'short' }).format(new Date(r.order.createdAt))}</span></li>)}</ul>
    <button disabled={busy} onClick={() => void run(load)}>تحديث</button>
  </section>;
}
