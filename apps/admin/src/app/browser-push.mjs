/**
 * Alerts that reach this browser with the portal's tab closed. The server names its key (GET /devices/web-key), the
 * browser makes a subscription for it, and the server keeps that subscription for the signed-in person.
 */
export const pushSupported = (scope = globalThis) => !!scope.navigator?.serviceWorker && 'PushManager' in scope && 'Notification' in scope;
/** An iPhone allows alerts only to a page added to its home screen. */
export const needsHomeScreen = (scope = globalThis) => /iPhone|iPad/.test(scope.navigator?.userAgent ?? '') && !pushSupported(scope);

const plain = value => btoa(String.fromCharCode(...new Uint8Array(value))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');

/** This browser's subscription as it is sent to the server, or null. Never asks the person anything. */
export async function browserToken(scope = globalThis) {
  if (!pushSupported(scope)) return null;
  const registration = await scope.navigator.serviceWorker.getRegistration('/');
  const found = await registration?.pushManager.getSubscription();
  return found ? JSON.stringify(found.toJSON()) : null;
}

/**
 * A touched alert asks the open tab to move to its screen itself (public/sw.js), because the sign-in lives in the tab.
 * `open` gets the address, only ever one of the portal's own pages. Gives back what stops listening.
 */
export function onAlertTouched(open, scope = globalThis) {
  const worker = scope.navigator?.serviceWorker;
  if (!worker) return () => {};
  const go = ({ data }) => { if (data?.type === 'tayarak-open' && typeof data.url === 'string' && /^\/[a-z/-]*$/.test(data.url)) open(data.url); };
  worker.addEventListener('message', go);
  return () => worker.removeEventListener('message', go);
}

let connecting = null;
/** What the server already has for each sign-in, so moving between pages does not register again. */
const registered = new WeakMap();
/**
 * Connects this browser, once the person allowed alerts. False: the server has browser push off. One at a time: two
 * subscriptions made together leave the server with an address that the browser no longer listens on.
 */
export function connectBrowser(session, scope = globalThis) {
  connecting ??= connect(session, scope).finally(() => { connecting = null; });
  return connecting;
}
async function connect(session, scope) {
  if (!pushSupported(scope) || scope.Notification.permission !== 'granted') return false;
  const { publicKey } = await session.request('devices/web-key');
  if (!publicKey) return false;
  await scope.navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' });
  const { pushManager } = await scope.navigator.serviceWorker.ready;
  let found = await pushManager.getSubscription();
  // Made for an earlier key: the push service would refuse it.
  if (found?.options?.applicationServerKey && plain(found.options.applicationServerKey) !== publicKey) { await found.unsubscribe(); found = null; }
  found ??= await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
  const token = JSON.stringify(found.toJSON()), mark = `${session.revision}:${token}`;
  if (registered.get(session) !== mark) { await session.request('devices', { method: 'POST', body: { token, platform: 'WEB' } }); registered.set(session, mark); }
  return true;
}
