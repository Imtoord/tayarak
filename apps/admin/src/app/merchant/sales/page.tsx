'use client';
import SalesView from '../../sales-view';
import SessionGate from '../../session-gate';
import { PageHead } from '../../ui';

/** A merchant's own sales by category, branch, product and day (V4 phase 5, F11.6). See docs/production/MERCHANT_REPORTS.md. */
export default function Page() {
  return <SessionGate title="مبيعات الفروع" roles={['MERCHANT']}>{(session, expired) => <>
    <PageHead title="مبيعات فروعك">قيمة البضاعة بسعر وقت الطلب، للطلبات اللي اتسلمت، حسب يوم الطلب بتوقيت القاهرة. مش فاتورة ضريبية، ومش كشف فلوس وصلتك: ده في «كشف البضاعة».</PageHead>
    <SalesView session={session} expired={expired} path="merchant/sales-report" />
  </>}</SessionGate>;
}
