'use client';
import { useCallback, useEffect, useState } from 'react';
import { msg } from '../../../l10n/text.mjs';
import { useI18n } from '../../../l10n/provider';
import { parseUsage, quietText, type Usage, usageOf } from '../../clinics.mjs';
import { agoText } from '../../lengths.mjs';
import { usePortalTask } from '../../portal-task';
import RegionScope from '../../region-scope';
import SessionGate from '../../session-gate';
import { Badge, Empty, Icon, Refresh, Skeleton } from '../../ui';
import type { WebSession } from '../../web-session.mjs';
import ClinicTabs from '../tabs';

/** «استخدام العيادات»: who really runs the queue here, and who went back to paper. */
export default function Page() {
  return <SessionGate title={msg('استخدام العيادات')} roles={['ADMIN', 'SUPER_ADMIN']}>{(session, expired) => <RegionScope session={session} expired={expired}>{region => <Used session={session} expired={expired} region={region} />}</RegionScope>}</SessionGate>;
}
function Used({ session, expired, region }: { session: WebSession; expired: () => void; region: string }) {
  const { t, date } = useI18n(), { busy, error, run } = usePortalTask(expired), [usage, setUsage] = useState<Usage | null>(null);
  const load = useCallback(() => void run(async () => setUsage(parseUsage(await session.request(`admin/regions/${encodeURIComponent(region)}/clinic-usage`)))), [session, region, run]);
  useEffect(load, [load]);
  const last = (at: string) => { const seconds = Math.max(0, Math.round((Date.now() - Date.parse(at)) / 1000)); return seconds < 86_400 ? t(agoText(seconds < 60 ? 0 : seconds)) : date(at, { day: 'numeric', month: 'long' }); };
  const month = usage ? date(`${usage.month}T12:00:00Z`, { month: 'long' }) : '', part = (value: number | null) => value === null ? '—' : `${value}%`;
  return <><Refresh busy={busy} onClick={load} /><div className="filter-row"><ClinicTabs clinics={usage?.items.length} /></div>
    <div className="status-area">{busy && <div className="progress" aria-hidden="true" />}{error && <p role="alert" className="portal-error">{t(error)}</p>}</div>
    {!usage && busy && <Skeleton />}
    {usage?.items.filter(row => row.quietDays >= usage.quietAfterDays).map(row => <div className="queue-notice" data-tone="warning" key={row.id}><p>{t(quietText(row))}</p>{row.phone && <a className="button" href={`tel:${row.phone}`}><Icon name="phone" />{t('كلّم العيادة')}</a>}</div>)}
    {usage && !usage.items.length && <Empty icon="clinic" title={msg('مفيش عيادات شغالة في المنطقة')} />}
    {!!usage?.items.length && <><div className="table-card"><table className="data-table stack"><caption className="visually-hidden">{t('استخدام العيادات')}</caption>
      <thead><tr><th scope="col">{t('العيادة')}</th><th scope="col">{t('أيام فتحت الدور')}</th><th scope="col">{t('حجوزات {month}', { month })}</th><th scope="col">{t('من طيارك')}</th><th scope="col">{t('الحضور')}</th><th scope="col">{t('آخر استخدام')}</th></tr></thead>
      <tbody>{usage.items.map(row => { const { low, fromApp, came } = usageOf(row), days = t('{count} من {total}', { count: row.openedDays, total: row.workingDays }); return <tr key={row.id}>
        <td className="cell-wide"><strong>{row.doctorName}</strong></td><td data-label={t('أيام فتحت الدور')}>{low ? <Badge tone="danger">{days}</Badge> : days}</td><td data-label={t('الحجوزات')}><bdi>{row.booked}</bdi></td>
        <td data-label={t('من طيارك')}><bdi>{row.fromApp}</bdi>{fromApp !== null && <> • <bdi>{part(fromApp)}</bdi></>}</td><td data-label={t('الحضور')}><bdi>{part(came)}</bdi></td><td data-label={t('آخر استخدام')}>{row.lastUsedAt ? last(row.lastUsedAt) : t('لسه ما استخدمتهوش')}</td></tr>; })}</tbody></table></div>
      <p className="small-note">{t('يوم الشغل بيتحسب بعد ما ميعاده يخلص. الأيام اللي العيادة قفلتها مش محسوبة عليها.')}</p></>}</>;
}
