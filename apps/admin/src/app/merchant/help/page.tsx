'use client';
import { useT } from '../../../l10n/provider';
import HelpDesk from '../../help-desk';
import SessionGate from '../../session-gate';

export default function Page() {
  const t = useT(); return <SessionGate title={t('المساعدة')} roles={['MERCHANT']}>{(session, expired) => <HelpDesk session={session} expired={expired} />}</SessionGate>; }
