'use client';
import { useT } from '../../../l10n/provider';
import SalesView from '../../sales-view';
import SessionGate from '../../session-gate';
import { PageHead } from '../../ui';

/** A merchant's own sales by category, branch, product and day (V4 phase 5, F11.6). See docs/production/MERCHANT_REPORTS.md. */
export default function Page() {
  const t = useT();
  return <SessionGate title={t('مبيعات الفروع')} roles={['MERCHANT']}>{(session, expired) => <>
    <PageHead title={t('مبيعات فروعك')} more={t('السعر هو سعر وقت الطلب، واليوم هو يوم الطلب بتوقيت القاهرة. مش فاتورة ضريبية، ومش كشف فلوس وصلتك: ده في «كشف البضاعة».')}>{t('قيمة البضاعة للطلبات اللي اتسلمت.')}</PageHead>
    <SalesView session={session} expired={expired} path="merchant/sales-report" />
  </>}</SessionGate>;
}
