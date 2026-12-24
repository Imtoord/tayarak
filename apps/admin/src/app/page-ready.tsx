import { usePathname } from 'next/navigation';
import { useSyncExternalStore } from 'react';
import { useT } from '../l10n/provider';

const nothingToWatch = () => () => {};
/** False in the page as the server sends it, true once its scripts run. A form that opens without signing in waits for this:
 * on a weak line its button shows long before it can answer. */
export const usePageReady = () => useSyncExternalStore(nothingToWatch, () => true, () => false);

/** Under the button of a form that waits. The stylesheet shows it after ten seconds (.late-page), and it is an ordinary link:
 * one of the page's own scripts may be what was lost on the way. */
export function LatePage() {
  const t = useT(), path = usePathname();
  return <p className="late-page small-note">{t('الصفحة اتأخرت؟')} <a href={path}>{t('افتحها تاني')}</a></p>;
}
