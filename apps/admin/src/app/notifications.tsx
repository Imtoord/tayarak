'use client';
import { useCallback, useEffect, useState } from 'react';
import { usePortalTask } from './portal-task';
import { Badge, Icon } from './ui';
import type { WebSession } from './web-session.mjs';

type Notice = { id: string; title: string; kind: string; resourceType?: string; orderCode?: string; createdAtCairo?: string; read: boolean };
type Page = { items: Notice[]; nextBefore: string | null };
/** What changed while the shop was busy. The orders above refresh by themselves. */
export default function Notifications({ session, expired }: { session: WebSession; expired: () => void }) {
  const { busy, error, run } = usePortalTask(expired), [page, setPage] = useState<Page | null>(null), [all, setAll] = useState(false);
  const load = useCallback(async (before?: string | null) => {
    try { const next = await session.request<Page>(`notifications${before ? `?before=${encodeURIComponent(before)}` : ''}`); setPage(old => before && old ? { ...next, items: [...old.items, ...next.items] } : next); }
    catch (e) { setPage(null); throw e; }
  }, [session]);
  useEffect(() => { void run(() => load()); const timer = setInterval(() => { if (document.visibilityState === 'visible') void run(() => load()); }, 60000); return () => clearInterval(timer); }, [run, load]);
  const fresh = page?.items.filter(row => !row.read) ?? [];
  return <section className="panel notices" aria-label="الإشعارات"><header className="map-heading"><h3>الإشعارات</h3>{fresh.length > 0 && <Badge tone="danger">{fresh.length} جديد</Badge>}</header>
    {error && <p role="alert" className="portal-error">{error}</p>}{page && !page.items.length && <p>مفيش إشعارات دلوقتي.</p>}
    {!!page?.items.length && <ul className="line-items">{(all ? page.items : page.items.slice(0, 5)).map(row => <li key={row.id}><span>{row.read ? row.title : <strong>{row.title}</strong>}</span>{!row.read && <Badge tone="danger">جديد</Badge>}</li>)}</ul>}
    <div className="button-row"><button disabled={busy} onClick={() => void run(() => load())}><Icon name="refresh" />تحديث</button>{fresh.length > 0 && <button disabled={busy} onClick={() => void run(async () => { for (const row of fresh) await session.request(`notifications/${encodeURIComponent(row.id)}/read`, { method: 'POST' }); await load(); })}>قريتهم كلهم</button>}{!all && (page?.items.length ?? 0) > 5 && <button onClick={() => setAll(true)}>عرض الكل</button>}{all && page?.nextBefore && <button disabled={busy} onClick={() => void run(() => load(page!.nextBefore))}>أقدم</button>}</div></section>;
}
