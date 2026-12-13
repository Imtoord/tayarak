'use client';
import { useT } from '../l10n/provider';
import { useCallback, useEffect, useState } from 'react';
import { usePortalTask } from './portal-task';
import { Badge, Icon } from './ui';
import type { WebSession } from './web-session.mjs';

type Notice = { id: string; title: string; kind: string; resourceType?: string; orderCode?: string; createdAtCairo?: string; read: boolean };
type Page = { items: Notice[]; nextBefore: string | null };
/** What changed while the shop was busy. The orders above refresh by themselves. */
export default function Notifications({ session, expired }: { session: WebSession; expired: () => void }) {
  const t = useT();
  const { busy, error, run } = usePortalTask(expired), [page, setPage] = useState<Page | null>(null), [all, setAll] = useState(false);
  const load = useCallback(async (before?: string | null) => {
    try { const next = await session.request<Page>(`notifications${before ? `?before=${encodeURIComponent(before)}` : ''}`); setPage(old => before && old ? { ...next, items: [...old.items, ...next.items] } : next); }
    catch (e) { setPage(null); throw e; }
  }, [session]);
  useEffect(() => { void run(() => load()); const timer = setInterval(() => { if (document.visibilityState === 'visible') void run(() => load()); }, 60000); return () => clearInterval(timer); }, [run, load]);
  const fresh = page?.items.filter(row => !row.read) ?? [];
  return <section className="case-card notices" aria-label={t('الإشعارات')}><header className="map-heading"><h3>{t('الإشعارات')}</h3>{fresh.length > 0 && <Badge tone="danger">{t('{count} جديد', { count: fresh.length })}</Badge>}</header>
    {error && <p role="alert" className="portal-error">{t(error)}</p>}{page && !page.items.length && <p>{t('مفيش إشعارات دلوقتي.')}</p>}
    {!!page?.items.length && <ul className="line-items">{(all ? page.items : page.items.slice(0, 5)).map(row => <li key={row.id}><span>{row.read ? t(row.title) : <strong>{t(row.title)}</strong>}</span>{!row.read && <Badge tone="danger">{t('جديد')}</Badge>}</li>)}</ul>}
    <div className="button-row"><button disabled={busy} onClick={() => void run(() => load())}><Icon name="refresh" /><span className="label">{t('تحديث')}</span></button>{fresh.length > 0 && <button disabled={busy} onClick={() => void run(async () => { for (const row of fresh) await session.request(`notifications/${encodeURIComponent(row.id)}/read`, { method: 'POST' }); await load(); })}>{t('قريتهم كلهم')}</button>}{!all && (page?.items.length ?? 0) > 5 && <button onClick={() => setAll(true)}>{t('عرض الكل')}</button>}{all && page?.nextBefore && <button disabled={busy} onClick={() => void run(() => load(page!.nextBefore))}>{t('أقدم')}</button>}</div></section>;
}
