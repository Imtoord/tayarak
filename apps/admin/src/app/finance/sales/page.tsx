'use client';
import { useT } from '../../../l10n/provider';
import RegionScope from '../../region-scope';
import SalesView from '../../sales-view';
import SessionGate from '../../session-gate';
import { PageHead } from '../../ui';

/** Sales of every shop of the region (F11.6), for finance and administrators of that region. */
export default function Page() {
  const t = useT();
  return <SessionGate title={t('مبيعات المحلات')} roles={['FINANCE', 'ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <>
    <PageHead title={t('مبيعات المحلات')} more={t('رسوم التوصيل والعمولة ظاهرين لوحدهم تحت ومش داخلين في المبيعات.')}>{t('قيمة البضاعة لكل محل وقسم ومنتج، للطلبات اللي اتسلمت.')}</PageHead>
    <RegionScope session={session} expired={expired}>{regionId => <SalesView session={session} expired={expired} staff path={`admin/regions/${encodeURIComponent(regionId)}/sales-report`} />}</RegionScope>
  </>}</SessionGate>;
}
