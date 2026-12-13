'use client';
import { useT } from '../../../l10n/provider';
import SessionGate from '../../session-gate';
import { PageHead } from '../../ui';
import Hours from '../hours';
import Opening from '../opening';
/** When the branch is open, and the hours it keeps: its own screen, off the dashboard the sheet draws. */
export default function Page() {
  const t = useT();
  return <SessionGate title={t('مواعيد الفرع')} roles={['MERCHANT']}>{(session, expired) => <>
    <PageHead title={t('مواعيد الفرع')}>{t('الفرع بيستقبل طلبات في المواعيد دي بس. لو قافل، العميل بيشوف المحل مقفول ومش بيقدر يطلب.')}</PageHead>
    <div className="shop-tools"><Opening session={session} expired={expired} /><Hours session={session} expired={expired} /></div>
  </>}</SessionGate>;
}
