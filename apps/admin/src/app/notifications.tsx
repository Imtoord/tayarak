'use client';
import { useT } from '../l10n/provider';
import { useCallback, useEffect, useRef, useState } from 'react';
import { newNotices, readySound, ring } from './notice-alert.mjs';
import { usePortalTask } from './portal-task';
import { Badge, Icon } from './ui';
import type { WebSession } from './web-session.mjs';

type Notice = { id: string; title: string; kind: string; resourceType?: string; orderCode?: string; createdAtCairo?: string; read: boolean };
type Page = { items: Notice[]; nextBefore: string | null };
/**
 * What changed while the shop was busy. The orders above refresh by themselves. A new notice, such as a chat message,
 * sounds here and, where the browser allows it, shows on the desktop while this tab is behind another one.
 */
export default function Notifications({ session, expired }: { session: WebSession; expired: () => void }) {
  const t = useT();
  const { busy, error, run } = usePortalTask(expired), [page, setPage] = useState<Page | null>(null), [all, setAll] = useState(false);
  const [alerts, setAlerts] = useState<NotificationPermission | 'unsupported'>('unsupported'), seen = useRef<Set<string> | null>(null), last = useRef(0);
  const load = useCallback(async (before?: string | null) => {
    try { const next = await session.request<Page>(`notifications${before ? `?before=${encodeURIComponent(before)}` : ''}`); setPage(old => before && old ? { ...next, items: [...old.items, ...next.items] } : next);
      if (before) return;
      const { seen: known, fresh: arrived } = newNotices(seen.current, next.items); seen.current = known;
      if (arrived.length) { ring(); if (document.visibilityState !== 'visible' && 'Notification' in window && Notification.permission === 'granted') new Notification(t(arrived[0].title), { tag: 'tayarak-notice', body: arrived.length > 1 ? t('{count} جديد', { count: arrived.length }) : undefined }).onclick = () => window.focus(); } }
    catch (e) { setPage(null); throw e; }
  }, [session, t]);
  // Every 15 seconds; behind another tab too, at most once a minute, because that is when an alert is needed.
  useEffect(() => { const look = () => { last.current = Date.now(); void run(() => load()); }; look(); const timer = setInterval(() => { if (document.visibilityState === 'visible' || Date.now() - last.current >= 55000) look(); }, 15000); return () => clearInterval(timer); }, [run, load]);
  useEffect(() => { if ('Notification' in window) setAlerts(Notification.permission); window.addEventListener('pointerdown', readySound, { once: true }); return () => window.removeEventListener('pointerdown', readySound); }, []);
  const fresh = page?.items.filter(row => !row.read) ?? [];
  return <section className="case-card notices" aria-label={t('الإشعارات')}><header className="map-heading"><h3>{t('الإشعارات')}</h3>{fresh.length > 0 && <Badge tone="danger">{t('{count} جديد', { count: fresh.length })}</Badge>}</header>
    {alerts === 'default' && <p className="info-note">{t('فعّل التنبيهات عشان توصلك الرسايل والطلبات وإنت فاتح صفحة تانية.')} <button onClick={() => { readySound(); void Notification.requestPermission().then(setAlerts); }}>{t('فعّل التنبيهات')}</button></p>}{alerts === 'denied' && <p className="small-note">{t('التنبيهات مقفولة من إعدادات المتصفح. الصوت بس هو اللي هيشتغل.')}</p>}
    {error && <p role="alert" className="portal-error">{t(error)}</p>}{page && !page.items.length && <p>{t('مفيش إشعارات دلوقتي.')}</p>}
    {!!page?.items.length && <ul className="line-items">{(all ? page.items : page.items.slice(0, 5)).map(row => <li key={row.id}><span>{row.read ? t(row.title) : <strong>{t(row.title)}</strong>}</span>{!row.read && <Badge tone="danger">{t('جديد')}</Badge>}</li>)}</ul>}
    <div className="button-row"><button disabled={busy} onClick={() => void run(() => load())}><Icon name="refresh" /><span className="label">{t('تحديث')}</span></button>{fresh.length > 0 && <button disabled={busy} onClick={() => void run(async () => { for (const row of fresh) await session.request(`notifications/${encodeURIComponent(row.id)}/read`, { method: 'POST' }); await load(); })}>{t('قريتهم كلهم')}</button>}{!all && (page?.items.length ?? 0) > 5 && <button onClick={() => setAll(true)}>{t('عرض الكل')}</button>}{all && page?.nextBefore && <button disabled={busy} onClick={() => void run(() => load(page!.nextBefore))}>{t('أقدم')}</button>}</div></section>;
}
