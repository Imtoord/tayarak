// Tells the shop about a new order while the portal's tab is closed (docs/production/PUSH.md). It keeps nothing,
// caches nothing and answers no page request: only an alert, and the way back to the portal.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('push', event => {
  let notice = {};
  try { notice = event.data.json(); } catch { /* an unreadable message still says that something is waiting */ }
  const title = typeof notice.title === 'string' && notice.title ? notice.title : 'في تحديث جديد على طيارك';
  event.waitUntil(self.registration.showNotification(title, {
    tag: typeof notice.tag === 'string' ? notice.tag : 'tayarak', renotify: true, dir: 'rtl', lang: 'ar', icon: '/icons/portal-192.png', badge: '/icons/badge-96.png', vibrate: [200, 100, 200],
    // A new order waits for an answer, so it stays on the screen until someone touches it.
    requireInteraction: notice.kind === 'ORDER_CREATED', data: { url: '/merchant' },
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    // The sign-in lives in the page, so an open tab is brought forward as it is, never reloaded.
    const tab = open.find(client => new URL(client.url).pathname.startsWith('/merchant')) ?? open[0];
    if (tab) await tab.focus(); else await self.clients.openWindow('/merchant');
  })());
});
