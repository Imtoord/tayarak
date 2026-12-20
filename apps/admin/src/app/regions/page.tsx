'use client';
import { useT } from '../../l10n/provider';
import SessionGate from '../session-gate';
import RegionsAndServices from './regions-services';

/** «المناطق والخدمات»: one page for the regions, their boundaries and their services (design v5, picture 22). */
export default function Page() {
  const t = useT(); return <SessionGate title={t('المناطق')} roles={['SUPER_ADMIN', 'ADMIN']}>{(session, expired) => <RegionsAndServices session={session} expired={expired} />}</SessionGate>; }
