'use client';
import { useT } from '../l10n/provider';
import { type ReactNode, useEffect, useState } from 'react';
import RecoveryStatus from './recovery-status';
import { Empty, Icon, TopBar } from './ui';
import { useRecovery } from './use-recovery';
import type { WebSession } from './web-session.mjs';
import { Select } from './select';
import { keepWorkRegion, openingRegion, workRegion } from './work-region.mjs';

/** The region in the top bar (design v5): the same switch on every screen that works on one region. */
export function RegionSwitch({ regions, value, onChange, choose }: { regions: { id: string; name: string }[]; value: string; onChange: (id: string) => void; choose?: boolean }) {
  const t = useT();
  return <TopBar><label className="region-switch"><Icon name="map" /><span className="visually-hidden">{t('المنطقة')}</span><Select value={value} onChange={event => onChange(event.target.value)}>{choose && <option value="">{t('اختار المنطقة')}</option>}{regions.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}</Select></label></TopBar>;
}
/** Most staff cover one region, so there is usually nothing to choose. Who covers more chooses once: every screen opens on that region. */
export default function RegionScope({ session, expired, children }: { session: WebSession; expired: () => void; children: (regionId: string) => ReactNode }) {
  const t = useT();
  const desk = useRecovery(session, expired), { read } = desk;
  const [regions, setRegions] = useState(() => workRegion(session).regions), [region, setRegion] = useState(() => openingRegion(session, workRegion(session).regions ?? []));
  const choose = (id: string) => { keepWorkRegion(session, { region: id }); setRegion(id); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { read(async () => { const rows = await session.request<{ id: string; name: string }[]>('regions'); keepWorkRegion(session, { regions: rows }); setRegions(rows); setRegion(openingRegion(session, rows)); }); }, [session]);
  return <>{!regions && <RecoveryStatus {...desk} />}
    {/* A switch when there are more, its name when there is one. */}
    {regions && regions.length > 1 && <RegionSwitch regions={regions} value={region} onChange={choose} choose />}
    {regions && regions.length === 1 && <TopBar><span className="region-switch single"><Icon name="map" /><span className="visually-hidden">{t('المنطقة')}: </span>{regions[0].name}</span></TopBar>}
    {regions && !region && <Empty icon="map" title={regions.length ? t('اختار المنطقة الأول') : t('مفيش مناطق مربوطة بحسابك')}>{regions.length ? t('من فوق الصفحة. هتفضل مختارة في كل الأقسام.') : undefined}</Empty>}
    {region && <div className="screen" key={region}>{children(region)}</div>}</>;
}
