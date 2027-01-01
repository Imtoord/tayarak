'use client';
import { useT } from '../l10n/provider';
import { useCallback, useEffect, useRef, useState } from 'react';
import { browserToken, connectBrowser, needsHomeScreen } from './browser-push.mjs';
import { newNotices, readySound, ring } from './notice-alert.mjs';
import { usePortalTask } from './portal-task';
import { Badge, Icon } from './ui';
import type { WebSession } from './web-session.mjs';

type Notice = { id: string; title: string; kind: string; resourceType?: string; orderCode?: string; createdAtCairo?: string; read: boolean };
type Page = { items: Notice[]; nextBefore: string | null };
/**
 * What changed while the shop was busy. The orders refresh by themselves. A new notice, such as a chat message, sounds
 * here. Once the person allows it, the server also tells this browser, so an alert arrives with the tab closed
 * (browser-push.mjs); where the server has that off, the open page shows the alert itself.
 * [clinic]: the notices of a clinic's bookings come with the others (docs/production/CLINICS.md).
 * [brief]: on the orders page only the question to allow alerts shows; the list is in the shop's settings.
 */
export default function Notifications({ session, expired, brief = false, clinic = false }: { session: WebSession; expired: () => void; brief?: boolean; clinic?: boolean }) {
  const t = useT();
  const { busy, error, run } = usePortalTask(expired), [page, setPage] = useState<Page | null>(null), [all, setAll] = useState(false);
  const [alerts, setAlerts] = useState<NotificationPermission | 'unsupported'>('unsupported'), seen = useRef<Set<string> | null>(null), last = useRef(0);
  const [pushed, setPushed] = useState(false), [iphone, setIphone] = useState(false), [tried, setTried] = useState<boolean | null>(null), byServer = useRef(false), tries = useRef(0);
  const connect = useCallback(async () => { tries.current++; try { byServer.current = await connectBrowser(session); } catch { byServer.current = false; } setPushed(byServer.current); }, [session]);
  const load = useCallback(async (before?: string | null) => {
    try { const next = await session.request<Page>(`notifications${clinic ? '?clinics=1' : ''}${before ? `${clinic ? '&' : '?'}before=${encodeURIComponent(before)}` : ''}`); setPage(old => before && old ? { ...next, items: [...old.items, ...next.items] } : next);
      if (before) return;
      // The shop's own taps come back as notices too; they are listed, without a sound.
      const { seen: known, fresh } = newNotices(seen.current, next.items), arrived = fresh.filter(row => !['VENDOR_STATUS', 'VENDOR_READY'].includes(row.kind)); seen.current = known;
      if (arrived.length) { ring(); if (!byServer.current && document.visibilityState !== 'visible' && 'Notification' in window && Notification.permission === 'granted') new Notification(t(arrived[0].title), { tag: 'tayarak-notice', body: arrived.length > 1 ? t('{count} جديد', { count: arrived.length }) : undefined }).onclick = () => window.focus(); } }
    catch (e) { setPage(null); throw e; }
  }, [session, t, clinic]);
  // Every 15 seconds; behind another tab too, at most once a minute, because that is when an alert is needed.
  useEffect(() => { const look = () => { last.current = Date.now(); void run(() => load()); /* A browser just installed is refused at first. */ if (!byServer.current && tries.current > 0 && tries.current < 6) void connect(); }; look(); const timer = setInterval(() => { if (document.visibilityState === 'visible' || Date.now() - last.current >= 55000) look(); }, 15000); return () => clearInterval(timer); }, [run, load, connect]);
  useEffect(() => { if ('Notification' in window) { setAlerts(Notification.permission); if (Notification.permission === 'granted') void connect(); } setIphone(needsHomeScreen()); window.addEventListener('pointerdown', readySound, { once: true }); return () => window.removeEventListener('pointerdown', readySound); }, [connect]);
  const allow = () => { readySound(); void Notification.requestPermission().then(answer => { setAlerts(answer); if (answer === 'granted') void connect(); }); };
  const test = () => void run(async () => { const token = await browserToken(); setTried(token ? (await session.request<{ sent: boolean }>('devices/test', { method: 'POST', body: { token } })).sent : false); });
  const ask = <>{alerts === 'default' && <p className="info-note alert-ask"><span>{clinic ? t('فعّل الإشعارات عشان الحجز الجديد يوصلك حتى لو الصفحة مقفولة.') : t('فعّل الإشعارات عشان الطلب الجديد يوصلك حتى لو الصفحة مقفولة.')}</span><button className="primary" onClick={allow}>{t('فعّل الإشعارات')}</button></p>}
    {alerts === 'denied' && <p className="small-note">{t('الإشعارات مقفولة من إعدادات المتصفح. دوس على القفل جنب العنوان واسمح بيها.')}</p>}
    {iphone && <p className="small-note">{t('على الآيفون: دوس «مشاركة» وبعدها «إضافة إلى الشاشة الرئيسية»، وافتح البوابة منها عشان الإشعارات توصلك.')}</p>}</>;
  if (brief) return ask;
  const fresh = page?.items.filter(row => !row.read) ?? [];
  return <section className="case-card notices" aria-label={t('الإشعارات')}><header className="map-heading"><h3>{t('الإشعارات')}</h3>{fresh.length > 0 && <Badge tone="danger">{t('{count} جديد', { count: fresh.length })}</Badge>}</header>
    {ask}
    {alerts === 'granted' && <p className="alert-state"><Badge tone={pushed ? 'success' : 'neutral'}>{pushed ? t('الإشعارات شغالة على المتصفح ده') : t('الإشعارات بتشتغل والصفحة مفتوحة بس')}</Badge>{pushed && <button disabled={busy} onClick={test}>{t('جرّب الإشعار')}</button>}</p>}
    {tried !== null && <p role="status" className="small-note">{tried ? t('اتبعت إشعار. لو مظهرش، راجع إشعارات المتصفح في إعدادات الجهاز.') : t('الإشعار متبعتش. حدّث الصفحة وجرب تاني.')}</p>}
    {error && <p role="alert" className="portal-error">{t(error)}</p>}{page && !page.items.length && <p>{t('مفيش إشعارات دلوقتي.')}</p>}
    {!!page?.items.length && <ul className="line-items">{(all ? page.items : page.items.slice(0, 5)).map(row => <li key={row.id}><span>{row.read ? t(row.title) : <strong>{t(row.title)}</strong>}{(row.orderCode || row.createdAtCairo) && <small>{row.orderCode && t('طلب {code}', { code: row.orderCode })}{row.orderCode && row.createdAtCairo && ' • '}{row.createdAtCairo}</small>}</span>{!row.read && <Badge tone="danger">{t('جديد')}</Badge>}</li>)}</ul>}
    <div className="button-row"><button disabled={busy} onClick={() => void run(() => load())}><Icon name="refresh" /><span className="label">{t('تحديث')}</span></button>{fresh.length > 0 && <button disabled={busy} onClick={() => void run(async () => { for (const row of fresh) await session.request(`notifications/${encodeURIComponent(row.id)}/read`, { method: 'POST' }); await load(); })}>{t('قريتهم كلهم')}</button>}{!all && (page?.items.length ?? 0) > 5 && <button onClick={() => setAll(true)}>{t('عرض الكل')}</button>}{all && page?.nextBefore && <button disabled={busy} onClick={() => void run(() => load(page!.nextBefore))}>{t('أقدم')}</button>}</div></section>;
}
