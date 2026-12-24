'use client';
import { useT } from '../../l10n/provider';
import { AskForm, useAsk } from '../inline-ask';
import { usePortalTask } from '../portal-task';
import { canPause, type RolloutRegion, takesOrders } from '../rollout.mjs';
import { Badge } from '../ui';
import type { WebSession } from '../web-session.mjs';

/**
 * Pause new real orders in a region during an incident (docs/production/runbooks/disable-region.md). Open orders go on.
 * It stops every service at once, so it reads the region's row of GET admin/rollout, not whether shop orders are open.
 * `reload` reads that row again after a change; it is awaited inside the task, never wrapped in a second `run`, which
 * would drop it.
 */
export default function LivePause({ session, expired, region, reload }: { session: WebSession; expired: () => void; region: RolloutRegion; reload: () => Promise<void> }) {
  const t = useT(), { busy, error, run } = usePortalTask(expired), asking = useAsk(), { paused } = region;
  if (!canPause(region)) return <p className="hint">{t('الطلبات الحقيقية مش مفتوحة في المنطقة دي من إعدادات السيرفر، فمفيش حاجة تتوقف.')}</p>;
  const label = paused ? t('رجّع الطلبات الجديدة') : t('وقّف الطلبات الجديدة');
  const toggle = () => asking.open({ id: region.id, field: 'note', danger: !paused, label: paused ? t('ليه هترجّع الطلبات الجديدة؟') : t('ليه هتوقف الطلبات الجديدة؟ الطلبات المفتوحة هتكمل عادي.'), submit: label,
    send: reason => void run(async () => { await session.request(`live/regions/${encodeURIComponent(region.id)}/pause`, { method: 'POST', body: { paused: !paused, reason } }); await reload(); }) });
  return <div className="live-pause"><p>{t('الطلبات الحقيقية الجديدة:')} {paused ? <Badge tone="danger">{t('موقوفة')}</Badge> : takesOrders(region) ? <Badge tone="success">{t('شغالة')}</Badge> : <Badge>{t('مقفولة')}</Badge>}</p>
    {asking.ask ? <AskForm asking={asking} id={region.id} busy={busy} /> : <button disabled={busy} onClick={toggle}>{label}</button>}
    {error && <p role="alert" className="portal-error">{t(error)}</p>}</div>;
}
