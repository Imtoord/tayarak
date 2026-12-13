'use client';
import { useT } from '../../../l10n/provider';
import SessionGate from '../../session-gate';
import { PageHead } from '../../ui';
import MerchantSummary from '../summary';
/** How the branch is doing: the best sellers of the week and what reaches it soon. Its own screen, off the orders panel. */
export default function Page() {
  const t = useT();
  return <SessionGate title={t('ملخص الفرع')} roles={['MERCHANT']}>{(session, expired) => <>
    <PageHead title={t('ملخص الفرع')}>{t('الأكثر مبيعًا في الفرع خلال آخر 7 أيام، واللي هيوصل المخزن قريب.')}</PageHead>
    <MerchantSummary session={session} expired={expired} />
  </>}</SessionGate>;
}
