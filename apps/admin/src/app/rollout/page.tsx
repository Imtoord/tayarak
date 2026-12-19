'use client';
import { useT } from '../../l10n/provider';
import RegionsAndServices from '../regions/regions-services';
import SessionGate from '../session-gate';

/** The services' switches now sit beside each region's boundary (design v5); this address keeps opening them. */
export default function Page() {
  const t = useT(); return <SessionGate title={t('تشغيل الخدمات')} roles={['SUPER_ADMIN', 'ADMIN']}>{(session, expired) => <RegionsAndServices session={session} expired={expired} />}</SessionGate>; }
