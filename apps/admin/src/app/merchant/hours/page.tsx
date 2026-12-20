'use client';
import { useT } from '../../../l10n/provider';
import SessionGate from '../../session-gate';
import Hours from '../hours';
import Opening from '../opening';

/** «مواعيد الشغل» (design v5): the week, closures, and opening, closing and preparation time of each branch. */
export default function Page() {
  const t = useT();
  return <SessionGate title={t('مواعيد الشغل')} roles={['MERCHANT']}>{(session, expired) => <div className="hours-layout">
    <Hours session={session} expired={expired} expanded /><Opening session={session} expired={expired} expanded /></div>}</SessionGate>;
}
