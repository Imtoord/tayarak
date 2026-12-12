'use client';
import { useCallback, useEffect, useState } from 'react';
import { usePortalTask } from '../portal-task';
import { Badge } from '../ui';
import type { WebSession } from '../web-session.mjs';

/** Pause new real orders in a region during an incident (docs/production/runbooks/disable-region.md). Open orders go on. */
export default function LivePause({ session, expired, regionId }: { session: WebSession; expired: () => void; regionId: string }) {
  const { busy, error, run } = usePortalTask(expired), [state, setState] = useState<{ liveCashOnDelivery: boolean; paused: boolean } | null>(null);
  const load = useCallback(() => run(async () => setState(await session.request(`live/regions/${encodeURIComponent(regionId)}/status`))), [run, session, regionId]);
  useEffect(() => { void load(); }, [load]);
  if (!state) return error ? <p role="alert" className="portal-error">{error}</p> : null;
  if (!state.liveCashOnDelivery) return <p className="hint">الطلبات الحقيقية مش مفتوحة في المنطقة دي: مش في إعدادات السيرفر (LIVE_COD_REGIONS) أو اتقفلت من صفحة تشغيل الخدمات.</p>;
  const toggle = () => { const reason = window.prompt(state.paused ? 'ليه هترجّع الطلبات الجديدة؟' : 'ليه هتوقف الطلبات الجديدة؟ الطلبات المفتوحة هتكمل عادي.'); if (reason?.trim()) void run(async () => { await session.request(`live/regions/${encodeURIComponent(regionId)}/pause`, { method: 'POST', body: { paused: !state.paused, reason: reason.trim() } }); await load(); }); };
  return <p>الطلبات الحقيقية الجديدة: {state.paused ? <Badge tone="danger">موقوفة</Badge> : <Badge tone="success">شغالة</Badge>} <button disabled={busy} onClick={toggle}>{state.paused ? 'رجّع الطلبات الجديدة' : 'وقّف الطلبات الجديدة'}</button>{error && <span role="alert" className="portal-error"> {error}</span>}</p>;
}
