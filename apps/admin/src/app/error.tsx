'use client';
import Link from 'next/link';
import { useT } from '../l10n/provider';
import { useSharedSession } from './session-provider';
import { Brand } from './ui';

/**
 * What a person sees when a screen fails to draw. It takes the place of the screen only: the layout above it, and the
 * session it keeps in memory, stay, so nobody is signed out. Trying again draws the screen from the start.
 */
export default function ScreenError({ reset }: { error: Error; reset: () => void }) {
  const t = useT(), { actor } = useSharedSession();
  return <main className="enrol"><Brand />
    <div role="alert"><h1>{t('الصفحة دي مش راضية تفتح')}</h1>
      <p>{actor && <>{t('إنت لسه داخل بحسابك.')} </>}{t('لو كنت بتسجّل حاجة، راجعها قبل ما تعيدها.')}</p></div>
    <div className="button-row"><button className="primary" onClick={reset}>{t('جرّب تاني')}</button><Link href="/">{t('الرئيسية')}</Link></div>
  </main>;
}
