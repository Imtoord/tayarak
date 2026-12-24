import { useSyncExternalStore } from 'react';

const nothingToWatch = () => () => {};
/** False in the page as the server sends it, true once its scripts run. A form that opens without signing in waits for this:
 * on a weak line its button shows long before it can answer. */
export const usePageReady = () => useSyncExternalStore(nothingToWatch, () => true, () => false);
