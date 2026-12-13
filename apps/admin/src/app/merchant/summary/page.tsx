'use client';
import { useT } from '../../../l10n/provider';
import SessionGate from '../../session-gate';
import MerchantSummary from '../summary';
/** How the branch is doing: the best sellers of the week and what reaches it soon. Its own screen, off the orders panel. */
export default function Page() {
  const t = useT();
  return <SessionGate title={t('ملخص الفرع')} roles={['MERCHANT']}>{(session, expired) => <div className="page-fill">
    <p className="page-note">{t('الأكثر مبيعًا في الفرع خلال آخر 7 أيام، واللي هيوصل المخزن قريب.')}</p>
    <MerchantSummary session={session} expired={expired} />
  </div>}</SessionGate>;
}
