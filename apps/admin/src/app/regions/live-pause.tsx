'use client';
import { useT } from '../../l10n/provider';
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
  const t = useT(), { busy, error, run } = usePortalTask(expired), { paused } = region;
  if (!canPause(region)) return <p className="hint">{t('الطلبات الحقيقية مش مفتوحة في المنطقة دي من إعدادات السيرفر، فمفيش حاجة تتوقف.')}</p>;
  const toggle = () => { const reason = window.prompt(paused ? t('ليه هترجّع الطلبات الجديدة؟') : t('ليه هتوقف الطلبات الجديدة؟ الطلبات المفتوحة هتكمل عادي.')); if (reason?.trim()) void run(async () => { await session.request(`live/regions/${encodeURIComponent(region.id)}/pause`, { method: 'POST', body: { paused: !paused, reason: reason.trim() } }); await reload(); }); };
  return <p>{t('الطلبات الحقيقية الجديدة:')} {paused ? <Badge tone="danger">{t('موقوفة')}</Badge> : takesOrders(region) ? <Badge tone="success">{t('شغالة')}</Badge> : <Badge>{t('مقفولة')}</Badge>} <button disabled={busy} onClick={toggle}>{paused ? t('رجّع الطلبات الجديدة') : t('وقّف الطلبات الجديدة')}</button>{error && <span role="alert" className="portal-error"> {t(error)}</span>}</p>;
}
