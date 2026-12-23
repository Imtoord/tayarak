// Tells the shop about a new order, and the admin about what waits for a decision, while the portal's tab is closed
// (docs/production/PUSH.md, STAFF_INBOX.md). It keeps nothing, caches nothing and answers no page request: only an
// alert, and the way back to the portal.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
/** Only one of the portal's own pages; anything else opens the shop's orders. */
const page = url => typeof url === 'string' && /^\/[a-z/-]*$/.test(url) ? url : '/merchant';
self.addEventListener('push', event => {
  let notice = {};
  try { notice = event.data.json(); } catch { /* an unreadable message still says that something is waiting */ }
  const title = typeof notice.title === 'string' && notice.title ? notice.title : 'في تحديث جديد على طيارك';
  event.waitUntil(self.registration.showNotification(title, {
    tag: typeof notice.tag === 'string' ? notice.tag : 'tayarak', renotify: true, dir: 'rtl', lang: 'ar', icon: '/icons/portal-192.png', badge: '/icons/badge-96.png', vibrate: [200, 100, 200],
    // A new order waits for an answer, so it stays on the screen until someone touches it.
    requireInteraction: notice.kind === 'ORDER_CREATED' || notice.kind === 'STAFF_INBOX', data: { url: page(notice.url) },
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const url = page(event.notification.data?.url), open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    // The sign-in lives in the page: a tab already on that screen is brought forward as it is, never reloaded.
    const same = open.find(client => new URL(client.url).pathname === url);
    if (same) { await same.focus(); return; }
    // Another portal tab is asked to move there itself (session-gate.tsx): loading the page again would sign it out.
    const tab = open[0];
    if (tab) { await tab.focus(); tab.postMessage({ type: 'tayarak-open', url }); } else await self.clients.openWindow(url);
  })());
});
