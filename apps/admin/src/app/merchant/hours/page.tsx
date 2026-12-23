'use client';
import { useT } from '../../../l10n/provider';
import SessionGate from '../../session-gate';
import Hours from '../hours';
import Opening from '../opening';

/** «مواعيد الشغل»: opening, closing and preparation time of each branch first (the daily part), then the week and closures. */
export default function Page() {
  const t = useT();
  return <SessionGate title={t('مواعيد الشغل')} roles={['MERCHANT']}>{(session, expired) => <div className="hours-layout">
    <Opening session={session} expired={expired} expanded /><Hours session={session} expired={expired} expanded /></div>}</SessionGate>;
}
