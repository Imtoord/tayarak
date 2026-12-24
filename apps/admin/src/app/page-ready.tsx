import { usePathname } from 'next/navigation';
import { type ReactNode, useSyncExternalStore } from 'react';
import { useT } from '../l10n/provider';

const nothingToWatch = () => () => {};
/** False in the page as the server sends it, true once its scripts run. On a weak line that is seconds later. */
export const usePageReady = () => useSyncExternalStore(nothingToWatch, () => true, () => false);

/** The button of a form that opens without signing in: it waits for the page, because it shows long before it can answer.
 * After ten seconds the stylesheet shows a link under it that opens the page again (.late-page). That is an ordinary link,
 * because one of the page's own scripts may be what was lost on the way. */
export function SendButton({ busy, children }: { busy: boolean; children: ReactNode }) {
  const t = useT(), path = usePathname(), ready = usePageReady(), waits = busy || !ready;
  return <div className="send"><button className="primary" disabled={waits}>{waits ? t('ثواني…') : children}</button>
    {!ready && <p className="late-page small-note">{t('الصفحة اتأخرت؟')} <a href={path}>{t('افتحها تاني')}</a></p>}</div>;
}
