'use client';
import { useT } from '../../../l10n/provider';
import SessionGate from '../../session-gate';
import Notifications from '../../notifications';
/** The shop's notices: what happened on its orders and its account. */
export default function Page() {
  const t = useT();
  return <SessionGate title={t('الإشعارات')} roles={['MERCHANT']}>{(session, expired) => <div className="page-fill">
    <p className="page-note">{t('كل اللي حصل على طلبات المحل وحسابه، الأحدث الأول.')}</p>
    <Notifications session={session} expired={expired} />
  </div>}</SessionGate>;
}
