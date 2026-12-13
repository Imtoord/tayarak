'use client';
import { useT } from '../../l10n/provider';
import FunnelSection from '../funnel-section';
import InsightsSection from '../insights-section';
import RegionScope from '../region-scope';
import SessionGate from '../session-gate';
import type { WebSession } from '../web-session.mjs';

/**
 * The poster's التقارير والإحصائيات, with the console's own reports behind it: the region's metrics by period and the
 * order funnel. Both read the same endpoints the home screen used to carry, so nothing here is a new number.
 */
function Reports({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const t = useT();
  return <>
    <p className="page-note">{t('أرقام المنطقة في الفترة اللي تختارها، وتحويلات المسار من الزيارة للطلب.')}</p>
    <InsightsSection session={session} expired={expired} region={region} />
    <FunnelSection session={session} expired={expired} region={region} />
  </>;
}

export default function Page() {
  const t = useT();
  return <SessionGate title={t('التقارير')} roles={['ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <RegionScope session={session} expired={expired}>{region => <Reports session={session} expired={expired} region={region} />}</RegionScope>}</SessionGate>;
}
