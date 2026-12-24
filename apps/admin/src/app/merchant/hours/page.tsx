'use client';
import { useState } from 'react';
import { useT } from '../../../l10n/provider';
import SessionGate from '../../session-gate';
import Hours from '../hours';
import Opening from '../opening';

/**
 * «مواعيد الشغل»: opening, closing and preparation time of each branch first (the daily part), then the week and closures.
 * What is recorded in the second part can open or shut a branch, so the first part reads again.
 */
export default function Page() {
  const t = useT(), [changes, setChanges] = useState(0);
  return <SessionGate title={t('مواعيد الشغل')} roles={['MERCHANT']}>{(session, expired) => <div className="hours-layout">
    <Opening session={session} expired={expired} expanded changes={changes} /><Hours session={session} expired={expired} expanded changed={() => setChanges(count => count + 1)} /></div>}</SessionGate>;
}
