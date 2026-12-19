'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useT } from '../l10n/provider';
import { connectBrowser, needsHomeScreen } from './browser-push.mjs';
import { arrivedSince, countsByHref, inboxLabels, parseInbox, type Inbox } from './inbox.mjs';
import { readySound, ring } from './notice-alert.mjs';
import { Icon } from './ui';
import type { WebSession } from './web-session.mjs';

/**
 * The admin's bell (docs/production/STAFF_INBOX.md): how many things wait for a decision, each opening its screen.
 * It looks every 30 seconds, rings when something new arrives, and once the admin allows alerts the server also tells
 * this browser with the tab closed (management/inbox.ts). Where the server has browser alerts off, the open page shows
 * the alert itself.
 */
/** The last look survives moving between screens, so a new screen does not ring for what was already counted. */
let remembered: { session: WebSession; inbox: Inbox } | null = null;
export default function InboxBell({ session, onCounts }: { session: WebSession; onCounts?: (href: string, count: number) => void }) {
  const t = useT();
  const [inbox, setInbox] = useState<Inbox | null>(remembered?.session === session ? remembered.inbox : null), [open, setOpen] = useState(false), [failed, setFailed] = useState(false);
  const [alerts, setAlerts] = useState<NotificationPermission | 'unsupported'>('unsupported'), [pushed, setPushed] = useState(false), [iphone, setIphone] = useState(false);
  const router = useRouter(), byServer = useRef(false), box = useRef<HTMLDivElement>(null), panel = useId(), shown = useRef<string[]>([]);
  // The same counts beside the menu's links (design v5): one number per screen, and a screen with nothing left goes back to none.
  useEffect(() => {
    if (!inbox || !onCounts) return;
    const byHref = countsByHref(inbox);
    for (const href of new Set([...shown.current, ...Object.keys(byHref)])) onCounts(href, byHref[href] ?? 0);
    shown.current = Object.keys(byHref);
  }, [inbox, onCounts]);
  const connect = useCallback(async () => { try { byServer.current = await connectBrowser(session); } catch { byServer.current = false; } setPushed(byServer.current); }, [session]);
  const load = useCallback(async () => {
    try {
      const next = parseInbox(await session.request('admin/inbox')), arrived = arrivedSince(remembered?.session === session ? remembered.inbox : null, next);
      remembered = { session, inbox: next }; setInbox(next); setFailed(false);
      if (arrived.length) {
        ring();
        if (!byServer.current && document.visibilityState !== 'visible' && 'Notification' in window && Notification.permission === 'granted') new Notification(t(inboxLabels[arrived[0]]), { tag: `staff-${arrived[0]}`, dir: 'rtl', lang: 'ar', icon: '/icons/portal-192.png' });
      }
    } catch { setFailed(true); }
  }, [session, t]);
  useEffect(() => { void load(); const timer = setInterval(() => void load(), 30_000); return () => clearInterval(timer); }, [load]);
  useEffect(() => {
    if ('Notification' in window) { setAlerts(Notification.permission); if (Notification.permission === 'granted') void connect(); }
    setIphone(needsHomeScreen()); window.addEventListener('pointerdown', readySound, { once: true });
    return () => window.removeEventListener('pointerdown', readySound);
  }, [connect]);
  // A touched alert asks this tab to open its screen (public/sw.js), keeping the sign-in that lives in the tab.
  useEffect(() => {
    const worker = navigator.serviceWorker;
    if (!worker) return;
    const go = (event: MessageEvent) => { const url = event.data?.url; if (event.data?.type === 'tayarak-open' && typeof url === 'string' && /^\/[a-z/-]*$/.test(url)) router.push(url); };
    worker.addEventListener('message', go);
    return () => worker.removeEventListener('message', go);
  }, [router]);
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', key); };
  }, [open]);
  const allow = () => { readySound(); void Notification.requestPermission().then(answer => { setAlerts(answer); if (answer === 'granted') void connect(); }); };
  const total = inbox?.total ?? 0;
  return <div className="inbox" ref={box}>
    <button type="button" className="inbox-button" aria-expanded={open} aria-controls={panel} aria-label={total ? t('مستنياك {count} حاجة', { count: total }) : t('مفيش حاجة مستنياك')} onClick={() => { readySound(); setOpen(value => !value); if (!open) void load(); }}>
      <Icon name="bell" />{total > 0 && <span className="inbox-count" aria-hidden="true">{total > 99 ? '99+' : total}</span>}
    </button>
    {open && <section id={panel} className="inbox-panel" aria-label={t('مستني قرارك')}>
      <h2>{t('مستني قرارك')}</h2>
      {failed && <p role="alert" className="portal-error">{t('مقدرناش نجيب الجديد. هنحاول تاني بعد شوية.')}</p>}
      {inbox && !inbox.items.length && <p className="small-note">{t('مفيش حاجة مستنياك دلوقتي.')}</p>}
      {!!inbox?.items.length && <ul>{inbox.items.map(row => <li key={row.key}><Link href={row.href} onClick={() => setOpen(false)}><span>{t(inboxLabels[row.key])}</span><strong>{row.count}</strong></Link></li>)}</ul>}
      <div className="inbox-alerts">
        {alerts === 'default' && <><p className="small-note">{t('فعّل الإشعارات عشان أي حاجة جديدة توصلك حتى لو الصفحة مقفولة.')}</p><button className="primary" onClick={allow}>{t('فعّل الإشعارات')}</button></>}
        {alerts === 'granted' && <p className="small-note">{pushed ? t('الإشعارات شغالة على المتصفح ده') : t('الإشعارات بتشتغل والصفحة مفتوحة بس')}</p>}
        {alerts === 'denied' && <p className="small-note">{t('الإشعارات مقفولة من إعدادات المتصفح. دوس على القفل جنب العنوان واسمح بيها.')}</p>}
        {iphone && <p className="small-note">{t('على الآيفون: دوس «مشاركة» وبعدها «إضافة إلى الشاشة الرئيسية»، وافتح البوابة منها عشان الإشعارات توصلك.')}</p>}
      </div>
    </section>}
  </div>;
}
