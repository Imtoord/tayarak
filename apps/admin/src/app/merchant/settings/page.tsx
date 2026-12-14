'use client';
import { useT } from '../../../l10n/provider';
import Notifications from '../../notifications';
import SessionGate from '../../session-gate';
import Hours from '../hours';
import Opening from '../opening';
import MerchantSummary from '../summary';
import Today from '../today';

/** Everything about the shop that is not an order: alerts, opening, hours, and how the day is going. */
export default function Page() {
  const t = useT();
  return <SessionGate title={t('إعدادات المحل')} roles={['MERCHANT']}>{(session, expired) => <>
    <Today session={session} expired={expired} />
    <section className="screen-part" aria-labelledby="shop-settings"><h2 id="shop-settings">{t('مواعيد الفرع واستقبال الطلبات')}</h2>
      <div className="shop-tools"><Opening session={session} expired={expired} /><Hours session={session} expired={expired} /></div></section>
    <MerchantSummary session={session} expired={expired}><Notifications session={session} expired={expired} /></MerchantSummary></>}</SessionGate>;
}
